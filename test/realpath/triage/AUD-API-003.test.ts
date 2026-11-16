// test/realpath/triage/AUD-API-003.test.ts
// Phase 24 plan 24-09 Task 2 (AUDIT-02, RC-06 sibling; card OD-25, ruling D-20): AUD-API-003, the
// dashboard re-reads the risk limits from process.env instead of asking the risk manager that
// enforces them.
//
// The site. src/riskManager.ts parses MAX_OPEN_POSITIONS, MAX_TOTAL_EXPOSURE and DAILY_LOSS_PCT once,
// when it loads (plan 24-09 Task 1 moved them to the one strict parser, src/utils/envNumber.ts), and
// canSnipe enforces those values. GET /api/risk/limits (src/api/routes/risk.ts) and GET /api/chains
// (src/api/routes/chains.ts, riskLimits) read process.env again on every request. A malformed value
// now refuses boot (Task 1), so the difference that survives Task 1 is the time of the read: a value
// changed in the running process after boot is shown by the dashboard while the bot still enforces
// the boot value.
//
// Proof on the real path. An in-process boot with MAX_OPEN_POSITIONS 3, MAX_TOTAL_EXPOSURE 5 and
// DAILY_LOSS_PCT 10; the real dashboard on a loopback port with the real login. The values the real
// canSnipe enforces are read back by three probes of canSnipe itself (each names its limit in its
// refusal): an amount far above the exposure cap (no open position), a chain capital of 0 (so the
// daily-loss threshold is 0 and a loss of 0 reaches it), and three open pending buys written by the
// real insertTrade statement (canSnipe counts pending buys). Then the three keys are changed in the
// process environment to other valid values (4, 7, 20) and both routes are called.
// Correct: both routes report the values canSnipe enforces (3, 5, 10). Observed: they report 4, 7, 20.
// The per-chain <PREFIX>_MAX_CAPITAL is not part of the claim: the chains route reports
// ctx.chain.maxCapital, parsed once at boot, and canSnipe does not enforce it until AUD-DB-014.

import { describe, expect, it } from 'vitest';
import { knownBug } from '../harness/knownBug';
import { createScenario, type Scenario } from '../harness/world';
import { LOOPBACK_DASHBOARD_ENV } from './fixtures/AUD-BUY-011-dashboard';
import { openDashboard } from './fixtures/AUD-API-001-dashboard-sell';
import { graphRisk } from './fixtures/AUD-DB-002-risk';

interface Limits {
    maxOpenPositions: number;
    maxTotalExposure: number;
    dailyLossPct: number;
}

/** The three limits the real canSnipe enforces, read back from its own refusal texts. */
async function enforcedLimits(sc: Scenario): Promise<Limits> {
    const risk = await graphRisk();
    const chain = sc.ctx.chain.name;
    // Exposure: nothing is open, so only the exposure cap can refuse an amount of 1000.
    const exposure = risk.canSnipe(chain, '1000', sc.ctx.chain.maxCapital);
    const cap = /would exceed cap \(([0-9.]+)\)/.exec(exposure.details ?? '');
    // Daily loss: with a chain capital of 0 the threshold is 0, and a realized loss of 0 reaches it.
    const loss = risk.canSnipe(chain, sc.ctx.chain.snipeAmount, '0');
    const pct = /exceeds ([0-9.]+)% of/.exec(loss.details ?? '');
    // Open positions: three pending buys (canSnipe counts pending buy rows), written by the real
    // insertTrade statement with a wei-valued amount so every reader of the row can read it.
    const now = Math.floor(Date.now() / 1000);
    for (let i = 1; i <= 3; i++) {
        sc.graph.dbModule.insertTrade.run({
            token: `0x${(0xa3000 + i).toString(16).padStart(40, '0')}`,
            chain,
            action: 'buy',
            txHash: null,
            block: null,
            timestamp: now,
            amountIn: '10000000000000000',
            amountOut: null,
            gasCost: null,
            priceAtAction: null,
            status: 'pending',
            poolType: 'v2',
            feeTier: null,
            dexName: 'uniswap-v2',
        });
    }
    const positions = risk.canSnipe(chain, sc.ctx.chain.snipeAmount, sc.ctx.chain.maxCapital);
    const max = /at limit \(([0-9]+)\)/.exec(positions.details ?? '');
    return {
        maxOpenPositions: max ? Number(max[1]) : NaN,
        maxTotalExposure: cap ? Number(cap[1]) : NaN,
        dailyLossPct: pct ? Number(pct[1]) : NaN,
    };
}

