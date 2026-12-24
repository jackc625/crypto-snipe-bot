// test/realpath/modules/exit/pollTelemetry.test.ts
// Phase 28 plan 28-15 (TEST-06, D-07, D-08): the exit poll's per-cycle telemetry (EXIT-LIVE-01) and the Finding C
// enqueue-and-return of a triggered poll, for startExitMonitor and resumeExitMonitor (src/exit/monitor.ts pollTick)
// with pollExitStrategy (src/exit/pollStrategy.ts) and the serial worker (src/exit/worker.ts) below them, on the
// real path. Rewritten from test/unit/exitEngine/pollTelemetry.test.ts, which faked ethers, the database, the exit
// manager, the nonce authority, the receipt decoder and the tx manager, forced performance.now() and swapped the
// worker's executor.
//
// The harness clock fakes performance.now() (world.ts), so a cycle's durationMs is the fake time it took: a held
// price quote, released after a set time, makes a cycle that long. Only the harness mocks are in use.

import { describe, expect, it } from 'vitest';
import type { HoldHandle } from '../../harness/chain.ts';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { driveChain, heldPosition, type HeldPosition } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { foreignTrade, sellsSubmitted } from '../../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, opEntries } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';

const POLL_MS = 5_000;

/** A real ETH V2 snipe, bought and armed: its exit monitor (startExitMonitor) is polling. */
async function held(): Promise<{ sc: Scenario<'v2'>; pos: HeldPosition }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
    const pos = await heldPosition(sc);
    return { sc, pos };
}

/** The position's monitor stopped and resumed from its exit_state row, as the boot resumes it (src/app/resumeExit.ts). */
async function resumed(): Promise<{ sc: Scenario<'v2'>; fromLog: number }> {
    const { sc, pos } = await held();
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    const fromLog = recordedLogs().length;
    await sc.graph.exitEngine.resumeExitMonitor(sc.ctx, sc.dex, sc.token, null, sc.ctx.chain.snipeAmount, { kind: 'trade', tradeId: pos.tradeId });
    return { sc, fromLog };
}

/** Hold the poll's next price quote (the router's getAmountsOut) for `ms` of fake time, then answer it. */
async function slowQuote(sc: Scenario<'v2'>, ms: number): Promise<void> {
    const hold: HoldHandle = sc.node.hold('eth_call', { selector: 'getAmountsOut(uint256,address[])', to: sc.dex.routerAddress });
    await stepUntilTrue(() => hold.parkedNow > 0, { what: "the poll's price quote", maxSteps: 2_000 });
    await stepFor(ms, 10);
    hold.release();
}

function cycles(fromLog: number): Array<Record<string, unknown>> {
    return opEntries('exit.poll.cycle', fromLog);
}

async function firstCycle(fromLog: number): Promise<Record<string, unknown>> {
    await stepUntilTrue(() => cycles(fromLog).length > 0, { what: 'a poll cycle ending', maxSteps: 2_000 });
    return must(cycles(fromLog)[0], 'the first poll cycle');
}

describe('EXIT-LIVE-01: resumeExitMonitor poll-cycle telemetry', () => {
    it('emits op:exit.poll.cycle with positions:1, numeric durationMs, budgetMs:5000', { timeout: 60_000 }, async () => {
        const { sc, fromLog } = await resumed();
        await slowQuote(sc, 50);
        const c = await firstCycle(fromLog);
        expect(c).toMatchObject({ op: 'exit.poll.cycle', token: sc.token, positions: 1, budgetMs: POLL_MS });
        expect(typeof c.durationMs).toBe('number');
        expect(Number.isFinite(c.durationMs)).toBe(true);
        expect(c.durationMs as number).toBeGreaterThanOrEqual(50);
        expect(c.durationMs as number).toBeLessThan(POLL_MS);
    });

    it('overruns:false when the poll completes within budget', { timeout: 60_000 }, async () => {
        const { sc, fromLog } = await resumed();
        await slowQuote(sc, 4_500);
        const c = await firstCycle(fromLog);
        expect(c.durationMs as number).toBeGreaterThanOrEqual(4_500);
        expect(c.durationMs as number).toBeLessThanOrEqual(POLL_MS);
        expect(c.overruns).toBe(false);
    });

    it('overruns:true when the poll exceeds budget', { timeout: 60_000 }, async () => {
        const { sc, fromLog } = await resumed();
        await slowQuote(sc, 6_000);
        const c = await firstCycle(fromLog);
        expect(c.durationMs as number).toBeGreaterThan(POLL_MS);
        expect(c.overruns).toBe(true);
    });

    it('the field is spelled "overruns" (plural), not "overrun"', { timeout: 60_000 }, async () => {
        const { fromLog } = await resumed();
        const c = await firstCycle(fromLog);
        expect(Object.keys(c)).toContain('overruns');
        expect(Object.keys(c)).not.toContain('overrun');
    });
});

