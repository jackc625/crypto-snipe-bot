// test/realpath/triage/AUD-EXIT-013.test.ts
// Phase 23 plan 23-07 Task 2 (AUDIT-02): AUD-EXIT-013 (merged at 22-28 with AUD-ANTIRUG-011).
// After a restart a position is quoted, sold and anti-rug-routed through the FIRST V2 (or V3) dex
// of its chain, not the dex it was bought on, so a position bought on a second dex loses working
// exits.
//
// The sites: src/bot.ts resumeMultiChainMonitoring picks ctx.chain.dexes.find(isDexV2) (or
// isDexV3) and hands it to resumeExitMonitor, which uses it for every quote and sell; the buy row
// stores dex_name and the resume query never reads it. src/bot.ts resumeAntiRugMonitoring picks
// ctx.chain.dexes.find(d => d.dexType === trade.pool_type) the same way, and the registered
// position's dex is what the anti-rug exit sells through.
//
// Proof on the real path: a real ETH snipe on sushiswap-v2, the second V2 dex of the ETH template
// (uniswap-v2 is first). The real listener on the sushiswap factory buys through the sushiswap
// router, the real database stores dex_name "sushiswap-v2", and the running bot's exit monitor
// quotes the sushiswap router (control). The bot is then restarted on the same temp-file database
// (restartGraph) and the real resumeMultiChainMonitoring and resumeAntiRugMonitoring run. The
// uniswap-v2 router answers getAmountsOut for this token the way the real one would: it has no
// pair for it, so its getReserves call on the missing pair reverts with no data.
//
// What is measured (each from the node's call log or the bot's own registry):
//   - resume-quotes-first-v2-dex: which routers the resumed exit monitor quotes. Correct: the
//     sushiswap router. Today: the uniswap-v2 router.
//   - antirug-resume-registers-first-v2-dex: the dex of the re-registered anti-rug position.
//     Correct: sushiswap-v2. Today: uniswap-v2.
// Plus, after the first marker: with every quote reverting, the resumed monitor never evaluates
// the position at all (AUD-EXIT-003's null-quote path).
//
// Plan 24-17 Task 8: the two claims sat in one test; they are split, one claim per test, over a shared
// setup (restartedSushiPosition), so each fails RED on its own label once converted (24-02 Task 3).
//
// Plan 24-17 Task 8 (OD-44, D-37 "stored-dex"): resume, re-arm, anti-rug registration, the reorg restore,
// the buy-intent recovery and the dashboard sells resolve the DEX from the stored dex_name
// (storedPositionDex, src/exitEngine.ts); a missing or unconfigured DEX alerts loudly
// (exit.dex.unresolved) and leaves the position failed-held, never the chain's first DEX. Both claims are
// converted (correct unchanged). The D-37 data check (r9/dex-name-check.json) found 0 rows without
// dex_name, so the alert-only path applies as written; the plain case missing-dex-alerts-never-guesses
// shows it (RED under the named mutation "an unresolved DEX falls back to the first DEX of its type",
// 24-17 SUMMARY).
//
// Not proven here (code read, recorded in the finding): the dashboard force/emergency sells
// (src/api/routes/controls.ts findDex, the same first-of-type rule) and the re-arm after a failed
// dashboard sell, which keeps whatever dex the failed sell had (src/exitEngine.ts
// keepMonitoringFailedHeld).
//
// AUD-ANTIRUG-025 (a restart drops the anti-rug WebSocket subscription) is a different defect and
// is not asserted here; the test waits for the resume's own eth_unsubscribe to settle before
// teardown.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, onTestFinished } from 'vitest';
import { getAddress } from 'ethers';
import { REVERT_EMPTY } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, stepUntilTrue } from '../harness/world.ts';
import { buyAndMine, buyRow, exitQuotes, exitStateRow, listen, opEntries, opLogged, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { exitStatusOf, openDashboard, postDriven } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { LOOPBACK_DASHBOARD_ENV } from './fixtures/AUD-BUY-011-dashboard.ts';
import { must } from '../../helpers/must.ts';

const DEAD = '0x000000000000000000000000000000000000dead';
/** Runtime code for an allowlisted locker: deployed contracts on mainnet, so getCode is non-empty. */
const LOCKER_CODE = '0x608060405234801561001057600080fd5b50600436106100365760003560e01c8063';

interface RestartedPosition {
    sc: Awaited<ReturnType<typeof createScenario>>;
    tradeId: number;
    sushiRouter: string;
    uniRouter: string;
    fromLog: number;
    fromCall: number;
}

/**
 * A real snipe on sushiswap-v2 (the second V2 dex of the ETH template), armed in the running bot, then
 * the bot restarted on the same temp-file database and the real boot resume paths run
 * (resumeMultiChainMonitoring, resumeAntiRugMonitoring) for three poll intervals. The uniswap-v2 router
 * has no pair for the token: its quote reverts with no data.
 */
async function restartedSushiPosition(): Promise<RestartedPosition> {
    const { sc, tradeId, sushiRouter, uniRouter, savedState } = await armedSushiPosition();
    const { node } = sc;
    const pollMs = sc.graph.exitEngine.exitConfig.pollIntervalMs;

    // Restart on the same file, then the real boot resume paths.
    await restartGraph(sc);
    expect(exitStateRow(sc, tradeId)).toEqual(savedState);
    const fromLog = recordedLogs().length;
    const fromCall = node.callLog.length;
    const resumeErrors: unknown[] = [];
    sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]).catch((e: unknown) => resumeErrors.push(e));
    onTestFinished(() => {
        expect(resumeErrors).toEqual([]);
    });
    await stepUntil(sc.graph.bot.resumeAntiRugMonitoring([sc.ctx]));
    await stepUntilTrue(() => opLogged('exit.monitor.resumed', fromLog), { what: 'the restarted bot resuming the exit monitor' });
    // Three poll intervals: every quote the resumed monitor makes, and every request the
    // anti-rug resume queued (including the eth_unsubscribe of AUD-ANTIRUG-025), reach the node.
    await stepFor(3 * pollMs, 50);

    // Setup fact, true under the bug and a fix: the stored row names the dex.
    expect(must(buyRow(sc), 'buyRow(sc)').dex_name).toBe('sushiswap-v2');
    return { sc, tradeId, sushiRouter, uniRouter, fromLog, fromCall };
}

