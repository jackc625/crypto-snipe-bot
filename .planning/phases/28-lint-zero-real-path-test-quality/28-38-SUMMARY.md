---
phase: 28-lint-zero-real-path-test-quality
plan: 38
subsystem: testing
tags: [eslint, noUncheckedIndexedAccess, must, realpath, triage, fake-ban]
status: complete

requires:
  - phase: 28-37
    provides: triage codemod pattern; PENDING map owned by 28-38..28-41
provides:
  - AUD-EXIT, AUD-DB, AUD-API, AUD-DASH, AUD-SCRIPTS, AUD-TESTI, AUD-ROOT triage tests and test/realpath/triage/fixtures at ESLint zero (cond rule aside), index-clean, no stand-in cast
  - 16 PENDING entries removed (40 -> 24); promise-site rows 46-61 and 64 done
  - test/realpath/triage/fixtures/childChainContext.ts (a railed child's real chain context)
affects: [28-39, 28-43, 28-45]

actuals:
  tokens: 55200
  tasks: 3
  commits: 3
plan_head_before: d1da4ef6d043d842f34761c532db6812f3b6b411
plan_head_after: f51ecd0f737184ecc3decddd459de6a61a196377

tech-stack:
  added: []
  patterns:
    - "must(value, '<what>') for every non-null assertion and every index read the flag reports"
    - "a closure-set let read through a typed function (firstNonceSeen, replyNow, finishedNow) so tsc does not narrow it to null"
    - "child argv read with .at(): string | undefined with or without the flag"
    - "a railed child builds its ChainContext with buildChainRegistry + createChainContext (HTTP side only)"

key-files:
  created:
    - test/realpath/triage/fixtures/childChainContext.ts
  modified:
    - test/realpath/triage/AUD-EXIT-*.test.ts (45 files)
    - test/realpath/triage/AUD-DB-*.test.ts, AUD-API-*.test.ts (49 files)
    - test/realpath/triage/AUD-DASH-*.test.ts, AUD-SCRIPTS-*.test.ts, AUD-TESTI-*.test.ts (34 files)
    - test/realpath/triage/fixtures/*.ts, launcherForwardSeam.cjs (47 files)
    - scripts/check-realpath-mocks.ts (PENDING entries removed only)
    - .planning/phases/28-lint-zero-real-path-test-quality/28-FAKES-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PROMISE-SITES.md

key-decisions:
  - "fixedBug correct/actual text is never edited: 12 lint hits inside it carry an eslint-disable-next-line naming the rule and PROTOCOL.md section 10; every index read inside proof text was made clean by typing the variable outside the call, so no @ts-expect-error was needed"
  - "Child fixtures that passed a hand-built context cast to never now build the real one (buildChainRegistry + createChainContext, wsRpcUrl left out so no WebSocket owner starts)"
  - "AUD-SCRIPTS-018 runs on the scenario's real JSON-RPC provider and the fake node instead of an in-memory stub cast to JsonRpcProvider"
  - "fixtures/scriptsStatic.ts mirrors the census's getFunction('m') call forms, which 28-36 introduced into recover-sell-ladys"

duration: ~150 min
completed: 2026-12-22
---

# Phase 28 Plan 38: AUD-EXIT, AUD-DB, AUD-API, AUD-DASH, AUD-SCRIPTS, AUD-TESTI, AUD-ROOT triage tests and triage fixtures lint, index and cast clean-up Summary

The 149 triage test files of these seven areas and the 55 triage fixtures now report no ESLint problem (no-unnecessary-condition aside), have no non-null assertion and no stand-in cast, and are index-clean under `--noUncheckedIndexedAccess`.

## Counts (plan files, cond rule off)

- ESLint: 791 -> 0 (EXIT 286, API 133, DB 96, DASH 64, SCRIPTS 53, TESTI 12, fixtures 147). The 402 non-null assertions became `must()` or were dropped where the value was already non-null.
- Index errors under the flag: 341 -> 0.
- Stand-in casts: 18 sites in 16 files -> 0. PENDING: 40 -> 24 entries.
- Suppressions added (outside src/, each names its rule and reason): 12 proof-text disables (listed below); 6 `no-base-to-string` on `String(<log field>)` (28-37's reason); 9 more on values of any type printed or parsed as text (block tags, error codes, a WebSocket frame, a filter field, a React text child, a connect error); 2 `only-throw-error` on loopbackChain's JSON-RPC error objects; 4 `no-require-imports` in the CommonJS preload launcherForwardSeam.cjs; 3 `no-deprecated` (ModuleKind.None for a script transpile, Node10 resolution and baseUrl in programs that reproduce old options); a description added to an existing `no-implied-eval` disable.

## Tasks

| Task | Commit | Files |
|------|--------|-------|
| 1 AUD-EXIT (tracer) | a310f899 | 45 AUD-EXIT tests, PENDING, FAKES-LIST, PROMISE-SITES rows 46-54 |
| 2 AUD-DB, AUD-API | 2723475c | 49 tests, PENDING, FAKES-LIST |
| 3 AUD-DASH, AUD-SCRIPTS, AUD-TESTI, AUD-ROOT, fixtures | f51ecd0f | 34 tests, 47 fixtures + childChainContext.ts, PENDING, FAKES-LIST, PROMISE-SITES rows 55-61, 64 |

AUD-ROOT-001 had no problem; it is unchanged.

## Proof text

Lint hits inside fixedBug correct/actual, each with `eslint-disable-next-line <rule> -- fixedBug proof text ... (PROTOCOL.md section 10)` (line of the comment):

- test/realpath/triage/AUD-EXIT-004.test.ts:359 no-non-null-assertion
- test/realpath/triage/AUD-EXIT-045.test.ts:90 no-non-null-assertion
- test/realpath/triage/AUD-DB-014.test.ts:75 no-unnecessary-boolean-literal-compare
- test/realpath/triage/AUD-DB-038.test.ts:104 no-non-null-assertion
- test/realpath/triage/AUD-API-004.test.ts:301 and :303 no-unnecessary-type-assertion
- test/realpath/triage/AUD-API-004.test.ts:610 no-unnecessary-type-conversion
- test/realpath/triage/AUD-API-026.test.ts:57 no-non-null-assertion; :60 no-non-null-assertion, no-unnecessary-type-assertion
- test/realpath/triage/AUD-API-033.test.ts:123 no-unsafe-assignment
- test/realpath/triage/AUD-SCRIPTS-004.test.ts:274 no-unsafe-assignment
- test/realpath/triage/AUD-TESTI-040.test.ts:115 no-non-null-assertion

Index reads inside proof text, made clean outside the call (text unchanged, no `@ts-expect-error`):

- AUD-EXIT-013 `registered[0]`: `registered` built as a `[T, ...T[]]` tuple from the filtered list, checked with must() after its `toHaveLength(1)`.
- AUD-EXIT-042 `failed[0]`: the same, after `toHaveLength(1)`.
- AUD-EXIT-041 `amountOf(onLent[0])` (guarded by `onLent.length === 0`): `amountOf` takes `undefined` and reads the approval through must(). A `[] | [T, ...T[]]` type does not narrow by length, so the tuple route did not work here.
- AUD-SCRIPTS-025 `rows[0]` (guarded by `rows.length === 1`): `rows` typed `[] | [Row] | [Row, Row, ...Row[]]`, which narrows by length.

For 28-43: the proof-text disables for no-unnecessary-type-assertion and no-non-null-assertion may become unused once the root flag is on (pass-2 item, as in 28-37).

## Verification (each run once, after the last edit to the files it covers)

- Tests: `vitest run --project realpath AUD-EXIT` 50 files / 117 tests passed; `AUD-DB AUD-API` 58 / 123 passed. Task 3: AUD-DASH, AUD-SCRIPTS, AUD-TESTI, AUD-ROOT plus the triage tests that spawn or import a fixture whose behavior-relevant code changed (AUD-BUY-051, AUD-DB-005/-006/-007/-009/-010/-015/-025/-026/-027/-028/-030/-038, AUD-EXIT-017/-044, AUD-API-002/-008, AUD-ANTIRUG-002/-017, AUD-BUY-001/-005, AUD-TX-009/-026, realpath/secretRedaction): 65 files, 138 passed, 1 failed (AUD-SCRIPTS-002, deviation 3); after the fix AUD-SCRIPTS-002 alone passed 2/2 and test/unit/sourceTextGate.test.ts (also uses scriptsStatic) passed 7/7.
- ESLint (cond off, --max-warnings=0) on each task's files and scripts/check-realpath-mocks.ts: 0.
- `npm run typecheck`: exit 0 at each commit. Flag typecheck over the plan files: 0 errors.
- `npm run check:realpath-mocks`: 0 violations, 72 more in 24 PENDING files, 0 stale entries.
- `check.ts --stage phase24 --through-wave D`: RESULT PASS fail=0. `check.ts --stage triage`: RESULT PASS fail=0.

## Deviations from Plan

**1. [Rule 1 - Bug] Codemod output that broke under the flag or at runtime, fixed by hand**
- `must(counts[c], ...) += 1` (an assignment target) in notifierFailedAlert.ts; `ts.isStringLiteral(must(x))` guards that no longer narrowed `x` (AUD-DASH-026, AUD-TESTI-040); `must(let-set-in-closure)` that tsc narrows to null (AUD-EXIT-051 `firstNonce`, AUD-API-015 `reply`, AUD-API-004-emergency `finished`): read through a typed function instead.
- ESLint's no-unnecessary-type-assertion / -conversion verdicts are taken without the flag: they removed `String(argv value)` and two casts the flag needs (AUD-API-023 `caught`, AUD-SCRIPTS-020-boot options). Restored honestly: argv read with `.at()`, `caught` typed by an annotated local, the boot child's four arguments read through must() after its existing non-empty check.

**2. Casts replaced with real values (more than a lint edit)**
- AUD-DB-051 now creates an eth scenario per case and passes its ChainContext to sendCtxAlert; AUD-DB-033 uses `STRATEGY_CHAIN.eth` from test/helpers/strategyChain.ts.
- AUD-SCRIPTS-018 was rewritten onto the fake node: a rugger's call to pool A is mined, its receipt carries the V3 Burn (setReceiptLogs), pool A's reads, symbol and code are node answers, and captureV3RugTx runs on `sc.ctx.httpProvider`. The module-level fixed TX constant became the mined hash, declared in the test under the same name, so the proof text `${TX}` is unchanged.
- goplusHeldAnswer.ts, mudraHeldAnswer.ts and notifierFailedAlert.ts (railed children) build their context with the new fixtures/childChainContext.ts. mudra's context now logs with `chain: 'bsc'` (it was labelled eth with chainId 56).

**3. [Rule 1 - Bug] AUD-SCRIPTS-002 failed on the current scripts (regression from 28-36)**
- Found during: Task 3's test run. 28-36 (329ed4de) moved scripts/recover-sell-ladys.ts to `getFunction(name)(...)` and `getFunction(name).send(...)`. fixtures/scriptsStatic.ts (the test-side mirror of .planning/audit/tools/signing-census.ts) left that form out ("no script needs it"), so it found no signing point in recover-sell-ladys and the precondition `recover-sell-ladys still has a detected signing point` failed.
- Fix: scriptsStatic mirrors the census's two getFunction forms (a non-literal name reads as not in the ABI, so state-changing, as the census treats it). The detail assertion's API names became `contract.approve.send` and `contract.swapExactTokensForETHSupportingFeeOnTransferTokens.send`, the census's name for the form the script now uses. The knownBug claim and its rows did not change. Not a bot finding: the script signs as before; only the test's scanner was blind.
- Commit: f51ecd0f

**4. Tracer gate:** Task 1's verify ran once after its last edit and passed. It was not run a second time (CLAUDE.md: no repeated runs).

**5. Dead code removed by no-unused-vars:** unused imports (`parseEther`, `sellRouterOf`, `RUG`, `knownBug` in AUD-DB-004, `type Scenario` in 19 files), unused locals (`pollMs`, `fromLog`, `sc`, `router`, `TOKEN` in mudraHeldAnswer, the `void x` statements that kept them used), unused `_write` and `write` parameters. Calls with effects stay (`d.press()`, the boot child's bound timer).

No gate script changed beyond removing PENDING entries. scriptsStatic.ts is a test fixture (deviation 3). No src/ change. No new test case. No new register finding.

## Known Stubs

None.

## Self-Check: PASSED

- Commits a310f899, 2723475c, f51ecd0f are ancestors of HEAD.
- test/realpath/triage/fixtures/childChainContext.ts exists and is tracked.
- scripts/check-realpath-mocks.ts holds no PENDING entry under test/realpath/triage.
