---
phase: 24-capital-safety-fixes
plan: 04
subsystem: fork-verification
tags: [fork, hardhat, mainnet-fork, R8, D-49, AC-54, UFV, OD-14, OD-36, D-28, D-30, D-34, D-42, D-55, redaction, rails]
status: complete

requires:
  - phase: 24-capital-safety-fixes
    provides: "24-01: set-ruling.ts, the card-to-ruling map, UFV-01..09 and AUD-TESTQ-030..035 owned by Phase 24; 24-02: check.ts --stage phase24; 24-03: AUD-EXIT-006 needs_fork (D-34)"
  - phase: 22
    provides: "the fork project rails, verify-prod-untouched.ts and the rail ledger; UFV-01..05 obligations"
  - phase: 23
    provides: "UFV-06..09 fork questions (AUD-ANTIRUG-003, AUD-BUY-015, AUD-BUY-033, AUD-EXIT-003)"
provides:
  - "The first real mainnet fork run (R8), run by the operator in their own shell: rails UFV-01..05 passed; UFV-06..09, OD-14, D-34 and D-42 answered at pinned blocks, recorded in 24-FORK-RESULTS.json (21 result rows per phase24 run, the two runs identical row by row)"
  - "The D-49 premise table (8 rows): six agree; D-28 (OD-14) and D-30 (OD-36) contradict and were re-ruled by the operator as D-59 and D-60, both 'keep as written'"
  - "Fork helpers that fail instead of skipping (AC-52), one redactor for fork failure text on every output path, a read-only capture script, the results extractor with --check-secrets"
  - "Captured fixtures: three real V3 rugs (AGI, DECIST, KEK; D-55 met, no gap), taxed V2 and V3 candidates (D-34), the HORSE V2 rug"
  - "AUD-TESTQ-030..035 closed fixed; every UFV entry ran_in 24-04; AUD-BUY-040 registered (S2, owner Phase 29)"
  - "thirdPartyHttpFence: the older Phase-22 fork files no longer reach the live Unicrypt API"
affects: [24-05, 24-14, 24-16, 24-17, 24-19, 24-20, 24-21, 29]

actuals:
  tokens: 109450
  tasks: 11
  commits: 37
plan_head_before: 5c488f5d1632964355b3dc380451c6e216ae74f9
plan_head_after: 28b856d

tech-stack:
  added: []
  patterns:
    - "A fork check pins its block with pinFork and records {id, forkBlock, result} with recordForkResult; a missing URL, failed hardhat_reset, null pin or missing fixture fails loudly (AC-52), never skips"
    - "The archive RPC URL exists only in the operator's shell (ETH_FORK_RPC_URL loaded from .env's ETH_RPC_URL by the operator's own one-line prefix); every report the operator pastes or writes is scanned for the exact URL (fork-results-extract --check-secrets)"
    - "Reports are read by agents only through a filtering script that prints counts, titles, states and reasons, never hosts"
    - "Impersonated sends carry an explicit fee: a replayed mainnet transaction pays its mainnet fee, raised only if below the pinned block's base fee"
    - "A fork repair keeps every assertion byte-identical or stricter, lands as test(24-04): repair <file> (<defect>), and is followed by an operator re-run of only what must be repeated"

