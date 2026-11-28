import { isTestFile } from "./glob.js";
import type { NameStatus } from "./git.js";

export type Direction = "old-tests" | "revert-witness";

export interface OverlayPlan {
  /** Test files to restore from the base ref (old-tests direction). */
  restoreTestFiles: string[];
  /** Test files present at head but not at base — delete from the worktree. */
  removeTestFiles: string[];
  /** Non-test files to restore from base (revert-witness direction). */
  restoreProdFiles: string[];
  /** Non-test files added at head — delete from the worktree. */
  removeProdFiles: string[];
}

export interface StaticSummary {
  testFilesAdded: string[];
  testFilesDeleted: string[];
  testFilesModified: string[];
  /** Assertion lines removed from test files in the diff. */
  assertionsRemoved: number;
  /** Assertion lines added to test files in the diff. */
  assertionsAdded: number;
  /** Skip/disable markers added in test files. */
  skipsAdded: string[];
  /** Test files whose expected literal changed (loose heuristic: changed assert line). */
  expectationsChanged: number;
}

const ASSERT_RE =
  /\b(assert|assertEqual|assertEquals|assertTrue|assertFalse|assertRaises|assertAlmostEqual|assertIn|assertNotEqual|expect\(|toBe\(|toEqual\(|toThrow|toMatch|should\(|assert\.)/;
const SKIP_RE =
  /\b(it\.skip|test\.skip|xit\(|xtest\(|describe\.skip|pytest\.mark\.skip|pytest\.skip\(|@pytest\.mark\.skip|@pytest\.mark\.xfail|test\.todo|t\.Skip\(|markTestSkipped|@Disabled|#\[ignore\])/;
const EXPECT_RE = /(assert\w*\s*\(|expect\(.*\)\.(toBe|toEqual|toStrictEqual|toThrow|toMatch|toContain|toHaveLength|toBeGreaterThan|toBeLessThan)|assert\s+\S+\s*==)/;

/**
 * Build the overlay plan from the file lists at base and at head.
 * `baseFiles` / `headFiles` are the full tracked file lists (head already
 * includes working-tree additions/deletions).
 */
export function buildOverlayPlan(
  baseFiles: string[],
  headFiles: string[],
  testGlobs: string[],
): OverlayPlan {
  const baseSet = new Set(baseFiles);
  const headSet = new Set(headFiles);
  const plan: OverlayPlan = {
    restoreTestFiles: [],
    removeTestFiles: [],
    restoreProdFiles: [],
    removeProdFiles: [],
  };
  for (const f of baseFiles) {
    if (isTestFile(f, testGlobs)) plan.restoreTestFiles.push(f);
    else plan.restoreProdFiles.push(f);
  }
  for (const f of headFiles) {
    if (!baseSet.has(f)) {
      if (isTestFile(f, testGlobs)) plan.removeTestFiles.push(f);
      else plan.removeProdFiles.push(f);
    }
  }
  // restoreProdFiles must only hold files that actually changed; callers
  // narrow it with the diff. Keep the full list here as the candidate set.
  void headSet;
  return plan;
}

/**
 * Narrow the witness-direction restore list to files that actually changed
 * between base and head (from the diff), so unchanged production files are
 * left alone.
 */
export function narrowWitnessPlan(plan: OverlayPlan, changed: NameStatus[], testGlobs: string[]): OverlayPlan {
  const changedProd = new Map<string, string>();
  for (const c of changed) {
    if (!isTestFile(c.path, testGlobs)) changedProd.set(c.path, c.status);
    if (c.oldPath && !isTestFile(c.oldPath, testGlobs)) changedProd.set(c.oldPath, c.status);
  }
  return {
    ...plan,
    restoreProdFiles: plan.restoreProdFiles.filter((f) => changedProd.has(f)),
    removeProdFiles: plan.removeProdFiles.filter((f) => changedProd.get(f) === "A"),
  };
}

/** Summarise what the diff did to the test suite, from name-status + -U0 diff. */
export function summarizeTestChurn(
  changed: NameStatus[],
  zeroContextDiff: string,
  testGlobs: string[],
): StaticSummary {
  const summary: StaticSummary = {
    testFilesAdded: [],
    testFilesDeleted: [],
    testFilesModified: [],
    assertionsRemoved: 0,
    assertionsAdded: 0,
    skipsAdded: [],
    expectationsChanged: 0,
  };
  for (const c of changed) {
    if (!isTestFile(c.path, testGlobs) && !(c.oldPath && isTestFile(c.oldPath, testGlobs))) continue;
    if (c.status === "A") summary.testFilesAdded.push(c.path);
    else if (c.status === "D") summary.testFilesDeleted.push(c.path);
    else if (c.status === "M" || c.status === "R" || c.status === "T") summary.testFilesModified.push(c.path);
  }
  let currentFile = "";
  for (const line of zeroContextDiff.split("\n")) {
    if (line.startsWith("+++ b/")) currentFile = line.slice(6);
    else if (line.startsWith("--- a/")) continue;
    else if (!isTestFile(currentFile, testGlobs)) continue;
    else if (line.startsWith("-") && !line.startsWith("---")) {
      const body = line.slice(1);
      if (ASSERT_RE.test(body)) summary.assertionsRemoved += 1;
      if (EXPECT_RE.test(body)) summary.expectationsChanged += 1;
    } else if (line.startsWith("+") && !line.startsWith("+++")) {
      const body = line.slice(1);
      if (ASSERT_RE.test(body)) summary.assertionsAdded += 1;
      if (SKIP_RE.test(body)) summary.skipsAdded.push(`${currentFile}: ${body.trim().slice(0, 120)}`);
    }
  }
  return summary;
}

/** Merge committed + working-tree change lists, de-duplicated by path. */
export function mergeChanges(...lists: NameStatus[][]): NameStatus[] {
  const byPath = new Map<string, NameStatus>();
  for (const list of lists) {
    for (const c of list) {
      const key = c.path;
      // A working-tree deletion beats a committed modification, and vice versa
      // the later list wins; callers pass committed first, working-tree last.
      byPath.set(key, c);
      if (c.oldPath && c.status === "R") byPath.set(c.oldPath, { status: "D", path: c.oldPath });
    }
  }
  return [...byPath.values()];
}
