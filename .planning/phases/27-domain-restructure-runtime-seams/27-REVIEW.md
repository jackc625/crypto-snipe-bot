---
phase: 27-domain-restructure-runtime-seams
reviewed: 2026-12-20T16:22:00Z
depth: standard
files_reviewed: 91
files_reviewed_list:
  - src/anti-rug/dispatch.ts
  - src/anti-rug/exitTrigger.steps.ts
  - src/anti-rug/signals/confirmGate.steps.ts
  - src/api/helpers/positions.ts
  - src/api/routes/controls.steps.ts
  - src/api/server.ts
  - src/app/main.ts
  - src/app/orchestrator.ts
  - src/app/periodicChecks.ts
  - src/chain/registry.ts
  - src/config/envNumber.ts
  - src/config/envParse.ts
  - src/config/envRead.ts
  - src/config/envSpecs.ts
  - src/config/errors.ts
  - src/config/requiredEnv.ts
  - src/config/schema/antiRug.ts
  - src/config/schema/base.ts
  - src/config/schema/buy.ts
  - src/config/schema/core.ts
  - src/config/schema/dashboard.ts
  - src/config/schema/exit.ts
  - src/config/schema/fields.ts
  - src/config/schema/mev.ts
  - src/config/schema/telegram.ts
  - src/execution/affordabilityGate.ts
  - src/execution/deliberateBuy.steps.publicleg.ts
  - src/execution/deliberateBuy.steps.ts
  - src/execution/deliberateBuy.ts
  - src/execution/deliberateConfirm.ts
  - src/execution/deliberateExecute.ts
  - src/execution/intents.steps.ts
  - src/execution/snipeV2.steps.ts
  - src/execution/snipeV2.ts
  - src/execution/snipeV3.steps.ts
  - src/execution/snipeV3.ts
  - src/execution/submitBuy.ts
  - src/exit/attemptRecord.steps.ts
  - src/exit/attempts.steps.ts
  - src/exit/config.ts
  - src/exit/exitBudget.ts
  - src/exit/exitEngine.ts
  - src/exit/fullSell.steps.approval.ts
  - src/exit/fullSell.steps.fallback.ts
  - src/exit/fullSell.steps.private.ts
  - src/exit/fullSell.steps.record.ts
  - src/exit/fullSell.steps.ts
  - src/exit/fullSell.ts
  - src/exit/liveState.ts
  - src/exit/partialSell.steps.record.ts
  - src/exit/partialSell.steps.sell.ts
  - src/exit/partialSell.steps.ts
  - src/exit/pollStrategy.steps.ts
  - src/exit/pollStrategy.ts
  - src/exit/publicFallbackV2.steps.ts
  - src/exit/publicFallbackV2.ts
  - src/exit/publicFallbackV3.steps.ts
  - src/exit/publicFallbackV3.ts
  - src/exit/sellFloor.ts
  - src/exit/sellPolicy.ts
  - src/exit/sellTx.ts
  - src/exit/strategyMath.ts
  - src/exit/worker.ts
  - src/infra/concurrency/exitManager.ts
  - src/infra/concurrency/nonceAuthority.ts
  - src/infra/concurrency/nonceLockQueue.ts
  - src/infra/concurrency/nonceLockTypes.ts
  - src/infra/db/dbSchema.steps.later.ts
  - src/infra/db/dbSchema.steps.ts
  - src/infra/providers/index.ts
  - src/infra/providers/wsOwner.ts
  - src/infra/timers.ts
  - src/infra/withTimeout.ts
  - src/ops/preflight/checks/crossEnv.ts
  - src/safety/honeypot/bytecodeScan.ts
  - src/safety/honeypot/proxyProof.steps.ts
  - src/safety/honeypot/proxyProof.ts
  - src/submission/mev/bloxroute.steps.ts
  - src/submission/mev/bloxroute.ts
  - src/submission/mev/flashbots.steps.ts
  - src/submission/mev/flashbots.ts
  - src/submission/mev/passthrough.steps.ts
  - src/submission/mev/passthrough.ts
  - src/submission/mev/reconciliation.steps.attempt.ts
  - src/submission/mev/reconciliation.steps.ts
  - src/submission/mev/types.ts
  - src/submission/privateApproval.ts
  - src/submission/txManager.ts
  - src/submission/txSettle.steps.replace.ts
  - src/submission/txSettle.steps.ts
  - src/submission/txSettle.ts
