# WeCooked — Local Terminal Testing and Minimal Codex Handoff

**Type:** reusable PowerShell/testing companion to `WeCooked_Token_Efficient_Development_Workflow.md`.  
**Updated:** 2026-10-13  
**Suggested local location:** `docs/workflows/WeCooked_Local_Testing_and_Codex_Handoff_Workflow.md` in the active worktree.  
**Purpose:** run routine verification yourself, provide compact evidence to Codex, and retain independent security/runtime gates.

## 1. Daily loop

1. Codex builder implements **only a frozen, exact-path milestone scope**. Ask it for affected test filenames, not an entire repeated suite log.
2. You run **affected tests** from VS Code PowerShell, using current worktree code/config. Prefer local installed dependencies; use the previously verified sibling installation only for the same lockfile-compatible environment when needed.
3. Capture **command + exit code + pass/fail/skipped count**, and inspect failures locally.
4. If tests fail, send Codex **the failing assertion and the nearest useful stack trace** plus command/environment; do not paste unrelated passing output.
5. If tests pass, send a short handoff to the independent reviewer. Request **one focused source review**; fixes get findings-only re-review.
6. Run a larger regression suite **once at the integration gate**, not after each text/color adjustment. Run extra targeted tests when correctness or security risk warrants it.

> Terminal tests reduce **Codex usage spent invoking and interpreting tests**. They do not make failures safe to ignore or replace the independent reviewer.

## 2. Confirm correct worktree before every test

Open the VS Code integrated PowerShell terminal:

```powershell
Get-Location
git branch --show-current
git status --short --branch
git rev-parse --short HEAD
```

Do not blindly run tests in the original `wecooked` checkout when the code under test is unmerged in a feature worktree. Never test against live/production MongoDB merely to unblock a local gate.

## 3. Mobile UI-FINAL1 — Jest (PowerShell)

Use the dedicated `UI-FINAL1_4B3-4B4_Efficient_Execution_and_Terminal_Tests.md` for the **current exact test names and command**. This generic fallback supports focused suites without silently skipping missing tests:

```powershell
$root = 'C:\Users\Clein\OneDrive\Documents\Projects\wecooked-mobile-ui-final1-slice1'
Set-Location (Join-Path $root 'apps\mobile')

# Prefer Jest installed in THIS worktree.
$jest = Join-Path $root 'apps\mobile\node_modules\jest\bin\jest.js'
if (-not (Test-Path $jest)) {
    # Previously verified sibling fallback; check dependency/lockfile
    # compatibility again if either checkout has changed.
    $sibling = 'C:\Users\Clein\OneDrive\Documents\Projects\wecooked-analytics-viz1-implementation'
    $jest = Join-Path $sibling 'apps\mobile\node_modules\jest\bin\jest.js'
    if (-not (Test-Path $jest)) { throw 'Jest unavailable; environment blocker, NOT a test pass.' }
    $env:NODE_PATH = (Join-Path $sibling 'apps\mobile\node_modules') + ';' + (Join-Path $sibling 'node_modules')
}

# EDIT this list to the affected, EXISTING test files for your slice.
$names = @('authScreensStaticAudit.test.js', 'registerLegalInteraction.test.js')
$missing = @($names | Where-Object { -not (Test-Path (Join-Path '.\__tests__' $_)) })
if ($missing.Count -gt 0) { throw ('Required tests missing: ' + ($missing -join ', ')) }
$paths = @($names | ForEach-Object { '.\__tests__\' + $_ })

node $jest --config .\jest.config.js --roots .\__tests__ `
  --runTestsByPath @paths --runInBand --watchman=false --no-cache `
  --transformIgnorePatterns 'node_modules/(?!(@react-navigation|react-native-screens)/)'
$testExit = $LASTEXITCODE
if ($testExit -ne 0) { throw "Mobile Jest failed (exit $testExit)." }
```

The narrow React Navigation transform override was needed for the earlier rendered `registerLegalInteraction.test.js` using sibling dependencies; **do not assume all future suites need it**. A test that cannot load is **NOT RUN**, not a pass. Native changes such as `expo-system-ui` need a fresh Android build and physical validation, even when Jest passes.

## 4. Backend REG-CONSENT1 — Node tests (PowerShell)

