// test/realpath/modules/anti-rug/checkpointGaps.test.ts
// Phase 28 plan 28-53 (TEST-10): the processed checkpoint and the backfills that move it (src/anti-rug/backfill.ts,
// checkpoints.ts) when a read or a write fails, when two of them meet, and while a new subscription still has to be
// proven. The checkpoint never passes a block whose rug logs were not read.
//
// Each case is a real ETH V2 position bought and armed by the bot; the heartbeats, reconnects and reads are the bot's
// own. A refused checkpoint write is a real SQLite error on that write. A write refused right after a reconnect is
// triage/AUD-ANTIRUG-047.test.ts; the plain reconnect and the gap ceiling are wsReconnectBackfill.test.ts.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { createScenario, createTempDbFile, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';
import { alertsSince } from '../exit/exitWorld.ts';
import {
    RUGGER,
    armed,
    blocks,
    laggingHead,
    logReads,
    mineRugLogs,
    reconnect,
    refuseCheckpointWrites,
    restartAntiRug,
    rugSubscribe,
    setPair,
    storedCheckpoint,
    v2Burn,
    v3Burn,
} from './antiRugWorld.ts';

const TIMEOUT_MS = 180_000;
const HEARTBEAT_MS = 30_000;
const SUBSCRIPTION_REFUSED = { code: -32000, message: 'subscription limit reached' };

/** Step until the owner's next `n` heartbeats have reached anti-rug (one every 30 s on a healthy socket). */
async function heartbeats(n: number): Promise<void> {
    await stepFor(n * HEARTBEAT_MS, 100);
}

const backfillErrors = (from: number): unknown[] => opEntries('antirug.backfill.failed', from).map((e) => e.err);

describe('a checkpoint write the database refuses', () => {
    it(
        'on the retry of a failed read, and on the read that proves a new subscription: the checkpoint stays, and the next heartbeat after the database takes writes again moves it to the head',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc } = await armed('v2');
            const from = recordedLogs().length;
            // The reconnect's own read of the missed blocks fails, so the next heartbeat reads them again.
            const fault = sc.node.failNext('eth_getLogs', { after: () => opLogged('antirug.ws.reconnected', from) });
            await blocks(sc, 1);
            await reconnect(sc);
            await stepUntilTrue(() => opLogged('antirug.backfill.getlogs-failed', from), { what: 'the reconnect read failing', maxSteps: 2_000 });
            expect(fault.fired).toBe(1);
            const before = must(storedCheckpoint(sc), 'the checkpoint');
            expect(before).toBeLessThan(sc.node.head);
            let clear = refuseCheckpointWrites(sc);
            await heartbeats(1);
            expect(backfillErrors(from)).toEqual(['test: checkpoint write fault']);
            expect(storedCheckpoint(sc)).toBe(before);
            clear();
            await heartbeats(1);
            expect(storedCheckpoint(sc)).toBe(sc.node.head);

            // The new subscription still owes its proving read, which needs a block delivered on its own connection.
            clear = refuseCheckpointWrites(sc);
            const proven = storedCheckpoint(sc);
            const fromProof = recordedLogs().length;
            await blocks(sc, 1);
            await heartbeats(1);
            expect(opLogged('antirug.coverage.proving', fromProof)).toBe(true);
            expect(backfillErrors(fromProof)).toEqual(['test: checkpoint write fault']);
            expect(opLogged('antirug.coverage.proven', fromProof)).toBe(false);
            expect(storedCheckpoint(sc)).toBe(proven);
            clear();
            await heartbeats(1);
            expect(opLogged('antirug.coverage.proven', fromProof)).toBe(true);
            expect(storedCheckpoint(sc)).toBe(sc.node.head);
        },
    );

    it(
        'while the node refuses the rug-log subscription: the uncovered blocks are read again on every heartbeat until the write succeeds, with one alert',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc } = await armed('v2');
            const from = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            let refusing = true;
            const isRug = rugSubscribe(sc);
            sc.node.failNext('eth_subscribe', { times: 1_000, after: () => refusing && isRug(), error: SUBSCRIPTION_REFUSED });
            await reconnect(sc);
            await stepFor(3_000);
            const clear = refuseCheckpointWrites(sc);
            const before = storedCheckpoint(sc);
            await blocks(sc, 1);
            await heartbeats(1);
            expect(backfillErrors(from)).toEqual(['test: checkpoint write fault']);
            expect(storedCheckpoint(sc)).toBe(before);
            clear();
            await heartbeats(1);
            expect(storedCheckpoint(sc)).toBe(sc.node.head);
            expect(alertsSince(fromAlert).filter((m) => m.includes('[ANTI-RUG UNPROTECTED]'))).toHaveLength(1);
            refusing = false;
            await heartbeats(1);
            expect(await sc.graph.detector.antiRugHealth(sc.ctx)).toBe('connected');
        },
    );
});

