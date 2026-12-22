// test/realpath/exitPricing.test.ts
// Phase 24 plan 24-17 Task 2 (AC-39, R6 boundary and precision edges; AUD-EXIT-003, OD-36, D-30;
// UFV-09 contradicted, operator re-ruling D-60 "Keep D-30 as written"; review L403@0b6e6a0).
//
// The exit monitor's price is WETH wei per WHOLE token: one token -> WETH quote of a probe of
// one-thousandth of the held raw balance (at least 1 raw unit), with the token's decimals read once,
// both stored with the entry (src/exitEngine.ts probePricePerToken, startExitMonitor). This file proves,
// on the real path (a real ETH V2 snipe through the real listener, safety, Flashbots bundle and
// migrated database; the node answers every quote):
//   - the price is right for tokens with 0, 6, 9 and 18 decimals at a known pool price;
//   - a 25 percent price drop fires the 25 percent stop-loss (a 0-decimal token, where the old probe,
//     the buy amount's wei read as 1e16 whole tokens, saturated the pool and read a 25 percent drop as
//     about 13 percent, so the stop fired only near a 44 percent drop);
//   - a price exactly at the stop-loss threshold behaves as today's comparison does (<= fires);
//   - a 0 or non-finite baseline is rejected (the monitor stays unbaselined) and re-probed, so the
//     stop-loss still fires once a usable baseline exists;
//   - with the probe quote null and the held-amount sell quote available, a due urgency exit sends one
//     sell with its D-28 floor; with both unusable, nothing is sent and 24-16's no-floor alert fires;
//   - the dashboard value is unchanged in meaning: GET /api/positions shows queryPrice(held token base
//     units) / 1e18 ETH (queryPrice keeps "total WETH wei out for the given raw token amount"; since plan 24-28,
//     AUD-API-029, as an exact bigint).
//
// The RED run of this file against the code before the fix is recorded in the 24-17 SUMMARY (it is
// committed inside the AUD-EXIT-003 fix commit, so the suite stays green at every commit).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from './harness/capture.ts';
import { REVERT_EMPTY, encodeResult } from './harness/chain.ts';
import { v2Dex } from './harness/v2Dex.ts';
import { createScenario, stepFor, stepUntil, v2AmountOut, type Scenario } from './harness/world.ts';
import { buyAndMine, buyRow, exitStateRow, listen, opEntries, waitAntiRugArmed } from './triage/fixtures/AUD-EXIT-002-position.ts';
import { foreignTrade, installSellPath, sellsSubmitted } from './triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { dashboardOverrides, openDashboard } from './triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { must } from '../helpers/must.ts';

const GET_AMOUNTS_OUT = 'getAmountsOut(uint256,address[])';

