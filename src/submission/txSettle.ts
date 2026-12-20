// src/utils/txSettle.ts
// Phase 24 plan 24-12 Task 10 (D-04, D-05; OD-54; review concerns L289 and L290 @0b6e6a0): the one
// settle helper of a public transaction sent inside the wallet nonce lock. Every public wait inside
// withNonceLock (the passthrough strategy, the deliberate public buy, the exit approvals and the public
// fallback sell, and 24-16's approvals) settles through settleUnderLock, which:
//   - waits for a receipt of ANY hash signed at the nonce, bounded by PUBLIC_TX_WAIT_MS per send;
//   - decides the outcome from chain truth, never from an ethers wait() error (ethers 6.16.0 returns a
//     contract-method send as a ContractTransactionResponse that cannot see a replacement at all): a
//     receipt of one of its hashes is its outcome (status 1 mined, status 0 reverted); a nonce consumed
//     by a transaction it did not sign is found by a bounded block scan, and our own repriced copy of the
//     same transaction (same target, calldata and value) is our outcome under that copy's hash;
//   - while the nonce is still pending at the bound, resends it on the same nonce with the bid
//     replacementBid gives (both fee fields at least 12.5% higher on an EIP-1559 market, the one gas
//     price on a legacy one, capped by the leg's ceilings), each replacement's hash handed to the
//     caller's onSigned BEFORE it is broadcast (a throwing onSigned sends nothing), and alerts;
//   - while the nonce is pending, sends a transaction whose broadcast got no answer again, byte for byte (AUD-TX-073,
//     D-58; SentTransaction.unansweredRaw), since it may be in no mempool; a send the node answered is never re-sent;
//   - when the ceiling blocks a valid replacement, keeps the lock (D-05): the wallet is marked stuck
//     (nonceAuthority.markWalletStuck, reported by GET /api/health), alerted at most once per
//     10 x PUBLIC_TX_WAIT_MS, re-checked every block with a replacement retried whenever one fits, and
//     on settling the mark is cleared and a recovery alert sent.
// It never returns while the nonce is unsettled, so the caller never releases the lock on an unsettled
// nonce. It signs only with `signer`, an explicit parameter: the signer of the caller's own lock (the
// caller awaits it inside withNonceLock(ctx.chain.name, <that signer>.address, ...)), passed as a parameter so the signing
// census can tie the replacement site to the caller's lock key; it refuses to sign when that lock is not held.
//
// D-57 / D-58 takeover (plan 24-12 Task 10; OD-17, OD-54; D-02, D-05): while a settle whose leg is not
// 'antirug-sell' (a buy, an approval or a routine sell) waits, every wait races the per-block re-check
// with the lock's whenYieldRequested(isTakeoverEligibleOp) and the caller's anti-rug upgrade signal, and
// once a takeover-eligible op (TAKEOVER_ELIGIBLE_OPS) is queued behind it, below the routine ceiling or
// at it, it signs no further replacement of its own: when the takeover bid (replacementBid in takeover
// mode, under the anti-rug ceilings) is a valid replacement it lends the lock with a takeover grant
// (nonceAuthority lendToPriority), and when it holds the lock again decides from chain truth: a receipt
// for one of its own hashes is its outcome; the nonce consumed by the taker's hash returns
// 'preempted-by-antirug' with ONE alert naming both transactions; when the taker's transaction cannot be read, it
// does so once the attribution deadline (PUBLIC_TX_WAIT_MS) passed (OD-88). A routine exit upgraded by the anti-rug
// exit of its token gets 'antirug-takeover-due' (the grant, not lent) instead. A settle on the
// 'antirug-sell' leg is never lent (AC-24 arrival order): it keeps its own D-05 ladder under the anti-rug
// ceiling, and marks the wallet takeoverBlocked only once its wait bound elapsed with no valid
// replacement. A taker's settle passes the lender's hashes as priorHashes: a receipt for one of them is
// the outcome 'lost-race' (the stuck transaction mined first).

