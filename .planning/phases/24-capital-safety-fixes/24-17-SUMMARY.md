---
phase: 24-capital-safety-fixes
plan: 17
subsystem: exit-engine
tags: [exit-monitor, pricing, exit-attempts, sqlite, crash-safety, reorg, anti-rug-takeover]
requires:
  - phase: 24-16
    provides: floored exit sells (D-28), V2/V3 sell builders, approve-at-buy
  - phase: 24-12
    provides: settleUnderLock takeover (D-57), buy intents and KP-takeover pattern
  - phase: 24-10
    provides: buy intents, intent-identity positions, per-trade monitors (AUD-EXIT-018)
  - phase: 24-05
    provides: depth-waited close (AUD-EXIT-020), restoreHeldAfterReorg
provides:
  - schema 13 (exit_state rebuild: nullable entry/high-water mark, probe_amount_raw, token_decimals, sell_tax_bps)
  - schema 14 (completed partial tiers stored by target value)
  - schema 15 (exit_attempts) with reconcileExitAttempts at boot
  - priced-per-whole-token exit monitor that is always armed, one poll at a time, never waiting on alerts
  - one balance-truth handler for every non-closing full-sell outcome; floored V3 public fallback
  - stored-DEX resolution for resume, re-arm, anti-rug and dashboard sells
  - closed-monitor mark: no exit work acts on a closed position; genuine close in one transaction
affects: [24-18, 24-20, 29]
actuals:
  tokens: 574724
  tasks: 10
  commits: 47
plan_head_before: 909adf9088e9a92a93bbb6a16b8bf6765bc470fa
plan_head_after: 65dd634f3bbd98cdc205981e9890d8c44dde2304
tech-stack:
  added: []
  patterns:
    - "exit attempt row inserted with its first signed hash, resolved from chain truth at boot (same rules as buy intents)"
    - "per-monitor closed mark on the in-memory state object (WeakSet) checked by polls, queued exits and partial sells"
key-files:
  created:
    - src/utils/positionDex.ts
    - test/realpath/exitAttemptKillPoints.test.ts
    - test/realpath/fixtures/exitKillChild.ts
    - test/realpath/exitPricing.test.ts
    - test/realpath/harnessAlertHold.test.ts
    - test/realpath/triage/AUD-EXIT-021.test.ts
    - test/realpath/triage/AUD-EXIT-025.test.ts
    - test/realpath/migrations/fixtures/schema-v15.json
  modified:
    - src/exitEngine.ts
    - src/utils/db.ts
    - src/utils/dbSchema.ts
    - src/bot.ts
requirements-completed: [CAP-07, CAP-08, CAP-17]
duration: about 10.5 h over four executors
completed: 2026-11-20
status: complete
---

# Phase 24 Plan 17: Exit pricing, monitoring and crash-safe exit records Summary

**Ten exit findings fixed. Every held position now has a monitor that prices it per whole token from a stored probe. Polls run one at a time and never wait on an alert. Every exit sell gets a durable attempt row before it is broadcast, and the boot resolves it from the chain. No exit work acts on a closed position.**

## Findings fixed (fix commits)

| Finding | Fix commit(s) | Recorded |
|---|---|---|
| AUD-EXIT-002 (failed first quote leaves no monitor) | a764999 | proof 96c3d6a |
| AUD-EXIT-003 (price is a ratio of ETH-amount quotes) | 1459f27 | proof 8503705 |
| AUD-EXIT-015 (probe not stored; resume reprices) | 1459f27, a7623c1, d6baf87 | proof 23a4a90 |
| AUD-EXIT-005 (overlapping polls, unbounded quote) | 1aad8f7 | proof 30eaaba |
| AUD-EXIT-021 (sells wait on alerts) | bb448bf | proof 35a4b9d |
| AUD-EXIT-007 (exits with nowhere to go end silently) | e896e5f | proof 528f0dd |
| AUD-EXIT-013 (resume sells through the first DEX) | b4a9302 | proof b472b89 |
| AUD-EXIT-025 (tiers stored as indices) | d56adbb | proof 293997b |
| AUD-EXIT-017 (no durable exit record before broadcast) | f935d48 (+ 8c43a2b, Pinned-by AUD-EXIT-010) | set-triage 16fa631 (D-120) |
| AUD-EXIT-023 (closing a trade does not cancel in-flight exit work) | e5b050a | set-triage 3fce640 (D-120) |

- AUD-EXIT-020 is not fixed here: 24-05 had already fixed it (wave A), so the plan skips it.
- Task 7 was skipped: the D-37 data check on a copy of the real database found 0 rows without dex_name and 0 held positions (a9a1c6a). Task 8 therefore took the alert-only path.
- `check.ts --stage triage`: RESULT PASS, fail=0 at 65dd634.

