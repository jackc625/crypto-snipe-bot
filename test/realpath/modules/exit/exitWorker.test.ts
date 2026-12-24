// test/realpath/modules/exit/exitWorker.test.ts
// Phase 28 plan 28-15 (TEST-06, D-07, D-08): the serial exit worker (src/exit/worker.ts enqueueExit and its drain)
// on the real path, driving its real executor (executeFullSell, src/exit/fullSell.ts) and the real nonce lock.
// Merged from test/unit/exitEngine/exitWorker.test.ts (which swapped the executor for a hand-made one through
// _setSellExecutorForTesting and faked ethers, the database, the nonce authority, the receipt decoder and the tx
// manager) and test/unit/exitEngine/exitWorkerRealPath.test.ts (which faked ethers, the database, the receipt
// decoder, the settle helper and the tx manager). The old "single-level locking (CR-01)" case is merged into the
// first CR-01 case below: with the real executor, a worker exit that signs its approval and its sell under the
// real wallet lock completes, which an outer worker-level lock would deadlock (28-PRUNE-LIST.md).
//
// The queue cases enqueue exits of tokens the wallet holds none of: the real executor reads each token's balance
// (an eth_call the node logs, in order), finds 0 and closes it without signing, so the node's call log shows when
// each queued exit ran. A held balance read keeps the first exit in flight.
//
// Only the harness mocks are in use (harness/setup.ts).

import { MaxUint256 } from 'ethers';
import { describe, expect, it } from 'vitest';
import { encodeResult, labelAddress } from '../../harness/chain.ts';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { driveChain, heldPosition } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { approvalsSubmitted, sellsSubmitted } from '../../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import type { ExitReason, ExitWorkItem } from '../../../../src/exit/exitEngine.ts';
import { must } from '../../../helpers/must.ts';

/** A token the wallet holds none of: its balance read answers 0. */
function emptyToken(sc: Scenario, label: string): string {
    const token = labelAddress(`28-15 exit worker ${label}`);
    sc.node.setRead(token, 'balanceOf(address)', encodeResult(['uint256'], [0n]));
    return token;
}

function workItem(sc: Scenario, token: string, reason: ExitReason, tradeId: number): ExitWorkItem {
    return { ctx: sc.ctx, dex: sc.dex, tokenAddress: token, feeTier: null, ref: { kind: 'trade', tradeId }, reason, reasonDetail: `${reason} detail` };
}

/** The node's balance reads of `token`, in arrival order (their harness seq). */
function balanceReads(sc: Scenario, token: string): number[] {
    return sc.node.callLog.filter((c) => c.method === 'eth_call' && c.selector === '0x70a08231' && c.to === token.toLowerCase()).map((c) => c.seq);
}

/** The harness seq of each zero-balance close of `token`, in order. */
function closedAt(token: string): number[] {
    return recordedLogs()
        .filter((l) => l.obj?.op === 'exit.cleanup.zero-balance' && String(l.obj.token).toLowerCase() === token.toLowerCase())
        .map((l) => l.seq);
}