import type { Wallet } from 'ethers';
import type { FeeLeg } from './mev/types.ts';
import type { ReconcileLogger } from './mev/reconciliation.ts';
import { currentNonceLockScope, type NonceLockScope } from '../infra/concurrency/nonceAuthority.ts';
import { delay } from '../infra/timers.ts';
import { logger } from '../infra/logger.ts';
import { type SettleContext, type SentTransaction, type SettleOptions, type SettleOutcome, publicTxWaitMs } from './settleTakeover.ts';
import {
    bidOf,
    bounded,
    consumedOutcome,
    eligibleWaiter,
    receiptOutcome,
    takenOverOutcome,
    takerCanStillLand,
    undecidedAtDeadline,
    upgraded,
    type SettleState,
    type TakenOver,
} from './txSettle.steps.ts';
import { lendToTaker, markTakeoverBlocked, quoteTakeover, replaceStuck, takeoverDue, type TakeoverBlockedNow } from './txSettle.steps.replace.ts';
import { armWaits, resendUnanswered } from './txSettle.steps.resend.ts';
export { MAX_SCAN_BLOCKS } from './txSettle.steps.ts';
export { TAKEOVER_ELIGIBLE_OPS, isTakeoverEligibleOp, takeoverPayloadOf, currentTakeover, settleTakeover, publicTxWaitMs } from './settleTakeover.ts';
export type { SettleContext, SentTransaction, SettleOptions, TakeoverPayload, SettleOutcome } from './settleTakeover.ts';

const log = logger.child({ module: 'tx-settle' });

/**
 * Settle a public transaction sent by `signer` inside its wallet lock (see the file header). `leg` prices
 * any replacement (its total ceiling <PREFIX>_MAX_GAS_PRICE_GWEI, or the anti-rug one; its tip
 * ceiling). Returns only once the nonce is settled, except 'antirug-takeover-due' (the caller takes the
 * nonce over inside the same acquisition).
 */
