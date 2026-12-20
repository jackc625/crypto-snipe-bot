// src/submission/broadcastSigned.ts
// Phase 27 code review WR-03 (AUD-TX-070, card OD-89, operator ruling D-53; D-04): the one rule for a public broadcast
// whose answer never came. The passthrough strategy has had it since AUD-TX-039 (WR-24); the public fallback sells, the
// deliberate public buy and (AUD-TX-071, card OD-91, ruling D-56) the public approvals share it from here. The caller has signed the transaction and recorded its hash, holds the
// wallet's nonce lock, and settles the returned transaction under that lock (settleUnderLock), so the lock is never
// released while a transaction the node may have accepted can still land at its nonce. Only a proven refusal of the send
// is thrown (AUD-TX-072: broadcastAnswer.ts lists which error is what). A transaction whose answer never came carries its
// signed bytes to the settle, which re-sends them (AUD-TX-073: it may have reached no node).

import { type Provider, type TransactionRequest, type Wallet, Transaction } from 'ethers';
import { broadcastAnswer } from './broadcastAnswer.ts';
import type { SentTransaction } from './txSettle.ts';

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
 * Broadcast `signedRaw` through `provider` and return the transaction to settle. When the error does not prove a refusal,
 * the transaction may have been accepted: it is built from the signed bytes and returned as sent, after `onUnanswered`
 * logged it, with the bytes to re-send (`unansweredRaw`) unless the node said it already has it. A refusal is rethrown.
 * With no provider (a wallet built without one) nothing is sent.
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
        const answer = broadcastAnswer(err);
        if (answer === 'refused') throw err;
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
            ...(answer === 'unanswered' ? { unansweredRaw: signedRaw } : {}),
        };
        onUnanswered(err, sent);
        return sent;
    }
}
