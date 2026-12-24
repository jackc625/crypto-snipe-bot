// test/realpath/characterization/dispatchAntiRugExit.test.ts
// Phase 27 plan 27-24 Task 3 (STRUCT-06, AC-16): characterization pins for dispatchAntiRugExit
// (src/anti-rug/exitTrigger.ts 205-394), written before the break-up. Each test runs the graph's own
// dispatchAntiRugExit on a real held position of the real-path harness and asserts today's outcome, logs, alerts,
// dashboard broadcasts, dry-run evidence rows, circuit-breaker state and node submissions at branch points the rest
// of the real-path suite never reached (27-MONEY-PATH.md, the dispatchAntiRugExit table). The ids are
// `<line>:<column>` of src/anti-rug/exitTrigger.ts at the 27-23 measurement.
//
// Branch lines pinned here (27-23 gap ids): 218:128, 237:72, 247:30, 262:72, 273:31, 274:38, 275:43, 285:4,
// 368:39, 383:68. So the pin set stays one file, also the other arm of each (a trade position and an intent position
// with a baseline source, evaluations with signals, a dispatch with pool, block and rug event id, a dry-run alert
// that sends), the live sale that lands (success true) and the watchdog abort (356:44, an Error). The approved
// not-reachable id 356:58 (a thrown non-Error) stays as approved.
//
// Direct calls: the bot's only caller (src/anti-rug/escape.ts attemptAntiRugEscape) always passes an unsafe
// evaluation (it has signals) and all four options (baselineSource, rugEventId, pool, eventBlock). The arms for an
// evaluation without signals (237:72, 262:72, 383:68), for missing options (218:128, 273:31, 274:38, 275:43) are
// reached by calling the exported dispatchAntiRugExit with an 'unknown' verdict and no options; they still run
// today's code. The other cases pass what the escape passes.
//
// Faults: the notifier fails (harness capture failAlerts), and a test op holds the wallet's nonce lock (the graph's
// own lock, fixtures/AUD-API-004-emergency.ts holdWalletLock) past the dispatch's wall-clock budget, so the real
// watchdog (withTimeout) aborts the sell. Only the
// harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { harnessState } from '../harness/chain.ts';
import { failAlerts, recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, v2AmountOut, type Scenario } from '../harness/world.ts';
import { liveOverrides } from '../triage/fixtures/AUD-ANTIRUG-003-live.ts';
import { holdWalletLock } from '../triage/fixtures/AUD-API-004-emergency.ts';
import { driveChain, heldPosition } from '../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { installSellPath } from '../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { buyAndMine, buyRow, listen, opEntries, opLogged, waitAntiRugArmed } from '../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

type ExitTriggerModule = typeof import('../../../src/anti-rug/exitTrigger.ts');
type CircuitBreakerModule = typeof import('../../../src/anti-rug/circuitBreaker.ts');

/** The graph's own module instances (the graph loaded them; a dynamic import after it returns the same ones). */
async function exitTrigger(): Promise<ExitTriggerModule> {
    return import('../../../src/anti-rug/exitTrigger.ts');
}
async function circuitBreaker(): Promise<CircuitBreakerModule> {
    return import('../../../src/anti-rug/circuitBreaker.ts');
}

/** An unsafe verdict as the detector's rules give it (three signals tripped). */
function unsafe(sc: Scenario): Extract<Parameters<ExitTriggerModule['dispatchAntiRugExit']>[5], { verdict: 'unsafe' }> {
    return {
        verdict: 'unsafe',
        reason: 'three-signal-trigger',
        signals: { lpRemovedPct: 95, destination: sc.wallet.address, allowlistHit: 'unsafe', sellSimSlippagePct: 90, v2ReservePctBelow: null },
    };
}

/** The 'unknown' verdict: the RugEvaluation variant with no signals. */
const UNKNOWN = { verdict: 'unknown' as const, reason: 'characterization: no signals' };

interface AntiRugUpdate {
    state: string;
    lastSignals?: unknown;
    success?: boolean;
    tradeId?: number | null;
}

