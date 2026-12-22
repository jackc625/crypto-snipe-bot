import { ethers } from 'ethers';
import { mayBeMissing } from '../infra/guardReads.ts';
import type { Contract, TransactionReceipt } from 'ethers';
import { sanitizeReason } from '../safety/honeypot/sanitize.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { getBuyIntent, ownIntentHashes } from '../infra/db/index.ts';
import type { SignedAttempt } from '../submission/mev/types.ts';
import { BuyGasAboveMaxError } from '../submission/mev/types.ts';
import { checkEntryExitAffordability } from '../risk/affordability.ts';
import type { PrivateBuyResult } from '../submission/txManager.ts';
import { startInclusionRecheck, publicFeeOverrides } from '../submission/mev/reconciliation.ts';
import { NonceLockError, withNonceLock, type NonceLockHeld } from '../infra/concurrency/nonceAuthority.ts';
import { settleUnderLock } from '../submission/txSettle.ts';
import type { ChainContext } from '../chain/index.ts';
import { FloorRefused, floorFromQuote, pctToBps } from '../submission/minOut.ts';
import { isBuyPreempted, reportBuyPreempted } from './buyState.ts';
import { refuseDeliberateAtSign } from './deliberateGuards.ts';
import { capBuyGasLimit } from './submitBuy.ts';
import { ROUTER_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import { buyFinalityWatch } from './buyFinality.ts';
import { deliberateFinality, recordAndArmDeliberateBuy } from './deliberateRecord.ts';
import type { DeliberateBuyCall } from './deliberateBuy.steps.ts';

interface PublicLegSend {
    readonly minOut: bigint;
    readonly deadline: number;
    readonly publicGasLimit: bigint;
    readonly pinnedNonce: number | null;
    readonly privateHashesAtNonce: string[];
}

interface PublicLegSettled {
    readonly outcome: Awaited<ReturnType<typeof settleUnderLock>>;
    readonly nonce: number;
}

export async function deliberatePublicLeg(
    ctx: ChainContext,
    call: DeliberateBuyCall,
    router: Contract,
    intentHook: (a: SignedAttempt) => void,
    priv: PrivateBuyResult,
): Promise<string | null> {
    const { targetToken, amountInWei, dex, run, path, heldBalanceBefore, pairAddress } = call;
    // (2c) HI-01 — PRE-BROADCAST LIVE AFFORDABILITY RE-CHECK (21.3-06).
    // The public leg is a direct router.swap that does NOT pass through
    // submitWithReconciliation / computeAffordablePriorityFee, so nothing re-validates
    // that — after this amountInWei spend at the LIVE base fee — the wallet still holds
    // the guaranteed-public-exit reserve. The step-0 gate priced the LIVE state at gate
    // time; the base fee may have risen or the private leg may have escalated gas since.
    // Re-run the SAME single-source-of-truth gate (checkEntryExitAffordability — it
    // internally reuses computeWorstCasePublicExitGas; we do NOT hand-roll a new reserve)
    // against the LIVE balance + the REAL amountInWei (mode 'deliberate'). FAIL CLOSED on
    // refusal — never enter a public buy that strands the exit (the only path that
    // actually broadcasts fresh ETH into a position).
    const reCheck = await checkEntryExitAffordability({ ...ctx.chain, httpProvider: ctx.httpProvider, wallet: ctx.wallet }, 'deliberate', amountInWei);
    if (!reCheck.passed) {
        ctx.log.error(
            {
                op: 'buy.fallback.affordability.refused',
                token: targetToken,
                amountIn: amountInWei.toString(),
                reason: reCheck.reason,
                details: reCheck.details,
            },
            'Deliberate public buy ABORTED: pre-broadcast live affordability re-check failed (a base-fee rise / gas escalation since the gate would strand the exit) — failing closed',
        );
        await sendCtxAlert(
            ctx,
            `*[DELIBERATE BUY → PUBLIC ABORTED]* live affordability re-check failed for \`${targetToken}\` ` +
                `(a base-fee rise since the entry gate would strand the guaranteed exit) — public buy NOT broadcast (fail-closed). ` +
                sanitizeReason(reCheck.reason ?? 'unaffordable'),
        );
        return null;
    }

    // (3) PUBLIC-MEMPOOL FEE-ON-TRANSFER-SAFE BUY (the manual escape; nonce-locked).
    // ETH value sent — NO approve (a buy spends ETH). Fresh quote → slippage minOut
    // via the single-source helper + the 21.3-00 FoT BUY ABI fragment.
    const slippagePct = call.deliberateSlippagePct;
    const floor = await publicLegFloor(ctx, call, slippagePct);
    if (floor === null) return null;
    const { expectedOut, minOut } = floor;
    const deadline = Math.floor(Date.now() / 1000) + 600;
    call.hookDeadline = deadline;
    // Plan 24-13 Task 3 (AUD-BUY-030, OD-34, D-25): the public leg is signed on the nonce the private
    // attempts used, the value this buy recorded through onSigned in its own intent row (never a fresh
    // 'latest' or 'pending' read, which the provider's 250 ms identical-request cache can answer stale),
    // so a late private landing makes the public transaction invalid (nonce too low, or replaced) instead
    // of a second buy. With nothing signed privately (a budget of 0) there is no nonce to pin: the public
    // leg takes the wallet's next nonce as before. D-57 / D-58: the private attempts' hashes at that nonce
    // go to the public leg's settle as priorHashes, so a late private landing, even one racing an anti-rug
    // takeover of the settling public leg (the taker reads them from the grant and re-signs on the next
    // nonce), is this buy's own outcome ('lost-race': recorded as the private landing), never a
    // cancellation and never "consumed by a transaction that is not ours".
    const intentAtPublic = run.intentId !== null ? getBuyIntent.get(run.intentId) : undefined;
    const signedPrivately = intentAtPublic ? ownIntentHashes(intentAtPublic) : [];
    const pinnedNonce: number | null = signedPrivately.length > 0 && intentAtPublic?.nonce != null ? intentAtPublic.nonce : (priv.lastNonce ?? null);
    const privateHashesAtNonce = pinnedNonce === null ? [] : signedPrivately.filter((h) => h.nonce === pinnedNonce).map((h) => h.hash);

    // AUD-TX-027 (OD-72, D-18): the public leg's gas limit is the node's estimate capped at the chain
    // maxGasLimit (sent explicitly, so ethers does not estimate again); above it the public buy is
    // skipped before anything is signed (capBuyGasLimit logged and alerted it).
    let publicGasLimit: bigint;
    try {
        const estimate = await router
            .getFunction('swapExactETHForTokensSupportingFeeOnTransferTokens')
            .estimateGas(minOut, path, ctx.wallet.address, deadline, {
                value: amountInWei,
            });
        const capped = await capBuyGasLimit(ctx, { gasLimit: estimate }, targetToken, 'deliberate-public');
        publicGasLimit = capped.gasLimit;
    } catch (err) {
        if (err instanceof BuyGasAboveMaxError) return null;
        // A failed estimate throws as it did when ethers estimated inside the send (nothing was signed).
        throw err;
    }

    ctx.log.info(
        {
            token: targetToken,
            amountIn: amountInWei.toString(),
            expectedOut: expectedOut.toString(),
            minOut: minOut.toString(),
            slippagePct,
            op: 'buy.fallback.public.submit',
        },
        'Deliberate public-mempool buy (private inclusion did not land; no-double-buy guard cleared)',
    );
    await sendCtxAlert(
        ctx,
        `*[DELIBERATE BUY → PUBLIC]* private inclusion did not land — buying \`${targetToken}\` on the public mempool (slippage ${slippagePct}%).`,
    );

    let mined: { hash: string; nonce: number; receipt: TransactionReceipt };
    try {
        const send: PublicLegSend = { minOut, deadline, publicGasLimit, pinnedNonce, privateHashesAtNonce };
        const settled = await withNonceLock(ctx.chain.name, ctx.wallet.address, (held) => signPublicLeg(held, ctx, call, router, intentHook, send), {
            op: 'buy.deliberate.public',
        });
        const landed = await publicLegLanded(ctx, call, settled);
        if (landed === null) return null;
        mined = landed;
    } catch (e) {
        if (!isBuyPreempted(e)) throw e;
        await reportBuyPreempted(ctx, targetToken, 'deliberate', e);
        // Plan 24-13 Task 1 (D-57): reported not done and rethrown; executeDeliberateBuy resolves the
        // intent from chain truth (preempted-by-antirug: <takeover hash>) and it is never retried.
        throw e;
    }
    const txHash = mined.hash;

    // STOP-THE-LINE-06: record AND arm monitoring for the public-landed position.
    const pubTradeId = await recordAndArmDeliberateBuy(ctx, targetToken, dex, amountInWei, txHash, run, pairAddress);
    // AUD-TX-031 (OD-54, D-04): the public leg's inclusion is provisional; re-check it at the
    // confirmation depth with the buy repair. A reorged-out public transaction returns to the pool
    // and could land until its 600 s swap deadline or until its nonce is taken, so the row stays
    // pending and armed until then.
    if (pubTradeId !== null) {
        const pubWatch = buyFinalityWatch(ctx, targetToken, deadline, heldBalanceBefore);
        startInclusionRecheck({
            hash: txHash,
            submittedNonce: mined.nonce,
            receipt: mayBeMissing(mined.receipt) ?? null,
            lastTargetBlock: null,
            wallet: ctx.wallet,
            provider: ctx.httpProvider,
            finality: deliberateFinality(ctx),
            onFinality: pubWatch.broadcast.onFinality,
        });
        pubWatch.bind(pubTradeId);
    }
    return txHash;
}

/**
 * Array.isArray for the public quote's WR-03 guard. It takes unknown, so the typed quote keeps its element
 * type through the guard (Array.isArray narrows a readonly list to any[]); the check is the same.
 */
function isList(v: unknown): v is readonly unknown[] {
    return Array.isArray(v);
}

async function publicLegFloor(ctx: ChainContext, call: DeliberateBuyCall, slippagePct: number): Promise<{ expectedOut: bigint; minOut: bigint } | null> {
    const { targetToken, amountInWei, path } = call;
    // WR-03 (21.3-06): GUARD the public quote. getAmountsOut can revert (e.g. the pair
    // was removed mid-flight) or return a short/empty array; an unguarded amountsOut[1]
    // then crashes uncaught inside computePublicMinOut (bigint TypeError) AFTER the
    // no-double-buy guard cleared but BEFORE the broadcast. Fail CLOSED with a
    // structured op:'buy.fallback.quote-failed' alert + return null (no swap), rather
    // than an ungraceful crash on a recoverable condition. The private quote (above)
    // is already wrapped; this restores parity.
    let expectedOut: bigint;
    try {
        // Plan 28-06 (QUAL-03): through readContract (role shared), from the wallet as the router Contract did.
        const amountsOut = await readContract(ctx, {
            address: call.dex.routerAddress,
            abi: ROUTER_ABI,
            fn: 'getAmountsOut',
            args: [amountInWei, path],
            runner: ctx.wallet,
            role: 'shared',
        });
        if (!isList(amountsOut) || amountsOut.length < 2 || amountsOut[1] == null) {
            throw new Error(`getAmountsOut returned a malformed/short array (length ${Array.isArray(amountsOut) ? amountsOut.length : 'n/a'})`);
        }
        expectedOut = amountsOut[1];
    } catch (err) {
        ctx.log.error(
            { err, token: targetToken, amountIn: amountInWei.toString(), op: 'buy.fallback.quote-failed' },
            'Deliberate public buy ABORTED: public getAmountsOut quote failed (revert / malformed array) — failing closed, NOT broadcasting',
        );
        await sendCtxAlert(
            ctx,
            `*[DELIBERATE BUY → PUBLIC ABORTED]* public price quote (getAmountsOut) failed for \`${targetToken}\` ` +
                `(pair removed mid-flight or RPC error) — public buy NOT broadcast (fail-closed). ${sanitizeReason((err as Error).message)}`,
        );
        return null;
    }
    // Plan 24-11 Task 4 (AUD-BUY-003, OD-15, D-09): the public floor through the one helper; a quote
    // of 0 (or any FloorRefused) refuses the public buy (was: computePublicMinOut(0, pct) = 0 sent as
    // an unbounded swap). The exit paths keep computePublicMinOut until 24-16.
    let minOut: bigint;
    try {
        minOut = floorFromQuote(expectedOut, pctToBps(slippagePct));
    } catch (err) {
        const code = err instanceof FloorRefused ? err.code : 'quote-zero';
        ctx.log.error(
            {
                token: targetToken,
                amountIn: amountInWei.toString(),
                expectedOut: String(expectedOut),
                slippagePct,
                reason: code,
                op: 'buy.fallback.floor-refused',
            },
            'Deliberate public buy ABORTED: the public quote gives no floor — failing closed, NOT broadcasting',
        );
        await sendCtxAlert(
            ctx,
            `*[DELIBERATE BUY → PUBLIC ABORTED]* public buy NOT broadcast: quote ${String(expectedOut)} gives no floor (${code}) for \`${targetToken}\`.`,
        );
        return null;
    }
    return { expectedOut, minOut };
}

async function signPublicLeg(
    held: NonceLockHeld,
    ctx: ChainContext,
    call: DeliberateBuyCall,
    router: Contract,
    intentHook: (a: SignedAttempt) => void,
    send: PublicLegSend,
): Promise<PublicLegSettled> {
    const { targetToken, amountInWei, run, authorization, path } = call;
    const { minOut, deadline, publicGasLimit, pinnedNonce, privateHashesAtNonce } = send;
    // Plan 24-25 Task 1 (AUD-BUY-044, CR-03, D-26; AUD-BUY-048, WR-03, D-46): signing-time safety
    // for the public leg, a separate transaction signed long after the private leg's check. Before
    // anything is populated or signed, the same check as the private leg runs on the live state:
    // the dashboard Stop, the authorization, the pause, the circuit breaker and the risk guards (the
    // buy's own intent left out of the in-flight buys). A refusal throws DeliberateBuyRefused and
    // nothing public is sent; executeDeliberateBuy then decides the signed private attempts from
    // chain truth.
    refuseDeliberateAtSign(ctx, targetToken, amountInWei, authorization, run.intentId);
    // AUD-TX-019 (OD-55, D-17): the fee ethers would fill, clamped to the buy's total gas-price
    // ceiling; above it the buy is not sent (alerted). AUD-BUY-029, AUD-TX-049 (D-17): its priority
    // fee is held at the buy leg's tip ceiling there too (logged tx.public.tip-capped).
    const feeOverrides = await publicFeeOverrides(ctx, 'buy', { alert: (m) => sendCtxAlert(ctx, m), logSink: ctx.log });
    // Plan 24-13 Task 1 (D-12): signed, its hash appended to the intent row, then broadcast (the
    // steps the wallet's own sendTransaction runs: populate, drop `from`, sign, broadcast), so a
    // crash after the send can never lose the hash; a throw from the hook sends nothing.
    const unsigned = await router
        .getFunction('swapExactETHForTokensSupportingFeeOnTransferTokens')
        .populateTransaction(minOut, path, ctx.wallet.address, deadline, {
            value: amountInWei,
            gasLimit: publicGasLimit,
            ...feeOverrides,
            ...(pinnedNonce !== null ? { nonce: pinnedNonce } : {}),
        });
    const pop = await ctx.wallet.populateTransaction(unsigned);
    delete pop.from;
    const signedRaw = await ctx.wallet.signTransaction(ethers.Transaction.from(pop));
    const signedPublic = ethers.Transaction.from(signedRaw);
    intentHook({ hash: ethers.keccak256(signedRaw), nonce: signedPublic.nonce });
    const stx = await ctx.httpProvider.broadcastTransaction(signedRaw);
    // AUD-BUY-025 (OD-54, OD-17; D-52, D-04, D-05, D-57, D-58): the public leg settles inside this
    // wallet lock through the one settle helper, never through an unbounded wait(): bounded by
    // PUBLIC_TX_WAIT_MS per send, decided from chain truth, resent on the same nonce at a valid bump
    // capped by the buy leg's ceilings while still pending, the wallet quarantined (lock kept) when
    // the ceiling blocks a valid replacement, and its nonce taken over by a queued anti-rug (from
    // 24-18, Emergency Sell All) op at any wait. Plan 24-13 Task 1 (D-12, D-05, D-57; review
    // L290@0b6e6a0): the intent hook goes to the settle, so each same-nonce replacement hash, and a
    // takeover hash tagged takeover, is in the intent row before it is broadcast.
    const outcome = await settleUnderLock(stx, ctx.wallet, ctx, 'buy', {
        kind: 'buy',
        token: targetToken,
        deadlineTs: deadline,
        what: 'deliberate buy',
        onSigned: (hash, nonce, validity) => {
            intentHook(validity.takeover ? { hash, nonce, takeover: validity.takeover } : { hash, nonce });
        },
        priorHashes: privateHashesAtNonce,
    });
    return { outcome, nonce: stx.nonce };
}

async function publicLegLanded(
    ctx: ChainContext,
    call: DeliberateBuyCall,
    settled: PublicLegSettled,
): Promise<{ hash: string; nonce: number; receipt: TransactionReceipt } | null> {
    const { targetToken } = call;
    const settledBuy = settled.outcome;
    if (settledBuy.kind === 'preempted-by-antirug') {
        // D-57: an anti-rug sell took the settling nonce over (the settle sent the ONE alert naming
        // both transactions); nothing of the deliberate buy executed and it is not retried.
        throw new NonceLockError(
            'NONCE_LOCK_PREEMPTED',
            `The deliberate public buy at nonce ${settledBuy.nonce} was taken over by ${settledBuy.takenBy} (${settledBuy.takeoverHash}); nothing of it executed`,
            { chain: ctx.chain.name, wallet: ctx.wallet.address.toLowerCase(), heldBy: settledBuy.takenBy, requestedBy: 'buy.deliberate.public' },
            { via: 'nonce-takeover', nonce: settledBuy.nonce, cancelledHashes: settledBuy.cancelledHashes, takeoverHash: settledBuy.takeoverHash },
        );
    }
    if (settledBuy.kind === 'reverted') {
        // Mined with status 0: gas paid, no tokens bought. The unbounded wait() threw here (ethers'
        // CALL_EXCEPTION); the settle reports it and the deliberate buy fails the same way.
        ctx.log.error(
            { token: targetToken, txHash: settledBuy.hash, blockNumber: settledBuy.receipt.blockNumber, op: 'buy.fallback.public.reverted' },
            'Deliberate public-mempool buy mined but REVERTED (status 0): nothing was bought',
        );
        throw new Error(`deliberate public buy ${settledBuy.hash} reverted (status 0): nothing was bought`);
    }
    if (settledBuy.kind === 'nonce-consumed') {
        // The nonce was taken by a transaction that is not this buy (no receipt for any of its hashes,
        // and no repriced copy of it at the nonce): fail closed, no trades row, and tell the operator.
        ctx.log.warn(
            { token: targetToken, nonce: settledBuy.nonce, consumedBy: settledBuy.hash, op: 'buy.fallback.public.nonce-consumed' },
            'Deliberate public buy: its nonce was consumed by another transaction; nothing is recorded (fail-closed)',
        );
        await sendCtxAlert(
            ctx,
            `*[DELIBERATE BUY → PUBLIC NOT CONFIRMED]* the public buy of \`${targetToken}\` did not mine: its nonce ${settledBuy.nonce} was consumed by ` +
                `${settledBuy.hash ?? 'a transaction the bot could not find'}, which is not this buy. Nothing is recorded; inspect the wallet before buying again.`,
        );
        return null;
    }
    if (settledBuy.kind === 'lost-race') {
        // Plan 24-13 Task 3 (D-25, D-57): a private attempt at the pinned nonce mined first, so the public
        // buy never happened. A status-1 receipt is this buy's own landing (recorded and armed below under
        // the private hash); a status-0 one bought nothing.
        if (settledBuy.receipt.status !== 1) {
            ctx.log.error(
                { token: targetToken, txHash: settledBuy.hash, nonce: settledBuy.nonce, op: 'buy.fallback.private-late.reverted' },
                'Deliberate buy: the late private attempt at the pinned nonce mined but REVERTED (status 0); the public buy did not happen, nothing was bought',
            );
            throw new Error(`the late private attempt ${settledBuy.hash} at nonce ${settledBuy.nonce} reverted (status 0): nothing was bought`);
        }
        ctx.log.info(
            {
                token: targetToken,
                txHash: settledBuy.hash,
                nonce: settledBuy.nonce,
                blockNumber: settledBuy.receipt.blockNumber,
                op: 'buy.fallback.public.lost-to-private',
            },
            'Deliberate buy: the private attempt landed late at the pinned nonce, so the public buy did not happen; recording the private landing',
        );
        await sendCtxAlert(
            ctx,
            `*[DELIBERATE BUY GUARD]* the private buy of \`${targetToken}\` landed late at nonce ${settledBuy.nonce}, so the public buy on that nonce did not happen (one buy, no double-SPEND).`,
        );
        return { hash: settledBuy.hash, nonce: settled.nonce, receipt: settledBuy.receipt };
    } else if (settledBuy.kind !== 'mined') {
        throw new Error(`executeDeliberateBuy: unexpected settle outcome ${settledBuy.kind} (no upgrade signal was passed)`);
    } else {
        ctx.log.info(
            {
                token: targetToken,
                txHash: settledBuy.hash,
                blockNumber: settledBuy.receipt.blockNumber,
                replaced: settledBuy.replaced,
                op: 'buy.fallback.public.mined',
            },
            'Deliberate public-mempool buy mined',
        );
        return { hash: settledBuy.hash, nonce: settled.nonce, receipt: settledBuy.receipt };
    }
}