describe('a backfill and a heartbeat', () => {
    it('a heartbeat while a backfill still reads: the checkpoint waits for the read, and no second read starts', { timeout: TIMEOUT_MS }, async () => {
        const { sc } = await armed('v2');
        await heartbeats(1);
        const from = recordedLogs().length;
        await blocks(sc, 1);
        const before = storedCheckpoint(sc);
        // A registration refresh starts a read ten seconds before the next heartbeat; the node answers it after 14 seconds.
        await stepFor(HEARTBEAT_MS - 5_000 - 10_000, 100);
        const fromCall = sc.node.callLog.length;
        const slow = sc.node.hold('eth_getLogs');
        const refresh = sc.graph.detector.startChainAntiRugListener(sc.ctx);
        await stepFor(14_000, 100);
        expect(slow.parkedNow).toBe(1);
        expect(logReads(sc, fromCall)).toHaveLength(1);
        expect(storedCheckpoint(sc)).toBe(before);
        slow.release();
        await stepUntil(refresh);
        expect(storedCheckpoint(sc)).toBe(sc.node.head);
        expect(logReads(sc, fromCall)).toHaveLength(1);
        expect(opEntries('antirug.backfill.window', from)).toHaveLength(1);
    });

    it(
        'a new subscription is not proven by a read whose head is behind the block it delivered: the next heartbeat reads again, and only then the live stream moves the checkpoint',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc } = await armed('v2');
            let behind = 0;
            laggingHead(sc, () => behind);
            await reconnect(sc);
            await stepFor(3_000);
            const from = recordedLogs().length;
            await blocks(sc, 1);
            behind = 1;
            await heartbeats(1);
            const live = sc.node.head;
            expect(opEntries('antirug.coverage.proving', from)).toMatchObject([{ mustReach: live }]);
            expect(opLogged('antirug.coverage.proven', from)).toBe(false);
            behind = 0;
            await heartbeats(1);
            expect(opEntries('antirug.coverage.proving', from)).toMatchObject([{ mustReach: live }, { mustReach: live }]);
            expect(opEntries('antirug.coverage.proven', from)).toMatchObject([{ readThrough: live, mustReach: live }]);
            expect(storedCheckpoint(sc)).toBe(live);
        },
    );
});