## Schema steps and R9

- 13 (exit_state rebuild): 7618dba, `r9/schema-v13.json` PASS (exit_state_probe rows 0). Report commit b35c834.
- 14 (tier targets): d56adbb, `r9/schema-v14.json` PASS (tiers_legacy_rows 0, held 0, so no operator notice). Report commit 19c2d80.
- 15 (exit_attempts): f935d48, `r9/schema-v15.json` PASS. Report commit 1733818.

## Decisions

- D-102: the schema-13 refactor (7618dba) changed 19 golden masters (they gained three new NULL keys). They were re-recorded in their own commit 65ccf39.
- D-103: revert-proof.ts selects the whole file for a fixedBug call made in a helper outside any test (98ed359, with a self-test).
- D-104: AUD-EXIT-003's probe-size lower bound changed from 1% to one-thousandth of the position, to match D-30.
- D-105: AUD-EXIT-015's test-only third fix commit d6baf87 carries `Fixes:`, because the proof runs the tests at the last fix commit.
- D-106: the probe's decimals have their own cache (readProbeDecimals). The dust check's read is unchanged.
- D-107: exitPricing covers 0- and 255-decimal positions, which can only come from paths other than the snipe.
- D-108: when a pre-schema-13 row is re-baselined, it keeps its completed tiers.
- D-109: holdAlerts was added as a harness capability (2e05c51) for AUD-EXIT-021.
- D-110: the routine-pause refusal now runs with the token's sell lock held. The exit's announcement alert goes out with its first signature.
- D-111: signedAny is set from the strategy's onSigned hook.
- D-112: the lock-wait outcome is recognised by the NonceLockError name and its two codes.
- D-113: `heldAboveDust: true` is passed by callers that already made the dust decision.
- D-114: case (f) runs with MEV_SELL_FALLBACK_ATTEMPTS 0, so the fallback is reached with nothing signed.
- D-115: the V3 fallback is multicall(deadline, [exactInputSingle]). Its test quote fault is a read handler.
- D-116: the alert streak keeps routine and anti-rug reasons apart.
- D-117: the stored-DEX resolver lives in src/utils/positionDex.ts. Force-sell refuses an unresolved DEX with 409.
- D-118: Task 9 changes only how tiers are persisted. A legacy list with no target list is treated as legacy.
- D-119: AUD-TX-031's storedTiers helper now reads the target list. Its claim text is unchanged.
- D-120 (operator ruling): from Task 10 on there are no revert proofs, proof records, mutation runs, flip gate or end gate. The full suite runs at 24-20.
- D-121: an attempt row is inserted with its first signed hash. Approvals get no row.
- D-122: if the attempt row cannot be written, a partial sell stops. A protective sell is still sent and alerted once.
- D-123: a full sell that leaves the position held is recorded as partial_sell.
- D-124: a private attempt left behind by the ladder is resolved from chain truth. A takeover receipt that sold this position's token counts as its own sale.
- D-125: no partial sell is sent while an exit attempt of the position is unresolved.
- D-126: the resume does not close a zero-balance position while one of its sells is unresolved.
- D-127: the public fallbacks sign inline inside the nonce-locked body (no census site left unknown).
- D-128: created_block comes from getBlockNumber (0 when the read fails). Elements without a target block get a deadlineTs.
- D-129: the kill points kill a real railed child and restart in the boot's order.
- D-130: a repriced settle hash is attributed to the step that returned it. A nonce consumed by another landed attempt resolves not-landed.
- D-131 (slice 4): KP-E-takeover runs in process, like 24-12's KP-takeover. FakeNode.hold cannot filter by hash, so the kill is at the first receipt read once the takeover is mined. Pre-reconcile reads catch any live resolution.
- D-132 (slice 4): the closed mark is per monitor (a WeakSet of state objects), so a position restored as held gets a fresh monitor that is not marked. A queued exit carries its monitor and is checked with the sell lock held. The genuine close's writes go through a new `runInTransaction` in db.ts. All 30 db mocks gained a pass-through stub (34 sites), so their assertions are unchanged.
- D-133 (slice 4): AUD-EXIT-023 needed no new RED commit, because 24-03's triage test was already a knownBug claim that held at HEAD. Its fixedBug conversion went in the fix commit, so no commit is red.
- D-134 (slice 4): the carry item was registered as AUD-EXIT-028 (S2, EXPOSURE, Phase 29). Selling behavior is unchanged; that decision belongs to the operator.

## For the Wave C gate (24-20)

