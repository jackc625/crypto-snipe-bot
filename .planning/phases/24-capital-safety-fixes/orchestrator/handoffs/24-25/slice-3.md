# 24-25 slice 3 hand-off (AUD-BUY-058 and the golden-master re-record)

## Result

- Item 1: AUD-BUY-058 is placed on card OD-6 (ruling D-01) and fixed.
  - Placement: od_ref, an `additions` row (wave D, S2) and the ID in OD-6's `findings`.
  - Then a RED test, a fix with fixedBug, and set-triage fixed.
  - `check.ts --stage triage` printed `RESULT PASS stage=triage fail=0 pending=0 warn=0` after each set-triage.
  - `--stage phase24` ran once, after the placement, before the fix: `fail=67`. That is slice 2's 66 open findings plus AUD-BUY-058, which was then confirmed and not yet fixed.
- Item 2: all 21 failing golden-master recordings are re-recorded in one behavior commit.
  - Every changed line is attributed to a register fix (table below). No line changes what is bought or sold, its price, size, gas or route.
  - One timing change touches a sell: the anti-rug exit in flashbots-v3-anti-rug runs 10 ms (one harness step) earlier. A bisect attributes it to AUD-ANTIRUG-031, so there is no STOP.
  - `check:commits`: RESULT PASS (0 violations).
  - The scenarios run alone: 22/22.
- No new finding, no STOP.

## Commits

- 3fae948f docs(24-25): place AUD-BUY-058 on card OD-6 (D-01), a phase 24 population addition (wave D, S2)
- 91a890dc test(24-25): AUD-BUY-058 RED, a factory eth_subscribe the node refuses, or that a shutdown cancels before the node got it, rejects unhandled inside ethers (with set-triage confirmed)
- ec2f6742 test(24-25): AUD-BUY-058 RED claims judge the listener's own report (a refusal logged and alerted, no listening line) instead of the owner's ws.attach.failed, so the attach need not wait for the node
- 84bf4105 behavior(24-25): the WebSocket DEX listener sends its factory eth_subscribe itself and handles every answer, so a refused or cancelled subscription is logged and alerted instead of rejecting unhandled, and the listener says it listens only once the node acknowledged it (Fixes: AUD-BUY-058)
- 74a5ecc2 test(24-25): the boot pin reads the DEX listeners' listening lines after the node acknowledged their subscriptions, and the Stop/Start pin no longer expects Stop to remove provider listeners
- 10e76e4f docs(24-25): AUD-BUY-058 triage fixed (fix 84bf4105)
- 2cfdb064 test(24-25): the reserve-below and -at scenarios pin the fail-clean attempts as the signed count (0) and keep AUD-BUY-037's sentinel on the message and the stats pointer
- faffec27 behavior(24-25): re-record the 21 golden-master scenarios that the 24-24 anti-rug fixes and AUD-BUY-057 changed (cites AUD-ANTIRUG-031, -032, -033 and AUD-BUY-057; Pinned-by the four scenario files)
- (this file) docs(24-25)

## Findings fixed

- **AUD-BUY-058 (S2, STRAND), fix 84bf4105.**
  - New `watchFactoryEvents` in src/bot.ts replaces `factory.on/off` in `dexWsSubscriber` on a WebSocket provider.
  - It sends the factory eth_subscribe itself, with the same filter shape ethers sent, and handles every answer.
  - The answer is not awaited by the attach. It is bounded by `withinRpcTimeout` (RPC_TIMEOUT_MS):
    - acknowledged: `_register`, the log is parsed with the factory Interface, the V2/V3 handlers run as before (same arguments, `{ log }` for V3), then the listening (or reconnect re-subscribed) line and the reconnect alert;
    - refused or timed out on a live socket: `dex.ws.subscribe-failed` (error) and one `*[DEX NOT LISTENING]*` alert per refusal; the error text is escaped;
    - a late id, or an id for a listener already stopped, is unsubscribed;
    - a destroyed socket is dropped quietly.
  - The stop function never rejects (its eth_unsubscribe is not awaited).
  - A stub provider without the socket internals still goes through Contract.on/off, both awaited by the owner, which logs either failure.
  - `withinRpcTimeout` moved from src/anti-rug/detector.ts to src/utils/boundedRequest.ts (exported, same code). The detector imports it.

## Golden-master classification (item 2)

Attribution was measured. flashbots-v3-anti-rug was re-recorded in a temporary git worktree (node_modules junctioned, removed afterwards) at four commits:

