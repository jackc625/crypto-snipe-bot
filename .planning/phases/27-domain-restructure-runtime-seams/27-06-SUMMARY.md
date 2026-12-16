---
phase: 27-domain-restructure-runtime-seams
plan: 06
subsystem: infra
tags: [restructure, move-codemod, config, chain, safety, risk, submission, exit]

requires:
  - phase: 27-05
    provides: infra/ moves (logger, db, providers, nonceAuthority, exitManager, guards) the moved files import
  - phase: 27-04
    provides: 27-PLACEMENT.md (D-27) target paths and move order
  - phase: 27-03
    provides: move codemod (scripts/move-module.ts) and pure-move judge (scripts/check-restructure-commit.ts)
provides:
  - src/config/ (loadEnv, load, loadLegacyLogOrder, envNumber, legacy.ts = the old src/config.ts)
  - src/chain/ (index.ts = the old chainRegistry, chainStop, nativeCurrency, positionRef, positionDex)
  - src/safety/honeypot/*, src/safety/providers/*, src/safety/tokenSafety.ts
  - src/risk/riskManager.ts
  - src/submission/ (txManager, txSettle, privateApproval, receiptDecoder, walletNonceScan, exitAbort, minOut) and src/submission/mev/*
  - src/exit/exitBudget.ts
  - move codemod lists casing-alias mentions as manual checks (case-insensitive mention scan)
affects: [27-07, 27-08, 27-09, 27-10, 27-11, 27-13, 27-19]

actuals:
  tokens: 86832
  tasks: 3
  commits: 21
plan_head_before: 7d5abe82bbc97f4a204f354c3365207c0069bd38
plan_head_after: 05d0ef065069cc96bdf4f060ab711aa2b8426714

tech-stack:
  added: []
  patterns:
    - "Per move: codemod dry run, real run, gates, move commit, judge --rev HEAD; string-embedded paths follow in a separate chore commit"
    - "Casing aliases ('...' as string) and folder-only or prefix-less path text are outside the codemod's resolver: grep for them after each move"

key-files:
  created:
    - src/config/loadEnv.ts
    - src/config/load.ts
    - src/config/loadLegacyLogOrder.ts
    - src/config/envNumber.ts
    - src/config/legacy.ts
    - src/chain/index.ts
    - src/chain/chainStop.ts
    - src/chain/nativeCurrency.ts
    - src/chain/positionRef.ts
    - src/chain/positionDex.ts
    - src/safety/honeypot/ (7 files)
    - src/safety/providers/ (4 files)
    - src/safety/tokenSafety.ts
    - src/risk/riskManager.ts
    - src/submission/ (7 files)
    - src/submission/mev/ (5 files)
    - src/exit/exitBudget.ts
  modified:
    - src/main.ts (second side-effect import now ./config/loadLegacyLogOrder.ts)
    - scripts/move-module.ts (case-insensitive mention scan)
    - test/unit/env/entryEnvFirst.test.ts (four env-free rows)
    - test/unit/guards/singleton.test.ts (casing aliases)
    - scripts/red-proof-conversions.ts, test/unit/realpathMockGate.test.ts, test/unit/sourceTextGate.test.ts, test/realpath/triage/AUD-BUY-032.test.ts, test/unit/codeQuality.test.ts (string-embedded paths)

key-decisions:
  - "27-06: string-embedded paths that the codemod cannot resolve (casing aliases, prefix-less mutant text, path probes) are followed in chore commits so each probe names a file that exists; descriptive messages, titles and comments naming old paths stay as history"
  - "27-06: the move codemod's mention scan ignores case, so the 27-10/27-11 moves list singleton.test's ExitEngine/Detector/Registry aliases as manual checks"

patterns-established:
  - "Pattern: chain each move's test run and its commit with && so a failing pin stops the commit"

requirements-completed: [STRUCT-01, STRUCT-03]

coverage:
  - id: D1
    description: "Config domain at src/config/ with the env-first import order unchanged (src/env/ gone)"
    requirement: STRUCT-03
    verification:
      - kind: unit
        ref: "test/unit/mainEntry.test.ts, test/unit/env/entryEnvFirst.test.ts, envExampleSpecs, envExampleReadSync, envNumber, configEnvVar"
        status: pass
      - kind: other
        ref: "npm run check:smoke (43 of 43)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Chain, safety and risk domains at their 27-PLACEMENT.md paths; chainStop identity unchanged"
    requirement: STRUCT-01
    verification:
      - kind: integration
        ref: "test/realpath/ordering/identity.test.ts (7/7)"
        status: pass
      - kind: unit
        ref: "test/unit/chainRegistry.test.ts, test/unit/riskManager.test.ts, test/unit/safetyBank"
        status: pass
    human_judgment: false
  - id: D3
    description: "Submission domain, MEV strategies and the exit budget moved; signing census unchanged"
    requirement: STRUCT-01
    verification:
      - kind: other
        ref: "npm run check:census (17 sites, locked 15, unlocked 2, floor 17, 0 problems)"
        status: pass
      - kind: integration
        ref: "test/unit/mevStrategies, receiptDecoder, minOut, test/integration/txManager.test.ts, test/integration/mevStrategies.test.ts (131/131)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Every commit passes the pure-move judge; typecheck and check:vi-mock pass at each move commit"
    requirement: STRUCT-03
    verification:
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --plan 27-06 (21 commits, 0 failed)"
        status: pass
    human_judgment: false

duration: 39min
completed: 2026-12-16
status: complete
---

# Phase 27 Plan 06: Config, chain, safety, risk, submission and exit-leaf moves Summary

**36 foundation files moved by 15 codemod commits to src/config, src/chain, src/safety, src/risk, src/submission (+ mev/) and src/exit/exitBudget.ts. The env-first order, the chainStop identity and the 17-site signing census are unchanged. src/env/ is gone and src/utils/ holds only exitWatchdog.ts, which moves in 27-13.**

## Performance

- **Duration:** 39 min
- **Started:** 2026-12-16T22:13:58Z
- **Completed:** 2026-12-16T22:53:00Z
- **Tasks:** 3
- **Files modified:** 256 (690 insertions, 693 deletions; renames counted once)

## Accomplishments

- Config domain: the three env loaders, envNumber and the old `src/config.ts` (now `src/config/legacy.ts`) live in `src/config/`. `src/main.ts` still imports the Node floor first and `./config/loadLegacyLogOrder.ts` second. Every script's loader import changed only in its specifier.
- Chain, safety and risk domains: `chainRegistry` is at `src/chain/index.ts` (the surface path that 27-07 splits). `chainStop` moved whole with its `registerSingleton`, so the identity test's specifiers changed only in that move commit (AC-47). The honeypot and safety-provider folders, tokenSafety and riskManager are at their approved paths.
- Submission and exit leaf: the seven submission modules, the five MEV strategies and exitBudget moved. `check:census` reports the same 17 sites (locked 15, unlocked 2), floor 17, after both signing-module commits. The unlocked rows are unchanged; both are in scripts/recover-sell-ladys.ts.
- A codemod gap is fixed: casing aliases are now listed as manual checks, which helps the 27-10 and 27-11 moves.

## Task Commits and per-commit gates (AC-4)

Before each move commit I ran typecheck, check:vi-mock, format:check, the triage ledger check (`.planning/audit/tools/check.ts --stage triage`, PASS every time) and the moved module's own tests. After each commit I ran the judge (`check-restructure-commit.ts --rev HEAD`).

| Task | Commit | What | Judge | typecheck | check:vi-mock | Pinning tests / gates |
|------|--------|------|-------|-----------|---------------|-----------------------|
| 1 | `53a55d22` | move: env loaders to src/config/ (17 refs, 15 files) | PASS move | pass | pass (654/0) | mainEntry, envExampleSpecs, envExampleReadSync, envNumber, configEnvVar; check:smoke 43/43; entryEnvFirst (c) pre-existing failure, see deviation 1 |
| 1 | `6e7d44ad` | test: four env-free rows in entryEnvFirst | PASS none | n/a | n/a | entryEnvFirst 6/6, dotenvSrcSkip |
| 1 | `094d182a` | move: envNumber to src/config/envNumber.ts (41 refs, 33 files) | PASS move | pass | pass | envNumber, envNumberScan, env tests, preflightKeys (realpath); check:smoke 43/43 |
| 1 | `b9f43971` | move: config.ts to src/config/legacy.ts (55 refs, 37 files) | PASS move | pass | pass | env tests, sourceTextGate, spawnSites; check:smoke 43/43 |
| 1 | `f5cd116f` | chore: realpathMockGate case, red-proof main-imports-config row | PASS none | pass | n/a | realpathMockGate 11/11; red-proof manifest same 17 |
| 2 | `8d6823ef` | move: nativeCurrency, positionRef to src/chain/ (17 refs) | PASS move | pass | pass | no direct test importer except the fork replay |
| 2 | `265e452f` | move: chainRegistry to src/chain/index.ts (119 refs, 83 files) | PASS move | pass | pass | chainRegistry, chainRegistry/, forkCapture; wsOwner (realpath) 10/10 |
| 2 | `65d3984d` | move: chainStop to src/chain/chainStop.ts (12 refs, 7 files) | PASS move | pass | pass | identity 7/7, api/chains; guards/singleton failed (casing aliases), see deviation 2 |
| 2 | `0f0b0f90` | chore: casing aliases in singleton.test (nonceAuthority, exitManager, chainStop) | PASS none | n/a | n/a | singleton.test 43/43 |
| 2 | `58e03222` | fix: codemod mention scan ignores case | PASS none | pass | n/a | dry run of the exitEngine move lists singleton.test.ts:47 |
| 2 | `a39d38a7` | move: positionDex to src/chain/ (7 refs) | PASS move | pass | pass | AUD-API-029 |
| 2 | `c5cf30dd` | move: honeypot/* to src/safety/honeypot/ (65 refs, 25 files) | PASS move | pass | pass | 8 honeypot unit/integration files 37/37 |
| 2 | `4dc6d6ea` | move: safetyProviders/* to src/safety/providers/ (11 refs) | PASS move | pass | pass | lockShare, safetyBank/, AUD-BUY-051, AUD-BUY-032, harness (realpath) |
| 2 | `a404a349` | move: tokenSafety to src/safety/ (32 refs, 20 files) | PASS move | pass | pass | safetyBank/, thirdPartyHttpFence, v2/v3HoneypotIntegration 27/27 |
| 2 | `ca4e6faa` | move: riskManager to src/risk/ (53 refs, 35 files) | PASS move | pass | pass | riskManager 8/8 |
| 3 | `cb328bec` | move: exitAbort, minOut, walletNonceScan, receiptDecoder to src/submission/ (32 refs) | PASS move | pass | pass | minOut, receiptDecoder 20/20 |
| 3 | `ef4b9b92` | move: mevStrategies/* to src/submission/mev/ (129 refs, 43 files) | PASS move | pass | pass | check:census 17/floor 17/0 problems; mevStrategies unit+integration 97/97 |
| 3 | `44b94636` | move: txSettle, txManager, privateApproval to src/submission/ (126 refs, 70 files) | PASS move | pass | pass | check:census 17/floor 17/0 problems; txManager (integration) 14/14, txSettle (realpath) 18/18 |
| 3 | `e32945f4` | move: exitBudget to src/exit/exitBudget.ts (4 refs) | PASS move | pass | pass | exitTakeoverBackstop (realpath) |
| 3 | `c9211d73` | chore: red-proof guard-imports-config row, sourceTextGate fixtures | PASS none | n/a | n/a | sourceTextGate, mainEntry 15/15; red-proof manifest same 17 |
| 3 | `05d0ef06` | chore: AUD-BUY-032 absence probe, codeQuality abis path | PASS none | n/a | n/a | AUD-BUY-032, codeQuality |

Plan-level verification at the last commit `05d0ef06`: `check-restructure-commit.ts --plan 27-06` judged 21 commits with 0 failed. typecheck, check:vi-mock (654 calls, 0 violations) and format:check pass. check:census: 17 sites, 0 problems. check:smoke: 43 of 43. check:deps: 0 violations. Every task's `<verify>` block passed end to end.

`red-proof-conversions.ts --check-manifest` reports the same 17 pre-existing failing rows (Phase 29 HYG-03) before and after each red-proof edit. I compared them by row name.

## Files Created/Modified

- `src/config/` holds the env loaders, envNumber and `legacy.ts` (the old src/config.ts).
- `src/chain/` holds `index.ts` (the old chainRegistry), chainStop, nativeCurrency, positionRef and positionDex.
- `src/safety/` holds `honeypot/` (7 files), `providers/` (4 files) and `tokenSafety.ts`.
- `src/risk/riskManager.ts`.
- `src/submission/` holds 7 modules, and `src/submission/mev/` holds 5 strategies.
- `src/exit/exitBudget.ts`.
- `scripts/move-module.ts`: the mention scan now ignores case.
- Test and script edits outside the move commits are listed under Deviations.

## Decisions Made

- Some string-embedded paths are not references, so the codemod cannot rewrite them: probes, fixtures, mutant import text and casing aliases. I followed them in chore commits so each one names a file that exists. Descriptive text naming old paths stays as history, as in 27-05: diagnostic messages, test titles, the RPC_TIMEOUT_MS env description, AUD-DB-005's actualPlain text and comments.
- Move grouping followed the order in 27-PLACEMENT.md section 8:
  - chain leaves, then chainRegistry, then chainStop alone (because of the identity test), then positionDex
  - the honeypot folder, the providers, then tokenSafety
  - riskManager
  - the submission leaves, then the MEV folder, then the three signing modules, so the census ran after each signing group
  - exitBudget

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] entryEnvFirst (c) already failed before this plan**
- **Found during:** Task 1, first move.
- **Issue:** Test (c) requires every top-level `scripts/*.ts` to be in exactly one list. The 27-02 and 27-03 scripts check-deps, check-sizes, check-restructure-commit and move-module had no ENV_FREE_SCRIPTS row, so (c) failed on the 27-05 tree. This is a test-table gap, not a src bug.
- **Fix:** Added four rows, each with its reason. Test (b) confirms none of them reaches a loader. No assertion or expected value changed.
- **Committed in:** `6e7d44ad`

**2. [Rule 1 - Bug] Casing aliases in singleton.test.ts named the old folders**
- **Found during:** Task 2, chainStop move.
- **Issue:** `test/unit/guards/singleton.test.ts` loads each guarded module under a casing alias (`'...' as string`). Windows resolves these case-insensitively, but the codemod resolves case-sensitively, so it neither rewrote nor listed them. The 27-05 moves `a091f5c3` and `44f178cc` had left the nonceAuthority and exitManager aliases on `src/utils/`, and the chainStop move left its alias on `src/`. In three tests the import failed with ERR_MODULE_NOT_FOUND instead of SINGLETON_DUPLICATE.
- **Note:** I chained the test run and the chainStop move commit with `;` instead of `&&`, so `65d3984d` was committed before I read the failure. The move commit is still a pure move (judge PASS). The follow-up commit fixes all three aliases. Later commits chained with `&&`.
- **Fix:** Pointed the aliases at `src/infra/concurrency/{NonceAuthority,ExitManager}.ts` and `src/chain/ChainStop.ts`. singleton.test passes 43/43.
- **Committed in:** `0f0b0f90`

**3. [Rule 2 - Missing critical] Move codemod did not list casing-alias mentions**
- **Found during:** Task 2.
- **Fix:** `embeddedMentions` in `scripts/move-module.ts` now matches without regard to case. Rewrites are unchanged. A dry run of the 27-10 exitEngine move now lists `singleton.test.ts:47`.
- **Committed in:** `58e03222`

**4. [Rule 1 - Bug] String-embedded paths the codemod could not list**
- **Found during:** Tasks 1 and 3 (grep after the moves).
- **Issue:** Some text names a moved file but is not an import or literal reference, so the codemod's mention scan did not catch it:
  - red-proof `guard-imports-config` plants `import '../config.ts'`. It has no `src/` prefix, so the scan missed it.
  - two sourceTextGate fixtures read `src/config.ts`.
  - AUD-BUY-032's honeypot.is absence probe looked in `src/utils/safetyProviders/`. After the move it could no longer see a recreated module.
  - codeQuality INFRA-03 skipped `src/utils/abis.ts`, a 27-05 leftover. It passed only by accident.
- **Fix:** Followed each path to the new location. No claim or expected value changed.
- **Committed in:** `c9211d73`, `05d0ef06` (the realpathMockGate and main-imports-config rows the codemod did list are in `f5cd116f`).

**5. [Rule 3 - Blocking] Empty folders left by git mv**
- `rmdir` removed the empty folders src/env, src/utils/honeypot, src/utils/safetyProviders and src/utils/mevStrategies. Task 1's `test ! -e src/env` needed this. There was no git change.

---

**Total deviations:** 5 auto-fixed: 2 blocking, 2 bugs in test or path text, 1 missing tool check.
**Impact on plan:** All fixes are in test or tool text. No src/ behavior changed and no assertion was weakened.

## Issues Encountered

- No capital-safety bug and no non-capital src/ bug was found. No finding IDs were opened.
- No forbidden import edge appeared. check:deps reports 0 violations with all of these domains in place.
- **For the 27-10 and 27-11 executors:** singleton.test.ts also holds casing aliases for exitEngine, detector and registry. The codemod now lists them as manual checks, so follow them in a chore commit. The codemod still misses text that has no `src/` prefix or that names only a folder. After each move, grep test/ and scripts/ for the old base name.
- PLACEMENT's reference counts sometimes differ from the codemod's (exitBudget: "11 in 4 files" in PLACEMENT, 4 references in 3 files from the codemod). PLACEMENT's counts include mentions in comments. The codemod resolves every live reference, and typecheck and check:vi-mock confirm it.

## User Setup Required

None. No external service configuration is required.

## Next Phase Readiness

- 27-07 and 27-08 can split envNumber, legacy.ts, chain/index.ts, txSettle, mev/reconciliation, mev/bloxroute, mev/flashbots and honeypot/bytecodeScan in place.
- `src/utils/` holds only exitWatchdog.ts, which moves to app in 27-13.

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-16*

## Self-Check: PASSED

- All 15 key created paths exist (honeypot 7, providers 4, submission 7, mev 5 files counted on disk).
- All 21 plan commits are ancestors of HEAD.
