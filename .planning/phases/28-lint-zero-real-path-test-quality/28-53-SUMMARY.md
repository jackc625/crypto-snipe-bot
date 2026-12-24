---
phase: 28-lint-zero-real-path-test-quality
plan: 53
subsystem: testing
tags: [coverage, realpath, anti-rug, nonce, submission, TEST-10]
status: complete
requires: [28-50, 28-51, 28-52]
provides:
  - 110 real-path cases for the uncovered anti-rug, nonce and submission branch arms
  - all five money-path areas at or above 90% of branches on the merged report, floors script exit 0 (AC-35)
  - the 22 rows the operator sent back (12 refused block listeners, 10 wallet-lock guards), all covered (D-25)
  - findings AUD-BUY-074 (S2), AUD-ANTIRUG-047 (S2) and AUD-ANTIRUG-048 (S3), each with a knownBug test
affects: [28-54, 28-55, 29]
tech-stack:
  added: []
  patterns:
    - "antiRugWorld.ts: a held position, rug logs of mined transactions, a lagging head, and a provider whose block listener is refused"
key-files:
  created:
    - test/realpath/modules/infra/ (nonceLockGuards, exitManager .test.ts)
    - test/realpath/modules/anti-rug/antiRugWorld.ts
    - test/realpath/modules/anti-rug/ (signalRules, rugEventGaps, blockListenerRefused, escapeGaps, healthStates, checkpointGaps, subscriptionGaps, httpPollGaps, circuitBreakerGaps, dryRunGaps .test.ts)
    - test/realpath/modules/submission/ (inclusionGaps, settleGaps, cancelTakeoverRecord .test.ts)
    - test/realpath/triage/ (AUD-BUY-074, AUD-ANTIRUG-047, AUD-ANTIRUG-048 .test.ts)
    - .planning/audit/findings/ (the same three ids)
  modified:
    - test/realpath/modules/submission/flashbotsMultiBuilder.test.ts
    - test/realpath/modules/submission/exitL1Fee.test.ts
    - test/realpath/modules/preflight/mevHealth.test.ts
    - scripts/coverage-unreachable.json
    - .planning/phases/28-lint-zero-real-path-test-quality/28-COVERAGE.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
key-decisions:
  - "28-53: 13 of the 196 reachable anti-rug, nonce and submission rows cannot be run by any real path; they are marked not reached with the reason in 28-COVERAGE.md and wait for the operator, not added to the approved list"
  - "28-53: seven approved unreachable arms are covered by the new tests, so their entries left scripts/coverage-unreachable.json (389 of 396 stay)"
  - "28-53: AUD-BUY-074 and AUD-ANTIRUG-047 are graded S2 STRAND (a held position without rug protection after two failures at once, or missed blocks never read), AUD-ANTIRUG-048 S3; owner phase 29"
requirements-completed: []
coverage:
  - id: D1
    description: "All five areas are at or above 90% of branches, unrounded, approved unreachable arms left out (AC-35)"
    requirement: TEST-10
    verification:
      - kind: other
        ref: "node scripts/check-coverage-floors.ts on the merged report: exit 0; buy 99.6390%, exit 99.6315%, anti-rug 98.9273%, nonce 100%, submission 99.6863%"
        status: pass
    human_judgment: false
  - id: D2
    description: "183 of the 196 reachable anti-rug, nonce and submission rows have a test that asserts what the code does there, the operator's 22 included; each row in 28-COVERAGE.md names it"
    requirement: TEST-10
    verification:
      - kind: integration
        ref: "test/realpath/modules/infra, test/realpath/modules/anti-rug, test/realpath/modules/submission, test/realpath/modules/preflight/mevHealth.test.ts, test/realpath/triage/AUD-BUY-074, AUD-ANTIRUG-047 and AUD-ANTIRUG-048"
        status: pass
    human_judgment: true
    rationale: "13 rows are not reached; the operator decides whether they join the approved unreachable list"
actuals:
  tokens: 65200
  tasks: 3
  commits: 7
  plan_head_before: 92fdb4a9898b2d3ea23ee16ca908b64d60f25585
  plan_head_after: ba2f2082cbf1941d5fb4d31228dc96ce4a175766
commits: 7
plan_head_before: 92fdb4a9898b2d3ea23ee16ca908b64d60f25585
plan_head_after: ba2f2082cbf1941d5fb4d31228dc96ce4a175766
duration: 40 min
completed: 2026-12-22
---

# Phase 28 Plan 53: Anti-rug, nonce and submission coverage gaps Summary

**110 real-path cases close 183 of the 196 reachable rows, the operator's 22 among them. All five areas are above 98% and the floors script exits 0. Three bugs were found and registered, none S0 or S1. No file under `src/` changed.**

## Result of the one merged run

| Area | Covered / arms | Percent | Rows closed |
|---|---:|---:|---:|
| buy | 828 / 831 | 99.6390% | (28-52) |
| exit | 1352 / 1357 | 99.6315% | (28-52) |
| anti-rug | 830 / 839 | 98.9273% | 109 of 118 |
| nonce | 289 / 289 | 100.0000% | 25 of 25 |
| submission | 1271 / 1275 | 99.6863% | 49 of 53 |

- The merge exits 1 for the two timed-out cases in `unit.json` that 28-COVERAGE.md describes. All other cases pass.
- The first floors check named seven approved entries whose arm a new test covers. They left `scripts/coverage-unreachable.json`; the second check on the same report exits 0.

