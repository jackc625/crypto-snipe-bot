// test/realpath/triage/AUD-EXIT-003.test.ts
// Phase 23 plan 23-07 Task 2 (AUDIT-02, RC-08): AUD-EXIT-003, the exit price signal is not a price.
// A fixed probe (the ETH buy amount in wei, reused as a raw TOKEN amount) is quoted token -> WETH,
// and the ratio of two quote outputs (current / entry) drives every exit decision.
//
// The sites (src/exitEngine.ts): startExitMonitor computes buyAmountWei = parseEther(buyAmount)
// and passes it to queryPrice as amountIn of a token -> WETH quote; entryPrice is that output, and
// pollExitStrategy divides each later output by it (priceMultiple). Only a null entry is
// rejected; a 0 entry is kept. A null quote returns 'continue' before every check, including the
// 30-minute urgency exit.
//
// Proven on the real path (a real ETH V2 snipe through the real listener, safety, Flashbots bundle
// and database; quotes from the router's own constant-product math on the scenario reserves):
//   - probe-is-eth-buy-wei-as-token-amount (sub-claim 1): for a token with 9 decimals, every
//     exit quote's amountIn is parseEther(snipe amount), 1e16 raw units, i.e. 10,000,000 whole
//     tokens: the ETH amount is used as a raw token amount, with no decimals read.
//   - zero-entry-infinite-ratio-fires-every-partial-tier (sub-claim 4, Infinity half): a high
//     supply 18-decimal token (1 quadrillion tokens in a 1 ETH pool, a common meme-coin shape)
//     with a 0.001 snipe: the 1e15 probe quotes 0 at the monitor's start (real V2 integer math), and
//     0 is kept as the entry price. Another buyer then moves the price up 1 percent, the probe
//     quotes 1, priceMultiple is Infinity, and every partial tier (2x and 5x) is sold at once.
//   - zero-entry-nan-ratio-fires-stop-loss (sub-claim 4, NaN half): the same pool with no price
//     move: the probe quotes 0 again, 0/0 is NaN, the fixed stop price is 0 and 0 <= 0, so the
//     stop-loss sells the whole position on the first tick.
//   - null-quote-suppresses-urgency-exit (the evidence row "a null quote returns continue before
//     every check, including the 30-minute urgency exit"): every exit quote fails (the provider's
//     rate-limit answer) for 31 minutes after the buy; the urgency exit never fires.
// Each marker measures the harm (what was sold, or whether an exit fired, against what the real
// price did), so every fix shape the recommendation names reads "looks fixed" (D-08). Two wrong
// fixes are kept from reading "looks fixed" (review WR-16):
//   - sub-claim 1 measures that the exit price fits the position, not only that the probe changed:
//     every exit quote's amountIn lies between 1 and 100 percent of the position (or, with no exit
//     quote at all, the pool's reserves are read directly). A probe of parseUnits(buy amount,
//     decimals) reads the decimals but still reuses the ETH amount as a token count (0.01 tokens of
//     the 9-decimal token, a few-wei quote), and reads as the bug.
//   - the zero-entry claims also measure that the position is still protected: a live exit-monitor
//     timer, or an alert about this position saying it is unprotected. A fix that treats a 0 entry
//     like null (log and return) sells nothing, but leaves the position unmonitored (AUD-EXIT-002's
//     harm), and reads "the failure changed".
// The sell side of the chain comes from fixtures/AUD-EXIT-001-sell-path.ts, computed from mined
// transactions.
//
// Needs a fork (AC-16, recorded with --needs-fork): sub-claim 2 (the quote saturates and the ratio
// tracks about the square root of the price when the probe is large against a thin pool's token
// reserve) and sub-claim 3 (a few-wei quote moves priceMultiple in large steps) depend on how real
// tokens and pools answer (decimals, supply, depth and fee-on-transfer), which the synthetic pool
// cannot show honestly.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.
//
// Phase 24 plan 24-17 Task 2 (OD-36, D-30; UFV-09 contradicted, operator re-ruling D-60 "Keep D-30 as
// written"): fixed. The probe is one-thousandth of the held raw balance at arming (at least 1 raw unit),
// stored with the token's decimals; the exit price is WETH wei per whole token (probePricePerToken); a 0,
// NaN or Infinity baseline is rejected and re-probed; the urgency exit fires on schedule without a price.
// The four claims are converted to fixedBug with `correct` unchanged. Two measurements move with the
// ruling (recorded in the commit body and SUMMARY):
//   - probe-is-eth-buy-wei-as-token-amount: "fits the position" was 1 to 100 percent of it; D-30 rules
//     the probe at one-thousandth of the held balance, so the lower bound is now that (floor of the
//     position / 1000, at least 1 raw unit). It still refuses the WR-16 wrong fix (parseUnits of the buy
//     amount: 0.01 tokens, about 1e-11 of this position).
//   - null-quote-suppresses-urgency-exit: the node fails every token -> WETH quote EXCEPT the held-amount
//     sell quote (whose amount-in is the position's held balance, or that balance net of the sell tax the
//     V2 floor assumes), so the correct outcome, a sell sent, carries its D-28 floor; with the fix
//     reversed the old probe (the buy amount's wei) fails too and the claim fails on its label.
// Details after each marker, old -> new, are listed in the commit body.

