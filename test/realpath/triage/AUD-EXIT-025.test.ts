// test/realpath/triage/AUD-EXIT-025.test.ts
// Phase 24 plan 24-17 Task 9 (OD-42, D-36): AUD-EXIT-025, completed partial-sell tiers are stored as
// array indices (exit_state.partial_tiers_completed, src/exitEngine.ts serializeExitState), and the
// tier list is parsed fresh from PARTIAL_SELL_TARGETS at every start, so changing the targets while a
// position is open re-reads the stored indices against the new list and can repeat a sale.
//
// Proof on the real path. A real ETH Uniswap V2 snipe on a temp-file database with the targets
// 2x:20,5x:20, bought and armed by the running bot. Another wallet's real buy lifts the price past 2x
// (about 2.25x), the bot's 2x tier sells 20 percent of the position and lands (exit.partial.executed).
// The bot is then restarted on the same database with the targets 1.5x:10,2x:20,5x:20 and the real
// resumeMultiChainMonitoring runs; the price is unchanged, so every tier at or below 2x is reached.
//   - tier-index-resold-after-targets-change: the stored record of the completed 2x tier is whatever
//     the bot wrote. Correct: the 2x tier is not sold again (the 1.5x tier, new, may sell its 10
//     percent). Today: the stored index 0 now names 1.5x, so 2x (index 1) reads unfilled and sells its
//     20 percent a second time.
//   - legacy-tier-row-reinterpreted: the position's row holds a completed-tier list written before the
//     upgrade (index list [0], the 2x tier of the old targets), in the state the version-14 step leaves
//     such a row (the legacy list kept byte for byte, no target list, flagged tiers_legacy; on a
//     database before that step only the legacy list exists, as the old code wrote it). Correct: its
//     partial tiers are suspended (no tier sell within the window) with one alert. Today: the index is
//     read against the new targets and a tier sell fires.
// The observation window is bounded: three poll intervals after the resume, plus a slot to land a
// sell (40 s of fake time).
//
// Plan 24-17 Task 9 fix (OD-42, D-36): completed tiers are stored by target value
// (exit_state.partial_tiers_completed_targets, schema 14); a legacy index list is never reinterpreted: a
// flagged row (tiers_legacy) keeps its stop-loss, trailing, urgency and anti-rug and has its partial tiers
// suspended with one alert. Both claims are converted with `correct` unchanged.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, onTestFinished } from 'vitest';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, createTempDbFile, restartGraph, stepUntilTrue, v2AmountOut, type Scenario } from '../harness/world.ts';
import { buyAndMine, buyRow, listen, opEntries, opLogged, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { driveExits, foreignTrade, installSellPath, landNextSell } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { must } from '../../helpers/must.ts';

const OLD_TARGETS = '2x:20,5x:20';
const NEW_TARGETS = '1.5x:10,2x:20,5x:20';

/** The text of the alert a suspended position gets (24-17 Task 9). */
const SUSPENDED_TEXT = 'partial take-profit sells are suspended';

/**
 * A row's completed-tier list as the code before the upgrade wrote it (an index list), in the state
 * the version-14 step leaves such a row: the legacy column holds the list, and, when the version-14
 * columns exist, the target list is NULL and tiers_legacy is 1 (the step flags every non-empty legacy
 * list). On a database without those columns only the legacy list is written.
 */
function writeLegacyTierRow(sc: Scenario, tradeId: number, legacy: string): void {
    const cols = (sc.graph.db.prepare("SELECT name FROM pragma_table_info('exit_state')").all() as { name: string }[]).map((c) => c.name);
    sc.graph.db.prepare('UPDATE exit_state SET partial_tiers_completed = ? WHERE trade_id = ?').run(legacy, tradeId);
    if (cols.includes('tiers_legacy'))
        sc.graph.db.prepare('UPDATE exit_state SET partial_tiers_completed_targets = NULL, tiers_legacy = 1 WHERE trade_id = ?').run(tradeId);
}

interface Restarted {
    sc: Scenario;
    tradeId: number;
    bought: bigint;
    fromSubmit: number;
    fromAlert: number;
    fromLog: number;
}

/**
 * The V2 position, its 2x tier sold and landed under OLD_TARGETS, then (after `beforeRestart`) the bot
 * restarted on the same database with NEW_TARGETS and its exit monitor resumed.
 */
async function tierSoldThenRestart(beforeRestart?: (sc: Scenario, tradeId: number) => void): Promise<Restarted> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() }, overrides: { PARTIAL_SELL_TARGETS: OLD_TARGETS } });
    await listen(sc);
    const { buy } = await buyAndMine(sc);
    await waitAntiRugArmed(sc);
    expect(opLogged('exit.monitor.started')).toBe(true);
    const bought = v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token);
    installSellPath(sc, { bought });
    const tradeId = must(buyRow(sc), 'buyRow(sc)').id;

    // The 2x tier sells 20 percent and lands.
    const fromPartial = sc.node.submitted.length;
    await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
    const { sell: partial } = await landNextSell(sc, { fromSubmit: fromPartial });
    expect(partial.amountIn).toBe((bought * 20n) / 100n);
    await stepUntilTrue(() => opLogged('exit.partial.executed'), { what: 'the 2x partial sell confirming', maxSteps: 20_000 });

    beforeRestart?.(sc, tradeId);
    await restartGraph(sc, { env: { PARTIAL_SELL_TARGETS: NEW_TARGETS } });
    const fromSubmit = sc.node.submitted.length;
    const fromAlert = recordedAlerts().length;
    const fromLog = recordedLogs().length;
    const resumeErrors: unknown[] = [];
    sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]).catch((e: unknown) => resumeErrors.push(e));
    onTestFinished(() => {
        expect(resumeErrors).toEqual([]);
    });
    await stepUntilTrue(() => opLogged('exit.monitor.resumed', fromLog), { what: 'the restarted bot resuming the exit monitor' });
    // Setup facts, true under the bug and a fix: the new targets are in force and the position is open.
    expect(sc.graph.exitEngine.exitConfig.partialSellTiers.map((t) => t.multiple)).toEqual([1.5, 2, 5]);
    expect(buyRow(sc)?.status).toBe('pending');
    return { sc, tradeId, bought, fromSubmit, fromAlert, fromLog };
}

