# Phase 28: Lint-Zero & Real-Path Test Quality — Specification

**Created:** 2026-12-21
**Ambiguity score:** 0.09 (gate: ≤ 0.20; 0.32 before the interview, 0.24 / 0.17 / 0.11 after rounds 1–3, 0.09 after the edge and must-NOT probes)
**Requirements:** 16 locked

## Goal

At the end of Phase 28:
- `npm run lint` goes from 8,594 errors and 4 warnings to zero of both over `src/`, `test/`, `scripts/` and `dashboard/src/`, with no inline disables in `src/`.
- Every contract read is typed, and every value that feeds a money calculation is checked at run time. `noUncheckedIndexedAccess` is on, and type coverage is at least 99% in each lint folder.
- No test fakes anything except the logger, the notifier, the dashboard broadcaster, outside HTTP, Telegram and the clock. All 76 open findings about the tests are closed.
- Property tests, a one-time mutation score for the money calculations, and branch-coverage floors of at least 90% exist for the money path.
- All of these checks block CI, and a pre-commit hook catches format and lint errors earlier.
- Trading behavior is unchanged, apart from the new run-time check on contract results. An operator fork run passes on the final code.

## Background

Measured on `main` at 5d46fb62 (2026-12-21), after Phase 27 merged, on Node 26.15.0.

- **Lint.** 1,045 files, 821 with problems: 8,594 errors, 4 warnings. The roadmap's baseline (350 errors, 22 warnings) covered `src/` only, under the older rules.

  | Folder | Errors | Files with problems | Largest rules |
  |---|---:|---:|---|
  | `test/` | 5,551 | 576 | no-non-null-assertion 1,379; restrict-template-expressions 631; no-unsafe-member-access 592 |
  | `scripts/` | 2,003 | 42 | restrict-template-expressions 855; no-unsafe-member-access 454; no-unnecessary-condition 199 |
  | `src/` | 869 | 168 | restrict-template-expressions 329; no-unsafe-assignment 100; no-unnecessary-condition 99 |
  | `dashboard/src/` | 171 | 35 | restrict-template-expressions 54; no-confusing-void-expression 45; no-unnecessary-condition 27 |

  - In `src/` and `dashboard/src/`, 361 of the 383 `restrict-template-expressions` errors are a plain number or bigint inside a text; in `scripts/`, 639 of 855 are a plain number.
  - The 4 warnings are inline `eslint-disable` comments in `src/`, which the config ignores (`orchestrator.ts:177`, `periodicChecks.ts:100`, `checkerContract.ts:106`, `sanitize.ts:56`).
  - `scripts/lint-report.ts` exits 0 when it finds violations; CI runs it as a report.
- **Promises.** 50 floating and 25 misused: `src/` 11 + 7, `dashboard/src/` 2 + 10, `test/` 37 + 8. In `src/` they are in `anti-rug/` (`detector`, `registry`, `rugEvents`, `signals/confirmGate`, `signals/evaluate`), `app/shutdown.ts` and `detection/telegramListener.ts`.
- **Contract reads.** `src/` builds a contract object in 70 places from the ABIs in `src/infra/abis.ts` and `src/safety/honeypot/abi.ts`. The results are untyped, and most call sites only annotate them (`const held: bigint = await …`). A search for `as number` / `as bigint` finds 35 lines in `src/`; most are config, database or gas values, not contract results.
- **Index access.** Turning on `noUncheckedIndexedAccess` raises 2,721 errors in the root project (2,067 in `test/`, 385 in `scripts/`, 247 in `src/`, the rest in `.planning/audit/tools/lib.ts`, which the project imports) and 8 in the dashboard.
- **Test fakes.** 83 test files fake a module outside the list the real-path tests may fake (59 unit, 23 integration, 1 fork; about 680 test cases by static count). 79 of them fake ethers, the Flashbots library or a money-path module. The count is by text, so it includes a few strings inside the mock gates' own self-tests. The roadmap's "30 `vi.mock('ethers')` files" is 41 today. `check:realpath-mocks` enforces the allowed list for `test/realpath/` only.
- **Test findings.** 76 confirmed findings about the tests are open: 31 S2, 15 S3 and 30 S4 (AUD-TESTI, AUD-TESTU, AUD-TESTQ). Three name Phase 28 as owner (AUD-TESTI-019, -022, -023), four name Phase 29 (AUD-TESTI-031 to -034), and 69 name none.
- **Coverage.** `vitest.config.ts` has one global threshold of 70% and none per area. Today's branch coverage per money-path area has not been measured. Phase 27 pinned its 23 largest money-path functions branch by branch; the unreachable branches the operator approved are in 27-MONEY-PATH.md and 27-24-UNREACHABLE.md.
- **Not installed:** lefthook, type-coverage, fast-check, Stryker. A hand-installed `.git/hooks/pre-commit` runs `scripts/check-empty-files.sh`, and `core.hooksPath` is set to `.git/hooks` in this clone.
- **Finished one-time scripts.** Ten files in `scripts/` served jobs that are done and hold 875 of the 2,003 script lint errors (list in R14). Some tests check a few of them (`AUD-SCRIPTS-011`, `-012` and `-017`, `botWiring.test.ts`).