findings:
  critical: 1
  warning: 3
  info: 2
  total: 6
  necessity: 0
status: issues_found
---

# Phase 27: Code Review Report

**Reviewed:** 2026-12-20T16:22:00Z
**Depth:** standard
**Files Reviewed:** 91
**Status:** issues_found

## Summary

| ID | Severity | In short | Before Phase 27? |
|---|---|---|---|
| CR-01 | BLOCKER | The buy gate passes an EIP-7702 account as an immutable token | Yes |
| WR-01 | WARNING | The V2 snipe break-up lost `submittedHash = realHash` | **No: introduced by 598e07af** |
| WR-02 | WARNING | An undecided anti-rug takeover can hold the wallet lock without limit | The loop yes; 3c2623c3 adds a new way in |
| WR-03 | WARNING | Three public sends release the nonce lock when their broadcast times out | Yes |
| IN-01 | Info | Two doc comments sit on the wrong function | One yes, one no (27-21) |
| IN-02 | Info | A whitespace-only `*_WS_URL` is "unset" to the schema but not to the registry | The read yes; the schema rule no |

**The break-ups.** Each one was compared with its original function, and a script listed every statement
removed and not added back, per commit and over the whole phase. WR-01 is the only lost statement. In the
other break-ups the order of RPC reads, database writes and alerts, the early returns, the `finally` blocks and
the error paths match the originals. No per-call state object hands a step a stale value. Every signing call
moved in a break-up is still under the lock it had.

**The newest behavior commits.**

- **2c28d474 (proxy gate).** The abstract proof is sound for the opcodes it models, and it fails closed on the
  rest. The limit its header records still applies: an implementation that computes the slot (for example
  `PUSH32 <inverted slot> NOT`) is not seen. The deliberate false refusals are a proxy whose own code writes a
  mapping, and an implementation that only reads the slot. CR-01 is a different gap, recorded nowhere.
- **3c2623c3 (undecided takeover).** Its message says the attribution deadline still bounds the wait. It does
  not: see WR-02.
- **b9eaa0a4 and 6fd2a1f6.** No defect found.

**Init, timers, shutdown, schema.** No defect found in the init order, in `disposeAll` running before
`closeDb`, in the force-exit backstop, or in the schema checks, except IN-02.

**How it was checked.** By reading, with one exception. For CR-01, `isMutableTokenForChain` was called from a
scratch script with a fake context (no network, `.env`, database or test runner). No test, gate or bot run was
made and no source file was changed. The necessity rubric was read; it gave no finding.

**Coverage.** 88 of the 91 files were read in full. The other three:

- `src/exit/fullSell.ts`: `fullSellLocked` read as it is now. The functions before it were read in the
  pre-break-up version; a diff shows they are identical.
- `src/submission/mev/types.ts`: the declarations, not every doc comment.
- `src/exit/sellFloor.ts`: all but about four lines inside `floorSellTaxBps`.

Outside the list, only callers and callees were opened, among them `intents.ts`, `intentArm.ts`,
`snipeOutcome.ts`, `attempts.ts`, `boot.ts`, `shutdown.ts`, `confirmGate.ts`, `exitTrigger.ts`, `wsHealth.ts`,
`wsBackfill.ts` and `tokenSafety.ts`. The known items (AUD-BUY-069, H1 to H3, the shutdown sell drain, D-41,
D-42) are not repeated; no new harm from them was found.

## Narrative Findings (AI reviewer)

## Critical Issues

### CR-01: The buy gate passes an EIP-7702 delegated account as an immutable token

**Classification:** BLOCKER
**File:** `src/safety/honeypot/bytecodeScan.ts:256-345` (the token's code at `:258`, the implementation's at `:293`)
**Existed before Phase 27:** Yes. The scan has never handled this code form.

**Trigger:** The token address is an ordinary account (a private key) that has set an EIP-7702 delegation.
`eth_getCode` then returns 23 bytes: `0xef0100` followed by the delegate's address. Calls to the account run the
delegate's code on the account's own storage, so it can behave as a normal ERC-20 in a Uniswap pair.

**What goes wrong:** The scan reads those 23 bytes as if they were the token's program. It finds no setter
selector and no reachable DELEGATECALL, and both EIP-1967 slots are empty, so it returns
`{ isMutable: false, hits: [] }`. The delegate's code is never fetched. The key holder can change the delegation
with one transaction at any time, which makes the token more freely upgradeable than the proxies D-256 refuses.
The bot can buy it, and the owner can then switch to code that blocks selling.

