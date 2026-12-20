import { ethers } from 'ethers';
import type { Contract, TransactionRequest } from 'ethers';
import { FloorRefused, floorFromQuote, pctToBps } from '../submission/minOut.ts';
import type { ChainContext, DexConfigV2 } from '../chain/index.ts';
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

export interface PublicFallbackV2Run {
    readonly dex: DexConfigV2;
    readonly tokenAddress: string;
    readonly heldBalance: bigint;
    readonly reason: FullSellReason;
    readonly ref: PositionRef;
    readonly lockOpts: NonceLockOptions;
    readonly rec: ExitAttemptRecorder | undefined;
    readonly sellSigned: (a: AttemptSigned) => void;
    readonly path: string[];
    slippagePct: number;
    readonly floorFor: (amount: bigint, slippage: number) => Promise<{ ok: true; quote: bigint; floor: bigint } | { ok: false; cause: string }>;
    readonly refuse: (cause: string, stage: string) => { sent: false; cause: string };
    readonly sent: () => void;
}

export function openPublicFallbackV2Run(
    ctx: ChainContext,
    sellLock: SellLockHeld,
    dex: DexConfigV2,
    tokenAddress: string,
    heldBalance: bigint,
    reason: FullSellReason,
    ref: PositionRef,
    lockOpts: NonceLockOptions,
    onSent: () => void,
    rec: ExitAttemptRecorder | undefined,
    beforeSend: (() => void) | undefined,
): PublicFallbackV2Run {
    // Plan 24-28 slice 2 (AUD-API-032, the WR-39 window on the fallback): `beforeSend` runs synchronously after the
    // sell is signed and before anything of it is sent (on the takeover path too, through its onSigned); a throw there
    // (a dashboard sell whose budget ended during the body's own reads) broadcasts nothing.
    // Plan 24-30 (D-600): a bloXroute nonce cancel is not this sell: recorded, never refused by beforeSend. Plan 24-31
    // (T-24-11213, D-635): nor is a D-57 taker's transaction tagged takeover (fallbackSellSignedHook).
    const sellSigned = fallbackSellSignedHook(beforeSend, rec?.onSigned);
    const path = [tokenAddress, ctx.chain.wethAddress];
    const position: SellQuotePosition = { dex, tokenAddress, feeTier: null, ref };

    // Fresh net-of-tax quote → reason-aware floor (anti-rug widens to maximize landing), never 0.
    const floorFor = async (amount: bigint, slippage: number): Promise<{ ok: true; quote: bigint; floor: bigint } | { ok: false; cause: string }> => {
        const quote = await sellQuoteForFloor(ctx, position, amount);
        if (quote === null) return { ok: false, cause: 'the V2 quote of the held amount failed or was 0' };
        try {
            return { ok: true, quote, floor: floorFromQuote(quote, pctToBps(slippage)) };
        } catch (e) {
            if (e instanceof FloorRefused) return { ok: false, cause: e.message };
            throw e;
        }
    };
    const refuse = (cause: string, stage: string): { sent: false; cause: string } => {
        ctx.log.error(
            { token: tokenAddress, ...positionLogFields(ref), reason, amountIn: heldBalance.toString(), cause, stage, op: 'exit.sell.no-floor' },
            'V2 public fallback NOT sent: no usable floor (a public sell never uses a 0 floor); the position stays held and armed',
        );
        return { sent: false, cause };
    };
    // Plan 24-17 Task 5 (AUD-EXIT-007, D-35): each signed send of the fallback reports to the exit's
    // signedAny flag (onSent), and the fallback's alert goes out with its first one, so a fallback that
    // signs nothing (its gas estimate reverted) sends no alert of its own.
    let fallbackAnnounced = false;
    const sent = (): void => {
        onSent();
        if (fallbackAnnounced) return;
        fallbackAnnounced = true;
        alertNoWait(
            ctx,
            `*[EXIT FALLBACK → PUBLIC]* ${reason}: private escalation did not land — selling on the public mempool ` +
                `(slippage ${run.slippagePct}%). Remediation: if this recurs at calm gas, raise MEV_SELL_MAX_PRIORITY_FEE_GWEI ` +
                `or inspect relay inclusion.`,
        );
    };
    const run: PublicFallbackV2Run = {
        dex,
        tokenAddress,
        heldBalance,
        reason,
        ref,
        lockOpts,
        rec,
        sellSigned,
        path,
        slippagePct: fallbackSlippagePct(reason),
        floorFor,
        refuse,
        sent,
    };
    return run;
}

