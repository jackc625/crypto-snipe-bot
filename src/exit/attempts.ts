import { logger } from '../infra/logger.ts';
import type { ChainContext } from '../chain/index.ts';
import { MAX_SCAN_BLOCKS } from '../submission/txSettle.ts';
import {
    resolveExitAttempt,
    selectUnresolvedExitAttempts,
    selectOtherExitAttemptsOnChain,
    parseExitAttemptHashes,
    deleteClosedTradeExitStates,
} from '../infra/db/index.ts';
import type { ExitAttemptHash, ExitAttemptState, UnresolvedExitAttempt } from '../infra/db/index.ts';
import { scanForWalletNonce } from '../submission/walletNonceScan.ts';
import { positionLabel, positionLogFields } from '../chain/positionRef.ts';
import { alertNoWait } from './log.ts';
import { attemptRef, type ExitAttemptDecision, receiptSoldToken, recordAttemptFromChain } from './attemptRecord.ts';
import { once } from '../infra/timers.ts';

/** Attempts whose re-check loop is running, and the head when each was first seen with its nonce used and no receipt. */
const watchedExitAttempts = new Set<number>();
const exitAttemptUnresolvedSince = new Map<number, number>();
/**
 * Per attempt and nonce (key `id:nonce`, plan 24-31 AUD-EXIT-051): the next block its nonce-identity scan reads
 * (scanForWalletNonce resumes there).
 */
const exitAttemptScanCursor = new Map<string, number>();

/**
 * Plan 24-31 (AUD-EXIT-052, 24-REVIEW.md WR-68, D-599): where an attempt's nonce-identity scan for `nonce` starts.
 * Its created_block when it has one. A created_block of 0 (the head read failed at recording) is never scanned from
 * genesis: the block where the wallet's nonce passed `nonce` is located by binary search on the wallet's nonce at a
 * block (O(log head) reads), kept for the process as the scan's cursor. When the node refuses a historical read (no
 * archive state), the scan starts MAX_SCAN_BLOCKS back from the head and the search is not tried again for that
 * attempt; a consumer further back leaves the attempt open with the [EXIT UNRESOLVED] by-hand alert (nothing is
 * decided from a missing receipt).
 */
async function exitAttemptScanStart(ctx: ChainContext, row: UnresolvedExitAttempt, key: string, nonce: number, head: number): Promise<number> {
    if (row.created_block > 0) return row.created_block;
    const kept = exitAttemptScanCursor.get(key);
    if (kept !== undefined) return kept;
    let start: number;
    try {
        let lo = 0;
        let hi = head;
        while (lo < hi) {
            const mid = Math.floor((lo + hi) / 2);
            if ((await ctx.httpProvider.getTransactionCount(ctx.wallet.address, mid)) > nonce) hi = mid;
            else lo = mid + 1;
        }
        start = lo;
        ctx.log.info(
            { token: row.token, attemptId: row.id, nonce, block: start, op: 'exit.attempt.scan-located' },
            'Exit attempt with no recorded start block: the block where its nonce was used, located by the wallet nonce at a block',
        );
    } catch (err) {
        start = Math.max(0, head - MAX_SCAN_BLOCKS);
        ctx.log.warn(
            { err, token: row.token, attemptId: row.id, nonce, from: start, op: 'exit.attempt.scan-bounded' },
            `Exit attempt with no recorded start block, and the node refused a historical nonce read: its scan reads the last ${MAX_SCAN_BLOCKS} blocks only`,
        );
    }
    exitAttemptScanCursor.set(key, start);
    return start;
}
const exitAttemptAlerted = new Map<number, Set<string>>();

/**
 * Plan 24-31 Task 4 (24-REVIEW.md IN-67, card OD-54): an attempt's per-attempt entries (its unresolved-since head,
 * its alert keys, its per-nonce scan cursors) end with the attempt, so they neither grow for the life of the process
 * nor carry a stale value into a later re-decision of the same id.
 */
function forgetExitAttemptState(id: number): void {
    exitAttemptUnresolvedSince.delete(id);
    exitAttemptAlerted.delete(id);
    const prefix = `${id}:`;
    for (const key of [...exitAttemptScanCursor.keys()]) if (key.startsWith(prefix)) exitAttemptScanCursor.delete(key);
}

