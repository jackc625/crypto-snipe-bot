import { Contract } from 'ethers';
import type { TransactionRequest } from 'ethers';
import type { ChainContext, DexConfigV2, DexConfigV3 } from '../chain/index.ts';
import { ERC20_ABI, ROUTER_ABI, V3_SWAP_ROUTER_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import { antiRugUpgradeRequested, whenAntiRugUpgradeRequested } from '../infra/concurrency/exitManager.ts';
import { withNonceLock, type NonceLockOptions, type NonceLockTicket } from '../infra/concurrency/nonceAuthority.ts';
import { currentTakeover, settleTakeover, settleUnderLock, type SentTransaction, type TakeoverPayload } from '../submission/txSettle.ts';
import type { NonceTakeoverGrant } from '../infra/concurrency/nonceAuthority.ts';
import type { BroadcastHandle, FinalityHandler, TakeoverInput } from '../submission/mev/types.ts';
import { TakeoverLostRaceError } from '../submission/mev/types.ts';
import { sendTxWithRetry, escalatePrivateSell, type PrivateSellResult } from '../submission/txManager.ts';
import { approvePrivatelyLocked } from '../submission/privateApproval.ts';
import { type FullSellReason, SELL_TX_DEADLINE_SEC } from './sellPolicy.ts';
import { ExitAttemptRecorder } from './attemptRecorder.ts';

/**
 * Build a TransactionRequest for a V2 swapExactTokensForETHSupportingFeeOnTransferTokens call.
 * Used as txBuilder argument to sendTxWithRetry.
 *
 * Plan 24-16 Task 3 (AUD-EXIT-006, OD-39, D-34; the D-34 fork premise agrees): the private full and
 * partial V2 sells use the fee-on-transfer-safe router call, as the public fallback already did, so a
 * token that takes a transfer tax can still be sold privately (the plain call reverts with
 * 'UniswapV2: K' on a taxed token, 24-FORK-RESULTS.json D-34 row).
 *
 * Plan 24-16 Task 1 (AUD-EXIT-001, OD-14, D-28): `minOut` gives the sell's amountOutMin at build time:
 * a routine sell's floor from a fresh sell quote, or 0 for an anti-rug exit (privateSellMinOut).
 *
 * Plan 24-16 Task 7: exported, unchanged, for the post-fix production sell replay on the fork
 * (test/fork/phase24/production-sell-replay.fork.test.ts).
 */
export function buildV2SellTx(
    dex: DexConfigV2,
    tokenAddress: string,
    wethAddress: string,
    walletAddress: string,
    amount: bigint,
    gasLimit: bigint,
    minOut: () => bigint,
): () => Promise<TransactionRequest> {
    return async () => {
        const router = new Contract(dex.routerAddress, ROUTER_ABI);
        const path = [tokenAddress, wethAddress];
        const deadline = Math.floor(Date.now() / 1000) + SELL_TX_DEADLINE_SEC;
        const data = router.interface.encodeFunctionData('swapExactTokensForETHSupportingFeeOnTransferTokens', [
            amount,
            minOut(),
            path,
            walletAddress,
            deadline,
        ]);
        return {
            to: dex.routerAddress,
            data,
            gasLimit,
        };
    };
}

/**
 * Build a TransactionRequest for a V3 exactInputSingle via multicall.
 * Used as txBuilder argument to sendTxWithRetry.
 *
 * Plan 24-16 Task 1 (AUD-EXIT-001, OD-14, D-28): `minOut` gives amountOutMinimum at build time (see
 * buildV2SellTx). Exported for the fork replay (Plan 24-16 Task 7), unchanged.
 */
export function buildV3SellTx(
    dex: DexConfigV3,
    tokenAddress: string,
    wethAddress: string,
    walletAddress: string,
    amount: bigint,
    feeTier: number,
    gasLimit: bigint,
    minOut: () => bigint,
): () => Promise<TransactionRequest> {
    return async () => {
        const v3Router = new Contract(dex.swapRouterAddress, V3_SWAP_ROUTER_ABI);
        const swapParams = {
            tokenIn: tokenAddress,
            tokenOut: wethAddress,
            fee: feeTier,
            recipient: walletAddress,
            amountIn: amount,
            amountOutMinimum: minOut(),
            sqrtPriceLimitX96: 0n,
        };
        const swapData = v3Router.interface.encodeFunctionData('exactInputSingle', [swapParams]);
        const deadline = Math.floor(Date.now() / 1000) + SELL_TX_DEADLINE_SEC;
        const data = v3Router.interface.encodeFunctionData('multicall', [deadline, [swapData]]);
        return {
            to: dex.swapRouterAddress,
            data,
            gasLimit,
        };
    };
}

/** A takeover grant handed to the calling exit acquisition, with its payload (src/utils/txSettle.ts). */
type ExitTakeover = { grant: NonceTakeoverGrant; payload: TakeoverPayload };

/** The strategy input of a takeover (BroadcastHandle.takeover) from a grant. */
export function takeoverInput(t: ExitTakeover, token?: string): TakeoverInput {
    return {
        nonce: t.grant.nonce,
        previousBid: t.payload.previousBid,
        ceilings: t.payload.ceilings,
        priorHashes: t.payload.hashes,
        token,
        recordSigned: (hash, nonce, info) => {
            t.payload.recordSigned(hash, nonce, info);
        },
        withdrawSigned: (hash) => {
            t.payload.withdrawSigned(hash);
        },
        settle: (r) => {
            t.grant.settle(r);
        },
    };
}

/**
 * Plan 24-12 Task 10 (D-57, D-58; OD-17, OD-54): send `build()`'s public transaction (an approval or the
 * public fallback sell) as the takeover of the lent nonce, through the public route with the takeover input
 * (it signs on the nonce at the replacement bump over the settling transaction, records its hash before any
 * send, and settles the grant). Returns its hash, or null when this exit signs normally instead: no grant,
 * or the nonce already consumed (the settling transaction mined: the grant is settled lost-race). Task 12:
 * the public route on every chain (BroadcastHandle.publicRoute: the passthrough strategy, since ensureApproval and
 * executePublicFallbackSell send these transactions straight to the node on a Flashbots or bloXroute chain too); a
 * private sell's takeover goes through the chain's own strategy (submitPrivateSell; the Flashbots and bloXroute takers).
 */
export async function sendAsTakeover(
    ctx: ChainContext,
    t: ExitTakeover | null,
    build: () => Promise<TransactionRequest>,
    token: string,
    what: 'approval' | 'sell',
    onSigned?: BroadcastHandle['onSigned'],
): Promise<string | null> {
    if (t === null) return null;
    // Read past ethers' 250 ms identical-request cache (the lender's own reads of the same nonce may be cached).
    const latest = Number(BigInt(String(await ctx.httpProvider.send('eth_getTransactionCount', [ctx.wallet.address, 'latest']))));
    if (latest > t.grant.nonce) {
        settleTakeover(t, { status: 'lost-race' });
        ctx.log.warn(
            { op: 'tx.takeover.lost-race', token, nonce: t.grant.nonce, latest, what },
            'The lent nonce was consumed before this exit signed (the settling transaction mined): signing on the next nonce at the normal bid',
        );
        return null;
    }
    // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): a sell's takeover hash reaches its exit attempt before any send.
    const handle: BroadcastHandle = { leg: 'antirug-sell', takeover: takeoverInput(t, token), publicRoute: true, ...(onSigned ? { onSigned } : {}) };
    return sendTxWithRetry(build, ctx, 0, undefined, undefined, undefined, handle);
}

/**
 * Plan 24-12 Task 12 (AUD-EXIT-009; OD-54, OD-17; D-52, D-04, D-05, D-57, D-58): a routine exit attempt
 * whose settling public transaction (its approval or its public fallback sell) an anti-rug op took over
 * (settle outcome preempted-by-antirug). Nothing of it executed. It is NOT a failed exit: no
 * exit_failed_held write, no exit_failure_count increment, no circuit-breaker slot; the position stays
 * pending with its monitor and anti-rug registration armed and the next poll re-evaluates. The settle sent
 * the one alert naming both transactions (tx.preempted.antirug).
 */
export class ExitPreemptedByAntiRug extends Error {
    readonly what: 'approval' | 'sell';
    readonly outcome: { nonce: number; cancelledHashes: string[]; takeoverHash: string; takenBy: string };
    readonly code = 'EXIT_PREEMPTED_BY_ANTIRUG';
    constructor(what: 'approval' | 'sell', outcome: { nonce: number; cancelledHashes: string[]; takeoverHash: string; takenBy: string }) {
        super(`the exit ${what} at nonce ${outcome.nonce} was taken over by ${outcome.takenBy} (${outcome.takeoverHash}); nothing of it executed`);
        this.what = what;
        this.outcome = outcome;
        this.name = 'ExitPreemptedByAntiRug';
    }
}

/** What an exit public send's settle needs from its caller (Plan 24-12 Task 12). */
export interface ExitSettleOpts {
    /** The exit's reason at the send (an anti-rug exit, or a routine one); 'partial-sell' for a take-profit. */
    reason: FullSellReason | 'partial-sell';
    /** The exit run's nonce-lock ticket: promoted once an anti-rug exit of the same token upgraded it. */
    ticket?: NonceLockTicket;
}

/**
 * Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-17, D-31; D-48): the ONE reason-to-leg function of the exit
 * engine. Every anti-rug reason prices on the 'antirug-sell' leg (its higher total ceiling), every other
 * reason (the routine exits, a partial sell) on 'sell'. An exit's approval and its swap both take their
 * leg from here, so an approval can never run under a lower ceiling than its sell. 24-18 maps
 * operator-emergency to 'antirug-sell' here as well.
 */
export function exitLegForReason(reason: FullSellReason | 'partial-sell'): 'sell' | 'antirug-sell' {
    // Plan 24-18 Task 6 (AUD-API-004, D-17, D-48): Emergency Sell All prices on the anti-rug leg too (its
    // approval and its sell), so an exit-time approval in a base-fee spike between the ceilings is sent.
    return reason === 'anti-rug' || reason === 'operator-emergency' ? 'antirug-sell' : 'sell';
}

/**
 * The leg an exit's public transaction settles on (D-17, D-58): the anti-rug leg (its own higher ceiling;
 * never taken over, AC-24) for an anti-rug exit or a routine one already promoted to it; else 'sell'.
 */
export function exitSettleLeg(o: ExitSettleOpts): 'sell' | 'antirug-sell' {
    return o.ticket?.promoted === true ? 'antirug-sell' : exitLegForReason(o.reason);
}

/**
 * Plan 24-12 Task 12 (AUD-EXIT-009, AUD-EXIT-010; OD-54, OD-42; D-04, D-05, D-36, D-57, D-58): settle an
 * exit's public transaction (`sent`, already broadcast) inside the caller's wallet lock through the one
 * settle helper, never through an unbounded wait(): bounded by PUBLIC_TX_WAIT_MS per send, decided from
 * chain truth (our own repriced copy is ours under its hash; a status-0 receipt is a revert, never the
 * generic catch's guess), replaced on the same nonce at a valid bump while pending, quarantined with the
 * lock kept when the ceiling blocks a replacement. A routine exit passes its anti-rug upgrade signal, so the
 * settle reacts to an upgrade at any wait (D-58 (b)), and any routine send can be taken over by a queued
 * anti-rug op (D-57). Returns the hash that mined, or throws:
 * - reverted: logs exit.fallback.public.reverted (sell) or exit.approval.reverted, naming the hash;
 * - nonce consumed by a transaction that is not ours: the generic catch decides from the balance;
 * - preempted-by-antirug: {@link ExitPreemptedByAntiRug} (not a failed exit).
 * antirug-takeover-due (this routine exit was upgraded, AC-40): it takes the stuck nonce over in this same
 * acquisition with `rebuild()`'s transaction (the same approval; the sell rebuilt with anti-rug settings)
 * at the takeover bid, on the anti-rug leg ({@link sendDueTakeover}).
 */
export async function settleExitSend(
    ctx: ChainContext,
    sent: SentTransaction,
    o: ExitSettleOpts & {
        what: 'approval' | 'sell';
        tokenAddress: string;
        spender?: string;
        rebuild: () => Promise<TransactionRequest>;
        onSigned?: ExitAttemptRecorder['onSettleSigned'];
    },
): Promise<string> {
    const leg = exitSettleLeg(o);
    const outcome = await settleUnderLock(sent, ctx.wallet, ctx, leg, {
        // Plan 24-17 Task 10 (AUD-EXIT-017, D-36; D-57): a sell's exit attempt records each replacement, and an
        // anti-rug takeover of its nonce (tagged takeover), before it is broadcast.
        onSigned: o.onSigned,
        kind: o.what,
        token: o.tokenAddress,
        spender: o.spender,
        what: o.what === 'approval' ? 'exit approval' : 'exit sell',
        antiRugUpgraded:
            leg === 'antirug-sell'
                ? undefined
                : {
                      requested: () => antiRugUpgradeRequested(ctx.chain.name, o.tokenAddress),
                      whenRequested: () => whenAntiRugUpgradeRequested(ctx.chain.name, o.tokenAddress),
                  },
    });
    switch (outcome.kind) {
        case 'mined':
            return outcome.hash;
        case 'reverted': {
            const op = o.what === 'sell' ? 'exit.fallback.public.reverted' : 'exit.approval.reverted';
            ctx.log.error(
                { token: o.tokenAddress, reason: o.reason, txHash: outcome.hash, blockNumber: outcome.receipt.blockNumber, op },
                `Exit ${o.what} ${outcome.hash} mined but REVERTED (status 0): gas paid, nothing executed`,
            );
            throw new Error(`the exit ${o.what} ${outcome.hash} mined but reverted (status 0)`);
        }
        case 'nonce-consumed':
            ctx.log.warn(
                {
                    token: o.tokenAddress,
                    reason: o.reason,
                    nonce: outcome.nonce,
                    consumedBy: outcome.hash,
                    signedTxHash: sent.hash,
                    op: 'exit.public.nonce-consumed',
                },
                `Exit ${o.what}: its nonce was consumed by another transaction (not ours); deciding from the balance`,
            );
            throw new Error(
                `the exit ${o.what} at nonce ${outcome.nonce} did not mine: the nonce was consumed by ${outcome.hash ?? 'a transaction the bot could not find'}`,
            );
        case 'preempted-by-antirug':
            throw new ExitPreemptedByAntiRug(o.what, outcome);
        case 'antirug-takeover-due':
            return sendDueTakeover(ctx, outcome, o.rebuild, o.tokenAddress, o.what);
        case 'lost-race':
            throw new Error(`settleExitSend: unexpected lost-race outcome at nonce ${outcome.nonce} (no lender hashes were passed)`);
    }
}

/**
 * Plan 24-12 Task 12 (D-57 same-token approval, AC-40, D-58 (b)): the routine exit of this token was
 * upgraded to anti-rug while its own public transaction settles: the exit, now carrying anti-rug settings,
 * takes the stuck nonce over inside its current acquisition through the public taker path (pinned nonce,
 * the grant's bid floor under the anti-rug ceiling, the hash recorded before the send, the stuck hashes
 * watched as prior hashes). When the stuck transaction mines first it did what this one would (the
 * approval is in place, or the routine sell happened): its hash is returned and the exit goes on from chain
 * truth (TakeoverInput.stopOnLostRace).
 */
async function sendDueTakeover(
    ctx: ChainContext,
    due: { nonce: number; grant: TakeoverPayload },
    rebuild: () => Promise<TransactionRequest>,
    token: string,
    what: 'approval' | 'sell',
): Promise<string> {
    const input: TakeoverInput = {
        nonce: due.nonce,
        previousBid: due.grant.previousBid,
        ceilings: due.grant.ceilings,
        priorHashes: due.grant.hashes,
        token,
        recordSigned: (hash, nonce, info) => {
            due.grant.recordSigned(hash, nonce, info);
        },
        withdrawSigned: (hash) => {
            due.grant.withdrawSigned(hash);
        },
        // Not a lent grant: there is no lender to hand a result to.
        settle: () => undefined,
        stopOnLostRace: true,
    };
    ctx.log.warn(
        { op: 'tx.takeover.upgraded-exit', token, nonce: due.nonce, what, cancelled: due.grant.hashes.map((hash) => ({ hash })) },
        `Upgraded exit takes its own settling ${what} over at the anti-rug bid`,
    );
    try {
        return await sendTxWithRetry(rebuild, ctx, 0, undefined, undefined, undefined, { leg: 'antirug-sell', takeover: input, publicRoute: true });
    } catch (e) {
        if (!(e instanceof TakeoverLostRaceError)) throw e;
        let mined = e.minedHash;
        for (const h of due.grant.hashes) {
            if (mined !== null) break;
            if (await ctx.httpProvider.getTransactionReceipt(h)) mined = h;
        }
        if (mined === null)
            throw new Error(`the upgraded exit's ${what} at nonce ${due.nonce} found its nonce consumed by a transaction that is not one of its hashes`);
        ctx.log.warn(
            { op: 'tx.takeover.lost-race', token, nonce: due.nonce, what, minedPriorHash: mined },
            `The upgraded exit's own settling ${what} mined before its takeover: going on from chain truth`,
        );
        return mined;
    }
}

/**
 * Approve token spend if current allowance is insufficient.
 *
 * Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31, D-17): a missing or short allowance is approved
 * privately and capped, by approvePrivatelyLocked (src/utils/privateApproval.ts), on the leg of the exit
 * it serves (exitSettleLeg: 'antirug-sell' for an anti-rug exit or one an anti-rug exit upgraded, else
 * 'sell'), inside the caller's own acquisition: each exit approval wrap acquires on its own, in the lane
 * nonceLockOptsForExit(reason, 'approve') gives it, and approvePrivatelyLocked asserts that lock and
 * never acquires again. On a public-only chain it settles through settleExitSend, as before.
 *
 * Plan 24-12 Task 10 (D-57): the calling acquisition read its takeover grant as the body's first
 * statement (`_takeover`); approvePrivatelyLocked signs a short allowance's approval on that lent nonce
 * through the strategy's takeover input (the same-token case: a settling approval of this token is
 * re-sent at the anti-rug fee); a sufficient allowance signs nothing and leaves the grant unsettled (it
 * returns to its lender and is lent again when the exit's sell acquisition queues).
 *
 * Plan 24-16 Task 7: exported, unchanged, for the post-fix production sell replay on the fork.
 */
export async function ensureApproval(
    token: Contract,
    spender: string,
    amount: bigint,
    ownerAddress: string,
    ctx: ChainContext,
    _takeover: ExitTakeover | null,
    tokenAddress: string,
    settle: ExitSettleOpts,
    beforeSign?: () => void,
): Promise<boolean> {
    const currentAllowance = await readContract(ctx, {
        address: tokenAddress,
        abi: ERC20_ABI,
        fn: 'allowance',
        args: [ownerAddress, spender],
        runner: token.runner,
        role: 'held',
    });
    if (currentAllowance >= amount) return false;
    // Plan 24-18 Task 6 (AUD-API-004, D-48): a dashboard sell's budget starts here (the approval is the exit's
    // first step to sign) and is checked right before the approval is signed.
    beforeSign?.();
    {
        const r = await approvePrivatelyLocked(ctx, tokenAddress, spender, amount, exitSettleLeg(settle), {
            caller: 'exitEngine.ensureApproval',
            publicSettle: 'caller',
            currentAllowance,
        });
        // Plan 24-12 Task 12 (AUD-EXIT-009; OD-54, OD-17; D-52, D-04, D-05, D-57, D-58): on a public-only
        // chain the approval settles inside the caller's wallet lock through the settle helper.
        if (r.kind === 'sent-public') await settleExitSend(ctx, r.sent, { ...settle, what: 'approval', tokenAddress, spender, rebuild: r.rebuild });
        // Plan 24-27 Task 6 (AUD-EXIT-039, WR-14): the reset-first leg (approve(spender, 0)), settled inside
        // approvePrivatelyLocked on a public-only chain, can be taken over by a queued anti-rug op (D-57). Nothing was
        // approved: the exit is cancelled as preempted (not a failed exit), never continued over the short allowance.
        if (r.kind === 'preempted-by-antirug') throw new ExitPreemptedByAntiRug('approval', r);
    }
    return true;
}

/**
 * Submit the PRIVATE-escalation sell leg under the per-wallet nonce authority.
 *
 * D-NONCE-AUTHORITY-ALL (Phase 21.2 Finding C): EVERY signing site must serialize
 * on `withNonceLock`. The CR-01 deadlock fix (21.2-12) removed the ExitWorker's
 * OUTER lock on the explicit premise that each signing site inside executeFullSell
 * is INDIVIDUALLY wrapped (see the worker comment near line 1158) — but the
 * private-sell submission at the inclusion-ladder step (1) was the one site never
 * wrapped, so a concurrent same-wallet buy (locked via bot.ts `submitBuyTx` /
 * `escalatePrivateBuy`) and this sell (unlocked) could both fetch
 * getTransactionCount('latest') and sign against ONE nonce — the cross-submit
 * collision the lock exists to close (v6.17 milestone audit INT-NONCE-SELL).
 *
 * This seam is that wrap — the exact mirror of the buy seam `submitBuyTx`
 * (bot.ts:558 wraps `escalatePrivateBuy` identically). It is single-level and
 * non-nested: the approvals earlier in executeFullSell acquire+RELEASE their own
 * `withNonceLock` before this runs, and the ExitWorker deliberately adds no outer
 * lock, so this acquisition is NON-reentrant and deadlock-safe (it does NOT
 * reintroduce the CR-01 re-entrant deadlock). Exported so the REAL withNonceLock
 * boundary is regression-testable (sellNonceLock.test.ts), mirroring
 * buyNonceLock.test.ts.
 */
export function submitPrivateSell(
    ctx: ChainContext,
    txBuilder: () => Promise<TransactionRequest>,
    attempts: number,
    gasMultiplier?: number,
    onFinality?: FinalityHandler,
    lockOpts: NonceLockOptions = {},
    upgrade?: PrivateSellUpgrade,
    leg: 'sell' | 'antirug-sell' = 'sell',
    onSigned?: BroadcastHandle['onSigned'],
    onTakeover?: (priorHashes: readonly string[]) => void,
    afterMiss?: (missed: PrivateSellResult) => Promise<void>,
): Promise<PrivateSellResult> {
    return withNonceLock(
        ctx.chain.name,
        ctx.wallet.address,
        async () => {
            // Plan 24-12 Task 10 (D-57, D-58; plan check round 3): the takeover grant first, whatever the
            // call-time reason (24-05's ticket.promote() can rename this queued routine waiter antirug.sell):
            // the first attempt then signs on the lent nonce at the takeover bid.
            const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
            let takeoverFirst: TakeoverInput | undefined = takeover !== null ? takeoverInput(takeover) : undefined;
            // Plan 24-17 Task 10 (D-57): the taker's exit attempt records the stuck hashes it races (contested).
            if (takeoverFirst !== undefined) onTakeover?.(takeoverFirst.priorHashes);
            // AUD-EXIT-014 (OD-45, D-03): a routine exit upgraded by an anti-rug exit of the same token
            // switches to the anti-rug attempt budget and gas multiplier: at once when the upgrade came
            // before this body's first attempt, else at the attempt boundary where the escalation ends
            // (EscalationUpgradedError, once that attempt can no longer land), under this same lock hold.
            let antiRug = upgrade?.ticket.promoted === true;
            for (;;) {
                if (antiRug) upgrade?.onAntiRugAttempt();
                const result = await escalatePrivateSell(
                    txBuilder,
                    ctx,
                    antiRug && upgrade ? upgrade.antiRug().attempts : attempts,
                    antiRug && upgrade ? upgrade.antiRug().gasMultiplier : gasMultiplier,
                    onFinality,
                    upgrade && !antiRug ? () => upgrade.ticket.promoted : undefined,
                    // AUD-TX-010 (OD-55, D-17): an upgraded routine exit sells on the anti-rug leg.
                    // D-57: a takeover sells on the anti-rug leg (its bid is held under the anti-rug ceilings).
                    antiRug && upgrade ? 'antirug-sell' : takeoverFirst !== undefined ? 'antirug-sell' : leg,
                    takeoverFirst,
                    onSigned,
                );
                takeoverFirst = undefined;
                if (!result.upgraded || antiRug) {
                    // Plan 24-27 Task 4 (AUD-EXIT-034, CR-09): the caller's no-double-sell guard (its reconcile of the
                    // last attempt and its balance re-read) runs under this same lock hold, so no other op of the
                    // wallet can sign at the nonce the missed attempt left free while the guard decides.
                    if (!result.landed) await afterMiss?.(result);
                    return result;
                }
                antiRug = true;
            }
        },
        lockOpts,
    );
}

/** A routine full exit's upgrade hook for {@link submitPrivateSell} (AUD-EXIT-014). */
export interface PrivateSellUpgrade {
    ticket: NonceLockTicket;
    /** The anti-rug settings the exit switches to once upgraded (read only then). */
    antiRug: () => { attempts: number; gasMultiplier?: number };
    /** Called when an escalation with anti-rug settings starts. */
    onAntiRugAttempt(): void;
}
