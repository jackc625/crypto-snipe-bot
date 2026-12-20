// src/utils/privateApproval.ts
// Phase 24 plan 24-16 Task 4 (AUD-EXIT-004, card OD-37, rulings D-31 and D-17; D-57 and D-58 for the
// takeover path, cards OD-17 and OD-54): every exit-time approval and the approval made right after a
// buy (approve-at-buy) is sent privately and capped, under the wallet's nonce lock.
//
// - approvePrivatelyLocked(ctx, token, spender, amount, leg): for a caller that already holds the
//   wallet's lock (an exit's approval wrap). It asserts the lock is held by this call chain
//   (currentNonceLockScope) and never acquires it again (a nested acquire would throw
//   NONCE_LOCK_REENTRANT), so each exit-time approval signs under exactly one acquisition: its wrap's,
//   in the lane the exit's reason gives it (src/exitEngine.ts nonceLockOptsForExit).
// - approvePrivately(ctx, token, spender, amount, leg): for a caller that holds no lock
//   (approve-at-buy): withNonceLock(chain, wallet, approvePrivatelyLocked, { lane: 'routine', op: 'approve.private' }).
//
// The route is the chain's MEV strategy (Flashbots on ETH, bloXroute on BSC) on the given leg: 'sell'
// for a routine exit and approve-at-buy (the routine total ceiling), 'antirug-sell' for an anti-rug
// exit (its higher ceiling, D-17). The strategy prices the approval by its leg's ceilings and settles
// it with its own reconciliation; on the 'sell' leg it is a routine escalation that steps aside at an
// attempt boundary, once its current attempt can no longer land, for a queued anti-rug op (24-05's
// stepAside), so an anti-rug sell waits at most one attempt window behind approve-at-buy. On a
// public-only chain (the passthrough strategy) the approval is a public send capped by the leg's
// ceiling (publicFeeOverrides) and settled under the lock: by the exit engine's settleExitSend (it is
// handed back as sent-public) or, for approve-at-buy, here by settleUnderLock with kind 'approval'
// (D-04, D-05), where a queued anti-rug op takes its nonce over (D-57, D-58: preempted-by-antirug).
//
// D-57 (same-token approval): an approval wrap that was handed a takeover grant
// (src/utils/txSettle.ts currentTakeover) signs on the grant's nonce through the strategy's takeover
// input (pinned nonce, the grant's bid floor under the anti-rug ceiling, its hash recorded before any
// send), so a settling approval of the same token is re-sent at the anti-rug fee and the sell follows
// on the next nonce in its own acquisition.

import { Contract, Interface, isError, type TransactionRequest } from 'ethers';
import type { ChainContext } from '../chain/index.ts';
import { ERC20_ABI } from '../infra/abis.ts';
import { readEnvNumber } from '../config/envNumber.ts';
import { currentNonceLockScope, withNonceLock } from '../infra/concurrency/nonceAuthority.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { publicFeeOverrides } from './mev/reconciliation.ts';
import type { BroadcastHandle, TakeoverInput } from './mev/types.ts';
import { broadcastSigned, unsignedSend } from './broadcastSigned.ts';
import { currentTakeover, settleTakeover, settleUnderLock, type SentTransaction, type TakeoverPayload } from './txSettle.ts';
import type { NonceTakeoverGrant } from '../infra/concurrency/nonceAuthority.ts';
import { sendTxWithRetry } from './txManager.ts';
import { withTimeout } from '../infra/withTimeout.ts';

/** The fee leg an approval is priced on: the leg of the exit it serves ('sell' for approve-at-buy). */
export type ApprovalLeg = 'sell' | 'antirug-sell';

/** What an approval came to. */
export type ApprovalResult =
    | { kind: 'approved'; hash: string }
    | { kind: 'preempted-by-antirug'; nonce: number; cancelledHashes: string[]; takeoverHash: string; takenBy: string }
    /** Public-only chain with publicSettle 'caller': the approval was sent; the caller settles it under its lock. */
    | { kind: 'sent-public'; sent: SentTransaction; rebuild: () => Promise<TransactionRequest> };