import { describe, expect, it } from 'vitest';
import { Interface, Wallet, ethers, getAddress, parseEther } from 'ethers';
import { encodeResult } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, v2AmountOut, type Scenario } from '../harness/world.ts';
import {
    V2_ROUTER,
    buyAndMine,
    buyRow,
    exitQuotes,
    exitStateRow,
    listen,
    opEntries,
    opLogged,
    settleApproveAtBuy,
    waitAntiRugArmed,
} from './fixtures/AUD-EXIT-002-position.ts';
import { driveExits, installSellPath, sellsSubmitted } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { REVERT_EMPTY } from '../harness/chain.ts';
import { must } from '../../helpers/must.ts';

const PAIR_EVENTS = new Interface([
    'event Sync(uint112 reserve0, uint112 reserve1)',
    'event Swap(address indexed sender, uint256 amount0In, uint256 amount1In, uint256 amount0Out, uint256 amount1Out, address indexed to)',
]);
const QUADRILLION = 10n ** 33n; // 1e15 whole tokens at 18 decimals
/** An alert telling the operator a position has no exit monitoring (any wording a fix might use). */
const UNPROTECTED = /unprotected|unmonitored|not monitored|no exit monitor|monitor (not started|failed)|exit monitor.*(fail|not)/i;

/**
 * The position is still protected: a live exit-monitor timer in the bot's real registry, or an
 * alert since `fromAlert` that names this token (address or symbol) and says it is unprotected.
 */
function stillProtected(sc: Scenario, fromAlert: number): boolean {
    if (sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token)) return true;
    return recordedAlerts()
        .slice(fromAlert)
        .some((a) => UNPROTECTED.test(a.message) && (a.message.toLowerCase().includes(sc.token.toLowerCase()) || a.message.includes('RPLT')));
}

/** A pool of 1 ETH and 1 quadrillion tokens (a common meme-coin shape), set before the launch. */
function highSupplyPool(sc: Scenario): void {
    sc.reserves.weth = parseEther('1');
    sc.reserves.token = QUADRILLION;
    // The pair holds half the supply (a real token's supply covers what the pair holds).
    sc.node.setRead(sc.token, 'totalSupply()', encodeResult(['uint256'], [2n * QUADRILLION]));
}

/**
 * Another wallet buys `ethIn` of the token on the router: a real signed swapExactETHForTokens,
 * mined with its Swap and Sync logs, and the pool's reserves move by the router's own math.
 */