describe('AUD-API-003: the dashboard re-reads the risk limits instead of asking the risk manager', () => {
    it('dashboard-reparses-limits: after the limits change in the running process, both routes report the new values while canSnipe enforces the boot values', { timeout: 60_000 }, async (ctx) => {
        const sc = await createScenario({
            chain: 'eth',
            dexType: 'v2',
            overrides: { ...LOOPBACK_DASHBOARD_ENV, MAX_OPEN_POSITIONS: '3', MAX_TOTAL_EXPOSURE: '5', DAILY_LOSS_PCT: '10' },
        });
        const { dash, cookie } = await openDashboard(sc);
        const saved = { MAX_OPEN_POSITIONS: process.env.MAX_OPEN_POSITIONS, MAX_TOTAL_EXPOSURE: process.env.MAX_TOTAL_EXPOSURE, DAILY_LOSS_PCT: process.env.DAILY_LOSS_PCT };
        try {
            const enforced = await enforcedLimits(sc);
            // Setup fact, true under the bug and every fix: canSnipe enforces the boot values.
            expect(enforced).toEqual({ maxOpenPositions: 3, maxTotalExposure: 5, dailyLossPct: 10 });

            // The running process's environment changes to other valid values after boot.
            process.env.MAX_OPEN_POSITIONS = '4';
            process.env.MAX_TOTAL_EXPOSURE = '7';
            process.env.DAILY_LOSS_PCT = '20';

            const limits = await dash.request('GET', '/api/risk/limits', { cookie });
            const chains = await dash.request('GET', '/api/chains', { cookie });
            expect(limits.status).toBe(200);
            expect(chains.status).toBe(200);
            const lb = limits.body as { positionLimit: { max: number }; exposureLimit: { max: number }; dailyLoss: { limitPct: number } };
            const cb = (chains.body as { chains: Array<{ name: string; riskLimits: { maxOpenPositions: string; maxTotalExposure: string; dailyLossPct: string } }> }).chains.find((c) => c.name === 'eth');
            const shown = {
                limits: { maxOpenPositions: lb.positionLimit.max, maxTotalExposure: lb.exposureLimit.max, dailyLossPct: lb.dailyLoss.limitPct },
                chains: { maxOpenPositions: Number(cb?.riskLimits.maxOpenPositions), maxTotalExposure: Number(cb?.riskLimits.maxTotalExposure), dailyLossPct: Number(cb?.riskLimits.dailyLossPct) },
            };

            knownBug(ctx, 'AUD-API-003', {
                claim: 'dashboard-reparses-limits',
                correct: { limits: enforced, chains: enforced },
                observed: { limits: { maxOpenPositions: 4, maxTotalExposure: 7, dailyLossPct: 20 }, chains: { maxOpenPositions: 4, maxTotalExposure: 7, dailyLossPct: 20 } },
                actual: shown,
                expectedPlain: 'The dashboard shows the limits the risk manager enforces (3 open positions, 5 exposure, 10 percent daily loss), whatever the process environment holds later.',
                actualPlain: 'After the three keys changed in the running process to 4, 7 and 20, GET /api/risk/limits and GET /api/chains showed 4, 7 and 20 while canSnipe still enforced 3, 5 and 10.',
            });
        } finally {
            for (const [k, v] of Object.entries(saved)) {
                if (v === undefined) delete process.env[k];
                else process.env[k] = v;
            }
        }
    });
});