- D-102: refactor 7618dba changed 19 recordings, which were re-recorded in 65ccf39.
- 98ed359: revert-proof.ts helper selection (D-103).
- D-104: AUD-EXIT-003's probe-size assertion changed from 1% to one-thousandth (D-30).
- D-105: the test-only commit d6baf87 carries `Fixes: AUD-EXIT-015`.
- D-109: holdAlerts harness capability (2e05c51).
- e896e5f edited a row in scripts/red-proof-conversions.ts (multiplier-not-threaded keeps its mutation on the new call text; `--check-manifest` MANIFEST-OK; `--group reason` gave 7 RED-OK).
- D-119: AUD-TX-031's storedTiers helper.
- ba85d7b: AUD-EXIT-002's fixedBug calls moved into their it callbacks.
- 8c43a2b: the AUD-EXIT-010 attempt-resolution fix (D-130) and its test additions (sellRowHash reads both sell-side actions).
- e5b050a: the 30 unit/integration db mocks gained the runInTransaction stub (D-132).

## Carry item (24-10 deviation 11): registered as AUD-EXIT-028

When one token has two open trades, a full sell triggered for one of them sells the token's whole balance (exitEngine.ts:2704). It writes one sell row, linked to the triggering trade only (:3053-3062), and marks every pending buy row of the token sold (db.ts:139-141).

As a result, positionCostShares charges the trigger's cost against the proceeds of both trades' tokens. The second trade, sold with no linked row, is skipped by dailyRealizedLossWei (riskManager.ts:124) and by pnlEvents. The daily realized loss is understated by the second trade's cost. The alert names no second trade.

Reach: D-70 means no bot path can create this state, and the copy of the real database holds no open position. Graded S2 (capital EXPOSURE), owner Phase 29. Selling the other trade's tokens is a trading-behavior question for the operator; nothing was changed.

## Test files

- New: exitPricing.test.ts, harnessAlertHold.test.ts, triage/AUD-EXIT-021.test.ts, triage/AUD-EXIT-025.test.ts, exitAttemptKillPoints.test.ts (KP-E1, E2, E2-lag, E3, E4, E-takeover), fixtures/exitKillChild.ts, migrations/fixtures/schema-v13/14/15.json.
- Converted to fixedBug: triage/AUD-EXIT-002, -003, -015, -005, -007, -013, -017, -023.
- Edited setup facts: AUD-EXIT-001, AUD-EXIT-010 (D-130), AUD-TX-031 (D-119), migrations.golden, harness.test, the four scenarios files (recordings), and unit/integration exit tests and db mocks.

## Runs (slice 4)

- AUD-EXIT-023 alone: 1/1 passed. KP-E-takeover alone: 1 passed, 0 failed, 0 unhandled.
- unit + integration after e5b050a's changes: 165 files, 1513 tests, 0 failed, 0 unhandled.
- realpath scenarios, AUD-EXIT-*, AUD-ANTIRUG-*, AUD-TX-002/012/031, exitAttemptKillPoints and exitPricing: 48 files, 182 tests, 0 failed, 0 unhandled. Recordings unchanged.
- tsc (tsconfig, bot, fork24): clean.
- The KP-E-takeover RED under the named mutation "reconcileExitAttempts ignores the takeover tag" was not run (D-120).

## Deviations from Plan

- From Task 10 on, D-120 replaced the plan's proofs and gates: no R2 proofs for AUD-EXIT-017 or AUD-EXIT-023, no kill-point RED run, no flip gate, no census or mock gates, no `wave-gate.sh B`. STATE.md, ROADMAP and REQUIREMENTS are left for phase end.
- Task 11's verify list (scenarios, AUD-EXIT-020/023) ran inside the realpath batch above, not as the plan's command with its proof loop.
- KP-E-takeover's T approves at buy (no refused approve-at-buy), so the transaction that takes over the nonce is T's sell. An approval takeover leaves no attempt to resolve (D-121).
- AUD-EXIT-023 got no new edge-case tests (Task 11 lists none). The queued-exit and partial-sell drops are covered by code review and the green suites, not by a dedicated real-path test (see hand-off slice-4.md).

## User Setup

None.

## Self-Check: PASSED

- Files exist: src/utils/positionDex.ts, test/realpath/exitAttemptKillPoints.test.ts, .planning/audit/findings/AUD-EXIT-028.json, r9/schema-v13/14/15.json.
- Commits exist on HEAD: e5b050a, 3fce640, dcfa0e6, 65dd634, f935d48, d56adbb, b4a9302, e896e5f, bb448bf, 1aad8f7, 1459f27, a764999.
