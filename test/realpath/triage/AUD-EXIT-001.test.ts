// test/realpath/triage/AUD-EXIT-001.test.ts
// Phase 23 plan 23-07 Task 3 (AUDIT-02, RC-03): AUD-EXIT-001, private (MEV-routed) sells accept any
// output: amountOutMin is 0 on V2 and amountOutMinimum is 0 on V3, for full and partial sells.
//
// The sites (src/exitEngine.ts): buildV2SellTx encodes swapExactTokensForETH(amount, 0, path,
// wallet, deadline); buildV3SellTx sets amountOutMinimum: 0n inside exactInputSingle, wrapped in
// multicall(deadline, ...). executeFullSell and executePartialSell both use these builders for the
// private leg (on ETH a Flashbots bundle).
//
// Proof on the real path, one test per sell path (V2 and V3, full and partial): a real ETH snipe
// is bought and armed by the running bot; another wallet then trades the token (a real signed
// router call mined with the pool's own events, the reserves moving by the router's own math):
//   - full: it dumps 30 percent of the pool's tokens, the price falls about 41 percent and the
//     real poll loop fires the 25 percent stop-loss, so executeFullSell sends the private sell;
//   - partial (PARTIAL_SELL_TARGETS 2x:25): it buys with half the pool's ETH, the price rises
//     about 2.25x and the 2x tier fires, so executePartialSell sends the private sell.
// The bot's approve is mined, then its sell bundle lands one slot later (the sell side of the
// chain comes from fixtures/AUD-EXIT-001-sell-path.ts, computed from mined transactions). The sell
// is decoded with real ethers twice: from the transaction the node accepted (node.submitted) and
// from the raw transaction inside the relay's eth_sendBundle body.
//
// What is measured: whether the private sell carries a real output floor. The floor is judged
// against the router's own answer for the sold amount at the pool's reserves of the moment the sell
// is built (v2AmountOut / v3AmountOut on the reserves right after the other wallet's trade, before
// any sell of the bot), less the configured 5 percent exit slippage (src/config.ts hard-codes
// slippagePercent 5, which computePublicMinOut uses for routine exits): minOut >= quote * 95 / 100.
// Correct: it does (a bound from a fresh quote, as the public fallback already computes). Today: 0
// in both decodes, on every path. A fresh-quote floor reads "looks fixed" (D-08). "Any floor above
// zero" is not enough (review WR-13): a dust floor (minOut 1), a floor from the wrong decimals or
// from the stale buy-time quote still accepts almost any output and reads as the bug. Whether 0 is
// deliberate for anti-rug exits is the open decision on card OD-14; this file proves the routine
// exits (stop-loss and take-profit), which the card's options all bound.
//
// Phase 24 plan 24-16 Task 1 (OD-14, D-28; D-59 keeps D-28 as written): fixed. Every routine private
// sell carries amountOutMin = floorFromQuote(a fresh sell quote of the amount sold, 500 bps), so the
// seven claims are fixedBug assertions, each in its own test, and every recorded sell's floor equals
// the integer-bps floor of its quote and is never above it (AC-37). The quote is the one
// sellQuoteForFloor takes: on V2 of the amount the pair receives net of the position's measured sell
// tax (the chain maximum for a position with none), on V3 of the gross amount. With no usable sell
// quote a routine exit sends nothing, alerts once at the first poll of the streak and once at
// EXIT_NULL_QUOTE_ALERT_COUNT, never counts a failure and is retried every poll (the two
// no-sell-quote-retries-past-routine-max-failures cases, past EXIT_ROUTINE_MAX_FAILURES).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Interface, Transaction, getAddress } from 'ethers';
import { REVERT_EMPTY, encodeResult, revertReason, revertWith } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import {
    createScenario,
    createTempDbFile,
    restartGraph,
    stepFor,
    stepUntil,
    stepUntilTrue,
    v2AmountOut,
    v3AmountOut,
    type Scenario,
} from '../harness/world.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { buyAndMine, buyRow, exitStateRow, listen, opEntries, opLogged, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import {
    decodeSellRaw,
    foreignTrade,
    installSellPath,
    landNextSell,
    sellRouterOf,
    sellsSubmitted,
    type DecodedSell,
} from './fixtures/AUD-EXIT-001-sell-path.ts';
import { must } from '../../helpers/must.ts';

