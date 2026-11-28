import type { Direction, StaticSummary } from "./plan.js";
import type { ParsedOutput } from "./parse.js";

export type Verdict =
  | "held" // old tests pass on new code
  | "broken" // old tests fail on new code
  | "witness" // new tests fail on old code (they pin the change)
  | "no-witness" // new tests stay green on old code (they pin nothing)
  | "inconclusive"; // could not run / no tests / command failed to start

export interface CheckReport {
  tool: "test-rewind";
  version: string;
  direction: Direction;
  verdict: Verdict;
  /** Exit code the CLI returns. */
  exitCode: number;
  repo: string;
  base: string;
  head: string;
  testCommand: string;
  /** Seconds the test run took. */
  durationSeconds: number;
  static: StaticSummary;
  /** Files restored from base into the worktree. */
  restored: string[];
  /** Files removed from the worktree (added at head). */
  removed: string[];
  run: {
    exitCode: number | null;
    signal: string | null;
    timedOut: boolean;
    parsed: ParsedOutput;
    /** Last lines of redacted output. */
    outputTail: string[];
  };
  worktree: string;
  keptWorktree: boolean;
  notes: string[];
}

export function verdictExitCode(direction: Direction, verdict: Verdict): number {
  if (verdict === "inconclusive") return 2;
  if (direction === "old-tests") return verdict === "held" ? 0 : 1;
  return verdict === "witness" ? 0 : 1;
}

export function verdictLine(r: CheckReport): string {
  if (r.direction === "old-tests") {
    if (r.verdict === "held") return "RATCHET HELD — the old tests still pass on the new code.";
    if (r.verdict === "broken") return "RATCHET BROKEN — old tests fail on the new code. The change altered behaviour the old suite used to pin down.";
    return "INCONCLUSIVE — could not run the old suite against the new code.";
  }
  if (r.verdict === "witness") return "WITNESS PRESENT — the new tests fail on the old code, so they pin the change.";
  if (r.verdict === "no-witness") return "NO WITNESS — the new tests stay green on the old code, so they do not prove the change does anything.";
  return "INCONCLUSIVE — could not run the new suite against the old code.";
}

function renderStatic(s: StaticSummary): string {
  const lines: string[] = [];
  lines.push(`  test files: +${s.testFilesAdded.length} added, -${s.testFilesDeleted.length} deleted, ~${s.testFilesModified.length} modified`);
  if (s.testFilesDeleted.length > 0) {
    for (const f of s.testFilesDeleted) lines.push(`    deleted: ${f}`);
  }
  if (s.assertionsRemoved > 0 || s.assertionsAdded > 0) {
    lines.push(`  assertion lines: -${s.assertionsRemoved} removed, +${s.assertionsAdded} added`);
  }
  if (s.skipsAdded.length > 0) {
    lines.push(`  skips added (${s.skipsAdded.length}):`);
    for (const s2 of s.skipsAdded.slice(0, 10)) lines.push(`    ${s2}`);
  }
  if (s.expectationsChanged > 0) {
    lines.push(`  expected-value lines changed: ${s.expectationsChanged} (an expectation edited to match new output is the classic tell)`);
  }
  return lines.join("\n");
}

export function renderText(r: CheckReport): string {
  const out: string[] = [];
  out.push(`test-rewind (${r.direction})`);
  out.push(`repo: ${r.repo}`);
  out.push(`base: ${r.base}  head: ${r.head}`);
  out.push(`test command: ${r.testCommand}`);
  out.push("");
  out.push("What the diff did to the test suite (static):");
  out.push(renderStatic(r.static));
  out.push("");
  out.push(`Worktree: restored ${r.restored.length} file(s) from base, removed ${r.removed.length} file(s) added at head.`);
  out.push(`Test run: exit ${r.run.exitCode ?? "?"} in ${r.durationSeconds}s${r.run.timedOut ? " (TIMED OUT)" : ""}`);
  if (r.run.parsed.passed !== undefined || r.run.parsed.failed !== undefined) {
    out.push(`  passed: ${r.run.parsed.passed ?? "?"}, failed: ${r.run.parsed.failed ?? "?"}`);
  }
  if (r.run.parsed.failingTests.length > 0) {
    out.push("  failing tests:");
    for (const t of r.run.parsed.failingTests) out.push(`    - ${t}`);
  }
  if (r.run.outputTail.length > 0) {
    out.push("  output (tail):");
    for (const l of r.run.outputTail) out.push(`    ${l}`);
  }
  out.push("");
  out.push(verdictLine(r));
  for (const n of r.notes) out.push(`note: ${n}`);
  if (r.keptWorktree) out.push(`worktree kept at: ${r.worktree}`);
  return out.join("\n");
}

export function renderMarkdown(r: CheckReport): string {
  const out: string[] = [];
  out.push(`# test-rewind — ${r.direction}`);
  out.push("");
  out.push(`**Verdict: ${verdictLine(r)}**`);
  out.push("");
  out.push(`- repo: \`${r.repo}\``);
  out.push(`- base: \`${r.base}\` head: \`${r.head}\``);
  out.push(`- test command: \`${r.testCommand}\``);
  out.push(`- test run: exit ${r.run.exitCode ?? "?"} in ${r.durationSeconds}s`);
  out.push("");
  out.push("## What the diff did to the test suite (static)");
  out.push("");
  out.push(`- test files added: ${r.static.testFilesAdded.length}, deleted: ${r.static.testFilesDeleted.length}, modified: ${r.static.testFilesModified.length}`);
  out.push(`- assertion lines removed: ${r.static.assertionsRemoved}, added: ${r.static.assertionsAdded}`);
  out.push(`- skips added: ${r.static.skipsAdded.length}`);
  out.push(`- expected-value lines changed: ${r.static.expectationsChanged}`);
  for (const f of r.static.testFilesDeleted) out.push(`- deleted test file: \`${f}\``);
  out.push("");
  if (r.run.parsed.failingTests.length > 0) {
    out.push("## Failing tests (old suite on new code)");
    out.push("");
    for (const t of r.run.parsed.failingTests) out.push(`- \`${t}\``);
    out.push("");
  }
  if (r.run.outputTail.length > 0) {
    out.push("## Test output (tail)");
    out.push("");
    out.push("```");
    for (const l of r.run.outputTail) out.push(l);
    out.push("```");
    out.push("");
  }
  for (const n of r.notes) out.push(`> ${n}`);
  return out.join("\n");
}