/** The sushiswap-v2 snipe, armed in the running bot (the control quotes the sushiswap router). */
async function armedSushiPosition(overrides: Record<string, string> = {}): Promise<{
    sc: Awaited<ReturnType<typeof createScenario>>;
    tradeId: number;
    sushiRouter: string;
    uniRouter: string;
    savedState: NonNullable<ReturnType<typeof exitStateRow>>;
}> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', dexName: 'sushiswap-v2', db: { file: createTempDbFile() }, overrides });
    const { node } = sc;
    const pollMs = sc.graph.exitEngine.exitConfig.pollIntervalMs;
    // The anti-rug allowlist lockers are deployed contracts (verifyAllowlistAtStartup reads them).
    for (const e of [...sc.ctx.chain.antiRug.allowlistV2, ...sc.ctx.chain.antiRug.allowlistV3])
        if (e.address.toLowerCase() !== DEAD) node.setCode(e.address, LOCKER_CODE);
    const v2Dexes = sc.ctx.chain.dexes.filter((d) => d.dexType === 'v2');
    expect(v2Dexes.map((d) => d.name)).toEqual(['uniswap-v2', 'sushiswap-v2']);
    const sushiRouter = getAddress(sc.dex.routerAddress);
    const uniRouter = getAddress((v2Dexes[0] as { routerAddress: string }).routerAddress);
    expect(sc.dex.name).toBe('sushiswap-v2');

    // A real snipe on the second V2 dex, armed in the running bot.
    await listen(sc);
    const { buy } = await buyAndMine(sc);
    expect(getAddress(must(buy.tx.to, 'buy.tx.to'))).toBe(sushiRouter);
    // The arming wait first: it mines any public transaction of the wallet, so a fix that
    // approves at buy time does not stall the setup of this file.
    await waitAntiRugArmed(sc);
    expect(opLogged('exit.monitor.started')).toBe(true);
    const row = must(buyRow(sc), 'buyRow(sc)');
    expect(row).toEqual(expect.objectContaining({ status: 'pending', dex_name: 'sushiswap-v2', pool_type: 'v2' }));
    // Control, before the restart: the in-process monitor quotes the dex the position was bought on.
    await stepFor(2 * pollMs, 50);
    const before = exitQuotes(sc);
    expect(before.length).toBeGreaterThanOrEqual(2);
    expect(new Set(before.map((q) => q.to))).toEqual(new Set([sushiRouter]));
    const savedState = must(exitStateRow(sc, row.id), 'exitStateRow(sc, row.id)');
    expect(savedState).toBeDefined();

    // The real uniswap-v2 router has no pair for this token: its quote reverts with no data.
    node.setRead(uniRouter, 'getAmountsOut(uint256,address[])', REVERT_EMPTY);
    return { sc, tradeId: row.id, sushiRouter, uniRouter, savedState };
}

