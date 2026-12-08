// src/utils/walletNonceScan.ts
// The bounded nonce-identity scan shared by the buy-intent decision (src/bot.ts decideIntent, plan 24-10) and
// the exit-attempt decision (src/exitEngine.ts decideExitAttempt, plan 24-30, operator ruling D-599): find the
// wallet's transaction at a used nonce in the blocks from the record's created_block to the head, so an outcome
// is decided from the transaction found on chain and never from a missing receipt alone.

import type { Provider } from 'ethers';

/** Blocks one re-check scans at most (the scan resumes from there at the next re-check). */
export const SCAN_BLOCKS_PER_CHECK = 64;

/**
 * Find the wallet's transaction at `nonce` in the blocks from `fromBlock` to `head` (full transactions),
 * SCAN_BLOCKS_PER_CHECK blocks per call; `cursor` keeps, per key (a record id; plan 24-31 AUD-EXIT-051: the exit
 * attempt's `id:nonce`, one scan per nonce), the next block to read, so the scan resumes where it stopped at the
 * next call; a caller may set the key's start block itself (AUD-EXIT-052). `{ found: false }` means the scan has not finished (the bound was
 * reached, or it read up to the head without a match): the caller leaves the record open. A block that cannot
 * be read throws (the caller's re-check is inconclusive and left open).
 */
export async function scanForWalletNonce<K>(
    provider: Pick<Provider, 'getBlock'>,
    cursor: Map<K, number>,
    id: K,
    wallet: string,
    nonce: number,
    fromBlock: number,
    head: number,
): Promise<{ found: true; hash: string } | { found: false }> {
    const who = wallet.toLowerCase();
    const start = cursor.get(id) ?? Math.max(0, fromBlock);
    const end = Math.min(head, start + SCAN_BLOCKS_PER_CHECK - 1);
    for (let n = start; n <= end; n++) {
        const block = await provider.getBlock(n, true);
        if (!block) throw new Error(`block ${n} is not available for the nonce-identity scan`);
        for (const tx of block.prefetchedTransactions) {
            if (tx.from.toLowerCase() === who && tx.nonce === nonce) return { found: true, hash: tx.hash };
        }
        cursor.set(id, n + 1);
    }
    return { found: false };
}