const CHECKER_V2 = new Interface(['error RoundtripResult(uint256 buyTaxBps, uint256 sellTaxBps, uint8 status)']);

/**
 * The price probe's amount. Plan 24-17 Task 2 (AUD-EXIT-003, D-30): the probe the position's monitor
 * stored with its entry (one-thousandth of the held raw balance at arming), read from its exit_state row.
 */
function probeAmount(sc: Scenario): bigint {
    const row = buyRow(sc);
    const stored = row ? exitStateRow(sc, row.id)?.probe_amount_raw : undefined;
    if (!stored) throw new Error('probeAmount: the position has no stored price probe yet');
    return BigInt(stored);
}

/**
 * Make the node fail every token-to-WETH sell quote except the price probe's while `failing.on` is
 * set: a V2 getAmountsOut, or a V3 QuoterV2 quoteExactInputSingle, for any other amount reverts with
 * no data. Every other answer is the scenario's own constant-product quote on its current reserves.
 */
function failSellQuote(sc: Scenario, failing: { on: boolean; failed: number }): void {
    const { node, reserves } = sc;
    const token = sc.token.toLowerCase();
    const weth = sc.weth.toLowerCase();
    const probe = probeAmount(sc);
    if (sc.dex.dexType === 'v2') {
        node.setRead(sc.dex.routerAddress, 'getAmountsOut(uint256,address[])', ({ args }) => {
            const amountIn = args[0] as bigint;
            const p = (args[1] as string[]).map((a) => a.toLowerCase());
            if (p.length !== 2) return revertReason('UniswapV2Library: INVALID_PATH');
            if (p[0] === token && p[1] === weth) {
                if (failing.on && amountIn !== probe) {
                    failing.failed++;
                    return REVERT_EMPTY;
                }
                return encodeResult(['uint256[]'], [[amountIn, v2AmountOut(amountIn, reserves.token, reserves.weth)]]);
            }
            if (p[0] === weth && p[1] === token) return encodeResult(['uint256[]'], [[amountIn, v2AmountOut(amountIn, reserves.weth, reserves.token)]]);
            return REVERT_EMPTY;
        });
        return;
    }
    const fee = must(sc.feeTier, 'sc.feeTier');
    node.setRead(sc.dex.quoterAddress, 'quoteExactInputSingle((address,address,uint256,uint24,uint160))', ({ args }) => {
        const [tokenIn, tokenOut, amountIn, qFee] = args[0] as unknown as [string, string, bigint, bigint, bigint];
        if (Number(qFee) !== fee) return REVERT_EMPTY;
        const tin = tokenIn.toLowerCase();
        const tout = tokenOut.toLowerCase();
        let out: bigint;
        if (tin === token && tout === weth) {
            if (failing.on && amountIn !== probe) {
                failing.failed++;
                return REVERT_EMPTY;
            }
            out = v3AmountOut(amountIn, reserves.token, reserves.weth, fee);
        } else if (tin === weth && tout === token) out = v3AmountOut(amountIn, reserves.weth, reserves.token, fee);
        else return REVERT_EMPTY;
        return encodeResult(['uint256', 'uint160', 'uint32', 'uint256'], [out, 0n, 1, 80_000n]);
    });
}

/**
 * Run fake time in 1 s steps until `until()` holds, mining a block every 12 s that includes the
 * wallet's waiting public transactions (an approve) and never its bundles, so a private sell the
 * bot sends stays unmined. Bounded: fails if `until()` does not hold within `maxMs` of fake time.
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

/** The alerts that say a routine sell was not sent for want of a floor (D-28). */
function noFloorAlerts(from = 0): number {
    return recordedAlerts()
        .slice(from)
        .filter((a) => a.message.includes('a routine sell never uses a 0 floor')).length;
}