key-files:
  created:
    - .planning/phases/24-capital-safety-fixes/24-FORK-RESULTS.json
    - scripts/fork-capture.ts
    - scripts/fork-results-extract.ts
    - test/fork/phase24/forkKit.ts
    - test/fork/phase24/forkResults.ts
    - test/fork/phase24/od14-sell-floor-replay.fork.test.ts
    - test/fork/phase24/ufv06-antirug-log-count.fork.test.ts
    - test/fork/phase24/ufv07-v3-thin-quote.fork.test.ts
    - test/fork/phase24/ufv08-v3-refund.fork.test.ts
    - test/fork/phase24/ufv09-price-probe.fork.test.ts
    - test/fork/phase24/d34-taxed-token.fork.test.ts
    - test/fork/phase24/d42-v3-lock-prevalence.fork.test.ts
    - test/fork/helpers/redactForkUrl.ts
    - test/fork/helpers/thirdPartyHttpFence.ts
    - test/fork/fixtures/capture-candidates.json
    - test/fork/fixtures/rugs/eth-v3-agi.json
    - test/fork/fixtures/rugs/eth-v3-decist.json
    - test/fork/fixtures/rugs/eth-v3-kek.json
    - test/fork/fixtures/taxed/eth-v2-taxed-candidates.json
    - test/fork/fixtures/taxed/eth-v3-taxed-candidates.json
    - test/unit/forkCapture.test.ts
    - test/unit/forkKit.test.ts
    - test/unit/forkResultsExtract.test.ts
    - test/unit/redactForkUrl.test.ts
    - test/unit/thirdPartyHttpFence.test.ts
    - test/unit/rails/forkLedgerProject.test.ts
    - test/unit/rails/verifyProdRedact.test.ts
    - test/unit/rails/fixtures/verifyProdRedactChild.ts
    - tsconfig.fork24.json
    - .planning/audit/findings/AUD-BUY-040.json
  modified:
    - scripts/verify-prod-untouched.ts
    - test/fork/setup.ts
    - vitest.config.ts
    - test/fork/antiRugDetector.fork.test.ts
    - test/fork/captureRehearsal.fork.test.ts
    - test/fork/exitStatePersistence.fork.test.ts
    - test/fork/honeypotDeploy.eth.fork.test.ts
    - test/fork/realLaunchReplay.fork.test.ts
    - test/fork/fixtures/rugs/eth-v2-horse.json
    - test/fork/fixtures/rugs/README.md
    - test/unit/rails/forkRehearsalParity.test.ts
    - .planning/audit/inputs/unrun-fork-verifications.json
    - .planning/audit/inputs/phase24-ruling-map.json
    - .planning/audit/decisions/OD-14.json
    - .planning/audit/decisions/OD-36.json
    - .planning/audit/findings/AUD-TESTQ-030.json .. AUD-TESTQ-035.json
    - .planning/audit/ledger/BUY.json, SCRIPTS.json, TESTI.json, TESTU.json
    - .planning/audit/sweep/contrib-PHASE24.json
    - .planning/audit/OPERATOR-DECISIONS.md
    - .planning/audit/AUDIT-FINDINGS.md
    - .planning/phases/24-capital-safety-fixes/24-CONTEXT.md

key-decisions:
  - "D-59 (OD-14): operator's words \"1\": keep D-28 as written. After a full drain (HORSE 1 wei ETH; three V3 rugs at zero liquidity) no sell goes through at any floor; the anti-rug minimum of 0 never blocked an exit, the empty pool did"
  - "D-60 (OD-36): operator's words \"1\": keep D-30 as written. The fixed 10^16 probe tracked the real price on three 18-decimal tokens; no low-decimal token was tested; the decimals-aware probe is built as planned"
  - "D-55 is met by three captured V3 rugs (AGI, DECIST, KEK); no gap acknowledgement was needed"
  - "AUD-BUY-040 registered S2, owner Phase 29 (the V2 buy waits for the lock check's full retry schedule)"
  - "AUD-TESTQ-030..035 closed fixed from the operator's run; every UFV entry ran_in 24-04"

patterns-established:
  - "Fork answer vs defect: a failing fork case that REACHED its asserted outcome is a fork answer (recorded, never edited); one that stopped in setup, pinning, impersonation, fixture or replay plumbing is a defect (repaired, then re-run)"
  - "A fork contradiction of a D-49 premise is recorded as a one-line D-59+ bullet with the operator's words verbatim, the map entry, set-ruling.ts and the premise row's operator_ruling, in one commit"

requirements-completed: [CAP-03, CAP-08, CAP-17]

duration: about 21 h 20 min wall clock (2026-11-14 to 2026-11-15, eight agents and five operator fork commands)
completed: 2026-11-15
---

# Phase 24 Plan 04: First real mainnet fork run (R8) and the D-49 premise check Summary

**The operator ran the fork in their own shell. The isolation rails passed on a real fork (UFV-01..05). UFV-06..09, the OD-14 sell-floor replay, D-34 and D-42 were answered at pinned mainnet blocks and match row by row across two runs. Six of the eight ruling premises agree. The two that do not, D-28 and D-30, were brought to the operator, who kept both as written: D-59 and D-60, replying "1" each time.**

## Performance

