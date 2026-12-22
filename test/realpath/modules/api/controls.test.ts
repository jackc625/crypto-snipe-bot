// test/realpath/modules/api/controls.test.ts
// Phase 28 plan 28-23 (TEST-06, D-07, D-08; AUD-TESTI-007): the dashboard's Force Sell and Emergency Sell All
// (src/api/routes/controls.ts) on the real dashboard server, with the real position statements, the real
// executeFullSell, the real database and the fake chain. Rewritten from test/integration/api/controls.test.ts, which
// stubbed the position SQL by substring, mocked executeFullSell and accepted any DEX object, so a route that skipped a
// still-held failed position or sold through the first DEX of its type passed it.
//
// AUD-TESTI-007: the position is bought on sushiswap-v2, the second V2 DEX of the ETH template (uniswap-v2 is first),
// and its first sell fails with the tokens still held (a force sell whose public fallback swap the node refuses, as
// test/realpath/triage/AUD-API-001.test.ts makes it), so exit_state reads exit_failed_held. Then the operator's
// Force Sell, or Emergency Sell All with a second pending row on a chain this bot does not run, sells it: one sell,
// signed to the sushiswap-v2 router, with the operator's own (non-routine) reason, landed and recorded.
// Observed: the routes' answers, the job record, the signed transactions the node received, the trade and
// exit_state rows, the pause row and the bot's log.
//
// The other old cases are pinned by test/realpath/characterization/controlRoutes.test.ts and the triage files named
// in 28-PRUNE-LIST.md (D-09).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { getAddress } from 'ethers';
import { recordedLogs } from '../../harness/capture.ts';
import { revertReason } from '../../harness/chain.ts';
import { createScenario, type Scenario } from '../../harness/world.ts';
import { exitStatusOf, heldPosition, openDashboard, postDriven, sellsSince, type HeldPosition } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { emergencyJobDriven, senderOf } from '../../triage/fixtures/AUD-API-004-emergency.ts';
import { secondPendingRow } from '../../triage/fixtures/AUD-API-019-job.ts';
import { LOOPBACK_DASHBOARD_ENV, type Dashboard } from '../../triage/fixtures/AUD-BUY-011-dashboard.ts';
import { buyRow, opEntries } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';

// A real snipe, a failed sell and a landed sell, plus the cold import of the bot graph.
const CONTROLS_TEST_TIMEOUT_MS = 120_000;

/** The public fallback's swap (src/exit/fullSell.steps.fallback.ts). */
const PUBLIC_FALLBACK_SWAP = 'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)';

interface FailedHeld {
    sc: Scenario;
    dash: Dashboard;
    cookie: string;
    pos: HeldPosition;
    sushiRouter: string;
}

/**
 * A position bought on sushiswap-v2 whose first sell failed with its tokens still held: a dashboard force sell whose
 * private attempts miss their slots and whose public fallback swap the node refuses at gas estimation.
 */
async function failedHeldOnSecondDex(): Promise<FailedHeld> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', dexName: 'sushiswap-v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
    const v2Dexes = sc.ctx.chain.dexes.filter((d) => d.dexType === 'v2').map((d) => d.name);
    expect(v2Dexes).toEqual(['uniswap-v2', 'sushiswap-v2']);
    const sushiRouter = getAddress(sc.dex.routerAddress);
    const pos = await heldPosition(sc);
    expect(must(buyRow(sc), 'the buy row').dex_name).toBe('sushiswap-v2');
    const { dash, cookie } = await openDashboard(sc);
    const refused = sc.node.failNext('eth_estimateGas', {
        selector: PUBLIC_FALLBACK_SWAP,
        to: sc.dex.routerAddress,
        error: {
            code: 3,
            message: 'execution reverted: TransferHelper: TRANSFER_FROM_FAILED',
            data: revertReason('TransferHelper: TRANSFER_FROM_FAILED').revert,
        },
    });
    const first = await postDriven(sc, dash, `/api/controls/force-sell/${pos.tradeId}`, cookie, 'miss');
    expect(first.status).not.toBe(200);
    expect(refused.fired).toBe(1);
    expect(exitStatusOf(sc, pos.tradeId)).toEqual({ exit_status: 'exit_failed_held', exit_failure_count: 1 });
    expect(buyRow(sc)?.status).toBe('pending');
    // Nothing of the position was sold: every sell sent so far missed its slot.
    expect(sellsSince(sc, 0).every((s) => sc.node.statusOf(s.hash) !== 'mined')).toBe(true);
    return { sc, dash, cookie, pos, sushiRouter };
}

/** The bot wallet's transactions the node received at or after `from`. */
function walletSubmissions(sc: Scenario, from: number): Array<{ to: string; hash: string }> {
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.submitted
        .slice(from)
        .filter((s) => senderOf(s) === wallet)
        .map((s) => ({ to: getAddress(must(s.tx.to, 'the transaction target')), hash: s.hash }));
}

