import { test } from "node:test";
import assert from "node:assert/strict";
import { buildOverlayPlan, narrowWitnessPlan, summarizeTestChurn } from "../src/plan.js";
import { DEFAULT_TEST_GLOBS } from "../src/glob.js";

const G = DEFAULT_TEST_GLOBS;

test("plan: old-tests restores base tests and removes head-only tests", () => {
  const base = ["src/a.ts", "tests/a.test.ts", "tests/b.test.ts"];
  const head = ["src/a.ts", "tests/a.test.ts", "tests/c.test.ts"];
  const plan = buildOverlayPlan(base, head, G);
  assert.deepEqual(plan.restoreTestFiles.sort(), ["tests/a.test.ts", "tests/b.test.ts"]);
  assert.deepEqual(plan.removeTestFiles, ["tests/c.test.ts"]);
  assert.deepEqual(plan.restoreProdFiles, ["src/a.ts"]);
  assert.deepEqual(plan.removeProdFiles, []);
});

test("plan: witness narrows to changed production files only", () => {
  const base = ["src/a.ts", "src/b.ts", "tests/a.test.ts"];
  const head = ["src/a.ts", "src/b.ts", "src/c.ts", "tests/a.test.ts"];
  const plan = buildOverlayPlan(base, head, G);
  const narrowed = narrowWitnessPlan(
    plan,
    [
      { status: "M", path: "src/b.ts" },
      { status: "A", path: "src/c.ts" },
      { status: "M", path: "tests/a.test.ts" },
    ],
    G,
  );
  assert.deepEqual(narrowed.restoreProdFiles, ["src/b.ts"]);
  assert.deepEqual(narrowed.removeProdFiles, ["src/c.ts"]);
});

test("plan: static summary counts assertion churn and skips", () => {
  const changed = [
    { status: "D", path: "tests/old.test.ts" },
    { status: "M", path: "tests/a.test.ts" },
    { status: "A", path: "tests/new.test.ts" },
    { status: "M", path: "src/a.ts" },
  ];
  const diff = [
    "+++ b/tests/a.test.ts",
    "-    assert fine == 350",
    "+    assert fine > 0",
    "+    assert fine == 400",
    "+@pytest.mark.skip(reason=\"flaky\")",
    "+++ b/src/a.ts",
    "-    assert x == 1",
  ].join("\n");
  const s = summarizeTestChurn(changed, diff, G);
  assert.deepEqual(s.testFilesDeleted, ["tests/old.test.ts"]);
  assert.deepEqual(s.testFilesAdded, ["tests/new.test.ts"]);
  assert.deepEqual(s.testFilesModified, ["tests/a.test.ts"]);
  assert.equal(s.assertionsRemoved, 1);
  assert.equal(s.assertionsAdded, 2);
  assert.equal(s.skipsAdded.length, 1);
  assert.equal(s.expectationsChanged, 1);
});

test("plan: summary ignores assertion churn in production files", () => {
  const changed = [{ status: "M", path: "src/a.ts" }];
  const diff = "+++ b/src/a.ts\n-    assert x == 1\n+    assert x == 2\n";
  const s = summarizeTestChurn(changed, diff, G);
  assert.equal(s.assertionsRemoved, 0);
  assert.equal(s.assertionsAdded, 0);
});
