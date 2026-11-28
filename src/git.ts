import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

export interface GitResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  code: number | null;
}

export function git(cwd: string, args: string[]): GitResult {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return {
    ok: r.status === 0,
    stdout: r.stdout ?? "",
    stderr: r.stderr ?? "",
    code: r.status,
  };
}

export function isGitRepo(dir: string): boolean {
  return git(dir, ["rev-parse", "--git-dir"]).ok;
}

export function repoRoot(dir: string): string | null {
  const r = git(dir, ["rev-parse", "--show-toplevel"]);
  return r.ok ? r.stdout.trim() : null;
}

export function resolveRef(dir: string, ref: string): string | null {
  const r = git(dir, ["rev-parse", "--verify", `${ref}^{commit}`]);
  return r.ok ? r.stdout.trim() : null;
}

/** The branch `main`/`master` the repo was forked from, via origin/HEAD if set. */
export function defaultBranch(dir: string): string | null {
  const originHead = git(dir, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
  if (originHead.ok) {
    const short = originHead.stdout.trim().replace(/^origin\//, "");
    if (short && resolveRef(dir, short)) return short;
  }
  for (const candidate of ["main", "master"]) {
    if (resolveRef(dir, candidate)) return candidate;
  }
  return null;
}

export function mergeBase(dir: string, a: string, b: string): string | null {
  const r = git(dir, ["merge-base", a, b]);
  return r.ok ? r.stdout.trim() : null;
}

/** All tracked paths at a ref (NUL-safe). */
export function listFilesAtRef(dir: string, ref: string): string[] {
  const r = git(dir, ["ls-tree", "-r", "--name-only", "-z", ref]);
  if (!r.ok) return [];
  return r.stdout.split("\0").filter((s) => s.length > 0);
}

/** name-status diff between two refs (three-dot: only what head added). */
export interface NameStatus {
  status: string;
  path: string;
  oldPath?: string;
}

export function diffNameStatus(dir: string, base: string, head: string): NameStatus[] {
  const r = git(dir, ["diff", "--name-status", "-z", `${base}...${head}`]);
  if (!r.ok) return [];
  return parseNameStatusZ(r.stdout);
}

/** name-status diff of the working tree vs HEAD (staged + unstaged). */
export function workingTreeNameStatus(dir: string): NameStatus[] {
  const r = git(dir, ["diff", "--name-status", "-z", "HEAD"]);
  if (!r.ok) return [];
  return parseNameStatusZ(r.stdout);
}

function parseNameStatusZ(raw: string): NameStatus[] {
  const parts = raw.split("\0").filter((s) => s.length > 0);
  const out: NameStatus[] = [];
  for (let i = 0; i < parts.length; i++) {
    const token = parts[i];
    const m = /^([ADMRT])(\d*)$/.exec(token);
    if (!m) continue;
    const status = m[1];
    if (status === "R" || status === "T") {
      const oldPath = parts[i + 1];
      const path = parts[i + 2];
      if (oldPath !== undefined && path !== undefined) {
        out.push({ status, path, oldPath });
        i += 2;
      }
    } else {
      const path = parts[i + 1];
      if (path !== undefined) {
        out.push({ status, path });
        i += 1;
      }
    }
  }
  return out;
}

/** Untracked (not ignored) files in the working tree. */
export function untrackedFiles(dir: string): string[] {
  const r = git(dir, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (!r.ok) return [];
  return r.stdout.split("\0").filter((s) => s.length > 0);
}

/** Is the working tree clean (no staged, unstaged or untracked changes)? */
export function isClean(dir: string): boolean {
  const status = git(dir, ["status", "--porcelain", "-z"]);
  if (!status.ok) return false;
  return status.stdout.trim().length === 0 && untrackedFiles(dir).length === 0;
}

/**
 * Unified diff (zero context) between two refs, restricted to paths.
 * Used for the static assertion-churn summary.
 */
export function diffZeroContext(dir: string, base: string, head: string, paths: string[]): string {
  if (paths.length === 0) return "";
  const r = git(dir, ["diff", "-U0", `${base}...${head}`, "--", ...paths]);
  return r.ok ? r.stdout : "";
}

export function createWorktree(dir: string, head: string, path: string): boolean {
  return git(dir, ["worktree", "add", "--detach", path, head]).ok;
}

export function removeWorktree(dir: string, path: string): void {
  git(dir, ["worktree", "remove", "--force", path]);
  // `git worktree prune` drops the administrative files if remove failed.
  git(dir, ["worktree", "prune"]);
}

/** Restore the base version of paths inside a worktree (paths must exist at base). */
export function checkoutFromRef(worktree: string, ref: string, paths: string[]): boolean {
  if (paths.length === 0) return true;
  return git(worktree, ["checkout", ref, "--", ...paths]).ok;
}

/** Does the path exist at the ref? */
export function existsAtRef(dir: string, ref: string, path: string): boolean {
  return git(dir, ["cat-file", "-e", `${ref}:${path}`]).ok;
}

/** Apply a patch (from `git diff HEAD`) inside the worktree. */
export function applyPatch(worktree: string, patch: string): boolean {
  if (!patch.trim()) return true;
  const r = spawnSync("git", ["apply", "--whitespace=nowarn", "-"], {
    cwd: worktree,
    input: patch,
    encoding: "utf8",
  });
  return r.status === 0;
}

/** Raw `git diff HEAD` patch of the working tree (tracked changes only, binary-safe). */
export function workingTreePatch(dir: string): string {
  const r = git(dir, ["diff", "--binary", "HEAD"]);
  return r.ok ? r.stdout : "";
}

/** Absolute path of the repo's node_modules, if present. */
export function nodeModulesPath(root: string): string | null {
  const p = `${root}/node_modules`;
  return existsSync(p) ? p : null;
}
