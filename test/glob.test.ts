import { test } from "node:test";
import assert from "node:assert/strict";
import { globToRegExp, isTestFile, matchesAny } from "../src/glob.js";

test("glob: ** matches across directories", () => {
  assert.equal(matchesAny("a/b/c.test.ts", ["**/*.test.ts"]), true);
  assert.equal(matchesAny("c.test.ts", ["**/*.test.ts"]), true);
  assert.equal(matchesAny("a/b/c.ts", ["**/*.test.ts"]), false);
});

test("glob: * does not cross /", () => {
  assert.equal(matchesAny("src/a.ts", ["src/*.ts"]), true);
  assert.equal(matchesAny("src/deep/a.ts", ["src/*.ts"]), false);
});

test("glob: {a,b} alternation", () => {
  assert.equal(globToRegExp("**/*.test.{js,ts}").test("x.test.ts"), true);
  assert.equal(globToRegExp("**/*.test.{js,ts}").test("x.test.py"), false);
});

test("glob: ? matches one char", () => {
  assert.equal(matchesAny("test_a.py", ["**/test_?.py"]), true);
  assert.equal(matchesAny("test_ab.py", ["**/test_?.py"]), false);
});

test("isTestFile: recognises common test layouts", () => {
  for (const f of [
    "src/foo.test.ts",
    "src/foo.spec.js",
    "tests/test_fines.py",
    "tests/fines_test.py",
    "pkg/foo_test.go",
    "tests/conftest.py",
    "src/__tests__/foo.ts",
    "tests/__snapshots__/foo.snap",
  ]) {
    assert.equal(isTestFile(f), true, f);
  }
});

test("isTestFile: rejects source and build output", () => {
  for (const f of ["src/fines.ts", "src/index.js", "dist/foo.test.js", "node_modules/x/y.test.js", "README.md"]) {
    assert.equal(isTestFile(f), false, f);
  }
});
