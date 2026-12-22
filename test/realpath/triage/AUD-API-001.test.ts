// test/realpath/triage/AUD-API-001.test.ts
// Phase 23 plan 23-08 Task 1 (AUDIT-02, ESC-PRE-04): AUD-API-001, the dashboard's emergency-sell
// and force-sell skip a still-held position whose exit already failed.
//
// The sites. The catch path of src/exitEngine.ts executeFullSell re-reads balanceOf and, when the
// tokens are still held, sets trades.status to 'failed' (updateTradeStatus.run('failed', ...)) and
// runs keepMonitoringFailedHeld, which stamps exit_state.exit_status 'exit_failed_held' and keeps
// the bot's own monitoring. src/api/routes/controls.ts selects positions with
// "FROM trades WHERE [id = ? AND] status = 'pending' AND action = 'buy'", so force-sell answers 404
// "Trade not found or already closed" and emergency-sell answers "No open positions to sell" for
// that position, while the bot's own restart query (getResumeExitMonitorTrades) counts it as open.
//
// Proof on the real path. A real ETH V2 snipe (the AC-01 path), bought and armed by the running
// bot. The real dashboard API (startApiServer, the real login, the real routes behind the real
// auth middleware) on a loopback port, called over node:http. The operator presses force-sell; the
// real executeFullSell sends a public approve (mined), then two private Flashbots attempts whose
// slots pass without them (empty blocks), reconciles, finds the tokens still held and goes to the
// public fallback, whose swap is refused at gas estimation with the answer a real node gives for a
// token that blocks sells (geth code 3, "execution reverted: TransferHelper: TRANSFER_FROM_FAILED",
// the router's own revert when the token's transferFrom fails). That throw reaches the catch path
// while balanceOf still reports every token. Preconditions asserted before the second press:
// trades.status 'failed', exit_state.exit_status 'exit_failed_held', the fault fired once, the
// tokens still held. Then, one test per route:
//   - force-sell-skips-failed-held: POST /api/controls/force-sell/<id> again;
//   - emergency-sell-skips-failed-held: POST /api/controls/emergency-sell.
//
// What is measured: whether the operator's sell reaches the position, i.e. a new sell of it is
// submitted. Correct: it is. A fix that selects open positions the way the bot's own recovery does
// (status 'pending' buys plus exit_status 'exit_failed_held', the finding's recommendation) reads
// "looks fixed" (D-08): the second press then sells the position, and the drive lands it. The
// route answers (404, "No open positions to sell") are asserted after the marker. For
// emergency-sell, an answer that names the skipped position also counts as reaching it (the
// recommendation's "report every position it did not sell").
//
// Phase 24 plan 24-09 (OD-64, D-23): the AUD-DB-003 fix keeps a still-held position 'pending' after
// a failed exit (the catch path no longer writes 'failed'), so both routes, which select pending
// buys, reach it. Both claims are fixedBug calls with their knownBug `correct` byte for byte; the
// precondition that read trades.status 'failed' (AUD-DB-003's detail) now asserts only that the row
// is not 'sold', true before and after that fix; each later pin of the buggy shape has its
// counterpart (the route accepts the sell, one sell is sent and lands, the tokens are gone).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { encodeResult, labelAddress, revertReason } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, createTempDbFile, restartGraph, stepUntil, type Scenario } from '../harness/world.ts';
import type { Dashboard } from './fixtures/AUD-BUY-011-dashboard.ts';
import {
    dashboardOverrides,
    exitStatusOf,
    heldPosition,
    openDashboard,
    postDriven,
    sellsSince,
    type HeldPosition,
} from './fixtures/AUD-API-001-dashboard-sell.ts';
import { ERC20, buyRow, opEntries } from './fixtures/AUD-EXIT-002-position.ts';
import { emergencyJobDriven } from './fixtures/AUD-API-004-emergency.ts';
import { must } from '../../helpers/must.ts';

