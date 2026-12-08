# 24-31 slice 4 hand-off (D-669 lean run: the EXTRA for AUD-EXIT-034, then CR-23 as AUD-TX-054 and CR-24 as AUD-TX-056 from Task 6)

Executor: sequential, main working tree, Node 22.16.0. Base d680a2cb (the orchestrator's lean slice 4-6 notes). No STOP. No new finding beyond the two the task names. Nothing the bot buys or sells changed: no change to sell calldata, floor, slippage, quote or size. No change under test/rails/**, test/unit/rails/** or test/realpath/harness/**.

## Commits (d680a2cb..)

- 6e809131 test(24-31): AUD-EXIT-034's snipe launches while the exit's last private attempt is out (EXTRA; Pinned-by)
- 38ea645b test(24-31): AUD-TX-054 RED (registered: S1, OD-54 / D-04, phase24 addition wave D, ESC-TX-06; triage confirmed)
- eab440b7 behavior(24-31): consumed-nonce attribution bounded by PUBLIC_TX_WAIT_MS (Fixes: AUD-TX-054; carries the fixedBug conversion)
- 36bb011c docs(24-31): record AUD-TX-054 fixed
- 2ea802c6 test(24-31): AUD-TX-056 RED (registered: S1, OD-54 / D-57, phase24 addition wave D, added to ESC-TX-06; triage confirmed)
- 5288c95f behavior(24-31): a Flashbots takeover attempt writes its lender hashes with its hash and nonce (Fixes: AUD-TX-056; carries the fixedBug conversion)
- cde6ec3f docs(24-31): record AUD-TX-056 fixed
- this hand-off: docs(24-31)

## EXTRA (AUD-EXIT-034, finishes CR-22)

B launches once the exit's second (last) private sell bundle is sent (`privateSells() === 2`, asserting exit.private.not-landed not yet logged), as bcd6c462 did for AUD-EXIT-042. The either-branch is gone; one deterministic set: B's mined buy at the attempt's nonce, outcome reason 'nonce-used-by-other', outcome.hash = B's mined buy, fallback.tx.nonce = B's nonce + 1. Measured branch: buy-first (those assertions pass, 1/1). fixedBug claim and correct values unchanged. B's buy takes the freed nonce under D-625: no STOP.

## Findings fixed

- AUD-TX-054 (CR-23; S1 LOSS; OD-54 / D-04), fixed in eab440b784c3f845d16f467561152f4f9f30537a. settleUnderLock records `consumedSeenAt` at the first check that sees latest > nonce; past `consumedSeenAt + PUBLIC_TX_WAIT_MS` (boundMs, no new key) it returns `{ kind: 'nonce-consumed', hash: null, receipt: null }`, logging tx.settle.nonce-consumed with `attribution: 'incomplete'` and `consumedForMs`, checked before the head read and again after the pass, whatever the head read or pass returned. findConsumer takes the deadline, checks it before each block read (pass ends incomplete with `deadlineHit`), still `continue`s past a failed read. MAX_EMPTY_SCANS unchanged. AUD-TX-042 passes unchanged (`git diff ccac2712..HEAD` on it is empty). Claims: (a) failed-block-read-holds-lock (start-block read failed, so passes read 257 blocks; the consumer's block read fails every pass), (b) failed-head-read-holds-lock; both fixedBug, the settle returns within PUBLIC_TX_WAIT_MS + 2 x RPC_TIMEOUT_MS of the consumer mining and the queued antirug.sell acquisition takes the lock before NONCE_LOCK_PRIORITY_WAIT_MS.
- AUD-TX-056 (CR-24; S1 LOSS; OD-54 / D-57), fixed in 5288c95f784fcf17736299e89f6a4cd3ffa4bece. flashbots.ts signAndSubmit writes `broadcast.lenderHashes = tk !== null ? tk.priorHashes : undefined` in both places it writes signedTxHash/submittedNonce (relay-timeout branch; before the fan-out). Claim fanout-throw-lender-read-landed-not-ours (ETH takeover world of AUD-TX-036/051: sendBundle succeeds, the fan-out for the next target block answers a JSON-RPC error, the lender mines one block later): fixedBug, the guard logs exit.fallback.lost-race, no failsafe.inconclusive, T's one public fallback sell mines at the next nonce. No second sell is signed (D-411): the bundle is past its last target block before the guard's one reconcile.
- Register: two finding files, ESC-TX-06 (new, both IDs), OD-54 findings +054 +056, two phase24 additions rows (wave D), their triage records. AUD-TX-055, -057, -058 (WR-81, WR-74, WR-82) not created (deferred, D-669).

## Decisions and deviations (one line each)

- D-670: both IDs graded S1 (the anti-rug sell is blocked or its fallback skipped mid-rug); S1 requires an escalation record (check.ts --stage triage reported `PENDING escalation_ref`), so ESC-TX-06 records them with D-669's operator words as the response. They are the task's own criticals, not new findings: no STOP.
- D-671: a failed nonce read after the nonce was seen consumed keeps it consumed (the settle never lends or replaces a consumed nonce on a missing read, and the deadline still applies); a nonce read at or below the nonce (a reorg) resets consumedSeenAt. Beyond the task text, no money effect beyond releasing the lock sooner.
- D-672: AUD-TX-056's lender is the fixture's settling deliberate public buy of B, not an approval (the ETH takeover world that exists, fixtures/AUD-TX-036-takeover.ts); the guard path is the same for any lender.
- D-673: bloXroute and passthrough need no code for CR-24's "same rule": their takers never write the handle's hash themselves during a takeover attempt; the shared helper writes it from the SubmitResult together with lenderHashes (reconciliation.ts), and bloXroute's settleOpenNonce skips a takeover nonce.
- D-674: the AUD-TX-054 test starts the settle 300 ms after the send (a gate inside the locked body) so its start-block read gets past ethers' 250 ms request cache from the broadcast's own block-number read and reaches the node; the consumer's block fault matches by the last callLog entry's params (no harness change).
- D-675: the first unit+integration run had 1 failure: test/unit/commitTaxonomyGate.test.ts, its self-test child hit its 240 s spawnSync limit (ETIMEDOUT) under the full parallel load. Cause: load timing; alone it passes in 65 s (35 s when its limits were set, 2026-11-12); nothing in this slice touches git, scripts/ or that test. It passed in runs 2 and 3.
- D-676: run 2's one failure was test/unit/mevStrategies/waitPastTargetBlock.test.ts "returns bound when every read fails within the bound" (1 read, expected more than 1): a real-timer 30 ms bound with 5 ms polls, so a stall over 30 ms under the full parallel load leaves one read. Untouched code (waitForHead, flashbots.ts:59-76); 7/7 alone three times; passed in run 3. Not registered (a test-timing margin, no product behaviour); the orchestrator may want to widen that bound in a later phase.

## Tests run (0 unhandled errors in every run)

- EXTRA: AUD-EXIT-034 1/1.
- AUD-TX-054 RED 2/2 knownBug; fixed: AUD-TX-054 + AUD-TX-042 + test/realpath/txSettle.test.ts 3 files, 21/21.
- AUD-TX-056 RED 1/1 knownBug; fixed 1/1.
- check-signing-census: 27 sites (locked 15, unlocked 12, unknown 0), 0 problems.
- tsc: tsconfig.json, tsconfig.bot.json, dashboard/tsconfig.json clean.
- check-commit-taxonomy: 0 violations, RESULT PASS. check-realpath-mocks: 0 violations (407 files).
- check.ts --stage triage: RESULT PASS fail=0 pending=0 after each registration and fix.
- unit + integration run 1: 165 files, 1521 tests, 1 failed (commitTaxonomyGate, D-675), 0 unhandled. Run 2: 1 failed (waitPastTargetBlock, D-676; commitTaxonomyGate passed), 0 unhandled. Run 3: 165 files, 1521/1521 passed, 0 unhandled.

## For slice 5

- Final HEAD: this hand-off's docs(24-31) commit.
- Next: CR-19 (AUD-BUY-059), CR-21 (AUD-BUY-061) from Task 9; CR-20 (AUD-DB-042) from Task 10.
- New and converted test files: new test/realpath/triage/AUD-TX-054.test.ts (2 claims), AUD-TX-056.test.ts (1 claim), all fixedBug; changed AUD-EXIT-034.test.ts (setup and detail checks).
- Sell-path note for Task 22's C-3: no change to sell calldata, floor, slippage or quote. Timing only: a settle whose consumed nonce cannot be attributed releases the wallet lock PUBLIC_TX_WAIT_MS after first seeing it consumed (nonce-consumed, null hash) instead of never; an ETH anti-rug takeover whose fan-out throws now reaches its public fallback on the next nonce instead of skipping it.
- New log fields: tx.settle.nonce-consumed `attribution: 'incomplete'`, `consumedForMs`; tx.settle.scan-incomplete `deadlineHit`.
- Gate run F: 2 more realpath files (AUD-TX-054, AUD-TX-056).
- Disposition ledger not edited (close-out): CR-23 fixed | AUD-TX-054 (fix eab440b7); CR-24 fixed | AUD-TX-056 (fix 5288c95f).
