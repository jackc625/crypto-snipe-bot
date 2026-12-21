# Phase 28 — Execution Rules (read by every executor)

Written by the planner (2026-12-21) so each PLAN.md can stay lean. Every plan's `<context>` names this file. Where a plan says something more specific, the plan wins. Sources: 28-SPEC.md (Constraints, NAC-1..NAC-7), 28-CONTEXT.md (D-01..D-24), operator process rulings.

## 1. Runtime and safety (NAC-6)
- Node 26.15.0 by absolute path: Git Bash `export PATH="/c/Users/jackc/AppData/Local/nvm/v26.15.0:$PATH"` before any `node`/`npm`. Never `nvm use`.
- Never open `data/bot.db`, read the real `.env`, reach the network or Telegram from a test, or start the bot (`src/app/main.ts`). Verification uses the suites, `npm run check:smoke` and read-only `npm run preflight`. The fork suite is run only by the operator (28-56).
- Commit sequentially on the main working tree (no worktrees) with pathspec commits: `git add -- <paths> && git commit -m "<msg>" -- <paths>`. Never `--no-verify`. From 28-04 the lefthook pre-commit hook runs (empty-file and format jobs; the lint job from 28-43), so run `node node_modules/prettier/bin/prettier.cjs --write <changed files>` before staging.
- Commands the operator runs are one line each.

## 2. Per-commit checks (test-run economy, D-02)
- The changed code's own test files only: `node node_modules/vitest/vitest.mjs run --project <unit|integration|realpath> <file>...`. `npm run typecheck`. ESLint on the changed files: `node node_modules/eslint/bin/eslint.js --max-warnings=0 <files>`.
- A file this phase has cleaned or written reports no ESLint problem except `@typescript-eslint/no-unnecessary-condition`, which is cleaned only after the root `noUncheckedIndexedAccess` flip (28-42 for src/, 28-43 for test/ and scripts/). Check with `--rule '{"@typescript-eslint/no-unnecessary-condition":"off"}'`.
- A changed `src/` file stays inside the Phase 27 size gate (400 code lines per file, 120 per function): `npm run check:sizes -- --files` and `npm run check:sizes -- --functions` pass after any commit that grows a src/ file.
- Until the root flip (28-42), a changed `src/` file and every new or rewritten test file is also index-clean: `node node_modules/typescript7/bin/tsc -p tsconfig.json --noEmit --noUncheckedIndexedAccess` reports no error in it.
- No full suite outside a wave gate (28-13, 28-34, 28-45, 28-55) and the one coverage measurement of 28-50, no repeated runs, no flip gates, no revert proofs, no mutation or deliberate-break checks beyond AC-31 and R11. A one-time demonstration is a command whose output goes in the plan SUMMARY; test tools and gate scripts get no new permanent self-tests.

## 3. Commit types
- `typing(28-NN):` typed contract reads, index-access fixes, type-only edits.
- `lint(28-NN):` lint fixes, promise sites, the lint config.
- `test(28-NN):` test rewrites, deletions, moves and new tests. A test that must fail before a behavior commit is committed first with "(failing)" in its subject.
- `behavior(28-NN):` only OD-20's contract-result check (AC-41). It cites `OD-20`, changes nothing else, and is never mixed with lint, typing or test work.
- `chore(28-NN):` dependencies, tool config, gate scripts. `ci(28-NN):` the workflow. `docs(28-NN):` planning files and register records.
- A commit that completes a test finding ends with one line `Fixes: <ID>` per finding it completes.

## 4. D-STOP-THE-LINE (NAC-2, NAC-5)
- A lint, typing or test change that would alter what the bot does is a finding, not a commit: `||` to `??`, a removed or loosened guard, an added `await` in an event handler or poll loop, an arrow whose return value changes (e.g. an auto-fix that wraps `() => f()` in braces where the caller uses the result), a default for a missing value.
- Grade it. S0 or S1: stop and tell the operator at once, never fix in flight. S2–S4: record it (section 8) and go on.
- Every money-path edit keeps the real-path recordings equal; the next wave gate compares them, order included (AC-42).
- D-NONCE-AUTHORITY-ALL: promise and typing fixes keep every signing call inside its `withNonceLock` scope; the signing census stays at 17 or more.

## 5. Guards, fallbacks and missing values (D-11, D-12, AC-13, OD-4)
- Every safety check stays and does exactly what it does today. Make the types tell the truth instead: pass the value through a small helper that takes `unknown`, or read a value that can change while waiting through a function call. Never widen a parameter's type to quiet a rule.
- A config exception is used only where that cannot work. It lives in `eslint.config.mjs` in its own block whose comment names the rule, the file and the guard (AC-2). Inline config stays off in `src/`.
- A fallback for a value that is always set is removed only when the commit names the single place that always sets it (e.g. `src/chain/registry.ts` for `blockTimeMs`/`confirmDepth`). List each removal and its proof in the plan SUMMARY. Without that proof it stays.
- A lookup that can be missing on a money path refuses or takes the failed-read path. No missing amount, price, fee, nonce or decimals value becomes 0 or another default. List every money-path guard added in the plan SUMMARY.