function antiRugUpdates(from: number): AntiRugUpdate[] {
    return harnessState()
        .broadcasts.slice(from)
        .filter((b) => b.type === 'antirug_state_update')
        .map((b) => b.data as AntiRugUpdate);
}

interface DryRunRow {
    pool: string | null;
    block: number | null;
    verdict: string;
    trade_id: number | null;
    rug_event_id: string | null;
}

function dryRunRows(sc: Scenario): DryRunRow[] {
    return sc.graph.db.prepare('SELECT pool, block, verdict, trade_id, rug_event_id FROM antirug_dryrun_events ORDER BY id').all() as DryRunRow[];
}

/**
 * A real ETH V2 snipe whose buy row cannot be written (a real SQLite write error on buy-row inserts only): the landed
 * position is armed under its buy intent (PositionRef kind 'intent', D-12). Its exit poll is stopped so only the test
 * sells. As fullSellLocked.test.ts intentArmed.
 */
async function intentArmed(overrides: Record<string, string>): Promise<{ sc: Scenario<'v2'>; intentId: number }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides });
    await listen(sc);
    sc.graph.db.exec(
        "CREATE TRIGGER csb_char_buy_row_fault BEFORE INSERT ON trades WHEN NEW.action = 'buy' BEGIN SELECT RAISE(ABORT, 'characterization: buy row write fault'); END;",
    );
    const { buy } = await buyAndMine(sc);
    await waitAntiRugArmed(sc);
    if (!opEntries('exit.monitor.started').some((e) => typeof e.position === 'string' && e.position.startsWith('intent:')))
        throw new Error('intentArmed: the monitor did not start under the intent');
    installSellPath(sc, { bought: v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token) });
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    const row = sc.graph.db.prepare('SELECT id, trade_id FROM buy_intents WHERE token = ? AND chain = ?').get(sc.token.toLowerCase(), sc.chain) as
        { id: number; trade_id: number | null } | undefined;
    if (!row || row.trade_id !== null) throw new Error(`intentArmed: no unlinked buy intent (${JSON.stringify(row)})`);
    return { sc, intentId: row.id };
}

