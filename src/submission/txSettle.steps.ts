import type { TransactionReceipt } from 'ethers';
import type { ChainContext } from '../chain/index.ts';
import type { FeeLeg } from './mev/types.ts';
import type { FeeBid, ReconcileLogger } from './mev/reconciliation.ts';
import { clearWalletStuck, markWalletStuck, type NonceLockScope } from '../infra/concurrency/nonceAuthority.ts';
import { isTakeoverEligibleOp, type SentTransaction, type SettleContext, type SettleOptions, type SettleOutcome } from './settleTakeover.ts';
import { rpcTimeoutMs } from '../infra/boundedRequest.ts';
import { withTimeout } from '../infra/withTimeout.ts';
import { sendChainAlert, sendCtxAlert } from '../infra/notifier.ts';

/**
 * The longest block range the consumed-nonce scan reads back from the head. Plan 24-31 (AUD-EXIT-052, WR-68):
 * exported as the one bound for the exit attempt's nonce scan too, when its start block is unknown and the node
 * refuses historical state (src/exitEngine.ts exitAttemptScanStart).
 */
export const MAX_SCAN_BLOCKS = 256;
/** Scans in a row that may find no transaction at the consumed nonce before the settle stops looking. */
const MAX_EMPTY_SCANS = 3;

const sameAddr = (a: string | null | undefined, b: string | null | undefined): boolean => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();

export function bidOf(sent: SentTransaction): FeeBid {
    if (sent.type === 2 || (sent.maxFeePerGas != null && sent.gasPrice == null)) {
        return { maxFeePerGas: BigInt(sent.maxFeePerGas ?? 0n), maxPriorityFeePerGas: BigInt(sent.maxPriorityFeePerGas ?? 0n) };
    }
    return { gasPrice: BigInt(sent.gasPrice ?? 0n) };
}

/** One bounded RPC read; a failure is logged and read as `undefined` (the settle keeps the lock and tries again). */
export async function bounded<T>(sink: ReconcileLogger, what: string, fn: () => Promise<T>): Promise<T | undefined> {
    try {
        return await withTimeout(fn, rpcTimeoutMs(), what);
    } catch (err) {
        sink.warn({ op: 'tx.settle.read-failed', what, err }, `Settle read failed (${what}); retrying at the next check with the lock held`);
        return undefined;
    }
}

/** A taker's transaction on the settling nonce: its hash, the taker's op and the taker's token. */
interface Taker {
    hash: string;
    by: string;
    token?: string;
}

