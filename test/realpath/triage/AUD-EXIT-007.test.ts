// test/realpath/triage/AUD-EXIT-007.test.ts
// Phase 23 plan 23-08 Task 1 (AUDIT-02): AUD-EXIT-007, exits that end with nowhere to go return
// false without marking the position failed-held or re-arming its poll timer, after the anti-rug
// and dashboard callers already cleared that timer.
//
// The sites (src/exitEngine.ts executeFullSell, at the finding). A V3 position whose private
// escalation did not land logged exit.fallback.unsupported-dex, alerted "Position stays held +
// monitored", and returned false. A dex that is neither V3-with-a-fee-tier nor V2 logged "Unknown DEX
// type for sell" and returned false. Neither ran keepMonitoringFailedHeld, the path that persisted
// exit_failed_held and re-armed the poll timer. Their callers clear the token's timers first:
// src/api/routes/controls.ts force-sell and emergency-sell, and src/anti-rug/exitTrigger.ts. So the
// position stayed held with no routine poll at all.
//
// Phase 24 plan 24-17 Task 5 (OD-40, D-35; D-57 and D-58 for the takeover cancel, OD-17, OD-54): every
// full-sell outcome that does not close the position goes through one handleNonClosingExit: the
// balance re-read, the position kept pending and re-armed, and, for a failed exit, exit_failed_held,
// the failure counted, one truthful alert per reason per streak and the routine pause at
// EXIT_ROUTINE_MAX_FAILURES. The enumerated no-signature outcomes and the takeover cancel are not failed
// exits. V3 gains a public fallback: one SwapRouter02 exactInputSingle whose amountOutMinimum is
// floorFromQuote(a fresh QuoterV2 quote of the held amount, the reason's slippage), refused
// (exit.sell.no-floor) when that quote fails or the floor would be 0.
//
// Proof on the real path. A real ETH Uniswap V3 (or V2) snipe, bought and armed by the running bot;
// the real dashboard API (startApiServer, the real login, the real routes behind the real auth
// middleware) on a loopback port, over node:http; the real anti-rug detector and dispatch.
//   - v3-private-not-landed-leaves-no-poll: the operator presses force-sell. The private Flashbots
//     attempts pass without landing (empty blocks); the V3 public fallback asks the QuoterV2 for its
//     fresh quote, and the node fails that call (fixtures below: every token-to-WETH quote other than
//     the price probe's reverts once the private escalation has ended), so the fallback is refused for
//     want of a floor and the position must stay held and polled.
//   - unknown-dex-leaves-no-poll: the stored buy row's fee_tier is set to NULL before the press, so
//     force-sell hands executeFullSell the chain's V3 dex with no fee tier. No code in src/ or scripts/
//     writes a V3 trade row without a fee tier today, so this proves what the branch does when reached.
//   - emergency-sell-v3-not-landed-leaves-no-poll: the dashboard's emergency-sell, the same miss and
//     the same refused fallback.
//   - antirug-v3-not-landed-leaves-no-poll: a real V3 rug on a live anti-rug position (the deployer
//     pulls 99.9 percent of the pool's liquidity through the real position manager (95 percent until
//     plan 24-19 Task 7: since AUD-ANTIRUG-006's fix a 95 percent pull leaves the held tokens about
//     96 percent of their value, and signal 3 trips only below half),
//     fixtures/AUD-EXIT-014-rug.ts pullV3Liquidity); the real detector's confirm gate passes and the real
//     triggerAntiRugExit clears the timers and runs executeFullSell(..., 'anti-rug'); the private
//     attempt misses and the fallback is refused the same way.
// Each converted claim asserts, before its marker, only facts that hold with and without the fix (the
// private attempts missed, nothing public was sent, the buy row is pending); the path-specific pins
// follow the marker as counterparts of the old ones: exit.fallback.unsupported-dex -> exit.sell.no-floor
// (stage v3-public-fallback) and the handleNonClosingExit alert; exit_status null / count 0 ->
// exit_failed_held / count 1 (the private sends were signed, so the attempt counts once, case (b));
// no exit.failed.held -> one, naming its reason.
//
// The fallback's quote fault is a read handler (node.setRead), not FakeNode.failNext: with the fix
// reversed there is no fallback quote, so a failNext would never fire and fail the test's teardown
// (assertAllFaultsFired), an unlabelled failure the R2 proof refuses (AC-09).
//
// Added by 24-17 Task 5: claim v3-public-fallback-sells-with-floor (labelled, RED at the fix's parent:
// no V3 fallback) and plain cases whose REDs under named mutations are in the 24-17 SUMMARY:
//   - no-public-v3-sell-without-floor ("the V3 fallback sends with amountOutMinimum 0 when its quote fails");
//   - yielded-partial-records-no-failure ("the yielded partial sell calls handleNonClosingExit with
//     countsAsFailure true");
//   - presign-throw-counted-and-pauses ("pre-sign catch passes countsAsFailure false", "paused refusal
//     re-counts");
//   - unknown-dex-alerts-once-per-streak ("alert on every non-closing poll").
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256, Transaction, getAddress } from 'ethers';
import { REVERT_EMPTY, encodeResult, harnessState } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue, v2AmountOut, v3AmountOut, type Scenario } from '../harness/world.ts';
import { driveChain, exitStatusOf, heldPosition, openDashboard, postDriven, sellsSince, stepUntilOrFor } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { emergencyJobDriven } from './fixtures/AUD-API-004-emergency.ts';
import { LOOPBACK_DASHBOARD_ENV } from './fixtures/AUD-BUY-011-dashboard.ts';
import { buyRow, exitStateRow, opEntries, opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { decodeSellRaw, foreignTrade, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { pullLiquidity, pullV3Liquidity } from './fixtures/AUD-EXIT-014-rug.ts';
import { graphWithNonceLock } from './fixtures/AUD-TX-002-lock.ts';
import { must } from '../../helpers/must.ts';

/** The anti-rug exit-fired broadcasts for `tradeId` since broadcast index `from`. */
function exitFiredSince(from: number, tradeId: number): Array<{ success?: boolean }> {
    return harnessState()
        .broadcasts.slice(from)
        .filter((b) => b.type === 'antirug_state_update')
        .map((b) => b.data as { tradeId: number; state: string; success?: boolean })
        .filter((d) => d.state === 'exit-fired' && d.tradeId === tradeId);
}

/** The price probe the position's monitor stored with its entry (D-30). */
function storedProbe(sc: Scenario, tradeId: number): bigint {
    const stored = exitStateRow(sc, tradeId)?.probe_amount_raw;
    if (!stored) throw new Error('storedProbe: the position has no stored price probe');
    return BigInt(stored);
}

/**
 * The V3 public fallback's fresh quote fails: while `failing()` holds, the QuoterV2 answers every
 * token-to-WETH quoteExactInputSingle other than the price probe's with a revert (no data). Every
 * other answer is the scenario's own quote on its current reserves.
 */
function failV3QuoteWhile(sc: Scenario, tradeId: number, failing: () => boolean): { failed: number } {
    const counter = { failed: 0 };
    const { node, reserves } = sc;
    const token = sc.token.toLowerCase();
    const weth = sc.weth.toLowerCase();
    const probe = storedProbe(sc, tradeId);
    const fee = must(sc.feeTier, 'sc.feeTier');
    if (sc.dex.dexType !== 'v3') throw new Error('failV3QuoteWhile: a V3 scenario is required');
    node.setRead(sc.dex.quoterAddress, 'quoteExactInputSingle((address,address,uint256,uint24,uint160))', ({ args }) => {
        const [tokenIn, tokenOut, amountIn, qFee] = args[0] as unknown as [string, string, bigint, bigint, bigint];
        if (Number(qFee) !== fee) return REVERT_EMPTY;
        const tin = tokenIn.toLowerCase();
        const tout = tokenOut.toLowerCase();
        let out: bigint;
        if (tin === token && tout === weth) {
            if (amountIn !== probe && failing()) {
                counter.failed++;
                return REVERT_EMPTY;
            }
            out = v3AmountOut(amountIn, reserves.token, reserves.weth, fee);
        } else if (tin === weth && tout === token) out = v3AmountOut(amountIn, reserves.weth, reserves.token, fee);
        else return REVERT_EMPTY;
        return encodeResult(['uint256', 'uint160', 'uint32', 'uint256'], [out, 0n, 1, 80_000n]);
    });
    return counter;
}

/** The wallet's sells through the sell router since `fromSubmit`, by route. */
function sellsByRoute(sc: Scenario, fromSubmit: number, route: 'bundle' | 'public'): ReturnType<typeof sellsSince> {
    return sellsSince(sc, fromSubmit).filter((s) => s.route === route);
}

/**
 * Run fake time in 1 s steps until `until()` holds, mining a block every 12 s that includes the wallet's
 * waiting public transactions (so the chain advances and every inclusion re-check reaches its depth).
 * Bounded: fails if `until()` does not hold within `maxMs` of fake time.
 */
async function runChain(sc: Scenario, until: () => boolean, maxMs: number, what: string): Promise<void> {
    const wallet = sc.wallet.address.toLowerCase();
    const end = Date.now() + maxMs;
    let lastBlock = Date.now();
    while (!until()) {
        if (Date.now() >= end) throw new Error(`${what} did not happen within ${maxMs} ms of fake time`);
        await stepFor(1_000, 1_000);
        if (Date.now() - lastBlock >= 12_000) {
            const pending = sc.node.submitted
                .filter((s) => s.route === 'public' && s.status === 'accepted' && s.tx.from?.toLowerCase() === wallet)
                .map((s) => s.hash);
            sc.node.mine({ include: pending });
            lastBlock = Date.now();
        }
    }
}

/** The alerts sent since alert index `from`, as text. */
function alertsSince(from: number): string[] {
    return recordedAlerts()
        .slice(from)
        .map((a) => a.message);
}

/** The level of every log line of `op` since log index `from`. */
function opLevels(op: string, from = 0): string[] {
    return recordedLogs()
        .slice(from)
        .filter((l) => l.obj?.op === op)
        .map((l) => l.level);
}

describe('AUD-EXIT-007: exits with nowhere to go leave a held position with no poll timer', () => {
    it('v3-private-not-landed-leaves-no-poll: a dashboard force-sell of a V3 position whose private sell does not land and whose public fallback has no floor keeps the position polled', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
        const pos = await heldPosition(sc);
        expect(sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token)).toBe(true);
        const { dash, cookie } = await openDashboard(sc);
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;
        const fromAlert = recordedAlerts().length;
        failV3QuoteWhile(sc, pos.tradeId, () => opLogged('exit.private.not-landed', fromLog));
        const reply = await postDriven(sc, dash, `/api/controls/force-sell/${pos.tradeId}`, cookie, 'miss');

        // The private attempts were sent and none landed; nothing public was sent; the row is pending.
        const privateSells = sellsByRoute(sc, fromSubmit, 'bundle');
        expect(privateSells.length).toBeGreaterThanOrEqual(1);
        expect(privateSells.every((s) => sc.node.statusOf(s.hash) !== 'mined')).toBe(true);
        expect(sellsByRoute(sc, fromSubmit, 'public')).toEqual([]);
        expect(opEntries('exit.private.not-landed', fromLog)).toHaveLength(1);
        expect(buyRow(sc)?.status).toBe('pending');
        const timer = sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token);

        // closes-finding: AUD-EXIT-007
        fixedBug(ctx, 'AUD-EXIT-007', {
            claim: 'v3-private-not-landed-leaves-no-poll',
            correct: { stillPolled: true },
            actual: { stillPolled: timer },
        });
        // Counterparts of the old pins: the fallback was refused for want of a floor (was
        // exit.fallback.unsupported-dex); the failed exit is recorded once (was exit_status null, count 0,
        // no exit.failed.held); the alert names the refused fallback (was "[EXIT FALLBACK UNAVAILABLE] ...
        // stays held + monitored", which was not true).
        expect(opEntries('exit.sell.no-floor', fromLog).map((o) => [o.reason, o.stage])).toEqual([['operator-sell', 'v3-public-fallback']]);
        expect(opEntries('exit.fallback.unsupported-dex', fromLog)).toEqual([]);
        expect(exitStatusOf(sc, pos.tradeId)).toEqual({ exit_status: 'exit_failed_held', exit_failure_count: 1 });
        expect(opEntries('exit.failed.held', fromLog).map((o) => o.why)).toEqual(['v3-fallback-no-floor']);
        expect(alertsSince(fromAlert).filter((m) => m.includes('public fallback not sent') && m.toLowerCase().includes(sc.token.toLowerCase()))).toHaveLength(
            1,
        );
        // Plan 24-18 Task 4 (AUD-EXIT-008, D-47): the reply names the real reason (was 409 "Sell already in progress").
        expect(reply).toEqual({
            status: 409,
            body: {
                error: expect.stringMatching(/^Force sell did not sell the position: v3-fallback-no-floor/) as unknown,
                reason: expect.stringMatching(/^v3-fallback-no-floor/) as unknown,
                closed: false,
            },
        });
    });

    it('unknown-dex-leaves-no-poll: a dashboard force-sell that reaches the unknown-dex return (a V3 row with no fee tier) keeps the position polled and records the failed exit', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
        const pos = await heldPosition(sc);
        expect(sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token)).toBe(true);
        sc.graph.db.prepare('UPDATE trades SET fee_tier = NULL WHERE id = ?').run(pos.tradeId);
        expect(buyRow(sc)).toEqual(expect.objectContaining({ status: 'pending', pool_type: 'v3', fee_tier: null }));
        const { dash, cookie } = await openDashboard(sc);
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;
        const fromAlert = recordedAlerts().length;
        const reply = await postDriven(sc, dash, `/api/controls/force-sell/${pos.tradeId}`, cookie, 'miss');

        // The unknown-dex return was taken, before any approve or sell.
        const unknown = recordedLogs()
            .slice(fromLog)
            .filter((l) => l.msg === 'Unknown DEX type for sell');
        expect(unknown.map((l) => l.obj?.dexType)).toEqual(['v3']);
        expect(sc.node.submitted.slice(fromSubmit)).toEqual([]);
        const timer = sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token);

        // closes-finding: AUD-EXIT-007
        fixedBug(ctx, 'AUD-EXIT-007', {
            claim: 'unknown-dex-leaves-no-poll',
            correct: { stillPolled: true },
            actual: { stillPolled: timer },
        });
        // Counterparts of the old pins (exit_status null, count 0, no exit.failed.held): a D-35 refusal is a
        // failed exit, recorded once, with one alert naming the unknown DEX or fee tier.
        expect(exitStatusOf(sc, pos.tradeId)).toEqual({ exit_status: 'exit_failed_held', exit_failure_count: 1 });
        expect(opEntries('exit.failed.held', fromLog).map((o) => o.why)).toEqual(['unknown-dex']);
        expect(alertsSince(fromAlert).filter((m) => m.includes('unknown DEX or fee tier'))).toHaveLength(1);
        expect(reply).toEqual({
            status: 409,
            body: {
                error: 'Force sell did not sell the position: unknown-dex: uniswap-v3, v3, no fee tier',
                reason: 'unknown-dex: uniswap-v3, v3, no fee tier',
                closed: false,
            },
        });
    });

    it('emergency-sell-v3-not-landed-leaves-no-poll: a dashboard emergency-sell of a V3 position whose private sell does not land and whose public fallback has no floor keeps the position polled', async (ctx) => {
        // Plan 24-18: Emergency Sell All's per-position budget (src/utils/exitBudget.ts) counts the private attempt's
        // own confirm window and the no-double-sell guard's, so the job reaches the V3 public fallback this case is
        // about with the default PUBLIC_TX_WAIT_MS.
        const sc = await createScenario({ chain: 'eth', dexType: 'v3', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
        const pos = await heldPosition(sc);
        expect(sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token)).toBe(true);
        const { dash, cookie } = await openDashboard(sc);
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;
        const fromAlert = recordedAlerts().length;
        failV3QuoteWhile(sc, pos.tradeId, () => opLogged('exit.private.not-landed', fromLog));
        // Plan 24-18 Task 6 (AUD-API-004): Emergency Sell All is a background job; its finished record is read.
        const { post, job } = await emergencyJobDriven(sc, dash, cookie, 'miss');

        // The private attempts were sent and none landed; nothing public was sent; the row is pending.
        const privateSells = sellsByRoute(sc, fromSubmit, 'bundle');
        expect(privateSells.length).toBeGreaterThanOrEqual(1);
        expect(privateSells.every((s) => sc.node.statusOf(s.hash) !== 'mined')).toBe(true);
        expect(sellsByRoute(sc, fromSubmit, 'public')).toEqual([]);
        expect(opEntries('exit.private.not-landed', fromLog)).toHaveLength(1);
        expect(buyRow(sc)?.status).toBe('pending');
        const timer = sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token);

        // closes-finding: AUD-EXIT-007
        fixedBug(ctx, 'AUD-EXIT-007', {
            claim: 'emergency-sell-v3-not-landed-leaves-no-poll',
            correct: { stillPolled: true },
            actual: { stillPolled: timer },
        });
        // Counterparts (see the force-sell claim).
        expect(opEntries('exit.sell.no-floor', fromLog).map((o) => [o.reason, o.stage])).toEqual([['operator-emergency', 'v3-public-fallback']]);
        expect(opEntries('exit.fallback.unsupported-dex', fromLog)).toEqual([]);
        expect(exitStatusOf(sc, pos.tradeId)).toEqual({ exit_status: 'exit_failed_held', exit_failure_count: 1 });
        expect(opEntries('exit.failed.held', fromLog).map((o) => o.why)).toEqual(['v3-fallback-no-floor']);
        expect(alertsSince(fromAlert).filter((m) => m.includes('public fallback not sent') && m.toLowerCase().includes(sc.token.toLowerCase()))).toHaveLength(
            1,
        );
        expect(post.status).toBe(200);
        expect(job.positions.map((p) => [p.tradeId, p.state])).toEqual([[pos.tradeId, 'failed-held']]);
        expect(must(job.positions[0], 'job.positions[0]').reason).toMatch(/^v3-fallback-no-floor/);
    });

    it('antirug-v3-not-landed-leaves-no-poll: a live anti-rug exit of a rugged V3 position whose private sell does not land and whose public fallback has no floor keeps the position polled', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3', overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true' } });
        const { node } = sc;
        expect(sc.ctx.chain.antiRug.liveExecute).toBe(true);
        expect(sc.ctx.chain.antiRug.confirmBlocks).toBe(1);
        const pos = await heldPosition(sc);
        expect(sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token)).toBe(true);
        expect(sc.graph.registry.getRegisteredPositions('eth').map((p) => p.tradeId)).toEqual([pos.tradeId]);

        // The rug: 99.9 percent of the pool's liquidity pulled through the position manager, deep enough
        // that the held tokens sell for under half their value at the pool price (V3 signal 3, plan 24-19
        // Task 7).
        const fromLog = recordedLogs().length;
        const fromBroadcast = harnessState().broadcasts.length;
        const fromSubmit = node.submitted.length;
        failV3QuoteWhile(sc, pos.tradeId, () => opLogged('exit.private.not-landed', fromLog));
        await pullV3Liquidity(sc, { removeBps: 9_990n });
        await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromLog), { what: 'the anti-rug confirm gate being scheduled', maxSteps: 2_000 });
        node.mine({ include: [] });
        await stepUntilTrue(() => opLogged('antirug.exit.dispatch', fromLog), { what: 'the anti-rug exit being dispatched', maxSteps: 2_000 });
        // Its private attempt misses; the exit ends (with the fix: the fallback refused and the failed exit
        // handled; at the finding: the V3 no-fallback return), and triggerAntiRugExit broadcasts its result.
        await driveChain(sc, {
            mode: 'miss',
            until: () =>
                (opLogged('exit.fallback.unsupported-dex', fromLog) || opLogged('exit.failed.held', fromLog)) &&
                exitFiredSince(fromBroadcast, pos.tradeId).length > 0,
            what: 'the anti-rug exit ending without a sell',
        });
        // The re-arm (if any) follows the failed exit's log line: bounded, never throws.
        await stepUntilOrFor(() => sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token), 10_000);

        // (Measured: the private escalation outlasts triggerAntiRugExit's 60 s watchdog, so the
        // broadcast's false comes from the bounded abort and executeFullSell ends after it.)
        const privateSells = sellsByRoute(sc, fromSubmit, 'bundle');
        expect(privateSells.length).toBeGreaterThanOrEqual(1);
        expect(privateSells.every((s) => node.statusOf(s.hash) !== 'mined')).toBe(true);
        expect(sellsByRoute(sc, fromSubmit, 'public')).toEqual([]);
        expect(opEntries('exit.full.submitted', fromLog).map((o) => o.reason)).toEqual(['anti-rug']);
        // Plan 24-19 Task 2 (AUD-ANTIRUG-004, D-40): the failed escape is retried on each new block;
        // every attempt fails here (the first attempt's sell still holds the token while its private
        // escalation runs on), and each reports its failure.
        const fired = exitFiredSince(fromBroadcast, pos.tradeId).map((f) => f.success);
        expect(fired.length).toBeGreaterThanOrEqual(1);
        expect(fired.every((s) => s === false)).toBe(true);
        expect(fired.length).toBe(opEntries('antirug.exit.dispatch', fromLog).length);
        expect(buyRow(sc)?.status).toBe('pending');
        const timer = sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token);

        // closes-finding: AUD-EXIT-007
        fixedBug(ctx, 'AUD-EXIT-007', {
            claim: 'antirug-v3-not-landed-leaves-no-poll',
            correct: { stillPolled: true },
            actual: { stillPolled: timer },
        });
        // Counterparts (see the force-sell claim), for reason anti-rug.
        expect(opEntries('exit.sell.no-floor', fromLog).map((o) => [o.reason, o.stage])).toEqual([['anti-rug', 'v3-public-fallback']]);
        expect(opEntries('exit.fallback.unsupported-dex', fromLog)).toEqual([]);
        expect(exitStatusOf(sc, pos.tradeId)).toEqual({ exit_status: 'exit_failed_held', exit_failure_count: 1 });
        expect(opEntries('exit.failed.held', fromLog).map((o) => o.why)).toEqual(['v3-fallback-no-floor']);
        expect(sc.graph.registry.getRegisteredPositions('eth').map((p) => p.tradeId)).toEqual([pos.tradeId]);
    });

    // Claim (a), plan 24-17 Task 5 (D-35): the V3 public fallback exists and carries a bounded floor. At
    // the fix's parent a V3 position has no fallback (nothing public is sent), so this fails on its label.
    it('v3-public-fallback-sells-with-floor: a V3 force-sell whose private attempts miss falls back to one public exactInputSingle floored at its fresh quote, within the leg ceiling, and closes the position', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
        const pos = await heldPosition(sc);
        const { dash, cookie } = await openDashboard(sc);
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;
        // The fake node's programmed quote of the held amount at the reserves of the moment (no trade moves
        // them before the fallback: the private attempts never mine), floored at the routine exit slippage
        // (5 percent, 500 bps): floorFromQuote(quote, 500) = quote x 9500 / 10000, rounded down.
        const quote = v3AmountOut(pos.bought, sc.reserves.token, sc.reserves.weth, must(sc.feeTier, 'sc.feeTier'));
        const expectedFloor = (quote * 9_500n) / 10_000n;
        const reply = await postDriven(sc, dash, `/api/controls/force-sell/${pos.tradeId}`, cookie, 'miss');

        // The private attempts were sent and none landed.
        const privateSells = sellsByRoute(sc, fromSubmit, 'bundle');
        expect(privateSells.length).toBeGreaterThanOrEqual(1);
        expect(privateSells.every((s) => sc.node.statusOf(s.hash) !== 'mined')).toBe(true);
        expect(opEntries('exit.private.not-landed', fromLog)).toHaveLength(1);

        const publicSells = sellsByRoute(sc, fromSubmit, 'public');
        const router = sellRouterOf(sc);
        const decoded = publicSells.length > 0 ? decodeSellRaw(must(publicSells[0], 'publicSells[0]').raw, router, sc.token) : null;
        const signed = publicSells.length > 0 ? Transaction.from(must(publicSells[0], 'publicSells[0]').raw) : null;
        const ceiling = sc.ctx.chain.gas.maxGasPriceWei;
        fixedBug(ctx, 'AUD-EXIT-007', {
            claim: 'v3-public-fallback-sells-with-floor',
            // prettier-ignore
            correct: { fallbackSent: true, route: 'public', amountOutMinimum: expectedFloor, amountOutMinimumAboveZero: true, maxFeeWithinLegCeiling: true, tipWithinLegCeiling: true, positionClosed: true },
            actual: {
                fallbackSent: publicSells.length === 1 && decoded !== null && decoded.call === 'multicall/exactInputSingle',
                route: publicSells[0]?.route ?? null,
                amountOutMinimum: decoded?.minOut ?? null,
                amountOutMinimumAboveZero: (decoded?.minOut ?? 0n) > 0n,
                maxFeeWithinLegCeiling: signed !== null && signed.maxFeePerGas !== null && signed.maxFeePerGas <= ceiling,
                tipWithinLegCeiling: signed !== null && signed.maxPriorityFeePerGas !== null && signed.maxPriorityFeePerGas <= ceiling,
                positionClosed: buyRow(sc)?.status === 'sold',
            },
        });
        expect(decoded).toEqual(
            expect.objectContaining({
                amountIn: pos.bought,
                tokenIn: getAddress(sc.token),
                tokenOut: getAddress(sc.weth),
                recipient: getAddress(sc.wallet.address),
            }),
        );
        expect(sc.node.statusOf(must(publicSells[0], 'publicSells[0]').hash)).toBe('mined');
        expect(opEntries('exit.fallback.public.mined', fromLog).map((o) => o.dexType)).toEqual(['v3']);
        expect(opEntries('exit.sell.no-floor', fromLog)).toEqual([]);
        expect(reply.status).toBe(200);
    });

    // Case (c), a plain case: with the fallback's quote failing, no public V3 transaction is signed at all
    // (no amountOutMinimum 0 can reach the broadcaster). RED under the named mutation "the V3 fallback
    // sends with amountOutMinimum 0 when its quote fails" (24-17 SUMMARY).
    it('no-public-v3-sell-without-floor: a V3 fallback whose fresh quote fails signs no public transaction', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
        const pos = await heldPosition(sc);
        const { dash, cookie } = await openDashboard(sc);
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;
        const fault = failV3QuoteWhile(sc, pos.tradeId, () => opLogged('exit.private.not-landed', fromLog));
        await postDriven(sc, dash, `/api/controls/force-sell/${pos.tradeId}`, cookie, 'miss');

        expect(opEntries('exit.private.not-landed', fromLog)).toHaveLength(1);
        expect(fault.failed).toBe(1);
        const wallet = getAddress(sc.wallet.address);
        expect(sc.node.submitted.slice(fromSubmit).filter((s) => s.route === 'public' && getAddress(must(s.tx.from, 's.tx.from')) === wallet)).toEqual([]);
        expect(opEntries('exit.sell.no-floor', fromLog).map((o) => o.stage)).toEqual(['v3-public-fallback']);
        expect(opEntries('exit.fallback.public.submit', fromLog)).toEqual([]);
    });

    // Case (e), a plain case (plan check round 4): a routine partial sell queued for the wallet lock with
    // nothing signed when anti-rug fires yields (resolves false) and records no failure; the dispatch's own
    // anti-rug sell fails (its private attempt never included, its public fallback's gas estimate reverts,
    // the nonce never consumed), the one failure recorded. RED under the named mutation "the yielded partial
    // sell calls handleNonClosingExit with countsAsFailure true" (the count reads 2; 24-17 SUMMARY).
    // Own limit: about 3 minutes of fake time at most. Measured on Node 22.16.0: 1.4 s alone.
    it(
        "yielded-partial-records-no-failure: a partial sell that yields to anti-rug before signing records no failure; only the dispatch's failed sell counts",
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true', PARTIAL_SELL_TARGETS: '2x:25' } });
            const { node } = sc;
            const pos = await heldPosition(sc);
            const withNonceLock = await graphWithNonceLock();
            // A test op holds the wallet lock (its body awaits a promise the test controls), so the partial's
            // first acquisition queues.
            let open!: () => void;
            const gate = new Promise<void>((resolve) => (open = resolve));
            const holder = withNonceLock(sc.ctx.chain.name, sc.wallet.address, () => gate, { op: 'test.holder' });
            const fromSubmit = node.submitted.length;
            const fromLog = recordedLogs().length;
            await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
            const sellLockHeld = (): boolean => {
                if (!sc.graph.exitManager.tryAcquireSellLock('eth', sc.token)) return true;
                sc.graph.exitManager.releaseSellLock('eth', sc.token);
                return false;
            };
            await stepUntilTrue(sellLockHeld, { what: 'the partial sell being dispatched', maxSteps: 20_000 });
            await stepFor(5_000, 100);
            const wallet = getAddress(sc.wallet.address);
            expect(node.submitted.slice(fromSubmit).filter((s) => getAddress(must(s.tx.from, 's.tx.from')) === wallet)).toEqual([]);
            // From here every sell of the token reverts in simulation, in gas estimation and on chain (one read
            // decides all three), so the dispatch's sell is never included and its nonce never consumed.
            const router = sellRouterOf(sc);
            for (const sig of [
                'swapExactTokensForETH(uint256,uint256,address[],address,uint256)',
                'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)',
            ])
                node.setRead(router, sig, REVERT_EMPTY);
            const fromRugLog = recordedLogs().length;
            const fromBroadcast = harnessState().broadcasts.length;
            await pullLiquidity(sc, { removeBps: 9_500n });
            await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromRugLog), {
                what: 'the anti-rug confirm gate being scheduled',
                maxSteps: 2_000,
            });
            node.mine({ include: [] });
            await stepUntilTrue(() => opLogged('antirug.exit.dispatch', fromRugLog), { what: 'the anti-rug exit being dispatched', maxSteps: 2_000 });
            await stepFor(1_000, 100);
            open();
            await holder;
            await driveChain(sc, {
                mode: 'miss',
                until: () => exitFiredSince(fromBroadcast, pos.tradeId).length > 0 && opLogged('exit.failed.held', fromRugLog),
                what: 'the dispatch reporting and its sell failing',
                maxVirtualMs: 180_000,
            });

            expect(opEntries('exit.partial.yielded-to-antirug', fromLog)).toHaveLength(1);
            expect(opEntries('exit.partial.executed', fromLog)).toEqual([]);
            expect(sc.graph.db.prepare('SELECT partial_tiers_completed AS t FROM exit_state WHERE trade_id = ?').get(pos.tradeId)).toEqual({ t: '[]' });
            expect(exitStatusOf(sc, pos.tradeId)).toEqual({ exit_status: 'exit_failed_held', exit_failure_count: 1 });
            expect(opEntries('exit.failed.held', fromLog).map((o) => o.reason)).toEqual(['anti-rug']);
            const mined = node.submitted.slice(fromSubmit).filter((s) => getAddress(must(s.tx.from, 's.tx.from')) === wallet && s.status === 'mined');
            expect(mined).toEqual([]);
            expect(sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token)).toBe(true);
        },
    );

    // Case (f), a plain case (round 4 diff check): an unexpected exception before the first signature is
    // a failed exit. A routine V2 position whose allowance is in place (approve-at-buy) and whose private
    // attempt budget is 0 (MEV_SELL_FALLBACK_ATTEMPTS 0: straight to the public fallback); the fallback's
    // sell quote and floor succeed and the node reverts its eth_estimateGas, so every attempt throws before
    // anything is signed. REDs under the named mutations "pre-sign catch passes countsAsFailure false" and
    // "paused refusal re-counts" (24-17 SUMMARY).
    // Own limit: about 32 minutes of fake time in 1 s steps. Measured on Node 22.16.0: 1.0 s alone.
    it(
        'presign-throw-counted-and-pauses: an exit that throws before signing on every poll is counted, alerted twice in all, routine-paused, and anti-rug still sells',
        { timeout: 120_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { MEV_SELL_FALLBACK_ATTEMPTS: '0', ETH_ANTIRUG_LIVE_EXECUTE: 'true' } });
            const { node } = sc;
            const maxFailures = Number(process.env.EXIT_ROUTINE_MAX_FAILURES);
            expect(maxFailures).toBe(5);
            const pos = await heldPosition(sc);
            // The allowance is in place, so no exit-time approval is signed (with a 0 private budget the
            // approve-at-buy is not sent either, so the token's allowance read is answered here).
            node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const router = sellRouterOf(sc);
            const SWAP = 'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)';
            node.setRead(router, SWAP, REVERT_EMPTY);
            const wallet = getAddress(sc.wallet.address);
            const fromSubmit = node.submitted.length;
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const counted = (): number => opEntries('exit.full.failed', fromLog).length;
            const pausedPolls = (): number => opEntries('exit.routine.paused-skip', fromLog).length;
            await runChain(sc, () => counted() >= maxFailures, 60 * 60_000, 'EXIT_ROUTINE_MAX_FAILURES counted urgency polls');
            const atPause = { status: exitStatusOf(sc, pos.tradeId), paused: sc.graph.exitEngine.isRoutinePaused('eth', sc.token) };
            await runChain(sc, () => pausedPolls() >= 10, 120_000, 'ten paused polls');

            expect(node.submitted.slice(fromSubmit).filter((s) => getAddress(must(s.tx.from, 's.tx.from')) === wallet)).toEqual([]);
            expect(atPause).toEqual({ status: { exit_status: 'exit_failed_held', exit_failure_count: maxFailures }, paused: true });
            expect(counted()).toBe(maxFailures);
            expect(exitStatusOf(sc, pos.tradeId)).toEqual({ exit_status: 'exit_failed_held', exit_failure_count: maxFailures });
            const alerts = alertsSince(fromAlert);
            expect(alerts).toHaveLength(2);
            expect(alerts[0]).toContain('*urgency-market-sell sell failed:*');
            expect(
                opEntries('exit.full.failed', fromLog).every(
                    (o) =>
                        String((o.err as Error | undefined)?.message ?? o.err).includes('estimateGas') ||
                        String((o.err as Error | undefined)?.message ?? o.err)
                            .toLowerCase()
                            .includes('revert'),
                ),
            ).toBe(true);
            expect(opEntries('exit.fallback.public.submit', fromLog)).toHaveLength(maxFailures);
            expect(alerts[1]).toContain('[EXIT ROUTINE PAUSED]');
            expect(opLevels('exit.routine.paused-skip', fromLog).every((l) => l === 'info')).toBe(true);
            expect(opLevels('exit.routine.paused-skip', fromLog).length).toBeGreaterThanOrEqual(10);
            expect(sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token)).toBe(true);

            // Anti-rug fires with eth_estimateGas answering again: its sell is signed and sent (the pause spares it).
            node.setRead(router, SWAP, encodeResult(['uint256[]'], [[pos.bought, v2AmountOut(pos.bought, sc.reserves.token, sc.reserves.weth)]]));
            const fromRugLog = recordedLogs().length;
            const fromRugSubmit = node.submitted.length;
            await pullLiquidity(sc, { removeBps: 9_500n });
            await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromRugLog), {
                what: 'the anti-rug confirm gate being scheduled',
                maxSteps: 2_000,
            });
            node.mine({ include: [] });
            await stepUntilTrue(() => opLogged('antirug.exit.dispatch', fromRugLog), { what: 'the anti-rug exit being dispatched', maxSteps: 2_000 });
            await stepUntilTrue(() => sellsSince(sc, fromRugSubmit).length > 0, { what: 'the anti-rug sell being sent', maxSteps: 20_000 });
            expect(opEntries('exit.full.submitted', fromRugLog).map((o) => o.reason)).toEqual(['anti-rug']);
            expect(must(sellsSince(sc, fromRugSubmit)[0], 'sellsSince(sc, fromRugSubmit)[0]').route).toBe('bundle');
        },
    );

    // Case (g), a plain case (round 4 diff check): a D-35 refusal alerts once per streak. A V3 position whose
    // monitor carries no fee tier (armed through startExitMonitor with feeTier null) with its urgency exit
    // due on every poll, polled ten times. RED under the named mutation "alert on every non-closing poll"
    // (24-17 SUMMARY).
    // Own limit: about 31 minutes of fake time in 1 s steps. Measured on Node 22.16.0: 1.6 s alone.
    it(
        'unknown-dex-alerts-once-per-streak: an unknown-DEX refusal on every poll alerts once, then once for the pause, and the paused polls neither count nor alert',
        { timeout: 120_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
            const maxFailures = Number(process.env.EXIT_ROUTINE_MAX_FAILURES);
            expect(maxFailures).toBe(5);
            const pos = await heldPosition(sc);
            sc.graph.exitManager.clearAllTimersForToken('eth', sc.token);
            await sc.graph.exitEngine.startExitMonitor(
                sc.ctx,
                sc.dex,
                sc.token,
                null,
                sc.ctx.chain.snipeAmount,
                { kind: 'trade', tradeId: pos.tradeId },
                pos.bought,
            );
            expect(sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token)).toBe(true);
            // The price probe cannot quote a V3 position with no fee tier: its null-quote streak alert (D-29)
            // fires within EXIT_NULL_QUOTE_ALERT_COUNT polls of arming, long before the urgency exit is due.
            const nullStreakAt = Number(process.env.EXIT_NULL_QUOTE_ALERT_COUNT);
            await runChain(sc, () => opEntries('exit.quote.null-streak').length >= 1, (nullStreakAt + 2) * 5_000, 'the null-probe streak alert');
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const refusals = (): number =>
                recordedLogs()
                    .slice(fromLog)
                    .filter((l) => l.msg === 'Unknown DEX type for sell').length;
            const pausedPolls = (): number => opEntries('exit.routine.paused-skip', fromLog).length;
            await runChain(sc, () => refusals() + pausedPolls() >= 10, 60 * 60_000, 'ten urgency polls');

            expect(refusals()).toBe(maxFailures);
            expect(pausedPolls()).toBe(10 - maxFailures);
            expect(exitStatusOf(sc, pos.tradeId)).toEqual({ exit_status: 'exit_failed_held', exit_failure_count: maxFailures });
            expect(sc.graph.exitEngine.isRoutinePaused('eth', sc.token)).toBe(true);
            const alerts = alertsSince(fromAlert);
            expect(alerts).toHaveLength(2);
            expect(alerts[0]).toContain('unknown DEX or fee tier');
            expect(alerts[1]).toContain('[EXIT ROUTINE PAUSED]');
            expect(opLevels('exit.routine.paused-skip', fromLog)).toEqual(Array(10 - maxFailures).fill('info'));
            expect(sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token)).toBe(true);
        },
    );
});