describe('two backfills at once', () => {
    it('two positions registered at the same time: one read runs, then exactly one more, and both callers wait for both', { timeout: TIMEOUT_MS }, async () => {
        const { sc } = await armed('v2');
        await blocks(sc, 2);
        const from = recordedLogs().length;
        const fromCall = sc.node.callLog.length;
        const slow = sc.node.hold('eth_getLogs');
        const start = sc.graph.detector.startChainAntiRugListener;
        const both = [start(sc.ctx), start(sc.ctx)].map((p) => {
            const s = { done: false };
            void p.then(() => (s.done = true));
            return s;
        });
        await stepUntilTrue(() => slow.parkedNow === 1, { what: 'the first read' });
        await stepFor(1_000);
        expect(logReads(sc, fromCall)).toHaveLength(1);
        expect(both.map((s) => s.done)).toEqual([false, false]);
        slow.release();
        await stepUntilTrue(() => both.every((s) => s.done), { what: 'both registrations' });
        // The second run found the head already read.
        expect(opEntries('antirug.backfill.window', from)).toHaveLength(1);
        expect(storedCheckpoint(sc)).toBe(sc.node.head);
    });

    it(
        "a restart: a recovered buy's read is still running, past the downtime, when the resume asks for its start at the stored checkpoint: a second read covers the downtime and its rug is acted on",
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await armed('v2', { db: { file: createTempDbFile() } });
            const { sc } = a;
            let from = 0;
            let boot = 0;
            await restartAntiRug(a, async () => {
                boot = must(storedCheckpoint(sc), 'the checkpoint at the stop');
                setPair(a, 10n);
                await mineRugLogs(sc, [v2Burn(RUGGER.address)]);
                await blocks(sc, 2);
                from = recordedLogs().length;
                // The recovered buy arms the chain before the resume; its read has the head and moves the checkpoint there.
                const slow = sc.node.hold('eth_blockNumber');
                void sc.graph.detector.startChainAntiRugListener(sc.ctx);
                await stepUntilTrue(() => slow.parkedNow > 0, { what: 'the first read asking for the head' });
                setTimeout(() => {
                    slow.release();
                }, 2_000);
            });
            expect(boot).toBeGreaterThan(0);
            const windows = (): Array<Record<string, unknown>> => opEntries('antirug.backfill.window', from);
            await stepUntilTrue(() => windows().some((w) => Number(w.fromBlock) <= boot + 1), { what: 'the read from the stored checkpoint', maxSteps: 4_000 });
            await blocks(sc, 2);
            expect(opEntries('antirug.dry-run.would-have-sold', from)).toMatchObject([{ tradeId: a.tradeId, verdict: 'unsafe' }]);
        },
    );
});

describe('a chain with no stored checkpoint', () => {
    it(
        'its first two head reads fail, then one succeeds: one alert that names no block, then the checkpoint starts at the head with nothing to replay',
        { timeout: TIMEOUT_MS },
        async () => {
            // Called directly: a chain's own first arm stores a row of block 0 before its read (AUD-ANTIRUG-024).
            const sc: Scenario = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { backfillSinceLastSeen } = await import('../../../../src/anti-rug/backfill.ts');
            const from = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            sc.node.failNext('eth_blockNumber', { times: 2 });
            for (let i = 0; i < 2; i++) {
                await stepUntil(backfillSinceLastSeen(sc.ctx));
                await stepFor(500);
                expect(storedCheckpoint(sc)).toBeNull();
            }
            expect(opEntries('antirug.backfill.getlogs-failed', from)).toMatchObject([{ fromBlock: null }, { fromBlock: null }]);
            const failed = alertsSince(fromAlert).filter((m) => m.includes('[ANTI-RUG BACKFILL FAILED]'));
            expect(failed).toHaveLength(1);
            expect(failed[0]).toContain('the missed blocks could not be read');
            await stepUntil(backfillSinceLastSeen(sc.ctx));
            expect(opEntries('antirug.backfill.seed', from)).toMatchObject([{ seedBlock: sc.node.head }]);
            expect(storedCheckpoint(sc)).toBe(sc.node.head);
            expect(sc.node.callLog.some((c) => c.method === 'eth_getLogs')).toBe(false);
        },
    );
});

describe('the blocks still being judged', () => {
    it("a V3 Burn waiting for its Collect holds its own chain's checkpoint, not another chain's", { timeout: TIMEOUT_MS }, async () => {
        const { sc } = await armed('v3');
        const { block } = await mineRugLogs(sc, [v3Burn(RUGGER.address)]);
        await blocks(sc, 2);
        const { fullyEvaluatedThrough } = await import('../../../../src/anti-rug/checkpoints.ts');
        expect(fullyEvaluatedThrough('eth', sc.node.head)).toBe(block - 1);
        expect(fullyEvaluatedThrough('bsc', sc.node.head)).toBe(sc.node.head);
    });
});
