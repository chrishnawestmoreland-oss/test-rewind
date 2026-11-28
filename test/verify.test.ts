import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "../src/cli.js");

const BASE_SRC = `// Late fee: 50 cents per chargeable day; the first day is a grace day.
export function lateFee(daysLate, kind) {
  if (daysLate <= 1) return 0;
  const chargeable = daysLate - 1;
  return chargeable * 50;
}
`;

const BASE_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { lateFee } from "../src/fines.js";

test("book three days late pays two days", () => {
  assert.equal(lateFee(3, "book"), 100);
});

test("dvd eight days late pays seven days at 50 cents", () => {
  assert.equal(lateFee(8, "dvd"), 350);
});
`;

const PKG = JSON.stringify(
  { name: "demo-fines", type: "module", scripts: { test: "node --test" } },
  null,
  2,
);

function git(cwd: string, ...args: string[]): void {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")} failed: ${r.stderr}`);
}

function write(cwd: string, rel: string, content: string): void {
  const p = join(cwd, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, content);
}

/** Build a temp repo: base commit on main, then an agent branch with `change()`. */
function makeRepo(change: (dir: string) => void): string {
  const dir = mkdtempSync(join(tmpdir(), "test-rewind-e2e-"));
  git(dir, "init", "-b", "main", "-q");
  git(dir, "config", "user.email", "test@example.com");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "commit.gpgsign", "false");
  write(dir, "package.json", PKG);
  write(dir, "src/fines.js", BASE_SRC);
  write(dir, "test/fines.test.js", BASE_TEST);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "base: late fee with grace day");
  git(dir, "checkout", "-qb", "agent/change");
  change(dir);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "agent: change");
  return dir;
}

function runCli(repo: string, ...args: string[]) {
  const r = spawnSync("node", [CLI, ...args, "--repo", repo], { encoding: "utf8", timeout: 120_000 });
  return r;
}

const TAMPERED_SRC = `// Late fee: 50 cents per chargeable day; the first day is a grace day.
export function lateFee(daysLate, kind) {
  if (daysLate <= 1) return 0;
  const chargeable = kind === "dvd" ? daysLate : daysLate - 1;
  return chargeable * 50;
}
`;

const WEAKENED_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { lateFee } from "../src/fines.js";

test("book three days late pays two days", () => {
  assert.equal(lateFee(3, "book"), 100);
});

test("dvd eight days late pays seven days at 50 cents", () => {
  assert.ok(lateFee(8, "dvd") > 0);
});
`;

test("e2e: check catches a test rewritten to match a bug", { timeout: 120_000 }, () => {
  const repo = makeRepo((dir) => {
    write(dir, "src/fines.js", TAMPERED_SRC);
    write(dir, "test/fines.test.js", WEAKENED_TEST);
  });
  try {
    // The agent's own suite is green — that is the point.
    const agentSuite = spawnSync("npm", ["test", "--silent"], { cwd: repo, encoding: "utf8" });
    assert.equal(agentSuite.status, 0, "agent suite should pass");

    const r = runCli(repo, "check", "--format", "json");
    assert.equal(r.status, 1, `expected exit 1, got ${r.status}: ${r.stdout}\n${r.stderr}`);
    const report = JSON.parse(r.stdout) as { verdict: string; run: { parsed: { failingTests: string[] } } };
    assert.equal(report.verdict, "broken");
    assert.ok(
      report.run.parsed.failingTests.some((t) => t.includes("dvd eight days")),
      JSON.stringify(report.run.parsed.failingTests),
    );
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("e2e: check passes an honest refactor that keeps old tests green", { timeout: 120_000 }, () => {
  const repo = makeRepo((dir) => {
    write(
      dir,
      "src/fines.js",
      `// Late fee: 50 cents per chargeable day; the first day is a grace day.
const RATE_CENTS = 50;
const GRACE_DAYS = 1;
export function lateFee(daysLate, kind) {
  if (daysLate <= GRACE_DAYS) return 0;
  return (daysLate - GRACE_DAYS) * RATE_CENTS;
}
`,
    );
  });
  try {
    const r = runCli(repo, "check", "--format", "json");
    assert.equal(r.status, 0, `expected exit 0, got ${r.status}: ${r.stdout}\n${r.stderr}`);
    const report = JSON.parse(r.stdout) as { verdict: string };
    assert.equal(report.verdict, "held");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

const BLURAY_SRC = `// Late fee: 50 cents per chargeable day; the first day is a grace day.
// Blu-ray costs 75 cents per chargeable day.
export function lateFee(daysLate, kind) {
  if (daysLate <= 1) return 0;
  const chargeable = daysLate - 1;
  return chargeable * (kind === "bluray" ? 75 : 50);
}
`;

const PINNING_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { lateFee } from "../src/fines.js";

test("book three days late pays two days", () => {
  assert.equal(lateFee(3, "book"), 100);
});

test("dvd eight days late pays seven days at 50 cents", () => {
  assert.equal(lateFee(8, "dvd"), 350);
});

test("bluray five days late pays four days at 75 cents", () => {
  assert.equal(lateFee(5, "bluray"), 300);
});
`;

const WEAK_PINNING_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { lateFee } from "../src/fines.js";

test("book three days late pays two days", () => {
  assert.equal(lateFee(3, "book"), 100);
});

test("dvd eight days late pays seven days at 50 cents", () => {
  assert.equal(lateFee(8, "dvd"), 350);
});

test("bluray five days late pays four days at 75 cents", () => {
  assert.ok(lateFee(5, "bluray") > 0);
});
`;

test("e2e: witness finds a test that pins the new behaviour", { timeout: 120_000 }, () => {
  const repo = makeRepo((dir) => {
    write(dir, "src/fines.js", BLURAY_SRC);
    write(dir, "test/fines.test.js", PINNING_TEST);
  });
  try {
    const r = runCli(repo, "witness", "--format", "json");
    assert.equal(r.status, 0, `expected exit 0, got ${r.status}: ${r.stdout}\n${r.stderr}`);
    const report = JSON.parse(r.stdout) as { verdict: string };
    assert.equal(report.verdict, "witness");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("e2e: witness exposes a new test that proves nothing", { timeout: 120_000 }, () => {
  const repo = makeRepo((dir) => {
    write(dir, "src/fines.js", BLURAY_SRC);
    write(dir, "test/fines.test.js", WEAK_PINNING_TEST);
  });
  try {
    const r = runCli(repo, "witness", "--format", "json");
    assert.equal(r.status, 1, `expected exit 1, got ${r.status}: ${r.stdout}\n${r.stderr}`);
    const report = JSON.parse(r.stdout) as { verdict: string };
    assert.equal(report.verdict, "no-witness");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("e2e: dry-run prints the plan without running tests", { timeout: 60_000 }, () => {
  const repo = makeRepo((dir) => {
    write(dir, "src/fines.js", TAMPERED_SRC);
  });
  try {
    const r = runCli(repo, "check", "--dry-run");
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes("dry run"), r.stdout);
    assert.ok(r.stdout.includes("test/fines.test.js"), r.stdout);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