The probe, with a delegate whose code carries the listed selector `setSellTax(uint256)`:

```text
EIP-7702 account, delegate has setSellTax: {"isMutable":false,"hits":[]}
same code directly at the token           : {"isMutable":true,"hits":["8cd09d50"]}
```

The other gates do not look for this. `isKnownBadTokenForChain` only checks that code exists, and the metadata
and round-trip checks call the token, which works normally until the switch. The same gap applies one level
down: a proxy or clone whose implementation address is such an account is scanned as 23 harmless bytes.

Not proven: a full buy through the launch path. The harm class is that of AUD-BUY-070 (S2, capital LOSS), which
was ruled fix-now.

**Fix:** Refuse the delegation form wherever the scan reads code, with its own marker.

```ts
/** EIP-7702: an account's delegation designator, 0xef0100 and the delegate's 20 bytes. The key holder can change it at any time. */
function isDelegatedAccount(code: string): boolean {
    return /^ef0100[0-9a-f]{40}$/.test(bareHex(code));
}

// after the token's getCode and its empty check (:259-261)
if (isDelegatedAccount(code)) {
    ctx.log.warn({ token: tokenAddress, check: 'bytecodeScan' }, 'Token is an EIP-7702 delegated account: its code can be changed by its key');
    return { isMutable: true, hits: ['eip7702-delegated-account'] };
}

// after the implementation's getCode and its empty check (:294-297)
if (isDelegatedAccount(implCode)) {
    ctx.log.warn({ token: tokenAddress, implementation, proxy: kind, check: 'bytecodeScan' }, 'Proxy implementation is an EIP-7702 delegated account');
    return { isMutable: true, hits: ['eip7702-delegated-account'] };
}
```

## Warnings

### WR-01: The V2 snipe break-up lost `submittedHash = realHash`, so a retry no longer records the buy gas

**Classification:** WARNING
**File:** `src/execution/snipeV2.ts:192` (read at `src/execution/snipeV2.steps.ts:306` and `:329`)
**Existed before Phase 27:** No. Commit 598e07af introduced it. The original `snipeNewPair` ran
`submittedHash = realHash;` right after `submitBuyTx` returned. V3 kept it (`src/execution/snipeV3.ts:206`). In
V2 nothing ever sets `run.submittedHash`.

**Trigger:** A V2 snipe lands, and both of these happen:

1. The receipt read in `readBuyRecordInputs` fails or finds no receipt yet, so the trades row is written
   without its gas.
2. A later step of `recordAndArmSnipeV2` throws, for example the `balanceOf` read. One RPC outage can cause both.

**What goes wrong:** `settleSnipeV2Error` passes `realHash: null`. `ensureArmedWithRetry` still arms the
position, but `if (buyHash) await recordBuyGas(...)` (`src/execution/intentArm.ts:335`) is skipped. The row's
`buy_gas_wei` stays NULL, which the daily-loss limit and P&L count as 0. Before the break-up, the retry filled
it in. Trading is otherwise unaffected.

**Fix:**

```ts
        run.submittedHash = realHash;
        await recordAndArmSnipeV2(ctx, dex, run, realHash);
```

Pin it with a case where the receipt read and the later `balanceOf` each fail once, asserting `buy_gas_wei` is
set after the retry.

### WR-02: An undecided anti-rug takeover keeps the wallet lock with no time limit and no alert

**Classification:** WARNING
**File:** `src/submission/txSettle.ts:132-135`, with `src/submission/txSettle.steps.ts:253-263` and `:368-372`
**Existed before Phase 27:** The unbounded loop did. Commit 3c2623c3 (OD-83) adds a second way into it: that
path used to end `nonce-consumed` and release the lock.

**Trigger:** A buy, approval or routine sell lent its nonce to an anti-rug op, whose transaction then mined.
`eth_getTransactionReceipt` for that hash works, but `eth_getTransactionByHash` keeps failing.

**What goes wrong:** `takenOverOutcome` returns undefined, `receiptOutcome` returns `'undecided'`, and the loop
sleeps and continues. That `continue` comes before `consumedOutcome`, the only place the attribution deadline
(`PUBLIC_TX_WAIT_MS`) is checked, and `consumedSeenAt` is never set on this path.