- **Duration:** about 21 h 20 min wall clock, from the first plan commit (a698d6c, 2026-11-14T21:00:23Z) to 2026-11-15T18:20Z. That spans eight agents and five operator commands: the capture, the first fork run and three re-runs.
- **Tasks:** 11 of 11 (two of them operator checkpoints, Tasks 7 and 10)
- **Commits:** 37 before this SUMMARY (measured from the plan ledger, base 5c488f5)
- **Files changed:** 59 (7652 insertions, 115 deletions)

## Fork runs (all by the operator, in the operator's shell)

| Run | What | Result | Ledger (nonLoopbackAllowed / telegramAllowed) |
|---|---|---|---|
| First run | rails, phase24 x2, the Phase-22 files | rails.json 7/7 passed (kept). phase24 reports failed on plumbing (repair round 1). The older files' ledger was NOTOK: nonLoopbackAllowed 16 from the real handler's live Unicrypt lock call | rails run 0 / 0 |
| Re-run 1 (after repair round 1) | phase24 x2 and the Phase-22 files | phase24 13 tests, 9 passed, 4 failed (both runs alike). phase22-files.json 25/25 passed, ledger ok (kept) | vpu-20261115T064830-8588-22ad5e, vpu-20261115T064918-10100-305c31, vpu-20261115T064959-3316-7d2a83: all 0 / 0 |
| Re-run 2 (after repair round 2) | phase24 x2 | 13 / 10 / 3 (UFV-09 V3 now passes) | vpu-20261115T080152-19256-9e1012, vpu-20261115T080238-1808-0e0b04: 0 / 0 |
| Re-run 3 (after repair round 3) | phase24 x2 | 13 / 11 / 2. UFV-06 now passes. The 2 failures are the OD-14 fork answers | vpu-20261115T175121-20044-ce1727, vpu-20261115T175205-9920-54c239: 0 / 0, 28 entries each |

Every wrapped run ended `verdict: untouched | manifest: equal | ledger: ok`. Re-runs 2 and 3 ended with child exit 1, which is expected: the failing cases are the recorded OD-14 answers. Every `fork-results-extract: secret check` line over rails.json, phase24-run1.json, phase24-run2.json and phase22-files.json read `clean`.

**UFV-04 evidence (first run).** The two Hardhat children of the rails run, the compile step and then the node, are in no-run ledger files 18796-fd07d96e649c4c6f.jsonl and 15648-9ef108d6d7fd785f.jsonl, 2026-11-15T03:27:25Z to 03:37:34Z. Each one holds a worker-start (mode fork, run id no-run), a fork-shell-key record (ETH_FORK_RPC_URL preserved) and an env-read-blocked record for `.env` whose stack passes through hardhat.config. These were read with a filtering script that prints only kinds, states, file names, timestamps and the `.env` basename. UFV-05 passing shows the fork worked.

## Premise table (D-49 / AC-54; 24-FORK-RESULTS.json `premises`)

| Ruling | Card | Fork check | Verdict | What the fork showed |
|---|---|---|---|---|
| D-14 (V3 depth) | OD-30 | UFV-07 | agrees | QuoterV2 did not revert on a thin pool. A fork-built pool with 0.01 WETH in range quoted 9999999999999999 token wei for 0.5 ETH, while a real 0.5 ETH swap took only 10202521839321986 wei. The quote overstates depth, which is the premise. |
| D-28 | OD-14 | OD-14 replay | **contradicts, ruled D-59** | The LADYS routine floored sell executed (block 17216118; quote 9940122798949119, floor 9443116659001663). After the real HORSE removal (block 18401608) the pair held 1 wei ETH (sell quote 0), and the anti-rug sell at amountOutMin 0 reverted with TransferHelper: TRANSFER_FROM_FAILED. The floored and plain sells reverted the same way. After the AGI, DECIST and KEK V3 removals the pools held zero liquidity, and the anti-rug sell at minimum 0 reverted with no reason string. |
| D-28+D-34 | OD-14 | D-34 | agrees | On the three taxed V2 candidates the net-of-tax floored sell executed above its floor. |
| D-30 | OD-36 | UFV-09 | **contradicts, ruled D-60** | No drift on the three 18-decimal tokens tested (LADYS and BOBO on V2, PEPE on V3). The largest gap was 0.000047 in ratio (LADYS 0.499607 vs 0.49956 at the 50 % drop). There was no saturation and no coarse quote. No low-decimal token was tested. |
| D-34 | OD-39 | D-34 | agrees (V2 only) | On all three taxed V2 candidates the plain sell reverted with 'UniswapV2: K' and the supporting sell executed. The untaxed control executed under both. **V3 half not exercised:** the one captured taxed V3 pool, PAXG 0x8A7e585048bdA875e64024118c506B14f78166dd (fee 3000, block 26417187), measured 0 tax (checker sellTaxBps 0 at three probe amounts). |
| D-40 | OD-47 | UFV-06 | agrees | The real HORSE removeLiquidityETH, replayed exactly at block 18401608, emitted 7 logs. 3 match the anti-rug filter, in this order: V2 Transfer (remover to pair), V2 Transfer (pair to 0x0), V2 Burn. |
| D-42 | OD-49 | D-42 | agrees | 42 positions were opened in the four V3 fixture pools, and 0 are held by a V3 locker. |
| AUD-BUY-033 | none | UFV-08 | agrees | A 0.05 ETH bot-shape buy left 39797478160678014 wei in the router, and a stranger's refundETH received all of it. The multicall with refundETH left 0. |

