---
phase: 24-capital-safety-fixes
plan: 03
subsystem: audit-triage
tags: [audit, triage, realpath, knownBug, harness, reorg, eth_getStorageAt, railed-child, group-C, D-08]
status: complete

requires:
  - phase: 24-capital-safety-fixes
    provides: "24-02: set-triage.ts --phase 24, check.ts --stage phase24, the flip gate, wave-gate.sh 0"
  - phase: 23
    provides: "the real-path harness (FakeNode, createScenario, restartGraph, createTempDbFile, serveLoopback, runRailedChildToEnd, knownBug)"
provides:
  - "14 group-C candidates triaged on the real path, all confirmed, each with a phase-24 triage record and a knownBug RED test (19 claims)"
  - "FakeNode.reorg({ fromBlock, drop }) with its self-tests (test/realpath/harnessReorg.test.ts)"
  - "FakeNode.setStorage + eth_getStorageAt with its self-tests (test/realpath/harnessStorage.test.ts)"
  - "railed-child fixtures: a second-wallet resume (AUD-DB-015) and an exit process killed mid-exit (AUD-EXIT-017)"
  - "AUD-DB-015 confirmed: D-08 applies, so 24-06 builds the wallet-owner check"
affects: [24-04, 24-05, 24-06, 24-07, 24-08, 24-09, 24-10, 24-11, 24-12, 24-13, 24-14, 24-15, 24-16, 24-17, 24-18, 24-19, 24-20, 24-21]

actuals:
  tokens: 42800
  tasks: 13
  commits: 15
plan_head_before: 7f5b228ce0295d516bfc63a058798d318302970b
plan_head_after: 2f5a83e1999367def4ae8674ce3529a7ea4e44db

tech-stack:
  added: []
  patterns:
    - "Each claim is shown to read 'looks fixed' under a temporary fix-shaped mutation of src/ (restored with git checkout -- <file>, git status --porcelain src empty) before it is committed, so no claim depends on the harness alone"
    - "A crash is a real process death: a railed child is killed (killProcessTree) while a FakeNode.hold parks the named RPC call, never a simulated throw"
    - "When one held read would stall later calls on the bot's HTTP provider (AUD-TX-028), the hold is placed where the stall does not decide the result, and the test header says why"
    - "Reorgs are driven at the RPC surface (new block hash, receipt and logs gone, nonce back); a later nonce of the same sender left mined is refused, so a reorg can never build an impossible chain"

key-files:
  created:
    - test/realpath/harnessReorg.test.ts
    - test/realpath/harnessStorage.test.ts
    - test/realpath/triage/AUD-DB-015.test.ts
    - test/realpath/triage/AUD-TX-018.test.ts
    - test/realpath/triage/AUD-TX-020.test.ts
    - test/realpath/triage/AUD-BUY-014.test.ts
    - test/realpath/triage/AUD-ANTIRUG-006.test.ts
    - test/realpath/triage/AUD-ANTIRUG-019.test.ts
    - test/realpath/triage/AUD-ANTIRUG-021.test.ts
    - test/realpath/triage/AUD-EXIT-006.test.ts
    - test/realpath/triage/AUD-EXIT-011.test.ts
    - test/realpath/triage/AUD-EXIT-017.test.ts
    - test/realpath/triage/AUD-EXIT-018.test.ts
    - test/realpath/triage/AUD-EXIT-020.test.ts
    - test/realpath/triage/AUD-EXIT-023.test.ts
    - test/realpath/triage/fixtures/AUD-DB-015-resumeChild.ts
    - test/realpath/triage/fixtures/AUD-EXIT-017-exitChild.ts
  modified:
    - test/realpath/harness/chain.ts
    - .planning/audit/findings/AUD-DB-015.json
    - .planning/audit/findings/AUD-TX-018.json
    - .planning/audit/findings/AUD-TX-020.json
    - .planning/audit/findings/AUD-BUY-014.json
    - .planning/audit/findings/AUD-ANTIRUG-006.json
    - .planning/audit/findings/AUD-ANTIRUG-019.json
    - .planning/audit/findings/AUD-ANTIRUG-020.json
    - .planning/audit/findings/AUD-ANTIRUG-021.json
    - .planning/audit/findings/AUD-EXIT-006.json
    - .planning/audit/findings/AUD-EXIT-011.json
    - .planning/audit/findings/AUD-EXIT-017.json
    - .planning/audit/findings/AUD-EXIT-018.json
    - .planning/audit/findings/AUD-EXIT-020.json
    - .planning/audit/findings/AUD-EXIT-023.json

