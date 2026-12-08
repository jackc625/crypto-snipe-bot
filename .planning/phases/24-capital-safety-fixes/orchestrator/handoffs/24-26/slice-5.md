# 24-26 slice 5 hand-off (Tasks 3-4): 5 of 6 fixed, STOPPED on AUD-TX-039's bloXroute half

Fixed: AUD-TX-042, -041, -047, -040 and -049. Each has a RED, a fix, a fixedBug conversion and a triage
`fixed` record.

AUD-TX-039 is half done:
- RED committed with two claims, triage `confirmed`.
- The passthrough half is fixed and its claim converted.
- The bloXroute half is not fixed. Its claim is still `knownBug` and the finding is not `fixed`. It
  stopped on the card's rule for real alternatives with different money outcomes (below).

No new bug was found.

## STOP: how bloXroute "settles the nonce" after its last relayed attempt (AUD-TX-039, S1)

What happens today, proven by `bloxroute-final-attempt-releases-lock-unsettled`:
- After the last relayed attempt's confirm window, the helper throws (budget-exhausted or ceiling-hit).
  The caller releases the lock. The relayed transaction can still land at nonce N.
- A buy: the next op of the wallet signs on N.
- A sell: the exit's no-double-sell guard window (45 s) runs with the lock free, before the public
  fallback's own acquisition (src/exitEngine.ts: submitPrivateSell's acquisition, then the guard, then
  the fallback's acquisition). Any op can take N in that gap.

D-04 says the lock is kept "until the nonce is confirmed used or replaced". The plan says only "bloXroute
settles the nonce before the helper throws on the final attempt". The ways to do that give different
money outcomes:

(a) Cancel on the same nonce (recommended).
- After the last window the helper, still holding the lock, sends a public 0-value transfer to the
  wallet itself on N. Its gas price is the replacement bump over the last relayed bid, under the leg's
  ceiling. It settles through settleUnderLock (the D-05 ladder: replaced if unmined, stuck mark and
  alert if the ceiling blocks).
- If our relayed transaction mines first, it is reported as landed, not failed.
- Money:
  - Each exhausted private send costs one 21,000-gas transfer (on BSC at 3 gwei, about 0.00006 BNB).
  - A failed private buy never turns into a public buy.
  - A sell's public fallback follows on N+1, about one BSC block (3 s) later than today.
  - The no-double-sell guard then always reads a decided nonce.

(b) Re-send the same transaction publicly on N.
- Same mechanism as (a), but with the same buy or sell calldata instead of a transfer.
- Money:
  - A sell goes out at once inside the private acquisition, with no gap (fastest exit).
  - A private buy that failed becomes a public buy: open to sandwiching, at whatever price it gets.
    That changes what the bot buys.
  - It also moves the exit's guard, balanceOf and fallback logic inside the private acquisition.

(c) Wait with no time bound for a receipt or a nonce advance.
- Money:
  - No extra transaction.
  - If the relay dropped the transaction, the wallet stays locked until a restart, and an anti-rug
    sell's public fallback never runs (slice 3's D-405 reasoning).

Recommendation: (a). It decides the nonce on every leg, never makes a public buy the operator did not
choose, and costs one small transfer.

The claim is approach-independent: the probe never starts while N is open. So the fix commit converts it
to fixedBug under (a), (b) or (c) and records triage `fixed` with that commit.

## Commits (78ebe17e..ea515352)

- 9caf89d0 test: AUD-TX-042 RED (+ triage confirmed)
- 9aa1b52f behavior: incomplete scan never counted as empty (Fixes: AUD-TX-042)
- ad1984f9 docs: AUD-TX-042 triage fixed
- fffa89be test: AUD-TX-041 RED
- e604ea6a behavior: replacement broadcast failure handled (Fixes: AUD-TX-041)
- 37555bb3 docs: AUD-TX-041 triage fixed
- 6a069ecd test: AUD-TX-047 RED
- c7e27299 behavior: a taker's unchanged re-send is our mined outcome (Fixes: AUD-TX-047)
- 6521dbd9 docs: AUD-TX-047 triage fixed
- 58fdf11b test: AUD-TX-040 RED
- 3889f414 behavior: dead Flashbots taker hash stops blocking the ladder (Fixes: AUD-TX-040)
- eb6e8939 docs: AUD-TX-040 triage fixed
- 352f8aed test: AUD-TX-049 RED (two claims)
- 06a42b80 behavior: bloXroute chainId from the provider; public tip clamped (Fixes: AUD-TX-049)
- 0981cb42 docs: AUD-TX-049 triage fixed
- f3e43fe0 test: AUD-TX-039 RED (two claims; triage confirmed)
- 408d9685 behavior: passthrough signs first and settles a timed-out broadcast (Pinned-by:
  AUD-TX-039.test.ts; the passthrough half only)