/** The exit monitor's price unit, exactly as probePricePerToken computes it. */
function perToken(out: bigint, probe: bigint, decimals: number): number {
    return (Number(out) / Number(probe)) * 10 ** decimals;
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

/**
 * The node answers token -> WETH quotes with `answer(amountIn)` (a bigint out, or 'fail' for a revert)
 * and WETH -> token quotes with the router's own math on the scenario reserves.
 */
function setTokenQuotes(sc: Scenario, answer: (amountIn: bigint) => bigint | 'fail'): void {
    const token = sc.token.toLowerCase();
    const weth = sc.weth.toLowerCase();
    sc.node.setRead(v2Dex(sc.dex).routerAddress, GET_AMOUNTS_OUT, ({ args }) => {
        const amountIn = args[0] as bigint;
        const p = (args[1] as unknown[]).map((a) => String(a).toLowerCase());
        if (p.length === 2 && p[0] === token && p[1] === weth) {
            const out = answer(amountIn);
            return out === 'fail' ? REVERT_EMPTY : encodeResult(['uint256[]'], [[amountIn, out]]);
        }
        if (p.length === 2 && p[0] === weth && p[1] === token)
            return encodeResult(['uint256[]'], [[amountIn, v2AmountOut(amountIn, sc.reserves.weth, sc.reserves.token)]]);
        return REVERT_EMPTY;
    });
}

interface Armed {
    sc: Scenario;
    bought: bigint;
    tradeId: number;
}

/**
 * A snipe of a token with `decimals` decimals, armed. `pool` sets the reserves before the launch;
 * `beforeArm` runs when the buy is about to be mined (after the snipe's own quotes), so a node answer
 * it installs is what the monitor's entry quote reads.
 *
 * The snipe's safety bank refuses a token whose decimals are outside 6..18 (src/utils/tokenSafety.ts),
 * so a held position in a 0- or 255-decimal token can only come from another path (a deliberate buy
 * with an override, or a position an older build bought). For those, decimals() answers 18 to the
 * snipe's checks and the case's value from the moment the buy is mined, which is what the exit monitor
 * reads at arming.
 */
async function armed(opts: {
    decimals: number;
    pool?: { weth: bigint; token: bigint };
    beforeArm?: (sc: Scenario) => void;
    overrides?: Record<string, string>;
}): Promise<Armed> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', ...(opts.overrides ? { overrides: opts.overrides } : {}) });
    const snipeDecimals = opts.decimals >= 6 && opts.decimals <= 18 ? opts.decimals : 18;
    sc.node.setRead(sc.token, 'decimals()', encodeResult(['uint8'], [snipeDecimals]));
    if (opts.pool) {
        sc.reserves.weth = opts.pool.weth;
        sc.reserves.token = opts.pool.token;
        sc.node.setRead(sc.token, 'totalSupply()', encodeResult(['uint256'], [2n * opts.pool.token]));
    }
    await listen(sc);
    const { buy } = await buyAndMine(sc, {
        beforeMine: () => {
            if (snipeDecimals !== opts.decimals) sc.node.setRead(sc.token, 'decimals()', encodeResult(['uint8'], [opts.decimals]));
            opts.beforeArm?.(sc);
        },
    });
    const bought = v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token);
    await waitAntiRugArmed(sc);
    const row = must(buyRow(sc), 'buyRow(sc)');
    expect(row.status).toBe('pending');
    return { sc, bought, tradeId: row.id };
}

/** Sell tokens from another wallet until the pool's price is `target` x what it was (the router's own math). */
async function movePriceTo(sc: Scenario, target: number): Promise<void> {
    const w0 = sc.reserves.weth;
    const t0 = sc.reserves.token;
    const ratioAfter = (x: bigint): number => (Number(w0 - v2AmountOut(x, t0, w0)) * Number(t0)) / (Number(w0) * Number(t0 + x));
    let lo = 0n;
    let hi = t0 * 4n;
    for (let i = 0; i < 200 && hi - lo > 1n; i++) {
        const mid = (lo + hi) / 2n;
        if (ratioAfter(mid) > target) lo = mid;
        else hi = mid;
    }
    await foreignTrade(sc, { sellTokens: hi });
}