## Requirements

1. **Lint at zero (QUAL-01)**: ESLint reports no error and no warning under `strictTypeChecked` over the four lint folders.
   - Current: 8,594 errors and 4 warnings.
   - Target: zero of both, no inline disables in `src/`, and one new config exception: a number or bigint may appear inside a text.
   - Acceptance: AC-1 to AC-4.

2. **Promise sites (QUAL-02)**: No floating or misused promise remains, and each former site is classified and fixed where its handler is defined.
   - Current: 75 sites (50 floating, 25 misused).
   - Target: zero sites, with no `await` added in an event handler or poll loop and the same listener functions registered and removed.
   - Acceptance: AC-5 to AC-7.

3. **Typed contract reads with a run-time check (QUAL-03; OD-20 ruled: typed bindings, a bad result counts as a failed read)**: Every contract read has a typed result, and every value that feeds a money calculation is checked while the bot runs.
   - Current: 70 contract objects with untyped results and no run-time check.
   - Target: every read is typed. A result of the wrong type, or outside what the contract's own type allows, takes the path a failed network call takes at that spot today: a buy is refused, and a sell uses its existing retry and fallback steps. It is also logged and alerted.
   - Acceptance: AC-8 to AC-11.

4. **`noUncheckedIndexedAccess` (QUAL-07; part of OD-23)**: The compiler treats an array or map lookup as possibly missing, in the root and dashboard projects.
   - Current: off in both; 2,721 and 8 errors when turned on.
   - Target: on in both with zero errors, switched on in its own commit.
   - Acceptance: AC-12, AC-13.

5. **Type coverage (QUAL-06; part of OD-23)**: At least 99% of identifiers have a real type, not `any`, in each of `src/`, `test/`, `scripts/` and `dashboard/src/`.
   - Current: not measured; the tool isn't installed.
   - Target: at least 99% in each folder, held by a CI floor that only rises.
   - Acceptance: AC-14, AC-15.

6. **Pre-commit hook (TOOL-08)**: A lefthook pre-commit hook runs the format check and lint on staged files.
   - Current: a hand-installed hook runs only the empty-file check.
   - Target: a commit with an unformatted or lint-failing staged file is refused, and the empty-file check still runs.
   - Acceptance: AC-16 to AC-19.

7. **Fakes banned in every suite (TEST-06)**: No test replaces a module outside the allowed list, and CI enforces it.
   - Current: 83 test files do; the gate covers only `test/realpath/`.
   - Target: zero files in the unit, integration, real-path and fork suites. Every affected test is rewritten to run the real code, or deleted under R9.
   - Allowed list: the logger, the notifier, the dashboard broadcaster, outside HTTP (axios), the Telegram client and the clock.
   - Acceptance: AC-20 to AC-23.

8. **All 76 test findings closed**: Every open finding about the tests is fixed or closed by an operator won't-fix decision.
   - Current: 76 open; 69 have no owning phase.
   - Target: none open. The four now assigned to Phase 29 (AUD-TESTI-031 to -034) move to Phase 28.
   - Acceptance: AC-24, AC-25.

9. **Pruning (TEST-07)**: Dead, duplicate and source-text tests are gone.
   - Current: tests that check their own copy of the code, read source files as text, or repeat another test (named in the AUD-TESTU and AUD-TESTI findings).
   - Target: each such test is deleted or replaced, with a reason per file, and the counts add up.
   - Acceptance: AC-26, AC-27.

10. **Property tests (TEST-08)**: fast-check tests, which try many generated inputs, cover six money-path rules.
    - Current: none; fast-check isn't installed.
    - Target: tests for the minimum-output bounds, the fee ceiling, the env number parsers, the price multiple, `withNonceLock` interleavings, and at most one buy and one sell per `chain:token`.
    - Acceptance: AC-28 to AC-31.

11. **Mutation score, once (TEST-09; OD-24 ruled: calculation modules, close the gaps once)**: Stryker, which makes small deliberate breaks and checks that a test notices, is run over the money calculations.
    - Current: never run.
    - Target: one run over the six calculation modules. Every unnoticed break gets a test or a written reason, then one final run records the score. Nothing goes in CI.
    - Modules: `submission/minOut.ts`, `submission/mev/gasMath.ts`, `infra/amounts.ts`, `exit/strategyMath.ts`, `exit/sellFloor.ts`, `risk/affordability.ts`.
    - Acceptance: AC-32 to AC-34.

