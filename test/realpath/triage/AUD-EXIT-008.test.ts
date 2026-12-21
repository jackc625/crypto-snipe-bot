// test/realpath/triage/AUD-EXIT-008.test.ts
// Phase 23 plan 23-08 Task 1 (AUDIT-02): AUD-EXIT-008, the dashboard's force-sell and
// emergency-sell are sent as a routine exit, so once a position's routine retries are paused the
// operator cannot sell it from the dashboard, although the pause alert tells the operator to act
// manually.
//
// The sites. src/api/routes/controls.ts force-sell calls executeFullSell with reason
// 'urgency-market-sell' (emergency-sell does the same). src/exitEngine.ts executeFullSell returns
// false before the sell lock for any non-anti-rug reason while isRoutinePaused(chain, token) is
// true (op exit.routine.paused-skip). keepMonitoringFailedHeld sets that pause once the stored
// exit_failure_count reaches EXIT_ROUTINE_MAX_FAILURES (op exit.failed.held.routine-paused, alert
// "...resume manually"). The route reports any false as HTTP 409 "Sell already in progress for this
// position". Nothing in the code lifts the pause except a genuine close.
//
// Proof on the real path, on a row that stays 'pending' so force-sell's query finds it (review
// concern Codex 23-08 HIGH: the catch path sets trades.status 'failed' and the route then answers
// 404 before the pause gate, which is AUD-API-001's own proof). EXIT_ROUTINE_MAX_FAILURES=1 through
// the createScenario overrides. A real ETH V2 snipe, bought and armed. Another wallet dumps 30
// percent of the pool's tokens (a real router swap with the pair's own events), and the real poll
// loop fires the stop-loss. The bot approves (mined) and sends its private sell; in the block that
// includes the sell, another holder of the token also transfers some tokens to the bot's wallet (a
// real signed ERC-20 transfer, as an airdrop or a dusting transfer would). So the sell reports
// success but balanceOf after it stays above dust, and executeFullSell runs keepMonitoringFailedHeld
// on its success path, which leaves trades.status 'pending'. With the ceiling at 1 the routine
// retries pause. Preconditions asserted before the request: trades.status 'pending', the real
// exported isRoutinePaused is true, exit.failed.held.routine-paused is logged for the trade.
//
// Then the operator presses a dashboard sell (real login, real route behind the real auth
// middleware, over node:http), once per route, because both routes pass the routine reason and a
// fix in one route leaves the other refused (review CR-05):
//   - operator-sell-refused-while-routine-paused: force-sell (POST /api/controls/force-sell/:id).
//   - operator-emergency-sell-refused-while-routine-paused: emergency-sell (POST
//     /api/controls/emergency-sell, every open position; this one position is the only one).
// Correct: the operator's sell runs (a new sell of the position is submitted). Today: force-sell
// answers HTTP 409 "Sell already in progress for this position", emergency-sell answers ok false
// with one failure, each logs exit.routine.paused-skip for the operator's reason, and no new sell is
// sent. Those parts are asserted after each marker. A fix that lets operator sells bypass the
// routine pause (the recommendation, card EXIT-07) reads "looks fixed" (D-08) in both claims: the
// sell runs and the drive lands it. A fix that gives only force-sell an operator reason flips the
// force-sell claim and leaves the emergency-sell claim recorded (in-memory mutants, review CR-05).
//
// Plan 24-27 (AUD-EXIT-036, WR-11) changed the setup only: a landed sale that leaves the position held is
// no longer a failed exit, so the pause is now reached by a routine stop-loss exit whose private sells miss
// and whose public fallback swap is refused (a counted exit-error on a position held whole). The claims and
// their correct values are unchanged.
//
// Phase 24 plan 24-18 Task 4 (OD-41, D-47) fixed it: force-sell sends reason 'operator-sell' and
// emergency-sell 'operator-emergency'; executeFullSell skips neither for the routine pause (both still take
// the per-token sell lock and the wallet nonce lock, with routine settings at this commit). A sell that does
// not run reports executeFullSell's real reason (its FullSellReport). Both claims are fixedBug; a plain case
// pins the reason for a sell lock held by another exit, in both routes.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { revertReason } from '../harness/chain.ts';
import { createScenario, type Scenario } from '../harness/world.ts';
import { driveChain, exitStatusOf, heldPosition, openDashboard, postDriven, sellsSince } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { emergencyJobDriven } from './fixtures/AUD-API-004-emergency.ts';
import { LOOPBACK_DASHBOARD_ENV } from './fixtures/AUD-BUY-011-dashboard.ts';
import { buyRow, opEntries } from './fixtures/AUD-EXIT-002-position.ts';
import { foreignTrade } from './fixtures/AUD-EXIT-001-sell-path.ts';