describe('exit worker: queue order on the real executor', () => {
    it('submits the second exit only AFTER the first resolves (no overlap)', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const a = emptyToken(sc, 'A');
        const b = emptyToken(sc, 'B');
        const hold = sc.node.hold('eth_call', { selector: 'balanceOf(address)', to: a });
        expect(sc.graph.exitEngine.enqueueExit(workItem(sc, a, 'stop-loss', 1))).toBe(true);
        expect(sc.graph.exitEngine.enqueueExit(workItem(sc, b, 'stop-loss', 2))).toBe(true);
        await stepUntilTrue(() => hold.parkedNow === 1, { what: "the first exit's balance read" });
        // While the first exit is in flight, the second never starts.
        await stepFor(5_000, 50);
        expect(balanceReads(sc, b)).toEqual([]);

        hold.release();
        await stepUntilTrue(() => closedAt(b).length === 1, { what: 'the second exit closing' });
        expect(closedAt(a)).toHaveLength(1);
        // Serial: the first exit ended before the second exit's first read.
        expect(must(balanceReads(sc, b)[0], "the second exit's balance read")).toBeGreaterThan(must(closedAt(a)[0], 'the first close'));
    });

    it('a late anti-rug is dequeued before an already-queued trailing-stop', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const first = emptyToken(sc, 'urgency');
        const trailing = emptyToken(sc, 'trailing');
        const rug = emptyToken(sc, 'rug');
        // The first exit occupies the worker.
        const hold = sc.node.hold('eth_call', { selector: 'balanceOf(address)', to: first });
        sc.graph.exitEngine.enqueueExit(workItem(sc, first, 'urgency-market-sell', 3));
        await stepUntilTrue(() => hold.parkedNow === 1, { what: "the first exit's balance read" });
        // While it is in flight: a trailing-stop (rank 2), then a LATE anti-rug (rank 0).
        sc.graph.exitEngine.enqueueExit(workItem(sc, trailing, 'trailing-stop', 4));
        sc.graph.exitEngine.enqueueExit(workItem(sc, rug, 'anti-rug', 5));

        hold.release();
        await stepUntilTrue(() => closedAt(trailing).length === 1, { what: 'the trailing-stop exit closing' });
        const rugRead = must(balanceReads(sc, rug)[0], "the anti-rug exit's balance read");
        const trailingRead = must(balanceReads(sc, trailing)[0], "the trailing-stop exit's balance read");
        expect(rugRead).toBeLessThan(trailingRead);
        // And the anti-rug exit ended before the trailing-stop exit started.
        expect(must(closedAt(rug)[0], 'the anti-rug close')).toBeLessThan(trailingRead);
    });

    it(
        'an exit queued behind waiting exits of the same or a higher rank keeps its place: stop-loss, then the two trailing stops in arrival order',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const first = emptyToken(sc, 'running');
            const [stopLoss, trailingA, trailingB] = [emptyToken(sc, 'stop-loss'), emptyToken(sc, 'trailing A'), emptyToken(sc, 'trailing B')];
            const hold = sc.node.hold('eth_call', { selector: 'balanceOf(address)', to: first });
            sc.graph.exitEngine.enqueueExit(workItem(sc, first, 'stop-loss', 7));
            await stepUntilTrue(() => hold.parkedNow === 1, { what: "the first exit's balance read" });
            const fromLog = recordedLogs().length;
            sc.graph.exitEngine.enqueueExit(workItem(sc, stopLoss, 'stop-loss', 8));
            sc.graph.exitEngine.enqueueExit(workItem(sc, trailingA, 'trailing-stop', 9));
            sc.graph.exitEngine.enqueueExit(workItem(sc, trailingB, 'trailing-stop', 10));
            expect(opEntries('exit.worker.enqueued', fromLog).map((e) => e.queueDepth)).toEqual([1, 2, 3]);

            hold.release();
            await stepUntilTrue(() => closedAt(trailingB).length === 1, { what: 'the last queued exit closing' });
            const reads = [stopLoss, trailingA, trailingB].map((t) => must(balanceReads(sc, t)[0], 'a queued exit reading its balance'));
            expect(reads).toEqual([...reads].sort((x, y) => x - y));
        },
    );

    it('blocks a double-enqueue of the same position and releases after settle', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const token = emptyToken(sc, 'same');
        const hold = sc.node.hold('eth_call', { selector: 'balanceOf(address)', to: token });
        const fromLog = recordedLogs().length;
        expect(sc.graph.exitEngine.enqueueExit(workItem(sc, token, 'stop-loss', 6))).toBe(true);
        // A second enqueue of the same position while it is queued or in flight is skipped.
        expect(sc.graph.exitEngine.enqueueExit(workItem(sc, token, 'stop-loss', 6))).toBe(false);
        expect(opEntries('exit.worker.skip-duplicate', fromLog).map((e) => e.reason)).toEqual(['stop-loss']);
        await stepUntilTrue(() => hold.parkedNow === 1, { what: "the exit's balance read" });
        hold.release();
        await stepUntilTrue(() => closedAt(token).length === 1, { what: 'the exit closing' });
        await stepFor(100, 10);
        expect(balanceReads(sc, token)).toHaveLength(1);

        // Settled: the position's queue lock is released, so a later genuine trigger enqueues and runs again.
        expect(sc.graph.exitEngine.enqueueExit(workItem(sc, token, 'anti-rug', 6))).toBe(true);
        await stepUntilTrue(() => closedAt(token).length === 2, { what: 'the second exit closing' });
        expect(balanceReads(sc, token)).toHaveLength(2);
    });
});

