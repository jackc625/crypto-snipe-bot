// src/submission/broadcastSigned.ts
// Phase 27 code review WR-03 (AUD-TX-070, card OD-89, operator ruling D-53; D-04): the one rule for a public broadcast
// whose answer never came. The passthrough strategy has had it since AUD-TX-039 (WR-24); the public fallback sells, the
// deliberate public buy and (AUD-TX-071, card OD-91, ruling D-56) the public approvals share it from here. The caller has signed the transaction and recorded its hash, holds the
// wallet's nonce lock, and settles the returned transaction under that lock (settleUnderLock), so the lock is never
// released while a transaction the node may have accepted can still land at its nonce.

import { type Provider, type TransactionRequest, type Wallet, Transaction, isError } from 'ethers';
import type { SentTransaction } from './txSettle.ts';

/**
 * AUD-TX-039 (WR-24, D-04): a broadcast error after which the node may still hold the transaction: a
 * timeout (RPC_TIMEOUT_MS), a transport or server failure, or the node already knowing it. Every other
 * error is the node's own refusal of the transaction, which then never reached its pool.
 */
function broadcastMayHaveLanded(err: unknown): boolean {
    if (isError(err, 'TIMEOUT') || isError(err, 'NETWORK_ERROR') || isError(err, 'SERVER_ERROR')) return true;
    const text = String(
        (err as { info?: { error?: { message?: unknown } } } | null)?.info?.error?.message ?? (err as { message?: unknown } | null)?.message ?? '',
    );
    return /already known/i.test(text);
}

/**
 * The unsigned transaction the wallet's own sendTransaction would sign for `request` (populate, drop `from`), with the
 * same RPC calls in the same order (OD-91). It signs nothing: the caller signs it at its own site, inside its lock.
 */
export async function unsignedSend(wallet: Wallet, request: TransactionRequest): Promise<Transaction> {
    const pop = await wallet.populateTransaction(request);
    delete pop.from;
    return Transaction.from(pop);
}

/**
 * Broadcast `signedRaw` through `provider` and return the transaction to settle. When the broadcast got no answer (a
 * timeout or a transport failure, or the node already knew it), the transaction may have been accepted: it is built from
 * the signed bytes and returned as sent, after `onUnanswered` logged it. A refusal the node answered is rethrown. With no
 * provider (a wallet built without one) nothing is sent.
 */
export async function broadcastSigned(
    provider: Provider | null,
    signedRaw: string,
    onUnanswered: (err: unknown, sent: SentTransaction) => void,
): Promise<SentTransaction> {
    if (!provider) throw new Error('the wallet has no provider to broadcast through');
    try {
        return await provider.broadcastTransaction(signedRaw);
    } catch (err) {
        if (!broadcastMayHaveLanded(err)) throw err;
        const signed = Transaction.from(signedRaw);
        const sent: SentTransaction = {
            hash: signed.hash!,
            nonce: signed.nonce,
            to: signed.to,
            data: signed.data,
            value: signed.value,
            gasLimit: signed.gasLimit,
            chainId: signed.chainId,
            type: signed.type,
            maxFeePerGas: signed.maxFeePerGas,
            maxPriorityFeePerGas: signed.maxPriorityFeePerGas,
            gasPrice: signed.gasPrice,
        };
        onUnanswered(err, sent);
        return sent;
    }
}
