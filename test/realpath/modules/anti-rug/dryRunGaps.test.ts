// test/realpath/modules/anti-rug/dryRunGaps.test.ts
// Phase 28 plan 28-53 (TEST-10): the record of a dry-run detection and its one-hour outcome
// (src/anti-rug/dryRunOutcomes.ts) when the price, the price basis, the database or the chain is missing. The normal
// record and outcome are triage/AUD-DASH-003.test.ts.
//
// Each case is a real ETH V2 position in anti-rug dry run and a rug the bot detects itself; the outcome job is called
// with the time it would run at. A refused database write is SQLite's own error.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { createTempDbFile, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { buyRow, opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';
import { alertsSince, memoryPosition, routerQuote, startSell, walletBalance } from '../exit/exitWorld.ts';
import { RUGGER, armed, blocks, mineRugLogs, registered, restartAntiRug, setPair, v2Burn, type Armed } from './antiRugWorld.ts';

const TIMEOUT_MS = 120_000;
const HOUR_MS = 3_600_000;
const GET_AMOUNTS_OUT = 'getAmountsOut(uint256,address[])';

interface Detection {
    trade_id: number | null;
    price_at_detection: string | null;
    probe_amount_raw: string | null;
    token_decimals: number | null;
    outcome: Record<string, unknown> | null;
}

/** The recorded detections, oldest first. */
function detections(sc: Scenario): Detection[] {
    const rows = sc.graph.db
        .prepare('SELECT trade_id, price_at_detection, probe_amount_raw, token_decimals, outcome_json FROM antirug_dryrun_events ORDER BY id')
        .all() as Array<Omit<Detection, 'outcome'> & { outcome_json: string | null }>;
    return rows.map(({ outcome_json, ...r }) => ({ ...r, outcome: outcome_json === null ? null : (JSON.parse(outcome_json) as Record<string, unknown>) }));
}

/** A 90 percent pull, detected and confirmed (the exit is logged, not sent). */
async function rug(a: Armed): Promise<void> {
    setPair(a, 10n);
    const from = recordedLogs().length;
    await mineRugLogs(a.sc, [v2Burn(RUGGER.address)]);
    await blocks(a.sc, 2);
    expect(opEntries('antirug.dry-run.would-have-sold', from)).toHaveLength(1);
}

/** Run the outcome job `hours` after now; how many outcomes it wrote. */
async function outcomesAfter(sc: Scenario, hours: number, contexts: Array<Scenario['ctx']> = [sc.ctx]): Promise<number> {
    const { recordDryRunOutcomes } = await import('../../../../src/anti-rug/dryRunOutcomes.ts');
    return stepUntil(recordDryRunOutcomes(contexts, Date.now() + hours * HOUR_MS + 60_000), { maxSteps: 4_000 });
}

function refuse(sc: Scenario, op: 'INSERT' | 'UPDATE'): () => void {
    sc.graph.db.exec(
        `CREATE TRIGGER csb_test_dry_run_fault BEFORE ${op} ON antirug_dryrun_events BEGIN SELECT RAISE(ABORT, 'test: dry-run write fault'); END;`,
    );
    return () => {
        sc.graph.db.exec('DROP TRIGGER csb_test_dry_run_fault');
    };
}