| Commit | 1 ms shift and -10 ms rug path | antirug.coverage.proven | checkpoint 21000004 |
|---|---|---|---|
| dd4d3f14 | no | no | no |
| 542545cc | no | no | yes |
| 69b7977a | yes | no | yes |
| abf49c63 | yes | yes | yes |

Its recording at 31af3fb3 (end of 24-24) is byte-identical to the new one. Line kinds were read by an LCS diff that ignores `at`, and every `at` change was checked.

| Recording | Changed lines | Explaining ID |
|---|---|---|
| bloxroute-full-sell, bloxroute-v2-buy, bloxroute-v3-buy, public-full-sell, public-v2-buy, public-v3-buy, fee-gas-eth-v2, fee-gas-eth-v2-legacy, fee-gas-eth-v2-reserve-above, flashbots-v2-{anti-rug, partial, stop-loss, trailing, urgency}, flashbots-v3-{partial, stop-loss, trailing, urgency} (18) | `antirug.listener.subscribed` and every later line uniformly +1 ms (5 to 15 lines each, no other `at` change) | AUD-ANTIRUG-031 (69b7977a) |
| same 18, plus flashbots-v3-anti-rug | one added `antirug.coverage.proven` line right after the first backfill's chain_state write | AUD-ANTIRUG-032 (abf49c63) |
| flashbots-v3-anti-rug | +1 ms from `antirug.listener.subscribed` (15 lines) | AUD-ANTIRUG-031 |
| flashbots-v3-anti-rug | from `antirug.v3-burn-collect-paired` on, 30 lines 10 ms earlier, including `antirug.exit.dispatch`, the exit bundle and the close. The same events, values and order. | AUD-ANTIRUG-031: present at 69b7977a, absent at 542545cc. The rug logs now reach the detector through its own subscription handler, not ethers' listener; this mechanism is inferred, the attribution is measured. |
| flashbots-v3-anti-rug | the chain_state write at 1767225660000: `last_seen_block` 21000004, was 21000005. The confirm gate armed for trigger block 21000005 holds the checkpoint below it. | AUD-ANTIRUG-033 (542545cc) |
| fee-gas-eth-v2-reserve-below, fee-gas-eth-v2-reserve-at | `buy.snipe.fail-clean` `attempts` 0, was 4. Nothing else changed. | AUD-BUY-057 (26c639f0) |

- risk-gate-refused is unchanged.
- AUD-BUY-050 and AUD-BUY-058 change no recorded line: the scenarios record no DEX listener line or subscription call.

## For the next slice

- New in src/bot.ts: `watchFactoryEvents(ctx, dex, provider, abi, eventName, onEvent, onSubscribed)` and the interface `FactorySocketProvider`.
- `dexWsSubscriber`'s attach no longer awaits the node, and its local `listener` is gone. `startDexListener` and `owner.register` resolve as fast as before.
- New export `withinRpcTimeout` in src/utils/boundedRequest.ts.
- Log-timing changes a test may read:
  - "Listening for PairCreated/V3 PoolCreated events via WebSocket" and "WebSocket reconnected, re-subscribed to ..." (and its alert) come once the node answers the eth_subscribe. After a boot they come after the boot's own lines.
  - The DEX listeners hold no ethers provider listener now: `provider.listenerCount()` no longer counts them.
- AUD-BUY-037 (S4, confirmed, not in 24-25) is partly changed by AUD-BUY-057's fix. The fail-clean `attempts` is now the signed count, but the fixed message text and the stats pointer remain. Its sentinel in riskAndFees.test.ts now checks only those two.
- `check:recordings-compared` needs a full realpath run and was not run (D-120 forbids the full suite). The orchestrator's next full run should pass it.

## Decisions

