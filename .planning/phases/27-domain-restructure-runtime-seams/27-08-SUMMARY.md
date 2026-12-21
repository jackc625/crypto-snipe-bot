---
phase: 27-domain-restructure-runtime-seams
plan: 08
subsystem: infra
tags: [restructure, split, nonce-lock, submission, mev, risk, provider, bytecode-scan, signing-census]

requires:
  - phase: 27-07
    provides: foundation splits (db, dbSchema, envNumber, config/legacy, chain registry) and the D-37 sourceGraph grouping
provides:
  - nonceAuthority split into nonceLockTypes and nonceLockQueue; lock state, withNonceLock and registerSingleton stay in nonceAuthority.ts
  - txSettle split (settleTakeover.ts); reconciliation split (reconcileConfig, gasMath, bids, inclusion); bloxroute (bloxrouteCancel.ts) and flashbots (flashbotsBundle.ts) helper splits
  - bytecodeScan split (proxyProof.ts); provider split (wsOwner.ts holds ChainWsOwner whole)
  - risk domain receives checkResult.ts, walletFloor.ts (checkWalletBalance) and affordability.ts (checkEntryExitAffordability) from preflight
affects: [27-09, 27-10, 27-11, 27-12, 27-14, 27-26, 27-27, 27-28]

actuals:
  tokens: 103000
  tasks: 3
  commits: 8
plan_head_before: 7784a85f2509efb571e634214a1cef30aec6b1ed
plan_head_after: 8b545277aba7a25966b6536f90a67e0a55fe9587

tech-stack:
  added: []
  patterns:
    - "Keep-mode verbatim split: the kept module re-exports the old surface from its fragments; fragments never import the kept module"
    - "Cross-domain extraction (preflight -> risk) imports only matrix-allowed modules (risk -> submission/mev/gasMath.ts)"

key-files:
  created:
    - src/infra/concurrency/nonceLockTypes.ts
    - src/infra/concurrency/nonceLockQueue.ts
    - src/submission/settleTakeover.ts
    - src/submission/mev/reconcileConfig.ts
    - src/submission/mev/gasMath.ts
    - src/submission/mev/bids.ts
    - src/submission/mev/inclusion.ts
    - src/submission/mev/bloxrouteCancel.ts
    - src/submission/mev/flashbotsBundle.ts
    - src/safety/honeypot/proxyProof.ts
    - src/infra/providers/wsOwner.ts
    - src/risk/checkResult.ts
    - src/risk/walletFloor.ts
    - src/risk/affordability.ts
  modified:
    - src/infra/concurrency/nonceAuthority.ts
    - src/submission/txSettle.ts
    - src/submission/mev/reconciliation.ts
    - src/submission/mev/bloxroute.ts
    - src/submission/mev/flashbots.ts
    - src/safety/honeypot/bytecodeScan.ts
    - src/infra/providers/index.ts
    - src/preflight.ts

key-decisions:
  - "27-08: provider split follows 27-PLACEMENT.md 2.8 (binding): ChainWsOwner and its helpers go to src/infra/providers/wsOwner.ts and index.ts keeps the getters; the plan's acceptance wording (provider module = class plus imports) describes the same split from the class's side"
  - "27-08: src/risk/affordability.ts imports latestFeeMarket and FeeMarketUnavailableError from submission/mev/gasMath.ts, not the reconciliation surface, because the 6.1 matrix lets risk import only mev/gasMath.ts and mev/types.ts"
  - "27-08: preflight's three import comments move verbatim with the import each explains (dbPath comment stays in preflight.ts; applyGasMultiplier comment to risk/affordability.ts; type-only ChainConfig comment to risk/checkResult.ts); the judge's comment multiset check passes"
  - "27-08: no accessor REFACTOR commit was needed: the only module-level let (provider wsModuleCache) moves with its one assigner, and D-35 rules out accessors for collections"