describe('AUD-EXIT-025: completed partial-sell tiers are stored as array indices', () => {
    // Own limit: a restart and about 3 minutes of fake time. Measured on Node 22.16.0: 9.8 s alone (7.7 s with the fix reversed).
    it(
        'tier-index-resold-after-targets-change: a completed 2x tier is sold again after the targets change from 2x,5x to 1.5x,2x,5x across a restart',
        { timeout: 60_000 },
        async (ctx) => {
            const { sc, tradeId, bought, fromSubmit } = await tierSoldThenRestart();
            const sells = await driveExits(sc, { fromSubmit, forMs: 40_000 });
            const secondTierSoldAgain = sells.some((s) => s.amountIn === (bought * 20n) / 100n);

            // closes-finding: AUD-EXIT-025
            fixedBug(ctx, 'AUD-EXIT-025', {
                claim: 'tier-index-resold-after-targets-change',
                correct: { secondTierSoldAgain: false },
                actual: { secondTierSoldAgain },
            });
            // The new 1.5x tier (10 percent) is the one sold; the row records both targets by value.
            expect(sells.map((s) => s.amountIn)).toEqual([(bought * 10n) / 100n]);
            const row = sc.graph.db
                .prepare(
                    'SELECT partial_tiers_completed AS legacy, partial_tiers_completed_targets AS targets, tiers_legacy AS flagged FROM exit_state WHERE trade_id = ?',
                )
                .get(tradeId) as { legacy: string; targets: string; flagged: number };
            expect({ legacy: row.legacy, targets: (JSON.parse(row.targets) as string[]).sort(), flagged: row.flagged }).toEqual({
                legacy: '[]',
                targets: ['1.5', '2'],
                flagged: 0,
            });
        },
    );

    // Own limit: a restart and about 3 minutes of fake time. Measured on Node 22.16.0: 2.1 s alone (5.0 s with the fix reversed).
    it(
        'legacy-tier-row-reinterpreted: a position whose stored completed-tier list predates the upgrade gets its partial tiers suspended with one alert after the targets change',
        { timeout: 60_000 },
        async (ctx) => {
            const { sc, tradeId, fromSubmit, fromAlert, fromLog } = await tierSoldThenRestart((s, id) => {
                writeLegacyTierRow(s, id, '[0]');
            });
            const sells = await driveExits(sc, { fromSubmit, forMs: 40_000 });
            const suspendedAlerts = recordedAlerts()
                .slice(fromAlert)
                .filter((a) => a.message.includes(SUSPENDED_TEXT)).length;

            // closes-finding: AUD-EXIT-025
            fixedBug(ctx, 'AUD-EXIT-025', {
                claim: 'legacy-tier-row-reinterpreted',
                correct: { tierSellsAfterRestart: 0, suspendedAlerts: 1 },
                actual: { tierSellsAfterRestart: sells.length, suspendedAlerts },
            });
            // The alert names the token and chain, says partial take-profit is suspended, that the other exits
            // still protect it, how to take partial profit by hand, and that the suspension ends at the close.
            const alert = must(
                recordedAlerts()
                    .slice(fromAlert)
                    .map((a) => a.message)
                    .find((m) => m.includes(SUSPENDED_TEXT)),
                'recordedAlerts() .slice(fromAlert) .map((a) => String(a.message)) .find((m) => m.includes(SUSPENDED_TEXT))',
            );
            expect(alert.toLowerCase()).toContain(sc.token.toLowerCase());
            expect(alert).toContain('on eth');
            expect(alert).toContain('stop-loss, trailing, urgency and anti-rug still protect it');
            expect(alert).toContain('sell from the dashboard (single sell)');
            expect(alert).toContain('the suspension ends when the position closes');
            expect(opEntries('exit.tiers.legacy-suspended', fromLog)).toHaveLength(1);
            // The legacy list is kept byte for byte and the row stays flagged; the monitor still runs.
            expect(
                sc.graph.db.prepare('SELECT partial_tiers_completed AS legacy, tiers_legacy AS flagged FROM exit_state WHERE trade_id = ?').get(tradeId),
            ).toEqual({ legacy: '[0]', flagged: 1 });
            expect(sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token)).toBe(true);
        },
    );
});
