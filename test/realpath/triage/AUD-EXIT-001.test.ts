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
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Interface, Transaction, getAddress, parseEther } from 'ethers';
import { REVERT_EMPTY, encodeResult, revertReason, revertWith } from '../harness/chain';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepFor, stepUntilTrue, v2AmountOut, v3AmountOut, type Scenario } from '../harness/world';
import { recordedAlerts, recordedLogs } from '../harness/capture';
import { buyAndMine, buyRow, listen, opEntries, opLogged, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position';
import { decodeSellRaw, foreignTrade, installSellPath, landNextSell, sellRouterOf, sellsSubmitted, type DecodedSell } from './fixtures/AUD-EXIT-001-sell-path';

const CHECKER_V2 = new Interface(['error RoundtripResult(uint256 buyTaxBps, uint256 sellTaxBps, uint8 status)']);

/** The price probe's amount (src/exitEngine.ts queryPrice): the snipe amount's wei, read as raw token units. */
function probeAmount(sc: Scenario): bigint {
    return parseEther(sc.ctx.chain.snipeAmount);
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
            const p = (args[1] as string[]).map((a) => String(a).toLowerCase());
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
    const fee = sc.feeTier!;
    node.setRead(sc.dex.quoterAddress, 'quoteExactInputSingle((address,address,uint256,uint24,uint160))', ({ args }) => {
        const [tokenIn, tokenOut, amountIn, qFee] = args[0] as unknown as [string, string, bigint, bigint, bigint];
        if (Number(qFee) !== fee) return REVERT_EMPTY;
        const tin = String(tokenIn).toLowerCase();
        const tout = String(tokenOut).toLowerCase();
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
            const pending = sc.node.submitted.filter((s) => s.route === 'public' && s.status === 'accepted' && s.tx.from?.toLowerCase() === wallet).map((s) => s.hash);
            sc.node.mine({ include: pending });
            lastBlock = Date.now();
        }
    }
}

/** The alerts that say a routine sell was not sent for want of a floor (D-28). */
function noFloorAlerts(from = 0): number {
    return recordedAlerts()
        .slice(from)
        .filter((a) => String(a.message).includes('a routine sell never uses a 0 floor')).length;
}

/**
 * A bought and armed position whose urgency exit fires while the node fails the held-amount sell
 * quote, observed until the bot sends a sell or its exit was evaluated on two polls without one.
 */
async function urgencyWithoutSellQuote(sc: Scenario): Promise<{ sellsSent: number; noFloorAlerts: number; monitorArmed: boolean; triedAgainNextPoll: boolean }> {
    await listen(sc);
    const { buy } = await buyAndMine(sc);
    await waitAntiRugArmed(sc);
    const bought = sc.dex.dexType === 'v2' ? v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token) : v3AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token, sc.feeTier!);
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
    const bought = sc.dex.dexType === 'v2' ? v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token) : v3AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token, sc.feeTier!);
    installSellPath(sc, { bought });
    const fromLog = recordedLogs().length;
    const fromSubmit = node.submitted.length;
    if (move === 'dump') await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
    else await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
    // The reserves the bot's sell is built against: after the other wallet's trade, before any sell.
    const atSell = { weth: sc.reserves.weth, token: sc.reserves.token };
    const { sell } = await landNextSell(sc, { fromSubmit });
    const quote = sc.dex.dexType === 'v2' ? v2AmountOut(sell.amountIn, atSell.token, atSell.weth) : v3AmountOut(sell.amountIn, atSell.token, atSell.weth, sc.feeTier!);
    expect(quote).toBeGreaterThan(0n);
    expect(sell.route).toBe('bundle');
    // The same transaction, as the relay received it in eth_sendBundle.
    const bodies = node.relay
        .filter((r) => r.method === 'eth_sendBundle')
        .flatMap((r) => ((r.params as Array<{ txs?: string[] }>)[0]?.txs ?? []))
        .filter((raw) => Transaction.from(raw).hash === sell.hash);
    expect(bodies.length).toBeGreaterThanOrEqual(1);
    const fromBody = decodeSellRaw(bodies[0], sellRouterOf(sc), sc.token)!;
    expect(fromBody).toEqual(expect.objectContaining({ amountIn: sell.amountIn, call: sell.call }));
    const triggers = recordedLogs()
        .slice(fromLog)
        .map((l) => String(l.obj?.op ?? ''))
        .filter((op) => op === 'exit.full.submitted' || op === 'exit.partial.submitted');
    expect(triggers.length).toBeGreaterThanOrEqual(1);
    return { sell, relayBodyMinOut: fromBody.minOut, bought, trigger: triggers[0], floor: (quote * 95n) / 100n };
}