export interface SettleState {
    readonly sent: SentTransaction;
    readonly ctx: SettleContext;
    readonly leg: FeeLeg;
    readonly opts: SettleOptions;
    readonly sink: ReconcileLogger;
    readonly wallet: string;
    readonly nonce: number;
    readonly what: string;
    readonly scope: NonceLockScope | null;
    readonly ownerOp: string;
    readonly lendable: boolean;
    readonly boundMs: number;
    readonly pollMs: number;
    readonly feeMarket: 'eip1559' | 'legacy';
    readonly hashes: string[];
    readonly prior: readonly string[];
    /** D-57: the hashes a taker signed on this nonce (reported through the grant's recordSigned), with the taker's op. */
    readonly takeoverHashes: Array<{ hash: string; by: string; token?: string; lastTargetBlock?: number }>;
    lastBid: FeeBid;
    /**
     * AUD-TX-073 (OD-93): the latest bytes signed here that a node may hold and whose broadcast got no answer; null once a
     * node answered. `reached`: a node took a re-send of them. `lastAnswer`: the last re-send's answer, for the log.
     */
    unanswered: { readonly raw: string; readonly hash: string; reached: boolean; lastAnswer: string | null } | null;
    /** AUD-TX-073: the nonce was lent to a taker at least once; nothing is re-sent from then on. */
    lent: boolean;
    waitStart: number;
    readonly startBlock: number | null;
    stuckSince: number | null;
    /** True while the ceiling blocks a valid replacement: the settle re-tries one every block. */
    blocked: boolean;
    lastStuckAlertAt: number | null;
    /** AUD-TX-041: the last tx.replace.broadcast-failed alert (at most once per 10 x the bound). */
    lastBroadcastAlertAt: number | null;
    /** tx.stuck.antirug-blocked: the last alert per waiting eligible op (at most once per 10 x the bound each). */
    readonly blockedAlertAt: Map<string, number>;
    /** Scans in a row that found nothing (MAX_EMPTY_SCANS); not counted while a taker is undecided, 0 again after a reorg. */
    emptyScans: number;
    /**
     * Plan 24-31 (AUD-TX-054, CR-23; D-04): when a check first saw latest > nonce. From then the nonce is decided and only
     * its attribution remains, bounded by PUBLIC_TX_WAIT_MS (boundMs) from this moment: time counts, not passes.
     */
    consumedSeenAt: number | null;
    /**
     * OD-88 (AUD-TX-069): the mined taker whose transaction could not be read, so whether it re-sent ours is unknown. At
     * the attribution deadline the settle ends preempted by it. Cleared with consumedSeenAt when a reorg un-mines the nonce.
     * `unreadSince` (AUD-TX-074): when that read first failed, which can be long after the nonce was seen consumed.
     */
    undecidedTaker: (Taker & { unreadSince: number }) | null;
    /**
     * AUD-TX-045 (IN-21): one upgrade wait per settle and one yield listener per lend cycle (a lend drops the
     * holder's listeners), the same two raced on every poll. AUD-EXIT-029 (IN-12): the upgrade wait is
     * disposed when the settle ends (on every return and throw).
     */
    upgradeWait: { promise: Promise<void>; dispose(): void } | null;
    yieldWait: Promise<void> | null;
    /** AUD-EXIT-049: the lender's record of a taker's hash failed (logged each time, alerted once per settle). */
    takeoverRecordAlerted: boolean;
}

export type TakenOver = (t: Taker, r: TransactionReceipt) => Promise<SettleOutcome | undefined>;

// AUD-TX-043 (WR-28, D-33): an alert is sent and never awaited. The settle holds the wallet lock, and its
// next poll, replacement or lend never waits on the operator channel (a stalled Telegram call included);
// a failed send is logged.
export const settleAlert = (st: SettleState, msg: string): void => {
    const { ctx, opts, sink } = st;
    void (async () => {
        if (opts.alert) await opts.alert(msg);
        else if (ctx.chain.displayName) await sendCtxAlert(ctx as unknown as ChainContext, msg);
        else await sendChainAlert(`[${ctx.chain.name.toUpperCase()}]`, msg);
    })().catch((err: unknown) => {
        sink.warn({ op: 'tx.settle.alert-failed', err }, 'Settle alert could not be sent');
    });
};

export const markStuck = (st: SettleState, reason: string, takeoverBlocked: boolean): void => {
    if (st.stuckSince === null) st.stuckSince = Date.now();
    markWalletStuck(st.ctx.chain.name, st.wallet, {
        nonce: st.nonce,
        hash: st.hashes[st.hashes.length - 1],
        since: st.stuckSince,
        reason,
        ownerOp: st.ownerOp,
        takeoverBlocked,
    });
};

/** The hashes signed at this nonce, for log lines (each element under a named hash field). */
export const signedList = (st: SettleState): Array<{ hash: string }> => st.hashes.map((hash) => ({ hash }));
export const eligibleWaiter = (st: SettleState): string | undefined =>
    st.lendable && st.scope !== null ? st.scope.priorityWaiterOps().find(isTakeoverEligibleOp) : undefined;
export const upgraded = (st: SettleState): boolean => st.lendable && (st.opts.antiRugUpgraded?.requested() ?? false);

