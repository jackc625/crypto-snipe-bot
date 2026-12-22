// test/realpath/modules/anti-rug/rugEventGaps.test.ts
// Phase 28 plan 28-53 (TEST-10): one rug event from its logs to its end (src/anti-rug/eventState.ts, rugEvents.ts,
// signals/evaluate.ts, signals/confirmGate.ts): several logs of one transaction, reads that fail or answer late, a head
// that goes back by one, and how an event is retried, given up and forgotten.
//
// Each case is a real ETH position bought and armed by the bot, in anti-rug dry run (the confirmed exit is logged and
// alerted, not sent). The rug logs come from mined transactions and reach the bot over its own rug-log subscription.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Wallet, ethers, toQuantity } from 'ethers';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { stepFor, stepUntilTrue } from '../../harness/world.ts';
import { driveChain } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { buyRow, opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { alertsSince, allowanceInPlace, startSell } from '../exit/exitWorld.ts';
import { RUGGER, armed, blocks, laggingHead, lpTransfer, mineRugLogs, setPair, setPool, v2Burn, v3Burn, v3Collect, type Armed } from './antiRugWorld.ts';

const TIMEOUT_MS = 120_000;
const OTHER = new Wallet(ethers.id('realpath.28-53.other-lp')).address;
const GET_RESERVES = 'getReserves()';

/** The dry-run exits dispatched since `from`. */
const dispatches = (from: number): Array<Record<string, unknown>> => opEntries('antirug.dry-run.would-have-sold', from);
const until = (op: string, from: number): Promise<void> => stepUntilTrue(() => opLogged(op, from), { what: op, maxSteps: 4_000 });

describe('several logs of one transaction', () => {
    it('V2: two Burns of one transaction are both judged unsafe; the event takes one gate and one exit', { timeout: TIMEOUT_MS }, async () => {
        const a = await armed('v2');
        setPair(a, 10n);
        const from = recordedLogs().length;
        await mineRugLogs(a.sc, [v2Burn(RUGGER.address), v2Burn(OTHER)]);
        await until('antirug.event.already-handled', from);
        await blocks(a.sc, 3);
        expect(opEntries('antirug.confirm-gate.scheduled', from)).toHaveLength(1);
        expect(opEntries('antirug.event.already-handled', from)).toMatchObject([{ tradeId: a.tradeId }]);
        expect(dispatches(from)).toMatchObject([{ tradeId: a.tradeId, verdict: 'unsafe' }]);
    });

    it(
        'V3: two Collects of one transaction, by two owners, are both judged unsafe; the event takes one gate and one exit',
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await armed('v3');
            setPool(a, 10n, 5n);
            const from = recordedLogs().length;
            await mineRugLogs(a.sc, [v3Collect(RUGGER.address), v3Collect(OTHER)]);
            await until('antirug.event.already-handled', from);
            await blocks(a.sc, 3);
            expect(opEntries('antirug.confirm-gate.scheduled', from)).toHaveLength(1);
            expect(dispatches(from)).toMatchObject([{ tradeId: a.tradeId, verdict: 'unsafe' }]);
        },
    );

    it(
        'the evaluation of one log fails after another log of the event was judged unsafe: nothing is evaluated again and the exit is dispatched once',
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await armed('v2');
            const { sc } = a;
            setPair(a, 10n);
            const from = recordedLogs().length;
            const held = sc.node.hold('eth_call', { to: sc.pair, selector: GET_RESERVES, after: () => held.heldCount === 0 });
            const { hash } = await mineRugLogs(sc, [v2Burn(RUGGER.address)]);
            await stepUntilTrue(() => held.parkedNow === 1, { what: "the first log's read parking" });
            await stepFor(500);
            const second = v2Burn(OTHER);
            sc.node.emitLogs([{ address: sc.pair, topics: [...second.topics], data: second.data, transactionHash: hash }]);
            await until('antirug.confirm-gate.scheduled', from);
            await until('antirug.evaluator.v2-error', from);
            await blocks(sc, 3);
            expect(opEntries('antirug.evaluator.v2-error', from)).toHaveLength(1);
            expect(opLogged('antirug.event.retry', from)).toBe(false);
            expect(dispatches(from)).toHaveLength(1);
        },
    );
});