key-decisions:
  - "AUD-DB-015 confirmed on the real path (a second wallet's resume marks the first wallet's open positions failed): D-08 applies, 24-06 builds the wallet-owner check"
  - "All 14 group-C candidates are confirmed; none is unreproduced, so no operator notice is due"
  - "AUD-EXIT-006 is recorded needs_fork (fork_ref D-34) with the plan's fork question; the D-34 question covers V2 only, so whether the deployed checker reports a tax for a real taxed V3 token (the reachability of v3-taxed-token-has-no-path) is still open for the fix plan"
  - "AUD-ANTIRUG-006's signal-2 claim (owner is the position manager, not the locker) is not kept: D-42 drops V3 signal 2, so only v3-signal3-compares-raw-units is claimed"
  - "AUD-ANTIRUG-020 shares AUD-ANTIRUG-019's test file (test_id AUD-ANTIRUG-019), one claim per it"
  - "AUD-EXIT-011's unbounded approve wait is not claimed here: it is AUD-EXIT-009's site; only fallback-floor-from-pre-approve-quote is claimed"
  - "Two additive harness capabilities, each self-tested in its own commit: FakeNode.reorg (Task 2) and FakeNode.setStorage + eth_getStorageAt (before Task 4; the node answered eth_getStorageAt as unknown, so a fix reading the EIP-1967 slot could never be seen)"

patterns-established:
  - "Railed-child crash proofs: the child prints the real logger's JSON lines, the parent kills it at a parked RPC call, restarts the graph on the same temp-file database and resumes"
  - "Harness capabilities are recorded in a capability inventory before the first triage test of a plan"

requirements-completed: [CAP-17]

coverage:
  - id: D1
    description: "Capability inventory for the 14 candidates' claims, written before the first triage test"
    requirement: CAP-17
    verification:
      - kind: other
        ref: "this SUMMARY, section Capability inventory"
        status: pass
    human_judgment: false
  - id: D2
    description: "FakeNode.reorg, additive and self-tested; the pre-change transcript digest unchanged"
    requirement: CAP-17
    verification:
      - kind: integration
        ref: "test/realpath/harnessReorg.test.ts (5 HARNESS-SELFTEST cases; case 5 digest e028e3a1...2a3b, 29 answers)"
        status: pass
      - kind: other
        ref: "scripts/check-knownbug-flips.ts --head after Task 2: FLIPS OK"
        status: pass
    human_judgment: false
  - id: D3
    description: "FakeNode.setStorage + eth_getStorageAt, additive and self-tested"
    requirement: CAP-17
    verification:
      - kind: integration
        ref: "test/realpath/harnessStorage.test.ts (3 HARNESS-SELFTEST cases)"
        status: pass
    human_judgment: false
  - id: D4
    description: "14 candidates triaged on the real path with phase-24 triage records (19 knownBug claims)"
    requirement: CAP-17
    verification:
      - kind: integration
        ref: "test/realpath/triage/AUD-{DB-015,TX-018,TX-020,BUY-014,ANTIRUG-006,ANTIRUG-019,ANTIRUG-021,EXIT-006,EXIT-011,EXIT-017,EXIT-018,EXIT-020,EXIT-023}.test.ts"
        status: pass
      - kind: other
        ref: "AC-10 repeatability: three JSON runs of the 15 new files, 27 tests identical, 19 knownBug records"
        status: pass
      - kind: other
        ref: "check.ts --stage triage RESULT PASS fail=0; --stage phase24 --through-wave 0 RESULT PASS fail=0 pending=109"
        status: pass
    human_judgment: false
  - id: D5
    description: "Wave-0 integration gate at the plan head"
    verification:
      - kind: other
        ref: "wave-gate.sh 0 at 2f5a83e: GATE_FAIL=0, 232 files 1672/1672, verdict untouched, ledger vpu-20261114T203056-19872-b16aa2"
        status: pass
    human_judgment: false