## 6. Nothing hidden from a check (NAC-3)
- No coverage-ignore comment, no new excluded path, no `@ts-ignore` or `@ts-expect-error` in `src/`, no cast whose only job is to silence a checker, no `warn` severity, no lint-suppression comment in `src/`. Outside `src/` a suppression names its rule and a reason (the config already errors on an unused one).
- In tests, replace a non-null assertion with `must(value, '<what>')` from `test/helpers/must.ts` (created by 28-14): it returns the value or throws an Error naming what was missing.

## 7. Test rewrites (D-07..D-10, AC-20..AC-23, AC-26, NAC-1)
- Allowed fakes only: the logger, the notifier, the dashboard broadcaster, outside HTTP (axios), the Telegram client and the clock. Nothing else is replaced: no bot module, no ethers, no Flashbots library.
- Destination (D-07): a test that needs the fake chain moves to `test/realpath/modules/<domain>/<name>.test.ts`; a wiring test that drives the whole bot (D-08) moves to `test/realpath/wiring/<name>.test.ts`; a pure-logic or database-only test stays at its path with the fakes removed (`test/rails/initSetup.ts` gives each file a fresh temporary database; `test/helpers/testDb.ts`).
- Scope (D-08): call the module the file is named after, with everything below it real. Real-path patterns: `test/realpath/harness/world.ts` (`createScenario`, `stepUntil`, `restartGraph`), `harness/chain.ts` (`sc.node.setRead`, `encodeResult`), `harness/capture.ts` (`recordedAlerts`, `recordedLogs`); reuse `test/realpath/triage/fixtures/` before writing helpers.
- Each case asserts an observable effect: an RPC request, a signed transaction, a database row, an alert or a return value (D-TEST-BOTH, AC-22).
- Stand-ins (D-10): never cast a hand-built object or function to a type from `src/`, ethers or `@flashbots/*` (including the `as never` and the `Parameters<typeof fn>[0]` forms). Passing a plainly wrong value (`undefined`, `null`, a literal) to prove a guard refuses it stays allowed.
- Env: `vi.stubEnv` with `vi.unstubAllEnvs()` in `afterEach`, never direct `process.env` writes (AUD-TESTU-015, AUD-TESTI-015).
- Covered cases (D-09): before rewriting a case, look for a real-path test that checks the same result under the same condition. If there is one, delete the case and add a row "old file › case → covering test file › case" to `28-PRUNE-LIST.md`. Running the same lines is not a match; when in doubt, rewrite.
- In the same commit as a file's rewrite: remove its entry from the `PENDING` map in `scripts/check-realpath-mocks.ts`, add or update its row in `28-FAKES-LIST.md` (old path, outcome rewritten / merged into <file> / deleted / not a fake, new path), and update the per-suite added/deleted case counts in `28-PRUNE-LIST.md`. A test file left with no case is deleted (AC-27).
- A rewritten test that fails on the real code is a finding (NAC-1): never weaken, skip or delete an assertion to make it pass.

## 8. Findings a rewritten test uncovers (NAC-7, AC-25)
- S0 or S1: to the operator at once.
- S2–S4: a new register record per `.planning/audit/PROTOCOL.md` section 3 (`found_phase` "28", `owner_phase` "29"), confirmed with `set-triage.ts --outcome confirmed --test-id <path>`, plus a `knownBug` test (`test/realpath/harness/knownBug.ts`) that asserts the correct behavior. Then go on.
- A test that treated a bug as correct behavior now asserts the correct behavior through `knownBug`.

## 9. Closing a test finding (AC-24, D-21)
- After the commit carrying `Fixes: <ID>`: `node .planning/audit/tools/set-triage.ts --id <ID> --phase 28 --outcome fixed --fix-commit <40-hex SHA> --note "<one line>"` (add `--test-id <path>` when one test proves it), then `node .planning/audit/tools/check.ts --stage triage` passes; commit the record `docs(28-NN): ...`.
- A finding that names several files closes in the plan that finishes the last of them; earlier plans note it in their SUMMARY.
- Won't-fix closures happen only after the operator answers the 28-51 list (D-15 stop 2, AC-25).
- Register files change only through the tools (`set-triage.ts`, `set-ruling.ts`) or lib.ts `toJson`/`writeAtomic`, followed by `check.ts --stage triage`.