const finish = async (st: SettleState, outcome: SettleOutcome): Promise<SettleOutcome> => {
    const { ctx, sink, wallet, nonce, what } = st;
    if (st.stuckSince !== null) {
        clearWalletStuck(ctx.chain.name, wallet);
        const msg =
            `*[WALLET RECOVERED]* ${ctx.chain.name}: nonce ${nonce} of wallet \`${wallet}\` settled (${outcome.kind}${'hash' in outcome && outcome.hash ? ` ${outcome.hash}` : ''}) ` +
            `after ${Math.round((Date.now() - st.stuckSince) / 1000)} s stuck; the wallet lock is released and the wallet signs again.`;
        sink.info({ op: 'tx.stuck.recovered', chain: ctx.chain.name, wallet, nonce, outcome: outcome.kind, stuckMs: Date.now() - st.stuckSince }, msg);
        settleAlert(st, msg);
    }
    sink.info(
        {
            op: 'tx.settle.settled',
            chain: ctx.chain.name,
            wallet,
            nonce,
            outcome: outcome.kind,
            hash: 'hash' in outcome ? outcome.hash : null,
            signed: signedList(st),
            what,
        },
        `Settled ${what} at nonce ${nonce}: ${outcome.kind}`,
    );
    return outcome;
};

/**
 * D-57: the nonce was consumed by the taker's hash: ONE alert naming both transactions, the stuck mark cleared.
 * `unread` (OD-88): the taker's transaction could not be read, for `forMs` by now (OD-94: since that read first failed), so
 * the alert does not claim that nothing of ours executed (the taker may have re-sent this very approval). `consumedForMs`:
 * since the nonce was first seen consumed, which is what the deadline counts.
 */