describe('EXIT-LIVE-01: startExitMonitor poll-cycle telemetry (both bodies wrapped)', () => {
    it('startExitMonitor body also emits op:exit.poll.cycle with the full locked schema', { timeout: 60_000 }, async () => {
        const { sc } = await held();
        const fromLog = recordedLogs().length;
        const c = await firstCycle(fromLog);
        expect(c).toMatchObject({ op: 'exit.poll.cycle', token: sc.token, positions: 1, budgetMs: POLL_MS });
        expect(typeof c.durationMs).toBe('number');
        expect(typeof c.overruns).toBe('boolean');
    });
});

/**
 * The held position's price falls about 41 percent (another wallet dumps 30 percent of the pool's tokens), past the
 * 25 percent stop-loss; steps until the poll enqueued the stop-loss and the worker signed its private sell, which
 * is left unmined (the sell is still in flight). Returns the log and submission indexes the dump started at.
 */
async function stopLossInFlight(sc: Scenario<'v2'>): Promise<{ fromLog: number; fromSubmit: number }> {
    const fromLog = recordedLogs().length;
    const fromSubmit = sc.node.submitted.length;
    await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
    await stepUntilTrue(
        () =>
            opEntries('exit.worker.enqueued', fromLog).length > 0 &&
            sellsSubmitted(sc).some((s) => sc.node.submitted.findIndex((x) => x.hash === s.hash) >= fromSubmit),
        { what: 'the stop-loss enqueued and its sell signed', maxSteps: 4_000 },
    );
    return { fromLog, fromSubmit };
}

/** How many sells were signed since `fromSubmit`, and how many of them are mined. */
function sellsSince(sc: Scenario, fromSubmit: number): { signed: number; mined: number } {
    const s = sellsSubmitted(sc).filter((x) => sc.node.submitted.findIndex((y) => y.hash === x.hash) >= fromSubmit);
    return { signed: s.length, mined: s.filter((x) => sc.node.isMined(x.hash)).length };
}

/** Land the in-flight exit so the test ends with the position sold. */
async function finish(sc: Scenario<'v2'>): Promise<void> {
    await driveChain(sc, { mode: 'land', until: () => buyRow(sc)?.status === 'sold', what: 'the stop-loss exit selling the position' });
}

describe('Finding C: a poll trigger enqueues and returns (overruns stays false)', () => {
    it('Test 1: a stop-loss trigger ENQUEUES on the worker and returns continue (no inline await; interval not cleared)', { timeout: 120_000 }, async () => {
        const { sc } = await held();
        const { fromLog, fromSubmit } = await stopLossInFlight(sc);
        expect(opEntries('exit.worker.enqueued', fromLog).map((e) => e.reason)[0]).toBe('stop-loss');
        // The worker, off the poll tick, signed the sell; it is still in flight.
        expect(sellsSince(sc, fromSubmit)).toMatchObject({ mined: 0 });
        // The poll returned 'continue': its interval is still armed.
        expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(true);
        await finish(sc);
    });

    it('Test 2: exit.poll.cycle reports overruns:false even with a SLOW worker sell (cycle does not block on it)', { timeout: 120_000 }, async () => {
        const { sc } = await held();
        const { fromLog, fromSubmit } = await stopLossInFlight(sc);
        const enqueuedAt = must(
            recordedLogs()
                .slice(fromLog)
                .find((l) => l.obj?.op === 'exit.worker.enqueued'),
            'the enqueue log',
        ).seq;
        // The triggering cycle ended (its telemetry logged after the enqueue) while the sell is still unmined.
        await stepUntilTrue(() => recordedLogs().some((l) => l.seq > enqueuedAt && l.obj?.op === 'exit.poll.cycle'), { what: 'the triggering cycle ending' });
        const c = must(
            must(
                recordedLogs().find((l) => l.seq > enqueuedAt && l.obj?.op === 'exit.poll.cycle'),
                'the triggering cycle',
            ).obj,
            'its fields',
        );
        expect(sellsSince(sc, fromSubmit).mined).toBe(0);
        expect(c.overruns).toBe(false);
        expect(c.durationMs as number).toBeLessThan(POLL_MS);
        expect(c.budgetMs).toBe(POLL_MS);
        await finish(sc);
    });

    it('Test 3: the interval stays ARMED on a trigger (not cleared on enqueue)', { timeout: 120_000 }, async () => {
        const { sc } = await held();
        const { fromLog, fromSubmit } = await stopLossInFlight(sc);
        await stepFor(POLL_MS, 50);
        const first = cycles(fromLog).length;
        await stepFor(POLL_MS, 50);
        const second = cycles(fromLog).length;
        expect(first).toBeGreaterThanOrEqual(1);
        // The timer is still armed: another cycle ran after the trigger, with the sell still unmined.
        expect(second).toBeGreaterThan(first);
        expect(sellsSince(sc, fromSubmit).mined).toBe(0);
        await finish(sc);
    });
});
