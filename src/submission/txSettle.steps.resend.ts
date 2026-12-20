import type { JsonRpcProvider } from 'ethers';
import { broadcastAnswer, type BroadcastAnswer } from './broadcastAnswer.ts';
import { rpcTimeoutMs } from '../infra/boundedRequest.ts';
import { withTimeout } from '../infra/withTimeout.ts';
import type { NonceLockHeld, NonceLockScope } from '../infra/concurrency/nonceAuthority.ts';
import { isTakeoverEligibleOp } from './settleTakeover.ts';
import { eligibleWaiter, upgraded, type SettleState } from './txSettle.steps.ts';

/**
 * AUD-TX-073 (card OD-93, operator ruling D-58; D-04, D-05): send the same signed bytes again when their broadcast got no
 * answer, since the transaction may be in no mempool: a replacement must bid 12.5% more, and when none fits under the
 * ceiling nothing else would ever be sent. The settle calls it at every check that read the nonce as pending, under the
 * wallet lock. It signs nothing and records no hash (the hash is in the settle's list since the send).
 *
 * It sends nothing:
 *   - for a transaction a node answered (`st.unanswered` is null), so a normal settle makes no extra call;
 *   - once a replacement was accepted or got no answer: the replacement's bytes take the place of the older ones. One the
 *     node refused replaced nothing, so the older bytes are still the ones that can land;
 *   - once the nonce was lent (`st.lent`), whatever the taker did with it: its transaction may be private and still able to
 *     land, and our public bytes would compete with an anti-rug exit;
 *   - while an eligible waiter or an upgrade is there to take the nonce over. That cannot leave the nonce stuck: the
 *     anti-rug ceiling is at least 1.125 x the routine one (a boot rule), so a takeover is refused only while the base fee
 *     is above the anti-rug ceiling, and our own transaction, bid at most at the routine ceiling, cannot mine then either.
 *
 * What the node's answer to a re-send means. None of them releases the lock: the first send may be live on another node,
 * and only the chain (a receipt, or the latest nonce) decides the nonce.
 *   - accepted, or already known: a node has it. It is still re-sent at each check, so a node that drops it gets it back.
 *   - nonce too low: the nonce is used. The next check reads it as consumed and decides from the chain.
 *   - replacement underpriced: that node holds another transaction at the nonce. It can land; the next checks see it.
 *   - insufficient funds, a fee below the node's minimum, or any other refusal: it cannot enter that pool now. It is sent
 *     again at the next check, and the replacement ladder and its stuck alert go on as before.
 *   - no answer: the same as the first send.
 *
 * Bounded by RPC_TIMEOUT_MS, and by an anti-rug op that queues (or an upgrade) meanwhile: the settle then stops waiting for
 * the answer. Returns true when one is there, so the settle goes on to the takeover at once.
 */
export async function resendUnanswered(st: SettleState, provider: JsonRpcProvider): Promise<boolean> {
    const u = st.unanswered;
    const scope = st.scope;
    if (u === null || st.lent || scope === null || !scope.isActive()) return false;
    const takeoverNext = (): boolean => eligibleWaiter(st) !== undefined || upgraded(st);
    if (takeoverNext()) return true;
    // broadcastTransaction also reads the block number, and ethers keeps that read's failure for 250 ms, so the first re-send
    // after a lost answer can read as unanswered although a node took it. The next check's re-send then gets the answer.
    const answered = withTimeout(() => provider.broadcastTransaction(u.raw), rpcTimeoutMs(), 're-send').then(
        () => noteAnswer(st, u, 'accepted'),
        (err: unknown) => noteAnswer(st, u, broadcastAnswer(err), err),
    );
    if (!st.lendable) {
        await answered;
        return false;
    }
    armWaits(st, scope.held, scope);
    await Promise.race([answered, st.yieldWait, ...(st.upgradeWait !== null ? [st.upgradeWait.promise] : [])]);
    return takeoverNext();
}

/** Log a re-send's answer, only when it differs from the last one (a check runs every few seconds). */
function noteAnswer(st: SettleState, u: NonNullable<SettleState['unanswered']>, answer: BroadcastAnswer | 'accepted', err?: unknown): void {
    const taken = answer === 'accepted' || answer === 'known';
    if (taken) u.reached = true;
    if (u.lastAnswer === answer) return;
    u.lastAnswer = answer;
    const { ctx, sink, wallet, nonce, what } = st;
    const fields = { op: 'tx.resend', chain: ctx.chain.name, wallet, nonce, hash: u.hash, answer };
    if (taken) sink.info(fields, `Re-sent the same signed ${what} at nonce ${nonce}, whose broadcast got no answer: a node has it`);
    else
        sink.warn(
            { ...fields, err },
            `Re-sent the same signed ${what} at nonce ${nonce}, whose broadcast got no answer: ${answer}; sending it again at each check`,
        );
}

/**
 * How the stuck transaction can still settle, for the alerts. A transaction that may have reached no node is never said to
 * recover by itself.
 */
export function recoveryText(st: SettleState, when: string): string {
    const u = st.unanswered;
    if (u === null || u.reached) return `recovers by itself ${when}`;
    const unsure = `the broadcast of ${u.hash} got no answer, so it may have reached no node`;
    return st.lent
        ? `${unsure}; it is not sent again, because its nonce was lent to an anti-rug op`
        : `re-sends the same signed transaction at every check until it mines or is replaced: ${unsure}`;
}

export function armWaits(st: SettleState, held: NonceLockHeld, scope: NonceLockScope): void {
    const { opts } = st;
    if (st.upgradeWait === null && opts.antiRugUpgraded) {
        const u = opts.antiRugUpgraded.whenRequested();
        st.upgradeWait = u;
        // Resolved: the upgrade arrived (and left its waiter list); a later wait takes a fresh one.
        void u.promise.then(() => {
            if (st.upgradeWait === u) st.upgradeWait = null;
        });
    }
    if (st.yieldWait === null) {
        const w = scope.whenYieldRequested(isTakeoverEligibleOp);
        st.yieldWait = w;
        // Resolved: an eligible op queued; the next wait after it takes a fresh listener.
        void w.then(() => {
            if (st.yieldWait === w) st.yieldWait = null;
        });
    }
}
