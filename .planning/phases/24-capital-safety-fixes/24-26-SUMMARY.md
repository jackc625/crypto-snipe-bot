---
phase: 24-capital-safety-fixes
plan: 26
subsystem: wallet nonce lock, tx settle, MEV relays (G3)
tags: [nonce-lock, txSettle, bloxroute, flashbots, passthrough, takeover, capital-safety]
status: complete
requires:
  - phase: 24-23
    provides: the G3 findings registered by 24-22, the real-path triage harness
  - phase: 24-25
    provides: notifier changes (24-25's; this plan kept its alert work in txSettle and the strategies)
provides:
  - one wallet nonce lock per chain (D-257)
  - lock kept until the nonce is decided on every route (passthrough settles a timed-out broadcast; bloXroute cancels a still-open nonce, D-426)
  - takeover races that read a late lender as a lost race in every window (taker, helper, exit guard)
  - a settle ladder that survives dead taker hashes, failed broadcasts and incomplete scans; non-blocking alerts; no listener pile-up
affects: [24-27, 24-28, 24-29]
requirements: [CAP-10, CAP-11, CAP-17]
key-files:
  modified:
    - src/utils/nonceAuthority.ts
    - src/utils/txSettle.ts
    - src/utils/mevStrategies/reconciliation.ts
    - src/utils/mevStrategies/bloxroute.ts
    - src/utils/mevStrategies/flashbots.ts
    - src/utils/mevStrategies/passthrough.ts
    - src/utils/mevStrategies/types.ts
    - src/utils/exitManager.ts
    - src/utils/txManager.ts
    - src/exitEngine.ts
    - src/bot.ts
    - src/utils/privateApproval.ts
    - src/api/emergencyJob.ts
    - scripts/check-signing-census.ts
    - scripts/red-proof-conversions.ts
decisions: [D-388..D-435 (executor), operator rulings D-404, D-411, D-426]
metrics:
  completed: 2026-11-21
  slices: 6
actuals:
  tokens: 98000
  tasks: 5
  commits: 69
plan_head_before: a89bb975
plan_head_after: e88a1f1cbaa13064c3ff94aeb29b2d8cbf3d42b0
---

# Phase 24 Plan 26: Wallet lock, settle and relays (G3) Summary

The wallet lock is now per chain. Every route keeps it until the nonce is decided: passthrough settles a
broadcast that timed out, and bloXroute cancels a still-open nonce with a 0-value self-transfer. A lender
that mines late is read as a lost race in every window. The D-05 settle ladder is hardened: alerts are not
awaited, waits are disposed, and the helper's alerts reach the operator. 17 findings are fixed, the 15
planned plus AUD-TX-050 and AUD-TX-051.

`actuals.commits` is 69, measured with `git rev-list --count a89bb975..HEAD` before this SUMMARY's commit.
6 of them are the orchestrator's docs(24) notes and rulings, so 63 are this plan's own.

## Findings fixed (fix commit)

| Finding | Review | Fix |
|---|---|---|
| AUD-TX-036 | CR-14 Flashbots taker races until its bundle can no longer land | 335b76a9 |
| AUD-TX-038 | CR-16 lost-race re-sign reads the nonce uncached (freshNonce) | ab33d93f |
| AUD-TX-048 | IN-24 takeover payload hashes read live | 0dad3a71 |
| AUD-TX-044 | IN-20 release clears the holder first; run hold in a try | c34239c9 |
| AUD-TX-037 | CR-15 one wallet lock per chain (D-257) | 248eab01 |
| AUD-TX-050 | CR-14 bloXroute half: lender hashes to the helper's reconcile (D-404) | 3acc1f02 |
| AUD-TX-051 | late lender in the exit guard and the Flashbots after-last-target window (D-411) | bb14b3a6 |
| AUD-TX-042 | WR-27 an incomplete scan is never "nonce consumed" | 9aa1b52f |
| AUD-TX-041 | WR-26 failed replacement broadcast: bid raised, stuck mark, alert | e604ea6a |
| AUD-TX-047 | IN-23 a taker's identical re-send is our mined outcome | c7e27299 |
| AUD-TX-040 | WR-25 a dead Flashbots taker hash stops blocking the ladder | 3889f414 |
| AUD-TX-049 | IN-25 bloXroute chainId from the provider; public tip capped | 06a42b80 |
| AUD-TX-039 | WR-24 lock kept until the nonce is decided (passthrough 408d9685; bloXroute cancel, D-426) | 3ac51573 |
| AUD-TX-043 | WR-28 settle alerts not awaited | fce53c14 |
| AUD-EXIT-029 | IN-12 upgrade waits disposable and disposed | e7865c54 |
| AUD-TX-045 | IN-21 one upgrade wait per settle, one yield listener per lend cycle | b840306e |
| AUD-TX-046 | IN-22 strategies pass the finality alert to the helper (not awaited) | 44c73c11 |

Each finding has its own triage `fixed` record. `check.ts --stage triage` gives RESULT PASS.
`check.ts --stage phase24` gives `RESULT FAIL stage=phase24 through=D fail=46 pending=0`: 61 at 24-25's end,
minus the 15 planned fixes. AUD-TX-050 and -051 were added and fixed.

## Operator rulings of this plan

- D-404: AUD-TX-050, the bloXroute half of CR-14, is fixed in 24-26.
- D-411: AUD-TX-051 is fixed in 24-26. Same-family rule: any further "late lender read as not ours" sibling is
  registered and fixed in place. Any other new S1 stops.
- D-426: the bloXroute half of AUD-TX-039 cancels the nonce. Still holding the lock, the bot sends a 0-value
  transfer to the wallet on that nonce, at the bump over the last private bid and under the ceiling.
  - A private transaction that mines first is reported landed.
  - A ceiling-blocked cancel leaves the wallet marked stuck, with an alert.

## Decisions (one line each; detail in the six hand-offs)

- D-388: AUD-TX-038's RED drives the Flashbots re-sign site. The fix covers all three sites.
- D-389: the CR-14 race also polls the taker's own receipt. A bundle that lands late settles the grant
  'taken'.
- D-390: the takeover worlds were copied into a fixture, so AUD-TX-002.test.ts is untouched.
- D-391: AUD-TX-048's first taker is a test op on the graph's lock.
- D-392: AUD-TX-048's grade (S3) was not changed.
- D-393: slice 1 stopped on the new S1 (it became D-404).
- D-394: AUD-TX-037's RED gained the chain argument in its fix commit.
- D-395: the lock's logs carry chain and wallet as separate fields. NonceLockError and NonceTakeoverGrant gain
  `chain`.
- D-396: `lockKey` fails loud on a missing or malformed chain.
- D-397: `currentTakeover` refuses a payload from another chain.
- D-398: `ReconcileConfig.chain` is new.
- D-399: src/api/emergencyJob.ts reads its holder op and stuck mark per chain.
- D-400: a run hold that fails is logged and alerted, and the lock is still served.
- D-401: the census checks the lock's wallet key, not its chain.
- D-402: two Flashbots anti-rug recordings were re-recorded for the chain field.
- D-403: how the lock calls in tests pass the chain.
- D-405: the bloXroute taker hands the lender's hashes to the helper. There is no unbounded watch.
- D-406: AUD-TX-050's claim reads `fallbackSkipped`, because the watchdog ends the dispatch first.
- D-407: the bloXroute world was copied into the 036 fixture.
- D-408: ESC-TX-04 records D-404.
- D-409: a lost race re-signs once, outside the attempt budget.
- D-410: the mutant row moved onto submitBuyTx's chain-first lock call.
- D-412: AUD-TX-051's guard case boots with WATCHDOG_BUDGET_MS=300000.
- D-413: the guard's lost race is logged under its own op, `exit.fallback.lost-race`.
- D-414: the lender hashes reach the guard through the broadcast handle, per attempt.
- D-415: AUD-TX-051's claim names (the 64-character limit).
- D-416: ESC-TX-05 records D-411.
- D-417: preflightInvocation's db mock gap was fixed.
- D-418: a Flashbots taker hash blocks replacements until its last target block. It is never dropped early.
- D-419: AUD-TX-040's conversion holds the lender's replacements unmined.
- D-420: AUD-TX-049's tip is held at the ceiling. A tip at or above ceiling / 1.125 is D-05's stuck case.
- D-421: AUD-TX-049's chainId case uses a chain-97 static provider.
- D-422: the broadcast-failed alert has its own 10 x bound timer.
- D-423: a failed read of the taker's transaction decides nothing that check.
- D-424: the passthrough half of AUD-TX-039 is `Pinned-by:`. The finding was closed by the bloXroute fix.
- D-425: every passthrough send signs first, then broadcasts through `wallet.provider`.
- D-427: the bloXroute cancel goes through `settleUnderLock` (`replaceAtOnce`). No new signing site; the
  census stays at 27 sites, 0 problems.
- D-428: a cancelled nonce clears the caller's handle, so the sell guard runs the public fallback (D-426). The
  deliberate-buy ladder's public buy is unchanged behavior. Relayed to the operator in slice-6.md.
- D-429: no cancel when nothing was relayed, when the relay refused the attempt, for a takeover's lent nonce,
  or outside the lock.
- D-430: the cancel's hashes never reach the buy's write-ahead record.
- D-431: AUD-TX-049's chainId case ends its send with a chain-56 transfer at the nonce (the node refuses the
  chain-97 cancel).