- 52768a3b test: the gasMultiplier passthrough unit cases read the signed transaction
- ea515352 test: passthrough mock wallets sign then broadcast (test/helpers/passthroughWallet.ts)

## What the next slice needs

- txSettle.ts:
  - `findConsumer` returns found / none / incomplete. New op `tx.settle.scan-incomplete`.
  - `sendReplacement` dedupes hashes. A failed broadcast logs `tx.replace.broadcast-failed` (error) and
    alerts `[TX REPLACEMENT NOT BROADCAST]` once per 10 x the bound. It also raises `lastBid` to the
    failed bid and sets `blocked`, so a replacement is retried every check.
  - A taker hash that mined with our target, calldata and value is reported `mined` (replaced) and
    alerted under `tx.takeover.same-transaction`. Every other taker hash is still preempted.
  - `TakeoverPayload.recordSigned` and `TakeoverInput.recordSigned` (types.ts) take an optional
    `lastTargetBlock`. Only flashbots.ts passes it.
  - The never-outbid gate is `takerMayStillLand()`.
- passthrough.ts: every send populates, signs, then broadcasts through `wallet.provider`. There is no
  `wallet.sendTransaction` call left.
  - A broadcast error that may have landed (TIMEOUT, NETWORK_ERROR, SERVER_ERROR, "already known") is
    logged as `passthrough.send.unconfirmed` and settles the signed transaction.
  - The census is now 27 signing sites (locked 15, unlocked 12; it was 28/16). The difference is the
    removed `wallet.sendTransaction` site. 0 problems.
- A unit or integration mock of a passthrough wallet must sign and then broadcast. Use
  `signThenBroadcast` from test/helpers/passthroughWallet.ts, with a valid `to` address and hex data.
- bloxroute.ts reads `(await provider.getNetwork()).chainId`. A unit provider mock needs `getNetwork`.
- `publicFeeOverrides` calls `buildReconcileConfig` for the leg's tip ceiling, so the chain needs its tip
  schedule.

## Decisions and deviations

- D-418 (AUD-TX-040): a Flashbots taker hash keeps blocking the lender's replacements until the head
  passes its last target block. It is never dropped from `takeoverHashes`, so its receipt still reads as
  a preemption. A grant that comes back `unused` is not dropped early either (the review's "drop on
  unused"): the bundle can still land until its last block. Public and bloXroute taker hashes stay
  never-outbid.
- D-419 (AUD-TX-040): in the fixedBug conversion, the lender's replacements are held unmined like its
  first transaction, and they are counted from the dispatch. Reason: the fixed ladder replaces at its
  wait bound, which can come before the base-fee rise, and the drive would have mined that replacement.
  On the RED code no replacement exists, so the added hold changes nothing there. Not re-run on the old
  code (D-120).
- D-420 (AUD-TX-049): the tip claim asserts the cap: the node's 30 gwei tip is held at the 25 gwei
  ceiling (the OVERSPEND).
  - The plan's fix (clamp to the ceiling) cannot make a tip replacement fit when the market tip is at
    or above ceiling / 1.125: the bump over a tip at the ceiling is above it.
  - That case is D-05's ceiling-blocked stuck mark and alert, which now names the right knob.
  - Unblocking it would need a tip below the ceiling, a price change no ruling gives.
- D-421 (AUD-TX-049): the chainId case uses a provider configured as the bot's providers are (static
  network 97) on the scenario's RPC. The harness node is always chain 56, and the relay route does not
  check chainId. No harness change.