describe('AUD-EXIT-013: after a restart a position bought on a second dex is quoted and anti-rug-routed through the first dex of its type', () => {
    it('resume-quotes-first-v2-dex: a sushiswap-v2 position resumes quoting the uniswap-v2 router', async (ctx) => {
        const { sc, sushiRouter, uniRouter, fromLog, fromCall } = await restartedSushiPosition();
        // Setup fact, true under the bug and a fix: the resumed monitor did quote.
        const after = exitQuotes(sc, fromCall);
        expect(after.length).toBeGreaterThanOrEqual(2);
        const routersQuoted = [...new Set(after.map((q) => q.to))];

        // closes-finding: AUD-EXIT-013
        fixedBug(ctx, 'AUD-EXIT-013', {
            claim: 'resume-quotes-first-v2-dex',
            correct: { routersQuoted: [sushiRouter] },
            actual: { routersQuoted },
        });
        // Counterparts of the old details (every resumed quote reverted, so no tick completed): the
        // resumed quotes answer, so no null-quote cycle and the position is evaluated on every tick; the
        // uniswap-v2 router is never asked.
        expect(opEntries('exit.poll.cycle', fromLog).length).toBeGreaterThanOrEqual(2);
        expect(
            recordedLogs()
                .slice(fromLog)
                .filter((l) => l.msg === 'Price query returned null, skipping cycle').length,
        ).toBe(0);
        expect(
            recordedLogs()
                .slice(fromLog)
                .some((l) => l.msg === 'Exit engine tick'),
        ).toBe(true);
        expect(after.some((q) => q.to === uniRouter)).toBe(false);
        expect(opEntries('exit.dex.unresolved', fromLog)).toEqual([]);
    });

    it('antirug-resume-registers-first-v2-dex: a sushiswap-v2 position is re-registered with anti-rug on uniswap-v2 after a restart', async (ctx) => {
        const { sc, tradeId } = await restartedSushiPosition();
        const found = sc.graph.registry.getRegisteredPositions('eth').filter((p) => p.tradeId === tradeId);
        expect(found).toHaveLength(1);
        const registered: [(typeof found)[number], ...typeof found] = [must(found[0], 'the re-registered position'), ...found.slice(1)];
        // closes-finding: AUD-EXIT-013
        fixedBug(ctx, 'AUD-EXIT-013', {
            claim: 'antirug-resume-registers-first-v2-dex',
            correct: { antiRugDex: 'sushiswap-v2' },
            actual: { antiRugDex: registered[0].dex.name },
        });
    });

    // Plain case (a mechanism the fix creates): a held row with NO dex_name (as a pre-schema-4 build wrote
    // them; the D-37 check found none in the real database) is never quoted, monitored, registered or sold
    // through a guessed DEX: the resume and the dashboard force-sell each log exit.dex.unresolved, the
    // position is left failed-held, and one loud alert is sent for it. RED under the named mutation "an
    // unresolved DEX falls back to the first DEX of its type" (24-17 SUMMARY).
    it('missing-dex-alerts-never-guesses: a held position with no stored DEX is alerted and left failed-held, and is not resumed, registered or sold through the first DEX', async () => {
        const { sc, tradeId } = await armedSushiPosition({ ...LOOPBACK_DASHBOARD_ENV });
        const { node } = sc;
        const pollMs = sc.graph.exitEngine.exitConfig.pollIntervalMs;
        sc.graph.db.prepare('UPDATE trades SET dex_name = NULL WHERE id = ?').run(tradeId);
        await restartGraph(sc);
        const fromLog = recordedLogs().length;
        const fromCall = node.callLog.length;
        const fromAlert = recordedAlerts().length;
        const fromSubmit = node.submitted.length;
        const resumeErrors: unknown[] = [];
        sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]).catch((e: unknown) => resumeErrors.push(e));
        onTestFinished(() => {
            expect(resumeErrors).toEqual([]);
        });
        await stepUntil(sc.graph.bot.resumeAntiRugMonitoring([sc.ctx]));
        await stepUntilTrue(() => opEntries('exit.dex.unresolved', fromLog).length >= 2, { what: 'both resume paths reporting the unresolved DEX' });
        await stepFor(3 * pollMs, 50);

        expect(
            opEntries('exit.dex.unresolved', fromLog)
                .map((o) => o.where)
                .sort(),
        ).toEqual(['resume (anti-rug)', 'resume (exit monitor)']);
        expect(sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token)).toBe(false);
        expect(exitQuotes(sc, fromCall)).toEqual([]);
        expect(sc.graph.registry.getRegisteredPositions('eth').filter((p) => p.tradeId === tradeId)).toEqual([]);
        expect(exitStatusOf(sc, tradeId)?.exit_status).toBe('exit_failed_held');

        // The dashboard force-sell refuses it too, and no second alert is sent for the same position.
        const { dash, cookie } = await openDashboard(sc);
        const reply = await postDriven(sc, dash, `/api/controls/force-sell/${tradeId}`, cookie, 'miss');
        expect(reply.status).toBe(409);
        expect(String((reply.body as { error?: string }).error)).toContain('stored DEX is missing or not configured');
        expect(opEntries('exit.dex.unresolved', fromLog).map((o) => o.where)).toContain('dashboard force-sell');
        expect(node.submitted.slice(fromSubmit)).toEqual([]);
        const alerts = recordedAlerts()
            .slice(fromAlert)
            .map((a) => a.message)
            .filter((m) => m.includes('[EXIT DEX UNRESOLVED]'));
        expect(alerts).toHaveLength(1);
        expect(alerts[0]).toContain('dex_name missing');
        expect(buyRow(sc)?.status).toBe('pending');
    });
});