12. **Money-path coverage floors (TEST-10; part of OD-23)**: Each money-path area has at least 90% branch coverage, held by a CI floor.
    - Current: one global 70% threshold.
    - Target: at least 90% of branches in each of buy, exit, anti-rug, nonce and submission, measured after the rewrite. The measured numbers become floors that only rise.
    - Areas: buy = `src/execution/`, exit = `src/exit/`, anti-rug = `src/anti-rug/`, nonce = `src/infra/concurrency/`, submission = `src/submission/`.
    - Acceptance: AC-35 to AC-37.

13. **The checks block CI in this phase**: Lint, the format check, type coverage, the fake ban and the coverage floors each stop a merge.
    - Current: lint is report-only, the format check isn't in CI, and the other three don't exist.
    - Target: each is a blocking CI step from the commit where it is clean. This moves these parts of CI-01 and CI-02 forward from Phase 31.
    - Acceptance: AC-38.

14. **Finished one-time scripts removed**: The ten scripts below are deleted once the operator approves a list of what still uses each.
    - Current: `triage-report.ts`, `revert-proof.ts`, `check-knownbug-flips.ts`, `red-proof-conversions.ts`, `red-proof-bot-wiring.ts`, `vitest.in-memory-mutant.config.ts`, `in-memory-mutant-overlay.cjs`, `nac01-exact-value-check.ts`, `check-restructure-commit.ts` and `move-module.ts` exist.
    - Target: the approved ones are deleted along with the tests that only test them. Any that are still needed, by Phase 29's fix proofs for example, stay and meet R1.
    - Acceptance: AC-39, AC-40.

15. **Behavior unchanged, fork run on the final code (D-FORK-REHEARSAL)**: Only R3's check changes what the bot does, and one operator fork run proves the final code.
    - Current: the last fork run was Phase 27's (27-35).
    - Target: every real-path recording compares equal, and one operator `npm run test:fork` run passes on the phase's final code commit.
    - Acceptance: AC-41 to AC-43.

16. **Carried items closed**: Every item earlier phases left for Phase 28 is fixed or closed by an operator decision.
    - Current, 11 items:
      - 23 deferred-items: triage records missing from `AUDIT-FINDINGS.md`; slow cold imports inside test bodies; `test-identity.ts` can't follow a renamed describe; the type errors in `api.fixtures.ts` and in `inclusionReconciliation.test.ts`; launch helpers that can't sign on a legacy-fee node.
      - 25 deferred-items: unused declarations in test files; two harness registries both named "registry" (IN-95).
      - 26 deferred-items: the two type escapes left by IN-01.
      - 27 deferred-items: the `cross-spawn` 7.0.6 advisories under eslint (D-49).
      - WINDOWS.md entry 2: the skipped V3 honeypot fork case (pin the fixture or delete the case).
    - Target: none open.
    - Acceptance: AC-44, AC-45.

## Boundaries

**In scope:**
- Fixing every lint error in the four lint folders, and the number exception in the lint config.
- Typed reads for all contract calls in `src/`, the run-time check, and its log line and alert.
- `noUncheckedIndexedAccess` in the root and dashboard projects, and the type-coverage floor.
- The lefthook hook, including the existing empty-file check.
- Rewriting or deleting the 83 test files, and extending the mock gate to every suite.
- Closing the 76 test findings, the pruning, and the 11 carried items.
- The property tests, the two Stryker runs, and tests for the breaks nobody noticed.
- New real-path tests wherever a money-path area is under 90% of branches.
- The five blocking CI steps, plus the ROADMAP and REQUIREMENTS edits that record what moved here from Phase 31 (CI-01, CI-02) and from Phase 29 (AUD-TESTI-031 to -034).
- Recording OD-20, OD-23 and OD-24 as decided in `.planning/audit/decisions/`, with this SPEC as the ruling reference, so commits can cite them.
- Operator checkpoints: the old-scripts list, the won't-fix and unreachable-branch lists, and the fork run.

**Out of scope:**
- Fixing S2–S4 bugs in the bot that the rewritten tests uncover: Phase 29. Phase 28 keeps the test, marks it as a known bug and registers the finding.
- The open findings outside the test area (bot, dashboard, database, scripts, contracts): Phase 29 (AUDIT-07).
- The dashboard dependency upgrade, hardening and API contract tests, and any dashboard behavior change: Phase 29. Phase 28 only fixes lint and index-access errors in `dashboard/src/`.
- Auditing the other scripts, or changing how signing scripts lock (HYG-03, SCRIPTS-01): Phase 29.
- The relay client: Phase 29. The Flashbots library stays; only tests stop faking it.
- The rest of Phase 31: knip as a blocking gate, supply-chain guards, docs, and the final proof that every gate fails when it should.
- A CI pass mark for the mutation score: TEST-F1, a later milestone.
- Type-aware lint for plain-JS files (`allowJs`): the Phase 26 exception D-10 stays. The files are test rails and a loader that must run before TypeScript does.
- Changing any env key, default, trading threshold or the database schema.
- Coverage floors for `safety/`, `risk/` and other folders: TEST-10 names only the five areas.

## Constraints

