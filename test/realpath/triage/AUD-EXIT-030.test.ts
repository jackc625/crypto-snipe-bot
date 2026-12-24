// test/realpath/triage/AUD-EXIT-030.test.ts
// Phase 24 plan 24-27 Task 2 (24-REVIEW.md CR-05, ruling D-250, T-24-11805): AUD-EXIT-030, the V2 public
// fallback sells with amountOutMin 0 for every exit reason.
//
// The site (src/exitEngine.ts executePublicFallbackSell, computePublicMinOut): the fallback floors its
// sell at computePublicMinOut(<a fresh getAmountsOut of the held amount>, <the reason's slippage>), and
// computePublicMinOut returns 0 when that quote is 0 and when the floor rounds to 0 (its floor-zero
// refusal is turned into 0). Nothing checks the exit reason, so a routine stop-loss, a dashboard
// force-sell (operator-sell), Emergency Sell All (operator-emergency, where D-48 says "never 0") and an
// anti-rug escape all sell publicly at 0. The V3 fallback refuses the same case.
//
// Proof on the real path. A real ETH Uniswap V2 snipe, bought and armed by the running bot; the real exit
// engine, the real wallet lock (withNonceLock), the real dashboard API (force-sell, Emergency Sell All)
// and the real anti-rug detector and dispatch (a real 95 percent liquidity pull through the router). The
// private Flashbots attempts pass without landing (empty blocks), so each exit reaches its public
// fallback. Once the private escalation has ended (op exit.private.not-landed), the node answers every
// token-to-WETH getAmountsOut other than the price probe's with a WETH output of 0 (the zero-quote
// cases: a drained pool) or of 1 wei (the floor-rounds-to-zero cases: 1 wei less any slippage rounds
// down to 0). One test per reason and quote:
//   stop-loss (executeFullSell called directly, as the exit monitor's worker calls it),
//   operator-sell, operator-emergency (the dashboard routes), anti-rug (the detector's dispatch).
// Correct (D-250): no public sell is sent, the position stays held (pending). At the finding: one public
// sell with amountOutMin 0 is sent and mined, and the position is sold for nothing.
//
// Plan 24-27 Task 2 (D-250): fixed. The V2 fallback floors at floorFromQuote(sellQuoteForFloor(held), the
// reason's slippage) and refuses (exit.sell.no-floor, stage v2-public-fallback) when the quote is 0 or the
// floor rounds to 0; the exit ends through handleNonClosingExit as 'v2-fallback-no-floor' (the failed exit
// recorded and alerted once, the position kept held and armed). The pins after each marker check that
// refusal path.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { REVERT_EMPTY, encodeResult, harnessState, revertReason } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { v2Dex } from '../harness/v2Dex.ts';
import { createScenario, stepUntilTrue, v2AmountOut, type Scenario } from '../harness/world.ts';
import { afterExitPoll, exitFiredSince, liveGates, liveOverrides } from './fixtures/AUD-ANTIRUG-003-live.ts';
import { driveChain, exitStatusOf, heldPosition, openDashboard, postDriven, sellsSince, type HeldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { emergencyJobDriven } from './fixtures/AUD-API-004-emergency.ts';
import { LOOPBACK_DASHBOARD_ENV } from './fixtures/AUD-BUY-011-dashboard.ts';
import { decodeSellRaw, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, exitStateRow, opEntries, opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug.ts';
import { must } from '../../helpers/must.ts';

type Reason = 'stop-loss' | 'operator-sell' | 'operator-emergency' | 'anti-rug';
/** The WETH output the fallback's fresh quote answers: 0 (a drained pool) or 1 wei (a floor that rounds to 0). */
const ZERO_QUOTE = 0n;
const ONE_WEI_QUOTE = 1n;
const BREAKER_TRIGGERS = 100;

/** The price probe the position's monitor stored with its entry (D-30). */
function storedProbe(sc: Scenario, tradeId: number): bigint {
    const stored = exitStateRow(sc, tradeId)?.probe_amount_raw;
    if (!stored) throw new Error('storedProbe: the position has no stored price probe');
    return BigInt(stored);
}

/**
 * Once op exit.private.not-landed is logged after log index `fromLog`, every token-to-WETH getAmountsOut
 * other than the price probe's answers `[amountIn, out]`. Every other answer is the scenario's own
 * constant-product quote on its current reserves.
 */
function fallbackQuoteAfterPrivate(sc: Scenario, tradeId: number, out: bigint, fromLog: number): { served: number } {
    const counter = { served: 0 };
    const token = sc.token.toLowerCase();
    const weth = sc.weth.toLowerCase();
    const probe = storedProbe(sc, tradeId);
    sc.node.setRead(v2Dex(sc.dex).routerAddress, 'getAmountsOut(uint256,address[])', ({ args }) => {
        const amountIn = args[0] as bigint;
        const p = (args[1] as string[]).map((a) => a.toLowerCase());
        if (p.length !== 2) return revertReason('UniswapV2Library: INVALID_PATH');
        let q: bigint;
        if (p[0] === token && p[1] === weth) {
            if (amountIn !== probe && opLogged('exit.private.not-landed', fromLog)) {
                counter.served++;
                q = out;
            } else q = v2AmountOut(amountIn, sc.reserves.token, sc.reserves.weth);
        } else if (p[0] === weth && p[1] === token) q = v2AmountOut(amountIn, sc.reserves.weth, sc.reserves.token);
        else return REVERT_EMPTY;
        return encodeResult(['uint256[]'], [[amountIn, q]]);
    });
    return counter;
}

interface Outcome {
    /** The wallet's public sells of the token since the exit started. */
    publicSells: number;
    /** Of those, the ones whose amountOutMin is 0. */
    zeroFloorPublicSells: number;
    /** The buy row's status after the exit. */
    positionStatus: string | null;
}

/** Run one exit of `reason` to its end, its private attempts missing and its fallback quote answering `quote`. */
interface Run {
    sc: Scenario;
    pos: HeldPosition;
    reason: Reason;
    quote: bigint;
    outcome: Outcome;
    fromLog: number;
    fromAlert: number;
}

async function exitWithFallbackQuote(reason: Reason, quote: bigint): Promise<Run> {
    const overrides = reason === 'anti-rug' ? liveOverrides(BREAKER_TRIGGERS) : { ...LOOPBACK_DASHBOARD_ENV };
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides });
    if (reason === 'anti-rug') liveGates(sc, BREAKER_TRIGGERS);
    const pos = await heldPosition(sc);
    const dashboard = reason === 'operator-sell' || reason === 'operator-emergency' ? await openDashboard(sc) : null;
    const fromLog = recordedLogs().length;
    const fromAlert = recordedAlerts().length;
    const fromSubmit = sc.node.submitted.length;
    const fault = fallbackQuoteAfterPrivate(sc, pos.tradeId, quote, fromLog);

    if (reason === 'stop-loss') {
        let settled = false;
        const exit = sc.graph.exitEngine.executeFullSell(
            sc.ctx,
            sc.dex,
            sc.token,
            null,
            'stop-loss',
            { kind: 'trade', tradeId: pos.tradeId },
            'triage AUD-EXIT-030',
        );
        exit.then(
            () => (settled = true),
            () => (settled = true),
        );
        await driveChain(sc, { mode: 'miss', until: () => settled, what: 'the stop-loss exit ending' });
        // D-250: the refused fallback ends the exit unsold.
        expect(await exit).toBe(false);
    } else if (reason === 'operator-sell') {
        await postDriven(sc, must(dashboard, 'dashboard').dash, `/api/controls/force-sell/${pos.tradeId}`, must(dashboard, 'dashboard').cookie, 'miss');
    } else if (reason === 'operator-emergency') {
        await emergencyJobDriven(sc, must(dashboard, 'dashboard').dash, must(dashboard, 'dashboard').cookie, 'miss');
    } else {
        const fromBroadcast = harnessState().broadcasts.length;
        await afterExitPoll(sc);
        await pullLiquidity(sc, { removeBps: 9_500n });
        await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromLog), { what: 'the anti-rug confirm gate being scheduled', maxSteps: 2_000 });
        sc.node.mine({ include: [] });
        await stepUntilTrue(() => opLogged('antirug.exit.dispatch', fromLog), { what: 'the anti-rug exit being dispatched', maxSteps: 2_000 });
        await driveChain(sc, {
            mode: 'miss',
            until: () => (buyRow(sc)?.status === 'sold' || opLogged('exit.failed.held', fromLog)) && exitFiredSince(fromBroadcast, pos.tradeId).length > 0,
            what: 'the anti-rug exit ending',
        });
    }

    // Setup facts, true under the bug and the fix: the private escalation ended unlanded and the
    // fallback's fresh quote was the one this case serves.
    expect(opLogged('exit.private.not-landed', fromLog)).toBe(true);
    expect(fault.served).toBeGreaterThanOrEqual(1);
    const router = sellRouterOf(sc);
    const publicSells = sellsSince(sc, fromSubmit).filter((s) => s.route === 'public');
    const zeroFloor = publicSells.filter((s) => decodeSellRaw(s.raw, router, sc.token)?.minOut === 0n);
    return {
        sc,
        pos,
        reason,
        quote,
        fromLog,
        fromAlert,
        outcome: { publicSells: publicSells.length, zeroFloorPublicSells: zeroFloor.length, positionStatus: buyRow(sc)?.status ?? null },
    };
}

