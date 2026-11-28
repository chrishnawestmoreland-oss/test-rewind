// Minimal glob matcher for test-file patterns.
// Supports `**/`, `**`, `*`, `?` and `{a,b}` alternation. Paths use `/`.

export function globToRegExp(pattern: string): RegExp {
  let out = "^";
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        // `**/` matches zero or more directories; bare `**` matches anything.
        if (pattern[i + 2] === "/") {
          out += "(?:.*/)?";
          i += 3;
        } else {
          out += ".*";
          i += 2;
        }
      } else {
        out += "[^/]*";
        i += 1;
      }
    } else if (ch === "?") {
      out += "[^/]";
      i += 1;
    } else if (ch === "{") {
      const close = pattern.indexOf("}", i);
      if (close === -1) {
        out += "\\{";
        i += 1;
      } else {
        const parts = pattern
          .slice(i + 1, close)
          .split(",")
          .map((p) => globToRegExp(p).source.replace(/^\^|\$$/g, ""));
        out += "(?:" + parts.join("|") + ")";
        i = close + 1;
      }
    } else {
      out += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
      i += 1;
    }
  }
  out += "$";
  return new RegExp(out);
}

export function matchesAny(path: string, patterns: string[]): boolean {
  return patterns.some((p) => globToRegExp(p).test(path));
}

/** Default globs for files that belong to a test suite. */
export const DEFAULT_TEST_GLOBS: string[] = [
  "**/*.test.{js,jsx,ts,tsx,mjs,cjs,mts,cts}",
  "**/*.spec.{js,jsx,ts,tsx,mjs,cjs,mts,cts}",
  "**/test_*.py",
  "**/*_test.py",
  "**/*_test.go",
  "**/conftest.py",
  "**/tests/**",
  "**/__tests__/**",
  "**/__snapshots__/**",
  "**/*.snap",
];

/** Paths that are never treated as test files, even under tests/. */
export const TEST_EXCLUDE_GLOBS: string[] = [
  "**/node_modules/**",
  "**/.git/**",
  "**/dist/**",
  "**/build/**",
  "**/coverage/**",
];

export function isTestFile(path: string, globs: string[] = DEFAULT_TEST_GLOBS): boolean {
  if (matchesAny(path, TEST_EXCLUDE_GLOBS)) return false;
  return matchesAny(path, globs);
}