/**
 * A real ETH V2 snipe, bought and armed, its exit poll stopped, whose router allowance is 0 until an approval the
 * wallet mines after this point: the worker's exit must approve under the wallet lock before it sells.
 */
async function heldNeedingApproval(): Promise<{ sc: Scenario<'v2'>; tradeId: number; fromSubmit: number }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
    const pos = await heldPosition(sc);
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    const fromSubmit = sc.node.submitted.length;
    const approvedNow = (): boolean =>
        approvalsSubmitted(sc).some((x) => sc.node.submitted.findIndex((s) => s.hash === x.hash) >= fromSubmit && sc.node.isMined(x.hash));
    sc.node.setRead(sc.token, 'allowance(address,address)', () => encodeResult(['uint256'], [approvedNow() ? MaxUint256 : 0n]));
    return { sc, tradeId: pos.tradeId, fromSubmit };
}

/**
 * Run the position's exit through the worker: the private sell misses its slot, so the exit goes to its public
 * fallback; returns once the position is sold and its sell lock released.
 */
async function workerExit(sc: Scenario<'v2'>, tradeId: number, reason: ExitReason): Promise<void> {
    expect(sc.graph.exitEngine.enqueueExit(workItem(sc, sc.token, reason, tradeId))).toBe(true);
    await driveChain(sc, {
        mode: 'miss',
        until: () => buyRow(sc)?.status === 'sold' && sc.graph.exitManager.sellLockHolder(sc.chain, sc.token) === null,
        what: "the worker's exit selling the position",
    });
    await stepFor(100, 10);
}

describe('exit worker: CR-01, no re-entrant wallet-lock deadlock on the real path', () => {
    it('a REAL worker→executeFullSell→approval exit RESOLVES (no deadlock) and releases the sell-lock', { timeout: 120_000 }, async () => {
        const { sc, tradeId, fromSubmit } = await heldNeedingApproval();
        await workerExit(sc, tradeId, 'trailing-stop');

        // Signed under the wallet lock: the exit's own approval of the router, then the public fallback sell.
        const approvals = approvalsSubmitted(sc).filter((x) => sc.node.submitted.findIndex((s) => s.hash === x.hash) >= fromSubmit);
        expect(approvals.map((x) => [x.spender.toLowerCase(), sc.node.isMined(x.hash)])).toEqual([[sc.dex.routerAddress.toLowerCase(), true]]);
        const mined = sellsSubmitted(sc).filter((s) => sc.node.submitted.findIndex((x) => x.hash === s.hash) >= fromSubmit && sc.node.isMined(s.hash));
        expect(mined.map((s) => s.route)).toEqual(['public']);
        // The drain settled: the position's queue lock is free, so the same position enqueues again.
        expect(sc.graph.exitEngine.enqueueExit(workItem(sc, sc.token, 'stop-loss', tradeId))).toBe(true);
        await stepUntilTrue(() => opLogged('exit.cleanup.zero-balance'), { what: 'the second worker exit closing at 0' });
    });

    it('after the worker exit settles, a subsequent DIRECT anti-rug exit can acquire the sell-lock (it is not stranded)', { timeout: 120_000 }, async () => {
        const { sc, tradeId } = await heldNeedingApproval();
        await workerExit(sc, tradeId, 'stop-loss');

        const fromLog = recordedLogs().length;
        const direct = sc.graph.exitEngine.executeFullSell(
            sc.ctx,
            sc.dex,
            sc.token,
            null,
            'anti-rug',
            { kind: 'trade', tradeId },
            'direct anti-rug after the worker exit',
        );
        // It acquired the token's sell lock and ran: the wallet now holds none, so it closes without signing.
        expect(await stepUntil(direct, { maxSteps: 20_000 })).toBe(true);
        expect(opLogged('exit.cleanup.zero-balance', fromLog)).toBe(true);
        expect(sc.graph.exitManager.sellLockHolder(sc.chain, sc.token)).toBeNull();
    });
});