describe('the dashboard control routes on the real path', () => {
    it(
        'AUD-TESTI-007: Force Sell sells a still-held failed position bought on the second V2 DEX through that DEX’s router, with the operator reason, and closes it',
        { timeout: CONTROLS_TEST_TIMEOUT_MS },
        async () => {
            const { sc, dash, cookie, pos, sushiRouter } = await failedHeldOnSecondDex();
            const fromSubmit = sc.node.submitted.length;
            const fromLog = recordedLogs().length;
            const reply = await postDriven(sc, dash, `/api/controls/force-sell/${pos.tradeId}`, cookie, 'land');

            expect(reply).toEqual({ status: 200, body: { ok: true, tradeId: pos.tradeId, token: sc.token.toLowerCase(), chain: 'eth' } });
            // One sell, signed to the sushiswap-v2 router (never the uniswap-v2 one), landed.
            const sent = walletSubmissions(sc, fromSubmit);
            expect(sent.map((s) => s.to)).toEqual([sushiRouter]);
            expect(sent.map((s) => sc.node.statusOf(s.hash))).toEqual(['mined']);
            expect(opEntries('exit.full.submitted', fromLog).map((o) => o.reason)).toEqual(['operator-sell']);
            expect(
                recordedLogs()
                    .slice(fromLog)
                    .some((l) => l.msg === 'Cleared exit timers for force sell' && l.bindings.tradeId === pos.tradeId),
            ).toBe(true);
            expect(sc.graph.db.prepare("SELECT action, status, tx_hash FROM trades WHERE action != 'buy'").all()).toEqual([
                { action: 'sell', status: 'sold', tx_hash: must(sent[0], 'the sell').hash },
            ]);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );

    it(
        'AUD-TESTI-007: Emergency Sell All, with the pause set first, sells the still-held failed position through its own DEX with the emergency reason, and skips a position of a chain this bot does not run',
        { timeout: CONTROLS_TEST_TIMEOUT_MS },
        async () => {
            const { sc, dash, cookie, pos, sushiRouter } = await failedHeldOnSecondDex();
            // A second pending buy row, on a chain this bot has no context for.
            const otherChain = secondPendingRow(sc, pos.tradeId);
            sc.graph.db.prepare("UPDATE trades SET chain = 'bsc' WHERE id = ?").run(otherChain);
            const fromSubmit = sc.node.submitted.length;
            const fromLog = recordedLogs().length;
            const { post, job } = await emergencyJobDriven(sc, dash, cookie, 'land');

            expect(post).toMatchObject({ status: 200, body: { jobId: job.jobId, reused: false, positionCount: 2, paused: true } });
            expect(job.positions.map((p) => [p.tradeId, p.state, p.reason])).toEqual([
                [pos.tradeId, 'sold', null],
                [otherChain, 'skipped', 'chain not available'],
            ]);
            const sent = walletSubmissions(sc, fromSubmit);
            expect(sent.map((s) => s.to)).toEqual([sushiRouter]);
            expect(sent.map((s) => sc.node.statusOf(s.hash))).toEqual(['mined']);
            const submitted = opEntries('exit.full.submitted', fromLog);
            expect(submitted.map((o) => o.reason)).toEqual(['operator-emergency']);
            // The pause row was written before any position was selected.
            expect(sc.graph.db.prepare('SELECT paused, paused_by FROM pause_state WHERE id = 1').get()).toEqual({ paused: 1, paused_by: 'emergency-sell' });
            const lines = recordedLogs().slice(fromLog);
            const pausedAt = lines.findIndex((l) => l.msg === 'Emergency Sell All: buying paused before any position is selected');
            const submittedAt = lines.findIndex((l) => l.obj?.op === 'exit.full.submitted');
            expect(pausedAt).toBeGreaterThanOrEqual(0);
            expect(pausedAt).toBeLessThan(submittedAt);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );

    it(
        'Emergency Sell All with no open position sets the pause and answers a job that is finished with no position',
        { timeout: CONTROLS_TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
            const { dash, cookie } = await openDashboard(sc);
            const { post, job } = await emergencyJobDriven(sc, dash, cookie, 'land');
            expect(post).toMatchObject({ status: 200, body: { jobId: job.jobId, reused: false, positionCount: 0, paused: true } });
            expect(job).toMatchObject({ status: 'finished', positions: [] });
            expect(sc.graph.db.prepare('SELECT paused, paused_by FROM pause_state WHERE id = 1').get()).toEqual({ paused: 1, paused_by: 'emergency-sell' });
            expect(sc.node.submitted).toEqual([]);
        },
    );
});