const PUBLIC_FALLBACK_SWAP = 'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)';

/**
 * The shared setup of both claims (see the header): a held position whose routine retries are
 * paused while its buy row stays 'pending'. Every precondition is asserted here, before any request.
 */
async function pausedPosition(): Promise<{ sc: Scenario; tradeId: number }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV, EXIT_ROUTINE_MAX_FAILURES: '1' } });
    const { node } = sc;
    const pos = await heldPosition(sc);

    // The routine stop-loss exit: its private sells miss and its public fallback swap is refused, a counted
    // failed exit on a position still held whole (plan 24-27 AUD-EXIT-036: a landed sale that left tokens no
    // longer counts, so the pause is reached this way).
    const fromSubmit = node.submitted.length;
    const revert = node.failNext('eth_estimateGas', {
        selector: PUBLIC_FALLBACK_SWAP,
        to: sc.dex.routerAddress,
        error: {
            code: 3,
            message: 'execution reverted: TransferHelper: TRANSFER_FROM_FAILED',
            data: revertReason('TransferHelper: TRANSFER_FROM_FAILED').revert,
        },
    });
    await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
    await driveChain(sc, { mode: 'miss', until: () => opEntries('exit.failed.held.routine-paused').length > 0, what: 'the routine retries pausing' });
    expect(revert.fired).toBe(1);
    expect(sellsSince(sc, fromSubmit).every((s) => node.statusOf(s.hash) !== 'mined')).toBe(true);

    // Preconditions, asserted before the request: the row is still 'pending' and the pause is on.
    expect(opEntries('exit.trigger.stop-loss').length).toBeGreaterThanOrEqual(1);
    expect(buyRow(sc)?.status).toBe('pending');
    expect(sc.graph.exitEngine.isRoutinePaused('eth', sc.token)).toBe(true);
    expect(opEntries('exit.failed.held.routine-paused').map((o) => [o.tradeId, o.reason, o.failureCount])).toEqual([[pos.tradeId, 'stop-loss', 1]]);
    expect(exitStatusOf(sc, pos.tradeId)).toEqual({ exit_status: 'exit_failed_held', exit_failure_count: 1 });
    expect(recordedAlerts().some((a) => String(a.message).includes('[EXIT ROUTINE PAUSED]') && String(a.message).includes('resume manually'))).toBe(true);
    return { sc, tradeId: pos.tradeId };
}

