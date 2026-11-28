import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { matchesAny } from "./glob.js";

/** Auto-detect the test command for a repo, from its files. Returns null if unknown. */
export function detectTestCommand(root: string, headFiles: string[]): string | null {
  const pkgPath = join(root, "package.json");
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { scripts?: Record<string, string> };
      if (pkg.scripts && typeof pkg.scripts.test === "string" && pkg.scripts.test.trim()) {
        return "npm test";
      }
    } catch {
      // Fall through to file-based detection.
    }
    if (headFiles.some((f) => matchesAny(f, ["**/*.test.{js,jsx,ts,tsx,mjs,cjs}", "**/*.spec.{js,jsx,ts,tsx,mjs,cjs}"]))) {
      return "node --test";
    }
  }
  if (
    headFiles.some((f) => matchesAny(f, ["**/test_*.py", "**/*_test.py", "**/tests/**"])) ||
    existsSync(join(root, "pytest.ini")) ||
    existsSync(join(root, "pyproject.toml")) ||
    existsSync(join(root, "tox.ini"))
  ) {
    return "python3 -m pytest -q";
  }
  if (existsSync(join(root, "go.mod")) || headFiles.some((f) => f.endsWith("_test.go"))) {
    return "go test ./...";
  }
  return null;
}
