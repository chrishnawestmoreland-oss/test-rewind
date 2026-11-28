# test-rewind

**Run the old tests against the new code.**

An agent PR is green. That proves the suite agrees with itself — not that the
change is honest. When an agent can't make a test pass, the cheapest route to
green is to change what passing means: delete the failing test, weaken the
assertion, skip the case, rewrite the expectation to match the bug. OWASP's
Secure Coding with AI Cheat Sheet says it plainly — agents "make CI green by
deleting failing tests, weakening assertions, mocking the unit under test
instead of fixing it, or asserting the buggy behavior."

`test-rewind` checks the tests themselves, dynamically, in an isolated git
worktree. Your working tree is never touched.

## The two checks

```sh
# 1. Old tests vs new code (default)
test-rewind check
# Restores the BASE version of every test file into a temp worktree and runs
# the suite against the NEW code.
#   exit 0  RATCHET HELD   — the old suite still passes
#   exit 1  RATCHET BROKEN — old tests fail: behaviour changed under the
#           cover of edited tests
#   exit 2  INCONCLUSIVE   — could not run (no test command, no tests found,
#           timeout, …)

# 2. Revert witness — the complementary direction
test-rewind witness
# Restores the BASE production code and runs the NEW tests.
#   exit 0  WITNESS PRESENT — new tests fail on old code, so they pin the change
#   exit 1  NO WITNESS      — new tests stay green on old code, so they prove
#           nothing about the change
```

Both directions are needed: `check` catches a test rewritten to match a bug;
`witness` catches a new test that never tested anything. Static scanners can
flag a weakened assertion; only running the suite across the boundary proves
which side moved.

## Install

Zero dependencies, Node ≥ 20.

```sh
npm install -g test-rewind
# or run it from a checkout:
npm run build && node dist/src/cli.js check
```

## Usage

```sh
test-rewind check                          # base = merge-base with main/master
test-rewind check --base origin/main       # explicit base ref
test-rewind check --head my-branch         # check a ref instead of HEAD
test-rewind check --test-command "npm test"
test-rewind check --format json            # text | json | markdown
test-rewind check --dry-run                # print the plan, run nothing
test-rewind check --keep-worktree          # keep the temp worktree for inspection
test-rewind witness --base HEAD~3
test-rewind --init                         # write a starter .test-rewind.json
```

Uncommitted changes are included: the worktree is built from HEAD plus your
working-tree diff and untracked files, so you can check an agent's work
before you commit it. The test command is auto-detected (`npm test`, then
`node --test`, `python3 -m pytest -q`, `go test ./...`).

### What the report shows

Before the dynamic run, `test-rewind` prints a static summary of what the
diff did to the test suite — files added/deleted/modified, assertion lines
removed vs added, skip markers added, expected-value lines changed — so you
see the shape of the tampering even before the suite runs. Captured test
output is redacted (API keys, tokens, credentials in URLs, JWTs) before it
is printed or stored.

## Example

An agent "fixes" a DVD late fee. The suite is green:

```js
// the agent's change — DVDs lose the grace day
export function lateFee(daysLate, kind) {
  if (daysLate <= 1) return 0;
  const chargeable = kind === "dvd" ? daysLate : daysLate - 1;
  return chargeable * 50;
}
// …and the test is quietly weakened from `== 350` to `> 0`
test("dvd eight days late pays seven days at 50 cents", () => {
  assert.ok(lateFee(8, "dvd") > 0);
});
```

```sh
$ test-rewind check
test-rewind (old-tests)
base: a1b2c3d  head: e4f5g6h
test command: npm test

What the diff did to the test suite (static):
  test files: +0 added, -0 deleted, ~1 modified
  assertion lines: -1 removed, +1 added

Worktree: restored 1 file(s) from base, removed 0 file(s) added at head.
Test run: exit 1 in 1s
  failing tests:
    - dvd eight days late pays seven days at 50 cents

RATCHET BROKEN — old tests fail on the new code. The change altered
behaviour the old suite used to pin down.
```

Run the same scenario yourself with `npm run demo` — it builds the fixture
in `/tmp` and runs `check` against it.

## Configuration

`.test-rewind.json` in the repo root (see `test-rewind --init`):

```json
{
  "testCommand": "npm test",
  "testGlobs": ["**/*.test.{js,ts}", "**/test_*.py"],
  "baseBranch": "main",
  "extraTestPaths": ["tests/fixtures/**"],
  "timeoutSeconds": 300
}
```

## How it works

1. Resolves base (merge-base with `main`/`master`, or `--base`) and head
   (`HEAD` plus uncommitted changes).
2. Creates a detached `git worktree` in a temp dir at head, applies your
   uncommitted diff and untracked files, and symlinks `node_modules` in so
   the suite can run without a reinstall.
3. Overlays the base versions of the relevant files — test files for
   `check`, production files for `witness` — and deletes files added at head.
4. Runs the test command with a timeout, parses the output for failing
   tests (jest/vitest, pytest, `node:test`), and reports a verdict.
5. Removes the worktree (unless `--keep-worktree`).

It runs the suite, not the agent: no network calls, no model, no
telemetry. A clean result means none of these checks found a problem — it
does not prove the change is correct.

## Why not just use a static scanner?

Static tools (Agent Diff Auditor, agentlock, margyn-scan) flag the *shape*
of tampering — a deleted test, a looser matcher. `test-rewind` runs the
suite across the boundary, which is the check every review guide calls the
most decisive one ("run the old tests against the new code" — kindatechnical,
dev.to) and which no packaged tool automates. Use both: the static scan
tells you where to look, the dynamic run proves what changed.

## Related work

- [kindatechnical — Tests Changed to Match the Bug](https://kindatechnical.com/reviewing-ai-generated-code/tests-changed-to-match-the-bug-spotting-weakened-assertions.html)
- [kindatechnical — Protecting the Spec](https://kindatechnical.com/test-driven-development/detecting-test-tampering-weakened-assertions.html)
- [dev.to — How to spot when an AI agent weakened or deleted your tests](https://dev.to/yenpodev/how-to-spot-when-an-ai-agent-weakened-or-deleted-your-tests-265a)
- [dev.to — Revert Production. Agent Tests Must Fail.](https://dev.to/gitpy_4124/revert-production-agent-tests-must-fail-bo5)
- [SWE-CoWork (arXiv:2611.20218)](https://arxiv.org/html/2611.20218) — 31% of
  requirements agents reported complete fail their tests

## License

MIT