duration: 96min
completed: 2026-11-14
---

# Phase 24 Plan 03: Candidate Triage Summary

All 14 group-C candidates are confirmed on the real path. Each has a knownBug RED test (19 claims in all) and a phase-24 triage record. Two additive harness capabilities were added, each self-tested in its own commit: a reorg at the RPC surface, and `eth_getStorageAt`. src/ is unchanged.

## Performance

- Started 2026-11-14T19:01:21Z, finished about 2026-11-14T20:37Z (about 96 minutes)
- 13 tasks, 15 commits (13 task commits, the storage capability commit, and one AC-10 timing commit for AUD-EXIT-011)
- 32 files changed (17 created, 15 modified), 2539 insertions, 35 deletions

## D-08

**D-08 applies.** AUD-DB-015 is confirmed: a second bot process with a different wallet, resuming on the same database, marks the first wallet's open positions `failed`. Plan 24-06 builds the wallet-owner check.

## One line per candidate

| Candidate | Severity | Outcome | Why (claim(s)) |
|-----------|----------|---------|----------------|
| AUD-DB-015 | S2 | confirmed | `other-wallet-positions-marked-failed`: a railed child with wallet B runs the real `resumeMultiChainMonitoring` on wallet A's temp-file database and marks A's open position failed. |
| AUD-TX-018 | S2 | confirmed | `retry-bid-not-valid-replacement`: on BSC bloXroute, with a 10 gwei market price, the same-nonce retry rises 11 to 12 gwei (9.09 percent), below the 10 percent a node needs to accept a replacement. |
| AUD-TX-020 | S3 | confirmed | `native-confirm-ignores-receipt-status`: a Flashbots bundle that simulated clean is mined with a status-0 receipt (the swap reverts once the pool moved) and the bot treats it as landed. |
| AUD-BUY-014 | S2 | confirmed | `proxy-implementation-not-scanned`: an EIP-1967 proxy token passes the bytecode scan with a setter in its implementation; `selector-substring-false-match`: a listed selector inside a PUSH32 constant is flagged as if it were code. |
| AUD-ANTIRUG-006 | S2 | confirmed | `v3-signal3-compares-raw-units`: with a 9-decimal token the V3 signal 3 compares raw units: about 90 percent seen where the real loss is 0.31 percent, and -33310 percent where it is 66.6 percent. |
| AUD-ANTIRUG-019 | S3 | confirmed | `unrelated-collect-consumes-pending-burn`: owner B's Collect inside owner A's grace window consumes A's pending Burn, so A's burn is never evaluated. |
| AUD-ANTIRUG-020 | S3 | confirmed | `repeated-burns-extend-grace` (in AUD-ANTIRUG-019's file): Burns of one owner every few blocks keep restarting the grace, so no evaluation fires. |
| AUD-ANTIRUG-021 | S3 | confirmed | `lp-transfer-to-used-as-destination`: a V2 removal whose LP Transfer goes to the Unicrypt locker is judged by the Transfer's `to`, so the allowlist hit stands for a removal whose Burn pays someone else. |
| AUD-EXIT-006 | S2 | confirmed (needs_fork, D-34) | `private-v2-sell-not-fot-safe`, `private-v2-partial-sell-not-fot-safe`: the private V2 full and partial sells sign the non-FoT swap; `v3-taxed-token-has-no-path`: a V3 position whose safety result reports a tax has no taxed-sell path. |
| AUD-EXIT-011 | S2 | confirmed | `fallback-floor-from-pre-approve-quote`: the public fallback quotes, then approves, then swaps with the pre-approve floor, above what the moved pool pays. |
| AUD-EXIT-017 | S2 | confirmed | `partial-tier-resold-after-crash`: killed after a tier sell is mined, the restarted bot sells the tier again; `sold-position-resumed-as-failed`: killed after the full sell is mined, the restart marks the sold position failed; `sold-row-before-still-held-check` (in process): the sold row is written before the still-held check. |
| AUD-EXIT-018 | S2 | confirmed | `second-trade-replaces-first-monitor`: a deliberate buy of a held token opens trade 2, whose monitor replaces trade 1's; over six poll intervals only trade 2 is polled. |
| AUD-EXIT-020 | S3 | confirmed | `teardown-after-one-confirmation`: the bot tears down on the sell's first confirmation; a depth-1 reorg drops the sell and the wallet holds every token, unmonitored, with the buy row `sold`. |
| AUD-EXIT-023 | S3 | confirmed | `closed-trade-state-rewritten`: an exit poll in flight across the teardown writes the closed trade's exit_state back. |

Every claim was also shown to read "looks fixed" under a temporary fix-shaped change to src/, restored afterwards (`git status --porcelain src` empty after each). No commit of this plan touches src/.

## Notice for the operator (no action now)

None. Every candidate was reproduced; no candidate is unreproduced.

## Capability inventory (written 2026-11-14 before the first triage test, plan check round 1)

For each of the 14 group-C candidates' claims: the harness capability the claim needs and where it already exists.
"MISSING" capabilities are added additively, self-tested, in their own `test(24-03): harness <capability>` commit before the triage that needs them.

| Candidate | Claim | Capability needed | Where it exists |
|-----------|-------|-------------------|-----------------|
| AUD-DB-015 | other-wallet-positions-marked-failed | a temp-file database shared by two processes; a real second process with a different wallet that runs the real `resumeMultiChainMonitoring` against the same chain | `createTempDbFile` + `createScenario({ db: { file } })` (23-27), `serveLoopback` + `runRailedChildToEnd` (23-27), new fixture `test/realpath/triage/fixtures/AUD-DB-015-resumeChild.ts` (Task 1; no harness change) |
| AUD-TX-018 | retry-bid-not-valid-replacement | a private route where a retry at the same nonce is a mempool replacement (bloXroute, BSC); a market gas price the escalation step is small against; an attempt that does not land within the confirm window | scenario `chain: 'bsc'` bloXroute route (`acceptRelayTransaction`, 23-28), `FakeNode.setFees({ gasPrice })` (23-28), not mining + fake clock (23-01) |
| AUD-TX-020 | native-confirm-ignores-receipt-status | a Flashbots bundle that simulates clean, is mined in its target block (so the library's wait answers BundleIncluded) and whose receipt has status 0 | relay `eth_callBundle` / `eth_sendBundle` (23-01), one revert source with a read handler the test flips between simulation and mining (`setRead` handler + `enforceReverts`, WR-01), `mine({ include })` |
| AUD-BUY-014 | proxy-implementation-not-scanned | a token whose own code is an EIP-1967 proxy and whose implementation (read from the EIP-1967 storage slot) has a mutable setter | `setCode` (23-01) for both codes; **`eth_getStorageAt` is MISSING** (the node answers it as an unknown method), so a fix that reads the slot could never be seen. Added as `FakeNode.setStorage` + `eth_getStorageAt` in its own self-tested commit before Task 4 |
| AUD-BUY-014 | selector-substring-false-match | token code whose only copy of a listed selector is inside a PUSH32 constant | `setCode` (23-01) |
| AUD-ANTIRUG-006 | v3-signal3-compares-raw-units | a V3 position whose token has 9 decimals; real QuoterV2 answers for the held amount; a V3 Burn/Collect reaching the real detector evaluation | V3 scenario + `setRead` overrides of `decimals()` and the quoter (23-28), real encoded logs through `mine({ logs })` / `emitLogs` (23-28), the real `evaluateRugSignals` on the registered position |
| AUD-ANTIRUG-006 | v3-signal2-checks-owner-not-locker | Burn/Collect logs whose `owner` is the NonfungiblePositionManager while the position NFT is held by an allowlisted locker | real encoded logs (23-28); `ownerOf` on the position manager answered through `setRead` |
| AUD-ANTIRUG-019 | unrelated-collect-consumes-pending-burn | a pending V3 Burn of owner A, then an unrelated Collect of owner B inside the grace window, then blocks past the grace | `mine({ logs })` per block, the fake clock and the http provider's block events (23-01, 23-28) |
| AUD-ANTIRUG-020 | repeated-burns-extend-grace | Burns of one owner every few blocks, blocks mined one by one | as above |
| AUD-ANTIRUG-021 | lp-transfer-to-used-as-destination | V2 LP `Transfer` and `Burn` logs of one removal with different `to` addresses, an allowlisted locker | real encoded pair logs (`fixtures/AUD-EXIT-014-rug.ts` pattern, 23-08) |
| AUD-EXIT-006 | private-v2-sell-not-fot-safe (full and partial) | the signed calldata of the private V2 sells, from the node and from the relay body | `node.submitted` + relay `eth_sendBundle` bodies, `fixtures/AUD-EXIT-001-sell-path.ts` (23-07) |
| AUD-EXIT-006 | v3-taxed-token-has-no-path | a V3 buy whose safety result reports a transfer tax | HoneypotChecker `RoundtripResultV3` tax fields through `setRead` (23-28) |
| AUD-EXIT-011 | fallback-floor-from-pre-approve-quote | the public fallback forced (private attempts not landed), an approval needed, the approve's receipt held while the pool moves | bundles not mined (23-09 `missBundlesUntil` pattern), `FakeNode.hold('eth_getTransactionReceipt', { after })` with `heldCount` (23-01) |
| AUD-EXIT-011 | fallback-approve-wait-unbounded | an approve that never mines, stated over a bounded fake-time window | `FakeNode.neverMine` (23-28), `expectStillPending` (23-01) |
| AUD-EXIT-018 | second-trade-replaces-first-monitor | two open trades of one token on one chain | a deliberate buy beside a snipe (`executeDeliberateBuy` in process, 23-06) |
| AUD-EXIT-017 | partial-tier-resold-after-crash, sold-position-resumed-as-failed, sold-row-before-still-held-check | a railed child running the real exit engine, killed at a named point; a restart on the same temp-file database | `spawnRailedChildAsync` + `killProcessTree` (22-08 rails), `serveLoopback` (23-27; HTTP JSON-RPC only, so the child uses the passthrough route with `autoMine`), `FakeNode.hold` parked call as the observed kill point, `createTempDbFile` + `loadGraph` / `restartGraph` on the file (23-27) |
| AUD-EXIT-020 | teardown-after-one-confirmation | a reorg of the sell block at the RPC surface (new block hashes, the sell's receipt gone, its logs gone, the nonce back) | **MISSING**: the node stores one receipt per hash at mining and never replaces a block. Added as `FakeNode.reorg({ fromBlock, drop })` in Task 2 |
| AUD-EXIT-023 | closed-trade-state-rewritten | an exit poll in flight across a teardown | `FakeNode.hold` with an `after` predicate (23-01); because one held read on the bot's HTTP provider stalls every later call on it (AUD-TX-028), the hold is placed where the stall does not decide the result (stated in the test header) |

Two rows of the inventory were not claimed in the end: `v3-signal2-checks-owner-not-locker` (D-42 drops V3 signal 2) and `fallback-approve-wait-unbounded` (AUD-EXIT-009's site). `private-v2-partial-sell-not-fot-safe` was added as its own claim (one claim per it).

## Task Commits

| Task | Commit | Message |
|------|--------|---------|
| 1 | 4a8f407 | triage AUD-DB-015 (tracer) |
| 2 | 4760821 | harness FakeNode.reorg |
| (before 4) | 0a1e20f | harness FakeNode.setStorage + eth_getStorageAt |
| 3 | e0d7234 | triage AUD-TX-018, AUD-TX-020 |
| 4 | f149741 | triage AUD-BUY-014 |
| 5 | cdaa7c1 | triage AUD-ANTIRUG-006 |
| 6 | db07f5f | triage AUD-ANTIRUG-019, AUD-ANTIRUG-020 |
| 7 | bef144b | triage AUD-ANTIRUG-021 |
| 8 | fd7421a | triage AUD-EXIT-006 |
| 9 | 9932853 | triage AUD-EXIT-011 |
| 10 | 82310e0 | triage AUD-EXIT-018 |
| 11 | 333ea60 | triage AUD-EXIT-017 |
| 12 | d64ed75 | triage AUD-EXIT-020 |
| 13 | 5091667 | triage AUD-EXIT-023 |
| (timing) | 2f5a83e | AUD-EXIT-011 driver in 200 ms steps (full-run timing) |

## Gates run (Node 22.16.0)

Final wave-0 gate at 2f5a83e (`wave-gate.sh 0 <scratch>`): **GATE_FAIL=0**.
- tsc on tsconfig.json, tsconfig.bot.json, dashboard/tsconfig.json: clean
- full railed suite: 232 files, 1672/1672 passed (0 failed, 0 skipped, 0 todo), wall 234 s
- verify-prod-untouched: verdict untouched, child exit 0, manifest equal, ledger ok, run vpu-20261114T203056-19872-b16aa2; nonLoopbackAllowed 0, telegramAllowed 0
- check-recordings-compared, check-realpath-mocks, check-vi-mock-paths, check-signing-census, red-proof-conversions --check-manifest, check-commit-taxonomy: ok
- check.ts --stage triage: RESULT PASS fail=0 pending=0 warn=0
- check.ts --stage phase24 --through-wave 0: RESULT PASS fail=0 pending=109 warn=0
- clean (src/, scripts/, dashboard/ unchanged)

An earlier wave-0 gate at 5091667 also passed (GATE_FAIL=0, 1672/1672, wall 306 s, ledger vpu-20261114T202110-13800-6118ef). The flip gate (`check-knownbug-flips.ts --head`) after Task 2: FLIPS OK. AC-10 repeatability: three JSON runs of the 15 new files gave 27 identical test results and 19 knownBug records.

## Timing in the full run (ms, final gate)

| File | Per test |
|------|----------|
| harnessReorg | 159, 108, 119, 111, 181 |
| harnessStorage | 46, 18, 12 |
| AUD-DB-015 | 6432 (limit 120 s) |
| AUD-TX-018 / AUD-TX-020 | 1542 / 1373 |
| AUD-BUY-014 | 1300, 223 |
| AUD-ANTIRUG-006 | 1470 |
| AUD-ANTIRUG-019 | 1974, 1449 |
| AUD-ANTIRUG-021 | 1439 |
| AUD-EXIT-006 | 2048, 996, 396 |
| AUD-EXIT-011 | 32841 (limit 240 s; was 180508 with 50 ms steps, hence 2f5a83e) |
| AUD-EXIT-017 | 14615, 12090, 1634 (limits 180, 180, 60 s) |
| AUD-EXIT-018 | 1637 |
| AUD-EXIT-020 | 13944 (limit 60 s) |
| AUD-EXIT-023 | 1968 |

## Decisions Made

See key-decisions in the frontmatter. The plan's scope rulings were followed as written; no new ruling was needed.

## Deviations from Plan

1. **[Rule 3 - Blocking] Harness capability `FakeNode.setStorage` + `eth_getStorageAt` added** (commit 0a1e20f). Found during the capability inventory: the node answered `eth_getStorageAt` as an unknown method, so a fix reading the EIP-1967 implementation slot could never be seen and the proxy claim could not be stated fix-visibly. Additive, self-tested (3 HARNESS-SELFTEST cases), its own commit, as the operator rules allow for the harness. Files: test/realpath/harness/chain.ts, test/realpath/harnessStorage.test.ts.
2. **[Rule 2 - Correctness] Extra claim `private-v2-partial-sell-not-fot-safe` in AUD-EXIT-006.** The partial sell signs its own swap separately from the full sell; one claim per it means it needs its own claim, or a fix of the full sell alone would read as fixed. Commit fd7421a.
3. **[Rule 1 - Bug in the test design] AUD-EXIT-017 kill points moved to the first receipt read** for both crash claims. The decodeReceipt read could be answered from ethers' 250 ms identical-request cache, so holding it did not reliably park the call. Commit 333ea60.
4. **[Rule 3 - Blocking] AUD-EXIT-011 driver step 50 ms to 200 ms** (commit 2f5a83e). In the first full run the test took 180.5 s of its 240 s limit under load (48 s alone); with 200 ms steps it takes 12.2 to 12.5 s alone and 32.8 s in the full run. The claim and its assertions are unchanged.
5. **Claims dropped from the inventory:** `v3-signal2-checks-owner-not-locker` (D-42 drops V3 signal 2) and `fallback-approve-wait-unbounded` (AUD-EXIT-009's site, triaged there).

No rail file, rail allow-list or harness file beyond the two named capabilities was changed.

## Issues Encountered

Warn and error lines in the triage runs were each accounted for, none dismissed: `antirug.backfill.gap-detected` (AUD-ANTIRUG-024), forced not-landed and ceiling-hit lines (AUD-TX-029 wording), RAIL_NOTIFIER_REFUSED in the railed children (the rail refusing Telegram, as designed), and the exit failures each claim itself provokes. One csb-db-probe leftover per full run is the known AUD-DB-025.

## For the fix plans

- AUD-EXIT-006: reachability of `v3-taxed-token-has-no-path` depends on whether the deployed checker reports a tax for a real taxed V3 token; the D-34 fork question covers V2 only.
- AUD-ANTIRUG-019: the harm is limited (owner B's own evaluation still dispatches); the consumed pending burn is owner A's.
- AUD-TX-018: claimed on bloXroute (BSC) only, where a same-nonce retry is a mempool replacement.
- AUD-TX-020: reachability needs a builder that includes a bundle with a reverting transaction.
- AUD-EXIT-017: `sold-row-before-still-held-check` is an in-process ordering claim, not a crash.
- AUD-EXIT-011: the unbounded approve wait is AUD-EXIT-009.

## Known Stubs

None.

## Severity changes and new registrations

None. No severity was changed and no new finding was registered.

## STATE.md lines this plan changes

None removed. The plan adds its decisions and metrics through the state tools; every existing Blockers/Concerns, Operating Notes and Decisions line is kept.

## User Setup Required

None.

## Next Phase Readiness

Group C is triaged; the fix plans can take these 14 candidates with their RED tests in place. D-08 applies for 24-06.

## Self-Check: PASSED

- All 17 created files and 15 modified files exist at HEAD (git diff --name-status 7f5b228..2f5a83e lists 32 files).
- All 15 commits are ancestors of HEAD (4a8f407, 4760821, 0a1e20f, e0d7234, f149741, cdaa7c1, db07f5f, bef144b, fd7421a, 9932853, 82310e0, 333ea60, d64ed75, 5091667, 2f5a83e).
- commits measured: git rev-list --count 7f5b228..2f5a83e = 15.
