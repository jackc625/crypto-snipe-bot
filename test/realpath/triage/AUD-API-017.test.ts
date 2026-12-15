// test/realpath/triage/AUD-API-017.test.ts
// Phase 24 plan 24-09 Task 12 (AUD-API-017, OD-58, D-21): /api/risk/limits reports the daily loss as one
// absolute amount summed over every enabled chain (dailyLoss.used, in ETH) next to the DAILY_LOSS_PCT
// percentage (dailyLoss.limitPct), while the breaker (src/riskManager.ts canSnipe) compares each chain's
// own loss with that chain's threshold (its <PREFIX>_MAX_CAPITAL x DAILY_LOSS_PCT / 100). The dashboard
// divides the amount by the percentage, so its gauge cannot show how close a chain's breaker is.
//
// Proof on the real path. ETH_MAX_CAPITAL 0.1 and DAILY_LOSS_PCT 10, so the eth breaker trips at a
// 0.01 ETH loss. A real ETH V2 snipe is bought and armed, another wallet dumps half the pool's token
// reserve and the real stop-loss sells the whole position at a loss (fixtures/AUD-EXIT-001-sell-path.ts).
// The real dashboard API (openDashboard) answers GET /api/risk/limits. The loss the breaker compares is
// the bot's own daily-loss reader (fixtures/AUD-DB-013-shares.ts dailyLoss24hWei).
//   - daily-loss-gauge-mixed-units: correct: the limits report eth's daily loss per chain in the
//     breaker's own terms, { lossWei, thresholdWei, pct } with pct the loss as a percentage of the
//     threshold; observed: no per-chain entry, only the summed amount next to the percentage.
// Fixed by plan 24-09 Task 12 (OD-58, D-21): getRiskLimits(chains) returns each chain's daily loss
// { lossWei, thresholdWei, pct } from the breaker's own reader, threshold and comparison; the route
// returns it as dailyLoss.byChain (no summed amount); Overview and RiskExposure show one gauge per
// enabled chain. The claim is a fixedBug call with its knownBug `correct` byte for byte; the pin
// after it has its counterpart.
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { parseEther } from 'ethers';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepUntil, stepUntilTrue } from '../harness/world.ts';
import { dashboardOverrides, heldPosition, openDashboard } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { dailyLoss24hWei, sellSideRows } from './fixtures/AUD-DB-013-shares.ts';
import { foreignTrade, landNextSell } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow } from './fixtures/AUD-EXIT-002-position.ts';

describe('AUD-API-017: the daily-loss gauge mixes an absolute sum with a percentage', () => {
    // Plan 24-28 slice 4 (AUD-TESTI-042): the file's only case (it carries the scenario's module load). Measured on Node 22
    // (2026-11-23): 3.0 to 5.7 s alone; it reached the realpath project's 15 s default under load (15.05 to 15.17 s,
    // timed out). 60 s keeps four times that.
    it(
        "daily-loss-gauge-mixed-units: after a real stop-loss loss on eth, /api/risk/limits reports a summed amount next to a percentage, not eth's loss against its own breaker threshold",
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({
                chain: 'eth',
                dexType: 'v2',
                overrides: { ...(await dashboardOverrides()), ETH_MAX_CAPITAL: '0.1', DAILY_LOSS_PCT: '10' },
            });
            await heldPosition(sc);
            const fromSubmit = sc.node.submitted.length;
            await foreignTrade(sc, { sellTokens: sc.reserves.token / 2n });
            await landNextSell(sc, { fromSubmit });
            await stepUntilTrue(() => buyRow(sc)?.status === 'sold' && sellSideRows(sc).some((r) => r.action === 'sell'), {
                what: 'the stop-loss sell row',
                maxSteps: 20_000,
            });
            // Setup facts: a real loss on eth, and eth's breaker threshold of 0.1 x 10 / 100 = 0.01 ETH.
            const lossWei = -(await dailyLoss24hWei(sc));
            const thresholdWei = (parseEther('0.1') * 10n) / 100n;
            expect(lossWei).toBeGreaterThan(0n);
            expect(sc.ctx.chain.maxCapital).toBe('0.1');
            const pct = Number((lossWei * 10_000n) / thresholdWei) / 100;

            const { dash, cookie } = await openDashboard(sc);
            const r = await stepUntil(dash.request('GET', '/api/risk/limits', { cookie }));
            expect(r.status).toBe(200);
            const body = r.body as { dailyLoss: { used?: number; limitPct: number; byChain?: Record<string, unknown> } };

            // closes-finding: AUD-API-017
            fixedBug(ctx, 'AUD-API-017', {
                claim: 'daily-loss-gauge-mixed-units',
                correct: { ethDailyLoss: { lossWei: lossWei.toString(), thresholdWei: thresholdWei.toString(), pct } },
                actual: { ethDailyLoss: body.dailyLoss.byChain?.eth ?? null },
            });
            // Counterpart of the old pin (one summed amount next to the percentage): per chain, in the
            // breaker's terms, and no summed amount.
            expect(body.dailyLoss).toEqual({ limitPct: 10, byChain: { eth: { lossWei: lossWei.toString(), thresholdWei: thresholdWei.toString(), pct } } });
        },
    );
});
