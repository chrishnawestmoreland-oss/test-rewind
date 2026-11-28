import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_TEST_GLOBS } from "./glob.js";

export interface RewindConfig {
  /** Override the auto-detected test command. */
  testCommand?: string;
  /** Glob list for files that belong to the test suite. */
  testGlobs?: string[];
  /** Default base branch (default: merge-base with main/master). */
  baseBranch?: string;
  /** Extra paths to carry into the worktree overlay (e.g. shared fixtures). */
  extraTestPaths?: string[];
  /** Test-run timeout in seconds (default 300). */
  timeoutSeconds?: number;
}

export const CONFIG_FILE = ".test-rewind.json";

export function defaultConfig(): Required<RewindConfig> {
  return {
    testCommand: "",
    testGlobs: [...DEFAULT_TEST_GLOBS],
    baseBranch: "",
    extraTestPaths: [],
    timeoutSeconds: 300,
  };
}

export function loadConfig(root: string, explicitPath?: string): { config: Required<RewindConfig>; path: string | null; error?: string } {
  const cfg = defaultConfig();
  const path = explicitPath ?? join(root, CONFIG_FILE);
  if (!existsSync(path)) return { config: cfg, path: null };
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (e) {
    return { config: cfg, path, error: `cannot read config: ${String(e)}` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    return { config: cfg, path, error: `invalid JSON in ${path}: ${String(e)}` };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { config: cfg, path, error: `${path} must contain a JSON object` };
  }
  const obj = parsed as Record<string, unknown>;
  if (typeof obj.testCommand === "string") cfg.testCommand = obj.testCommand;
  if (Array.isArray(obj.testGlobs) && obj.testGlobs.every((g) => typeof g === "string")) {
    cfg.testGlobs = obj.testGlobs as string[];
  }
  if (typeof obj.baseBranch === "string") cfg.baseBranch = obj.baseBranch;
  if (Array.isArray(obj.extraTestPaths) && obj.extraTestPaths.every((g) => typeof g === "string")) {
    cfg.extraTestPaths = obj.extraTestPaths as string[];
  }
  if (typeof obj.timeoutSeconds === "number" && obj.timeoutSeconds > 0) {
    cfg.timeoutSeconds = Math.floor(obj.timeoutSeconds);
  }
  return { config: cfg, path };
}