function exitAttemptAlertOnce(ctx: ChainContext, id: number, key: string, message: string): void {
    let keys = exitAttemptAlerted.get(id);
    if (!keys) exitAttemptAlerted.set(id, (keys = new Set()));
    if (keys.has(key)) return;
    keys.add(key);
    alertNoWait(ctx, message);
}

/**
 * One chain-truth decision for one unresolved exit attempt (no throw: a failed read is 'open'). Used by the
 * boot pass (reconcileExitAttempts) and by every per-block re-check (watchExitAttempt).
 */
export async function decideExitAttempt(ctx: ChainContext, row: UnresolvedExitAttempt): Promise<ExitAttemptDecision> {
    const ref = attemptRef(row);
    let hashes: ExitAttemptHash[];
    try {
        hashes = parseExitAttemptHashes(row);
    } catch (err) {
        ctx.log.error(
            { err, attemptId: row.id, token: row.token, op: 'exit.attempt.unreadable' },
            'Exit attempt unreadable: its signed hashes cannot be parsed',
        );
        exitAttemptAlertOnce(
            ctx,
            row.id,
            'unreadable',
            `*[EXIT ATTEMPT UNREADABLE]* \`${row.token}\` attempt ${row.id}: its signed hashes cannot be parsed; check the wallet by hand.`,
        );
        return { kind: 'open', why: 'unreadable' };
    }
    const own = hashes.filter((h) => !h.takeover && !h.contested && !h.cancel);
    const takeovers = hashes.filter((h) => h.takeover);
    const contested = hashes.filter((h) => h.contested);
    const cancels = hashes.filter((h) => h.cancel && !h.takeover);
    const done = (state: Exclude<ExitAttemptState, 'signed'>, outcome: Record<string, unknown>): ExitAttemptDecision => {
        if (resolveExitAttempt(row.id, state, outcome))
            ctx.log.info(
                { token: row.token, ...positionLogFields(ref), attemptId: row.id, kind: row.kind, state, outcome, op: 'exit.attempt.resolved' },
                `Exit attempt resolved ${state} from chain truth`,
            );
        forgetExitAttemptState(row.id);
        return { kind: 'resolved', state };
    };
    try {
        for (const h of own) {
            const receipt = await ctx.httpProvider.getTransactionReceipt(h.hash);
            if (!receipt) continue;
            if (receipt.status === 1) return await recordAttemptFromChain(ctx, row, h.hash, receipt);
            return done('reverted', { hash: h.hash, block: receipt.blockNumber });
        }
        for (const t of takeovers) {
            const receipt = await ctx.httpProvider.getTransactionReceipt(t.hash);
            if (!receipt) continue;
            // An upgraded exit's own takeover of its stuck sell (it sold this position's token) is this attempt's sale.
            if (receipt.status === 1 && receiptSoldToken(receipt, row.token, ctx.wallet.address))
                return await recordAttemptFromChain(ctx, row, t.hash, receipt);
            // D-57 (OD-17, OD-54): an anti-rug transaction took this attempt's nonce over and mined; nothing of the
            // attempt executed and it is not a failed exit.
            return done('preempted-by-antirug', { takeoverHash: t.hash, takenBy: t.takeover?.by ?? null, nonce: row.nonce, block: receipt.blockNumber });
        }
        // Plan 24-30 Task 2 (AUD-TX-052, D-600): the bloXroute nonce cancel's own 0-value transfer mined at this
        // attempt's nonce: nothing of the attempt executed (never recorded as its sale).
        for (const c of cancels) {
            const receipt = await ctx.httpProvider.getTransactionReceipt(c.hash);
            if (!receipt) continue;
            return done('not-landed', { reason: 'cancelled', cancelHash: c.hash, nonce: row.nonce, block: receipt.blockNumber });
        }
        for (const c of contested) {
            const receipt = await ctx.httpProvider.getTransactionReceipt(c.hash);
            if (!receipt) continue;
            return done('not-landed', { reason: 'lost-race', minedHash: c.hash, nonce: row.nonce });
        }
        if (row.nonce === null) return { kind: 'open', why: 'no nonce recorded' };
        const latest = await ctx.httpProvider.getTransactionCount(ctx.wallet.address, 'latest');
        const head = await ctx.httpProvider.getBlockNumber();
        // Plan 24-31 Task 4 (AUD-EXIT-051, 24-REVIEW.md WR-67; operator ruling D-599): decided per own nonce. A later
        // attempt (after a step-aside, the re-read nonce N+1) is appended to the row whose nonce stays the first one,
        // so every nonce that carries an own hash is checked. The attempt resolves not-landed only when every such
        // nonce can no longer carry a sale of it: used by an identified transaction that is none of the row's hashes
        // (another exit attempt's, or any other found on chain), or unused with every own hash's window passed. An
        // unused own nonce whose window is open, or one used by our own transaction with no receipt visible yet, or one
        // whose user is not identified yet, keeps the row open. One scan per such nonce (cursor key `id:nonce`).
        const ownNonces = [...new Set(own.map((h) => h.nonce))].sort((x, y) => x - y);
        if (ownNonces.length === 0) ownNonces.push(row.nonce);
        const known = new Set(hashes.map((h) => h.hash.toLowerCase()));
        const ownHashes = new Set(own.map((h) => h.hash.toLowerCase()));
        let others: ReturnType<typeof selectOtherExitAttemptsOnChain> | null = null;
        let latestBlock: Awaited<ReturnType<typeof ctx.httpProvider.getBlock>> | undefined;
        const decided: Array<Record<string, unknown>> = [];
        for (const nonce of ownNonces) {
            if (latest > nonce) {
                // Another of our own exit transactions at this nonce mined: this attempt cannot land there.
                let byAttempt: Record<string, unknown> | null = null;
                others ??= selectOtherExitAttemptsOnChain(row.id, row.chain, Math.max(0, row.created_block - 10_000));
                for (const other of others) {
                    // Another attempt at this nonce already recorded as landed (its sale consumed the nonce).
                    if (other.state === 'landed' && other.nonce === nonce) {
                        byAttempt = { reason: 'nonce-used-by-attempt', attemptId: other.id, nonce };
                        break;
                    }
                    let theirs: ExitAttemptHash[];
                    try {
                        theirs = parseExitAttemptHashes(other);
                    } catch {
                        continue;
                    }
                    for (const h of theirs) {
                        if (h.nonce !== nonce || ownHashes.has(h.hash.toLowerCase())) continue;
                        const receipt = await ctx.httpProvider.getTransactionReceipt(h.hash);
                        if (receipt) {
                            byAttempt = { reason: 'nonce-used-by-attempt', attemptId: other.id, hash: h.hash, nonce };
                            break;
                        }
                    }
                    if (byAttempt !== null) break;
                }
                if (byAttempt !== null) {
                    decided.push(byAttempt);
                    continue;
                }
                // Plan 24-30 Task 1 (AUD-EXIT-048, T-24-11711; operator ruling D-599, refining AUD-EXIT-034's CR-09
                // fix): the transaction that used the nonce is identified on chain, as the buy side does (decideIntent):
                // the blocks from the attempt's start block are scanned (bounded per re-check) for the wallet's
                // transaction at this nonce. One of this attempt's own, takeover or contested hashes means it is ours,
                // and its receipt is not visible yet (all were read above): the attempt stays open until the receipt
                // decides it. Any other transaction means this attempt can no longer land at this nonce. A search that
                // has not finished stays open; a failed block read is inconclusive (open). Nothing is decided from a
                // missing receipt alone.
                const key = `${row.id}:${nonce}`;
                const from = await exitAttemptScanStart(ctx, row, key, nonce, head);
                const scan = await scanForWalletNonce(ctx.httpProvider, exitAttemptScanCursor, key, ctx.wallet.address, nonce, from, head);
                if (scan.found && !known.has(scan.hash.toLowerCase())) {
                    decided.push({ reason: 'nonce-used-by-other', hash: scan.hash, nonce, head });
                    continue;
                }
                const depth = ctx.chain.confirmDepth ?? 3;
                const since = exitAttemptUnresolvedSince.get(row.id) ?? head;
                exitAttemptUnresolvedSince.set(row.id, since);
                if (head - since >= 2 * depth) {
                    exitAttemptAlertOnce(
                        ctx,
                        row.id,
                        'by-hand',
                        `*[EXIT UNRESOLVED]* \`${row.token}\` (${positionLabel(ref)}): the exit attempt ${row.id}'s nonce ${nonce} is used but no receipt of its hashes is visible; the bot keeps checking each block and does not sell this attempt's tokens again meanwhile. Check the wallet by hand.`,
                    );
                }
                return { kind: 'open', why: scan.found ? 'nonce used by our hash, no receipt visible yet' : 'nonce used, transaction not identified yet' };
            }
            // This own nonce is unused: the attempt's hashes there can no longer land once every one's window passed.
            if (latestBlock === undefined) latestBlock = await ctx.httpProvider.getBlock('latest');
            const tip = latestBlock;
            const windowed = own.filter((h) => h.nonce === nonce && (h.lastTargetBlock !== undefined || h.deadlineTs !== undefined));
            const passed =
                windowed.length > 0 &&
                windowed.every(
                    (h) =>
                        (h.lastTargetBlock === undefined || head > h.lastTargetBlock) &&
                        (h.deadlineTs === undefined || (tip !== null && tip.timestamp > h.deadlineTs)),
                );
            if (!passed) return { kind: 'open', why: 'window open' };
            decided.push({ reason: 'window-passed', head });
        }
        // Every own nonce is decided: the last one's outcome, with each nonce's when the attempt spans several.
        const last = decided[decided.length - 1];
        return done('not-landed', decided.length === 1 ? last : { ...last, perNonce: decided });
    } catch (err) {
        ctx.log.warn(
            { err, attemptId: row.id, token: row.token, op: 'exit.attempt.inconclusive' },
            'Exit attempt re-check inconclusive (a chain read or a write failed): left open, re-checked at the next block',
        );
        return { kind: 'open', why: 'inconclusive' };
    }
}