describe('AUD-EXIT-001: private sells accept any output (RC-03)', () => {
    it('v2-full-private-sell-no-output-floor: a V2 stop-loss sell is sent privately with amountOutMin 0', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const c = await privateSell(sc, 'dump');
        // Setup facts, true under the bug and a fix: the whole position, through the V2 router.
        expect(c.trigger).toBe('exit.full.submitted');
        expect(c.sell).toEqual(expect.objectContaining({ to: getAddress(sc.dex.routerAddress), call: 'swapExactTokensForETH', amountIn: c.bought, tokenOut: getAddress(sc.weth), recipient: getAddress(sc.wallet.address) }));

        knownBug(ctx, 'AUD-EXIT-001', {
            claim: 'v2-full-private-sell-no-output-floor',
            correct: { outputFloorAtLeastQuoteLessSlippage: { submitted: true, relayBody: true } },
            observed: { outputFloorAtLeastQuoteLessSlippage: { submitted: false, relayBody: false } },
            actual: { outputFloorAtLeastQuoteLessSlippage: { submitted: c.sell.minOut >= c.floor, relayBody: c.relayBodyMinOut >= c.floor } },
            expectedPlain: 'A private full exit on V2 carries a minimum output of at least the pool\'s current quote less the configured slippage, so a price move before inclusion or a raised sell tax cannot take the sale for almost nothing.',
            actualPlain: 'The V2 stop-loss sell went out in the Flashbots bundle with amountOutMin 0: it would accept any output.',
        });
        expect([c.sell.minOut, c.relayBodyMinOut]).toEqual([0n, 0n]);
        expect(opEntries('exit.trigger.stop-loss').length).toBeGreaterThanOrEqual(1);
        await stepUntilTrue(() => buyRow(sc)!.status === 'sold', { what: 'the position closing', maxSteps: 20_000 });
    });

    it('v3-full-private-sell-no-output-floor: a V3 stop-loss sell is sent privately with amountOutMinimum 0', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
        const c = await privateSell(sc, 'dump');
        expect(c.trigger).toBe('exit.full.submitted');
        // (Who receives the WETH is AUD-EXIT-027's claim, proven in that file.)
        expect(c.sell).toEqual(expect.objectContaining({ to: getAddress(sc.dex.swapRouterAddress), call: 'multicall/exactInputSingle', amountIn: c.bought, tokenOut: getAddress(sc.weth) }));

        knownBug(ctx, 'AUD-EXIT-001', {
            claim: 'v3-full-private-sell-no-output-floor',
            correct: { outputFloorAtLeastQuoteLessSlippage: { submitted: true, relayBody: true } },
            observed: { outputFloorAtLeastQuoteLessSlippage: { submitted: false, relayBody: false } },
            actual: { outputFloorAtLeastQuoteLessSlippage: { submitted: c.sell.minOut >= c.floor, relayBody: c.relayBodyMinOut >= c.floor } },
            expectedPlain: 'A private full exit on V3 carries a minimum output of at least the pool\'s current quote less the configured slippage.',
            actualPlain: 'The V3 stop-loss sell went out in the Flashbots bundle as multicall(exactInputSingle) with amountOutMinimum 0: it would accept any output.',
        });
        expect([c.sell.minOut, c.relayBodyMinOut]).toEqual([0n, 0n]);
        expect(opEntries('exit.trigger.stop-loss').length).toBeGreaterThanOrEqual(1);
        await stepUntilTrue(() => buyRow(sc)!.status === 'sold', { what: 'the position closing', maxSteps: 20_000 });
    });

    it('v2-partial-private-sell-no-output-floor: a V2 take-profit partial sell is sent privately with amountOutMin 0', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { PARTIAL_SELL_TARGETS: '2x:25' } });
        const c = await privateSell(sc, 'pump');
        expect(c.trigger).toBe('exit.partial.submitted');
        expect(c.sell).toEqual(expect.objectContaining({ to: getAddress(sc.dex.routerAddress), call: 'swapExactTokensForETH', amountIn: (c.bought * 25n) / 100n }));

        knownBug(ctx, 'AUD-EXIT-001', {
            claim: 'v2-partial-private-sell-no-output-floor',
            correct: { outputFloorAtLeastQuoteLessSlippage: { submitted: true, relayBody: true } },
            observed: { outputFloorAtLeastQuoteLessSlippage: { submitted: false, relayBody: false } },
            actual: { outputFloorAtLeastQuoteLessSlippage: { submitted: c.sell.minOut >= c.floor, relayBody: c.relayBodyMinOut >= c.floor } },
            expectedPlain: 'A private partial take-profit sell on V2 carries a minimum output of at least the pool\'s current quote less the configured slippage.',
            actualPlain: 'The V2 2x take-profit sell of a quarter of the position went out in the Flashbots bundle with amountOutMin 0.',
        });
        expect([c.sell.minOut, c.relayBodyMinOut]).toEqual([0n, 0n]);
        await stepUntilTrue(() => opLogged('exit.partial.executed'), { what: 'the partial sell confirming', maxSteps: 20_000 });
    });

    it('v3-partial-private-sell-no-output-floor: a V3 take-profit partial sell is sent privately with amountOutMinimum 0', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3', overrides: { PARTIAL_SELL_TARGETS: '2x:25' } });
        const c = await privateSell(sc, 'pump');
        expect(c.trigger).toBe('exit.partial.submitted');
        expect(c.sell).toEqual(expect.objectContaining({ to: getAddress(sc.dex.swapRouterAddress), call: 'multicall/exactInputSingle', amountIn: (c.bought * 25n) / 100n }));

        knownBug(ctx, 'AUD-EXIT-001', {
            claim: 'v3-partial-private-sell-no-output-floor',
            correct: { outputFloorAtLeastQuoteLessSlippage: { submitted: true, relayBody: true } },
            observed: { outputFloorAtLeastQuoteLessSlippage: { submitted: false, relayBody: false } },
            actual: { outputFloorAtLeastQuoteLessSlippage: { submitted: c.sell.minOut >= c.floor, relayBody: c.relayBodyMinOut >= c.floor } },
            expectedPlain: 'A private partial take-profit sell on V3 carries a minimum output of at least the pool\'s current quote less the configured slippage.',
            actualPlain: 'The V3 2x take-profit sell of a quarter of the position went out in the Flashbots bundle as multicall(exactInputSingle) with amountOutMinimum 0.',
        });
        expect([c.sell.minOut, c.relayBodyMinOut]).toEqual([0n, 0n]);
        await stepUntilTrue(() => opLogged('exit.partial.executed'), { what: 'the partial sell confirming', maxSteps: 20_000 });
    });

    // Plan 24-16 Task 1 (OD-14, D-28; plan check round 1): a routine exit with no usable sell quote.
    // The urgency exit needs no price move, so it fires on the poll after the 30-minute window while
    // the node fails every sell quote of the held amount (the price probe still answers). Correct: no
    // sell is sent, one alert says so, the monitor stays armed and the next poll evaluates the exit
    // again. Today the bot quotes nothing for the sell and sends it privately with a 0 floor.
    it('v2-routine-sell-no-sell-quote-sends-zero-floor: a V2 urgency exit whose held-amount sell quote fails is sent with no floor', { timeout: 120_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const r = await urgencyWithoutSellQuote(sc);

        knownBug(ctx, 'AUD-EXIT-001', {
            claim: 'v2-routine-sell-no-sell-quote-sends-zero-floor',
            correct: { sellsSent: 0, noFloorAlerts: 1, monitorArmed: true, triedAgainNextPoll: true },
            observed: { sellsSent: 1, noFloorAlerts: 0, monitorArmed: true, triedAgainNextPoll: false },
            actual: r,
            expectedPlain: 'When the sell quote for the held amount fails, a routine V2 exit sends nothing, alerts once, keeps the position monitored and tries again on the next poll; it never sells with a 0 floor.',
            actualPlain: 'The V2 urgency exit took no sell quote and sent its private sell with amountOutMin 0 while every quote of the held amount failed.',
        });
    });

    it('v3-routine-sell-no-sell-quote-sends-zero-floor: a V3 urgency exit whose held-amount sell quote fails is sent with no floor', { timeout: 120_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
        const r = await urgencyWithoutSellQuote(sc);

        knownBug(ctx, 'AUD-EXIT-001', {
            claim: 'v3-routine-sell-no-sell-quote-sends-zero-floor',
            correct: { sellsSent: 0, noFloorAlerts: 1, monitorArmed: true, triedAgainNextPoll: true },
            observed: { sellsSent: 1, noFloorAlerts: 0, monitorArmed: true, triedAgainNextPoll: false },
            actual: r,
            expectedPlain: 'When the QuoterV2 sell quote for the held amount fails, a routine V3 exit sends nothing, alerts once, keeps the position monitored and tries again on the next poll; it never sells with a 0 floor.',
            actualPlain: 'The V3 urgency exit took no sell quote and sent its private sell with amountOutMinimum 0 while every quote of the held amount failed.',
        });
    });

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

        knownBug(ctx, 'AUD-EXIT-001', {
            claim: 'v2-taxed-routine-sell-no-net-floor',
            correct: { amountOutMin: netFloor },
            observed: { amountOutMin: 0n },
            actual: { amountOutMin: sell.minOut },
            expectedPlain: 'A routine V2 sell of a position whose buy measured a 5 percent sell tax carries a floor from the quote of the amount the pair receives (the held amount less the tax), less the configured slippage, rounded down.',
            actualPlain: 'The V2 stop-loss sell of the taxed position went out in the Flashbots bundle with amountOutMin 0.',
        });
        await stepUntilTrue(() => buyRow(sc)!.status === 'sold', { what: 'the position closing', maxSteps: 20_000 });
    });
});