patterns-established:
  - "Census diff per split: compare kind, lock status and API of every non-excluded site, sorted, so a site that only changes file (SIG-063 rawSendBundle to flashbotsBundle.ts) shows as the same set"

requirements-completed: [STRUCT-02, STRUCT-03]

coverage:
  - id: D1
    description: "nonceAuthority split with lock state, withNonceLock, NonceLockTicket re-export and registerSingleton('nonceAuthority') still in nonceAuthority.ts (376 code lines)"
    requirement: STRUCT-02
    verification:
      - kind: unit
        ref: "test/unit/bot/buyNonceLock.test.ts test/unit/exitEngine/sellNonceLock.test.ts test/unit/utils/nonceAuthority.test.ts test/unit/guards/singleton.test.ts"
        status: pass
      - kind: integration
        ref: "test/realpath/ordering/identity.test.ts test/realpath/triage/AUD-TX-006.test.ts test/realpath/nonceLock.test.ts"
        status: pass
      - kind: other
        ref: "npm run check:census (17 sites, locked 15, unlocked 2, floor 17, unlocked list unchanged)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Settlement, reconciliation, Bloxroute and Flashbots modules split verbatim; census site set unchanged"
    requirement: STRUCT-02
    verification:
      - kind: unit
        ref: "test/unit/mevStrategies"
        status: pass
      - kind: integration
        ref: "test/integration/mevStrategies.test.ts test/integration/txManager.test.ts test/realpath/txSettle.test.ts"
        status: pass
      - kind: other
        ref: "npm run check:census after each split"
        status: pass
    human_judgment: false
  - id: D3
    description: "Bytecode scan, provider non-class code and preflight wallet/affordability checks split; risk domain holds checkWalletBalance and checkEntryExitAffordability"
    requirement: STRUCT-03
    verification:
      - kind: unit
        ref: "test/unit/bytecodeScan.test.ts test/unit/provider.test.ts test/unit/preflight"
        status: pass
      - kind: integration
        ref: "test/integration/wsReconnect.test.ts test/integration/anti-rug/wsReconnectBackfill.test.ts test/integration/preflightCli.test.ts test/realpath/wsOwner.test.ts"
        status: pass
    human_judgment: false
  - id: D4
    description: "Every 27-08 commit passes the restructure judge's split rule (AC-6, AC-8, NAC-1, NAC-3)"
    requirement: STRUCT-03
    verification:
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --plan 27-08 (8 PASS, 0 failed)"
        status: pass
    human_judgment: false

duration: 17min
completed: 2026-12-16
status: complete
---

# Phase 27 Plan 08: Money-Path Foundation Splits Summary

**Eight verbatim split commits: the nonce lock's types and queue helpers, the settlement takeover types, the reconciliation config/gas-math/bids/inclusion fragments, the Bloxroute and Flashbots helpers, the proxy-slot proof, the WebSocket owner and preflight's wallet floor and affordability checks (moved into src/risk/). The lock identity is unchanged, and so is every signing site's lock status: 17 sites, 15 locked, the same 2 unlocked.**

## Performance

- **Duration:** about 17 min
- **Started:** 2026-12-16T23:37:43Z
- **Completed:** 2026-12-16T23:54:21Z
- **Tasks:** 3
- **Files modified:** 22 (14 created, 8 modified)

## Accomplishments

- The nonce authority is under the file limit (376 code lines). `locks`, `held`, `withNonceLock`, `createNonceLockTicket` and `registerSingleton('nonceAuthority', ...)` stay in `src/infra/concurrency/nonceAuthority.ts` (D-NONCE-AUTHORITY-ALL). The census's `LOCK_MODULE_REL` and the identity test still name this file.
- The submission modules split as far as verbatim extraction goes. `gasMath.ts` is the module risk/ may import (27-PLACEMENT.md 6.1).
- The risk domain now holds the runtime money gates `checkWalletBalance` (`src/risk/walletFloor.ts`) and `checkEntryExitAffordability` (`src/risk/affordability.ts`). `src/preflight.ts` no longer defines them; it re-exports them, so the preflight mocks still intercept them.
- The signing census matched the baseline after every split, and the red-proof manifest still fails on the same 17 rows.

