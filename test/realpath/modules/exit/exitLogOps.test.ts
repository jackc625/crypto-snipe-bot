// test/realpath/modules/exit/exitLogOps.test.ts
// Phase 28 plan 28-17 (TEST-06, D-07, D-08; AUD-TESTU-007): the op fields the exit engine's logs carry (EXIT-LIVE-10,
// D-OP-CONVENTION) on the real path. Renamed and rewritten from test/unit/exitEngine/opEnrichment.test.ts, which faked
// ethers, the database, the exit manager, the receipt decoder, the tx manager and the settle helper, and read the ops
// off a spied ctx.log.
//
// AUD-TESTU-007: the old "startExitMonitor emits exit.monitor.started" case drove a failed first quote, so it is
// renamed to what it proves (a monitor whose first quote fails still starts, unbaselined); a positive case observes
// exit.monitor.started with a working first quote; and a case asserts AUD-EXIT-002's correct behavior, which is
// fixed (a first quote that fails once: the monitor is armed and baselines on the next good quote). The quote faults
// are the node's own answers, armed once the buy is mined.
//
// Covered elsewhere (D-09; 28-PRUNE-LIST.md): exit.full.failed, exit.cleanup.zero-balance, exit.partial.submitted and
// exit.partial.executed, exit.partial.failed, exit.monitor.resumed, exit.trigger.stop-loss, exit.trailing.activated
// and exit.trigger.urgency, each by a real-path test that drives the same path and checks the op.
//
// Only the harness mocks are in use (harness/setup.ts).

import { MaxUint256 } from 'ethers';
import { describe, expect, it } from 'vitest';
import { encodeResult } from '../../harness/chain.ts';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, type Scenario } from '../../harness/world.ts';
import { driveChain, heldPosition, sellsSince } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import {
    GET_AMOUNTS_OUT,
    buyAndMine,
    buyRow,
    exitStateRow,
    listen,
    opEntries,
    opLogged,
    waitAntiRugArmed,
} from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';

/** A real ETH V2 snipe whose exit monitor's quotes on the router fail from the moment the buy is mined: `times` reads. */
async function boughtWithFailingQuotes(times: number): Promise<{ sc: Scenario<'v2'>; tradeId: number; fired: () => number; endFaults: () => void }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
    await listen(sc);
    let window = true;
    let fault: ReturnType<typeof sc.node.failNext> | undefined;
    await buyAndMine(sc, {
        beforeMine: (b) => {
            fault = sc.node.failNext('eth_call', {
                selector: GET_AMOUNTS_OUT,
                to: sc.dex.routerAddress,
                after: () => window && sc.node.isMined(b.hash),
                times,
                error: { code: -32000, message: 'header not found' },
            });
        },
    });
    await waitAntiRugArmed(sc);
    const tradeId = must(buyRow(sc), 'the buy row').id;
    return { sc, tradeId, fired: () => must(fault, 'the quote fault').fired, endFaults: () => (window = false) };
}

describe('the op fields of the exit logs on the real path (EXIT-LIVE-10)', () => {
    it(
        'a landed full sell logs exit.full.submitted, then exit.full.executed and exit.receipt.decoded naming its transaction',
        { timeout: 120_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const pos = await heldPosition(sc);
            sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            let result: boolean | 'threw' | undefined;
            sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, null, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId }, 'stop-loss fired').then(
                (v) => (result = v),
                () => (result = 'threw'),
            );
            await driveChain(sc, { mode: 'land', until: () => result !== undefined, what: 'the stop-loss exit ending' });

            expect(result).toBe(true);
            const sold = sellsSince(sc, fromSubmit).filter((s) => sc.node.isMined(s.hash));
            expect(sold).toHaveLength(1);
            const hash = must(sold[0], 'the mined sell').hash;
            expect(opEntries('exit.full.submitted', fromLog).map((e) => e.reason)).toEqual(['stop-loss']);
            expect(opEntries('exit.full.executed', fromLog).map((e) => [e.reason, e.txHash])).toEqual([['stop-loss', hash]]);
            expect(opEntries('exit.receipt.decoded', fromLog).map((e) => e.txHash)).toEqual([hash]);
        },
    );

    it('a monitor whose first quote works logs exit.monitor.started with its entry price, baselined at once', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const pos = await heldPosition(sc);

        const started = opEntries('exit.monitor.started');
        expect(started).toHaveLength(1);
        const row = must(exitStateRow(sc, pos.tradeId), "the position's exit_state row");
        expect(row.entry_price).toBeGreaterThan(0);
        expect(must(started[0], 'the started log')).toMatchObject({ token: sc.token, entryPrice: must(row.entry_price, 'the entry price').toFixed(0) });
        expect(opLogged('exit.monitor.unbaselined')).toBe(false);
        expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(true);
    });

    it(
        'a monitor whose first quote fails (and keeps failing) still starts, unbaselined: exit.monitor.unbaselined and exit.monitor.started, its poll armed, no entry price',
        { timeout: 60_000 },
        async () => {
            const { sc, tradeId, fired, endFaults } = await boughtWithFailingQuotes(1_000);
            await stepFor(2 * sc.graph.exitEngine.exitConfig.pollIntervalMs, 50);
            endFaults();

            expect(fired()).toBeGreaterThanOrEqual(1);
            expect(opLogged('exit.monitor.unbaselined')).toBe(true);
            expect(opEntries('exit.monitor.started').map((e) => e.entryPrice)).toEqual([null]);
            expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(true);
            expect(must(exitStateRow(sc, tradeId), "the position's exit_state row").entry_price).toBeNull();
            expect(opLogged('exit.monitor.baselined')).toBe(false);
        },
    );

    it(
        'AUD-EXIT-002: a monitor whose first quote fails once and whose next quote works is armed and baselines on that next quote',
        { timeout: 60_000 },
        async () => {
            const { sc, tradeId, fired, endFaults } = await boughtWithFailingQuotes(1);
            await stepFor(2 * sc.graph.exitEngine.exitConfig.pollIntervalMs, 50);
            endFaults();

            expect(fired()).toBe(1);
            expect(opLogged('exit.monitor.unbaselined')).toBe(true);
            expect(opLogged('exit.monitor.started')).toBe(true);
            expect(opLogged('exit.monitor.baselined')).toBe(true);
            expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(true);
            const row = must(exitStateRow(sc, tradeId), "the position's exit_state row");
            expect(row.entry_price).toBeGreaterThan(0);
            expect(row.high_water_mark).toBe(row.entry_price);
        },
    );
});
