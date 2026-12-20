import { ethers } from 'ethers';
import type { Contract, TransactionRequest } from 'ethers';
import { FloorRefused, floorFromQuote, pctToBps } from '../submission/minOut.ts';
import type { ChainContext, DexConfigV3 } from '../chain/index.ts';
import type { SellLockHeld } from '../infra/concurrency/exitManager.ts';
import type { NonceLockHeld, NonceLockOptions } from '../infra/concurrency/nonceAuthority.ts';
import { currentTakeover, type SentTransaction } from '../submission/txSettle.ts';
import { broadcastSigned, unsignedSend } from '../submission/broadcastSigned.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { publicFeeOverrides } from '../submission/mev/reconciliation.ts';
import { directApprovalEstimate } from '../submission/privateApproval.ts';
import { positionLogFields, type PositionRef } from '../chain/positionRef.ts';
import { alertNoWait } from './log.ts';
import { type FullSellReason, fallbackSlippagePct, PUBLIC_SELL_DEADLINE_SEC } from './sellPolicy.ts';
import { type AttemptSigned, fallbackSellSignedHook, type ExitAttemptRecorder } from './attemptRecorder.ts';
import { sendAsTakeover, exitSettleLeg, settleExitSend } from './sellTx.ts';
import { type SellQuotePosition, sellQuoteForFloor, adoptFallbackUpgrade } from './sellFloor.ts';

export interface PublicFallbackV3Run {
    readonly dex: DexConfigV3;
    readonly tokenAddress: string;
    readonly heldBalance: bigint;
    readonly reason: FullSellReason;
    readonly ref: PositionRef;
    readonly lockOpts: NonceLockOptions;
    readonly rec: ExitAttemptRecorder | undefined;
    readonly sellSigned: (a: AttemptSigned) => void;
    readonly position: SellQuotePosition;
    slippagePct: number;
    readonly floorFor: (amount: bigint, pct?: number) => Promise<{ ok: true; quote: bigint; floor: bigint } | { ok: false; cause: string }>;
    readonly refuse: (cause: string, stage: string) => { sent: false; cause: string };
    readonly sent: () => void;
}

export function openPublicFallbackV3Run(
    ctx: ChainContext,
    sellLock: SellLockHeld,
    dex: DexConfigV3,
    tokenAddress: string,
    heldBalance: bigint,
    feeTier: number,
    reason: FullSellReason,
    ref: PositionRef,
    lockOpts: NonceLockOptions,
    onSent: () => void,
    rec: ExitAttemptRecorder | undefined,
    beforeSend: (() => void) | undefined,
): PublicFallbackV3Run {
    // AUD-API-032: as the V2 fallback, `beforeSend` runs after the sell is signed and before anything of it is sent.
    // Plan 24-30 (D-600): a bloXroute nonce cancel is not this sell: recorded, never refused by beforeSend. Plan 24-31
    // (T-24-11213, D-635): nor is a D-57 taker's transaction tagged takeover (fallbackSellSignedHook).
    const sellSigned = fallbackSellSignedHook(beforeSend, rec?.onSigned);
    const position: SellQuotePosition = { dex, tokenAddress, feeTier, ref };
    const floorFor = async (
        amount: bigint,
        pct: number = run.slippagePct,
    ): Promise<{ ok: true; quote: bigint; floor: bigint } | { ok: false; cause: string }> => {
        const quote = await sellQuoteForFloor(ctx, position, amount);
        if (quote === null) return { ok: false, cause: 'the V3 quote of the held amount failed or was 0' };
        try {
            return { ok: true, quote, floor: floorFromQuote(quote, pctToBps(Math.min(Math.max(0, pct), 99))) };
        } catch (e) {
            if (e instanceof FloorRefused) return { ok: false, cause: e.message };
            throw e;
        }
    };
    const refuse = (cause: string, stage: string): { sent: false; cause: string } => {
        ctx.log.error(
            { token: tokenAddress, ...positionLogFields(ref), reason, amountIn: heldBalance.toString(), cause, stage, op: 'exit.sell.no-floor' },
            'V3 public fallback NOT sent: no usable floor (a public sell never uses a 0 floor); the position stays held and armed',
        );
        return { sent: false, cause };
    };
    let fallbackAnnounced = false;
    const sent = (): void => {
        onSent();
        if (fallbackAnnounced) return;
        fallbackAnnounced = true;
        alertNoWait(
            ctx,
            `*[EXIT FALLBACK → PUBLIC]* ${reason}: V3 private escalation did not land — selling on the public mempool ` +
                `(exactInputSingle, slippage ${run.slippagePct}%). Remediation: if this recurs at calm gas, raise MEV_SELL_MAX_PRIORITY_FEE_GWEI ` +
                `or inspect relay inclusion.`,
        );
    };
    const run: PublicFallbackV3Run = {
        dex,
        tokenAddress,
        heldBalance,
        reason,
        ref,
        lockOpts,
        rec,
        sellSigned,
        position,
        slippagePct: fallbackSlippagePct(reason),
        floorFor,
        refuse,
        sent,
    };
    return run;
}