describe('dispatchAntiRugExit characterization (27-24, AC-16)', () => {
    it(
        'pins 237:72, 247:30, 262:72, 273:31, 274:38, 275:43 — dry-run (liveExecute off): an evaluation with no signals and no options while the alert fails, then the escape-shaped call',
        { timeout: 120_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            expect(sc.ctx.chain.antiRug.liveExecute).toBe(false);
            const pos = await heldPosition(sc);
            const { dispatchAntiRugExit } = await exitTrigger();
            const ref = { kind: 'trade' as const, tradeId: pos.tradeId };
            const fromSubmit = sc.node.submitted.length;

            // No signals, no options, a notifier that throws.
            const fromLog = recordedLogs().length;
            const fromBroadcast = harnessState().broadcasts.length;
            const fails = failAlerts(new Error('characterization: the alert send threw'));
            let first;
            try {
                first = await stepUntil(dispatchAntiRugExit(sc.ctx, sc.dex, sc.token, sc.feeTier, ref, UNKNOWN));
                await stepUntilTrue(() => opLogged('antirug.dry-run.alert-failed', fromLog), { what: 'the dry-run alert failing' });
            } finally {
                fails.restore();
            }
            expect(first).toBe('dry-run');
            expect(fails.calls).toBe(1);
            expect(fails.unobserved).toBe(0);
            const wouldHave = opEntries('antirug.dry-run.would-have-sold', fromLog);
            expect(wouldHave).toHaveLength(1);
            expect(wouldHave[0]).toMatchObject({ tradeId: pos.tradeId, verdict: 'unknown' });
            expect(must(wouldHave[0], 'wouldHave[0]').signals).toBeUndefined();
            expect(opEntries('antirug.dry-run.alert-failed', fromLog).map((o) => (o.err as Error).message)).toEqual(['characterization: the alert send threw']);
            const firstUpdates = antiRugUpdates(fromBroadcast);
            expect(firstUpdates).toEqual([expect.objectContaining({ tradeId: pos.tradeId, state: 'would-have-sold' })]);
            expect(must(firstUpdates[0], 'firstUpdates[0]').lastSignals).toBeUndefined();
            expect(dryRunRows(sc)).toEqual([{ pool: null, block: null, verdict: 'unknown', trade_id: pos.tradeId, rug_event_id: null }]);

            // The escape-shaped call: signals and all four options; the alert sends.
            const fromAlert = recordedAlerts().length;
            const fromBroadcast2 = harnessState().broadcasts.length;
            const second = await stepUntil(
                dispatchAntiRugExit(sc.ctx, sc.dex, sc.token, sc.feeTier, ref, unsafe(sc), {
                    baselineSource: 'stored',
                    rugEventId: 'characterization-rug-1',
                    pool: sc.pair,
                    eventBlock: sc.node.head,
                }),
            );
            expect(second).toBe('dry-run');
            expect(
                recordedAlerts()
                    .slice(fromAlert)
                    .map((a) => a.message),
            ).toEqual([expect.stringContaining('*[DRY-RUN] Anti-rug would-have-sold:*')]);
            expect(antiRugUpdates(fromBroadcast2)).toEqual([expect.objectContaining({ state: 'would-have-sold', lastSignals: unsafe(sc).signals })]);
            expect(dryRunRows(sc)[1]).toEqual({
                pool: sc.pair.toLowerCase(),
                block: sc.node.head,
                verdict: 'unsafe',
                trade_id: pos.tradeId,
                rug_event_id: 'characterization-rug-1',
            });
            // Dry-run sells nothing and counts nothing toward the breaker.
            expect(sc.node.submitted.slice(fromSubmit)).toEqual([]);
            expect((await circuitBreaker()).getRecentTriggers('eth')).toEqual([]);
            expect(buyRow(sc)?.status).toBe('pending');
        },
    );

    it(
        'pins 218:128, 368:39, 383:68, 285:4 — live, an intent position: a dispatch the watchdog aborts while the alert fails, a dispatch that sells, then the tripped breaker',
        { timeout: 240_000 },
        async () => {
            // The priority lane's wait bound is set above the dispatch's budget (exitGiveUpMs, the anti-rug ladder bound), so
            // the watchdog, not the lock wait, ends the first dispatch.
            const { sc, intentId } = await intentArmed({ ...liveOverrides(2), NONCE_LOCK_PRIORITY_WAIT_MS: '1800000', NONCE_LOCK_WAIT_MS: '1800000' });
            const { node } = sc;
            expect(sc.ctx.chain.antiRug.liveExecute).toBe(true);
            const { dispatchAntiRugExit } = await exitTrigger();
            const cb = await circuitBreaker();
            const ref = { kind: 'intent' as const, intentId };
            const wallet = sc.wallet.address.toLowerCase();
            const walletSends = (from: number) => node.submitted.slice(from).filter((s) => (s.tx.from ?? '').toLowerCase() === wallet);

            // 1. No signals, no options: another op holds the wallet's nonce lock, so the sell waits for the wallet past
            // the dispatch's budget and the watchdog aborts it ('failed'); its alert fails.
            const fromLog = recordedLogs().length;
            const fromBroadcast = harnessState().broadcasts.length;
            const fromSubmit = node.submitted.length;
            const holder = await holdWalletLock(sc, 'characterization.holder');
            await stepUntilTrue(() => holder.holding(), { what: 'the test op holding the wallet lock' });
            const fails = failAlerts(new Error('characterization: the alert send threw'));
            let aborted;
            try {
                aborted = await stepUntil(dispatchAntiRugExit(sc.ctx, sc.dex, sc.token, sc.feeTier, ref, UNKNOWN), { stepMs: 100, maxSteps: 20_000 });
                await stepUntilTrue(() => opLogged('antirug.exit.bounded-abort.alert-failed', fromLog), { what: 'the watchdog alert failing' });
            } finally {
                fails.restore();
            }
            expect(aborted).toBe('failed');
            // 218:128: an intent position with no baseline source names the in-memory baseline.
            expect(opEntries('antirug.exit.dispatch', fromLog)).toEqual([
                expect.objectContaining({ tradeId: null, intentId, position: `intent:${intentId}`, baselineSource: 'memory', verdict: 'unknown' }),
            ]);
            const abort = opEntries('antirug.exit.bounded-abort', fromLog);
            expect(abort).toHaveLength(1);
            expect(String(must(abort[0], 'abort[0]').err)).toContain('anti-rug executeFullSell');
            expect(opEntries('antirug.exit.bounded-abort.alert-failed', fromLog).map((o) => (o.err as Error).message)).toEqual([
                'characterization: the alert send threw',
            ]);
            expect(fails.unobserved).toBe(0);
            const abortUpdates = antiRugUpdates(fromBroadcast);
            expect(abortUpdates).toEqual([expect.objectContaining({ state: 'exit-fired', success: false })]);
            expect(must(abortUpdates[0], 'abortUpdates[0]').lastSignals).toBeUndefined();
            expect(cb.getRecentTriggers('eth').map((t) => t.outcome)).toEqual(['exit-fired-failure']);
            expect(cb.isCircuitBreakerTripped('eth')).toBe(false);
            // The abandoned sell's queued acquire is removed at the abort, so it ends without signing anything.
            await stepUntilTrue(() => opLogged('exit.lock-wait.not-counted', fromLog), { what: 'the abandoned sell ending at its aborted lock acquire' });
            holder.release();
            await stepFor(1_000, 50);
            expect(walletSends(fromSubmit)).toEqual([]);

            // 2. The escape-shaped dispatch sells (a private bundle that lands): 'sold', success true, and the second
            // breaker trigger trips it (ETH_ANTIRUG_CIRCUIT_BREAKER_TRIGGERS=2).
            const fromLog2 = recordedLogs().length;
            const fromBroadcast2 = harnessState().broadcasts.length;
            let sold: string | undefined;
            void dispatchAntiRugExit(sc.ctx, sc.dex, sc.token, sc.feeTier, ref, unsafe(sc), {
                baselineSource: 'stored',
                rugEventId: 'characterization-rug-2',
                pool: sc.pair,
                eventBlock: node.head,
            }).then((v) => (sold = v));
            await driveChain(sc, { mode: 'land', until: () => sold !== undefined, what: 'the anti-rug sale' });
            expect(sold).toBe('sold');
            expect(opEntries('antirug.exit.dispatch', fromLog2)).toEqual([
                expect.objectContaining({ position: `intent:${intentId}`, baselineSource: 'stored' }),
            ]);
            expect(opEntries('exit.full.submitted', fromLog2).map((o) => o.reason)).toEqual(['anti-rug']);
            expect(antiRugUpdates(fromBroadcast2)).toEqual([expect.objectContaining({ state: 'exit-fired', success: true, lastSignals: unsafe(sc).signals })]);
            expect(cb.getRecentTriggers('eth').map((t) => t.outcome)).toEqual(['exit-fired-failure', 'exit-fired-success']);
            expect(cb.isCircuitBreakerTripped('eth')).toBe(true);
            expect(opLogged('antirug.cb-tripped', fromLog2)).toBe(true);

            // 3. 285:4: with the breaker tripped, a dispatch is suppressed before anything is cleared or sent.
            const fromLog3 = recordedLogs().length;
            const fromSubmit3 = node.submitted.length;
            const fromBroadcast3 = harnessState().broadcasts.length;
            expect(await stepUntil(dispatchAntiRugExit(sc.ctx, sc.dex, sc.token, sc.feeTier, ref, unsafe(sc), { rugEventId: 'characterization-rug-3' }))).toBe(
                'breaker-tripped',
            );
            expect(opEntries('antirug.cb-tripped.exit-suppressed', fromLog3)).toEqual([expect.objectContaining({ chain: 'eth', intentId })]);
            expect(opEntries('antirug.exit.dispatch', fromLog3)).toEqual([]);
            expect(antiRugUpdates(fromBroadcast3)).toEqual([]);
            expect(cb.getRecentTriggers('eth')).toHaveLength(2);
            expect(node.submitted.slice(fromSubmit3)).toEqual([]);
        },
    );
});