/** Re-check an unresolved attempt once per chain block time until it is resolved. */
export function watchExitAttempt(ctx: ChainContext, id: number): void {
    if (watchedExitAttempts.has(id)) return;
    watchedExitAttempts.add(id);
    const tick = (): void => {
        once(
            'exit.attempt-watch',
            ctx.chain.blockTimeMs ?? 12_000,
            () => {
                void (async () => {
                    const row = selectUnresolvedExitAttempts().find((r) => r.id === id);
                    if (!row) {
                        watchedExitAttempts.delete(id);
                        return void forgetExitAttemptState(id);
                    }
                    const d = await decideExitAttempt(ctx, row);
                    if (d.kind === 'resolved') {
                        watchedExitAttempts.delete(id);
                        return void forgetExitAttemptState(id);
                    }
                    tick();
                })().catch((err: unknown) => {
                    ctx.log.error({ err, attemptId: id, op: 'exit.attempt.watch-failed' }, 'Exit attempt re-check failed: retried at the next block');
                    tick();
                });
            },
            { unref: true },
        );
    };
    tick();
}

/**
 * The boot pass (D-36): every unresolved exit attempt decided once from chain truth, after the buy-intent
 * reconciliation and before the exit-monitor resume, so the resume sees the true state (a tier whose sale
 * landed is completed; a position whose sale landed is sold, with the landed sale's row, never failed). The
 * attempts left open are re-checked each block. A failure of one attempt never stops the others.
 */
