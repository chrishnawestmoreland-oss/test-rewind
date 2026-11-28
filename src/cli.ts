#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { CONFIG_FILE, loadConfig, type RewindConfig } from "./config.js";
import { detectTestCommand } from "./detect.js";
import {
  applyPatch,
  checkoutFromRef,
  createWorktree,
  defaultBranch,
  diffNameStatus,
  diffZeroContext,
  git,
  isGitRepo,
  listFilesAtRef,
  mergeBase,
  nodeModulesPath,
  removeWorktree,
  repoRoot,
  resolveRef,
  untrackedFiles,
  workingTreeNameStatus,
  workingTreePatch,
} from "./git.js";
import { isTestFile } from "./glob.js";
import { parseTestOutput } from "./parse.js";
import { buildOverlayPlan, mergeChanges, narrowWitnessPlan, summarizeTestChurn, type Direction } from "./plan.js";
import {
  renderMarkdown,
  renderText,
  verdictExitCode,
  type CheckReport,
  type Verdict,
} from "./report.js";
import { runCommand } from "./run.js";

const VERSION = "1.0.0";

const HELP = `test-rewind ${VERSION} — run the old tests against the new code.

An agent PR is green. That proves the suite agrees with itself, not that the
change is honest. test-rewind checks the tests themselves, in an isolated git
worktree — your working tree is never touched.

  test-rewind check    restore the BASE tests, run them against the NEW code.
                       Exit 0: the old suite still passes (ratchet held).
                       Exit 1: old tests fail — behaviour changed under the
                       cover of edited tests.
  test-rewind witness  restore the BASE production code, run the NEW tests.
                       Exit 0: new tests fail on old code — they pin the change.
                       Exit 1: new tests stay green on old code — they prove
                       nothing.

Options:
  --repo <dir>         repo to check (default: current directory)
  --base <ref>         base ref (default: merge-base with main/master)
  --head <ref>         head ref (default: HEAD, plus uncommitted changes)
  --test-command <cmd> test command (default: auto-detected)
  --format <fmt>       text | json | markdown (default: text)
  --timeout <seconds>  test-run timeout (default: 300)
  --config <path>      config file (default: .test-rewind.json in repo root)
  --keep-worktree      don't delete the temp worktree (prints its path)
  --dry-run            print the plan without running tests
  --init               write a starter .test-rewind.json and exit
  --help, --version

Config (.test-rewind.json): testCommand, testGlobs, baseBranch,
extraTestPaths, timeoutSeconds. See README.md.
`;

interface Options {
  repo: string;
  base?: string;
  head: string;
  testCommand?: string;
  format: "text" | "json" | "markdown";
  timeout?: number;
  configPath?: string;
  keepWorktree: boolean;
  dryRun: boolean;
}

function fail(message: string): never {
  console.error(`test-rewind: ${message}`);
  process.exit(2);
}

function parseArgs(argv: string[]): { command: string; opts: Options } {
  const opts: Options = {
    repo: process.cwd(),
    head: "HEAD",
    format: "text",
    keepWorktree: false,
    dryRun: false,
  };
  let command = "check";
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = (): string => {
      const v = argv[i + 1];
      if (v === undefined) fail(`missing value for ${a}`);
      i += 1;
      return v;
    };
    if (a === "check" || a === "witness") command = a;
    else if (a === "--init") command = "init";
    else if (a === "--help" || a === "-h") {
      console.log(HELP);
      process.exit(0);
    } else if (a === "--version" || a === "-v") {
      console.log(VERSION);
      process.exit(0);
    } else if (a === "--repo") opts.repo = resolve(next());
    else if (a === "--base") opts.base = next();
    else if (a === "--head") opts.head = next();
    else if (a === "--test-command") opts.testCommand = next();
    else if (a === "--format") {
      const f = next();
      if (f !== "text" && f !== "json" && f !== "markdown") fail(`unknown format: ${f}`);
      opts.format = f;
    } else if (a === "--timeout") {
      const n = Number(next());
      if (!Number.isFinite(n) || n <= 0) fail("--timeout must be a positive number");
      opts.timeout = Math.floor(n);
    } else if (a === "--config") opts.configPath = resolve(next());
    else if (a === "--keep-worktree") opts.keepWorktree = true;
    else if (a === "--dry-run") opts.dryRun = true;
    else fail(`unknown argument: ${a}`);
  }
  return { command, opts };
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

