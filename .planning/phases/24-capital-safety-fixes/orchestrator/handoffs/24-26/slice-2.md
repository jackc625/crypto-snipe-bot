# 24-26 slice 2 hand-off (Task 2): done, no STOP

Task 2 is complete: AUD-TX-037 (CR-15, D-257) and AUD-TX-044 (IN-20) are fixed. The bloXroute S1 from slice 1
(draft AUD-TX-050) was not touched: it is still with the operator.

## Commits (fdecb685..)

- e55dca62 test(24-26): AUD-TX-037 RED (and its triage `confirmed`)
- 3c177a94 test(24-26): AUD-TX-044 RED (and its triage `confirmed`)
- c34239c9 behavior(24-26): release clears the holder first and creates the run hold inside a try (Fixes: AUD-TX-044)
- 1b9949ec docs(24-26): AUD-TX-044 triage fixed
- 248eab01 behavior(24-26): one wallet lock per chain, every lock call names its chain (Fixes: AUD-TX-037)
- 10c854e4 docs(24-26): AUD-TX-037 triage fixed

## Findings fixed

AUD-TX-044 (IN-20) and AUD-TX-037 (CR-15). Triage RESULT PASS after each.

## What the next slice needs

- New signatures in src/utils/nonceAuthority.ts. The chain is always the first argument: the ChainContext's
  `chain.name`, any case.
  - `withNonceLock(chain, walletAddress, op, opts)`
  - `currentNonceLockScope(chain, walletAddress)`
  - `nonceLockHolderOp(chain, walletAddress)`
  - `markWalletStuck(chain, walletAddress, mark)`: the mark no longer takes `chain`.
  - `clearWalletStuck(chain, walletAddress)`
  - In txSettle.ts: `currentTakeover(chain, walletAddress)`.
  - The lock key is `<chain>:<wallet>`, both lowercased.
  - A chain that is not a name of `[A-Za-z0-9_-]+` throws, an unset chain included.
- `getStuckWallets()` still returns one mark per stuck wallet, but now one per chain. Each mark carries `chain`
  and `wallet`. 24-28's WR-38 reads these marks: match on chain and wallet, as emergencyJob.ts
  `blockingMark(chain, wallet)` now does.
- `ReconcileConfig` has a new required field `chain`, which `buildReconcileConfig` fills from `chain.name`. A
  test that builds a config by hand must set it, or its lock scope reads null.
- The lock's log records carry `chain` and `wallet` as separate fields. Its log messages and alert texts name
  the key `<chain>:<wallet>`.
- `NonceLockError` gains `chain`, which is null when the code that raised it did not name one.
- `NonceTakeoverGrant` gains `chain`.
- A unit mock of withNonceLock must take `(chain, addr, op)`.
- The census (scripts/check-signing-census.ts) reads the lock's key at argument 1 and its op at argument 2
  (`LOCK_KEY_ARG`, `LOCK_OP_ARG`).
  - Result: 0 problems, 28 signing sites (locked 16, unlocked 12).
  - All 12 unlocked sites are in scripts/ (addLiquidity, deploySepoliaTest), so there are 0 unlocked src/ sites.
  - recover-sell-ladys: 4 sites excluded.

## Decisions and deviations

- D-394: AUD-TX-037's RED queued the chain-B op with the only lock signature that existed then, which had no
  chain argument. The fix commit adds `'bsc'` as the new argument and converts the claim to fixedBug. Nothing
  else in the claim changed.
- D-395: The lock's log fields carry the chain and the wallet separately, and its messages name
  `<chain>:<wallet>`. `NonceLockError.chain` and `NonceTakeoverGrant.chain` were added for diagnosis.
- D-396: `lockKey` fails loud on a missing or malformed chain. It never falls back to a lock shared across
  chains.
- D-397: `currentTakeover` also refuses a payload whose chain is not the caller's. This is the review's second
  guard; per-chain keys already make the case impossible.
- D-398: `ReconcileConfig.chain` was added so that `submitWithReconciliation` reads its own chain's lock scope
  (the buy yield and the sell step-aside).
- D-399 (Rule 3): src/api/emergencyJob.ts is not in the plan's file list. It is changed because its holder-op
  read and its stuck-mark read now need the position's chain. The code uses `trade.chain`, which equals
  `ctx.chain.name` (runPosition picks the context by it).
- D-400: IN-20 fix:
  - A run hold that cannot be created is logged at error level (`nonce.lock.run-hold.failed`) and alerted
    (`[NONCE LOCK] Run hold failed`).
  - The lock is then served without the hold, and the op's own result is returned.
  - The hold is still created before the lock is served, so a hold that works still keeps routine waiters out.