export async function reconcileExitAttempts(contexts: ChainContext[]): Promise<void> {
    // Plan 24-27 Task 3 (AUD-EXIT-043, IN-10): first, the exit_state rows a restart left behind for trades already
    // closed by a landed sell of ours (their finality re-check was in memory); the resume never selects them.
    const cleared = deleteClosedTradeExitStates();
    if (cleared.length > 0)
        logger.info(
            { op: 'exit.state.closed-cleared', trades: cleared },
            'Deleted the exit_state rows of trades already closed by a landed sell (a restart before the confirmation depth left them)',
        );
    const rows = selectUnresolvedExitAttempts();
    if (rows.length === 0) return;
    logger.info({ op: 'exit.attempt.reconcile', count: rows.length }, 'Reconciling unresolved exit attempts against the chain before the resume');
    for (const row of rows) {
        const ctx = contexts.find((c) => c.chain.name === row.chain);
        if (!ctx) {
            logger.warn(
                { op: 'exit.attempt.no-chain', attemptId: row.id, chain: row.chain, token: row.token },
                'An unresolved exit attempt names a chain that is not enabled: left open',
            );
            continue;
        }
        const d = await decideExitAttempt(ctx, row);
        if (d.kind === 'open') {
            ctx.log.warn(
                { op: 'exit.attempt.open', attemptId: row.id, token: row.token, why: d.why },
                'An exit attempt is still unresolved after the boot check: re-checked each block',
            );
            watchExitAttempt(ctx, row.id);
        }
    }
}