- D-368: AUD-BUY-058 goes on OD-6 (D-01), like its sibling AUD-BUY-054 (IN-04), with the 24-22 Task 2 field shape. The recommendation text is left as registered.
- D-369: the attach does not await the node's answer to the factory eth_subscribe. The answer is handled asynchronously, bounded by RPC_TIMEOUT_MS. The first version awaited it, as `watchPoolMints` does. It held `startDexListener`, the boot and the owner's queue until the node answered, so every test that awaits `startDexListener` under fake timers hung (harness AC-01 timed out, about 45 call sites). It would also have held every re-attach for up to RPC_TIMEOUT_MS behind a silent node. The owner's own `subscribeHeads` has the same non-blocking shape.
- D-370: because of D-369, the RED claims were rewritten in ec2f6742, before the fix and measured on the unfixed code. They now judge the listener's own report: claim 1 `subscribeFailed` and `alerted` (was the owner's `ws.attach.failed`); claim 2 `listening: false` (was `ws.attach.failed`). The unhandled-rejection counts (2 and 1) are unchanged.
- D-371: a refused or unanswered factory subscription is logged and alerted, not retried until the next reconnect. The owner re-attaches every active subscriber on a new connection. This is a missed launch, not a capital effect, and is not registered as a finding.
- D-372: the listening line and the reconnect alert move to the acknowledgement, so they are true when logged.
- D-373: `withinRpcTimeout` is shared from boundedRequest.ts and not duplicated in bot.ts.
- D-374: the AUD-BUY-037 sentinel in riskAndFees.test.ts dropped its `attempts === 4` condition and pins `attempts` 0 (AUD-BUY-057), in its own test commit before the re-record. The sentinel threw "AUD-BUY-037 looks fixed" during the update run although 037's text is unchanged.
- D-375: the re-record commit names the four scenario files with Pinned-by: (it fixes no finding) and cites each explaining ID in its body. No Ratifies: was needed, because no earlier commit changed a recording under a wrong type.

## Deviations

- [Rule 1] Pins encoding the old ethers-listener behaviour were updated in 74a5ecc2. No claim changed.
  - boot.test.ts: LISTENER_LINES is now only 'Chain listeners started'. The new LISTENING_LINES are checked after the subscription traffic settles, each after the first DEX eth_subscribe. The watchdog is compared with 'Chain listeners started'.
  - wsOwner.test.ts AC-42 c/d: after Stop, `listeners` equals the baseline (was baseline - 3).
- [Rule 1] riskAndFees.test.ts sentinel (D-374), 2cfdb064.
- The first `recordings:update` run of test/realpath/scenarios wrote 19 recordings. The two reserve scenarios failed on the AUD-BUY-037 sentinel; after 2cfdb064 a second run (riskAndFees.test.ts only) wrote them. The guard reported no violation both times.
- The root-pin guard ran from a scratchpad copy (scratchpad/pin.sh): the same commands, its comment lines dropped and a final `echo PIN OK` added. It ran before the first edit and before every commit, and printed PIN OK each time.
- A debugging pins run (the first, awaiting version) was stopped by killing its two Vitest processes. Its failures were that version's hangs (D-369).
- git checkout of single files was used to measure the RED rewrite on the unfixed code; the work in progress was kept in scratchpad copies. No stash.

## New and converted test files

- New: test/realpath/triage/AUD-BUY-058.test.ts. Claims refused-factory-subscribe-unhandled and destroyed-before-answer-unhandled, both fixedBug, with `// closes-finding: AUD-BUY-058` directly inside each `it`.
- Updated pins: test/realpath/ordering/boot.test.ts, test/realpath/wsOwner.test.ts, test/realpath/scenarios/riskAndFees.test.ts.

## Tests run

- AUD-BUY-058 RED, both versions: 2 tests, knownBug matched; each claim alone and together.
  - Rejections seen: claim 1, ethers' "could not coalesce error (subscription limit reached)" twice; claim 2, "provider destroyed; cancelled request (operation=eth_subscribe)".
  - Green after the fix: 2/2, 0 unhandled, and no PromiseRejectionHandledWarning (the RED runs printed one).
- AUD-BUY-058 plus harness.test (final version): 2 files, 56 tests, 0 failed.
- Pins after the fix (realpath):
  - boot, AUD-BUY-050, -054, -058, wsOwner, globalRejection, buyClaim, AUD-ANTIRUG-001, -031, AUD-API-002, sameBlock, AUD-BUY-042, -008, -005, AUD-ANTIRUG-025, AUD-BUY-011, harnessRestart: 17 files, 80 tests, 3 failed. All three were old-behaviour pin details, fixed in 74a5ecc2; boot plus wsOwner then gave 2 files, 17 tests, 0 failed.
  - AUD-ANTIRUG-002, -018, factoryRescan, harnessCapture, nonceLock, AUD-BUY-001, -027, AUD-API-015, AUD-ANTIRUG-028: 9 files, 78 tests, 0 failed.
- typecheck: tsconfig.json, tsconfig.bot.json and tsconfig.fork24.json are clean. check-realpath-mocks: 0 violations. check:commits: RESULT PASS.
- Unit+integration once: 166 files, 1521 tests, 0 failed, 0 unhandled, exit 0. The only error-level JSON lines are the known `No "selectPendingDryRunEvents" export` (9 lines), as in slice 2.
- Last, test/realpath/scenarios alone, with no other Vitest run: 4 files, 22 tests, 0 failed, 0 unhandled.