- D-432: the settle's alert wrapper is fire-and-forget at all 8 sites.
- D-433: `whenAntiRugUpgradeRequested` returns `{ promise, dispose }`. The settle disposes it in a `finally`.
- D-434: AUD-TX-045's claim counts the upgrade waits. The yield listener has no export.
- D-435: `strategyHelperAlert` sends the helper's alerts without awaiting them.

## New and converted test files

All are under test/realpath/triage/. Each was committed as knownBug and converted to fixedBug with
`// closes-finding:` in its fix commit:
- AUD-TX-036 to AUD-TX-051, except AUD-TX-039's RED, which came from slice 5's f3e43fe0 (both its claims are
  now fixedBug)
- AUD-EXIT-029, AUD-TX-043, AUD-TX-045, AUD-TX-046
- AUD-TX-049 has 2 claims and AUD-TX-051 has 2 claims.

New fixtures and helpers: test/realpath/triage/fixtures/AUD-TX-036-takeover.ts and
test/helpers/passthroughWallet.ts (`signThenBroadcast`).

## Deviations

- Tests and mocks were updated in every slice, with no claim weakened:
  - Slice 2: the lock signature (about 40 files, D-403).
  - Slice 4: two db mock exports (D-417).
  - Slice 5: passthrough mocks sign, then broadcast (52768a3b, ea515352), and bloXroute provider mocks gained
    `getNetwork`.
  - Slice 6: AUD-TX-049's chainId drive (D-431) and txSettle.test's upgrade stub (D-433).
  - Two recordings were re-recorded (D-402).