async function runCheck(direction: Direction, opts: Options): Promise<number> {
  const root = repoRoot(opts.repo);
  if (!root || !isGitRepo(opts.repo)) fail(`not a git repository: ${opts.repo}`);

  const loaded = loadConfig(root, opts.configPath);
  if (loaded.error) fail(loaded.error);
  const cfg: Required<RewindConfig> = loaded.config;
  const timeoutSeconds = opts.timeout ?? cfg.timeoutSeconds;

  const headSha = resolveRef(root, opts.head);
  if (!headSha) fail(`cannot resolve head ref: ${opts.head}`);
  let baseSha: string | null = null;
  if (opts.base) {
    baseSha = resolveRef(root, opts.base);
    if (!baseSha) fail(`cannot resolve base ref: ${opts.base}`);
  } else {
    const branch = cfg.baseBranch || defaultBranch(root);
    if (!branch) fail("cannot find a base branch (no origin/HEAD, main or master). Pass --base <ref>.");
    baseSha = mergeBase(root, headSha, branch);
    if (!baseSha) fail(`cannot find merge-base of ${opts.head} and ${branch}. Pass --base <ref>.`);
  }
  if (baseSha === headSha) {
    fail("base and head are the same commit — nothing to compare. Pass --base <ref> for the change you want to check.");
  }

  const globs = [...cfg.testGlobs, ...cfg.extraTestPaths];
  const isOldTests = direction === "old-tests";
  const baseFiles = listFilesAtRef(root, baseSha);
  // Head file list: committed files at head, adjusted for the working tree.
  const headSet = new Set(listFilesAtRef(root, headSha));
  const wtChanges = workingTreeNameStatus(root);
  for (const c of wtChanges) {
    if (c.status === "D") headSet.delete(c.path);
    else headSet.add(c.path);
    if (c.oldPath && c.status === "R") headSet.delete(c.oldPath);
  }
  for (const f of untrackedFiles(root)) headSet.add(f);
  const headFiles = [...headSet];

  const committedChanges = diffNameStatus(root, baseSha, headSha);
  const changed = mergeChanges(committedChanges, wtChanges);
  const plan = buildOverlayPlan(baseFiles, headFiles, globs);

  let restore: string[];
  let remove: string[];
  if (direction === "old-tests") {
    restore = plan.restoreTestFiles;
    remove = plan.removeTestFiles;
  } else {
    const narrowed = narrowWitnessPlan(plan, changed, globs);
    restore = narrowed.restoreProdFiles;
    remove = narrowed.removeProdFiles;
  }

  // Static summary of what the diff did to the test suite.
  const testPathsChanged = changed
    .filter((c) => isTestFile(c.path, globs) || (c.oldPath !== undefined && isTestFile(c.oldPath, globs)))
    .map((c) => c.path);
  let zeroDiff = diffZeroContext(root, baseSha, headSha, testPathsChanged);
  if (testPathsChanged.length > 0) {
    const wtDiff = git(root, ["diff", "-U0", "HEAD", "--", ...testPathsChanged]);
    if (wtDiff.ok) zeroDiff += "\n" + wtDiff.stdout;
  }
  const staticSummary = summarizeTestChurn(changed, zeroDiff, globs);

  const testCommand = opts.testCommand ?? (cfg.testCommand || undefined) ?? detectTestCommand(root, headFiles);
  if (!testCommand) {
    fail("could not detect a test command. Pass --test-command, or set testCommand in .test-rewind.json.");
  }

  if (opts.dryRun) {
    console.log(`test-rewind (${direction}) — dry run`);
    console.log(`repo: ${root}`);
    console.log(`base: ${baseSha}  head: ${headSha}`);
    console.log(`test command: ${testCommand}`);
    console.log(`would restore ${restore.length} file(s) from base:`);
    for (const f of restore.slice(0, 50)) console.log(`  + ${f}`);
    if (restore.length > 50) console.log(`  ... and ${restore.length - 50} more`);
    console.log(`would remove ${remove.length} file(s) added at head:`);
    for (const f of remove.slice(0, 50)) console.log(`  - ${f}`);
    if (remove.length > 50) console.log(`  ... and ${remove.length - 50} more`);
    return 0;
  }

  // --- Build the isolated worktree ---------------------------------------
  const tmpRoot = mkdtempSync(join(tmpdir(), "test-rewind-"));
  const worktree = join(tmpRoot, "wt");
  const notes: string[] = [];
  const cleanup = () => {
    if (!opts.keepWorktree) {
      try {
        removeWorktree(root, worktree);
      } catch {
        // Best effort; the tmp dir is expendable.
      }
      try {
        rmSync(tmpRoot, { recursive: true, force: true });
      } catch {
        // Ignore.
      }
    }
  };

  if (!createWorktree(root, headSha, worktree)) {
    rmSync(tmpRoot, { recursive: true, force: true });
    fail(`could not create a git worktree at ${headSha}. Is the repo locked or the ref invalid?`);
  }

  // Bring uncommitted changes into the worktree (tracked patch + untracked files).
  const patch = workingTreePatch(root);
  if (patch.trim()) {
    if (!applyPatch(worktree, patch)) {
      cleanup();
      fail("could not apply your uncommitted changes inside the worktree (binary files or a conflict). Commit or stash first, then re-run.");
    }
    notes.push("uncommitted working-tree changes were included in the check.");
  }
  for (const f of untrackedFiles(root)) {
    const src = join(root, f);
    const dst = join(worktree, f);
    try {
      mkdirSync(join(dst, ".."), { recursive: true });
      cpSync(src, dst, { recursive: true });
    } catch {
      // A file that vanished mid-run; ignore it.
    }
  }

  // Reuse installed dependencies so the suite can run without a reinstall.
  const nm = nodeModulesPath(root);
  if (nm && !existsSync(join(worktree, "node_modules"))) {
    try {
      symlinkSync(nm, join(worktree, "node_modules"), "dir");
    } catch {
      notes.push("could not link node_modules into the worktree; the test run may fail to resolve dependencies.");
    }
  }

  // Overlay the base versions (and remove head-only files).
  let overlayOk = true;
  for (const batch of chunk(restore, 200)) {
    if (!checkoutFromRef(worktree, baseSha, batch)) {
      overlayOk = false;
      break;
    }
  }
  if (overlayOk) {
    for (const f of remove) {
      const p = join(worktree, f);
      try {
        rmSync(p, { force: true });
      } catch {
        // Ignore missing files.
      }
    }
  }
  if (!overlayOk) {
    cleanup();
    fail("could not restore base files into the worktree. The base ref may not contain one of the listed paths.");
  }

  // --- Run the suite --------------------------------------------------------
  const started = Date.now();
  const result = await runCommand(testCommand, worktree, timeoutSeconds);
  const durationSeconds = Math.round((Date.now() - started) / 1000);
  const parsed = parseTestOutput(result.output);

  let verdict: Verdict;
  if (result.spawnError || result.code === 127 || result.code === 126) {
    verdict = "inconclusive";
    notes.push(`test command failed to start: ${result.spawnError ?? `exit ${result.code}`}. Check --test-command.`);
  } else if (result.timedOut) {
    verdict = "inconclusive";
    notes.push(`test run timed out after ${timeoutSeconds}s. Pass --timeout to allow longer.`);
  } else if (parsed.noTestsFound && parsed.failingTests.length === 0) {
    verdict = "inconclusive";
    notes.push("the test run reported no tests. Check --test-command and the test globs in .test-rewind.json.");
  } else if (result.code === 0) {
    verdict = isOldTests ? "held" : "no-witness";
  } else if (parsed.looksLikeTestRun || parsed.failingTests.length > 0) {
    verdict = isOldTests ? "broken" : "witness";
  } else {
    verdict = "inconclusive";
    notes.push(`test command exited ${result.code ?? "?"} but no test output was recognised — the failure may be in setup, not in a test.`);
  }

  if (!isOldTests && verdict === "no-witness") {
    notes.push("A behaviour change with no failing test on the old code means the new tests do not pin the change. Add a test that fails without the fix.");
  }
  if (isOldTests && verdict === "broken") {
    notes.push("If the behaviour change was intentional, update the old tests deliberately and say why — a silent rewrite is a behaviour change smuggled in as a test fix.");
  }

  const outputTail = result.output
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.length > 0)
    .slice(-15);

  const report: CheckReport = {
    tool: "test-rewind",
    version: VERSION,
    direction,
    verdict,
    exitCode: verdictExitCode(direction, verdict),
    repo: root,
    base: baseSha,
    head: headSha,
    testCommand,
    durationSeconds,
    static: staticSummary,
    restored: restore,
    removed: remove,
    run: {
      exitCode: result.code,
      signal: result.signal,
      timedOut: result.timedOut,
      parsed,
      outputTail,
    },
    worktree,
    keptWorktree: opts.keepWorktree,
    notes,
  };

  cleanup();
  if (opts.format === "json") console.log(JSON.stringify(report, null, 2));
  else if (opts.format === "markdown") console.log(renderMarkdown(report));
  else console.log(renderText(report));
  return report.exitCode;
}

