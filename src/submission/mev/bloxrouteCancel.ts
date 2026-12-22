import type { BroadcastHandle } from './types.ts';
import { logger } from '../../infra/logger.ts';

export const log = logger.child({ module: 'mev-bloxroute' });

/**
 * Plan 24-30 Task 2 (AUD-TX-052, T-24-11214; ruling D-600): the nonce cancel's settle reports every transaction
 * signed at the cancelled nonce to the send's write-ahead record (the buy intent, the exit attempt), as the
 * passthrough route bridges its settle:
 *   - a D-57 anti-rug transaction that takes the nonce over arrives tagged takeover and is forwarded tagged
 *     takeover, before it is broadcast. Plan 24-31 Task 1 (AUD-EXIT-049, 24-REVIEW.md WR-66, WR-75, D-57): a record
 *     that cannot take it (a busy or failing database) is logged (tx.takeover.record-failed) and alerted once per
 *     cancel, never thrown to the taker: the anti-rug transaction still goes;
 *   - every transaction the settle signs itself is the cancel's 0-value transfer to the wallet: forwarded tagged
 *     cancel, never as a plain buy or sell hash (a status-1 receipt of it is not a landed buy or a sale). A
 *     cancel that cannot be recorded is still sent (it frees the wallet's nonce; the record's chain-truth check
 *     then finds it as another transaction of the wallet, never as the buy or the sale).
 */
export function cancelOnSigned(
    broadcast: BroadcastHandle | undefined,
    nonce: number,
    lenderOp: string,
): ((hash: string, n: number, validity: { deadlineTs?: number; takeover?: { by: string } }) => void) | undefined {
    const record = broadcast?.onSigned;
    if (!record) return undefined;
    let takeoverAlerted = false;
    return (hash, n, validity) => {
        if (validity.takeover) {
            try {
                record({ hash, nonce: n, takeover: validity.takeover });
            } catch (err) {
                log.error(
                    {
                        op: 'tx.takeover.record-failed',
                        where: 'bloxroute-cancel',
                        nonce: n,
                        hash,
                        takerOp: validity.takeover.by,
                        lenderOp,
                        leg: broadcast?.leg ?? 'buy',
                        err,
                    },
                    `The cancelled ${broadcast?.leg === 'buy' || broadcast?.leg === undefined ? 'buy' : 'sell'} at nonce ${n} could not record the takeover transaction ${hash} of ${validity.takeover.by}; the takeover is sent anyway`,
                );
                const alert = broadcast?.finality?.alert;
                if (!takeoverAlerted && alert) {
                    takeoverAlerted = true;
                    const msg =
                        `*[TAKEOVER NOT RECORDED]* the bloXroute ${broadcast?.leg === 'buy' || broadcast?.leg === undefined ? 'buy' : 'sell'}${broadcast?.token ? ` of \`${broadcast.token}\`` : ''} cancelled at nonce ${n} (op ${lenderOp}) could not record ` +
                        `the anti-rug transaction ${hash} (${validity.takeover.by}) that takes its nonce over (${err instanceof Error ? err.message : String(err)}). The anti-rug transaction is sent anyway. ` +
                        `If the bot restarts before this nonce settles, check the wallet's transaction at nonce ${n} by hand.`;
                    void (async () => alert(msg))().catch((alertErr: unknown) => {
                        log.warn({ op: 'tx.takeover.alert-failed', nonce: n, err: alertErr }, 'The takeover-not-recorded alert could not be sent');
                    });
                }
            }
            return;
        }
        try {
            record({ hash, nonce: n, cancel: true });
        } catch (err) {
            log.error(
                { op: 'bloxroute.cancel.record-failed', nonce, hash, err },
                `The nonce cancel ${hash} could not be recorded before broadcast; it is sent anyway to free nonce ${nonce}`,
            );
        }
    };
}