export interface ApprovalOptions {
    /** The caller, named in the not-locked error and the logs. */
    caller?: string;
    /**
     * Public-only chains: 'here' (default) settles the sent approval with settleUnderLock (kind 'approval');
     * 'caller' returns it as sent-public so the caller settles it with its own settle (the exit engine's
     * settleExitSend, which also handles an anti-rug upgrade of the exit).
     */
    publicSettle?: 'here' | 'caller';
    /**
     * AUD-EXIT-024 (OD-37, D-31): the allowance the caller just read for this spender (ensureApproval).
     * Omitted (approve-at-buy), the direct approval's estimate alone decides whether to reset first.
     */
    currentAllowance?: bigint;
}

/**
 * AUD-EXIT-024 (OD-37, D-31): would approve(spender, amount) execute? Asked with eth_estimateGas through
 * the bot's bounded provider (RPC_TIMEOUT_MS), inside the caller's lock: 'ok' when it estimates, 'revert'
 * when the node reports an execution revert (CALL_EXCEPTION), 'failed' for any other error or a timeout.
 */
export async function directApprovalEstimate(ctx: ChainContext, token: string, spender: string, amount: bigint): Promise<'ok' | 'revert' | 'failed'> {
    const data = new Interface(ERC20_ABI).encodeFunctionData('approve', [spender, amount]);
    try {
        await withTimeout(
            () => ctx.httpProvider.estimateGas({ from: ctx.wallet.address, to: token, data }),
            readEnvNumber('RPC_TIMEOUT_MS'),
            `approve estimate (${token})`,
        );
        return 'ok';
    } catch (err) {
        return isError(err, 'CALL_EXCEPTION') ? 'revert' : 'failed';
    }
}

/**
 * AUD-EXIT-024 (OD-37, D-31): whether the direct approval is estimated before it is sent: the allowance is non-zero and
 * short of the amount, or not known (approve-at-buy reads none). A zero allowance needs no reset for any token.
 */
function needsResetCheck(current: bigint | undefined, amount: bigint): boolean {
    return current === undefined || (current > 0n && current < amount);
}

/** Private attempts of an approval: the routine exit budget on the 'sell' leg, one on the anti-rug leg. */
function approvalAttempts(leg: ApprovalLeg): number {
    return leg === 'antirug-sell' ? 1 : readEnvNumber('MEV_SELL_FALLBACK_ATTEMPTS');
}

/** The strategy input of a takeover (BroadcastHandle.takeover) from a grant. */
function takeoverInputOf(t: { grant: NonceTakeoverGrant; payload: TakeoverPayload }, token: string): TakeoverInput {
    return {
        nonce: t.grant.nonce,
        previousBid: t.payload.previousBid,
        ceilings: t.payload.ceilings,
        priorHashes: t.payload.hashes,
        token,
        recordSigned: (hash, nonce, info) => t.payload.recordSigned(hash, nonce, info),
        withdrawSigned: (hash) => t.payload.withdrawSigned(hash),
        settle: (r) => t.grant.settle(r),
    };
}

/**
 * Approve `spender` for `amount` of `token`, privately and capped by `leg`'s ceilings, for a caller that
 * already holds the wallet's nonce lock (see the file header). Throws when the lock is not held by this
 * call chain (a programming error), and when the approval does not land (the caller's catch decides).
 */