describe('an evaluation without a verdict', () => {
    it(
        'V3: the pool read fails while a Collect is judged: the event is judged again on the next block and the rug is acted on',
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await armed('v3');
            setPool(a, 10n, 5n);
            const from = recordedLogs().length;
            const fault = a.sc.node.failNext('eth_call', { to: a.sc.pair, selector: 'liquidity()' });
            await mineRugLogs(a.sc, [v3Collect(RUGGER.address)]);
            await until('antirug.evaluator.v3-error', from);
            expect(fault.fired).toBe(1);
            expect(opLogged('antirug.confirm-gate.scheduled', from)).toBe(false);
            await blocks(a.sc, 3);
            expect(opEntries('antirug.event.retry', from)).toMatchObject([{ attempt: 1 }]);
            expect(dispatches(from)).toMatchObject([{ tradeId: a.tradeId, verdict: 'unsafe' }]);
        },
    );

    it(
        'V3: the head read of the confirm gate fails after the rug was judged unsafe: the event is given back, judged again on the next block and acted on',
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await armed('v3');
            setPool(a, 10n, 5n);
            const { node } = a.sc;
            const quoter = a.sc.dex.quoterAddress.toLowerCase();
            const from = recordedLogs().length;
            const fromCall = node.callLog.length;
            const quotes = (): number => node.callLog.slice(fromCall).filter((c) => c.method === 'eth_call' && c.to === quoter).length;
            const fault = node.failNext('eth_blockNumber', { after: () => quotes() === 2 });
            // The pool read takes half a second, so the gate asks for the head itself (ethers keeps a head answer for 250 ms).
            const slow = node.hold('eth_call', { to: a.sc.pair, selector: 'liquidity()' });
            await mineRugLogs(a.sc, [v3Collect(RUGGER.address)]);
            await stepUntilTrue(() => slow.parkedNow === 1, { what: 'the pool read parking' });
            await stepFor(500);
            slow.release();
            await until('antirug.evaluator.v3-error', from);
            expect(fault.fired).toBe(1);
            expect(opLogged('antirug.confirm-gate.scheduled', from)).toBe(false);
            await blocks(a.sc, 3);
            expect(opEntries('antirug.confirm-gate.scheduled', from)).toHaveLength(1);
            expect(dispatches(from)).toHaveLength(1);
        },
    );

    it('a retry that finds the pool untouched closes the event as safe on the block after it', { timeout: TIMEOUT_MS }, async () => {
        const a = await armed('v2');
        const from = recordedLogs().length;
        a.sc.node.failNext('eth_call', { to: a.sc.pair, selector: GET_RESERVES });
        const { block } = await mineRugLogs(a.sc, [v2Burn(RUGGER.address)]);
        await until('antirug.evaluator.v2-error', from);
        await blocks(a.sc, 1);
        expect(opEntries('antirug.event.retry', from)).toMatchObject([{ block: block + 1, attempt: 1 }]);
        expect(opLogged('antirug.event.closed-safe', from)).toBe(false);
        await blocks(a.sc, 1);
        expect(opEntries('antirug.event.closed-safe', from)).toMatchObject([{ tradeId: a.tradeId, blockNumber: block }]);
        expect(opEntries('antirug.event.retry', from)).toHaveLength(1);
        expect(dispatches(from)).toEqual([]);
    });

    it(
        'the reads keep failing: each block counts once, also when the head goes back by one and comes forward again, and after ETH_ANTIRUG_RETRY_BLOCKS blocks the event ends with one alert and the position still protected',
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await armed('v2', { overrides: { ETH_ANTIRUG_RETRY_BLOCKS: '2' } });
            const { sc } = a;
            let behind = 0;
            laggingHead(sc, () => behind);
            const from = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            let failing = true;
            sc.node.failNext('eth_call', { to: sc.pair, selector: GET_RESERVES, times: 1_000, after: () => failing });
            const { block } = await mineRugLogs(sc, [v2Burn(RUGGER.address)]);
            await until('antirug.evaluator.v2-error', from);
            await blocks(sc, 1);
            behind = 1;
            await stepFor(5_000, 50);
            behind = 0;
            await stepFor(5_000, 50);
            expect(opEntries('antirug.event.retry', from)).toMatchObject([{ block: block + 1, attempt: 1 }]);
            await blocks(sc, 2);
            expect(opEntries('antirug.event.retry', from)).toMatchObject([{ block: block + 1 }, { block: block + 2, attempt: 2 }]);
            expect(opEntries('antirug.event.evaluation-failed', from)).toMatchObject([{ tradeId: a.tradeId, retryBlocks: 2 }]);
            expect(alertsSince(fromAlert).filter((m) => m.includes('[ANTI-RUG EVALUATION FAILED]'))).toHaveLength(1);
            // The position keeps its protection: a later rug is judged and acted on.
            failing = false;
            setPair(a, 10n);
            await mineRugLogs(sc, [v2Burn(RUGGER.address)]);
            await blocks(sc, 2);
            expect(dispatches(from)).toHaveLength(1);
        },
    );

    it(
        'the event was closed as safe while a read of it was still out, and that read then fails: the event is open again and the rug is acted on',
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await armed('v2');
            const { sc } = a;
            const from = recordedLogs().length;
            // An LP move to a third party, whose first read fails, and an LP move into the pair, which waits for its Burn.
            sc.node.failNext('eth_call', { to: sc.pair, selector: GET_RESERVES });
            const toPair = lpTransfer(sc.pair);
            const { hash, block } = await mineRugLogs(sc, [lpTransfer(OTHER), toPair]);
            await until('antirug.evaluator.v2-error', from);
            // Block 1: no Burn came, so the move into the pair is judged by itself; its read stays out.
            const held = sc.node.hold('eth_call', { to: sc.pair, selector: GET_RESERVES, after: () => held.heldCount === 0 });
            sc.node.mine({ include: [] });
            await stepUntilTrue(() => held.parkedNow === 1, { what: 'the read of the re-judged move parking', maxSteps: 1_000 });
            // The node sends the move into the pair again; it is judged once more at block 2, safely, and block 3 closes the event.
            const again = { address: sc.pair, topics: [...toPair.topics], data: toPair.data, transactionHash: hash, blockNumber: toQuantity(block) };
            sc.node.emitLogs([again]);
            for (let i = 0; i < 2; i++) {
                sc.node.mine({ include: [] });
                await stepFor(4_100, 50);
            }
            expect(opEntries('antirug.event.closed-safe', from)).toMatchObject([{ tradeId: a.tradeId, blockNumber: block }]);
            expect(held.parkedNow).toBe(1);
            // The liquidity goes, and the read that was still out times out.
            setPair(a, 10n);
            await stepUntilTrue(() => opEntries('antirug.evaluator.v2-error', from).length === 2, { what: 'the parked read timing out', maxSteps: 4_000 });
            await blocks(sc, 3);
            expect(dispatches(from)).toMatchObject([{ tradeId: a.tradeId, verdict: 'unsafe' }]);
        },
    );
});

