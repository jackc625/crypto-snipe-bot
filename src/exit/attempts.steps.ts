import type { ChainContext } from '../chain/index.ts';
import { MAX_SCAN_BLOCKS } from '../submission/txSettle.ts';
import type { UnresolvedExitAttempt } from '../infra/db/index.ts';
import { alertNoWait } from './log.ts';

/** Attempts whose re-check loop is running, and the head when each was first seen with its nonce used and no receipt. */
export const watchedExitAttempts = new Set<number>();
export const exitAttemptUnresolvedSince = new Map<number, number>();
/**
 * Per attempt and nonce (key `id:nonce`, plan 24-31 AUD-EXIT-051): the next block its nonce-identity scan reads
 * (scanForWalletNonce resumes there).
 */
export const exitAttemptScanCursor = new Map<string, number>();

/**
 * Plan 24-31 (AUD-EXIT-052, 24-REVIEW.md WR-68, D-599): where an attempt's nonce-identity scan for `nonce` starts.
 * Its created_block when it has one. A created_block of 0 (the head read failed at recording) is never scanned from
 * genesis: the block where the wallet's nonce passed `nonce` is located by binary search on the wallet's nonce at a
 * block (O(log head) reads), kept for the process as the scan's cursor. When the node refuses a historical read (no
 * archive state), the scan starts MAX_SCAN_BLOCKS back from the head and the search is not tried again for that
 * attempt; a consumer further back leaves the attempt open with the [EXIT UNRESOLVED] by-hand alert (nothing is
 * decided from a missing receipt).
 */
export async function exitAttemptScanStart(ctx: ChainContext, row: UnresolvedExitAttempt, key: string, nonce: number, head: number): Promise<number> {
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