const CORRECT: Outcome = { publicSells: 0, zeroFloorPublicSells: 0, positionStatus: 'pending' };

/**
 * After the marker: the refusal path (D-250). One exit.sell.no-floor at stage v2-public-fallback for the
 * exit's reason, naming why (a quote of 0, or a floor that rounds to 0); the exit ended as one failed exit
 * 'v2-fallback-no-floor' (the private sends were signed, so it counts once), alerted once; the position is
 * still held, its monitor armed.
 */
function refusalPins(run: Run): void {
    const { sc, pos, reason, quote, fromLog, fromAlert } = run;
    const refusals = opEntries('exit.sell.no-floor', fromLog).filter((o) => o.stage === 'v2-public-fallback');
    expect(refusals.map((o) => o.reason)).toEqual([reason]);
    if (quote === ZERO_QUOTE) expect(must(refusals[0], 'refusals[0]').cause).toBe('the V2 quote of the held amount failed or was 0');
    else expect(String(must(refusals[0], 'refusals[0]').cause)).toMatch(/^no floor: quote 1 less \d+ bps rounds down to 0$/);
    expect(opEntries('exit.fallback.public.submit', fromLog)).toEqual([]);
    expect(opEntries('exit.failed.held', fromLog).map((o) => o.why)).toEqual(['v2-fallback-no-floor']);
    expect(exitStatusOf(sc, pos.tradeId)).toEqual({ exit_status: 'exit_failed_held', exit_failure_count: 1 });
    const alerts = recordedAlerts()
        .slice(fromAlert)
        .map((a) => a.message);
    expect(alerts.filter((m) => m.includes('V2 public fallback has no usable floor') && m.toLowerCase().includes(sc.token.toLowerCase()))).toHaveLength(1);
    expect(sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token)).toBe(true);
}