/**
 * A bought and armed position whose urgency exit fires while the node fails the held-amount sell
 * quote, observed until the bot sends a sell or its exit was evaluated on two polls without one.
 */
async function urgencyWithoutSellQuote(
    sc: Scenario,
): Promise<{ sellsSent: number; noFloorAlerts: number; monitorArmed: boolean; triedAgainNextPoll: boolean }> {
    await listen(sc);
    const { buy } = await buyAndMine(sc);
    await waitAntiRugArmed(sc);
    const bought =
        sc.dex.dexType === 'v2'
            ? v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token)
            : v3AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token, must(sc.feeTier, 'sc.feeTier'));
    installSellPath(sc, { bought });
    const failing = { on: true, failed: 0 };
    failSellQuote(sc, failing);
    const fromSubmit = sc.node.submitted.length;
    const fromAlert = recordedAlerts().length;
    const sellsSince = (): number => sellsSubmitted(sc).filter((s) => sc.node.submitted.findIndex((x) => x.hash === s.hash) >= fromSubmit).length;
    await runChain(sc, () => opLogged('exit.trigger.urgency'), 40 * 60_000, 'the urgency exit firing');
    await runChain(sc, () => sellsSince() > 0 || opEntries('exit.sell.no-floor').length >= 2, 120_000, 'a sell or a second evaluated poll');
    return {
        sellsSent: sellsSince(),
        noFloorAlerts: noFloorAlerts(fromAlert),
        monitorArmed: sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token),
        triedAgainNextPoll: opEntries('exit.sell.no-floor').length >= 2,
    };
}

interface SellCase {
    sell: DecodedSell;
    relayBodyMinOut: bigint;
    bought: bigint;
    trigger: string;
    /** The floor the sold amount must keep: the router's quote at the reserves of the moment, less 5 percent. */
    floor: bigint;
    /** The router's quote for the sold amount at the reserves of the moment the sell is built. */
    quote: bigint;
}

/**
 * Buy and arm a position, move the price with another wallet's trade, land the bot's private sell
 * and decode it from node.submitted and from the relay body that carried it.
 */
async function privateSell(sc: Scenario, move: 'dump' | 'pump'): Promise<SellCase> {
    const { node } = sc;
    await listen(sc);
    const { buy } = await buyAndMine(sc);
    // The arming wait first: it mines any public transaction of the wallet, so a fix that
    // approves at buy time does not stall the setup of this file.
    await waitAntiRugArmed(sc);
    expect(opLogged('exit.monitor.started')).toBe(true);
    const bought =
        sc.dex.dexType === 'v2'
            ? v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token)
            : v3AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token, must(sc.feeTier, 'sc.feeTier'));
    installSellPath(sc, { bought });
    const fromLog = recordedLogs().length;
    const fromSubmit = node.submitted.length;
    if (move === 'dump') await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
    else await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
    // The reserves the bot's sell is built against: after the other wallet's trade, before any sell.
    const atSell = { weth: sc.reserves.weth, token: sc.reserves.token };
    const { sell } = await landNextSell(sc, { fromSubmit });
    const quote =
        sc.dex.dexType === 'v2'
            ? v2AmountOut(sell.amountIn, atSell.token, atSell.weth)
            : v3AmountOut(sell.amountIn, atSell.token, atSell.weth, must(sc.feeTier, 'sc.feeTier'));
    expect(quote).toBeGreaterThan(0n);
    expect(sell.route).toBe('bundle');
    // The same transaction, as the relay received it in eth_sendBundle.
    const bodies = node.relay
        .filter((r) => r.method === 'eth_sendBundle')
        .flatMap((r) => (r.params as Array<{ txs?: string[] }>)[0]?.txs ?? [])
        .filter((raw) => Transaction.from(raw).hash === sell.hash);
    expect(bodies.length).toBeGreaterThanOrEqual(1);
    const fromBody = must(decodeSellRaw(must(bodies[0], 'bodies[0]'), sellRouterOf(sc), sc.token), 'decodeSellRaw(bodies[0], sellRouterOf(sc), sc.token)');
    expect(fromBody).toEqual(expect.objectContaining({ amountIn: sell.amountIn, call: sell.call }));
    const triggers = recordedLogs()
        .slice(fromLog)
        // eslint-disable-next-line @typescript-eslint/no-base-to-string -- a log field of any type: String() keeps the text the bot logged
        .map((l) => String(l.obj?.op ?? ''))
        .filter((op) => op === 'exit.full.submitted' || op === 'exit.partial.submitted');
    expect(triggers.length).toBeGreaterThanOrEqual(1);
    return { sell, relayBodyMinOut: fromBody.minOut, bought, trigger: must(triggers[0], 'the exit trigger op'), floor: (quote * 95n) / 100n, quote };
}