describe('exit pricing (AC-39, D-30): a decimals-aware stored probe, a real price per whole token', () => {
    // Measured on Node 22 (plan 24-17): about 2 to 3 s each alone.
    it.each([0, 6, 9, 18])('the stored price is right for a token with %i decimals at a known pool price', { timeout: 60_000 }, async (decimals) => {
        // One million whole tokens against 1 ETH: about 1e12 wei per whole token.
        const pool = { weth: 10n ** 18n, token: 1_000_000n * 10n ** BigInt(decimals) };
        const { sc, bought, tradeId } = await armed({ decimals, pool });
        const row = must(exitStateRow(sc, tradeId), 'exitStateRow(sc, tradeId)');
        const probe = bought / 1000n > 0n ? bought / 1000n : 1n;
        expect(row.probe_amount_raw).toBe(probe.toString());
        expect(row.token_decimals).toBe(decimals);
        // The entry price is the router's own quote of the probe, per whole token, exactly.
        expect(row.entry_price).toBe(perToken(v2AmountOut(probe, sc.reserves.token, sc.reserves.weth), probe, decimals));
        // ... which is the pool's spot price per whole token less the 0.3 percent pool fee (the probe is a
        // negligible share of the pool): within 0.1 percent of 0.997 x spot.
        const spot = (Number(sc.reserves.weth) / Number(sc.reserves.token)) * 10 ** decimals;
        expect(Math.abs(must(row.entry_price, 'row.entry_price') / spot - 0.997)).toBeLessThan(0.001);
    });

    // Measured on Node 22 (plan 24-17): about 3 s alone.
    it(
        'a 25 percent price drop fires the 25 percent stop-loss (0 decimals, where the old probe saturated the pool), and a 20 percent drop does not',
        { timeout: 60_000 },
        async () => {
            const pool = { weth: 10n ** 18n, token: 1_000_000n };
            const { sc, bought, tradeId } = await armed({ decimals: 0, pool });
            installSellPath(sc, { bought });
            const pollMs = sc.graph.exitEngine.exitConfig.pollIntervalMs;
            expect(sc.graph.exitEngine.exitConfig.stopLossPct).toBe(25);
            expect(must(exitStateRow(sc, tradeId), 'exitStateRow(sc, tradeId)').entry_price).toBeGreaterThan(0);
            const fromLog = recordedLogs().length;
            await movePriceTo(sc, 0.8);
            await stepFor(2 * pollMs, 50);
            expect(exitTriggers(fromLog)).toEqual([]);
            await movePriceTo(sc, 0.74 / 0.8);
            await stepFor(2 * pollMs, 50);
            expect(new Set(exitTriggers(fromLog))).toEqual(new Set(['exit.trigger.stop-loss']));
            // The trigger read the real move: about 0.74 of the entry price.
            expect(String(must(opEntries('exit.trigger.stop-loss', fromLog)[0], "opEntries('exit.trigger.stop-loss', fromLog)[0]").detail)).toMatch(
                /^Fixed stop-loss at 0\.7[34]x/,
            );
        },
    );

    // Measured on Node 22 (plan 24-17): about 3 s alone.
    it("a price exactly at the stop-loss threshold fires it (today's <= comparison); one wei per token above it does not", { timeout: 60_000 }, async () => {
        let price = 4000n; // wei per raw unit (0 decimals: per whole token)
        const { sc, bought, tradeId } = await armed({
            decimals: 0,
            pool: { weth: 10n ** 18n, token: 1_000_000n },
            beforeArm: (s) => {
                setTokenQuotes(s, (amountIn) => amountIn * price);
            },
        });
        installSellPath(sc, { bought });
        const pollMs = sc.graph.exitEngine.exitConfig.pollIntervalMs;
        expect(must(exitStateRow(sc, tradeId), 'exitStateRow(sc, tradeId)').entry_price).toBe(4000);
        const fromLog = recordedLogs().length;
        price = 3001n;
        await stepFor(2 * pollMs, 50);
        expect(exitTriggers(fromLog)).toEqual([]);
        price = 3000n; // exactly 4000 x (1 - 25 / 100)
        await stepFor(pollMs + 1_000, 50);
        expect(new Set(exitTriggers(fromLog))).toEqual(new Set(['exit.trigger.stop-loss']));
    });

    // Measured on Node 22 (plan 24-17): about 3 s alone.
    it('a 0 baseline is rejected and re-probed: the monitor stays unbaselined, then baselines and its stop-loss fires', { timeout: 60_000 }, async () => {
        let price: bigint = 0n;
        const { sc, bought, tradeId } = await armed({
            decimals: 0,
            pool: { weth: 10n ** 18n, token: 1_000_000n },
            beforeArm: (s) => {
                setTokenQuotes(s, (amountIn) => amountIn * price);
            },
        });
        installSellPath(sc, { bought });
        const pollMs = sc.graph.exitEngine.exitConfig.pollIntervalMs;
        const fromLog = recordedLogs().length;
        await stepFor(2 * pollMs, 50);
        // A 0 probe price is never a baseline: still unbaselined, nothing triggered.
        expect(must(exitStateRow(sc, tradeId), 'exitStateRow(sc, tradeId)').entry_price).toBeNull();
        expect(must(exitStateRow(sc, tradeId), 'exitStateRow(sc, tradeId)').high_water_mark).toBeNull();
        expect(exitTriggers(fromLog)).toEqual([]);
        price = 1000n;
        await stepFor(pollMs + 1_000, 50);
        expect(must(exitStateRow(sc, tradeId), 'exitStateRow(sc, tradeId)').entry_price).toBe(1000);
        price = 700n;
        await stepFor(pollMs + 1_000, 50);
        expect(new Set(exitTriggers(fromLog))).toEqual(new Set(['exit.trigger.stop-loss']));
    });

    // Measured on Node 22 (plan 24-17): about 3 s alone.
    it(
        'a non-finite baseline is rejected and re-probed: an Infinity probe price is no baseline, a finite one is, and the stop-loss fires',
        { timeout: 60_000 },
        async () => {
            // 255 decimals: a quote of 1e54 wei per raw unit reads 1e54 x 10^255 per whole token, which is
            // Infinity (every quoted amount still fits a uint256).
            let price: bigint = 10n ** 54n;
            const { sc, bought, tradeId } = await armed({
                decimals: 255,
                beforeArm: (s) => {
                    setTokenQuotes(s, (amountIn) => amountIn * price);
                },
            });
            installSellPath(sc, { bought });
            const pollMs = sc.graph.exitEngine.exitConfig.pollIntervalMs;
            const fromLog = recordedLogs().length;
            await stepFor(2 * pollMs, 50);
            expect(must(exitStateRow(sc, tradeId), 'exitStateRow(sc, tradeId)').entry_price).toBeNull();
            expect(exitTriggers(fromLog)).toEqual([]);
            price = 1000n;
            await stepFor(pollMs + 1_000, 50);
            expect(must(exitStateRow(sc, tradeId), 'exitStateRow(sc, tradeId)').entry_price).toBe(1000 * 10 ** 255);
            price = 700n;
            await stepFor(pollMs + 1_000, 50);
            expect(new Set(exitTriggers(fromLog))).toEqual(new Set(['exit.trigger.stop-loss']));
        },
    );

    // Measured on Node 22 (plan 24-17): about 6 s alone (31 minutes of fake time in 1 s steps).
    it(
        'with the probe quote null and the held-amount sell quote available, a due urgency exit sends one sell with its D-28 floor',
        { timeout: 90_000 },
        async () => {
            const { sc, bought, tradeId } = await armed({ decimals: 18 });
            installSellPath(sc, { bought });
            const held = BigInt(must(exitStateRow(sc, tradeId), 'exitStateRow(sc, tradeId)').original_token_amount);
            const sellQuoteAmounts = new Set([held, (held * (10_000n - BigInt(sc.ctx.chain.honeypotChecker.maxSellTaxBps))) / 10_000n]);
            setTokenQuotes(sc, (amountIn) => (sellQuoteAmounts.has(amountIn) ? v2AmountOut(amountIn, sc.reserves.token, sc.reserves.weth) : 'fail'));
            const startedAt = must(exitStateRow(sc, tradeId), 'exitStateRow(sc, tradeId)').urgency_start_ts;
            const fromLog = recordedLogs().length;
            await stepFor(sc.graph.exitEngine.exitConfig.urgencyWindowMs + 30_000 - (Date.now() - startedAt), 1_000);
            expect(new Set(exitTriggers(fromLog))).toEqual(new Set(['exit.trigger.urgency']));
            const sells = sellsSubmitted(sc);
            expect(sells.length).toBeGreaterThanOrEqual(1);
            expect(new Set(sells.map((x) => x.amountIn))).toEqual(new Set([held]));
            expect(must(sells[0], 'sells[0]').minOut).toBeGreaterThan(0n);
            expect(must(sells[0], 'sells[0]').minOut).toBeLessThanOrEqual(v2AmountOut(held, sc.reserves.token, sc.reserves.weth));
        },
    );

    // Measured on Node 22 (plan 24-17): about 6 s alone.
    it(
        'with the probe quote and the held-amount sell quote both unusable, a due urgency exit sends nothing and the no-floor alert fires',
        { timeout: 90_000 },
        async () => {
            const { sc, tradeId } = await armed({ decimals: 18 });
            const fromAlert = recordedAlerts().length;
            const fromSubmit = sc.node.submitted.length;
            setTokenQuotes(sc, () => 'fail');
            const startedAt = must(exitStateRow(sc, tradeId), 'exitStateRow(sc, tradeId)').urgency_start_ts;
            const fromLog = recordedLogs().length;
            await stepFor(sc.graph.exitEngine.exitConfig.urgencyWindowMs + 30_000 - (Date.now() - startedAt), 1_000);
            expect(exitTriggers(fromLog).length).toBeGreaterThanOrEqual(1);
            expect(new Set(exitTriggers(fromLog))).toEqual(new Set(['exit.trigger.urgency']));
            expect(opEntries('exit.sell.no-floor', fromLog).length).toBeGreaterThanOrEqual(1);
            expect(sellsSubmitted(sc)).toEqual([]);
            expect(sc.node.submitted.slice(fromSubmit).filter((t) => t.route === 'bundle')).toEqual([]);
            expect(
                recordedAlerts()
                    .slice(fromAlert)
                    .some((a) => a.message.includes('[EXIT NOT SENT]')),
            ).toBe(true);
            expect(must(buyRow(sc), 'buyRow(sc)').status).toBe('pending');
        },
    );

    // Measured on Node 22 (plan 24-17): about 3 s alone.
    it('the dashboard value keeps its meaning: GET /api/positions shows queryPrice(held token base units) / 1e18 ETH', { timeout: 60_000 }, async () => {
        const { sc, bought } = await armed({ decimals: 18, overrides: { ...(await dashboardOverrides()) } });
        const { dash, cookie } = await openDashboard(sc);
        const r = await stepUntil(dash.request('GET', '/api/positions', { cookie }));
        expect(r.status).toBe(200);
        const [p] = (r.body as { positions: Array<Record<string, unknown>> }).positions;
        // queryPrice(held) is the router's quote of the held amount; the route shows it in wei (plan 24-28 Task 3,
        // AUD-API-029: the exact integer, was the quote rounded through a Number) and in ETH.
        const quotedWei = v2AmountOut(bought, sc.reserves.token, sc.reserves.weth);
        expect(p).toMatchObject({ valueWei: quotedWei.toString(), currentPrice: Number(quotedWei) / 1e18, priceStale: false });
    });

    // Plan 27-21 Task 3 (AUD-API-012; D-22, AC-37, AC-38): the exit poll keeps the per-token probe price it already
    // computes in memory (lastQuote), with no read of its own, and the dashboard broadcast's values
    // (buildPositionsWithLivePrices with reuseExitQuotes) take the position's value from it while it is fresh: the
    // price times the held amount, with no quote of the held amount. GET /api/positions (the case above) still quotes.
    it(
        'the exit poll keeps its probe price in memory and the dashboard broadcast values the position with it, quoting nothing itself',
        { timeout: 60_000 },
        async () => {
            const { sc, bought, tradeId } = await armed({ decimals: 18 });
            const exitEngine = await import('../../src/exit/exitEngine.ts');
            const { buildPositionsWithLivePrices } = await import('../../src/api/helpers/positions.ts');
            await stepFor(2 * exitEngine.exitConfig.pollIntervalMs);

            // The poll's own quote of the stored probe, in its own unit (probePricePerToken).
            const probe = BigInt(
                must(must(exitStateRow(sc, tradeId), 'exitStateRow(sc, tradeId)').probe_amount_raw, 'exitStateRow(sc, tradeId).probe_amount_raw'),
            );
            const q = exitEngine.liveExitState({ kind: 'trade', tradeId })?.lastQuote;
            expect(q).toMatchObject({ pricePerToken: perToken(v2AmountOut(probe, sc.reserves.token, sc.reserves.weth), probe, 18), decimals: 18 });
            expect(Date.now() - must(q, 'q').at).toBeLessThanOrEqual(2 * exitEngine.exitConfig.pollIntervalMs);

            // The broadcast's values: no getAmountsOut of the held amount reaches the node.
            const router = v2Dex(sc.dex).routerAddress.toLowerCase();
            const heldWord = bought.toString(16).padStart(64, '0');
            const heldQuotes = (): number =>
                sc.node.callLog.filter((c) => c.method === 'eth_call' && c.to === router && c.data?.slice(10, 74) === heldWord).length;
            const before = heldQuotes();
            const [p] = await stepUntil(buildPositionsWithLivePrices([sc.ctx], { reuseExitQuotes: true }));
            expect(heldQuotes(), 'no quote of the held amount').toBe(before);
            const valueWei = BigInt(Math.round((must(q, 'q').pricePerToken * Number(bought)) / 10 ** 18));
            expect(p).toMatchObject({ tradeId, valueWei: valueWei.toString(), currentPrice: Number(valueWei) / 1e18, priceStale: false, valueReason: null });
        },
    );
});