export async function approveFallbackV3(
    ctx: ChainContext,
    run: PublicFallbackV3Run,
    sellLock: SellLockHeld,
    held: NonceLockHeld,
    token: Contract,
    currentAllowance: bigint,
): Promise<void> {
    const { dex, tokenAddress, heldBalance, reason, lockOpts, sent } = run;
    const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
    const buildApprove = async (): Promise<TransactionRequest> => ({
        ...(await token.approve.populateTransaction(dex.swapRouterAddress, heldBalance)),
        from: undefined,
    });
    if (takeover !== null && (await sendAsTakeover(ctx, takeover, buildApprove, tokenAddress, 'approval')) !== null) {
        sent();
        return;
    }
    const approveLeg = exitSettleLeg({ reason, ticket: lockOpts.ticket });
    // OD-91 (AUD-TX-071, D-04): each approval is signed first and then broadcast (the steps token.approve(...) runs), so one
    // whose broadcast got no answer is settled below like a sent one, the wallet lock held; a refusal is thrown.
    const unanswered = (err: unknown, signed: SentTransaction): void =>
        ctx.log.warn(
            { err, token: tokenAddress, reason, signedTxHash: signed.hash, nonce: signed.nonce, op: 'exit.approval.unconfirmed' },
            'The V3 fallback approval broadcast did not answer (timeout or transport failure) and may have been accepted: settling it with the wallet lock held',
        );
    if (currentAllowance > 0n) {
        const estimate = await directApprovalEstimate(ctx, tokenAddress, dex.swapRouterAddress, heldBalance);
        if (estimate !== 'ok') {
            ctx.log.info(
                {
                    op: 'approval.reset-first',
                    token: tokenAddress,
                    spender: dex.swapRouterAddress,
                    current: currentAllowance.toString(),
                    amount: heldBalance.toString(),
                    estimate,
                    caller: 'exitEngine.publicFallbackV3',
                },
                'V3 fallback approval over a short non-zero allowance: reset to 0 first',
            );
            const zeroFees = await publicFeeOverrides(ctx, approveLeg, { alert: (m) => sendCtxAlert(ctx, m), logSink: ctx.log });
            const zeroRaw = await ctx.wallet.signTransaction(
                await unsignedSend(ctx.wallet, await token.approve.populateTransaction(dex.swapRouterAddress, 0n, zeroFees)),
            );
            const zeroTx = await broadcastSigned(ctx.wallet.provider, zeroRaw, unanswered);
            sent();
            const buildZero = async (): Promise<TransactionRequest> => ({
                ...(await token.approve.populateTransaction(dex.swapRouterAddress, 0n)),
                from: undefined,
            });
            await settleExitSend(ctx, zeroTx, {
                reason,
                ticket: lockOpts.ticket,
                what: 'approval',
                tokenAddress,
                spender: dex.swapRouterAddress,
                rebuild: buildZero,
            });
        }
    }
    const approveFees = await publicFeeOverrides(ctx, approveLeg, { alert: (m) => sendCtxAlert(ctx, m), logSink: ctx.log });
    const approveRaw = await ctx.wallet.signTransaction(
        await unsignedSend(ctx.wallet, await token.approve.populateTransaction(dex.swapRouterAddress, heldBalance, approveFees)),
    );
    const approveTx = await broadcastSigned(ctx.wallet.provider, approveRaw, unanswered);
    sent();
    await settleExitSend(ctx, approveTx, {
        reason,
        ticket: lockOpts.ticket,
        what: 'approval',
        tokenAddress,
        spender: dex.swapRouterAddress,
        rebuild: buildApprove,
    });
}

