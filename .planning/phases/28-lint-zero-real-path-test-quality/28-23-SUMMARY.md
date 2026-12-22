---
phase: 28-lint-zero-real-path-test-quality
plan: 23
subsystem: testing
tags: [real-path, api, dashboard, chains, controls, positions, health, auth, test-rewrite]
status: complete
requires:
  - phase: 28-22
    provides: the API-adjacent real-path tests and the gate's PENDING map at 91 entries
  - phase: 28-19
    provides: test/realpath/modules/api/positionsHelper.test.ts (the helper's values, D-09 cover for positions cases)
provides:
  - test/integration/api/health.test.ts and auth.test.ts rewritten in place on the real modules
  - test/realpath/modules/api/positions.test.ts (GET /api/positions over a real snipe)
  - test/realpath/modules/api/chains.test.ts (chain routes; AUD-TESTI-008 stop/start with anti-rug and HTTP poller)
  - test/realpath/modules/api/controls.test.ts (Force Sell / Emergency Sell All of a failed-held second-DEX position, AUD-TESTI-007)
  - test/fixtures/api.fixtures.ts with no stand-in casts (createMockChainContext of real ethers parts)
affects: [28-24 (AUD-TESTI-012 closes there; unit/api/antiRug.test.ts uses createMockChainContext), 28-25 (AUD-TESTI-015), 28-34 wave gate, 28-41 (api.fixtures no longer on its list), 28-51 (AUD-TESTQ-021..025)]
actuals:
  tokens: 33311
  tasks: 3
  commits: 6
plan_head_before: 8ef0a903d904525bd6dee31498c17e9c3cc76a7e
plan_head_after: 60b37d046435967ee9358b1e3fff209d05176334
tech-stack:
  added: []
  patterns:
    - "An integration-suite chain context of real parts: ethers JsonRpcProvider (static network) on a loopback JSON-RPC node in the test file, or on a loopback port nothing listens on for a disconnected chain"
    - "Under the harness clock, step past ethers' 250 ms request cache (stepFor(1_000)) before a read that must reach the node"
key-files:
  created:
    - test/realpath/modules/api/positions.test.ts
    - test/realpath/modules/api/chains.test.ts
    - test/realpath/modules/api/controls.test.ts
  modified:
    - test/integration/api/health.test.ts
    - test/integration/api/auth.test.ts
    - test/fixtures/api.fixtures.ts
    - scripts/check-realpath-mocks.ts
    - .planning/phases/28-lint-zero-real-path-test-quality/28-FAKES-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
    - .planning/phases/23-test-safety-net-harness-triage-characterization/deferred-items.md
    - .planning/audit/findings/AUD-TESTI-007.json
    - .planning/audit/findings/AUD-TESTI-008.json
  deleted:
    - test/integration/api/positions.test.ts
    - test/integration/api/chains.test.ts
    - test/integration/api/controls.test.ts
key-decisions:
  - "28-23: the chains case whose onRestart rejects passes a rejecting callback to chainRoutes; the bot's own onRestart turns every failure into a warning, so no real path reaches that arm (rewritten, not deleted)"
  - "28-23: AUD-TESTI-007's failed-held and second-DEX rows are one position: bought on sushiswap-v2, its first sell failed with the tokens held; the pending first-DEX position is already pinned by controlRoutes.test.ts"
  - "28-23: test/fixtures/api.fixtures.ts left the PENDING map here (its three casts removed), not in 28-41"
requirements-completed: [TEST-06, TEST-07]
duration: 12min
completed: 2026-12-22
---

# Phase 28 Plan 23: API routes on the real path Summary

The five dashboard API test files (52 cases) now run real modules. health and auth stay in the integration suite on the real database, risk manager, login and session store. positions, chains and controls moved to `test/realpath/modules/api/`. There, Stop and Start keep a held position's anti-rug filter and stop an HTTP poller from buying (AUD-TESTI-008). A still-held failed position bought on the second V2 DEX is sold through that DEX's router by the real `executeFullSell` (AUD-TESTI-007).

## Tasks

| Task | Commit | What |
|------|--------|------|
| 1 (tracer) health | 31d61e19 | health.test.ts in place: positions written by `insertTrade` / `updateTradeStatusById` into the file's temp DB; the route's open count, exposure and 24 h P&L per currency read back (2, ETH 0.05 / BNB 0.2, ETH 0.019); the block read from a loopback JSON-RPC node; `createMockChainContext` built of real parts |
| 2 auth | 47269a33 | auth.test.ts in place: db/risk mocks removed, `DASHBOARD_API_KEY` through `vi.stubEnv`, the session store checked |
| 2 positions | a7d4a247 | positions.test.ts → realpath (1 case): empty before the buy, then every displayed number against the buy row, exit_state row and the router's quote of the held amount on the position's DEX |
| 3 chains | ed99c765 | chains.test.ts → realpath (7 cases), api.fixtures casts and dead helpers removed, Phase 23 deferred entry closed. `Fixes: AUD-TESTI-008` |
| 3 controls | 1a404df0 | controls.test.ts → realpath (3 cases). `Fixes: AUD-TESTI-007` |
| 3 close | 60b37d04 | AUD-TESTI-007, AUD-TESTI-008 set fixed (phase 28); `check.ts --stage triage` RESULT PASS |

## Case account (52)

- auth 7 and health 8: rewritten in place.
- chains 18 → 7: 6 rewritten (maskUrl ×2, GET, unknown-chain 404, stop on the booted bot, the rejecting callback) plus the new HTTP-poller case. 11 merged, and 1 covered by `modules/app/chainRestart.test.ts`.
- controls 11 → 3: 3 rewritten (force sell, emergency sell, emergency with no position). 1 merged, and 7 covered by `characterization/controlRoutes.test.ts`, `triage/AUD-EXIT-008.test.ts`.
- positions 8 → 1: 1 rewritten. 3 merged, and 4 covered by `triage/AUD-API-016`, `AUD-API-029`, `modules/api/positionsHelper`.
- 28-PRUNE-LIST.md has 27 rows for these, a note giving the account, and the tally: integration deleted 100 (now 180), realpath added 195 (now 1458).

## Findings

- Closed: AUD-TESTI-007, AUD-TESTI-008.
- Not closed here (by plan): AUD-TESTI-012 (health, positions) closes in 28-24, AUD-TESTI-015 (auth env) in 28-25, and AUD-TESTQ-021..025 wait for the 28-51 list.
- Registered: none. No rewritten test failed on the real code.

## Deviations from Plan

1. **[Rule 3 - Blocking] api.fixtures.ts edited in Task 1.** Health needed a context without the fixture's `as any` stand-ins, so `createMockChainContext` became the real-parts builder in 31d61e19 (Task 3's file). Side effect: the old `test/integration/api/chains.test.ts` relied on the fake block number 12345678, so its two cases that read it would fail. That lasted from 31d61e19 until ed99c765, which deleted the file. No suite run happened in between.
2. **auth "on the temporary database".** The auth middleware keeps sessions in its own in-memory store and reads no table, so its db and risk-manager mocks were leftovers. They were removed, and the cases check the real store (`sessions.size`). No database row applies.
3. **Health's provider.** The plan named only the db and risk fakes. The fixture's fake `getBlockNumber` was replaced by a real ethers provider pointed at a small loopback JSON-RPC node in the test file. It records each method it is asked for, and `eth_blockNumber` is asserted.
4. **Commit split.** Task 2 is one commit per file, as the plan's "Commits `test(28-23): <file>`" says. Task 3 is split so that each commit carries its own `Fixes:` line. The fixture goes with the chains commit because AUD-TESTI-008 names it.
5. **Gate script.** The `test/fixtures/api.fixtures.ts` PENDING entry was removed here, not in 28-41, because its three DexConfig casts are gone. Only PENDING entries changed in `scripts/check-realpath-mocks.ts` (91 → 85).
6. **Tracer gate re-run skipped.** CLAUDE.md forbids repeated runs, and the Task 1 verification had already passed.
7. **chains first run.** The first run of the new chains file failed 2 of 7 cases, both from mistakes in the test, not in the code:
   - ethers' 250 ms request cache under the fake clock answered the GET without asking the node. A 1 s step was added before each read that must reach the node.
   - The poller control waited for a factory query, but the poller only queries when a new block arrives. It now waits for the poller's start log instead.

## Checks run

- Test files, one run each: health (8 pass); `test/unit/api/antiRug.test.ts`, the fixture's other `createMockChainContext` importer (15 pass); auth (7 pass); positions (1 pass); controls (3 pass). chains ran three times:
  - first run: 5 pass, 2 fail (deviation 7);
  - second run, after fixing the test: 7 pass;
  - third run, after an ESLint `--fix` changed the file: 7 pass.
- `npm run typecheck` passed at each task. `npm run check:realpath-mocks`: 0 violations and 0 stale entries, 85 PENDING files at the end.
- ESLint (with `no-unnecessary-condition` off) is clean on test/realpath/modules/api, test/fixtures/api.fixtures.ts, auth.test.ts and health.test.ts.
- The `--noUncheckedIndexedAccess` typecheck finds 0 errors in the changed files. `check.ts --stage triage`: RESULT PASS.

## Known Stubs

None.

## Self-Check: PASSED

- Files: test/realpath/modules/api/{positions,chains,controls}.test.ts present; test/integration/api/{positions,chains,controls}.test.ts absent.
- Commits 31d61e19, 47269a33, a7d4a247, ed99c765, 1a404df0, 60b37d04 are ancestors of HEAD.