describe('AUD-EXIT-008: dashboard sells are refused once routine retries are paused', () => {
    it('operator-sell-refused-while-routine-paused: after the routine retries of a still-held position pause, the dashboard force-sell answers 409 and sends no sell', async (ctx) => {
        const { sc, tradeId } = await pausedPosition();
        const { node } = sc;

        // The operator presses force-sell.
        const { dash, cookie } = await openDashboard(sc);
        const fromRequest = node.submitted.length;
        const fromLog = recordedLogs().length;
        const reply = await postDriven(sc, dash, `/api/controls/force-sell/${tradeId}`, cookie, 'land');
        const newSells = sellsSince(sc, fromRequest);

        // closes-finding: AUD-EXIT-008
        fixedBug(ctx, 'AUD-EXIT-008', {
            claim: 'operator-sell-refused-while-routine-paused',
            correct: { operatorSellRuns: true },
            actual: { operatorSellRuns: newSells.length > 0 },
        });
        // The operator sell ran under its own reason, was not skipped by the pause, and landed.
        expect(reply).toEqual({ status: 200, body: expect.objectContaining({ ok: true, tradeId }) });
        expect(opEntries('exit.routine.paused-skip', fromLog)).toEqual([]);
        expect(opEntries('exit.full.submitted', fromLog).map((o) => o.reason)).toContain('operator-sell');
        expect(buyRow(sc)?.status).toBe('sold');
    });

    it('operator-emergency-sell-refused-while-routine-paused: after the routine retries of a still-held position pause, the dashboard emergency-sell reports a failure and sends no sell', async (ctx) => {
        const { sc, tradeId } = await pausedPosition();
        const { node } = sc;

        // The operator presses emergency-sell.
        const { dash, cookie } = await openDashboard(sc);
        const fromRequest = node.submitted.length;
        const fromLog = recordedLogs().length;
        // Plan 24-18 Task 6 (AUD-API-004): Emergency Sell All is a background job; its finished record is read.
        const { post, job } = await emergencyJobDriven(sc, dash, cookie, 'land');
        const newSells = sellsSince(sc, fromRequest);

        // closes-finding: AUD-EXIT-008
        fixedBug(ctx, 'AUD-EXIT-008', {
            claim: 'operator-emergency-sell-refused-while-routine-paused',
            correct: { operatorSellRuns: true },
            actual: { operatorSellRuns: newSells.length > 0 },
        });
        // The emergency sell ran under its own reason, was not skipped by the pause, and landed.
        expect(post.status).toBe(200);
        expect(job.positions.map((p) => [p.tradeId, p.state])).toEqual([[tradeId, 'sold']]);
        expect(opEntries('exit.routine.paused-skip', fromLog)).toEqual([]);
        expect(opEntries('exit.full.submitted', fromLog).map((o) => o.reason)).toContain('operator-emergency');
        expect(buyRow(sc)?.status).toBe('sold');
    });

    it('a dashboard sell that does not run names the real reason: the sell lock held by another exit', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
        const { node } = sc;
        const pos = await heldPosition(sc);
        // Another exit of the token holds its sell lock (a stop-loss exit in flight).
        expect(sc.graph.exitManager.tryAcquireSellLock('eth', sc.token, { holder: 'stop-loss' }) !== null).toBe(true);
        try {
            const { dash, cookie } = await openDashboard(sc);
            const fromRequest = node.submitted.length;
            const fromLog = recordedLogs().length;
            const reply = await postDriven(sc, dash, `/api/controls/force-sell/${pos.tradeId}`, cookie, 'land');
            const why = 'sell lock held by the stop-loss exit';
            expect(reply).toEqual({ status: 409, body: { error: `Force sell did not sell the position: ${why}`, reason: why, closed: false } });
            expect(opEntries('operator.sell.not-sold', fromLog).map((o) => o.reason)).toEqual([why]);
            expect(opEntries('exit.sell-lock.held', fromLog).map((o) => [o.reason, o.holder])).toEqual([['operator-sell', 'stop-loss']]);
            expect(node.submitted.slice(fromRequest)).toEqual([]);

            // Emergency Sell All reports the same reason for the position.
            const em = await emergencyJobDriven(sc, dash, cookie, 'land');
            expect(em.post.status).toBe(200);
            expect(em.job.positions.map((p) => [p.tradeId, p.state, p.reason])).toEqual([[pos.tradeId, 'failed-held', why]]);
        } finally {
            sc.graph.exitManager.releaseSellLock('eth', sc.token);
        }
        expect(buyRow(sc)?.status).toBe('pending');
    });
});