- **Conventions** (cite them in every plan where they apply):
  - **D-STOP-THE-LINE**: a lint, typing or test change that would alter money-path behavior (such as `||` to `??`, a removed guard or an added `await`) is a finding, not a lint commit. An S0 or S1 is brought to the operator at once and never fixed in flight.
  - **D-NONCE-AUTHORITY-ALL**: promise fixes keep every signing call in its lock scope, and the signing census stays at 17 or more. The interleaving tests run on the real lock.
  - **D-TEST-BOTH**: a rewritten test runs the real mechanism and checks something observable.
  - **D-ALERTS**: the bad-result alert has an `op` field and a remediation pointer.
  - **D-FORK-REHEARSAL**: the fork run proves the wiring, not inclusion.
  - **D-ROLLBACK**: no flag turns the new check or any gate off.
- **Findings don't interrupt the work.** An executor grades a finding, records it and goes on; only an S0 or S1 is escalated.
- **OD-4 and OD-5 stand** as ruled in Phase 26. `src/` takes no inline config. A rule that clashes with a fail-closed guard gets a config exception with a written reason. `require-await` stays off.
- **Compilers.** Type checking runs on TypeScript 7. typescript-eslint and type-coverage use the TypeScript 6 alias (TOOL-03).
- **Bot stays off.** Verification uses the test suites, `npm run check:smoke` and `npm run preflight` (read-only). Node 26.15.0 is run by absolute path, never `nvm use`.
- **Test-run economy** (operator rulings 2026-11-16 to 2026-12-14): per commit, type check, lint on changed files and the changed code's own tests; per wave gate, one full run with recordings compared. A one-time demonstration (a rule or property shown failing) is a command whose output goes in the plan SUMMARY, not a permanent test.
- **Gate agents.** Each gate step is the workflow's single agent unless the operator approves a split after being told the tokens and minutes.
- **Unverified:** whether StrykerJS works with Vitest 5.1.2. If it doesn't, that goes to the operator as a choice; R11 is not dropped or shrunk silently.
> Amended 2026-12-21 (28-RESEARCH.md Pattern 5, Table F): StrykerJS 10.2.0 ran on Vitest 5.1.2 with this repository's rails in a throwaway clone with its own Vitest config.

## Acceptance Criteria

**R1: Lint at zero**
- [ ] AC-1: On the phase's final commit, `npm run lint` reports 0 errors and 0 warnings and prints the file count for `src/`, `test/`, `scripts/` and `dashboard/src/`. A folder with zero linted files fails the run.
- [ ] AC-2: The config differs from the `strictTypeChecked` preset only by the three Phase 26 exceptions, the number exception and any OD-4 guard exceptions. Each has a written reason, and each guard exception names the rule, the file and the guard it protects.
- [ ] AC-3: `src/` has no `eslint-disable` comment. In the other folders each one names its rule and a reason, and an unused one is an error.
- [ ] AC-4: With the number exception, a number or bigint inside a text passes, and `undefined`, `null`, a boolean, an object and an `any` value are each still reported (one-time demonstration in the plan SUMMARY).

**R2: Promise sites**
- [ ] AC-5: A list names each of the 75 former sites with its class and its fix, and lint finds no floating or misused promise.
- [ ] AC-6: No `lint:` commit adds an `await` inside an event handler or a poll loop. The function passed to each `.off()` is the one passed to its `.on()`, and the listener-count and same-block ordering tests pass with unchanged assertions.
- [ ] AC-7: Every former site in `src/` is awaited, returned or ends in a `.catch` that logs with an `op` field. None is silenced with a bare `void`.

**R3: Typed contract reads**
- [ ] AC-8: Every contract read in `src/` has a typed result. No result is cast with `as number`, `as bigint`, `as any` or `as unknown as`.
- [ ] AC-9: The run-time check accepts every value the contract's own type allows, including 0 and the type's largest value. It treats a wrong type, a missing value, an empty answer and an out-of-range value as a failed read.
> Amended 2026-12-21 by 28-CONTEXT.md D-03, D-06: the check reads the raw answer, so an over-range number, an address with extra high bytes and a yes/no value other than 0 or 1 are failed reads, while extra trailing bytes and text answers are accepted as today and the optional-function probes keep today's meaning for an empty answer.
- [ ] AC-10: Real-path tests feed a wrong-typed result into a buy and into a sell. The buy is refused with nothing signed. The sell goes on through the retry and fallback steps it uses today when that read fails. Both tests fail on the code before the check (recorded once).
- [ ] AC-11: A failed check writes a log line with an `op` field, the contract address and the function name, and sends an alert. The same failing read doesn't send a new alert on every poll.
> Amended 2026-12-21 by 28-CONTEXT.md D-05, D-06: one alert per chain, contract and function until that read answers correctly again, only when the token is held or being bought or the contract is one every trade uses; a refused candidate is logged, not alerted, and the optional-function probes never alert.