Use the dedicated `REG-CONSENT1A_Efficient_Review_and_Terminal_Tests.md` for the **current milestone test set**. First confirm the runner from the actual package:

```powershell
$root = 'C:\Users\Clein\OneDrive\Documents\Projects\wecooked-reg-consent1'
Set-Location (Join-Path $root 'apps\api')
node --version
node -p "JSON.stringify(require('./package.json').scripts, null, 2)"

# Only if the current API tests use Node's built-in test runner:
$tests = @('.\test\legal-policy.test.js', '.\test\legal-acceptance.test.js')
$missing = @($tests | Where-Object { -not (Test-Path $_) })
if ($missing.Count -gt 0) { throw ('Required API tests missing: ' + ($missing -join ', ')) }
node --test @tests
$testExit = $LASTEXITCODE
if ($testExit -ne 0) { throw "API tests failed (exit $testExit)." }
```

Do **not** run production DB migrations or acceptance enforcement from a testing guide. MongoDB transaction atomicity, unknown-commit recovery, and uniqueness/index rollout require a controlled replica-set environment and separate approval.

## 5. Scope, parser, and Git checks

From the **same worktree root**:

```powershell
git status --short --branch
git diff --check
git diff --cached --check
git ls-files --others --exclude-standard
```

Interpretation:

- `git diff --check` examines tracked unstaged diffs; `git diff --cached --check` examines staged tracked diffs. **Neither proves that untracked files are clean.** Check new test/doc files separately.
- Compare **all** modified and untracked paths with the frozen milestone's allowlist. Do not assume that an empty `git diff --check` proves allowlist compliance.
- For backend plain JavaScript, run `node --check <changed-file.js>`; for React Native JSX, use the repository's Babel parser/config (see the mobile companion runbook), not plain `node --check`.
- Run `git status` after tests to confirm no generated artifacts or manifest/lockfile mutations were introduced unexpectedly.
- Never `git add .`, `git clean`, `git reset --hard`, or stash a mixed milestone worktree as part of routine verification.

## 6. Copy/paste handoff template

```text
MILESTONE/PHASE: <UI-FINAL1 4B3 | REG-CONSENT1A | ...>
WORKTREE/BRANCH: <actual path and branch>
SCOPE: <N changed paths; within exact allowlist yes/no>
TEST COMMAND: <actual command, including relevant overrides>
RESULT: <N suites / N tests passed, failed, skipped; exit code>
MISSING OR NOT RUN: <exact tests, if any>
SYNTAX: <PASS/FAIL/NOT RUN>
GIT WHITESPACE: <PASS/FAIL; note untracked handling>
SOURCE REVIEW: <PASS/BLOCKED/PENDING>
RUNTIME/PHYSICAL: NOT RUN — NOT CLAIMED AS PASS
BLOCKER: <none or exact path:line + short failing assertion>
NEXT ACTION: <focused review | fix named finding | runtime gate>
```

**Example (illustrative numbers only):**

```text
UI-FINAL1 4B3 | feat/mobile-ui-final1-slice1
Jest: 6 suites, 88 tests PASS; exit 0
Syntax: PASS | scope: PASS | untracked inspected
Independent source review: PENDING
Physical Android QA: NOT RUN — NOT CLAIMED AS PASS
Next: one source review of 4B3 only
```

## 7. What not to ask Codex to do twice

- Do not ask it to redo a completed audit already frozen in the milestone document.
- Do not make the builder rerun your passing focused terminal tests solely to duplicate the count; independent reviewers may run select assertions when needed to validate behavior.
- Do not re-review all earlier UI slices after a two-line local accessibility fix, unless a new cross-cutting change creates risk.
- Do not ask Codex to inspect every dependency/package if the failure points to one missing Jest mock or transform.
- Do not turn a passing unit-test report into a claim of successful native OAuth, email-provider delivery, Mongo transactions, or Android UI rendering.

## 8. Safety and file placement

This file is a **local execution guide**, not an authorization to modify milestone paths. If you add it to a worktree, it may appear as an **untracked file**. Leave it untracked for personal use, or explicitly amend the applicable docs allowlist before committing. Prefer a single reviewed canonical guide when practical; link to milestone-specific test runbooks rather than copying complete commands into every contract.