function runInit(opts: Options): number {
  const root = repoRoot(opts.repo);
  if (!root || !isGitRepo(opts.repo)) fail(`not a git repository: ${opts.repo}`);
  const target = join(root, CONFIG_FILE);
  if (existsSync(target)) {
    fail(`${CONFIG_FILE} already exists at ${target}. Edit it directly.`);
  }
  const headFiles = listFilesAtRef(root, "HEAD");
  const detected = detectTestCommand(root, headFiles) ?? "";
  const starter = {
    testCommand: detected,
    testGlobs: undefined as string[] | undefined,
    baseBranch: defaultBranch(root) ?? "",
    extraTestPaths: [],
    timeoutSeconds: 300,
  };
  // Drop the undefined key so the file is clean.
  const text = JSON.stringify(starter, (k, v) => (v === undefined ? undefined : v), 2) + "\n";
  writeFileSync(target, text);
  console.log(`wrote ${target}`);
  if (!detected) console.log("note: no test command was detected — set testCommand in the file.");
  return 0;
}

async function main(): Promise<number> {
  const { command, opts } = parseArgs(process.argv.slice(2));
  if (command === "init") return runInit(opts);
  if (command === "check") return runCheck("old-tests", opts);
  if (command === "witness") return runCheck("revert-witness", opts);
  fail(`unknown command: ${command}`);
}

main()
  .then((code) => process.exit(code))
  .catch((e: unknown) => {
    console.error(`test-rewind: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(2);
  });