async function foreignBuy(sc: Scenario<'v2'>, ethIn: bigint): Promise<void> {
    const buyer = new Wallet(ethers.id('realpath.aud-exit-003.other-buyer'));
    sc.node.setBalance(buyer.address, parseEther('10'));
    const out = v2AmountOut(ethIn, sc.reserves.weth, sc.reserves.token);
    const raw = await buyer.signTransaction({
        chainId: 1,
        nonce: 0,
        to: sc.dex.routerAddress,
        value: ethIn,
        gasLimit: 200_000n,
        type: 2,
        maxFeePerGas: 60_000_000_000n,
        maxPriorityFeePerGas: 1_000_000_000n,
        data: V2_ROUTER.encodeFunctionData('swapExactETHForTokens', [0n, [sc.weth, sc.token], buyer.address, BigInt(Math.floor(Date.now() / 1000) + 600)]),
    });
    const hash = sc.node.addForeignTransaction(raw);
    sc.reserves.weth += ethIn;
    sc.reserves.token -= out;
    const wethIs0 = sc.weth.toLowerCase() < sc.token.toLowerCase();
    const [r0, r1] = wethIs0 ? [sc.reserves.weth, sc.reserves.token] : [sc.reserves.token, sc.reserves.weth];
    const sync = PAIR_EVENTS.encodeEventLog('Sync', [r0, r1]);
    const swap = PAIR_EVENTS.encodeEventLog('Swap', [
        sc.dex.routerAddress,
        wethIs0 ? ethIn : 0n,
        wethIs0 ? 0n : ethIn,
        wethIs0 ? 0n : out,
        wethIs0 ? out : 0n,
        buyer.address,
    ]);
    sc.node.mine({
        include: [hash],
        logs: [
            { address: sc.pair, topics: sync.topics, data: sync.data, transactionHash: hash },
            { address: sc.pair, topics: swap.topics, data: swap.data, transactionHash: hash },
        ],
    });
}

/**
 * Buy, wait for the position's arming to finish (armPositionMonitoring runs the anti-rug arming
 * after startExitMonitor returns, whether or not a monitor started, so this holds under the bug and
 * a fix that refuses a 0 entry), and freeze the position for the sell path.
 */
async function snipeAndArm(sc: Scenario, opts: { settleApproveAtBuy?: boolean } = {}): Promise<{ bought: bigint; tradeId: number }> {
    await listen(sc);
    const { buy } = await buyAndMine(sc);
    // Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31): the arming wait leaves approve-at-buy in flight
    // (landing it takes a slot, while the zero-entry cases' first exit tick must follow the arming at
    // once and read the sell path below); their own drivers (landNextSell, driveExits) land it. A case
    // whose window must hold no transaction of the bot lands it here, after the sell path is in place.
    const fromLog = recordedLogs().length;
    await waitAntiRugArmed(sc, { approveAtBuy: 'leave' });
    const bought = v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token);
    const row = must(buyRow(sc), 'buyRow(sc)');
    expect(row.status).toBe('pending');
    installSellPath(sc, { bought });
    if (opts.settleApproveAtBuy) await settleApproveAtBuy(sc, { fromLog });
    return { bought, tradeId: row.id };
}

function exitTriggers(fromLog: number): string[] {
    return (
        recordedLogs()
            .slice(fromLog)
            // eslint-disable-next-line @typescript-eslint/no-base-to-string -- a log field of any type: String() keeps the text the bot logged
            .filter((l) => /^exit\.trigger\./.test(String(l.obj?.op ?? '')))
            .map((l) => String(must(l.obj, 'l.obj').op))
    );
}

