// test/realpath/triage/AUD-ANTIRUG-027.test.ts
// Phase 24 plan 24-10 Task 5 (OD-27, D-12, D-66): AUD-ANTIRUG-027, fixed in 24-10 Task 5 (the trades
// row and its LP baseline are written in one transaction; the anti-rug resume re-baselines an open
// position with no lp_baseline row and alerts). Before the fix, after a restart an open position
// with no lp_baseline row was not re-registered with anti-rug and nothing alerted: the anti-rug resume
// (src/bot.ts resumeAntiRugMonitoring) selects positions through getResumeAntiRugTrades, an INNER
// JOIN on lp_baseline (src/utils/db.ts), and only failed-held positions get a log line. Found by the
// AC-33 kill point KP4 (test/realpath/buyIntentKillPoints.test.ts: a railed child killed at the
// arming step's first getReserves read after its trades row).
//
// Two claims, one per test (D-66: the window disappears, and a restart never skips such a
// position silently):
//   - kill-window-position-unregistered: the bot stops for good (the graph is replaced on the same
//     database file, as a kill leaves it) while its snipe's LP-baseline read is held at the node,
//     after the trades row was written. The next start (the boot's own steps in order:
//     reconcileBuyIntents, resumeMultiChainMonitoring, resumeAntiRugMonitoring) holds the position;
//     correct: it is registered with anti-rug.
//   - restart-no-baseline-skipped-silently: a held, pending position whose lp_baseline row is
//     missing at a restart (the row deleted, as an older build's interrupted arming or a deliberate
//     buy leaves it) is re-baselined from the chain and registered, with one alert naming it;
//     today: no registration and no alert.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { buyRow, listen, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

const DEAD = '0x000000000000000000000000000000000000dead';
/** Contract code for the anti-rug allowlist entries, so the resume's allowlist check passes as on mainnet. */
const LOCKER_CODE = '0x608060405234801561001057600080fd5b50600436106100365760003560e01c8063';

function deployLockers(sc: Scenario): void {
    for (const e of [...sc.ctx.chain.antiRug.allowlistV2, ...sc.ctx.chain.antiRug.allowlistV3])
        if (e.address.toLowerCase() !== DEAD) sc.node.setCode(e.address, LOCKER_CODE);
}

function registered(sc: Scenario): boolean {
    return sc.graph.registry.getRegisteredPositions(sc.chain).some((p) => p.pairOrPoolAddress === sc.pair.toLowerCase());
}

function pendingBuys(sc: Scenario): number {
    return (
        sc.graph.db
            .prepare("SELECT COUNT(*) AS n FROM trades WHERE token = ? AND chain = ? AND action = 'buy' AND status = 'pending'")
            .get(sc.token.toLowerCase(), sc.chain) as { n: number }
    ).n;
}

/** The boot's own steps, in its order (src/bot.ts startMultiChainBot). */
async function bootSteps(sc: Scenario): Promise<void> {
    await stepUntil(sc.graph.bot.reconcileBuyIntents([sc.ctx]), { maxSteps: 20_000 });
    await stepUntil(sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]), { maxSteps: 20_000 });
    await stepUntil(sc.graph.bot.resumeAntiRugMonitoring([sc.ctx]), { maxSteps: 20_000 });
    await stepFor(3_000);
}

/** Alerts since `from` that name the token and say it has no, or a new, anti-rug baseline. */
function baselineAlerts(sc: Scenario, from: number): number {
    return recordedAlerts()
        .slice(from)
        .map((a) => a.message)
        .filter((m) => m.toLowerCase().includes(sc.token.toLowerCase()) && /ANTI-RUG/.test(m) && /baseline/i.test(m)).length;
}