describe('a dry-run detection', () => {
    it('whose price quote is not answered in time is recorded without a price, and its outcome says so', { timeout: TIMEOUT_MS }, async () => {
        const a = await armed('v2');
        const { sc } = a;
        const from = recordedLogs().length;
        const slow = sc.node.hold('eth_call', {
            to: sc.dex.routerAddress,
            selector: GET_AMOUNTS_OUT,
            after: () => opLogged('antirug.dry-run.would-have-sold', from),
        });
        await rug(a);
        await stepUntilTrue(() => detections(sc).length === 1, { what: 'the detection being recorded', maxSteps: 4_000 });
        expect(opEntries('antirug.dry-run.quote-failed', from)).toHaveLength(1);
        expect(detections(sc)).toMatchObject([{ trade_id: a.tradeId, price_at_detection: null, token_decimals: 18, outcome: null }]);
        slow.release();
        await stepFor(1_000);
        expect(await outcomesAfter(sc, 1)).toBe(1);
        expect(detections(sc)[0]?.outcome).toMatchObject({ position: 'held', change_pct: null, change_reason: 'no-price-at-detection' });
    });

    it(
        'of a position held in memory whose decimals could not be read is recorded without a price basis, and its outcome is price-unavailable',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc } = await memoryPosition({
                beforeArm: (s) => {
                    s.node.failNext('eth_call', {
                        to: s.token,
                        selector: 'decimals()',
                        times: 1_000,
                        after: () => s.node.submitted.some((x) => x.status === 'mined'),
                    });
                },
            });
            const a: Armed = { sc, tradeId: 0, bought: 0n, position: registered(sc) };
            expect(a.position.tradeId).toBeNull();
            await rug(a);
            expect(detections(sc)).toMatchObject([{ trade_id: null, price_at_detection: null, probe_amount_raw: null, token_decimals: null }]);
            expect(await outcomesAfter(sc, 1)).toBe(1);
            expect(detections(sc)[0]?.outcome).toMatchObject({
                position: 'unknown',
                status: 'price-unavailable',
                reason: 'no probe basis was recorded at detection',
            });
        },
    );

    it('of a position whose exit monitor is not running yet after a restart takes its price from the saved exit state', { timeout: TIMEOUT_MS }, async () => {
        const a = await armed('v2', { db: { file: createTempDbFile() } });
        await restartAntiRug(a);
        expect(a.sc.graph.exitManager.hasExitMonitorTimer('eth', a.sc.token)).toBe(false);
        await rug(a);
        const [d] = detections(a.sc);
        expect(d).toMatchObject({ trade_id: a.tradeId, probe_amount_raw: (a.bought / 1000n).toString(), token_decimals: 18 });
        expect(Number(d?.price_at_detection)).toBeGreaterThan(0);
    });

    it('the database refuses to record: that is logged, and the operator still gets the alert', { timeout: TIMEOUT_MS }, async () => {
        const a = await armed('v2');
        refuse(a.sc, 'INSERT');
        const fromAlert = recordedAlerts().length;
        await rug(a);
        expect(opEntries('antirug.dry-run.record-failed')).toMatchObject([{ tradeId: a.tradeId, err: 'test: dry-run write fault' }]);
        expect(alertsSince(fromAlert).filter((m) => m.includes('[DRY-RUN]'))).toHaveLength(1);
        expect(detections(a.sc)).toEqual([]);
    });
});

describe('the outcome of a dry-run detection', () => {
    it('of a position that closed without a sell (its balance was 0) says sold with no sale time', { timeout: TIMEOUT_MS }, async () => {
        const a = await armed('v2');
        const { sc } = a;
        await rug(a);
        walletBalance(sc, () => 0n);
        const close = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: a.tradeId });
        await stepUntilTrue(() => close.done(), { what: 'the close', maxSteps: 4_000 });
        expect(buyRow(sc)?.status).toBe('sold');
        expect(await outcomesAfter(sc, 1)).toBe(1);
        expect(detections(sc)[0]?.outcome).toMatchObject({ position: 'sold', sold_at: null });
    });

    it('of a detection recorded at a price of 0 names no change', { timeout: TIMEOUT_MS }, async () => {
        const a = await armed('v2');
        const { sc } = a;
        // The drained pool pays nothing for the probe amount at the detection, and something an hour later.
        const real = sc.reserves.weth;
        sc.reserves.weth = 0n;
        routerQuote(sc, () => false);
        await rug(a);
        expect(detections(sc)).toMatchObject([{ price_at_detection: '0' }]);
        sc.reserves.weth = real;
        expect(await outcomesAfter(sc, 1)).toBe(1);
        expect(detections(sc)[0]?.outcome).toMatchObject({ position: 'held', change_pct: null, change_reason: 'zero-price-at-detection' });
    });

    it('is not written twice at once, and one the database refuses is written by the next run', { timeout: TIMEOUT_MS }, async () => {
        const a = await armed('v2');
        const { sc } = a;
        await rug(a);
        const clear = refuse(sc, 'UPDATE');
        const from = recordedLogs().length;
        expect(await outcomesAfter(sc, 1)).toBe(0);
        expect(opEntries('antirug.dry-run.outcome-failed', from)).toMatchObject([{ err: 'test: dry-run write fault' }]);
        clear();
        const slow = sc.node.hold('eth_call', { to: sc.dex.routerAddress, selector: GET_AMOUNTS_OUT });
        const running = outcomesAfter(sc, 1);
        await stepUntilTrue(() => slow.parkedNow === 1, { what: 'the first run asking for the price' });
        expect(await outcomesAfter(sc, 1)).toBe(0);
        slow.release();
        expect(await running).toBe(1);
        expect(detections(sc)[0]?.outcome).toMatchObject({ position: 'held' });
    });

    it('of a chain that is no longer enabled waits for it, and after 24 hours is price-unavailable', { timeout: TIMEOUT_MS }, async () => {
        const a = await armed('v2');
        await rug(a);
        expect(await outcomesAfter(a.sc, 1, [])).toBe(0);
        expect(detections(a.sc)[0]?.outcome).toBeNull();
        expect(await outcomesAfter(a.sc, 24, [])).toBe(1);
        const outcome = must(detections(a.sc)[0]?.outcome, 'the outcome');
        expect(outcome).toMatchObject({ position: 'held', status: 'price-unavailable' });
        expect(outcome.reason).toContain('was not running for 24 hours');
    });
});