**R4: Index access**
- [ ] AC-12: `noUncheckedIndexedAccess` is `true` in `tsconfig.json` and `dashboard/tsconfig.json`, `npm run typecheck` passes, and the commit that turns it on changes nothing else.
- [ ] AC-13: Where a lookup on a money path can be missing, the code refuses or takes the failed-read path. No missing amount, price, fee, nonce or decimals value is replaced by 0 or another default. The plan SUMMARY lists every guard added on a money path.

**R5: Type coverage**
- [ ] AC-14: Type coverage, compared unrounded, is at least 99% in each of the four folders on its own. Exactly 99% passes, and a folder with nothing measured fails.
- [ ] AC-15: The floors are stored in the repository, and CI fails when a folder drops below its floor. A floor is lowered only by an operator decision named in the commit.
> Amended 2026-12-21 by 28-CONTEXT.md D-18: the stored type-coverage floor is the measured number rounded down to a tenth, never below 99, and the 99 itself is compared unrounded.

**R6: Pre-commit hook**
- [ ] AC-16: A commit with an unformatted staged file is refused, and so is one with a lint error in a staged file; each message names the file (one-time demonstration).
- [ ] AC-17: The hook checks what is staged, not unstaged edits in the same file, and never changes a file or what is staged.
> Amended 2026-12-21 by 28-CONTEXT.md D-16: for a half-staged file lefthook sets the unstaged edits aside while the checks run and restores them, and AC-17 is read as nothing being changed once the hook ends.
- [ ] AC-18: A commit with no staged file to lint or format, such as docs only, passes without starting ESLint. A staged empty file is still refused.
- [ ] AC-19: On a fresh clone, `npm ci` plus at most one documented command installs the hook, and it works from Git Bash, PowerShell and the IDE.

**R7: Fakes banned**
- [ ] AC-20: No file in the unit, integration, real-path or fork suites replaces a module outside the allowed list.
- [ ] AC-21: One gate covers all four suites and the helpers they load. It judges the resolved file, so another spelling of the same path is caught. It covers `vi.mock`, `vi.doMock`, `vi.importMock`, `vi.mockObject`, `vi.stubGlobal` and `vi.spyOn` on a bot module, ethers or the Flashbots library. It fails when it finds no test files.
- [ ] AC-22: Each rewritten test runs the real module it names, against the fake chain or a real test database, and checks an observable effect: an RPC request, a signed transaction, a database row, an alert or a return value. A hand-built stand-in passed as an argument for a banned module counts as a fake; the code review checks for it.
> Amended 2026-12-21 by 28-CONTEXT.md D-10: the fake-ban gate also fails when a test casts a hand-built object or function to a type from `src/`, ethers or the Flashbots library, while passing a plainly wrong value to prove a guard refuses it stays allowed.
- [ ] AC-23: A list names each of the 83 files and its outcome: rewritten, merged into a named test, deleted, or not a fake (a string in a gate self-test).

**R8: Test findings**
- [ ] AC-24: None of the 76 findings is still open. Each has its own register record naming the fixing commit or the operator decision, duplicates included.
- [ ] AC-25: Proposed won't-fix closures go to the operator as one list with a reason each, and none is closed that way without the answer. A test that treated a bug as correct behavior now asserts the correct behavior.

**R9: Pruning**
- [ ] AC-26: Every deleted test case is listed with the test that now covers its behavior, or the reason none is needed. No remaining test reads a `src/` file as text to prove what the code does at run time.
- [ ] AC-27: For each suite, the case count at phase start, minus deleted, plus added, equals the count at phase end. A test file left empty is deleted.

**R10: Property tests**
- [ ] AC-28: Property tests exist for all six rules in R10 and run in the normal suites.
- [ ] AC-29: Each numeric property includes its limits:
  - minimum output: 0 and 100% slippage and a quote of 0; the result is never negative, never above the quote, and rounds as the code documents
  - fee ceiling: exactly at the ceiling and 1 wei either side
  - env parsers: each range limit and one step outside, and blank input
  - price multiple: very small and very large prices; never NaN or infinite, and partial sells never total more than the position
- [ ] AC-30: The interleaving properties run the real `withNonceLock` and the real buy and sell claims: one holder at a time, no nonce given out twice, every waiter finishes, and concurrent triggers for one `chain:token` give at most one buy and one sell.
- [ ] AC-31: Each property is shown failing once against a deliberate break, with the output in the plan SUMMARY. CI uses a fixed seed, and a failure prints the seed and the smallest failing input.

**R11: Mutation score**
- [ ] AC-32: One Stryker run covers the six modules and lists every unnoticed break. A run that makes no breaks in a module fails.
- [ ] AC-33: Every unnoticed break has a new test that catches it or a written reason why it can't matter. One final run records the score per module in the phase folder.
- [ ] AC-34: Stryker's working copy holds no `.env` file and nothing from `data/`, and its tests run under the test rails.