export async function settleUnderLock(
    sent: SentTransaction,
    signer: Wallet,
    ctx: SettleContext,
    leg: FeeLeg,
    opts: SettleOptions = {},
): Promise<SettleOutcome> {
    const sink: ReconcileLogger = ctx.log ?? log;
    const wallet = signer.address;
    // The caller's own hold of the wallet lock (read once: while lent it reads inactive, and the scope
    // object stays this holder's).
    const scope: NonceLockScope | null = currentNonceLockScope(ctx.chain.name, wallet);
    const st: SettleState = {
        sent,
        ctx,
        leg,
        opts,
        sink,
        wallet,
        nonce: sent.nonce,
        what: opts.what ?? 'transaction',
        scope,
        ownerOp: scope?.op ?? 'unlocked',
        // D-58: an anti-rug (or, from 24-18, Emergency Sell All) settle is never lent (AC-24 arrival order).
        lendable: leg !== 'antirug-sell' && scope !== null,
        boundMs: publicTxWaitMs(),
        // Plan 24-12 Task 12 (AUD-EXIT-009; D-02's intent): the chain is re-read at most every 4 s (ethers'
        // default polling cadence, what the replaced wait() calls polled at), at the block time on faster chains:
        // an exit approval or fallback sell settled here notices its receipt no later than its old wait() did
        // (on ETH a 12 s block-time poll would add up to 8 s to every exit, the anti-rug one included).
        pollMs: Math.max(500, Math.min(ctx.chain.blockTimeMs ?? 12_000, 4_000)),
        feeMarket: ctx.chain.gas.type,
        hashes: [sent.hash],
        prior: opts.priorHashes ?? [],
        takeoverHashes: [],
        lastBid: bidOf(sent),
        unanswered: sent.unansweredRaw === undefined ? null : { raw: sent.unansweredRaw, hash: sent.hash, reached: false, lastAnswer: null },
        lent: false,
        waitStart: Date.now(),
        startBlock: (await bounded(sink, 'block number', () => ctx.httpProvider.getBlockNumber())) ?? null,
        stuckSince: null,
        blocked: opts.replaceAtOnce === true,
        lastStuckAlertAt: null,
        lastBroadcastAlertAt: null,
        blockedAlertAt: new Map<string, number>(),
        emptyScans: 0,
        consumedSeenAt: null,
        undecidedTaker: null,
        upgradeWait: null,
        yieldWait: null,
        takeoverRecordAlerted: false,
    };
    const takenOver: TakenOver = (t, r) => takenOverOutcome(st, t, r);
    const takerMayStillLand = (): Promise<boolean> => takerCanStillLand(st);
    const takeoverBid = (): ReturnType<typeof quoteTakeover> => quoteTakeover(st);
    const takeoverBlockedNow: TakeoverBlockedNow = (needed, knob) => markTakeoverBlocked(st, needed, knob);
    const tryReplace = (): Promise<void> => replaceStuck(st, signer, takeoverBlockedNow);

    try {
        for (;;) {
            // Chain truth, nonce first: a receipt mined between the two reads is then seen as ours.
            const latest = await bounded(sink, 'latest nonce', () => ctx.httpProvider.getTransactionCount(wallet, 'latest'));
            const seen = await receiptOutcome(st, takenOver);
            if (seen === 'undecided') {
                // OD-88 (AUD-TX-069): the nonce is used, and only "did the taker re-send ours?" is open: at most until the
                // attribution deadline, never with the lock held for as long as that one read fails.
                const o = await undecidedAtDeadline(st);
                if (o !== undefined) return o;
                await delay('tx.settle-poll', st.pollMs, { unref: true });
                continue;
            }
            if (seen !== undefined) return seen;
            // Plan 24-31 (AUD-TX-054, CR-23; D-04): a nonce seen consumed stays decided through a failed nonce read (a
            // consumed nonce is never lent or replaced on a missing read); a read at or below it (a reorg) starts over.
            if (latest !== undefined && latest <= st.nonce) {
                st.consumedSeenAt = null;
                st.undecidedTaker = null;
                st.emptyScans = 0;
            }
            const consumed = latest !== undefined ? latest > st.nonce : st.consumedSeenAt !== null;
            if (consumed) {
                const o = await consumedOutcome(st, takenOver);
                if (o !== undefined) return o;
            } else if (eligibleWaiter(st) !== undefined || upgraded(st)) {
                // D-57 / D-58 (b): a takeover-eligible op waits (or this routine exit was upgraded): below the
                // routine ceiling or at it, no further replacement of ours is signed.
                const t = await takeoverBid();
                if (t !== undefined && t.r.kind === 'bid') {
                    if (upgraded(st)) return takeoverDue(st, t.ceilings);
                    // Synchronous from the queue read to the lend: the eligible waiter is still queued.
                    const takerOp = eligibleWaiter(st);
                    if (takerOp !== undefined && scope !== null) {
                        await lendToTaker(st, scope.held, scope, takerOp, t.r.bid, t.ceilings);
                        continue; // re-read the chain at once: the taken hash, our own hashes, the nonce
                    }
                } else if (t !== undefined && t.r.kind === 'below-bump' && Date.now() - st.waitStart >= st.boundMs) {
                    await takeoverBlockedNow(t.r, t.r.field === 'maxPriorityFeePerGas' ? 'MEV_SELL_MAX_PRIORITY_FEE_GWEI' : t.knob);
                }
            } else {
                const signed = st.hashes.length;
                if ((Date.now() - st.waitStart >= st.boundMs || st.blocked) && !(await takerMayStillLand())) {
                    // Still pending at the bound (or stuck at the ceiling: re-tried every block). A nonce a taker
                    // signed on (an unsettled grant came back) is never outbid by a replacement of ours while the
                    // taker's transaction can still land (AUD-TX-040: a Flashbots one only until its last target block).
                    await tryReplace();
                }
                // AUD-TX-073 (OD-93, D-58): bytes whose broadcast got no answer are sent again, unless a replacement went
                // out in this check or the nonce could not be read. An anti-rug op that queued meanwhile is served at once.
                if (latest !== undefined && st.hashes.length === signed && (await resendUnanswered(st, ctx.httpProvider))) continue;
            }
            if (st.lendable && scope !== null && eligibleWaiter(st) === undefined && !upgraded(st)) {
                // D-58 (b): every wait races the per-block re-check with an eligible op queueing and the upgrade.
                armWaits(st, scope.held, scope);
                await Promise.race([
                    delay('tx.settle-poll', st.pollMs, { unref: true }),
                    st.yieldWait,
                    ...(st.upgradeWait !== null ? [st.upgradeWait.promise] : []),
                ]);
            } else {
                await delay('tx.settle-poll', st.pollMs, { unref: true });
            }
        }
    } finally {
        st.upgradeWait?.dispose();
    }
}