const preempted = async (st: SettleState, t: Taker, unread?: { forMs: number; consumedForMs: number }): Promise<SettleOutcome> => {
    const { ctx, sink, wallet, nonce, what, opts, hashes, ownerOp } = st;
    if (st.stuckSince !== null) {
        clearWalletStuck(ctx.chain.name, wallet);
        st.stuckSince = null;
    }
    const msg =
        `*[TX TAKEN OVER BY ANTI-RUG]* ${ctx.chain.name}: the ${what}${opts.token ? ` of \`${opts.token}\`` : ''} at nonce ${nonce} of wallet \`${wallet}\` ` +
        `(${hashes.join(', ')}; op ${ownerOp}) was cancelled: the anti-rug op ${t.by}${t.token ? ` of \`${t.token}\`` : ''} took the nonce over with ${t.hash}, which mined. ` +
        (unread === undefined
            ? `Nothing of the cancelled ${what} executed.`
            : `That transaction could not be read for ${Math.round(unread.forMs / 1000)} s, and the nonce was used ${Math.round(unread.consumedForMs / 1000)} s ago (the limit is PUBLIC_TX_WAIT_MS), so it is not known whether it re-sent this ${what} unchanged; the bot decides again from the chain. The wallet lock is released.`);
    sink.warn(
        {
            op: 'tx.preempted.antirug',
            chain: ctx.chain.name,
            wallet,
            nonce,
            cancelled: signedList(st),
            ownerOp: ownerOp,
            takeoverHash: t.hash,
            takenBy: t.by,
            token: opts.token ?? null,
            takerToken: t.token ?? null,
            ...(unread !== undefined ? { attribution: 'incomplete', consumedForMs: unread.consumedForMs, unreadForMs: unread.forMs } : {}),
        },
        msg,
    );
    settleAlert(st, msg);
    return finish(st, { kind: 'preempted-by-antirug', nonce, cancelledHashes: [...hashes], takeoverHash: t.hash, takenBy: t.by });
};

/**
 * OD-88 (AUD-TX-069): a mined taker whose transaction still cannot be read once the attribution deadline
 * (PUBLIC_TX_WAIT_MS from first seeing the nonce consumed) passed: the settle ends preempted by it, so the lock an
 * anti-rug exit needs is never held longer for one failing read. Every caller decides again from the chain after that
 * outcome (27-CONTEXT.md D-52). undefined before the deadline, or with no such taker: decide at the next check.
 */
export const undecidedAtDeadline = async (st: SettleState): Promise<SettleOutcome | undefined> => {
    if (st.undecidedTaker === null || st.consumedSeenAt === null) return undefined;
    const consumedForMs = Date.now() - st.consumedSeenAt;
    if (consumedForMs < st.boundMs) return undefined;
    return preempted(st, st.undecidedTaker, { forMs: Date.now() - st.undecidedTaker.unreadSince, consumedForMs });
};

/**
 * AUD-TX-040 (WR-25, D-05, D-57): true while a taker's transaction on this nonce can still land, so the
 * settle signs no replacement of its own over it: a public or bloXroute taker transaction (no last
 * target block) until the nonce settles; a Flashbots bundle transaction only until the head passes its
 * last target block. A dead bundle hash no longer closes the D-05 ladder (its replacement, stuck mark
 * and alert). A failed head read counts as "can still land" (the next check reads again).
 */
export const takerCanStillLand = async (st: SettleState): Promise<boolean> => {
    const { ctx, sink, takeoverHashes } = st;
    if (takeoverHashes.length === 0) return false;
    if (takeoverHashes.some((t) => t.lastTargetBlock === undefined)) return true;
    const head = await bounded(sink, 'block number', () => ctx.httpProvider.getBlockNumber());
    if (head === undefined) return true;
    return takeoverHashes.some((t) => t.lastTargetBlock !== undefined && head <= t.lastTargetBlock);
};

/** D-57 / AUD-TX-047: the taker's hash mined: our outcome when it re-sent our transaction, else preempted (undefined: decide at the next check). */
export const takenOverOutcome = async (st: SettleState, t: Taker, r: TransactionReceipt): Promise<SettleOutcome | undefined> => {
    const { ctx, sink, sent, wallet, nonce, what, opts, hashes, ownerOp } = st;
    /**
     * AUD-TX-047 (IN-23, D-57): the taker's mined transaction is ours in substance (the same target, calldata
     * and value: the taker re-sent this very approval), so what this settle sent took effect under the
     * taker's hash. 'unknown' when the transaction read failed (decided at the next check, the lock held).
     */
    const takerSentOurs = async (hash: string): Promise<boolean | 'unknown'> => {
        const tx = await bounded(sink, `transaction ${hash}`, () => ctx.httpProvider.getTransaction(hash));
        if (tx === undefined) return 'unknown';
        if (tx === null) return false;
        return sameAddr(tx.to, sent.to) && String(tx.data).toLowerCase() === String(sent.data).toLowerCase() && BigInt(tx.value) === BigInt(sent.value);
    };
    const same = await takerSentOurs(t.hash);
    if (same === 'unknown') {
        st.undecidedTaker = { ...t, unreadSince: st.undecidedTaker?.hash === t.hash ? st.undecidedTaker.unreadSince : Date.now() };
        st.consumedSeenAt ??= Date.now();
        return undefined;
    }
    if (!same) return preempted(st, t);
    if (st.stuckSince !== null) {
        clearWalletStuck(ctx.chain.name, wallet);
        st.stuckSince = null;
    }
    const lenderHashes = [...hashes];
    hashes.push(t.hash);
    const executed = r.status === 1;
    const msg =
        `*[TX TAKEN OVER BY ANTI-RUG]* ${ctx.chain.name}: the ${what}${opts.token ? ` of \`${opts.token}\`` : ''} at nonce ${nonce} of wallet \`${wallet}\` ` +
        `(${lenderHashes.join(', ')}; op ${ownerOp}) was re-sent unchanged (same target, calldata and value) by the anti-rug op ${t.by} as ${t.hash}, which mined` +
        (executed ? `: the ${what} took effect under that hash.` : ` and REVERTED (status 0): gas paid, nothing executed.`);
    sink.warn(
        {
            op: 'tx.takeover.same-transaction',
            chain: ctx.chain.name,
            wallet,
            nonce,
            hash: t.hash,
            takenBy: t.by,
            signed: signedList(st),
            ownerOp: ownerOp,
            status: r.status,
        },
        msg,
    );
    settleAlert(st, msg);
    return finish(st, executed ? { kind: 'mined', hash: t.hash, receipt: r, replaced: true } : { kind: 'reverted', hash: t.hash, receipt: r });
};