/** The public fallback's swap (src/exitEngine.ts executePublicFallbackSell). */
const PUBLIC_FALLBACK_SWAP = 'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)';

interface FailedHeld {
    sc: Scenario;
    dash: Dashboard;
    cookie: string;
    pos: HeldPosition;
}

/** The wallet's token balance as the node answers it now. */
async function heldBalance(sc: Scenario): Promise<bigint> {
    const data = ERC20.encodeFunctionData('balanceOf', [sc.wallet.address]);
    const res = await stepUntil(sc.ctx.httpProvider.call({ to: sc.token, data }));
    return ERC20.decodeFunctionResult('balanceOf', res)[0] as bigint;
}

/**
 * A position driven through the real catch path by a real dashboard force-sell whose public
 * fallback swap is refused, with the tokens still held. Returns once the preconditions hold.
 */
async function failedHeldPosition(): Promise<FailedHeld> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: await dashboardOverrides() });
    const pos = await heldPosition(sc);
    const { dash, cookie } = await openDashboard(sc);
    const revert = sc.node.failNext('eth_estimateGas', {
        selector: PUBLIC_FALLBACK_SWAP,
        to: sc.dex.routerAddress,
        error: {
            code: 3,
            message: 'execution reverted: TransferHelper: TRANSFER_FROM_FAILED',
            data: revertReason('TransferHelper: TRANSFER_FROM_FAILED').revert,
        },
    });
    // The operator's first press: the sell runs, its private attempts miss their slots, and the
    // public fallback swap is refused. The route's answer to this press is not this finding's.
    const first = await postDriven(sc, dash, `/api/controls/force-sell/${pos.tradeId}`, cookie, 'miss');
    expect(first.status).not.toBe(200);

    // Preconditions: the catch path ran on a still-held position.
    expect(revert.fired).toBe(1);
    expect(opEntries('exit.private.not-landed').length).toBeGreaterThanOrEqual(1);
    expect(opEntries('exit.fallback.public.submit').length).toBe(1);
    const failedOps = opEntries('exit.full.failed');
    expect(failedOps).toHaveLength(1);
    expect((must(failedOps[0], 'failedOps[0]').err as { message?: string } | null | undefined)?.message ?? must(failedOps[0], 'failedOps[0]').err).toContain(
        'TRANSFER_FROM_FAILED',
    );
    expect(buyRow(sc)?.status).not.toBe('sold');
    expect(exitStatusOf(sc, pos.tradeId)).toEqual({ exit_status: 'exit_failed_held', exit_failure_count: 1 });
    expect(opEntries('exit.failed.held').map((o) => o.tradeId)).toEqual([pos.tradeId]);
    expect(await heldBalance(sc)).toBe(pos.bought);
    // No sell of the position ever landed (the only sells sent are the missed private attempts).
    expect(sellsSince(sc, 0).every((s) => sc.node.statusOf(s.hash) !== 'mined')).toBe(true);
    return { sc, dash, cookie, pos };
}

