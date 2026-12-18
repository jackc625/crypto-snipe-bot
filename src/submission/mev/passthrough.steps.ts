import { isError } from 'ethers';
import { logger } from '../../infra/logger.ts';

export const log = logger.child({ module: 'mev-passthrough' });

/**
 * AUD-TX-039 (WR-24, D-04): a broadcast error after which the node may still hold the transaction: a
 * timeout (RPC_TIMEOUT_MS), a transport or server failure, or the node already knowing it. Every other
 * error is the node's own refusal of the transaction, which then never reached its pool.
 */
export function broadcastMayHaveLanded(err: unknown): boolean {
    if (isError(err, 'TIMEOUT') || isError(err, 'NETWORK_ERROR') || isError(err, 'SERVER_ERROR')) return true;
    const text = String(
        (err as { info?: { error?: { message?: unknown } } } | null)?.info?.error?.message ?? (err as { message?: unknown } | null)?.message ?? '',
    );
    return /already known/i.test(text);
}
