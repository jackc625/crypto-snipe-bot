# 24-31 slice 6 hand-off (D-669 lean run: CR-25 as AUD-ANTIRUG-039 and CR-26 as AUD-ANTIRUG-040 from Task 13, CR-28 as AUD-SCRIPTS-021 from Task 21)

Executor: sequential, main working tree, Node 22.16.0. Base d0d857f3 (slice 5's hand-off). No STOP. No new finding beyond the three the tasks name. What the bot buys and sells is unchanged; anti-rug acts on rugs it dropped before (retries within real blocks, as CR-25 and CR-26 say). No change under test/rails/**, test/unit/rails/** or test/realpath/harness/**. WR-83, WR-100 and IN-88 not done (deferred, D-669): AUD-ANTIRUG-041 and AUD-SCRIPTS-022 not created.

## Commits (d0d857f3..)

- e6abbfa3 test(24-31): AUD-ANTIRUG-039 RED (registered: S1, OD-47 / D-40, phase24 addition wave D, ESC-ANTIRUG-07; triage confirmed)
- 4e87a768 behavior(24-31): a rug event stays open while an evaluation of it runs; a late unknown reopens a closed-safe event (Fixes: AUD-ANTIRUG-039; carries the fixedBug conversion)
- 257a5c39 docs(24-31): record AUD-ANTIRUG-039 fixed
- 20786502 test(24-31): AUD-ANTIRUG-040 RED (registered: S1, OD-47 / D-40, phase24 addition wave D, ESC-ANTIRUG-08; triage confirmed)
- a11daff4 behavior(24-31): backfill and HTTP-poll chunk ends no longer count toward the rug event retry window (Fixes: AUD-ANTIRUG-040; carries the fixedBug conversion)
- b9c0ca20 docs(24-31): record AUD-ANTIRUG-040 fixed
- 2c56e19a test(24-31): the signing census exports gateOnRoot, writeFixture and baseGateFiles (no behavior change)
- 8eab7b3b test(24-31): AUD-SCRIPTS-021 RED (registered: S2, OD-75 / D-120, phase24 addition wave D; triage confirmed)
- 7730c155 behavior(24-31): the signing census ties both halves of the (chain, wallet) lock key and refuses a string-literal chain (Fixes: AUD-SCRIPTS-021; carries the fixedBug conversion)
- a904303e docs(24-31): record AUD-SCRIPTS-021 fixed
- this hand-off: docs(24-31)

## Findings fixed

- AUD-ANTIRUG-039 (CR-25; S1 LOSS; OD-47 / D-40), fixed in 4e87a768cd794e9099d86595fe9a404cec274b82. RugEventState.evaluating counts evaluations in flight: dispatchEvent around the evaluator call, and the V3 grace-timeout evaluation (now also markInFlight at the Burn's block; its event state is found from the handle through a WeakMap). closeCompleteRugEvents skips an event with evaluating above 0. markUnknown reopens a closed-safe event and creates the retry.
- AUD-ANTIRUG-040 (CR-26; S1 LOSS; OD-47 / D-40), fixed in a11daff42c8f39da418d422e73c50828dcdaa795. closeCompleteRugEvents(ctx, block, { replay: true }) from runBackfill's and the HTTP poller's chunk closes; retryRugEvent in replay mode closes a verdict-reached event and may start an owed rerun, but never increments blocksSeen, never exhausts and never moves lastBlock. Only the ticker's real heads count.
- AUD-SCRIPTS-021 (CR-28; S2 none; OD-75 / D-120), fixed in 7730c155cdd92d2094853f5ae6e60147aca3e6dc. Pair carries the lock's chain (c) beside its key (k); a pair is tied when k = signer.address and c = X.chain.name for signer X.<name>; bare signers and chains are carried up and compared where the callers bind both; a string-literal chain is refused; anything else reads "the lock's chain ... is not traceable to the signer's context". Header Lock key paragraph updated. Self-test: fixtures name their context's chain (botCtx, otherCtx, c.chain.name, owner.chain.name), three new analysis cases (wrong-chain-literal, wrong-chain-ctx unknown with a reasonMatch on the stated cause; chain-ctx-match locked), Expect.reasonMatch added; test/unit/signingCensusGate.test.ts ANALYSIS_CASES 59 -> 62. Real census: 27 sites (locked 15, unlocked 12, unknown 0), floor 24, 0 problems.
- Register: three finding files; ESC-ANTIRUG-07 (039) and ESC-ANTIRUG-08 (040), new; OD-47 findings +039 +040; OD-75 findings +021; three phase24 additions rows (wave D); their triage records.

## Decisions and deviations (one line each)

- D-685: grades: AUD-ANTIRUG-039 and -040 S1 LOSS (the effect of AUD-ANTIRUG-029, S1), each with an escalation record carrying D-669's words as in D-670; AUD-SCRIPTS-021 S2 none (a gate tool, as AUD-SCRIPTS-011/-012), no escalation record.
- D-686: the AUD-ANTIRUG-039 test installs the rug-event ticker first with a 1 percent pull (a safe event; the ticker stays while handled events are kept). With a fresh ticker the case does not open: ethers batches the ticker's bootstrap eth_blockNumber with the held getReserves in one HTTP batch, and its timer poll then takes the bootstrap branch without rescheduling, so N+1 reaches the ticker only after the timeout. A bot that has seen any event of its positions has a running ticker, as in the review's scenario.
- D-687: the AUD-ANTIRUG-040 test keeps every getReserves read of the pair failing while the resume runs (the review's back-to-back 429s) and answering after: with one failure the first chunk close's rerun succeeds at once and the window never runs out. Before the RED commit I checked with the fix applied (then reverted) that the claim's correct side is reached (dispatched despite the exit monitor's resume).
- D-688: replay mode may start an owed rerun at each chunk close (at most one in flight), as the task's fix says; no count, so more retry reads during a long failing backfill, no money effect.
- D-689: the literal-chain allow-list the task mentions is not built: no site in src/ or scripts/ uses a literal chain, so every literal is refused (stricter; a future single-chain script would pass its context's chain.name or extend the gate then). Gate tool only, no money effect.
- D-690: the census exports (2c56e19a) are three export keywords in their own test(24-31) commit, so the RED test could run the real gate in-process; no behavior change.
- D-691: the AUD-SCRIPTS-021 test identifies its two sites by line (the census names an arrow callback's site `<arrow passed to withNonceLock>`, not the outer function).

## Tests run (0 unhandled errors in every run)

- AUD-ANTIRUG-039 RED 1/1 knownBug; fixed 1/1.
- AUD-ANTIRUG-040 RED 1/1 knownBug; fixed 1/1.
- AUD-SCRIPTS-021 RED 1/1 knownBug; fixed 1/1. scripts/check-signing-census.ts --self-test: SELF-TEST PASS 102 of 102 (62 analysis + 40 gate); test/unit/signingCensusGate.test.ts 1/1; census over the repo 0 problems.
- check.ts --stage triage: RESULT PASS fail=0 pending=0 after each registration and fix.
- tsc: tsconfig.json, tsconfig.bot.json, dashboard/tsconfig.json clean.
- check-commit-taxonomy: 0 violations, RESULT PASS. check-realpath-mocks: 0 violations (415 files, the 3 new and the census script they reach included).
- unit + integration, run once: 165 files, 1521/1521 passed, 0 failed, 0 unhandled. The rails deny counts (udp 2, dns 2, net 16) match slice 5's run: they are the rails self-tests. No flaky re-run needed.

## For the close-out

- Final HEAD: this hand-off's docs(24-31) commit.
- New test files: test/realpath/triage/AUD-ANTIRUG-039.test.ts, AUD-ANTIRUG-040.test.ts, AUD-SCRIPTS-021.test.ts (1 claim each, all fixedBug). Changed existing test: test/unit/signingCensusGate.test.ts (ANALYSIS_CASES 62).
- Gate run F: 3 more realpath files. Not run here (close-out): AUD-ANTIRUG-029, -030, -031, -034, -038 and the other anti-rug triage files that drive closeCompleteRugEvents, retryRugEvent or the V3 grace timeout.
- Sell-path note for Task 22's C-3: no change to sell calldata, floor, slippage, quote or size. Anti-rug: an event is not closed while its evaluation runs and a late unknown reopens it (CR-25); replayed chunk ends do not use up the retry window (CR-26). Census: the chain half of the lock key is checked (CR-28).
- Disposition ledger not edited (close-out): CR-25 fixed | AUD-ANTIRUG-039 (fix 4e87a768); CR-26 fixed | AUD-ANTIRUG-040 (fix a11daff4); CR-28 fixed | AUD-SCRIPTS-021 (fix 7730c155); WR-83, WR-100, IN-88 deferred | Phase 29 (D-669).
