// test/realpath/modules/anti-rug/escapeGaps.test.ts
// Phase 28 plan 28-53 (TEST-10): the retries of an anti-rug exit that failed with the position still held
// (src/anti-rug/escape.ts): a head that goes back by one, the end of the retry window, a second rug, and a rug whose
// confirm step was given back after its exit had begun.
//
// Each case is a real ETH V2 position bought and armed by the bot with live anti-rug exits; an exit fails because the
// relay's simulation and the public node refuse every transaction. The rug logs come from mined transactions.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks a module.

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { stepFor, stepUntilTrue } from '../../harness/world.ts';
import { liveOverrides } from '../../triage/fixtures/AUD-ANTIRUG-003-live.ts';
import { buyRow, opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { alertsSince, allowanceInPlace } from '../exit/exitWorld.ts';
import { RUGGER, armed, blockListenerFate, blocks, laggingHead, mineRugLogs, setPair, v2Burn, type Armed } from './antiRugWorld.ts';

const TIMEOUT_MS = 180_000;
const GET_RESERVES = 'getReserves()';

/** A held position on a drained pair whose every sell the relay and the node refuse. */
async function failingExits(overrides: Record<string, string> = {}): Promise<Armed<'v2'>> {
    const a = await armed('v2', { overrides: { ...liveOverrides(100), ...overrides } });
    allowanceInPlace(a.sc);
    const refusal = { times: 10_000, error: { code: -32000, message: 'transaction underpriced' } };
    a.sc.node.failNext('eth_callBundle', refusal);
    a.sc.node.failNext('eth_sendRawTransaction', refusal);
    setPair(a, 10n);
    return a;
}

const failures = (from: number): Array<Record<string, unknown>> => opEntries('antirug.escape.retry-pending', from);
const eventId = (a: Armed, hash: string): string => `trade:${String(a.tradeId)}@${hash.toLowerCase().slice(0, 18)}`;

describe('a failed anti-rug exit', () => {
    it(
        'is retried once per block, also when the head goes back by one and comes forward again, until its window of ETH_ANTIRUG_RETRY_BLOCKS blocks ends with one alert and the position held, registered and polled',
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await failingExits({ ETH_ANTIRUG_RETRY_BLOCKS: '2' });
            const { sc } = a;
            let behind = 0;
            laggingHead(sc, () => behind);
            const from = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const { block } = await mineRugLogs(sc, [v2Burn(RUGGER.address)]);
            await blocks(sc, 1);
            await stepUntilTrue(() => failures(from).length === 1, { what: 'the first attempt failing', maxSteps: 4_000 });
            await stepFor(5_000, 50);
            await blocks(sc, 1);
            await stepUntilTrue(() => failures(from).length === 2, { what: 'the retry failing', maxSteps: 4_000 });
            behind = 1;
            await stepFor(5_000, 50);
            behind = 0;
            await stepFor(5_000, 50);
            expect(opEntries('antirug.escape.retry', from)).toMatchObject([{ block: block + 2, attempt: 2 }]);
            await blocks(sc, 1);
            await stepUntilTrue(() => failures(from).length === 3, { what: 'the second retry failing', maxSteps: 4_000 });
            await blocks(sc, 2);
            expect(opEntries('antirug.escape.retry', from)).toMatchObject([{ block: block + 2 }, { block: block + 3, attempt: 3 }]);
            expect(opEntries('antirug.retry.exhausted', from)).toMatchObject([{ tradeId: a.tradeId, attempts: 3, retryBlocks: 2 }]);
            expect(alertsSince(fromAlert).filter((m) => m.includes('[ANTI-RUG RETRY EXHAUSTED]'))).toHaveLength(1);
            expect(buyRow(sc)?.status).toBe('pending');
            expect(sc.graph.registry.getRegisteredPositions('eth')).toHaveLength(1);
            expect(sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token, `trade:${String(a.tradeId)}`)).toBe(true);
        },
    );

    it(
        'waits for the next block when a second rug of the position is confirmed: the second rug takes it over and an exit is tried at once',
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await failingExits();
            const { sc } = a;
            let behind = 0;
            laggingHead(sc, () => behind);
            const from = recordedLogs().length;
            const first = await mineRugLogs(sc, [v2Burn(RUGGER.address)]);
            await blocks(sc, 1);
            await stepUntilTrue(() => failures(from).length === 1, { what: 'the first attempt failing', maxSteps: 4_000 });
            await stepFor(5_000, 50);
            // The second rug's block is also the escape's next retry; the rug's own first read takes a few seconds.
            const slow = sc.node.hold('eth_call', { to: sc.pair, selector: GET_RESERVES });
            const second = await mineRugLogs(sc, [v2Burn(RUGGER.address)]);
            await stepUntilTrue(() => failures(from).length === 2, { what: 'the retry failing', maxSteps: 4_000 });
            expect(slow.parkedNow).toBe(1);
            // The node behind the URL now lags by one block, so the second rug's gate confirms at the block already seen.
            behind = 1;
            await stepFor(4_500, 50);
            slow.release();
            await stepUntilTrue(() => opEntries('antirug.confirm-gate.scheduled', from).length === 2, { what: "the second rug's gate", maxSteps: 1_000 });
            behind = 0;
            await stepUntilTrue(() => failures(from).length === 3, { what: "the second rug's attempt", maxSteps: 4_000 });
            expect(opEntries('antirug.escape.retry', from)).toHaveLength(1);
            expect(opEntries('antirug.exit.dispatch', from).map((e) => e.rugEventId)).toEqual([first.hash, first.hash, second.hash].map((h) => eventId(a, h)));
            expect(sc.graph.detector._getPendingEscapeForTesting('eth', `trade:${String(a.tradeId)}`)).toMatchObject({
                rugEventId: eventId(a, second.hash),
                blocksSeen: 0,
                attempts: 3,
            });
        },
    );

    it(
        'of a rug whose confirm gate lost its block listener while it re-read the pair: the event is judged and confirmed again, joins the running retries and does not restart their window',
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await failingExits();
            const { sc } = a;
            let refuse!: () => void;
            const late = new Promise<void>((resolve) => (refuse = resolve));
            blockListenerFate(sc, (n) => (n === 2 ? { late } : 'install'));
            const from = recordedLogs().length;
            const rug = await mineRugLogs(sc, [v2Burn(RUGGER.address)]);
            await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', from), { what: 'the confirm gate', maxSteps: 2_000 });
            await stepFor(500);
            const slow = sc.node.hold('eth_call', { to: sc.pair, selector: GET_RESERVES });
            sc.node.mine({ include: [] });
            await stepUntilTrue(() => slow.parkedNow === 1, { what: 'the gate re-reading the pair', maxSteps: 2_000 });
            refuse();
            await stepUntilTrue(() => opLogged('antirug.confirm-gate.install-failed', from), { what: 'the late refusal', maxSteps: 2_000 });
            slow.release();
            await stepUntilTrue(() => failures(from).length === 1, { what: 'the first attempt failing', maxSteps: 4_000 });
            await blocks(sc, 3);
            expect(opEntries('antirug.confirm-gate.scheduled', from)).toHaveLength(2);
            expect(new Set(opEntries('antirug.exit.dispatch', from).map((e) => e.rugEventId))).toEqual(new Set([eventId(a, rug.hash)]));
            const pending = sc.graph.detector._getPendingEscapeForTesting('eth', `trade:${String(a.tradeId)}`);
            expect(pending?.blocksSeen).toBe(3);
        },
    );
});