**UFV-09 measured only the ruling's premise. It does not affect the D-30 fix's other half:** rejecting a 0 or non-finite baseline, and firing the urgency exit on a null quote, stand on the Phase 23 real-path evidence (AUD-EXIT-003, AUD-EXIT-015).

## Operator rulings after the fork run (recorded verbatim)

- **D-59 (OD-14), commit a27ddcd.** The orchestrator presented three options: (1) keep D-28 as written (recommended); (2) keep D-28 and also stop paying gas for sells into a drained pool, as a new card; (3) put a floor on anti-rug sells too (OD-14 bounded-all, not recommended). Operator's words: "1".
- **D-60 (OD-36), commit 28b856d (this continuation).** The previous agent presented three options: (1) keep D-30 as written (recommended); (2) keep D-30 but first test a real low-decimal token on the fork; (3) narrow D-30 to the broken-starting-price rejection (not recommended). Operator's words: "1".

Both rulings went in by the FIX-PROTOCOL section 5 route. That means one bullet on one line under `### Rulings after the fork run` in 24-CONTEXT.md, giving the operator's words, then the fork fact, then a quote of the selected option's first sentence. The original D-28 and D-30 paragraphs stay byte-identical. The route continues with the map entry (OD-14 -> D-28, D-59; OD-36 -> D-30, D-60), then `set-ruling.ts` with no `--provisional` (which clears the provisional note), then OPERATOR-DECISIONS.md re-rendered (for D-60, rendered to a temp folder and only OPERATOR-DECISIONS.md copied), then the premise row's `operator_ruling`. D-60 was confirmed free before use.

## Repair rounds (each assertion byte-identical or stricter; real root causes)

1. **Round 1** (583e966, 12043f2, 9d827cd, 5b4c006, then 1600b15 and bc73d9a):
   - ethers `getSigner` refused an impersonated account ("invalid account"), so forkKit now builds the impersonated signer itself.
   - replayTx no longer falls back to a V3 zero-minimum attempt, and a retry no longer reuses the mined timestamp.
   - ufv09 V3 setup uses one token source. A transfer out of a limited V2 pair would have stopped the case.
   - The three older fork files (captureRehearsal, exitStatePersistence, realLaunchReplay) now fence the real handler's live Unicrypt lock call (test/fork/helpers/thirdPartyHttpFence.ts). That call was the first run's nonLoopbackAllowed 16.
2. **Round 2** (b5b232a, 7c3cbbf, 351ddbb, then 2864b97):
   - safeReason now records the node's real revert reason. Before, every revert recorded "could not coalesce error", which is ethers' fallback text.
   - replayTx replays the removal block's earlier transactions.
   - ufv09 uses a PEPE storage-seed token source, after both impersonated PEPE transfers reverted.
   - Round 2's explanation for the UFV-06 removal revert ("the block's earlier transactions were never replayed") turned out to be wrong.