export async function receiptOutcome(st: SettleState, takenOver: TakenOver): Promise<SettleOutcome | 'undecided' | undefined> {
    const { ctx, sink, sent, nonce, hashes, prior, takeoverHashes } = st;
    for (const h of hashes) {
        const r = await bounded(sink, `receipt ${h}`, () => ctx.httpProvider.getTransactionReceipt(h));
        if (r)
            return finish(st, r.status === 1 ? { kind: 'mined', hash: h, receipt: r, replaced: h !== sent.hash } : { kind: 'reverted', hash: h, receipt: r });
    }
    for (const h of prior) {
        const r = await bounded(sink, `receipt ${h}`, () => ctx.httpProvider.getTransactionReceipt(h));
        if (r) return finish(st, { kind: 'lost-race', nonce, hash: h, receipt: r });
    }
    let undecided = false;
    for (const t of takeoverHashes) {
        const r = await bounded(sink, `receipt ${t.hash}`, () => ctx.httpProvider.getTransactionReceipt(t.hash));
        if (r) {
            const o = await takenOver(t, r);
            if (o !== undefined) return o;
            undecided = true;
            break;
        }
    }
    return undecided ? 'undecided' : undefined;
}

// Past the deadline, whatever the head read or the last pass returned: the nonce is decided and its consumer
// could not be attributed in time. Callers treat a null hash as before (a buy intent or exit attempt is
// decided later from chain truth outside the lock, D-599); the lock is released. OD-88: a taker seen mined but never
// readable is that consumer, so the settle ends preempted by it instead.
const unattributed = async (st: SettleState, seenAt: number): Promise<SettleOutcome> => {
    const { ctx, sink, wallet, nonce, boundMs } = st;
    const taken = await undecidedAtDeadline(st);
    if (taken !== undefined) return taken;
    sink.warn(
        {
            op: 'tx.settle.nonce-consumed',
            chain: ctx.chain.name,
            wallet,
            nonce,
            hash: null,
            attribution: 'incomplete',
            consumedForMs: Date.now() - seenAt,
            signed: signedList(st),
        },
        `Nonce ${nonce} was consumed, and the transaction at it could not be attributed within ${Math.round(boundMs / 1000)} s (PUBLIC_TX_WAIT_MS) of first seeing it consumed; releasing the lock`,
    );
    return finish(st, { kind: 'nonce-consumed', nonce, hash: null, receipt: null });
};

export async function consumedOutcome(st: SettleState, takenOver: TakenOver): Promise<SettleOutcome | undefined> {
    const { ctx, sink, sent, wallet, nonce, boundMs, startBlock } = st;
    /**
     * The transaction that consumed the nonce, from a bounded scan of the blocks since the send.
     * AUD-TX-042 (WR-27, D-04): 'incomplete' when a block read failed and nothing was found in the blocks
     * that were read: the scan decides nothing (the missed block may hold our own copy), so it is never
     * counted as an empty scan. With no start block (its read failed at the send) it reads back
     * MAX_SCAN_BLOCKS from the head, not 3. Plan 24-31 (AUD-TX-054, CR-23): newest first, it still reads on past a
     * failed block read to the older blocks (a lagging tip block must not hide an older readable one that holds the
     * consumer), and checks the attribution deadline before each read: past it, the pass ends 'incomplete'.
     */
    const findConsumer = async (
        head: number,
        deadline: number,
    ): Promise<{ kind: 'found'; hash: string; ours: boolean } | { kind: 'none' } | { kind: 'incomplete'; failedReads: number; deadlineHit: boolean }> => {
        const from = startBlock === null ? Math.max(0, head - MAX_SCAN_BLOCKS) : Math.max(0, startBlock - 3, head - MAX_SCAN_BLOCKS);
        let failedReads = 0;
        for (let n = head; n >= from; n--) {
            if (Date.now() >= deadline) return { kind: 'incomplete', failedReads, deadlineHit: true };
            const block = await bounded(sink, `block ${n}`, () => ctx.httpProvider.getBlock(n, true));
            if (!block) {
                failedReads += 1;
                continue;
            }
            for (const tx of block.prefetchedTransactions) {
                if (!sameAddr(tx.from, wallet) || tx.nonce !== nonce) continue;
                const ours =
                    sameAddr(tx.to, sent.to) && String(tx.data).toLowerCase() === String(sent.data).toLowerCase() && BigInt(tx.value) === BigInt(sent.value);
                return { kind: 'found', hash: tx.hash, ours };
            }
        }
        return failedReads > 0 ? { kind: 'incomplete', failedReads, deadlineHit: false } : { kind: 'none' };
    };
    if (st.consumedSeenAt === null) st.consumedSeenAt = Date.now();
    const seenAt = st.consumedSeenAt;
    const deadline = seenAt + boundMs;
    if (Date.now() >= deadline) return unattributed(st, seenAt);
    const head = await bounded(sink, 'block number', () => ctx.httpProvider.getBlockNumber());
    const scan = head === undefined ? null : await findConsumer(head, deadline);
    const found = scan !== null && scan.kind === 'found' ? scan : null;
    if (scan !== null && scan.kind === 'incomplete') {
        // AUD-TX-042: a block could not be read (or the deadline ended the pass), so this scan proves nothing; the
        // lock is kept and the next check scans again, until the attribution deadline.
        sink.warn(
            {
                op: 'tx.settle.scan-incomplete',
                chain: ctx.chain.name,
                wallet,
                nonce,
                head,
                failedReads: scan.failedReads,
                deadlineHit: scan.deadlineHit,
                signed: signedList(st),
            },
            `Nonce ${nonce} was consumed, but ${scan.failedReads} block read(s) of the scan failed${scan.deadlineHit ? ' and the attribution deadline ended it' : ''}; scanning again at the next check with the lock held`,
        );
    } else if (found) {
        const o = await consumerOutcome(st, found, takenOver);
        if (o !== undefined) return o;
    } else if (head !== undefined && st.undecidedTaker === null) {
        // OD-94 (AUD-TX-074): a mined taker whose transaction is still unread is the known consumer, so only the deadline ends it.
        st.emptyScans += 1;
        if (st.emptyScans >= MAX_EMPTY_SCANS) {
            sink.warn(
                { op: 'tx.settle.nonce-consumed', chain: ctx.chain.name, wallet, nonce, hash: null, signed: signedList(st) },
                `Nonce ${nonce} was consumed, and no transaction at it was found in the last ${MAX_SCAN_BLOCKS} blocks`,
            );
            return finish(st, { kind: 'nonce-consumed', nonce, hash: null, receipt: null });
        }
    }
    if (Date.now() >= deadline) return unattributed(st, seenAt);
    return undefined;
}

