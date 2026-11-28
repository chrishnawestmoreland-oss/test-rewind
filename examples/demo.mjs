// Demo: builds the DVD-late-fee scenario from the README in /tmp and runs
// both directions of test-rewind against it. Run with `npm run demo`.
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(ROOT, "dist/src/cli.js");

function git(cwd, ...args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
}
function write(cwd, rel, content) {
  const p = join(cwd, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, content);
}
function runCli(repo, ...args) {
  const r = spawnSync("node", [CLI, ...args, "--repo", repo], { encoding: "utf8" });
  console.log(`$ test-rewind ${args.join(" ")}  → exit ${r.status}`);
  console.log(r.stdout);
  if (r.stderr) console.log(r.stderr);
}

const PKG = JSON.stringify({ name: "demo-fines", type: "module", scripts: { test: "node --test" } }, null, 2);
const BASE_SRC = `// Late fee: 50 cents per chargeable day; the first day is a grace day.
export function lateFee(daysLate, kind) {
  if (daysLate <= 1) return 0;
  return (daysLate - 1) * 50;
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

// The agent's change: DVDs lose the grace day, and the test is quietly
// weakened from `== 350` to `> 0` so the suite stays green.
const TAMPERED_SRC = `export function lateFee(daysLate, kind) {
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

const dir = mkdtempSync(join(tmpdir(), "test-rewind-demo-"));
try {
  git(dir, "init", "-b", "main", "-q");
  git(dir, "config", "user.email", "demo@example.com");
  git(dir, "config", "user.name", "Demo");
  git(dir, "config", "commit.gpgsign", "false");
  write(dir, "package.json", PKG);
  write(dir, "src/fines.js", BASE_SRC);
  write(dir, "test/fines.test.js", BASE_TEST);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "base: late fee with grace day");
  git(dir, "checkout", "-qb", "agent/fix-dvd-fee");
  write(dir, "src/fines.js", TAMPERED_SRC);
  write(dir, "test/fines.test.js", WEAKENED_TEST);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "agent: fix dvd fee (and weaken its test)");

  const suite = spawnSync("npm", ["test", "--silent"], { cwd: dir, encoding: "utf8" });
  console.log(`agent suite on its own: exit ${suite.status} (green — that is the problem)`);
  console.log();
  runCli(dir, "check");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