export async function swapFallbackV3(
    ctx: ChainContext,
    run: PublicFallbackV3Run,
    sellLock: SellLockHeld,
    nonceHeld: NonceLockHeld,
    token: Contract,
    swapRouter: Contract,
    swapData: (amountIn: bigint, amountOutMinimum: bigint) => string,
    minOut: bigint,
    deadline: number,
): Promise<string> {
    const { tokenAddress, heldBalance, reason, ref, lockOpts, rec, sellSigned, position, floorFor, sent } = run;
    // D-57: the takeover grant first, whatever the call-time reason.
    const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
    // AUD-EXIT-037 (WR-12): a promotion since the fallback began makes this swap an anti-rug sell (see the V2 fallback).
    const upgraded = await adoptFallbackUpgrade(ctx, { reason, ticket: lockOpts.ticket, tokenAddress, ref, slippagePct: run.slippagePct }, (pct) =>
        floorFor(heldBalance, pct),
    );
    if (upgraded !== null) {
        run.slippagePct = upgraded.slippagePct;
        minOut = upgraded.floor;
    }
    if (takeover !== null) {
        rec?.contest(takeover.payload.hashes);
        const taken = await sendAsTakeover(
            ctx,
            takeover,
            async () => ({ ...(await swapRouter.multicall.populateTransaction(deadline, [swapData(heldBalance, minOut)])), from: undefined }),
            tokenAddress,
            'sell',
            sellSigned,
        );
        rec?.clearContest();
        if (taken !== null) {
            sent();
            ctx.log.info(
                { token: tokenAddress, reason, dexType: 'v3', txHash: taken, op: 'exit.fallback.public.mined' },
                'V3 public-mempool fallback sell mined (on the lent nonce)',
            );
            return taken;
        }
    }
    const feeOverrides = await publicFeeOverrides(ctx, exitSettleLeg({ reason, ticket: lockOpts.ticket }), {
        alert: (m) => sendCtxAlert(ctx, m),
        logSink: ctx.log,
    });
    // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): signed, recorded in the exit attempt, then broadcast (the wallet's
    // own sendTransaction steps, as the V2 fallback).
    const swapReq = await swapRouter.multicall.populateTransaction(deadline, [swapData(heldBalance, minOut)], feeOverrides);
    const swapPop = await ctx.wallet.populateTransaction(swapReq);
    delete swapPop.from;
    const swapRaw = await ctx.wallet.signTransaction(ethers.Transaction.from(swapPop));
    sellSigned({ hash: ethers.keccak256(swapRaw), nonce: Number(swapPop.nonce) });
    if (!ctx.wallet.provider) throw new Error('the wallet has no provider to broadcast the V3 fallback sell through');
    // OD-89 (AUD-TX-070, D-04): a broadcast that got no answer may have been accepted, so it is settled below like a sent
    // one, the wallet lock held; a refusal the node answered is thrown.
    const stx = await broadcastSigned(ctx.wallet.provider, swapRaw, (err, signed) =>
        ctx.log.warn(
            { err, token: tokenAddress, reason, dexType: 'v3', signedTxHash: signed.hash, nonce: signed.nonce, op: 'exit.fallback.public.unconfirmed' },
            'The V3 fallback sell broadcast did not answer (timeout or transport failure) and may have been accepted: settling it with the wallet lock held',
        ),
    );
    sent();
    // An upgraded routine exit takes its own stuck sell over with a sell rebuilt with anti-rug
    // settings: the balance still held, a fresh quote, the anti-rug slippage floor (never 0: no
    // usable quote means no rebuild).
    const rebuildAntiRug = async (): Promise<TransactionRequest> => {
        const held: bigint = await token.balanceOf(ctx.wallet.address);
        const quote = await sellQuoteForFloor(ctx, position, held);
        if (quote === null) throw new Error('the V3 fallback rebuild has no usable quote for its floor');
        const antiRugFloor = floorFromQuote(quote, pctToBps(Math.min(fallbackSlippagePct('anti-rug'), 99)));
        const antiRugDeadline = Math.floor(Date.now() / 1000) + PUBLIC_SELL_DEADLINE_SEC;
        return { ...(await swapRouter.multicall.populateTransaction(antiRugDeadline, [swapData(held, antiRugFloor)])), from: undefined };
    };
    const minedHash = await settleExitSend(ctx, stx, {
        reason,
        ticket: lockOpts.ticket,
        what: 'sell',
        tokenAddress,
        rebuild: rebuildAntiRug,
        onSigned: rec?.onSettleSigned,
    });
    ctx.log.info(
        { token: tokenAddress, reason, dexType: 'v3', txHash: minedHash, signedTxHash: stx.hash, op: 'exit.fallback.public.mined' },
        'V3 public-mempool fallback sell mined',
    );
    return minedHash;
}