- Files changed outside the plan's lists: src/api/emergencyJob.ts (D-399), src/utils/mevStrategies/types.ts,
  src/utils/txManager.ts and scripts/red-proof-conversions.ts (the mutant row moved, D-410).
- STATE.md and ROADMAP.md were not updated (D-120).

## User Setup

None.

## For 24-27

- CR-07's ladder sizing:
  - An anti-rug exit with a takeover runs the taker's window, the helper's window, the guard's window, then
    the fallback.
  - A lost race in the helper adds one re-signed attempt outside the budget (slice-4.md, D-409).
- AUD-TX-051's guard-window case boots with WATCHDOG_BUDGET_MS=300000 (D-412). It stays valid once the watchdog
  is max(budget, ladder bound + margin).
- The bloXroute cancel adds about one BSC block before a sell's public fallback, and longer if the cancel needs
  the D-05 ladder. The ladder bound must count it.

## Post-plan realpath fixes (slice 7)

The orchestrator's whole realpath run at f297b2aa failed 5 tests. Each failed alone too, so load was not
the cause, and all 5 passed at 916f49fb, before the plan. Each was bisected in a temporary worktree,
which was removed afterwards.

| # | Test | Cause commit | Class | Fix commit |
|---|------|--------------|-------|------------|
| 1 | buyClaim.test.ts "two chains" (landed 1, expected 2) | 248eab01 (one lock per chain) | a | f60cea5c |
| 2 | AUD-API-004 (h) (no approval.preempted-by-antirug) | c7e27299 (AUD-TX-047) | a | 2dd636bc |
| 3 | AUD-EXIT-004 antirug-takeover-of-stuck-approve-at-buy (same) | c7e27299 (AUD-TX-047) | a | 2dd636bc |
| 4 | AUD-BUY-029 (deliberate.public.tip-capped never logged) | 06a42b80 (AUD-TX-049) | b | d3867e94 |
| 5 | AUD-EXIT-007 presign-throw-counted-and-pauses (7 alerts, expected 2) | 44c73c11 (AUD-TX-046) | b/c | 8c266d03 |

1. The stand-in second chain (the eth context renamed base) shared the eth node and key. Once each chain
   had its own lock, both chains signed the same buy, byte for byte, at nonce 0. One transaction landed
   and two trades rows were written. A real chain has its own nonce space and chain id, so this cannot
   happen in production. The stand-in now signs with its own key, and the fixture's driveChain takes an
   optional `senders` list.
2. and 3. The taker re-sends the approval unchanged. Since AUD-TX-047, approve-at-buy reports that as its
   own approval landed (`approval.at-buy.settled` with the taker's hash, plus one
   `tx.takeover.same-transaction` alert), not as preempted. Only the test details changed.
4. The tip was still capped, but publicFeeOverrides now caps it before the deliberate buy's own clamp
   runs, so that clamp never fired and its log line was lost. publicFeeOverrides now logs
   `tx.public.tip-capped` for every leg, and the dead clamp was removed.
5. With MEV_SELL_FALLBACK_ATTEMPTS=0, the helper's zero-attempt exit sent "MEV submit exhausted 0 attempts
   ... raise the budget" on every exit poll: 5 extra alerts. That alert reaches the operator only since
   AUD-TX-046. A budget of 0 now logs `mev.escalation.no-private-attempts` (info) and sends no alert. It
   still throws, so the fallback is unchanged.

No new finding was registered and the register was not changed.

Runs:
- The five files together: 5 files, 54/54.
- The takeover and settle set: 22 files, 70/70.
- Scenarios: 4 files, 22/22, no recording differed.
- Unit and integration: 166 files, 1521/1521.
- The whole realpath project: 218 files, 928/928, 0 failed, 0 unhandled.

Every run had 0 failed and 0 unhandled. tsc passed on all three configs. Census: 27 sites, 0 problems.
The manifest check printed MANIFEST-OK, triage printed RESULT PASS and check:commits printed RESULT PASS.

## Self-Check: PASSED

- Each fix commit above is an ancestor of HEAD.
- The four new Task 5 test files and slice-6.md exist.
- Every finding listed reads `fixed` (triage RESULT PASS).