describe('AUD-EXIT-003: the exit price signal is a ratio of fixed-probe quote outputs, not a price (RC-08)', () => {
    // Measured on Node 22 (plan 23-13): 1.3 to 1.8 s alone; under the full parallel npm test it timed
    // out at the 15 s realpath default once 23-13's compiler-API proofs joined the run, and its still-
    // running body then leaked into the next test (AUD-TESTI-029). The explicit limit is headroom;
    // nothing in the test changed.
    it(
        'probe-is-eth-buy-wei-as-token-amount: for a 9-decimal token every exit quote sells parseEther(snipe amount) raw token units',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const pollMs = sc.graph.exitEngine.exitConfig.pollIntervalMs;
            sc.node.setRead(sc.token, 'decimals()', encodeResult(['uint8'], [9]));
            const fromCall = sc.node.callLog.length;
            await listen(sc);
            const { buy } = await buyAndMine(sc);
            // The position in raw token units (the router's own math for the buy, as snipeAndArm computes it).
            const bought = v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token);
            // The arming wait first: it mines any public transaction of the wallet, so a fix that
            // approves at buy time does not stall the setup of this file.
            await waitAntiRugArmed(sc);
            expect(opLogged('exit.monitor.started')).toBe(true);
            const fromWindow = sc.node.callLog.length;
            await stepFor(2 * pollMs, 50);
            const quotes = exitQuotes(sc, fromCall);
            const ethBuyWei = parseEther(sc.ctx.chain.snipeAmount);
            // The exit price fits the position: every exit quote sells from one-thousandth of it (D-30's probe,
            // at least 1 raw unit) to all of it, or (no exit quote at all) the bot reads the pool's reserves
            // directly during the poll window.
            const fitsPosition = (amountIn: bigint): boolean => amountIn > 0n && amountIn >= bought / 1000n && amountIn <= bought;
            const reservesRead = sc.node.callLog
                .slice(fromWindow)
                .some((c) => c.method === 'eth_call' && c.to === sc.pair.toLowerCase() && c.selector === '0x0902f1ac');
            const exitPriceFitsPosition = quotes.length > 0 ? quotes.every((q) => fitsPosition(q.amountIn)) : reservesRead;

            // closes-finding: AUD-EXIT-003
            fixedBug(ctx, 'AUD-EXIT-003', {
                claim: 'probe-is-eth-buy-wei-as-token-amount',
                correct: { exitPriceFitsPosition: true },
                actual: { exitPriceFitsPosition },
            });
            // How it behaves now: one stored probe for the entry and every tick, one-thousandth of the held
            // balance, never the buy amount's wei; the decimals (9) stored with it; the entry price is WETH wei
            // per whole token.
            const stored = must(exitStateRow(sc, must(buyRow(sc), 'buyRow(sc)').id), 'exitStateRow(sc, buyRow(sc).id)');
            expect(stored.probe_amount_raw).toBe((bought / 1000n).toString());
            expect(stored.token_decimals).toBe(9);
            expect(quotes.length).toBeGreaterThanOrEqual(3);
            expect(quotes.every((q) => q.amountIn === bought / 1000n)).toBe(true);
            expect(quotes.some((q) => q.amountIn === ethBuyWei)).toBe(false);
            expect(stored.entry_price).toBe((Number(v2AmountOut(bought / 1000n, sc.reserves.token, sc.reserves.weth)) / Number(bought / 1000n)) * 1e9);
            expect(quotes.every((q) => q.to === getAddress(sc.dex.routerAddress) && q.tokenOut === getAddress(sc.weth))).toBe(true);
        },
    );

    // Own limit: this test drives a minute of simulated chain time in small steps. Alone it runs
    // in about 8.6 s; under the full parallel `npm test` load it went past the project's 15 s
    // default twice in a row and took 29.7 s once given room (2026-11-11), so it gets 90 s,
    // about 3x its measured run time under load.
    it(
        'zero-entry-infinite-ratio-fires-every-partial-tier: a 0 first quote is kept as the entry, a 1 percent price rise reads Infinity and both partial tiers sell at once',
        { timeout: 90_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_SNIPE_AMOUNT: '0.001', PARTIAL_SELL_TARGETS: '2x:25,5x:25' } });
            expect(sc.graph.exitEngine.exitConfig.partialSellTiers).toEqual([
                { multiple: 2, percent: 25 },
                { multiple: 5, percent: 25 },
            ]);
            highSupplyPool(sc);
            const probe = parseEther('0.001');
            const fromAlert = recordedAlerts().length;
            const { bought, tradeId } = await snipeAndArm(sc);
            // The old monitor's entry quote (the buy amount's wei as raw tokens) answered 0 for 1e15 raw tokens;
            // the D-30 probe is one-thousandth of the position and quotes above 0.
            expect(v2AmountOut(probe, sc.reserves.token, sc.reserves.weth)).toBe(0n);
            expect(v2AmountOut(bought / 1000n, sc.reserves.token, sc.reserves.weth)).toBeGreaterThan(0n);
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;

            // Before the first tick, another buyer moves the price up about 1 percent.
            const priceBefore = (sc.reserves.weth * 10n ** 18n) / sc.reserves.token;
            await foreignBuy(sc, parseEther('0.005'));
            const priceAfter = (sc.reserves.weth * 10n ** 18n) / sc.reserves.token;
            const realMultiple = Number(priceAfter) / Number(priceBefore);
            expect(realMultiple).toBeGreaterThan(1.009);
            expect(realMultiple).toBeLessThan(1.011);
            expect(v2AmountOut(probe, sc.reserves.token, sc.reserves.weth)).toBe(1n); // what the old probe read
            // One minute of the chain answering the bot (twelve poll intervals): a public approve is
            // mined in the next block and a sell bundle one slot after it is sent.
            const sold = await driveExits(sc, { fromSubmit, forMs: 60_000 });
            // Share of the position, to the nearest percent.
            const share = (amount: bigint): string => `${Math.round(Number((amount * 10_000n) / bought) / 100)}%`;

            // closes-finding: AUD-EXIT-003
            fixedBug(ctx, 'AUD-EXIT-003', {
                claim: 'zero-entry-infinite-ratio-fires-every-partial-tier',
                correct: { soldAtA1PercentRise: [] as string[], stillProtected: true },
                actual: { soldAtA1PercentRise: sold.map((s) => share(s.amountIn)), stillProtected: stillProtected(sc, fromAlert) },
            });
            // How it behaves now: a positive entry price from the D-30 probe, no trailing activation, no
            // partial or full exit for a 1 percent rise, the position still open.
            const row = must(exitStateRow(sc, tradeId), 'exitStateRow(sc, tradeId)');
            expect(row.entry_price).toBeGreaterThan(0);
            expect(Number.isFinite(row.entry_price)).toBe(true);
            expect(row.probe_amount_raw).toBe((bought / 1000n).toString());
            expect(opEntries('exit.trailing.activated', fromLog)).toEqual([]);
            expect(opEntries('exit.partial.submitted', fromLog)).toEqual([]);
            expect(sold).toEqual([]);
            expect(exitTriggers(fromLog)).toEqual([]);
            expect(must(buyRow(sc), 'buyRow(sc)').status).toBe('pending');
        },
    );

    // Measured on Node 22 (plan 23-12): 2.1 s alone, 10.2 s under the full parallel npm test once
    // 23-12's crash-fixture child processes joined the run (the realpath default is 15 s). The
    // explicit limit is headroom; nothing in the test changed.
    it(
        'zero-entry-nan-ratio-fires-stop-loss: a 0 first quote and an unchanged pool read NaN, and the stop-loss sells the whole position on the first tick',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_SNIPE_AMOUNT: '0.001' } });
            const pollMs = sc.graph.exitEngine.exitConfig.pollIntervalMs;
            highSupplyPool(sc);
            const fromAlert = recordedAlerts().length;
            const { bought, tradeId } = await snipeAndArm(sc);
            expect(v2AmountOut(parseEther('0.001'), sc.reserves.token, sc.reserves.weth)).toBe(0n);
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const reservesBefore = { ...sc.reserves };
            await stepFor(3 * pollMs, 50);
            expect(sc.reserves).toEqual(reservesBefore);

            // closes-finding: AUD-EXIT-003
            fixedBug(ctx, 'AUD-EXIT-003', {
                claim: 'zero-entry-nan-ratio-fires-stop-loss',
                correct: { exitTriggeredWithNoPriceMove: false, stillProtected: true },
                actual: { exitTriggeredWithNoPriceMove: exitTriggers(fromLog).length > 0, stillProtected: stillProtected(sc, fromAlert) },
            });
            // How it behaves now: a positive, finite entry price; no exit and nothing sent with the pool
            // unchanged; the position still open.
            const row = must(exitStateRow(sc, tradeId), 'exitStateRow(sc, tradeId)');
            expect(row.entry_price).toBeGreaterThan(0);
            expect(Number.isFinite(row.entry_price)).toBe(true);
            expect(row.original_token_amount).toBe(bought.toString());
            expect(
                sellsSubmitted(sc).filter(
                    (x) =>
                        sc.node.submitted.indexOf(
                            must(
                                sc.node.submitted.find((t) => t.hash === x.hash),
                                'sc.node.submitted.find((t) => t.hash === x.hash)',
                            ),
                        ) >= fromSubmit,
                ),
            ).toEqual([]);
            expect(must(buyRow(sc), 'buyRow(sc)').status).toBe('pending');
        },
    );

    it('null-quote-suppresses-urgency-exit: with every exit quote failing for 31 minutes after the buy, the 30-minute urgency exit never fires', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node } = sc;
        const urgencyMs = sc.graph.exitEngine.exitConfig.urgencyWindowMs;
        expect(urgencyMs).toBe(30 * 60_000);
        const { tradeId } = await snipeAndArm(sc, { settleApproveAtBuy: true });
        const startedAt = must(exitStateRow(sc, tradeId), 'exitStateRow(sc, tradeId)').urgency_start_ts;
        const fromLog = recordedLogs().length;
        const fromSubmit = node.submitted.length;
        // The node refuses every token -> WETH quote from now on EXCEPT the held-amount sell quote (the
        // amount-in is the held balance, or that balance net of the sell tax the V2 floor assumes: the
        // buy's measured tax, else the chain maximum), so only a sell's D-28 floor can be computed;
        // the price probe (any other amount) has no answer. Every other call is answered.
        const held = BigInt(must(exitStateRow(sc, tradeId), 'exitStateRow(sc, tradeId)').original_token_amount);
        const sellQuoteAmounts = new Set([held, (held * (10_000n - BigInt(sc.ctx.chain.honeypotChecker.maxSellTaxBps))) / 10_000n]);
        const token = sc.token.toLowerCase();
        const weth = sc.weth.toLowerCase();
        const refused = { fired: 0, sellQuotes: 0 };
        node.setRead(sc.dex.routerAddress, 'getAmountsOut(uint256,address[])', ({ args }) => {
            const amountIn = args[0] as bigint;
            const p = (args[1] as string[]).map((a) => a.toLowerCase());
            if (p.length === 2 && p[0] === token && p[1] === weth) {
                if (!sellQuoteAmounts.has(amountIn)) {
                    refused.fired++;
                    return REVERT_EMPTY;
                }
                refused.sellQuotes++;
                return encodeResult(['uint256[]'], [[amountIn, v2AmountOut(amountIn, sc.reserves.token, sc.reserves.weth)]]);
            }
            if (p.length === 2 && p[0] === weth && p[1] === token)
                return encodeResult(['uint256[]'], [[amountIn, v2AmountOut(amountIn, sc.reserves.weth, sc.reserves.token)]]);
            return REVERT_EMPTY;
        });
        await stepFor(urgencyMs + 60_000 - (Date.now() - startedAt), 1_000);
        expect(Date.now() - startedAt).toBeGreaterThanOrEqual(urgencyMs + 60_000);
        expect(refused.fired).toBeGreaterThanOrEqual(300);

        // closes-finding: AUD-EXIT-003
        fixedBug(ctx, 'AUD-EXIT-003', {
            claim: 'null-quote-suppresses-urgency-exit',
            correct: { urgencyExitFired: true },
            actual: { urgencyExitFired: opLogged('exit.trigger.urgency', fromLog) },
        });
        // How it behaves now: the urgency exit fired with no usable price (its detail says so), its sell
        // quoted the held amount for its D-28 floor and one private sell of the whole position was sent
        // with a floor above 0 and at most that quote.
        expect(new Set(exitTriggers(fromLog))).toEqual(new Set(['exit.trigger.urgency']));
        expect(String(must(opEntries('exit.trigger.urgency', fromLog)[0], "opEntries('exit.trigger.urgency', fromLog)[0]").detail)).toBe(
            'Urgency market sell at 30min deadline | no usable price quote',
        );
        expect(refused.sellQuotes).toBeGreaterThanOrEqual(1);
        const sells = sellsSubmitted(sc);
        expect(sells.length).toBeGreaterThanOrEqual(1);
        expect(must(sells[0], 'sells[0]').amountIn).toBe(held);
        expect(must(sells[0], 'sells[0]').minOut).toBeGreaterThan(0n);
        expect(must(sells[0], 'sells[0]').minOut).toBeLessThanOrEqual(v2AmountOut(held, sc.reserves.token, sc.reserves.weth));
        expect(node.submitted.length).toBeGreaterThan(fromSubmit);
    });
});
