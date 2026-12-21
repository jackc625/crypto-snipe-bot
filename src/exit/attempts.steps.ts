import type { ChainContext } from '../chain/index.ts';
import { MAX_SCAN_BLOCKS } from '../submission/txSettle.ts';
import { selectOtherExitAttemptsOnChain, parseExitAttemptHashes } from '../infra/db/index.ts';
import type { ExitAttemptHash, UnresolvedExitAttempt } from '../infra/db/index.ts';
import { scanForWalletNonce } from '../submission/walletNonceScan.ts';
import { positionLabel, type PositionRef } from '../chain/positionRef.ts';
import { alertNoWait } from './log.ts';
import type { ExitAttemptDecision } from './attemptRecord.ts';

/** Attempts whose re-check loop is running, and the head when each was first seen with its nonce used and no receipt. */
export const watchedExitAttempts = new Set<number>();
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
export function forgetExitAttemptState(id: number): void {
    exitAttemptUnresolvedSince.delete(id);
    exitAttemptAlerted.delete(id);
    const prefix = `${id}:`;
    for (const key of [...exitAttemptScanCursor.keys()]) if (key.startsWith(prefix)) exitAttemptScanCursor.delete(key);
}

export function exitAttemptAlertOnce(ctx: ChainContext, id: number, key: string, message: string): void {
    let keys = exitAttemptAlerted.get(id);
    if (!keys) exitAttemptAlerted.set(id, (keys = new Set()));
    if (keys.has(key)) return;
    keys.add(key);
    alertNoWait(ctx, message);
}

export interface ExitAttemptRun {
    readonly row: UnresolvedExitAttempt;
    readonly ref: PositionRef;
    readonly known: Set<string>;
    readonly ownHashes: Set<string>;
    readonly head: number;
    others: ReturnType<typeof selectOtherExitAttemptsOnChain> | null;
    readonly decided: Array<Record<string, unknown>>;
}

export async function usedNonceOutcome(ctx: ChainContext, run: ExitAttemptRun, nonce: number): Promise<ExitAttemptDecision | null> {
    const { row, ref, known, ownHashes, head, decided } = run;
    // Another of our own exit transactions at this nonce mined: this attempt cannot land there.
    let byAttempt: Record<string, unknown> | null = null;
    run.others ??= selectOtherExitAttemptsOnChain(row.id, row.chain, Math.max(0, row.created_block - 10_000));
    for (const other of run.others) {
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
        return null;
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
        return null;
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