**R12: Coverage floors**
- [ ] AC-35: On the rewritten suites (unit, integration and real-path), each of the five areas has at least 90% of its branches covered, compared unrounded and not counting operator-approved unreachable branches. Exactly 90% passes, and no area makes up for another.
- [ ] AC-36: CI enforces a floor per area at the measured number. An area whose folder pattern matches no file fails.
> Amended 2026-12-21 by 28-CONTEXT.md D-18: the stored branch floor is the measured number rounded down to a whole percent, never below 90, and the 90 itself is compared unrounded.
- [ ] AC-37: Unreachable branches are approved by the operator from one list with a reason each, starting from Phase 27's approved lists. A floor is lowered only by an operator decision named in the commit.

**R13: Blocking CI**
- [ ] AC-38: Lint, the format check, type coverage, the fake ban and the coverage floors are each their own CI step with no `continue-on-error`, added no later than the wave in which the check becomes clean. Each fails on a violation and when it has nothing to check (one-time demonstration).

**R14: One-time scripts**
- [ ] AC-39: Before any deletion, the operator gets one list of the ten files with what still uses each, Phase 29's fix proofs included, and answers it.
- [ ] AC-40: Each approved file is deleted with the tests that only test it and every reference to it, and those tests appear in R9's list. A register record that cited one names the commit where it can still be read. Files that stay meet R1.

**R15: Behavior and fork run**
- [ ] AC-41: Only `behavior:` commits citing OD-20 change what the bot does. No commit mixes that change with lint, typing or test work.
- [ ] AC-42: At every wave gate, every real-path recording compares equal, order included, and `check:commits`, `check:census` and `check:smoke` pass.
- [ ] AC-43: One operator `npm run test:fork` run passes on the phase's final code commit with no skipped case, and its results are saved in the phase folder. A run with zero tests fails. Any later change to `src/` or the fork suite needs a new run.

**R16: Carried items**
- [ ] AC-44: Each of the 11 items is fixed or closed by an operator decision, and its source entry says so. An item that earlier work already fixed is closed with the evidence.
- [ ] AC-45: `npm audit` no longer lists the `cross-spawn` advisories, and `npm audit --omit=dev` still reports 0.

**Prohibitions (negative criteria; see the Prohibitions table)**
- [ ] NAC-1: No assertion is weakened, skipped or deleted to turn a rewritten test green. A rewritten test that fails on the real code is a finding.
- [ ] NAC-2: No safety guard is removed or loosened to satisfy lint or the compiler.
- [ ] NAC-3: No check is met by hiding code from it: no coverage-ignore comment, no new excluded path, no `@ts-ignore` or `@ts-expect-error` in `src/`, no cast that only silences a checker, and no `warn` severity.
- [ ] NAC-4: The run-time check never blocks an exit. A sell keeps every retry and fallback it has today.
- [ ] NAC-5: No lint, typing or test commit changes trading behavior.
- [ ] NAC-6: Nothing in this phase opens the live `data/bot.db`, reads the real `.env`, reaches the network or Telegram from a test, or starts the bot. The operator's fork run is the one network exception.
- [ ] NAC-7: No bug found by a rewritten test is dropped or deferred silently. An S0 or S1 goes to the operator at once. An S2–S4 gets a register record owned by Phase 29 and a known-bug test.

## Edge Coverage

**Coverage:** 55/55 applicable edges resolved · 0 unresolved (50 from the edge-probe engine, plus 5 it missed: R3, R5 and R12 boundary, R6 empty, R10 concurrency; 37 explicit, 18 dismissed)

