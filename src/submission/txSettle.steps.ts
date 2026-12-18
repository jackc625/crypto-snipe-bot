import type { FeeBid, ReconcileLogger } from './mev/reconciliation.ts';
import type { SentTransaction } from './settleTakeover.ts';
import { rpcTimeoutMs } from '../infra/boundedRequest.ts';
import { withTimeout } from '../infra/withTimeout.ts';

/**
 * The longest block range the consumed-nonce scan reads back from the head. Plan 24-31 (AUD-EXIT-052, WR-68):
 * exported as the one bound for the exit attempt's nonce scan too, when its start block is unknown and the node
 * refuses historical state (src/exitEngine.ts exitAttemptScanStart).
 */
export const MAX_SCAN_BLOCKS = 256;
/** Scans in a row that may find no transaction at the consumed nonce before the settle stops looking. */
export const MAX_EMPTY_SCANS = 3;

export const sameAddr = (a: string | null | undefined, b: string | null | undefined): boolean =>
    String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();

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
