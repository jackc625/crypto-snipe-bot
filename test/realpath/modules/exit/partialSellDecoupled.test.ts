// test/realpath/modules/exit/partialSellDecoupled.test.ts
// Phase 28 plan 28-15 (TEST-06, D-07, D-08): WR-06, the take-profit partial sell dispatched off the poll tick
// (src/exit/pollStrategy.ts dispatchPartialSell, src/exit/partialSell.ts), so a partial sell still waiting for
// inclusion never holds up the position's poll cycle (src/exit/monitor.ts pollTick). Rewritten on the real path
// from test/unit/exitEngine/partialSellDecoupled.test.ts, which faked ethers, the database, the exit manager, the
// nonce authority, the receipt decoder, the settle helper and the tx manager, and forced performance.now().
//
// test/realpath/characterization/executePartialSell.test.ts pins what the partial sell does; none of its cases
// checks the poll cycle while a partial is in flight, so both cases are rewritten (D-09). The harness clock fakes
// performance.now(), so a cycle's durationMs is the fake time it took. Only the harness mocks are in use.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { driveChain, heldPosition } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { foreignTrade, sellsSubmitted } from '../../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';

const POLL_MS = 5_000;

/**
 * A real ETH V2 position with one 2x:50 take-profit tier, bought and armed (its exit monitor polling). Another
 * wallet buys with half the pool's ETH (about 2.25x, past the tier); steps until the poll dispatched the partial
 * and it signed its private sell, which is left unmined (still waiting for inclusion).
 */
async function partialInFlight(): Promise<{ sc: Scenario<'v2'>; fromLog: number; fromSubmit: number }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { PARTIAL_SELL_TARGETS: '2x:50' } });
    await heldPosition(sc);
    const fromLog = recordedLogs().length;
    const fromSubmit = sc.node.submitted.length;
    await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
    await stepUntilTrue(() => opLogged('exit.partial.submitted', fromLog) && minedSells(sc, fromSubmit).signed > 0, {
        what: 'the partial sell dispatched and signed',
        maxSteps: 4_000,
    });
    return { sc, fromLog, fromSubmit };
}

function minedSells(sc: Scenario, fromSubmit: number): { signed: number; mined: number } {
    const s = sellsSubmitted(sc).filter((x) => sc.node.submitted.findIndex((y) => y.hash === x.hash) >= fromSubmit);
    return { signed: s.length, mined: s.filter((x) => sc.node.isMined(x.hash)).length };
}

/** Land the partial so the test ends with it settled. */
async function finish(sc: Scenario<'v2'>, fromLog: number): Promise<void> {
    await driveChain(sc, { mode: 'land', until: () => opLogged('exit.partial.executed', fromLog), what: 'the partial sell landing' });
}

describe('WR-06: the partial sell is decoupled from the poll tick (overruns stays false)', () => {
    it('a partial-sell trigger with a SLOW submit keeps the poll cycle FAST (overruns:false)', { timeout: 120_000 }, async () => {
        const { sc, fromLog, fromSubmit } = await partialInFlight();
        // The cycle that saw the price past the tier (the first after the price move) returned without waiting for it.
        await stepUntilTrue(() => opEntries('exit.poll.cycle', fromLog).length > 0, { what: 'the triggering cycle ending' });
        const c = must(opEntries('exit.poll.cycle', fromLog)[0], 'the triggering cycle');
        expect(c.overruns).toBe(false);
        expect(c.durationMs as number).toBeLessThan(POLL_MS);
        expect(c.budgetMs).toBe(POLL_MS);
        // The partial was dispatched off the tick: one signed sell, still waiting for inclusion.
        expect(opEntries('exit.partial.submitted', fromLog)).toHaveLength(1);
        expect(minedSells(sc, fromSubmit)).toEqual({ signed: 1, mined: 0 });
        await finish(sc, fromLog);
    });

    it('the interval stays ARMED after a partial trigger (poll returns continue, not exited)', { timeout: 120_000 }, async () => {
        const { sc, fromLog, fromSubmit } = await partialInFlight();
        await stepFor(POLL_MS, 50);
        const first = opEntries('exit.poll.cycle', fromLog).length;
        await stepFor(POLL_MS, 50);
        const second = opEntries('exit.poll.cycle', fromLog).length;
        expect(first).toBeGreaterThanOrEqual(1);
        // The timer is still armed: another cycle ran while the partial sell is still unmined.
        expect(second).toBeGreaterThan(first);
        expect(minedSells(sc, fromSubmit).mined).toBe(0);
        expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(true);
        await finish(sc, fromLog);
    });
});
