// test/realpath/triage/AUD-EXIT-026.test.ts
// Phase 24 plan 24-16 Task 2 (card OD-43, ruling D-09): AUD-EXIT-026, the public fallback's protected
// minimum rounds the slippage to a whole percent, so a fractional slippage setting is not applied
// exactly.
//
// The site (src/exitEngine.ts computePublicMinOut): keepPct = Math.max(1, Math.round(100 -
// slippage)), then quote x keepPct / 100. A 12.4 percent slippage keeps 88 percent of the quote
// instead of 87.6 percent. D-09 moves slippage maths to integer basis points (floorFromQuote,
// src/utils/minOut.ts): quote x (10000 - 1240) / 10000, rounded down.
//
// Which setting reaches it: the routine exit slippage is src/config.ts slippagePercent, a hard-coded
// whole 5; the anti-rug fallback slippage is MEV_SELL_ANTIRUG_SLIPPAGE_PCT, a decimal setting
// (envNumber integer: false) that fallbackSlippagePct uses as max(it, 10, routine). So the claim is
// reached through the anti-rug exit's public fallback with MEV_SELL_ANTIRUG_SLIPPAGE_PCT 12.4 (the
// plan's example was 2.4 percent of routine slippage, which no setting can give today; see the 24-16
// SUMMARY decisions).
//
// Proof on the real path: a real ETH V2 snipe with anti-rug live (fixtures/AUD-ANTIRUG-003-live.ts),
// bought and armed by the running bot. The relay answers every bundle call 503, so the anti-rug exit's
// one private attempt fails at once, inside the dispatch's 60 s watchdog. The deployer pulls 95 percent
// of the liquidity through the real router (fixtures/AUD-EXIT-014-rug.ts); the real detector fires,
// its confirm block passes, and the anti-rug exit goes to the public fallback, which quotes the held
// balance and signs swapExactTokensForETHSupportingFeeOnTransferTokens. Its amountOutMin is decoded
// from the signed transaction the node accepted and compared with the router's own quote of the sold
// amount at the reserves of the moment (nothing trades after the pull).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepUntilTrue, v2AmountOut } from '../harness/world.ts';
import { driveSlots } from '../scenarios/driver.ts';
import { afterExitPoll, liveGates, liveOverrides } from './fixtures/AUD-ANTIRUG-003-live.ts';
import { decodeSellRaw, installSellPath, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { buyAndMine, buyRow, listen, opLogged, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug.ts';
import { must } from '../../helpers/must.ts';

/** A breaker threshold the one rug's dispatches cannot reach (AUD-ANTIRUG-003 counts each one). */
const ANTIRUG_BREAKER_TRIGGERS = 10;
const FOT_SAFE = 'swapExactTokensForETHSupportingFeeOnTransferTokens';

describe('AUD-EXIT-026: the public fallback rounds its slippage to a whole percent', () => {
    it(
        'slippage-rounded-to-whole-percent: an anti-rug public fallback at 12.4 percent slippage keeps 88 percent of the quote instead of 87.6',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({
                chain: 'eth',
                dexType: 'v2',
                overrides: { ...liveOverrides(ANTIRUG_BREAKER_TRIGGERS), MEV_SELL_ANTIRUG_SLIPPAGE_PCT: '12.4' },
            });
            const { node } = sc;
            liveGates(sc, ANTIRUG_BREAKER_TRIGGERS);
            await listen(sc);
            const { buy } = await buyAndMine(sc);
            await waitAntiRugArmed(sc);
            const bought = v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token);
            installSellPath(sc, { bought });
            // The relay is down for every bundle call: the anti-rug private attempt fails at once.
            for (const method of ['eth_callBundle', 'eth_sendBundle'])
                node.setRelay(method, () => ({ http: { status: 503, body: 'Service Unavailable', statusMessage: 'Service Unavailable' } }));
            await afterExitPoll(sc);
            const fromSubmit = node.submitted.length;
            await pullLiquidity(sc, { removeBps: 9_500n });
            await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled'), { what: 'the anti-rug confirm gate being scheduled', maxSteps: 2_000 });
            const router = sellRouterOf(sc);
            const fallbackSell = (): ReturnType<typeof decodeSellRaw> =>
                node.submitted
                    .slice(fromSubmit)
                    .filter((s) => s.route === 'public')
                    .map((s) => decodeSellRaw(s.raw, router, sc.token))
                    .find((d) => d?.call === FOT_SAFE) ?? null;
            // A block every 12 s (the confirm block first), the wallet's public transactions in the next one.
            const lastBlockAt = await driveSlots(sc, {
                until: () => fallbackSell() !== null,
                what: 'the anti-rug public fallback sell',
                maxVirtualMs: 120_000,
            });
            const sell = must(fallbackSell(), 'fallbackSell()');
            // Setup facts, true under the bug and a fix: the whole position, quoted at the reserves left by the pull.
            expect(sell.amountIn).toBe(bought);
            const quote = v2AmountOut(sell.amountIn, sc.reserves.token, sc.reserves.weth);
            expect(quote).toBeGreaterThan(0n);

            // closes-finding: AUD-EXIT-026
            fixedBug(ctx, 'AUD-EXIT-026', {
                claim: 'slippage-rounded-to-whole-percent',
                correct: { amountOutMin: (quote * 8_760n) / 10_000n },
                actual: { amountOutMin: sell.minOut },
            });
            await driveSlots(sc, { until: () => buyRow(sc)?.status === 'sold', what: 'the position closing', maxVirtualMs: 120_000, lastBlockAt });
        },
    );
});