export async function approvePrivatelyLocked(
    ctx: ChainContext,
    token: string,
    spender: string,
    amount: bigint,
    leg: ApprovalLeg,
    opts: ApprovalOptions = {},
): Promise<ApprovalResult> {
    const caller = opts.caller ?? 'unnamed caller';
    if (currentNonceLockScope(ctx.chain.name, ctx.wallet.address) === null) {
        throw new Error(
            `approvePrivatelyLocked (${caller}): the wallet nonce lock is not held by this call chain; an approval is never signed outside withNonceLock`,
        );
    }
    const erc20 = new Contract(token, ERC20_ABI, ctx.wallet);
    const buildFor = (value: bigint) => async (): Promise<TransactionRequest> => ({
        ...(await erc20.approve.populateTransaction(spender, value)),
        from: undefined,
    });

    // D-57 / D-58: an approval wrap handed a takeover grant signs on the lent nonce through the strategy's
    // takeover input, unless that nonce was already consumed (the settling transaction mined: lost race).
    const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
    if (takeover !== null) {
        const latest = Number(BigInt(String(await ctx.httpProvider.send('eth_getTransactionCount', [ctx.wallet.address, 'latest']))));
        if (latest > takeover.grant.nonce) {
            settleTakeover(takeover, { status: 'lost-race' });
            ctx.log.warn(
                { op: 'tx.takeover.lost-race', token, nonce: takeover.grant.nonce, latest, what: 'approval', caller },
                'The lent nonce was consumed before this approval signed (the settling transaction mined): approving on the next nonce at the normal bid',
            );
        } else {
            // Plan 24-27 Task 6 (AUD-EXIT-041, WR-16): the reset-first rule (AUD-EXIT-024, below) holds on the lent
            // nonce too. When the direct approval does not estimate over a short non-zero (or unknown) allowance, the
            // lent nonce carries approve(spender, 0) and approve(spender, amount) follows on the next nonce, on this
            // route and leg, under this lock; otherwise the lent nonce carries approve(spender, amount) alone.
            const resetFirst = needsResetCheck(opts.currentAllowance, amount) && (await directApprovalEstimate(ctx, token, spender, amount)) !== 'ok';
            if (resetFirst) {
                ctx.log.info(
                    {
                        op: 'approval.reset-first',
                        token,
                        spender,
                        current: opts.currentAllowance === undefined ? 'unknown' : opts.currentAllowance.toString(),
                        amount: amount.toString(),
                        caller,
                        takeover: true,
                    },
                    'Takeover approval: the direct approval would not execute here (or could not be estimated), so the lent nonce resets the allowance to 0 first',
                );
            }
            const lentValue = resetFirst ? 0n : amount;
            const handle: BroadcastHandle = { leg: 'antirug-sell', takeover: takeoverInputOf(takeover, token), token };
            const hash = await sendTxWithRetry(buildFor(lentValue), ctx, 0, undefined, undefined, undefined, handle);
            ctx.log.info(
                { op: 'approval.private.taken-over', token, spender, amount: lentValue.toString(), hash, nonce: takeover.grant.nonce, caller },
                'Approval signed on the lent nonce (D-57 takeover)',
            );
            if (!resetFirst) return { kind: 'approved', hash };
            return sendOneApproval(amount, opts.publicSettle !== 'caller');
        }
    }

    // AUD-EXIT-024 (OD-37, D-31): reset first only when the token needs it. The direct approval is
    // estimated first when the allowance is non-zero and short of the amount (an exit-time approval passes
    // the allowance it just read), or is not known (approve-at-buy, which reads none: with a 0 allowance
    // the direct approval estimates for every token, so only a token that needs a reset, or a failed
    // estimate, takes the two-step path). It is sent alone when it estimates; on an execution revert (a
    // token that requires a reset to 0, the USDT pattern) or a failed estimate (RPC error or timeout: the
    // two-step path is safe for every token) approve(spender, 0) is sent and settled first, then
    // approve(spender, amount). Both go on this route and leg, under this lock.
    const current = opts.currentAllowance;
    if (needsResetCheck(current, amount)) {
        const estimate = await directApprovalEstimate(ctx, token, spender, amount);
        const fields = { token, spender, current: current === undefined ? 'unknown' : current.toString(), amount: amount.toString(), caller };
        if (estimate === 'ok') {
            if (current !== undefined)
                ctx.log.info({ op: 'approval.direct', ...fields }, 'Approval over a short non-zero allowance: the direct approval estimates, sent alone');
        } else {
            ctx.log.info(
                { op: 'approval.reset-first', ...fields, estimate },
                'Approval: the direct approval would not execute here (or could not be estimated), so the allowance is reset to 0 first',
            );
            const zero = await sendOneApproval(0n, true);
            if (zero.kind !== 'approved') return zero;
        }
    }
    return sendOneApproval(amount, opts.publicSettle !== 'caller');

    /** One approval of `value` on this route and leg; `settleHere` false hands a public send back. */
    async function sendOneApproval(value: bigint, settleHere: boolean): Promise<ApprovalResult> {
        if (ctx.chain.mevStrategy === 'passthrough') {
            // A public-only chain: a public send capped by the leg's total ceiling, settled under the lock.
            const fees = await publicFeeOverrides(ctx, leg, { alert: (m) => sendCtxAlert(ctx, m), logSink: ctx.log });
            // OD-91 (AUD-TX-071, D-04): signed first, then broadcast (the steps erc20.approve(...) runs), so an approval whose
            // broadcast got no answer is settled like a sent one, the wallet lock held; a refusal is thrown.
            const raw = await ctx.wallet.signTransaction(await unsignedSend(ctx.wallet, await erc20.approve.populateTransaction(spender, value, fees)));
            const sent = await broadcastSigned(ctx.wallet.provider, raw, (err, signed) =>
                ctx.log.warn(
                    { err, token, spender, signedTxHash: signed.hash, nonce: signed.nonce, caller, op: 'approval.public.unconfirmed' },
                    'The approval broadcast did not answer (timeout or transport failure) and may have been accepted: settling it with the wallet lock held',
                ),
            );
            if (!settleHere) return { kind: 'sent-public', sent, rebuild: buildFor(value) };
            const outcome = await settleUnderLock(sent, ctx.wallet, ctx, leg, { kind: 'approval', token, spender, what: 'approval' });
            switch (outcome.kind) {
                case 'mined':
                    return { kind: 'approved', hash: outcome.hash };
                case 'preempted-by-antirug':
                    return {
                        kind: 'preempted-by-antirug',
                        nonce: outcome.nonce,
                        cancelledHashes: outcome.cancelledHashes,
                        takeoverHash: outcome.takeoverHash,
                        takenBy: outcome.takenBy,
                    };
                case 'reverted':
                    throw new Error(`the approval ${outcome.hash} of ${token} mined but reverted (status 0)`);
                case 'nonce-consumed':
                    throw new Error(
                        `the approval of ${token} at nonce ${outcome.nonce} did not mine: the nonce was consumed by ${outcome.hash ?? 'a transaction the bot could not find'}`,
                    );
                default:
                    throw new Error(`approvePrivatelyLocked: unexpected settle outcome ${outcome.kind} for the approval of ${token}`);
            }
        }

        // The chain's private route on the approval's leg; a routine approval steps aside for a queued
        // anti-rug op at an attempt boundary (sellEscalation), exactly as a routine sell escalation does.
        const handle: BroadcastHandle = { leg, token, ...(leg === 'sell' ? { sellEscalation: true } : {}) };
        const hash = await sendTxWithRetry(buildFor(value), ctx, approvalAttempts(leg) - 1, undefined, undefined, undefined, handle);
        ctx.log.info({ op: 'approval.private.landed', token, spender, amount: value.toString(), leg, hash, caller }, 'Private approval landed');
        return { kind: 'approved', hash };
    }
}

/**
 * {@link approvePrivatelyLocked} for a caller that holds no lock: it takes the wallet's lock once, in the
 * routine lane (op approve.private).
 */
export function approvePrivately(
    ctx: ChainContext,
    token: string,
    spender: string,
    amount: bigint,
    leg: ApprovalLeg,
    opts: ApprovalOptions = {},
): Promise<ApprovalResult> {
    return withNonceLock(ctx.chain.name, ctx.wallet.address, () => approvePrivatelyLocked(ctx, token, spender, amount, leg, opts), {
        lane: 'routine',
        op: 'approve.private',
    });
}
