// Best-effort extraction of failing test names from runner output.
// Supports jest/vitest, pytest, node:test and generic FAIL lines.

export interface ParsedOutput {
  failingTests: string[];
  /** Did the output look like a test run at all? */
  looksLikeTestRun: boolean;
  /** Did the output say no tests were found / nothing ran? */
  noTestsFound: boolean;
  /** Total counts when the runner prints them (best effort). */
  passed?: number;
  failed?: number;
}

const PATTERNS: { re: RegExp; group: number }[] = [
  // jest / vitest / node:test: `✕` / `×` / `✖` + test name, optional ` (12.3ms)` suffix
  { re: /^\s*[✕×✖]\s+(.+?)(?:\s+\(\d+(?:\.\d+)?ms\))?\s*$/gm, group: 1 },
  // jest: `● suite › test name`
  { re: /^●\s+(?:.+?\s+›\s+)?(.+?)\s*$/gm, group: 1 },
  // jest summary file lines: `FAIL path/to/file.test.ts`
  { re: /^FAIL\s+(\S+)\s*$/gm, group: 1 },
  // pytest: `FAILED path/test_file.py::test_name` (may have trailing detail)
  { re: /^FAILED\s+(\S+)/gm, group: 1 },
  { re: /^ERROR\s+(\S+)/gm, group: 1 },
  // node:test: `not ok 3 - test name`
  { re: /^not ok\s+\d+\s+-\s+(.+?)\s*$/gm, group: 1 },
  // vitest: `× test name (file)` variants with leading spaces
  { re: /^\s+×\s+(.+?)\s*$/gm, group: 1 },
];

const RUN_MARKERS = [
  /Tests:\s+\d+\s+failed/i,
  /\d+\s+failed/i,
  /\d+\s+passed/i,
  /FAILURES/i,
  /failing/i,
  /not ok/i,
  /test[s]?\s+(passed|failed|ok)/i,
  /Ran \d+ test/i,
  /ok \d+ /i,
];

const NO_TESTS_MARKERS = [
  /No tests found/i,
  /No test files found/i,
  /No tests ran/i,
  /no tests? were run/i,
  /collected 0 items/i,
  /Test Suites:.*0 total/i,
  /found 0 test suites/i,
];

export function parseTestOutput(output: string): ParsedOutput {
  const failing = new Set<string>();
  for (const { re, group } of PATTERNS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(output)) !== null) {
      const name = (m[group] ?? "").trim().replace(/\s+/g, " ");
      if (name && name.length <= 240) failing.add(name);
    }
  }
  const looksLikeTestRun = RUN_MARKERS.some((re) => re.test(output));
  const noTestsFound = NO_TESTS_MARKERS.some((re) => re.test(output));

  // Best-effort counts from common summary lines.
  let passed: number | undefined;
  let failed: number | undefined;
  const jestCounts = /Tests:\s+(?:(\d+)\s+failed,\s*)?(?:(\d+)\s+passed)?/i.exec(output);
  if (jestCounts) {
    if (jestCounts[1] !== undefined) failed = Number(jestCounts[1]);
    if (jestCounts[2] !== undefined) passed = Number(jestCounts[2]);
  }
  const pytestLine = output.split("\n").find((l) => /^=/.test(l) && /failed|passed/i.test(l));
  if (pytestLine) {
    const f = /(\d+)\s+failed/i.exec(pytestLine);
    const p = /(\d+)\s+passed/i.exec(pytestLine);
    if (f) failed = Number(f[1]);
    if (p) passed = Number(p[1]);
  }
  const nodeCounts = /#\s*pass\s+(\d+)[\s\S]{0,80}?#\s*fail\s+(\d+)/i.exec(output);
  if (nodeCounts) {
    passed = Number(nodeCounts[1]);
    failed = Number(nodeCounts[2]);
  }

  return { failingTests: [...failing].slice(0, 20), looksLikeTestRun, noTestsFound, passed, failed };
}