OD-83's path ends in the same loop. `consumerOutcome` returns undefined, and at the next check the receipt is
visible, so `receiptOutcome` takes over. The commit message's "the attribution deadline still bounds the wait"
holds only while the receipt stays hidden.

While this lasts:

- No other buy or sell can sign on the wallet, anti-rug exits included. They end in lock-wait timeouts.
- The wallet is not marked stuck, and the settle sends no alert, only a warning line per check.

A provider that fails one call and serves the other for that long is unlikely, hence a warning. The nonce is
already consumed, so holding the lock protects nothing.

**Fix:** Bound the undecided state by the same deadline, then report what is certain: the taker's transaction
mined.

```ts
            if (seen === 'undecided') {
                // The nonce is consumed by the taker; only "did it re-send ours?" is unknown.
                st.consumedSeenAt ??= Date.now();
                if (Date.now() - st.consumedSeenAt >= st.boundMs) return undecidedTakeoverOutcome(st);
                await delay('tx.settle-poll', st.pollMs, { unref: true });
                continue;
            }
```

`undecidedTakeoverOutcome` would be a new step that finds the mined taker hash and returns `preempted(st, t)`.
Callers already treat that outcome as "not a failed exit, decide again from the chain", so it is also safe when
the taker had re-sent the same approval.

### WR-03: Three public sends release the nonce lock when their broadcast times out

**Classification:** WARNING
**File:** `src/exit/publicFallbackV2.steps.ts:270`, `src/exit/publicFallbackV3.steps.ts:221`,
`src/execution/deliberateBuy.steps.publicleg.ts:269`
**Existed before Phase 27:** Yes; the code moved unchanged. AUD-TX-039 fixed this fault in the passthrough and
bloXroute strategies only. Its record does not cover these three sites, and no other record was found.

**Trigger:** `broadcastTransaction` ends in a timeout (`RPC_TIMEOUT_MS`) or a transport error after the node
accepted the transaction.

**What goes wrong:** The error leaves the locked body before `settleExitSend` or `settleUnderLock` runs, so the
lock is released while the transaction can still mine at its nonce (D-04). The next op reads the same `latest`
nonce and signs a second transaction there, so a new buy can compete with an exit's own fallback sell. The exit
is also counted as failed although its sell may land.

Later checks limit the damage. Both paths recorded the signed hash first, so the exit-attempt and buy-intent
watchers still find a landing, and one nonce cannot mine twice. A further fallback sell signed at the next
pending nonce would revert and cost gas. No path to a double buy or a double sale was found.

The fallback approvals (`publicFallbackV2.steps.ts:163`, `:180`; `publicFallbackV3.steps.ts:138`, `:155`) send
through ethers and have the same gap, with less at stake.

**Fix:** Do what `signAndBroadcast` does (`src/submission/mev/passthrough.steps.ts:158-188`). Move
`broadcastMayHaveLanded` and the building of a `SentTransaction` from the signed bytes into a shared helper under
`src/submission/`, and use it at the three sites, so an ambiguous broadcast goes on to the settle under the lock.

```ts
const stx = await broadcastOrAssumeSent(ctx.wallet.provider, swapRaw, ctx.log); // rethrows a refusal the node answered
sent();
```

## Info

### IN-01: Two doc comments sit on the wrong function

**File:** `src/exit/liveState.ts:97` (from 27-21) and `src/exit/pollStrategy.ts:25-33` (older)
**Issue:** The comments for `liveExitState` and `rebaselineLegacyState` are stacked above another function's comment.
**Fix:** Move each directly above its own function.

### IN-02: A whitespace-only `*_WS_URL` is "unset" to the schema but not to the registry

**File:** `src/chain/registry.ts:208` (same pattern at `:240` for `*_HONEYPOT_CHECKER_ADDRESS`)
**Issue:** The schema reads blank text as unset (D-19) and accepts it. The registry's `readEnvText(...) || null`
keeps `'   '` as a URL, so the chain gets a WebSocket owner with an unusable address instead of HTTP polling. It
needs a quoted blank in `.env` or a blank shell value. It is OD-84's fault on other keys. The effect further on
was not traced.
**Fix:** Trim before the fallback: `readEnvText(template.wsRpcEnv)?.trim() || null`, and the same at `:240`.

---

_Reviewed: 2026-12-20T16:22:00Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