- D-401: The census checks only that the lock's wallet key is the signer's address. It does not check that the
  chain argument is the signer's chain, which cannot be decided statically. Its 27 self-test snippets and its
  two fixture locks use the new form.
- D-402: Two golden-master recordings were re-recorded: flashbots-v2-anti-rug and flashbots-v3-anti-rug. Each
  has 2 changed lines, `nonce.lock.run-hold` and `.ended`. Both are explained by AUD-TX-037: a `chain` field was
  added before `wallet`, and the message names `eth:<wallet>`. No `at` changed, and no other line changed.
- D-403: How the test call sites were changed:
  - Sites bound to a scenario pass `sc.ctx.chain.name` (or the fork test's `ctx.chain.name`).
  - Lock-only cases with a random wallet pass `'eth'`. Every scenario in those files is on ETH.
  - antiRugReason.test.ts now also asserts the chain argument.
  - The fork test was edited but not run, because the fork project needs a fork RPC.
- Plan drift: the plan's site counts were bot.ts 5, exitEngine.ts 12, privateApproval.ts 2, detector.ts 1 and
  txSettle.ts 1. At HEAD the counts are different:
  - bot.ts: 3 lock calls.
  - exitEngine.ts: 11 lock calls and 10 currentTakeover calls.
  - privateApproval.ts: 1 lock call, 1 scope call and 1 currentTakeover call.
  - detector.ts: a comment only.
  - txSettle.ts: 1 scope call, 1 currentTakeover call, 1 mark and 3 clears.
  - reconciliation.ts: 2 scope calls (not in the plan's list).
- Seen, not registered (pre-existing, not from this slice): `scripts/red-proof-conversions.ts --check-manifest`
  prints MANIFEST-FAIL `find-not-once` on its row `buy-submit-outside-lock`. The src/bot.ts text that row
  searches for has not existed since the D-12 intent insert, so the bug predates this slice's lock change. This
  is the Phase 23 RED-proof tool and has no effect on the bot.

## New and converted test files

- New: test/realpath/triage/AUD-TX-037.test.ts and AUD-TX-044.test.ts. Each was converted to fixedBug, with a
  `// closes-finding:` comment, in its fix commit.
- Changed for the new signature only (no claim weakened):
  - test/realpath/nonceLock.test.ts
  - test/realpath/txSettle.test.ts
  - test/realpath/strategyOnSigned.test.ts
  - triage AUD-BUY-007, -011, -045; AUD-EXIT-007, -014; AUD-TX-001, -003, -006, -010, -016, -019, -021, -027,
    -032, -048
  - fixtures AUD-API-004-emergency.ts and AUD-TX-002-lock.ts
  - test/fork/phase24/production-sell-replay.fork.test.ts
  - test/integration/api/health.test.ts
  - unit: utils/nonceAuthority, bot/buyNonceLock, exitEngine/sellNonceLock, exitEngine/exitWorker,
    exitEngine/exitInclusionLadder, exitEngine/antiRugReason, exitEngine/failedExitBalanceTruth,
    exitEngineSell, mevStrategies/inclusionReconciliation

## Tests run

- check-realpath-mocks before each RED: 0 violations (284 files, then 285).
- REDs: AUD-TX-037 1/1 and AUD-TX-044 1/1 (knownBug observed).
- After the IN-20 fix: AUD-TX-044 1/1.
- After the CR-15 fix:
  - AUD-TX-037 and AUD-TX-044: 2/2.
  - The tests that pin the lock: 82/82 in 7 files. They are AUD-TX-002 (which holds AUD-BUY-025 and
    AUD-EXIT-009), AUD-TX-032, AUD-TX-036, AUD-TX-038, AUD-TX-048, txSettle and nonceLock.
  - Unit tests: buyNonceLock, sellNonceLock, nonceAuthority and signingCensusGate: 12/12.
  - Every other realpath file whose lock call I edited, plus AUD-API-004 and AUD-TX-008 (users of the edited
    fixtures): 72/72 in 16 files.
  - 0 failed and 0 unhandled in every run.
- tsc --noEmit (tsconfig.json): exit 0.
- Census: 0 problems (see above).
- test/realpath/scenarios, run alone and last:
  - First run: 20/22. The 2 anti-rug recordings differed and were classified under D-402.
  - After re-recording them: 22/22. The recording guard scanned 158 files and found no violation.
- Unit+integration at the slice end: 166 files, 1521/1521, 0 failed, 0 unhandled.
