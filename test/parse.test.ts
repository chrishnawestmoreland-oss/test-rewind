import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTestOutput } from "../src/parse.js";

test("parse: jest output", () => {
  const out = [
    "FAIL src/fines.test.ts",
    "  ✕ dvd eight days late pays seven days at 50 cents",
    "  ✓ book three days late pays two days",
    "Tests:       1 failed, 1 passed, 2 total",
  ].join("\n");
  const p = parseTestOutput(out);
  assert.ok(p.looksLikeTestRun);
  assert.ok(p.failingTests.some((t) => t.includes("dvd eight days")));
  assert.equal(p.failed, 1);
  assert.equal(p.passed, 1);
});

test("parse: pytest output", () => {
  const out = [
    "FAILED tests/test_fines.py::test_dvd_eight_days_late - assert 400 == 350",
    "================ 1 failed, 2 passed in 0.42s ================",
  ].join("\n");
  const p = parseTestOutput(out);
  assert.ok(p.looksLikeTestRun);
  assert.ok(p.failingTests.some((t) => t.includes("test_dvd_eight_days_late")));
  assert.equal(p.failed, 1);
  assert.equal(p.passed, 2);
});

test("parse: node:test output", () => {
  const out = [
    "not ok 2 - dvd eight days late pays seven days at 50 cents",
    "ok 1 - book three days late pays two days",
    "# pass 1",
    "# fail 1",
  ].join("\n");
  const p = parseTestOutput(out);
  assert.ok(p.looksLikeTestRun);
  assert.ok(p.failingTests.some((t) => t.includes("dvd eight days")));
  assert.equal(p.failed, 1);
  assert.equal(p.passed, 1);
});

test("parse: no-tests output is inconclusive, not a failure", () => {
  const p = parseTestOutput("No tests found, exiting with code 1");
  assert.equal(p.noTestsFound, true);
  assert.equal(p.failingTests.length, 0);
});

test("parse: clean output has no failing tests", () => {
  const p = parseTestOutput("Tests:       2 passed, 2 total");
  assert.equal(p.failingTests.length, 0);
  assert.equal(p.passed, 2);
});