describe('AUD-EXIT-001: private sells accept any output (RC-03)', () => {
    it('v2-full-private-sell-no-output-floor: a V2 stop-loss sell is sent privately with amountOutMin 0', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const c = await privateSell(sc, 'dump');
        // Setup facts, true under the bug and a fix: the whole position, through the V2 router.
        expect(c.trigger).toBe('exit.full.submitted');
        expect(c.sell).toEqual(
            expect.objectContaining({
                to: getAddress(sc.dex.routerAddress),
                call: 'swapExactTokensForETHSupportingFeeOnTransferTokens',
                amountIn: c.bought,
                tokenOut: getAddress(sc.weth),
                recipient: getAddress(sc.wallet.address),
            }),
        );

        // closes-finding: AUD-EXIT-001
        fixedBug(ctx, 'AUD-EXIT-001', {
            claim: 'v2-full-private-sell-no-output-floor',
            correct: { outputFloorAtLeastQuoteLessSlippage: { submitted: true, relayBody: true } },
            actual: { outputFloorAtLeastQuoteLessSlippage: { submitted: c.sell.minOut >= c.floor, relayBody: c.relayBodyMinOut >= c.floor } },
        });
        // AC-37: the floor is the integer-bps floor of the fresh quote (500 bps, rounded down) and never above it.
        expect([c.sell.minOut, c.relayBodyMinOut]).toEqual([c.floor, c.floor]);
        expect(c.sell.minOut <= c.quote).toBe(true);
        expect(opEntries('exit.trigger.stop-loss').length).toBeGreaterThanOrEqual(1);
        await stepUntilTrue(() => must(buyRow(sc), 'buyRow(sc)').status === 'sold', { what: 'the position closing', maxSteps: 20_000 });
    });

    it('v3-full-private-sell-no-output-floor: a V3 stop-loss sell is sent privately with amountOutMinimum 0', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
        const c = await privateSell(sc, 'dump');
        expect(c.trigger).toBe('exit.full.submitted');
        // (Who receives the WETH is AUD-EXIT-027's claim, proven in that file.)
        expect(c.sell).toEqual(
            expect.objectContaining({
                to: getAddress(sc.dex.swapRouterAddress),
                call: 'multicall/exactInputSingle',
                amountIn: c.bought,
                tokenOut: getAddress(sc.weth),
            }),
        );

        // closes-finding: AUD-EXIT-001
        fixedBug(ctx, 'AUD-EXIT-001', {
            claim: 'v3-full-private-sell-no-output-floor',
            correct: { outputFloorAtLeastQuoteLessSlippage: { submitted: true, relayBody: true } },
            actual: { outputFloorAtLeastQuoteLessSlippage: { submitted: c.sell.minOut >= c.floor, relayBody: c.relayBodyMinOut >= c.floor } },
        });
        // AC-37: the floor is the integer-bps floor of the fresh quote (500 bps, rounded down) and never above it.
        expect([c.sell.minOut, c.relayBodyMinOut]).toEqual([c.floor, c.floor]);
        expect(c.sell.minOut <= c.quote).toBe(true);
        expect(opEntries('exit.trigger.stop-loss').length).toBeGreaterThanOrEqual(1);
        await stepUntilTrue(() => must(buyRow(sc), 'buyRow(sc)').status === 'sold', { what: 'the position closing', maxSteps: 20_000 });
    });

    it('v2-partial-private-sell-no-output-floor: a V2 take-profit partial sell is sent privately with amountOutMin 0', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { PARTIAL_SELL_TARGETS: '2x:25' } });
        const c = await privateSell(sc, 'pump');
        expect(c.trigger).toBe('exit.partial.submitted');
        expect(c.sell).toEqual(
            expect.objectContaining({
                to: getAddress(sc.dex.routerAddress),
                call: 'swapExactTokensForETHSupportingFeeOnTransferTokens',
                amountIn: (c.bought * 25n) / 100n,
            }),
        );

        // closes-finding: AUD-EXIT-001
        fixedBug(ctx, 'AUD-EXIT-001', {
            claim: 'v2-partial-private-sell-no-output-floor',
            correct: { outputFloorAtLeastQuoteLessSlippage: { submitted: true, relayBody: true } },
            actual: { outputFloorAtLeastQuoteLessSlippage: { submitted: c.sell.minOut >= c.floor, relayBody: c.relayBodyMinOut >= c.floor } },
        });
        // AC-37: the floor is the integer-bps floor of the fresh quote (500 bps, rounded down) and never above it.
        expect([c.sell.minOut, c.relayBodyMinOut]).toEqual([c.floor, c.floor]);
        expect(c.sell.minOut <= c.quote).toBe(true);
        await stepUntilTrue(() => opLogged('exit.partial.executed'), { what: 'the partial sell confirming', maxSteps: 20_000 });
    });

    it('v3-partial-private-sell-no-output-floor: a V3 take-profit partial sell is sent privately with amountOutMinimum 0', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3', overrides: { PARTIAL_SELL_TARGETS: '2x:25' } });
        const c = await privateSell(sc, 'pump');
        expect(c.trigger).toBe('exit.partial.submitted');
        expect(c.sell).toEqual(
            expect.objectContaining({ to: getAddress(sc.dex.swapRouterAddress), call: 'multicall/exactInputSingle', amountIn: (c.bought * 25n) / 100n }),
        );

        // closes-finding: AUD-EXIT-001
        fixedBug(ctx, 'AUD-EXIT-001', {
            claim: 'v3-partial-private-sell-no-output-floor',
            correct: { outputFloorAtLeastQuoteLessSlippage: { submitted: true, relayBody: true } },
            actual: { outputFloorAtLeastQuoteLessSlippage: { submitted: c.sell.minOut >= c.floor, relayBody: c.relayBodyMinOut >= c.floor } },
        });
        // AC-37: the floor is the integer-bps floor of the fresh quote (500 bps, rounded down) and never above it.
        expect([c.sell.minOut, c.relayBodyMinOut]).toEqual([c.floor, c.floor]);
        expect(c.sell.minOut <= c.quote).toBe(true);
        await stepUntilTrue(() => opLogged('exit.partial.executed'), { what: 'the partial sell confirming', maxSteps: 20_000 });
    });

    // Plan 24-16 Task 1 (OD-14, D-28; plan check round 1): a routine exit with no usable sell quote.
    // The urgency exit needs no price move, so it fires on the poll after the 30-minute window while
    // the node fails every sell quote of the held amount (the price probe still answers). Correct: no
    // sell is sent, one alert says so, the monitor stays armed and the next poll evaluates the exit
    // again. Today the bot quotes nothing for the sell and sends it privately with a 0 floor.
    it(
        'v2-routine-sell-no-sell-quote-sends-zero-floor: a V2 urgency exit whose held-amount sell quote fails is sent with no floor',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const r = await urgencyWithoutSellQuote(sc);

            // closes-finding: AUD-EXIT-001
            fixedBug(ctx, 'AUD-EXIT-001', {
                claim: 'v2-routine-sell-no-sell-quote-sends-zero-floor',
                correct: { sellsSent: 0, noFloorAlerts: 1, monitorArmed: true, triedAgainNextPoll: true },
                actual: r,
            });
        },
    );

    it(
        'v3-routine-sell-no-sell-quote-sends-zero-floor: a V3 urgency exit whose held-amount sell quote fails is sent with no floor',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
            const r = await urgencyWithoutSellQuote(sc);

            // closes-finding: AUD-EXIT-001
            fixedBug(ctx, 'AUD-EXIT-001', {
                claim: 'v3-routine-sell-no-sell-quote-sends-zero-floor',
                correct: { sellsSent: 0, noFloorAlerts: 1, monitorArmed: true, triedAgainNextPoll: true },
                actual: r,
            });
        },
    );

    // Plan 24-16 Task 1 (review L379@0b6e6a0, plan check round 1): a V2 position whose buy measured a
    // 5 percent sell tax (the HoneypotChecker round trip RoundtripResult(0, 500, 0x07), under the ETH
    // maximum of 10 percent) takes a stop-loss exit. A reserve quote of the gross held amount
    // overstates what a fee-on-transfer sell pays, so the floor must come from the quote of the
    // amount the pair receives: getAmountsOut(held x 9500 / 10000), less the 5 percent slippage,
    // rounded down. Today the sell carries amountOutMin 0.
    it('v2-taxed-routine-sell-no-net-floor: a V2 stop-loss sell of a position with a measured 5 percent sell tax carries no net-of-tax floor', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node } = sc;
        node.setRead(sc.checker, 'checkV2(address,address,uint256)', ({ args }) => {
            if (String(args[1]).toLowerCase() !== sc.token.toLowerCase()) return revertWith(CHECKER_V2.encodeErrorResult('RoundtripResult', [0n, 0n, 0]));
            return revertWith(CHECKER_V2.encodeErrorResult('RoundtripResult', [0n, 500n, 7]));
        });
        // The setup's fact: the tax is under the chain's maximum, so the buy goes through.
        expect(Number(process.env.ETH_MAX_SELL_TAX_BPS)).toBeGreaterThan(500);
        await listen(sc);
        const { buy } = await buyAndMine(sc);
        await waitAntiRugArmed(sc);
        const bought = v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token);
        installSellPath(sc, { bought });
        const fromSubmit = node.submitted.length;
        await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
        const atSell = { weth: sc.reserves.weth, token: sc.reserves.token };
        const { sell } = await landNextSell(sc, { fromSubmit });
        expect(sell).toEqual(expect.objectContaining({ route: 'bundle', amountIn: bought }));
        const netQuote = v2AmountOut((bought * 9_500n) / 10_000n, atSell.token, atSell.weth);
        const netFloor = (netQuote * 9_500n) / 10_000n;

        // closes-finding: AUD-EXIT-001
        fixedBug(ctx, 'AUD-EXIT-001', {
            claim: 'v2-taxed-routine-sell-no-net-floor',
            correct: { amountOutMin: netFloor },
            actual: { amountOutMin: sell.minOut },
        });
        // AC-37: the floor is never above its (net) quote, nor above the gross quote.
        expect(sell.minOut <= netQuote && netQuote <= v2AmountOut(bought, atSell.token, atSell.weth)).toBe(true);
        expect(opEntries('exit.sell-tax.assumed-max')).toEqual([]);
        await stepUntilTrue(() => must(buyRow(sc), 'buyRow(sc)').status === 'sold', { what: 'the position closing', maxSteps: 20_000 });
    });

    // Plan 24-16 Task 1 (plan check rounds 3 and 4; threat T-24-11614): a no-floor poll is never a
    // failed exit. The urgency exit is due on every poll; the node fails the held-amount sell quote on
    // EXIT_ROUTINE_MAX_FAILURES + 2 consecutive polls (7 at the default 5). Correct: no sell, the quote
    // requested on every one of those polls (never skipped by the routine pause), exit_failure_count 0,
    // no pause and no pause alert, one no-floor alert (first poll) and one streak alert
    // (EXIT_NULL_QUOTE_ALERT_COUNT), two alerts in all; then, with the quote answered, one sell whose
    // amountOutMin is the floor of that quote, and the streak reset. At the fix's parent the 0-floor
    // sell goes out on the first poll (RED in the 24-16 SUMMARY), and it fails under the named
    // mutations "the no-floor outcome goes through keepMonitoringFailedHeld" and "the no-floor alert is
    // sent on every no-floor poll".
    async function retriesPastRoutineMaxFailures(sc: Scenario): Promise<void> {
        const maxFailures = Number(process.env.EXIT_ROUTINE_MAX_FAILURES);
        const alertAt = Number(process.env.EXIT_NULL_QUOTE_ALERT_COUNT);
        const polls = maxFailures + 2;
        expect(maxFailures).toBe(5);
        expect(alertAt).toBeLessThanOrEqual(polls);
        await listen(sc);
        const { buy } = await buyAndMine(sc);
        await waitAntiRugArmed(sc);
        const bought =
            sc.dex.dexType === 'v2'
                ? v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token)
                : v3AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token, must(sc.feeTier, 'sc.feeTier'));
        installSellPath(sc, { bought });
        const tradeId = must(buyRow(sc), 'buyRow(sc)').id;
        const failing = { on: true, failed: 0 };
        failSellQuote(sc, failing);
        const fromSubmit = sc.node.submitted.length;
        const sellsSince = (): number => sellsSubmitted(sc).filter((s) => sc.node.submitted.findIndex((x) => x.hash === s.hash) >= fromSubmit).length;
        // The alert window opens before the urgency exit fires: its first no-floor poll can follow the
        // trigger within the same fake-clock step (plan 24-16 Task 4: with approve-at-buy settled, the
        // exit's lock and approval reads add no RPC round trip between them), and no exit alert can
        // come before the trigger.
        const fromAlert = recordedAlerts().length;
        await runChain(sc, () => opLogged('exit.trigger.urgency'), 40 * 60_000, 'the urgency exit firing');
        await runChain(
            sc,
            () => opEntries('exit.sell.no-floor').length >= polls || sellsSince() > 0 || opLogged('exit.routine.paused-skip'),
            polls * 5_000 + 60_000,
            `${polls} polls without a sell quote`,
        );
        const windowAlerts = recordedAlerts()
            .slice(fromAlert)
            .map((a) => a.message);

        expect(sellsSince()).toBe(0);
        expect(opEntries('exit.sell.no-floor')).toHaveLength(polls);
        expect(failing.failed).toBe(polls);
        expect(opEntries('exit.routine.paused-skip')).toEqual([]);
        expect(opEntries('exit.failed.held')).toEqual([]);
        expect(opEntries('exit.failed.held.routine-paused')).toEqual([]);
        const counted = sc.graph.db.prepare('SELECT exit_failure_count AS n FROM exit_state WHERE trade_id = ?').get(tradeId) as { n: number };
        expect(counted.n).toBe(0);
        expect(sc.graph.exitEngine.isRoutinePaused('eth', sc.token)).toBe(false);
        expect(windowAlerts.some((m) => m.includes('EXIT ROUTINE PAUSED'))).toBe(false);
        expect(windowAlerts.filter((m) => m.includes('a routine sell never uses a 0 floor (D-28); retrying every poll'))).toHaveLength(1);
        expect(windowAlerts.filter((m) => m.includes('consecutive exit polls without a usable sell quote'))).toHaveLength(1);
        expect(opEntries('exit.sell-quote.null-streak')).toEqual([expect.objectContaining({ streak: alertAt, threshold: alertAt })]);
        expect(windowAlerts).toHaveLength(2);
        expect(sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token)).toBe(true);

        // The quote answers again: the next poll sells, floored at its quote.
        failing.on = false;
        const atSell = { weth: sc.reserves.weth, token: sc.reserves.token };
        const { sell } = await landNextSell(sc, { fromSubmit });
        const quote =
            sc.dex.dexType === 'v2'
                ? v2AmountOut(bought, atSell.token, atSell.weth)
                : v3AmountOut(bought, atSell.token, atSell.weth, must(sc.feeTier, 'sc.feeTier'));
        expect(sell).toEqual(expect.objectContaining({ route: 'bundle', amountIn: bought, minOut: (quote * 9_500n) / 10_000n }));
        expect(sellsSince()).toBe(1);
        expect(opEntries('exit.sell-quote.recovered')).toEqual([expect.objectContaining({ afterPolls: polls })]);
        await stepUntilTrue(() => must(buyRow(sc), 'buyRow(sc)').status === 'sold', { what: 'the position closing', maxSteps: 20_000 });
    }

    it(
        'no-sell-quote-retries-past-routine-max-failures: a V2 urgency exit with no sell quote for 7 polls is never counted or paused, and sells floored once the quote answers',
        { timeout: 120_000 },
        async () => {
            await retriesPastRoutineMaxFailures(await createScenario({ chain: 'eth', dexType: 'v2' }));
        },
    );

    it(
        'no-sell-quote-retries-past-routine-max-failures-v3: a V3 urgency exit with no QuoterV2 sell quote for 7 polls is never counted or paused, and sells floored once the quote answers',
        { timeout: 120_000 },
        async () => {
            await retriesPastRoutineMaxFailures(await createScenario({ chain: 'eth', dexType: 'v3' }));
        },
    );

    // Plan 24-16 Task 1 (review L379@0b6e6a0): a V2 position resumed after a restart has no measured
    // sell tax (exit_state does not carry it until 24-17's sell_tax_bps), so its floor is computed net
    // of the chain's ETH_MAX_SELL_TAX_BPS (the most the buy gate allowed), logged once
    // (exit.sell-tax.assumed-max). At the fix's parent the floor is 0 (RED in the 24-16 SUMMARY).
    it(
        'resumed-v2-position-assumes-max-sell-tax: a V2 position resumed with no measured sell tax floors its sell net of the chain maximum, logged once',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
            const { node } = sc;
            await listen(sc);
            const { buy } = await buyAndMine(sc);
            await waitAntiRugArmed(sc);
            const bought = v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token);
            installSellPath(sc, { bought });
            // Plan 24-17 Task 3 (D-30): arming now stores the buy's measured sell tax (exit_state.sell_tax_bps)
            // and resume reads it back; this case's position is one with none stored (a row from before 24-17,
            // or a buy with no verdict), so the test clears it in its own temp database before the restart.
            const tradeId = must(buyRow(sc), 'buyRow(sc)').id;
            sc.graph.db.prepare('UPDATE exit_state SET sell_tax_bps = NULL WHERE trade_id = ?').run(tradeId);
            await restartGraph(sc);
            const fromLog = recordedLogs().length;
            await stepUntil(sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]));
            await stepUntilTrue(() => opLogged('exit.monitor.resumed', fromLog), { what: 'the restarted bot resuming the exit monitor' });
            const fromSubmit = node.submitted.length;
            await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
            const atSell = { weth: sc.reserves.weth, token: sc.reserves.token };
            const { sell } = await landNextSell(sc, { fromSubmit });
            const maxTax = BigInt(sc.ctx.chain.honeypotChecker.maxSellTaxBps);
            expect(maxTax).toBe(1_000n);
            const netQuote = v2AmountOut((bought * (10_000n - maxTax)) / 10_000n, atSell.token, atSell.weth);
            expect(sell).toEqual(expect.objectContaining({ route: 'bundle', amountIn: bought, minOut: (netQuote * 9_500n) / 10_000n }));
            expect(opEntries('exit.sell-tax.assumed-max', fromLog)).toEqual([expect.objectContaining({ assumedSellTaxBps: 1_000, measured: null })]);
            await stepUntilTrue(() => must(buyRow(sc), 'buyRow(sc)').status === 'sold', { what: 'the position closing', maxSteps: 20_000 });
        },
    );
});