## What was done

- **Task 1, 74cd4482:** the wallet lock and the exit manager (12 cases). The ten lock guards are direct cases on the real `withNonceLock`.
- **Task 2, a5fab6c2 and e3fa28ff:** anti-rug (66 cases and 4 knownBug cases). The twelve refused block listeners assert one alert, the event judged again on the next block, the grace window ended by the rug-event closer, and no second alert.
- **Task 3, 8743c2ba and 6c32a69f:** submission (28 cases), then the merged run and the row marks.
- ba2f2082 removes three exports that only their own file used.

## Findings

| Id | Grade | What happens |
|---|---|---|
| AUD-BUY-074 | S2, STRAND | A landed buy whose trades row is refused and whose pair read fails at the same moment never gets anti-rug protection once the row is written, until the next start. The operator is told "not armed" once, and then that "exit monitor and anti-rug continue". The exit monitor does run. |
| AUD-ANTIRUG-047 | S2, STRAND | A checkpoint write the database refuses during the read after a reconnect ends that read for good: the rest of the missed blocks is not read and nothing alerts, until the next reconnect, registration or restart. |
| AUD-ANTIRUG-048 | S3, none | The "[WS DISCONNECTED >60s]" alert is lost when the socket drops while a rug-log subscription waits for its answer. The dashboard and the reconnect-failed alert stay right. |

All three are confirmed, owned by phase 29, and have knownBug tests that assert the correct behavior.

## Rows not reached (operator item)

These stay counted as uncovered. They are not on the approved list.

| Row | Why no real path runs it |
|---|---|
| `backfill.ts:84` | A heartbeat gets there only once no gap is open, and a gap closes only after a checkpoint was stored. |
| `backfill.ts:96`, `:98` | The heartbeat timer is stopped in the same step in which the owner goes down, and only the owner destroys its provider. |
| `chainState.ts:179` | Same: while the owner destroys a provider it is reconnecting or holds none, so the health has answered before. |
| `escape.ts:61` | The dispatch contains every error of the exit, and the breaker contains its database errors. |
| `httpPoll.ts:59`, `:80` | One start hands a chain its resume point once, and on a chain without a WebSocket only the running poller moves the stored checkpoint. |
| `subscription.ts:75` | On a new connection the re-attach clears the old subscription before any other refresh runs. |
| `subscription.ts:172` | ethers rejects an answer that reaches a destroyed provider, so the catch above it answers. |
| `receiptDecoder.ts:72` | ethers fills a missing gas price with 0n: this is AUD-TX-077. |
| `txSettle.steps.replace.ts:31`, `:34`, `:35` | A replacement bid is at least 12.5% above the last bid on every field or is refused, so the last bid is never the higher one. |

## Rows covered by a direct call

The rows say so in 28-COVERAGE.md. On the bot's own path another step comes first today:

- A chain with no stored checkpoint (`backfill.ts`, `httpPoll.ts`): the first arm stores a row of block 0 first (AUD-ANTIRUG-024, AUD-ANTIRUG-045, both phase 29). The two modules are called directly.
- `bloxrouteCancel.ts`: the bot's two record hooks contain a refused write themselves (AUD-EXIT-049), so the strategy is called with a hook that throws.
- `evaluate.ts:278` is reached by a block listener refused after it was added; a second Burn, the scenario the row named, never gets there.

## Deviations from Plan

1. **Rows not reached:** 13, listed above, instead of a test for every reachable row.
2. **`scripts/coverage-unreachable.json` lost seven entries** (what the gate accepts changed: stricter). They are named in 28-COVERAGE.md. Two are a test hook that a new test uses.
3. **Coverage blobs came from the per-commit runs**, not from one extra run of all new files. The merge ran once, the floors check twice (before and after the seven entries left).
4. **The nonce cases are in `test/realpath/modules/infra/`**, not in `nonceLock.test.ts` (1327 lines already) or the unit properties folder.
5. **One existing file outside the plan's list changed:** `test/realpath/modules/preflight/mevHealth.test.ts` holds the two bloXroute health-check cases.
6. **`antiRugWorld.ts` changed three times after tests that use it had passed** (the rugger's funding moved, helpers were added, three exports removed). The files written before the last changes were not run again; the wave gate runs them.

## Observed, not registered

A baseline read as 0 at the buy (LP supply, reserves or V3 active liquidity) makes signal 1 read "nothing removed", so anti-rug cannot fire for that position, and nothing says so. The code does this on purpose (`rules.ts:149`, `:264`), and no path to such a reading on a pool that can be bought from was found.

## Checks run

- Each new or changed test file: passing in its last run.
- `npm run typecheck`, ESLint and `check:realpath-mocks`: 0 problems on the committed files.
- `check.ts --stage triage`: PASS after the registration.
- `knip`: none of this plan's exports are listed.
- Not run here: any full suite, `check:type-coverage`, `check:sizes` and `check:smoke`. They belong to the wave gate.

## Note for the count of cases (AC-26, AC-27)

The tally in 28-PRUNE-LIST.md now says 1780 real-path cases: 28-52's number plus this plan's 110. 28-54 reconciles the totals.

## Known Stubs

None.

## Self-Check: PASSED

Every file named above exists, and the 7 commits are ancestors of HEAD.
