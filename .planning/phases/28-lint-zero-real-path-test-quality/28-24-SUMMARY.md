---
phase: 28-lint-zero-real-path-test-quality
plan: 24
subsystem: testing
tags: [real-path, api, dashboard, trades, risk, broadcast, websocket, anti-rug, test-rewrite]
status: complete
requires:
  - phase: 28-23
    provides: the API test pattern, createMockChainContext of real parts, health/positions on real rows, the gate's PENDING map at 85 entries
provides:
  - test/integration/api/trades.test.ts and risk.test.ts rewritten in place on rows the bot's own write paths store in wei
  - test/realpath/modules/api/broadcastQuotes.test.ts (the broadcast's probe-price reuse, its RPC_TIMEOUT_MS bound, the unbounded GET path)
  - test/realpath/modules/api/wsPush.test.ts (the 5 s positions push through the real /ws with a real ws client)
  - test/realpath/modules/api/antiRug.test.ts (the anti-rug routes with the real circuit breaker, behind the real login)
  - test/unit/dashboard/antiRugPushTypes.test.ts (the old antiRug file's 8 dashboard source checks, moved unchanged)
  - AUD-API-042 (S4, owner phase 29) with its knownBug test test/realpath/triage/AUD-API-042.test.ts
affects: [28-25 (AUD-TESTI-015: wsPush's part is done here), 28-32 (AUD-TESTI-016: the wsPush tautological case is deleted here), 28-34 wave gate, 28-51 (AUD-TESTQ-026, -027, -029), phase 29 (AUD-API-042)]
actuals:
  tokens: 38151
  tasks: 3
  commits: 6
plan_head_before: 68ded19991b7500039c5786cf383683a4d609a95
plan_head_after: 8900bd3be6c7f064e8fc7cac979cf7738daf61d2
tech-stack:
  added: []
  patterns:
    - "Integration-suite rows written by the bot's own writers: insertTradeInTransaction with setBuyGasWei for a landed buy, upsertExitState for the monitor's token-total seed, recordLandedExitSell for a landed sell, updateTradeStatusById for the close; DELETE FROM trades in beforeEach isolates the cases on the file's temporary database"
    - "A dashboard client on the real path: a real ws client on the real /ws, logged in, connected by alternating the fake clock with real event-loop turns; the broadcaster fake (harness/setup.ts) counts the clients the real handler adds"
    - "A failing database write on the real path: a SQLite trigger that RAISEs on the one statement (here the breaker reset's UPDATE)"
key-files:
  created:
    - test/realpath/modules/api/broadcastQuotes.test.ts
    - test/realpath/modules/api/wsPush.test.ts
    - test/realpath/modules/api/antiRug.test.ts
    - test/realpath/triage/AUD-API-042.test.ts
    - test/realpath/triage/fixtures/AUD-API-042-broadcast.ts
    - test/unit/dashboard/antiRugPushTypes.test.ts
    - .planning/audit/findings/AUD-API-042.json
  modified:
    - test/integration/api/trades.test.ts
    - test/integration/api/risk.test.ts
    - scripts/check-realpath-mocks.ts
    - .planning/phases/28-lint-zero-real-path-test-quality/28-FAKES-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
    - .planning/audit/findings/AUD-TESTI-012.json
  deleted:
    - test/unit/api/broadcastQuotes.test.ts
    - test/integration/api/wsPush.test.ts
    - test/unit/api/antiRug.test.ts
key-decisions:
  - "28-24: AUD-API-042 (S4, owner phase 29) registered: the broadcast's bounded quotes share one JSON-RPC batch (ethers' default batching on the chain's provider), so a quote the node never answers fails every quote batched with it; AC-37 (every position still sent) holds. The old unit case's value of the other quoted position moved to the knownBug test"
  - "28-24: antiRug.test.ts's 8 dashboard source checks moved unchanged to test/unit/dashboard/antiRugPushTypes.test.ts (they fake nothing; the plan's verify requires the old path gone)"
  - "28-24: wsPush's env goes through the scenario overrides (LOOPBACK_DASHBOARD_ENV), the real-path form, instead of vi.stubEnv"
requirements-completed: [TEST-06, TEST-07]
duration: 19min
completed: 2026-12-22
---

# Phase 28 Plan 24: The remaining API files on the real path Summary

The last five dashboard API test files (41 cases) now run on real modules. trades and risk stay in the integration suite. They read positions that the bot's own writers store in wei, and they check the P&L, cost, gas, exposure, P&L series and daily loss the routes show. broadcastQuotes, wsPush and the anti-rug API moved to `test/realpath/modules/api/` and run on a real snipe, the real exit monitor, the real dashboard server with a real ws client, and the real circuit breaker. AUD-TESTI-012 is closed. The broadcastQuotes rewrite found AUD-API-042 (S4).

## Tasks

| Task | Commit | What |
|------|--------|------|
| 1 (tracer) trades | 33e33b32 | trades.test.ts in place (9 cases): the database mock is gone. Each case checks the listed or exported numbers read back through the real `getPnL`: the 7-day default, chain, outcome and page filters, every D-27 column, open vs closed, and the exact CSV row |
| 2 risk | d83b5fd5 | risk.test.ts in place (8 cases): the database and risk manager mocks are gone. Checked: exposure by chain and currency, the per-currency P&L series over each range, the limits with each chain's daily loss, and the init-time limits against a different request-time env (`vi.stubEnv`). `Fixes: AUD-TESTI-012` |
| 2 broadcastQuotes | 6e408107 | → realpath (3 cases): a probe price reused at exactly two poll intervals and quoted 1 ms later; a parked quote sent as quote-failed at `RPC_TIMEOUT_MS`, with every position still sent in order; without the option, the held amount quoted. Includes the knownBug test and its fixture |
| 2 register | 9b6514b9 | AUD-API-042 record (S4, confirmed, owner phase 29) |
| 3 wsPush + antiRug | 267aea4d | wsPush → realpath (3 cases), anti-rug API → realpath (5 cases), dashboard source checks moved to the unit suite |
| 3 close | 8900bd3b | AUD-TESTI-012 set fixed (phase 28, fix commit d83b5fd5); `check.ts --stage triage` RESULT PASS |

## Case account (41)

- trades 9 and risk 8: rewritten in place.
- broadcastQuotes 4 → 3: 3 rewritten. 1 covered by `test/realpath/exitPricing.test.ts`, the fresh-probe case.
- wsPush 5 → 3: 3 rewritten and 1 merged. The chain_status_change case is deleted: it called the broadcast mock itself and checked that the mock was called (AUD-TESTI-016). The real push is covered in `modules/api/chains.test.ts`.
- antiRug 15 → 5 + 8: 5 rewritten, 2 merged (the events 404 and Test 3). The 8 dashboard source checks moved unchanged to `test/unit/dashboard/antiRugPushTypes.test.ts`.
- 28-PRUNE-LIST.md has 5 rows for these and a 28-24 note. Tally: unit deleted 244 (now 1091), integration deleted 105 (now 175), realpath added 207 (now 1470: 11 rewritten cases plus the AUD-API-042 knownBug case).
- PENDING map: 85 → 80 entries.

## Findings

- Closed: AUD-TESTI-012. positions and health were done in 28-23; trades and risk are done here.
- Registered: **AUD-API-042 (S4, capital none, owner phase 29).** The dashboard broadcast quotes, in one tick, every position that has no fresh probe price. These quotes go out on the chain's one provider, and ethers batches calls made within 10 ms into one JSON-RPC request (src/infra/providers creates it with the default options). A node answers a batch as a whole. So if one quote is never answered, every quote in its batch also becomes a failed quote at `RPC_TIMEOUT_MS`. AC-37 still holds: every position is still sent. The old unit test asserted that the other quoted position kept its value, because its mocks quoted each position separately. That assertion now lives in `test/realpath/triage/AUD-API-042.test.ts` (knownBug `batched-quote-fails-with-hung-quote`). The record is confirmed with `--phase 24`, the form check.ts accepts (as AUD-EXIT-054).
- Not closed here (by plan): AUD-TESTQ-026, -027, -029 wait for the 28-51 list. AUD-TESTI-015's wsPush part is done (scenario overrides, no `process.env` writes), and the finding closes in 28-25. AUD-TESTI-016's wsPush case is deleted, and the finding closes in 28-32.

## Deviations from Plan

1. **[Rule 1 - finding] AUD-API-042 registered (section 8).** The first run of the bound case failed on the real code: the uniswap-v2 position was quote-failed, not valued. The cause is the batching above, not the test. The bound case keeps everything AC-37 and its title claim. The other position's value moved to the knownBug test, which asserts the correct behavior. No assertion was dropped.
2. **New fixture `test/realpath/triage/fixtures/AUD-API-042-broadcast.ts`** (not in the plan's file list). It holds `openRow` and the parked-quote setup used by broadcastQuotes, wsPush and the AUD-API-042 test.
3. **antiRug's dashboard source checks moved, not rewritten.** Tests 7 to 13 and the UseWebSocketResult case read `dashboard/src` and fake nothing. The plan's verify requires `test/unit/api/antiRug.test.ts` to be gone, so they moved unchanged to `test/unit/dashboard/antiRugPushTypes.test.ts`.
4. **wsPush env.** The plan said `vi.stubEnv`. In the real-path suite, env goes through the scenario overrides (`LOOPBACK_DASHBOARD_ENV`), as in 28-23.
5. **Task 3 is one test commit** for wsPush and antiRug, because both edit the same gate and list files.
6. **Verify scope.** The plan's verify runs the whole `test/realpath/modules/api` directory. Per CLAUDE.md, only this plan's new files ran. The tracer gate re-run was skipped (no repeated runs).
7. **Per-case isolation in trades and risk.** `DELETE FROM trades` (and `exit_state` in risk) runs in `beforeEach` on the file's temporary database.
8. **Gate script.** Only PENDING entries changed in `scripts/check-realpath-mocks.ts` (85 → 80).

## Checks run

- Test files, one run each: trades 9 pass, risk 8 pass, wsPush + antiRug 8 pass, the unit dashboard file 8 pass.
- broadcastQuotes + AUD-API-042 ran three times:
  - first run: 2 pass, 1 fail. This was the AUD-API-042 finding, and the case was moved to the knownBug test.
  - second run, after that change: 4 pass.
  - third run, after the fixture's type fix: 4 pass.
- `npm run typecheck` passed at each commit. `npm run check:realpath-mocks`: 0 violations and 0 stale entries, 80 PENDING files at the end.
- ESLint (with `no-unnecessary-condition` off) is clean on every new or rewritten file.
- The `--noUncheckedIndexedAccess` typecheck finds 0 errors in the changed files. `check.ts --stage triage`: RESULT PASS. The AUD-TESTI-012 record check passed (status fixed, phase-28 triage).

## Known Stubs

None.

## Self-Check: PASSED

- Files: test/realpath/modules/api/{broadcastQuotes,wsPush,antiRug}.test.ts, test/realpath/triage/AUD-API-042.test.ts, its fixture, test/unit/dashboard/antiRugPushTypes.test.ts and .planning/audit/findings/AUD-API-042.json are present. test/unit/api/{broadcastQuotes,antiRug}.test.ts and test/integration/api/wsPush.test.ts are absent.
- Commits 33e33b32, d83b5fd5, 6e408107, 9b6514b9, 267aea4d, 8900bd3b are ancestors of HEAD.