## Task Commits

Every commit is a `split(27-08):` commit. The census line before each commit was the same every time: `17 transaction-signing sites (locked 15, unlocked 2, unknown 0, dead 0), floor 17; excluded 0 by auditor and 53 by census; message-signing 1; 0 problem(s)`. Only the src file count changed, as new files appeared.

| # | Task | Commit | Split | Census src files | Judge |
|---|------|--------|-------|------------------|-------|
| 1 | Task 1 (tracer) | `0f8d4c6` | nonceAuthority -> nonceLockTypes, nonceLockQueue | 114 | PASS |
| 2 | Task 2 | `0c79244` | txSettle -> settleTakeover | 115 | PASS |
| 3 | Task 2 | `beae40e` | reconciliation -> reconcileConfig, gasMath, bids, inclusion | 119 | PASS |
| 4 | Task 2 | `3bba618` | bloxroute -> bloxrouteCancel | 120 | PASS |
| 5 | Task 2 | `5568237` | flashbots -> flashbotsBundle | 121 | PASS |
| 6 | Task 3 | `2f30ba9` | bytecodeScan -> proxyProof | 122 | PASS |
| 7 | Task 3 | `e4cce80` | provider index -> wsOwner | 123 | PASS |
| 8 | Task 3 | `8b54527` | preflight -> risk/checkResult, risk/walletFloor, risk/affordability | 126 | PASS |

For each commit I also diffed the per-site census list (kind, lock status, API, sorted) against the plan-start baseline. All 8 matched. In commit 5 the message-signing site SIG-063 (`rawSendBundle`, `signer.signMessage`) moved to `flashbotsBundle.ts`, as 27-PLACEMENT.md 2.18 says. It is message signing, not transaction signing, and the three locked tx-signing sites in `FlashbotsMevStrategy.signAndSubmit` stay in `flashbots.ts`.

For each commit I ran, before committing: `npm run typecheck`, `npm run check:vi-mock` (654 calls, 0 violations), prettier check, `npm run check:census` and the tests named in that task. I also ran `check:cycles` on the reconciliation, provider and preflight splits (no violations).

## Modules still over 400 code lines

| Module | Code lines | Why | Plan that resolves it |
|---|---:|---|---|
| `src/submission/txSettle.ts` | 703 | `settleUnderLock` (619) is one statement | 27-27 (settleUnderLock break-up) |
| `src/infra/providers/wsOwner.ts` | 687 | `ChainWsOwner` class (583) is one statement | 27-26 (ChainWsOwner REFACTOR) |
| `src/submission/mev/reconciliation.ts` | 497 | `submitWithReconciliation` (469) is one statement | 27-27 (break-up) |
| `src/preflight.ts` | 465 | the ops checks and runner, still at the old path | 27-11 (move to `src/ops/preflight/` and the ops splits) |
| `src/submission/mev/bloxroute.ts` | 406 | `BloxrouteMevStrategy` class (380) plus imports | 27-28 Task 3 (Bloxroute method break-ups) |

Near the limit: `src/infra/concurrency/nonceAuthority.ts` (376), `src/submission/mev/flashbots.ts` (375). All other new modules are under 300.

## Files Created/Modified