async function consumerOutcome(
    st: SettleState,
    found: { kind: 'found'; hash: string; ours: boolean },
    takenOver: TakenOver,
): Promise<SettleOutcome | undefined> {
    const { ctx, sink, sent, wallet, nonce, what, hashes, prior, takeoverHashes } = st;
    const r = await bounded(sink, `receipt ${found.hash}`, () => ctx.httpProvider.getTransactionReceipt(found.hash));
    const taken = takeoverHashes.find((t) => t.hash.toLowerCase() === found.hash.toLowerCase());
    if (r && taken) {
        // OD-83 (AUD-TX-068): undefined is "decide at the next check" (the taker's transaction read failed), as
        // receiptOutcome treats it; the lock stays held until the attribution deadline (OD-88), never a nonce-consumed
        // by the taker's own hash.
        return takenOver(taken, r);
    }
    if (taken === undefined) st.undecidedTaker = null; // the scan found another consumer at the nonce
    if (r && prior.some((h) => h.toLowerCase() === found.hash.toLowerCase())) return finish(st, { kind: 'lost-race', nonce, hash: found.hash, receipt: r });
    if (r && found.ours) {
        hashes.push(found.hash);
        sink.info(
            { op: 'tx.settle.repriced-landed', chain: ctx.chain.name, wallet, nonce, hash: found.hash, signedTxHash: sent.hash },
            `Our ${what} at nonce ${nonce} landed under a repriced copy ${found.hash} (same target, calldata and value)`,
        );
        return finish(
            st,
            r.status === 1 ? { kind: 'mined', hash: found.hash, receipt: r, replaced: true } : { kind: 'reverted', hash: found.hash, receipt: r },
        );
    }
    if (r) {
        sink.warn(
            { op: 'tx.settle.nonce-consumed', chain: ctx.chain.name, wallet, nonce, hash: found.hash, signed: signedList(st) },
            `Nonce ${nonce} was consumed by ${found.hash}, which is not our ${what}`,
        );
        return finish(st, { kind: 'nonce-consumed', nonce, hash: found.hash, receipt: r });
    }
    return undefined;
}
