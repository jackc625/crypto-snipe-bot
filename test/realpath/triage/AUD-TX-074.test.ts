// test/realpath/triage/AUD-TX-074.test.ts
// Phase 27 re-review (operator ruling D-59, card OD-94): AUD-TX-074, two faults around an anti-rug takeover the settle
// could not decide yet (AUD-TX-069).
//
// - Three scans that find no transaction at the used nonce end the settle nonce-consumed. They did so although a mined
//   taker was known and only its transaction was unread, before the attribution deadline and without the takeover alert.
//   And the count of such scans was kept through a reorg that un-mined the nonce, so one scan could end the next wait.
//   Correct: while a takeover is undecided only the deadline (PUBLIC_TX_WAIT_MS) ends it, preempted by the taker with its
//   alert; after a reorg the count starts again.
// - The alert said the taker's transaction "could not be read for 60 s" also when its first failed read was a moment before
//   the deadline. Correct: the time since that read first failed. Outcome and timing are as before.
//
// Empty scans: the node catches up more blocks than the scan reads back (MAX_SCAN_BLOCKS) at once, as
// characterization/settleUnderLock.test.ts does. Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { Transaction, toQuantity } from 'ethers';
import { labelAddress } from '../harness/chain.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { alertsMatching, blocksUntil, broadcastAndSettle, GWEI, ops, queueWaiter, type SendRun } from './fixtures/AUD-TX-072-sends.ts';
import { must } from '../../helpers/must.ts';

const BOUND_MS = 60_000;

const settleModule = (): Promise<typeof import('../../../src/submission/txSettle.ts')> => import('../../../src/submission/txSettle.ts');

/** A public send settling in its lock, taken over by an anti-rug op that mined; `afterMined` runs before the lender resumes. */
async function minedTakeover(sc: Scenario, afterMined: (takerHash: string) => void): Promise<{ run: SendRun; takerHash: string }> {
    const settle = await settleModule();
    const rec = await import('../../../src/submission/mev/reconciliation.ts');
    const run = await broadcastAndSettle(sc, { maxFee: 30n, tip: 2n });
    await blocksUntil(sc, () => false, 3_000);
    let takerHash = '';
    const taker = await queueWaiter(sc, 'antirug.sell', async () => {
        const t = must(settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address), 'settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address)');
        const r = rec.replacementBid(t.payload.previousBid, t.payload.previousBid, t.payload.ceilings, t.payload.feeMarket, { takeover: true });
        if (r.kind !== 'bid') throw new Error('no valid takeover bid');
        const raw = await sc.ctx.wallet.signTransaction({
            chainId: sc.ctx.chain.chainId,
            nonce: t.grant.nonce,
            to: labelAddress('aud-tx-074.antirug'),
            gasLimit: 60_000n,
            ...r.bid,
        });
        takerHash = must(Transaction.from(raw).hash, 'Transaction.from(raw).hash');
        t.payload.recordSigned(takerHash, t.grant.nonce);
        await sc.ctx.httpProvider.broadcastTransaction(raw);
        sc.node.mine({ include: [takerHash] });
        afterMined(takerHash);
        t.grant.settle({ status: 'taken', hash: takerHash });
        return 'taken';
    });
    await blocksUntil(sc, () => taker.done(), 10_000);
    return { run, takerHash };
}

const readFailures = (hash: string): number => ops('tx.settle.read-failed').filter((o) => String(o.what) === `transaction ${hash}`).length;

/** Mine past the scan window at once; returns the oldest block the next scan reads. */
async function pastScanWindow(sc: Scenario): Promise<number> {
    const { MAX_SCAN_BLOCKS } = await settleModule();
    for (let i = 0; i < MAX_SCAN_BLOCKS + 4; i++) sc.node.mine({ include: [] });
    return sc.node.head - MAX_SCAN_BLOCKS;
}