describe('AUD-API-001: dashboard force-sell and emergency-sell skip a still-held position whose exit failed (ESC-PRE-04)', () => {
    // Plan 24-28 slice 4 (AUD-TESTI-042): the file's first case (it carries the first scenario's module load). Measured
    // on Node 22 (2026-11-23): 3.0 to 6.0 s alone; it reached the realpath project's 15 s default under load (15.05 to
    // 15.17 s, timed out). 60 s keeps four times that.
    it(
        'force-sell-skips-failed-held: after the catch path marks the position failed while its tokens are still held, force-sell answers 404 and sends no sell',
        { timeout: 60_000 },
        async (ctx) => {
            const { sc, dash, cookie, pos } = await failedHeldPosition();
            const fromSubmit = sc.node.submitted.length;
            const reply = await postDriven(sc, dash, `/api/controls/force-sell/${pos.tradeId}`, cookie, 'land');
            const newSells = sellsSince(sc, fromSubmit);

            // closes-finding: AUD-API-001
            fixedBug(ctx, 'AUD-API-001', {
                claim: 'force-sell-skips-failed-held',
                correct: { operatorSellReachesPosition: true },
                actual: { operatorSellReachesPosition: newSells.length > 0 },
            });
            // Counterparts of the old pins (404, no send, still held): the route accepts the sell, one sell
            // of the position is sent and lands, the sale is recorded and the wallet no longer holds it.
            expect(reply).toEqual({ status: 200, body: { ok: true, tradeId: pos.tradeId, token: sc.token.toLowerCase(), chain: 'eth' } });
            expect(sc.node.submitted.length).toBe(fromSubmit + 1);
            expect(newSells.map((s) => sc.node.statusOf(s.hash))).toEqual(['mined']);
            expect(sc.graph.db.prepare("SELECT action, status, tx_hash FROM trades WHERE action != 'buy'").all()).toEqual([
                { action: 'sell', status: 'sold', tx_hash: must(newSells[0], 'newSells[0]').hash },
            ]);
            expect(buyRow(sc)?.status).toBe('sold');
            expect(await heldBalance(sc)).toBe(0n);
            expect(recordedLogs().some((l) => l.msg === 'Cleared exit timers for force sell' && l.bindings.tradeId === pos.tradeId)).toBe(true);
        },
    );

    it('emergency-sell-skips-failed-held: after the catch path marks the position failed while its tokens are still held, emergency-sell answers "No open positions to sell" and sends no sell', async (ctx) => {
        const { sc, dash, cookie, pos } = await failedHeldPosition();
        const fromSubmit = sc.node.submitted.length;
        // Plan 24-18 Task 6 (AUD-API-004): Emergency Sell All is a background job; its finished record is read.
        const { post, job } = await emergencyJobDriven(sc, dash, cookie, 'land');
        const newSells = sellsSince(sc, fromSubmit);
        const namesPosition = JSON.stringify(job).includes(`"tradeId":${pos.tradeId}`);

        // closes-finding: AUD-API-001
        fixedBug(ctx, 'AUD-API-001', {
            claim: 'emergency-sell-skips-failed-held',
            correct: { emergencySellReachesPosition: true },
            actual: { emergencySellReachesPosition: newSells.length > 0 || namesPosition },
        });
        // Counterparts of the old pins ("No open positions to sell", no send, no initiation, still
        // held): the emergency sell runs, sells the position once, and the wallet no longer holds it.
        expect(post).toEqual({ status: 200, body: expect.objectContaining({ jobId: job.jobId, reused: false, positionCount: 1, paused: true }) as unknown });
        expect(job.positions.map((p) => [p.tradeId, p.state, p.reason])).toEqual([[pos.tradeId, 'sold', null]]);
        expect(sc.node.submitted.length).toBe(fromSubmit + 1);
        expect(newSells.map((s) => sc.node.statusOf(s.hash))).toEqual(['mined']);
        expect(recordedLogs().some((l) => l.obj?.op === 'operator.emergency.job-started')).toBe(true);
        expect(await heldBalance(sc)).toBe(0n);
    });
});