describe('the end of a rug event', () => {
    it(
        'an LP move into the pair whose Burn never comes is judged by itself on the next block, and a drained pool is acted on',
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await armed('v2');
            setPair(a, 10n);
            const from = recordedLogs().length;
            await mineRugLogs(a.sc, [lpTransfer(a.sc.pair)]);
            await until('antirug.event.awaiting-burn', from);
            await stepFor(2_000);
            expect(opLogged('antirug.confirm-gate.scheduled', from)).toBe(false);
            await blocks(a.sc, 2);
            expect(dispatches(from)).toMatchObject([{ tradeId: a.tradeId, signals: { destination: a.sc.pair.toLowerCase() } }]);
        },
    );

    it(
        'a handled event is forgotten once it is older than ETH_ANTIRUG_MAX_BACKFILL_BLOCKS, with its block listener, and the next rug is still seen',
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await armed('v2', { overrides: { ETH_ANTIRUG_BACKFILL_CAP_BLOCKS: '3', ETH_ANTIRUG_MAX_BACKFILL_BLOCKS: '3' } });
            const { sc } = a;
            const listeners = (): Promise<number> => sc.ctx.httpProvider.listenerCount('block');
            const before = await listeners();
            const from = recordedLogs().length;
            await mineRugLogs(sc, [v2Burn(RUGGER.address)]);
            await blocks(sc, 3);
            expect(opEntries('antirug.event.closed-safe', from)).toHaveLength(1);
            expect(await listeners()).toBe(before + 1);
            await blocks(sc, 1);
            expect(await listeners()).toBe(before);
            setPair(a, 10n);
            await mineRugLogs(sc, [v2Burn(RUGGER.address)]);
            await blocks(sc, 2);
            expect(dispatches(from)).toHaveLength(1);
        },
    );

    it('a V3 position sold inside the grace window of a Burn: at its end nothing is judged and nothing is dispatched', { timeout: TIMEOUT_MS }, async () => {
        const a: Armed<'v3'> = await armed('v3');
        const { sc } = a;
        allowanceInPlace(sc);
        const from = recordedLogs().length;
        const { block } = await mineRugLogs(sc, [v3Burn(RUGGER.address)]);
        await until('antirug.v3-burn-grace-window', from);
        const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: a.tradeId });
        await driveChain(sc, { mode: 'land', until: () => buyRow(sc)?.status === 'sold', what: 'the sale' });
        expect(sc.node.head).toBeLessThan(block + 5);
        setPool(a, 10n, 5n);
        await blocks(sc, block + 7 - sc.node.head);
        await driveChain(sc, { mode: 'land', until: () => sell.done(), what: 'the sale ending' });
        expect(sell.result()).toBe(true);
        expect(sc.graph.detector._getPendingV3BurnForTesting(sc.pair)).toBeUndefined();
        expect(opLogged('antirug.confirm-gate.scheduled', from)).toBe(false);
        expect(dispatches(from)).toEqual([]);
    });
});

describe('the confirm gate', () => {
    it(
        "its re-read fails at the confirm block and the head goes back by one and comes forward again: the same block is not read twice, and the next block's read confirms the rug",
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await armed('v2');
            const { sc } = a;
            let behind = 0;
            laggingHead(sc, () => behind);
            setPair(a, 10n);
            const from = recordedLogs().length;
            await mineRugLogs(sc, [v2Burn(RUGGER.address)]);
            await until('antirug.confirm-gate.scheduled', from);
            await stepFor(500);
            const fault = sc.node.failNext('eth_call', { to: sc.pair, selector: GET_RESERVES });
            await blocks(sc, 1);
            expect(fault.fired).toBe(1);
            expect(opEntries('antirug.confirm-gate.reeval-error', from)).toMatchObject([{ failedReads: 1 }]);
            behind = 1;
            await stepFor(5_000, 50);
            behind = 0;
            await stepFor(5_000, 50);
            expect(dispatches(from)).toEqual([]);
            await blocks(sc, 1);
            expect(dispatches(from)).toMatchObject([{ tradeId: a.tradeId, verdict: 'unsafe' }]);
        },
    );
});