- D-422 (AUD-TX-041): the broadcast-failed alert has its own 10 x bound timer, so a ceiling-stuck alert
  never silences it. The stuck mark it sets uses `takeoverBlocked: false`.
- D-423 (AUD-TX-047): a failed transaction read of the taker hash decides nothing that check. The lock is
  kept and the next check reads it again. A status-0 receipt of the same transaction is reported
  `reverted`. Realistic lenders here: approveAtBuy, which handles `mined`. Exit lenders of the same token
  are upgraded (antirug-takeover-due) before they could lend.
- D-424 (AUD-TX-039): one commit fixed the passthrough half only, so it carries `Pinned-by:`, not
  `Fixes:`. The finding stays `confirmed` until the bloXroute half is fixed.
- D-425 (AUD-TX-039): every passthrough send now signs first, not only sends with a hook. The steps and
  RPC calls are the same as wallet.sendTransaction's. `sendStarted` is still set only where it was
  before (a hook or a takeover).
- Rule 3: files outside Task 4's list:
  - src/utils/mevStrategies/types.ts (the recordSigned info type)
  - test/unit/mevStrategies/gasMultiplier.test.ts, inclusionReconciliation.test.ts,
    test/unit/exitEngine/attemptBudget.test.ts, test/integration/mevStrategies.test.ts (mock shape only;
    one test title renamed)
  - the new helper test/helpers/passthroughWallet.ts

## New and converted test files

- New and converted (fixedBug, `// closes-finding:`): test/realpath/triage/AUD-TX-040.test.ts,
  AUD-TX-041.test.ts, AUD-TX-042.test.ts, AUD-TX-047.test.ts, AUD-TX-049.test.ts (2 claims).
- New, partly converted: test/realpath/triage/AUD-TX-039.test.ts.
  - `passthrough-timeout-releases-lock-unsettled`: fixedBug.
  - `bloxroute-final-attempt-releases-lock-unsettled`: knownBug.

## Tests run

- check-realpath-mocks before each RED: 0 violations (288 to 293 files).
- Each RED observed exactly as recorded, and each finding's own file passed after its fix:
  - AUD-TX-042: 1/1
  - AUD-TX-041: 1/1
  - AUD-TX-047: 1/1
  - AUD-TX-040: 1/1
  - AUD-TX-049: 2/2
  - AUD-TX-039: 2/2 (one fixedBug, one knownBug)
- tsc --noEmit (tsconfig.json): exit 0 after each source change.
- Pin runs (realpath; 0 failed, 0 unhandled in each):
  - After -042, -041 and -047: 13 files, 89/89. They were AUD-TX-002, -032, -036, -037, -038, -048,
    -050, -051, txSettle, nonceLock and the 3 new files.
  - After -040: 14 files, 90/90, plus unit nonceAuthority and sellNonceLock 8/8.
  - After the passthrough fix: 19 files, 100/100 (adds strategyOnSigned, AUD-TX-008, -011, -039, -049).
- Unit runs:
  - After the passthrough fix: gasMultiplier failed 4 cases (the old wallet.sendTransaction mock).
    Fixed in 52768a3b.
  - After -049: gasPriceCeiling, gasMultiplier and inclusionReconciliation, plus integration
    mevStrategies and txManager: all green (bloXroute's mock got `getNetwork`).
- Unit+integration:
  - The first run had 10 failures in 3 files, all from passthrough mocks of `wallet.sendTransaction`.
    Fixed in ea515352.
  - Rerun: 166 files, 1521/1521, 0 failed, 0 unhandled.
- `scripts/red-proof-conversions.ts --check-manifest`: MANIFEST-OK, rows 36, files 11, guards 1.
- `npm run check:census`: 0 problems (27 sites, see above).
- test/realpath/scenarios, alone and last: 4 files, 22/22. No recording differed.
- Triage check: RESULT PASS stage=triage fail=0 pending=0 warn=0.
- Seen, not registered (pre-existing): gasMultiplier's passthrough cases log `tx.settle.read-failed`
  (the provider mock has no getBlockNumber), as slice 4 noted.