3. **Round 3** (2201e23, then c96eda5). The real root cause: impersonated sends took a node-filled maxFeePerGas of about 0.3 gwei, below the pinned block's base fee of 9.07 gwei. The safeReason repair is what exposed it. Replayed mainnet transactions now pay their mainnet fee, raised only if it is below the pinned base fee; other impersonated sends take a fee from the fixed old block. There are 7 new forkKit unit cases, RED first, now 27/27 GREEN. The recorded UFV-06 row replayed exactly (`replayMode exact`, no block prefix).

The two OD-14 failures in re-run 3 REACHED their asserted outcome: the anti-rug sell was sent and reverted with the node's reason. So they are fork answers. They were recorded, never edited, and taken to the operator (D-59).

## Hand-offs carried from earlier agents (facts)

- **Where the fork URL came from.** The operator's own one-line prefix loaded `.env`'s ETH_RPC_URL into ETH_FORK_RPC_URL, in the operator's shell, printing only the host. No agent read `.env`, and no agent set, printed or committed the URL. `ALCHEMY_URL` in `.env` is a placeholder; the `hardhat.config.ts` fallback to it cannot be reached by any Phase 24 fork command.
- **URL checks on output.** The write paths of operator fork output are checked for the exact URL. `--check-secrets` scans all four reports in one call (84f5a3c), and the capture secret scan refuses the exact fork URL at any length (63fdf84).
- **63fdf84 has no attribution trailer.** It was not amended, by standing rule.
- **The D-34 V3 half rests on one taxed V3 pool**, PAXG 0x8A7e...66dd at fee 3000. At block 26417187 it measured 0 tax, so the fork could not show whether the deployed checker reports a tax for a real taxed V3 token. AUD-EXIT-006's `v3-taxed-token-has-no-path` reachability (24-03) stays open for the fix plan.
- **The 2 ms honeypotChecker V3 pass** is the already-registered AUD-TESTI-021 (S2; that fixture's block is not pinned), not a new finding.
- **The orchestrator's blocked "Run it" attempt.** On 2026-11-15 the operator asked the orchestrator to run the re-run itself ("Run it"). The orchestrator tried once, as a one-off exception the operator granted. The local secret-read guard hook blocked the command before anything ran, because the command reads `.env`. The orchestrator did not work around the hook, and the operator then ran the command. This changes no rule.

## Severity changes and new registrations

The operator's standing instruction (2026-11-11, verbatim): "All the bugs are going to get fixed. The S1, 2 or whatever doesn't matter. Don't interrupt sessions to ask me about upgrading or downgrading".

- **AUD-BUY-040, registered S2, owner Phase 29** (1600b15). The V2 buy waits for the liquidity-lock HTTP check's full retry schedule: 3 retries, 1, 2 and 4 s apart, on any error. So when the lock API fails, every ETH V2 snipe is sent at least 7 s late. It was found through the older files' live Unicrypt calls in the first run, where the API failed all 16 attempts of 4 V2 buys. It is not S0/S1: the buy still goes out, just late, and no funds are put at risk. No stop applied.
- **AUD-TESTQ-030..035 closed fixed** (fb92ed5), each with a resolution, from the operator's run.
- No severity changes.

## Gates run (Node 22.16.0)

- These ran on the final code (after 2201e23, before the docs-only ruling commits), by the previous agent:
  - Full railed suite: 239 files, 1759/1759 passed, 0 unhandled errors, nonLoopbackAllowed 0, telegramAllowed 0, verdict untouched (run vpu-20261115T180656-6060-2060f2).
  - AC-10: the 8 changed non-fork test files ran three times, 91/91 each time, with identical tests and knownBug/fixedBug records. Timings were within their limits.
  - tsc clean on tsconfig.json, tsconfig.bot.json, dashboard/tsconfig.json and tsconfig.fork24.json.
  - check:realpath-mocks and check:vi-mock: 0 violations.
- These ran in this continuation, after the D-60 commit: `check.ts --stage triage` PASS (fail 0, pending 0), `--stage partial` PASS, and `--stage phase24 --through-wave 0` PASS (fail 0). Its 109 pending items are findings owned by later waves. The Task 11 automated verify, run word for word from the plan, exited 0. Commit 28b856d changes no code, so the suite was not re-run.
- `git status --porcelain src scripts dashboard` is empty.

## Decisions Made

- D-59 and D-60, as above.
- The D-60 fork fact says "within 0.005 percentage points". The dispatch's draft said "within 0.005 %". The largest gap, 0.000047 in ratio, is 0.0047 percentage points but about 0.009 % relative, so the wording was made exact. No other fact changed.
- CAP-03, CAP-08 and CAP-17 are listed as this plan's requirements, but REQUIREMENTS.md is not checked off. This plan supplies the fork evidence those requirements rest on; the fixes land in 24-16 (CAP-03), 24-17 (CAP-08) and across the phase (CAP-17). This follows 24-01..24-03, which also left REQUIREMENTS.md unchanged.

## Deviations from Plan

- **Three repair rounds and three operator re-runs** where the plan expected one fork run. These were all fork plumbing defects (Rule 1), repaired under the Task 11 repair route and listed above.
- **[Rule 2] thirdPartyHttpFence** (5b4c006). The older Phase-22 fork files reached the live Unicrypt API through the real handler (ledger nonLoopbackAllowed 16). That breaks AC-73 (no live network), so a fence was added and self-tested. These are test files, not rail files.
- **Second AC-54 decision (D-30).** The plan anticipated contradictions in general, and the route handled this one as written.

## Issues Encountered

None open. Every failure in the four fork runs is explained: either repaired plumbing or a recorded fork answer.

## Known Stubs

None.

## For 24-16 (the D-28 fix and the post-fix production-sell replay)

D-59 keeps D-28 exactly as written. Every routine private sell carries a floor from a fresh sell quote for the held amount: reason-aware slippage, integer bps, rounded down, never above the quote. Anti-rug private sells keep amountOutMin 0. The fork showed the LADYS routine floored sell executes as ruled.

The drained-pool case is **recorded, not handled**. After a full drain (HORSE pair at 1 wei ETH; V3 pools at zero liquidity) every sell reverts at any floor, including 0. Do not add logic to skip, short-circuit or mark-as-loss those sells. Option 2, stop paying gas into drained pools, was not chosen and has no card.

For the post-fix production-sell replay, expect the HORSE and V3 rug anti-rug sells to revert as recorded (HORSE: TransferHelper: TRANSFER_FROM_FAILED; V3: no reason string). Do not count those reverts as failures of the fix. The LADYS routine sell must still execute with the fix's floor.

## For 24-17 (the D-30 fix)

D-60 keeps D-30 exactly as written. Build the decimals-aware probe as planned: read decimals once, quote a small fixed fraction of the held position, persist it with the entry, reject and re-probe a 0 or non-finite baseline, and fire the urgency exit on a null quote.

The fork found no drift on three 18-decimal tokens: LADYS and BOBO on V2, PEPE on V3, at blocks 17216118, 17242594 and 17065792. **No low-decimal token was tested on the fork.** Prove the low-decimal arithmetic in 24-17's own real-path tests, not from this fork run. Option 2, a low-decimal fork run before 24-17, was not chosen.

## Limits relied on (AUD-BUY-016, AUD-ANTIRUG-025, AUD-TX-028)

No earlier agent's hand-off records reliance on any of these three limits, and this continuation did not re-examine them. The Phase 24 fork checks drive contracts on a Hardhat fork through forkKit, not through the bot's per-chain provider graph.

## STATE.md lines this plan changes

- **Blockers/Concerns, "Phase 24 owns the real fork run".** The sentence "Until plan 24-04's operator run, the fork-project halves of the isolation rails are rehearsed only" no longer holds: the run happened, UFV-01..05 passed on a real fork, and AUD-TESTQ-030..035 are closed. The line is updated to say so; nothing else in it is dropped.
- Everything else is added through the state tools. Every existing line is kept.

## User Setup Required

None now. The archive RPC URL stays in the operator's shell only.

## Next Phase Readiness

The fork answers that D-14, D-28, D-30, D-34, D-40, D-42 and AUD-BUY-033 depend on are recorded, and every contradiction is ruled. The dependent fix plans (24-16 for D-28, 24-17 for D-30, and the D-14, D-34, D-40 and D-42 fix plans) may start. The D-34 V3 half remains unexercised (see above).

---
*Phase: 24-capital-safety-fixes*
*Completed: 2026-11-15*

## Self-Check: PASSED

All eight key created files exist, and all 17 cited commits are ancestors of HEAD (a698d6c through 28b856d).