describe('AUD-TX-074: an undecided takeover ends only at the attribution deadline, and its alert tells the unread time (OD-94)', () => {
    it('three empty scans do not end a takeover that was seen and is undecided; the deadline does, with the alert', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { run, takerHash } = await minedTakeover(sc, () => sc.node.failNext('eth_getTransactionByHash', { times: 10_000 }));
        const seenAt = Date.now();
        await stepUntilTrue(() => readFailures(takerHash) > 0, { what: 'the first failed read', maxSteps: 2_000 });
        // The receipt is gone again (a lagging node) and the taker's block is older than the scan reads.
        sc.node.hideReceipt(takerHash, 10_000);
        await pastScanWindow(sc);
        await stepFor(BOUND_MS - 10_000 - (Date.now() - seenAt), 50);
        expect(run.done()).toBe(false);
        await stepFor(25_000, 50);
        expect(run.value()).toMatchObject({ kind: 'preempted-by-antirug', takeoverHash: takerHash });
        expect(alertsMatching(/TAKEN OVER BY ANTI-RUG/)).toHaveLength(1);
        expect(ops('tx.settle.nonce-consumed')).toEqual([]);
    });

    it('a reorg that un-mines the nonce starts the count of empty scans again', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const run = await broadcastAndSettle(sc, { maxFee: 30n, tip: 2n });
        await stepFor(1_000, 50);
        const consumer = sc.node.addForeignTransaction(
            await sc.wallet.signTransaction({
                type: 2,
                chainId: 1n,
                nonce: run.nonce,
                to: labelAddress('aud-tx-074.consumer'),
                value: 1n,
                gasLimit: 21_000n,
                maxFeePerGas: 40n * GWEI,
                maxPriorityFeePerGas: 3n * GWEI,
            }),
        );
        sc.node.mine({ include: [consumer] });
        const minedIn = sc.node.head;
        const oldest = toQuantity(await pastScanWindow(sc));
        const scans = (): number => sc.node.callLog.filter((c) => c.method === 'eth_getBlockByNumber' && c.blockTag === oldest).length;
        await stepUntilTrue(() => scans() === 2, { what: 'two whole empty scans', maxSteps: 10_000 });
        await stepFor(1_000, 50);
        sc.node.reorg({ fromBlock: minedIn, drop: [consumer] });
        await stepFor(5_000, 50);
        expect(run.done()).toBe(false);
        // Used again: one scan is not enough to end it (a scan takes about 3 s and the next check is 4 s later).
        sc.node.mine({ include: [consumer] });
        await pastScanWindow(sc);
        await stepFor(10_000, 50);
        expect(run.done()).toBe(false);
        await stepFor(20_000, 50);
        expect(run.value()).toMatchObject({ kind: 'nonce-consumed', nonce: run.nonce, hash: null });
    });

    it('the first failed read comes just before the deadline: the alert tells that time, not the whole wait', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        // Until then the taker's receipt is hidden and no block can be read: the nonce is used, its consumer unknown.
        let blocksBack = false;
        const { run, takerHash } = await minedTakeover(sc, (hash) => {
            sc.node.hideReceipt(hash, 10_000);
            sc.node.failNext('eth_getBlockByNumber', { times: 100_000, after: () => !blocksBack });
            sc.node.failNext('eth_getTransactionByHash', { times: 10_000 });
        });
        await stepUntilTrue(() => ops('tx.settle.scan-incomplete').length > 0, { what: 'the first scan', maxSteps: 2_000 });
        await stepFor(BOUND_MS - 8_000, 50);
        expect({ ended: run.done(), failedReads: readFailures(takerHash) }).toEqual({ ended: false, failedReads: 0 });
        sc.node.hideReceipt(takerHash, 1);
        blocksBack = true;
        await stepFor(20_000, 50);
        expect(run.value()).toMatchObject({ kind: 'preempted-by-antirug', takeoverHash: takerHash });
        const alert = must(alertsMatching(/TAKEN OVER BY ANTI-RUG/)[0], 'the takeover alert');
        const told = /could not be read for (\d+) s/.exec(alert);
        expect(told).not.toBeNull();
        expect(Number(must(told, 'told')[1])).toBeLessThanOrEqual(10);
        expect(ops('tx.preempted.antirug')).toHaveLength(1);
    });
});