export async function approveFallbackV2(
    ctx: ChainContext,
    run: PublicFallbackV2Run,
    sellLock: SellLockHeld,
    held: NonceLockHeld,
    token: Contract,
    currentAllowance: bigint,
): Promise<void> {
    const { dex, tokenAddress, heldBalance, reason, lockOpts, sent } = run;
    // Plan 24-12 Task 10 (D-57; plan check round 3): every exit acquisition body reads its
    // takeover grant first, whatever its call-time reason (a promoted waiter can hold one).
    const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
    const buildApprove = async (): Promise<TransactionRequest> => ({
        ...(await token.approve.populateTransaction(dex.routerAddress, heldBalance)),
        from: undefined,
    });
    if (takeover !== null && (await sendAsTakeover(ctx, takeover, buildApprove, tokenAddress, 'approval')) !== null) {
        sent();
        return;
    }
    // Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31, D-17): the fallback's approval precedes a public
    // sell, so it stays public (it announces nothing the sell itself does not, and needs no relay
    // that may be the reason the private leg missed), capped by the exit leg's total ceiling.
    const approveLeg = exitSettleLeg({ reason, ticket: lockOpts.ticket });
    // OD-91 (AUD-TX-071, D-04): each approval is signed first and then broadcast (the steps token.approve(...) runs), so one
    // whose broadcast got no answer is settled below like a sent one, the wallet lock held; a refusal is thrown.
    const unanswered = (err: unknown, signed: SentTransaction): void =>
        ctx.log.warn(
            { err, token: tokenAddress, reason, signedTxHash: signed.hash, nonce: signed.nonce, op: 'exit.approval.unconfirmed' },
            'The fallback approval broadcast did not answer (timeout or transport failure) and may have been accepted: settling it with the wallet lock held',
        );
    // AUD-EXIT-024 (OD-37, D-31): as in approvePrivatelyLocked, reset first only when the token
    // needs it: over a non-zero allowance the direct approval is estimated, and on an execution
    // revert or a failed estimate approve(router, 0) is sent (public, capped, D-92) and settled
    // before approve(router, held).
    if (currentAllowance > 0n) {
        const estimate = await directApprovalEstimate(ctx, tokenAddress, dex.routerAddress, heldBalance);
        if (estimate === 'ok') {
            ctx.log.info(
                {
                    op: 'approval.direct',
                    token: tokenAddress,
                    spender: dex.routerAddress,
                    current: currentAllowance.toString(),
                    amount: heldBalance.toString(),
                    caller: 'exitEngine.publicFallback',
                },
                'Fallback approval over a short non-zero allowance: the direct approval estimates, sent alone',
            );
        } else {
            ctx.log.info(
                {
                    op: 'approval.reset-first',
                    token: tokenAddress,
                    spender: dex.routerAddress,
                    current: currentAllowance.toString(),
                    amount: heldBalance.toString(),
                    estimate,
                    caller: 'exitEngine.publicFallback',
                },
                'Fallback approval over a short non-zero allowance: the direct approval would not execute here, so the allowance is reset to 0 first',
            );
            const zeroFees = await publicFeeOverrides(ctx, approveLeg, { alert: (m) => sendCtxAlert(ctx, m), logSink: ctx.log });
            const zeroRaw = await ctx.wallet.signTransaction(
                await unsignedSend(ctx.wallet, await token.approve.populateTransaction(dex.routerAddress, 0n, zeroFees)),
            );
            const zeroTx = await broadcastSigned(ctx.wallet.provider, zeroRaw, unanswered);
            sent();
            const buildZero = async (): Promise<TransactionRequest> => ({
                ...(await token.approve.populateTransaction(dex.routerAddress, 0n)),
                from: undefined,
            });
            await settleExitSend(ctx, zeroTx, {
                reason,
                ticket: lockOpts.ticket,
                what: 'approval',
                tokenAddress,
                spender: dex.routerAddress,
                rebuild: buildZero,
            });
        }
    }
    const approveFees = await publicFeeOverrides(ctx, approveLeg, { alert: (m) => sendCtxAlert(ctx, m), logSink: ctx.log });
    const approveRaw = await ctx.wallet.signTransaction(
        await unsignedSend(ctx.wallet, await token.approve.populateTransaction(dex.routerAddress, heldBalance, approveFees)),
    );
    const approveTx = await broadcastSigned(ctx.wallet.provider, approveRaw, unanswered);
    sent();
    // Plan 24-12 Task 12 (AUD-EXIT-009; D-04, D-05, D-57, D-58): settled through the settle helper.
    await settleExitSend(ctx, approveTx, {
        reason,
        ticket: lockOpts.ticket,
        what: 'approval',
        tokenAddress,
        spender: dex.routerAddress,
        rebuild: buildApprove,
    });
}