- `src/infra/concurrency/nonceLockTypes.ts`: lock types, NonceLockError, WAIT_BOUND_KEY, assertNonceLockBounds, RUN_HOLD_BOUND_KEY
- `src/infra/concurrency/nonceLockQueue.ts`: the `nonce-authority` log child, runTickets, the stuck-wallet marks, the queue helpers, enqueue, grantTo
- `src/submission/settleTakeover.ts`: settle types, takeover ops and payloads, publicTxWaitMs
- `src/submission/mev/reconcileConfig.ts`, `gasMath.ts`, `bids.ts`, `inclusion.ts`: reconciliation fragments per 27-PLACEMENT.md 2.4
- `src/submission/mev/bloxrouteCancel.ts`, `flashbotsBundle.ts`: strategy module helpers and the shared log children
- `src/safety/honeypot/proxyProof.ts`: the EIP-1967 proxy-slot proof
- `src/infra/providers/wsOwner.ts`: ChainWsOwner (whole) and its WS helpers
- `src/risk/checkResult.ts`, `walletFloor.ts`, `affordability.ts`: the risk extractions from preflight
- Kept modules (`nonceAuthority.ts`, `txSettle.ts`, `reconciliation.ts`, `bloxroute.ts`, `flashbots.ts`, `bytecodeScan.ts`, `providers/index.ts`, `preflight.ts`) re-export their old surfaces

## Decisions Made

- **Provider split as placed.** 27-PLACEMENT.md 2.8 is binding (D-27), so `ChainWsOwner` and its helpers went to `wsOwner.ts` and `index.ts` kept the HTTP/WS getters and the provider maps. Task 3's criterion "the provider module's remaining size is the class plus its imports" describes the same split from the class's side.
- **risk -> gasMath import.** The extracted `checkEntryExitAffordability` used to import `latestFeeMarket` and `FeeMarketUnavailableError` from the reconciliation surface. In `risk/affordability.ts` they come from `submission/mev/gasMath.ts`, the module the 6.1 matrix allows (risk -> submission only `mev/gasMath.ts`, `mev/types.ts`). The judge excludes import declarations, and the bindings are the same objects.
- **Import comments.** preflight's import block had three comments between imports. Each one moved verbatim with the import it explains, and the judge's comment-multiset check passed.
- **No accessor REFACTOR commits.** No `let` was separated from its assigner. Collections keep their sibling writers under D-35.

## Deviations from Plan

None that change scope, placement or behavior. Two tooling notes:

- The 27-07 scratch split helper (`split.ts`) refuses fragments outside the source's folder and comments between imports. For the preflight -> risk extraction I used a copy that allows both and rebases relative import specifiers to the fragment's folder. I then put the three import comments back by hand (see Decisions). The judge passed the commit.
- I corrected the Bloxroute commit message with `--amend` (my own commit, unpushed, made a minute earlier) and re-ran the judge (PASS). The first message said the class module was under 400 lines, but it is 406 code lines, as 27-PLACEMENT.md 2.17 predicted.

**Total deviations:** 0 auto-fixed. **Impact on plan:** none.

## Issues Encountered

- No D-37-class test breakage. No test finds any of these modules by exported name, and the path probes (`test/realpath/preflightKeys.test.ts`, `scripts/red-proof-conversions.ts` lock-import-preflight-src, `test/unit/guards/singleton.test.ts`, the census `LOCK_MODULE_REL`) name files that keep their paths and anchors.
- `red-proof-conversions.ts --check-manifest`: the same 17 pre-existing MANIFEST-FAIL rows as after 27-07 (Phase 29 HYG-03), with an identical sorted diff.
- No findings (D-13) and no capital-safety issues found.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Ready for 27-09 (wave gate with the full suite).
- 27-11 moves `src/preflight.ts` to `src/ops/preflight/index.ts` and splits the ops parts. The risk modules are already in place for it.
- 27-12's execution-side affordability gate can import `src/risk/affordability.ts` directly (27-PLACEMENT.md section 5).

## Self-Check: PASSED

- All 14 created files exist on disk; all 8 commit hashes are ancestors of HEAD.
- `node scripts/check-restructure-commit.ts --plan 27-08`: 8 commits judged, 0 failed.
- `git grep "registerSingleton('nonceAuthority'" -- src` names only `src/infra/concurrency/nonceAuthority.ts`; `src/preflight.ts` defines no `checkWalletBalance`.

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-16*