| Category | Requirement | Status | Resolution / Reason |
|----------|-------------|--------|---------------------|
| adjacency | R1 | ✅ covered (explicit) | AC-1: each folder is counted on its own, so `src/` and `dashboard/src/` can't be mixed up |
| empty | R1 | ✅ covered (explicit) | AC-1: a folder with zero linted files fails |
| ordering | R1 | ⛔ dismissed | A lint result is a set of messages; order means nothing |
| concurrency | R1 | ⛔ dismissed | Lint only reads files |
| adjacency | R2 | ✅ covered (explicit) | AC-6: `.off()` gets the same function as `.on()` |
| empty | R2 | ✅ covered (explicit) | AC-5: all 75 sites are listed, so none disappears without a record |
| ordering | R2 | ✅ covered (explicit) | AC-6: the same-block ordering test is unchanged |
| boundary | R3 | ✅ covered (explicit) | AC-9: 0 and the type's largest value are valid |
| adjacency | R3 | ✅ covered (explicit) | AC-11: the same failing read doesn't alert on every poll |
| empty | R3 | ✅ covered (explicit) | AC-9: a missing or empty answer is a failed read |
| ordering | R3 | ⛔ dismissed | The contract's ABI fixes the order of returned values, and the recordings compare what is done with them |
| adjacency | R4 | ⛔ dismissed | The setting types single lookups; nothing merges or touches |
| empty | R4 | ✅ covered (explicit) | AC-13: a missing item on a money path is refused, never replaced by a default |
| ordering | R4 | ✅ covered (explicit) | AC-12: the setting is switched on in its own commit after the fixes |
| boundary | R5 | ✅ covered (explicit) | AC-14: exactly 99% passes, compared unrounded |
| adjacency | R5 | ✅ covered (explicit) | AC-14: each folder on its own |
| empty | R5 | ✅ covered (explicit) | AC-14: a folder with nothing measured fails |
| ordering | R5 | ⛔ dismissed | A percentage doesn't depend on order |
| concurrency | R6 | ✅ covered (explicit) | AC-17: staged content is checked, not later unstaged edits |
| empty | R6 | ✅ covered (explicit) | AC-18: a docs-only commit passes; an empty staged file is refused |
| adjacency | R7 | ✅ covered (explicit) | AC-21: two spellings of one path are the same module |
| empty | R7 | ✅ covered (explicit) | AC-21: the gate fails when it finds no test files |
| ordering | R7 | ⛔ dismissed | The gate judges each call alone |
| adjacency | R8 | ✅ covered (explicit) | AC-24: a duplicate finding gets its own closing record |
| empty | R8 | ✅ covered (explicit) | AC-24: none of the 76 is left open |
| ordering | R8 | ⛔ dismissed | Findings are closed independently |
| idempotency | R8 | ⛔ dismissed | Closing sets a final status; doing it again changes nothing |
| concurrency | R8 | ⛔ dismissed | The register is edited by one executor at a time and versioned in git |
| empty | R9 | ✅ covered (explicit) | AC-27: a test file left empty is deleted |
| encoding | R9 | ⛔ dismissed | "Source-text" names a kind of test; no text is compared or measured |
| concurrency | R9 | ⛔ dismissed | Counts are taken from fixed commits |
| boundary | R10 | ✅ covered (explicit) | AC-29: limits and one step either side |
| precision | R10 | ✅ covered (explicit) | AC-29: rounding as documented, no NaN or infinity |
| concurrency | R10 | ✅ covered (explicit) | AC-30: interleavings on the real lock and claims |
| boundary | R11 | ⛔ dismissed | There is no pass mark (OD-24), so there is no threshold |
| adjacency | R11 | ⛔ dismissed | Each break is judged alone; two breaks on one line are two entries |
| empty | R11 | ✅ covered (explicit) | AC-32: a module with no breaks made fails |
| ordering | R11 | ⛔ dismissed | The score doesn't depend on order |
| precision | R11 | ⛔ dismissed | The score is recorded as the tool reports it and compared with nothing |
| boundary | R12 | ✅ covered (explicit) | AC-35: exactly 90% passes, compared unrounded |
| adjacency | R12 | ✅ covered (explicit) | AC-35: no area makes up for another |
| empty | R12 | ✅ covered (explicit) | AC-36: an area that matches no file fails |
| ordering | R12 | ⛔ dismissed | A percentage doesn't depend on order |
| adjacency | R13 | ✅ covered (explicit) | AC-38: each check is its own step |
| empty | R13 | ✅ covered (explicit) | AC-38: a step with nothing to check fails |
| ordering | R13 | ✅ covered (explicit) | AC-38: a step is added by the end of the wave that makes it clean |
| adjacency | R14 | ✅ covered (explicit) | AC-40: references in files that stay are removed too |
| empty | R14 | ✅ covered (explicit) | AC-40: files the operator keeps meet R1 |
| ordering | R14 | ✅ covered (explicit) | AC-39: the answer comes before any deletion |
| adjacency | R15 | ✅ covered (explicit) | AC-41: no commit mixes the behavior change with other work |
| empty | R15 | ✅ covered (explicit) | AC-43: a fork run with zero tests fails |
| ordering | R15 | ✅ covered (explicit) | AC-42 and AC-43: recordings compare order; a later code change needs a new fork run |
| adjacency | R16 | ⛔ dismissed | Each item is separate; the skipped V3 case is counted once, under WINDOWS.md |
| empty | R16 | ✅ covered (explicit) | AC-44: an item already fixed is closed with evidence |
| ordering | R16 | ⛔ dismissed | Items are closed independently |

## Prohibitions (must-NOT)

**Coverage:** 11/11 applicable prohibitions resolved · 0 unresolved (7 resolved, 4 dismissed)