// Plain correct-behavior cases of the AUD-API-001 labels and resume commit (plan 24-09 Task 7;
// OD-64, D-23). They guard what that commit builds (their RED runs are in the plan SUMMARY).
describe('AUD-API-001: the dashboard and the resume see a failed-held position as open, and only open positions', () => {
    it('failed-held-listed-open: the positions and trades routes list a still-held position whose exit failed as open, with its exit status and failure count', async () => {
        const { dash, cookie, pos } = await failedHeldPosition();
        const positions = await stepUntil(dash.request('GET', '/api/positions', { cookie }));
        expect(positions.status).toBe(200);
        const listed = (positions.body as { positions: Array<{ tradeId: number; exitStatus: string | null; exitFailureCount: number }> }).positions;
        expect(listed.map((p) => ({ tradeId: p.tradeId, exitStatus: p.exitStatus, exitFailureCount: p.exitFailureCount }))).toEqual([
            { tradeId: pos.tradeId, exitStatus: 'exit_failed_held', exitFailureCount: 1 },
        ]);
        const trades = await stepUntil(dash.request('GET', '/api/trades', { cookie }));
        expect(trades.status).toBe(200);
        const rows = (trades.body as { trades: Array<{ id: number; action: string }> }).trades;
        expect(rows.map((t) => ({ id: t.id, action: t.action }))).toEqual([{ id: pos.tradeId, action: 'open' }]);
    });

    it('sold-position-not-reclosed-at-resume: a restart while a sold position after a failed exit still has its exit_state row does not resume it or record a second close', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
        const gone = labelAddress('realpath.plan-24-09.sold-after-failed-exit').toLowerCase();
        sc.node.setRead(gone, 'balanceOf(address)', encodeResult(['uint256'], [0n]));
        // A position sold after a failed exit, restarted before the sell was final at the
        // confirmation depth: its buy row reads 'sold', its sell row records the sale, and its
        // exit_state row is still there, stamped exit_failed_held by the earlier failed exit.
        const nowSec = Math.floor(Date.now() / 1000);
        const buyId = Number(
            sc.graph.db
                .prepare(
                    `INSERT INTO trades (token, chain, action, tx_hash, block, timestamp, amount_in, amount_out, gas_cost, price_at_action, status, pool_type, fee_tier, dex_name)
                     VALUES (?, 'eth', 'buy', ?, NULL, ?, '10000000000000000', NULL, NULL, NULL, 'sold', 'v2', NULL, ?)`,
                )
                .run(gone, `0x${'c3'.repeat(32)}`, nowSec - 600, sc.dex.name).lastInsertRowid,
        );
        sc.graph.db
            .prepare(
                `INSERT INTO trades (token, chain, action, tx_hash, block, timestamp, amount_in, amount_out, gas_cost, price_at_action, status, pool_type, fee_tier, dex_name)
                 VALUES (?, 'eth', 'sell', ?, NULL, ?, '1000000', '9000000000000000', '100000000000000', NULL, 'sold', 'v2', NULL, ?)`,
            )
            .run(gone, `0x${'d4'.repeat(32)}`, nowSec - 60, sc.dex.name);
        sc.graph.db
            .prepare(
                `INSERT INTO exit_state (trade_id, entry_price, high_water_mark, trailing_activated, partial_tiers_completed, original_token_amount, urgency_start_ts, volatility_samples, exit_failure_count, exit_status)
                 VALUES (?, 1, 1, 0, '[]', '1000000', ?, '[]', 1, 'exit_failed_held')`,
            )
            .run(buyId, Date.now() - 600_000);
        const tradesBefore = sc.graph.db.prepare('SELECT * FROM trades ORDER BY id').all();

        await restartGraph(sc);
        const fromAlert = recordedAlerts().length;
        await stepUntil(sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]));

        // Not resumed, nothing re-closed: the trades rows are unchanged, no zero-balance close, no alert.
        expect((sc.graph.dbModule.getResumeExitMonitorTrades.all() as Array<{ id: number }>).map((r) => r.id)).toEqual([]);
        expect(sc.graph.db.prepare('SELECT * FROM trades ORDER BY id').all()).toEqual(tradesBefore);
        expect(opEntries('resume.closed-zero-balance')).toEqual([]);
        expect(
            recordedAlerts()
                .slice(fromAlert)
                .filter((a) => a.message.includes('zero balance at resume')),
        ).toEqual([]);
        // The close itself refuses a position that is not open.
        expect(() => sc.graph.dbModule.closeZeroBalancePosition(buyId)).toThrow(/not an open position/);
        expect(sc.graph.db.prepare('SELECT * FROM trades ORDER BY id').all()).toEqual(tradesBefore);
    });
});