describe('AUD-ANTIRUG-027: a restart skips an open position with no LP baseline silently', () => {
    it(
        'kill-window-position-unregistered: stopped for good between the trades row and the LP-baseline write, the restarted bot holds the position with no anti-rug registration',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
            deployLockers(sc);
            const { node } = sc;
            await listen(sc);
            const launched = await sc.fireNewPair();
            await stepUntilTrue(() => node.submitted.length === 1, { what: 'the bot submitting its buy' });
            const buy = must(node.submitted[0], 'buy');
            // The arming's LP-baseline read of the pair is held once the buy is mined (the reads before
            // the buy, the safety bank's, are not held).
            const held = node.hold('eth_call', { selector: 'getReserves()', to: sc.pair, after: () => node.isMined(buy.hash) });
            await stepFor(12_000);
            expect(node.mine({ include: [buy.hash] })).toBe(launched.block + 1);
            await stepUntilTrue(() => held.parkedNow === 1, { what: "the arming's LP-baseline read being held", maxSteps: 20_000 });
            // The bot stops for good here; the next start runs on the same database file.
            await restartGraph(sc);
            deployLockers(sc);
            await bootSteps(sc);
            // Setup fact: the restarted bot holds the landed buy as one open position.
            expect(pendingBuys(sc)).toBe(1);

            // closes-finding: AUD-ANTIRUG-027
            fixedBug(ctx, 'AUD-ANTIRUG-027', {
                claim: 'kill-window-position-unregistered',
                correct: { trackedPositions: 1, antiRugRegistered: true },
                actual: { trackedPositions: pendingBuys(sc), antiRugRegistered: registered(sc) },
            });
            // Counterpart (old: the trades row existed with no lp_baseline row): the one open position has
            // its LP baseline row, stored in the transaction that wrote its trades row.
            const open = sc.graph.db
                .prepare("SELECT id FROM trades WHERE token = ? AND chain = ? AND action = 'buy' AND status = 'pending'")
                .get(sc.token.toLowerCase(), sc.chain) as { id: number };
            expect(sc.graph.db.prepare('SELECT trade_id FROM lp_baseline').all()).toEqual([{ trade_id: open.id }]);
        },
    );

    it(
        'restart-no-baseline-skipped-silently: a held pending position whose LP baseline row is missing at a restart is neither registered with anti-rug nor alerted',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
            deployLockers(sc);
            const { node } = sc;
            await listen(sc);
            await sc.fireNewPair();
            await stepUntilTrue(() => node.submitted.length === 1, { what: 'the bot submitting its buy' });
            await stepFor(12_000);
            node.mine({ include: [must(node.submitted[0], 'node.submitted[0]').hash] });
            await waitAntiRugArmed(sc);
            const row = must(buyRow(sc), 'buyRow(sc)');
            // The baseline row is gone (an older build's interrupted arming, or a deliberate buy's).
            sc.graph.db.prepare('DELETE FROM lp_baseline WHERE trade_id = ?').run(row.id);
            await restartGraph(sc);
            deployLockers(sc);
            const fromAlert = recordedAlerts().length;
            await bootSteps(sc);
            expect(pendingBuys(sc)).toBe(1);

            // closes-finding: AUD-ANTIRUG-027
            fixedBug(ctx, 'AUD-ANTIRUG-027', {
                claim: 'restart-no-baseline-skipped-silently',
                correct: { antiRugRegistered: true, baselineAlerts: 1 },
                actual: { antiRugRegistered: registered(sc), baselineAlerts: baselineAlerts(sc, fromAlert) },
            });
            // The fresh baseline is stored for the trade, and the one alert says it was re-baselined.
            expect(sc.graph.db.prepare('SELECT trade_id FROM lp_baseline').all()).toEqual([{ trade_id: row.id }]);
            expect(
                recordedAlerts()
                    .slice(fromAlert)
                    .filter((a) => a.message.includes('[ANTI-RUG RE-BASELINED]')),
            ).toHaveLength(1);
        },
    );

    // Plain case (guards a mechanism the fix creates; its RED is recorded under a named mutation in the
    // 24-10 SUMMARY): when the fresh baseline cannot be read at the restart, the position is never
    // skipped silently. One loud alert says it has no anti-rug protection, its exit monitor runs, and
    // the baseline is retried each block until it is taken and the position registered.
    it(
        'a restart that cannot read the fresh baseline alerts loudly, keeps the exit monitor, and re-baselines at a later block',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
            deployLockers(sc);
            const { node } = sc;
            await listen(sc);
            await sc.fireNewPair();
            await stepUntilTrue(() => node.submitted.length === 1, { what: 'the bot submitting its buy' });
            await stepFor(12_000);
            node.mine({ include: [must(node.submitted[0], 'node.submitted[0]').hash] });
            await waitAntiRugArmed(sc);
            const row = must(buyRow(sc), 'buyRow(sc)');
            sc.graph.db.prepare('DELETE FROM lp_baseline WHERE trade_id = ?').run(row.id);
            await restartGraph(sc);
            deployLockers(sc);
            // The pair's reserves read fails while the start runs (a lagging node), then recovers.
            let lagging = true;
            const reserves = node.failNext('eth_call', {
                selector: 'getReserves()',
                to: sc.pair,
                after: () => lagging,
                times: 1_000,
                error: { code: -32000, message: 'header not found' },
            });
            const fromAlert = recordedAlerts().length;
            await bootSteps(sc);
            expect(reserves.fired).toBeGreaterThanOrEqual(1);
            expect(pendingBuys(sc)).toBe(1);
            expect(registered(sc)).toBe(false);
            expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token.toLowerCase())).toBe(true);
            const notArmed = recordedAlerts()
                .slice(fromAlert)
                .map((a) => a.message)
                .filter((m) => m.includes('[ANTI-RUG NOT ARMED]') && m.toLowerCase().includes(sc.token.toLowerCase()));
            expect(notArmed).toHaveLength(1);
            expect(notArmed[0]).toMatch(/baseline/i);

            // The node catches up; within the next blocks the position is re-baselined and registered.
            lagging = false;
            await stepUntilTrue(() => registered(sc), { what: 'the retried re-baseline registering the position', maxSteps: 20_000 });
            expect(sc.graph.db.prepare('SELECT trade_id FROM lp_baseline').all()).toEqual([{ trade_id: row.id }]);
            // The late registration's log subscription to the pair settles before teardown. Plan 24-24 Task 3
            // (AUD-ANTIRUG-031): the registration now waits for the node to acknowledge that subscription, so
            // the re-baselined alert after it is read once it settled.
            await stepUntilTrue(
                () => node.subscriptions.some((x) => x.kind === 'logs' && JSON.stringify(x.filter).toLowerCase().includes(sc.pair.toLowerCase())),
                { what: 'the late registration subscribing to the pair', maxSteps: 20_000 },
            );
            await stepFor(3_000);
            expect(
                recordedAlerts()
                    .slice(fromAlert)
                    .filter((a) => a.message.includes('[ANTI-RUG RE-BASELINED]')),
            ).toHaveLength(1);
            // Still one not-armed alert: the retries do not alert again.
            expect(
                recordedAlerts()
                    .slice(fromAlert)
                    .filter((a) => a.message.includes('[ANTI-RUG NOT ARMED]')),
            ).toHaveLength(1);
        },
    );
});