| Prohibition (must-NOT statement) | Requirement | Status | Verification / Reason |
|----------------------------------|-------------|--------|------------------------|
| MUST NOT weaken, skip or delete an assertion to turn a rewritten test green (NAC-1) | R7, R8, R9 | resolved | judgment: code review against the lists in AC-23 and AC-26 |
| MUST NOT remove or loosen a safety guard to satisfy lint or the compiler (NAC-2) | R1, R4 | resolved | judgment: code review of every money-path diff; the recordings back it up |
| MUST NOT meet a check by hiding code from it (NAC-3) | R1, R5, R7, R12 | resolved | test: a search for ignore comments, new excludes, `@ts-ignore` and `warn` severity; casts by review |
| MUST NOT let the run-time check block an exit (NAC-4) | R3 | resolved | test: AC-10's sell case |
| MUST NOT change trading behavior in a lint, typing or test commit (NAC-5) | R1, R2, R4, R15 | resolved | test: `check:commits` and the recordings (AC-42) |
| MUST NOT touch the live database, the real `.env`, the network or Telegram, or start the bot (NAC-6) | all | resolved | test: the SAFE-02 rails and AC-34; plan review for anything run outside the tests |
| MUST NOT drop or silently defer a bug found by a rewritten test (NAC-7) | R7, R8 | resolved | judgment: phase SUMMARY against the register |
| MUST NOT replace a missing money value with a default | R4 | dismissed | Already a positive criterion, AC-13 |
| MUST NOT let the pre-commit hook rewrite the operator's files | R6 | dismissed | Already a positive criterion, AC-17 |
| MUST NOT print a secret in the bad-result alert or log | R3 | dismissed | AC-11 allows only an address and a function name; secret handling is owned by `/gsd-secure-phase` |
| MUST NOT add a dev dependency with a known vulnerability | R5, R6, R10, R11 | dismissed | Canon supply-chain security, owned by `/gsd-secure-phase` and CI-03; AC-45 checks the audit |

No wired-check descriptors are captured (soft capture). The test-tier items are Vitest tests or repository gate scripts, not `node --test` checks, and their paths are set at plan time.

## Ambiguity Report

| Dimension          | Score | Min  | Status | Notes                              |
|--------------------|-------|------|--------|------------------------------------|
| Goal Clarity       | 0.93  | 0.75 | ✓      | Every target is a number or a zero |
| Boundary Clarity   | 0.93  | 0.70 | ✓      | Lines with Phases 29 and 31 settled |
| Constraint Clarity | 0.88  | 0.65 | ✓      | Stryker with Vitest 5 is unverified |
| Acceptance Criteria| 0.88  | 0.70 | ✓      | 45 criteria and 7 must-nots        |
| **Ambiguity**      | 0.09  | ≤0.20| ✓      |                                    |

Status: ✓ = met minimum, ⚠ = below minimum (planner treats as assumption)

**Assumptions not put to the operator** (chosen while writing; correct them in this file if wrong):
- The five coverage areas map to the folders named in R12.
- Type coverage is measured per lint folder, not as one number for the repository.
- Operator-approved unreachable branches don't count towards the 90%.
- The fake ban covers the fork suite too. The question named the unit, integration and real-path suites, but closing AUD-TESTI-022 needs it in the one fork file concerned.
- The bad-result alert isn't repeated on every poll (AC-11).
- The plain-JS files keep the Phase 26 lint exception.

## Interview Log

| Round | Perspective | Question summary | Decision locked |
|-------|-------------|------------------|-----------------|
| 1 | Researcher | 79 test files fake money-path code. How far do the rewrite and the ban go? | Every test. Only the logger, notifier, broadcaster, outside HTTP, Telegram and the clock may be faked |
| 1 | Researcher | 76 open test findings, 69 without a phase. Which close here? | All 76, including the four now assigned to Phase 29 |
| 1 | Researcher | What does zero mean for the 1,869 text-formatting errors? | Numbers allowed in text by one config exception; everything else fixed |
| 2 | Researcher + Simplifier | What does the bot do when a contract result fails the run-time check? (OD-20) | The same as a failed read, plus a log line and an alert |
| 2 | Researcher + Simplifier | Is there a minimum before the coverage floors are locked in? (OD-23) | 90% of branches per area; unreachable branches approved by the operator |
| 2 | Researcher + Simplifier | What happens with breaks Stryker finds that no test notices? (OD-24) | Fix the gaps once over the calculation modules, then one final run; nothing in CI |
| Gate | — | Ambiguity 0.17: write now or ask more? | One more round |
| 3 | Boundary Keeper | When do the checks block CI? | In this phase, lint and formatting included |
| 3 | Boundary Keeper | End with an operator fork run? | Yes, one run on the final code |
| 3 | Boundary Keeper | What happens to the ten finished one-time scripts? | Delete the ones the operator approves; keep and clean the rest |
| Probe | Failure Analyst | What happens to S2–S4 bugs the rewritten tests find? | Record now with a known-bug test; Phase 29 fixes them |
| Probe | Failure Analyst | Six edge rules (exact limits, zero is valid, missing values, staged content only, deleted-test list, floors only rise) | All six |
| Probe | Failure Analyst | Six must-nots | All six (NAC-1 to NAC-6). NAC-7 follows from the S2–S4 answer and D-STOP-THE-LINE |

---

*Phase: 28-lint-zero-real-path-test-quality*
*Spec created: 2026-12-21*
*Next step: /gsd-discuss-phase 28 — implementation decisions (how to build what's specified above)*