export async function swapFallbackV2(
    ctx: ChainContext,
    run: PublicFallbackV2Run,
    sellLock: SellLockHeld,
    nonceHeld: NonceLockHeld,
    token: Contract,
    router: Contract,
    minOut: bigint,
    deadline: number,
): Promise<string> {
    const { tokenAddress, heldBalance, reason, ref, lockOpts, rec, sellSigned, path, floorFor, sent } = run;
    // Plan 24-12 Task 10 (D-57): the takeover grant first (see the approval body above).
    const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
    // Plan 24-27 Task 5 (AUD-EXIT-037, WR-12): an anti-rug exit of the token may have promoted this routine
    // exit since the fallback began (its quote, its approval, its wait for this lock). The swap is then an
    // anti-rug sell: its floor is taken again at the anti-rug slippage, and it is priced on the anti-rug leg.
    const upgraded = await adoptFallbackUpgrade(ctx, { reason, ticket: lockOpts.ticket, tokenAddress, ref, slippagePct: run.slippagePct }, (pct) =>
        floorFor(heldBalance, pct),
    );
    if (upgraded !== null) {
        run.slippagePct = upgraded.slippagePct;
        minOut = upgraded.floor;
    }
    if (takeover !== null) {
        // Plan 24-17 Task 10 (D-57): the taker's attempt records the stuck hashes it races (contested).
        rec?.contest(takeover.payload.hashes);
        const taken = await sendAsTakeover(
            ctx,
            takeover,
            async () => ({
                ...(await router.swapExactTokensForETHSupportingFeeOnTransferTokens.populateTransaction(
                    heldBalance,
                    minOut,
                    path,
                    ctx.wallet.address,
                    deadline,
                )),
                from: undefined,
            }),
            tokenAddress,
            'sell',
            sellSigned,
        );
        rec?.clearContest();
        if (taken !== null) {
            sent();
            ctx.log.info(
                { token: tokenAddress, reason, txHash: taken, op: 'exit.fallback.public.mined' },
                'Public-mempool fallback sell mined (on the lent nonce)',
            );
            return taken;
        }
    }
    // AUD-TX-019 (OD-55, D-17): the fee ethers would fill, clamped to the leg's total gas-price
    // ceiling (the anti-rug one for an anti-rug exit, or a routine one promoted to it, AUD-EXIT-037); above it
    // the sell is not sent (alerted).
    const feeOverrides = await publicFeeOverrides(ctx, exitSettleLeg({ reason, ticket: lockOpts.ticket }), {
        alert: (m) => sendCtxAlert(ctx, m),
        logSink: ctx.log,
    });
    // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): signed, recorded in the exit attempt, then broadcast.
    // The steps the wallet's own sendTransaction runs (populate, drop `from`, sign, broadcast through the
    // wallet's provider), so the signed bytes and the RPC calls are the same, with the signed hash reported to
    // the exit attempt in between (a throw there broadcasts nothing).
    const swapReq = await router.swapExactTokensForETHSupportingFeeOnTransferTokens.populateTransaction(
        heldBalance,
        minOut,
        path,
        ctx.wallet.address,
        deadline,
        feeOverrides,
    );
    const swapPop = await ctx.wallet.populateTransaction(swapReq);
    delete swapPop.from;
    const swapRaw = await ctx.wallet.signTransaction(ethers.Transaction.from(swapPop));
    sellSigned({ hash: ethers.keccak256(swapRaw), nonce: Number(swapPop.nonce) });
    if (!ctx.wallet.provider) throw new Error('the wallet has no provider to broadcast the fallback sell through');
    // OD-89 (AUD-TX-070, D-04): a broadcast that got no answer may have been accepted, so it is settled below like a sent
    // one, the wallet lock held; a refusal the node answered is thrown.
    const stx = await broadcastSigned(ctx.wallet.provider, swapRaw, (err, signed) =>
        ctx.log.warn(
            { err, token: tokenAddress, reason, signedTxHash: signed.hash, nonce: signed.nonce, op: 'exit.fallback.public.unconfirmed' },
            'The fallback sell broadcast did not answer (timeout or transport failure) and may have been accepted: settling it with the wallet lock held',
        ),
    );
    sent();
    // Plan 24-12 Task 12 (AUD-EXIT-009, AUD-EXIT-010; OD-54, OD-42; D-04, D-05, D-36, D-57, D-58): the
    // fallback sell settles through the settle helper (was an unbounded wait() whose errors fell into
    // the generic catch): our own repriced copy that mined is our sell under its hash, a status-0
    // receipt is recorded as a revert naming its hash. An upgraded routine exit (antirug-takeover-due)
    // takes its own stuck sell over with a sell rebuilt with anti-rug settings: a fresh quote and the
    // anti-rug slippage floor (MEV_SELL_ANTIRUG_SLIPPAGE_PCT), for the balance still held. Plan 24-27
    // (AUD-EXIT-030, AUD-EXIT-031, D-250): floored at the net-of-tax quote and never 0, as the V3
    // fallback's rebuild (no usable floor means no rebuild).
    const rebuildAntiRug = async (): Promise<TransactionRequest> => {
        const held: bigint = await token.balanceOf(ctx.wallet.address);
        const g = await floorFor(held, fallbackSlippagePct('anti-rug'));
        if (!g.ok) throw new Error(`the V2 fallback rebuild has no usable floor: ${g.cause}`);
        const antiRugMinOut = g.floor;
        const antiRugDeadline = Math.floor(Date.now() / 1000) + PUBLIC_SELL_DEADLINE_SEC;
        return {
            ...(await router.swapExactTokensForETHSupportingFeeOnTransferTokens.populateTransaction(
                held,
                antiRugMinOut,
                path,
                ctx.wallet.address,
                antiRugDeadline,
            )),
            from: undefined,
        };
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
        { token: tokenAddress, reason, txHash: minedHash, signedTxHash: stx.hash, op: 'exit.fallback.public.mined' },
        'Public-mempool fallback sell mined',
    );
    return minedHash;
}
