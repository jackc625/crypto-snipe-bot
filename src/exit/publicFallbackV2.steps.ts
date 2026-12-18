import type { Contract, TransactionRequest } from 'ethers';
import { FloorRefused, floorFromQuote, pctToBps } from '../submission/minOut.ts';
import type { ChainContext, DexConfigV2 } from '../chain/index.ts';
import type { SellLockHeld } from '../infra/concurrency/exitManager.ts';
import type { NonceLockHeld, NonceLockOptions } from '../infra/concurrency/nonceAuthority.ts';
import { currentTakeover } from '../submission/txSettle.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { publicFeeOverrides } from '../submission/mev/reconciliation.ts';
import { directApprovalEstimate } from '../submission/privateApproval.ts';
import { positionLogFields, type PositionRef } from '../chain/positionRef.ts';
import { alertNoWait } from './log.ts';
import { type FullSellReason, fallbackSlippagePct } from './sellPolicy.ts';
import { type AttemptSigned, fallbackSellSignedHook, type ExitAttemptRecorder } from './attemptRecorder.ts';
import { sendAsTakeover, exitSettleLeg, settleExitSend } from './sellTx.ts';
import { type SellQuotePosition, sellQuoteForFloor } from './sellFloor.ts';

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
            const zeroTx = await token.approve(dex.routerAddress, 0n, zeroFees);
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
    const approveTx = await token.approve(dex.routerAddress, heldBalance, approveFees);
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