describe('AUD-EXIT-030: the V2 public fallback sells with amountOutMin 0 for every exit reason', () => {
    it('v2-fallback-stop-loss-zero-quote: a stop-loss whose V2 fallback quote is 0 sells publicly at amountOutMin 0', async (ctx) => {
        const run = await exitWithFallbackQuote('stop-loss', ZERO_QUOTE);
        const { outcome } = run;
        // closes-finding: AUD-EXIT-030
        fixedBug(ctx, 'AUD-EXIT-030', { claim: 'v2-fallback-stop-loss-zero-quote', correct: CORRECT, actual: outcome });
        refusalPins(run);
    });

    it('v2-fallback-stop-loss-floor-rounds-to-zero: a stop-loss whose V2 fallback floor rounds to 0 sells publicly at amountOutMin 0', async (ctx) => {
        const run = await exitWithFallbackQuote('stop-loss', ONE_WEI_QUOTE);
        const { outcome } = run;
        // closes-finding: AUD-EXIT-030
        fixedBug(ctx, 'AUD-EXIT-030', { claim: 'v2-fallback-stop-loss-floor-rounds-to-zero', correct: CORRECT, actual: outcome });
        refusalPins(run);
    });

    it('v2-fallback-operator-sell-zero-quote: a dashboard force-sell whose V2 fallback quote is 0 sells publicly at amountOutMin 0', async (ctx) => {
        const run = await exitWithFallbackQuote('operator-sell', ZERO_QUOTE);
        const { outcome } = run;
        // closes-finding: AUD-EXIT-030
        fixedBug(ctx, 'AUD-EXIT-030', { claim: 'v2-fallback-operator-sell-zero-quote', correct: CORRECT, actual: outcome });
        refusalPins(run);
    });

    it('v2-fallback-operator-sell-floor-rounds-to-zero: a dashboard force-sell whose V2 fallback floor rounds to 0 sells publicly at amountOutMin 0', async (ctx) => {
        const run = await exitWithFallbackQuote('operator-sell', ONE_WEI_QUOTE);
        const { outcome } = run;
        // closes-finding: AUD-EXIT-030
        fixedBug(ctx, 'AUD-EXIT-030', { claim: 'v2-fallback-operator-sell-floor-rounds-to-zero', correct: CORRECT, actual: outcome });
        refusalPins(run);
    });

    it('v2-fallback-operator-emergency-zero-quote: Emergency Sell All whose V2 fallback quote is 0 sells publicly at amountOutMin 0', async (ctx) => {
        const run = await exitWithFallbackQuote('operator-emergency', ZERO_QUOTE);
        const { outcome } = run;
        // closes-finding: AUD-EXIT-030
        fixedBug(ctx, 'AUD-EXIT-030', { claim: 'v2-fallback-operator-emergency-zero-quote', correct: CORRECT, actual: outcome });
        refusalPins(run);
    });

    it('v2-fallback-operator-emergency-floor-rounds-to-zero: Emergency Sell All whose V2 fallback floor rounds to 0 sells publicly at amountOutMin 0', async (ctx) => {
        const run = await exitWithFallbackQuote('operator-emergency', ONE_WEI_QUOTE);
        const { outcome } = run;
        // closes-finding: AUD-EXIT-030
        fixedBug(ctx, 'AUD-EXIT-030', { claim: 'v2-fallback-operator-emergency-floor-rounds-to-zero', correct: CORRECT, actual: outcome });
        refusalPins(run);
    });

    it('v2-fallback-anti-rug-zero-quote: an anti-rug escape whose V2 fallback quote is 0 sells publicly at amountOutMin 0', async (ctx) => {
        const run = await exitWithFallbackQuote('anti-rug', ZERO_QUOTE);
        const { outcome } = run;
        // closes-finding: AUD-EXIT-030
        fixedBug(ctx, 'AUD-EXIT-030', { claim: 'v2-fallback-anti-rug-zero-quote', correct: CORRECT, actual: outcome });
        refusalPins(run);
    });

    it('v2-fallback-anti-rug-floor-rounds-to-zero: an anti-rug escape whose V2 fallback floor rounds to 0 sells publicly at amountOutMin 0', async (ctx) => {
        const run = await exitWithFallbackQuote('anti-rug', ONE_WEI_QUOTE);
        const { outcome } = run;
        // closes-finding: AUD-EXIT-030
        fixedBug(ctx, 'AUD-EXIT-030', { claim: 'v2-fallback-anti-rug-floor-rounds-to-zero', correct: CORRECT, actual: outcome });
        refusalPins(run);
    });
});
