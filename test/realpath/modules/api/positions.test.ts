// test/realpath/modules/api/positions.test.ts
// Phase 28 plan 28-23 (TEST-06, D-07, D-08): GET /api/positions (src/api/routes/positions.ts) on the real dashboard
// server, with the real positions helper, the real exit engine's queryPrice, the real database and the fake chain.
// Rewritten from test/integration/api/positions.test.ts, which mocked buildPositionsWithLivePrices and asserted the
// rows it was told to return.
//
// The position is a real snipe (fixtures/AUD-API-001-dashboard-sell.ts heldPosition); the dashboard is the real API
// server behind the real login (openDashboard). Observed: the route's answer, every number in it read against the
// buy row, the exit_state row and the router's quote, and the quote request that reached the node. The cases the
// real-path suite already pins (a failed quote, a legacy row with no DEX, a stored DEX that is not configured, a
// BSC V3 position on its own DEX) are named in 28-PRUNE-LIST.md.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { formatEther, getAddress } from 'ethers';
import { createScenario, stepUntil, v2AmountOut } from '../../harness/world.ts';
import { heldPosition, openDashboard } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { LOOPBACK_DASHBOARD_ENV } from '../../triage/fixtures/AUD-BUY-011-dashboard.ts';
import { buyRow, exitQuotes, exitStateRow } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';

// A real snipe plus the cold import of the bot graph.
const POSITIONS_TEST_TIMEOUT_MS = 60_000;

describe('GET /api/positions on the real path', () => {
    it(
        'lists nothing before the buy, then the bought position with its cost, the live quote of its held amount on its own DEX, its P&L and its exit state',
        { timeout: POSITIONS_TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
            const { dash, cookie } = await openDashboard(sc);
            const read = async (): Promise<Array<Record<string, unknown>>> => {
                const r = await stepUntil(dash.request('GET', '/api/positions', { cookie }));
                expect(r.status).toBe(200);
                return (r.body as { positions: Array<Record<string, unknown>> }).positions;
            };
            expect(await read()).toEqual([]);

            const pos = await heldPosition(sc);
            const row = must(buyRow(sc), 'the buy row');
            const costWei = BigInt(must(row.amount_in, 'the buy cost'));
            const { buy_gas_wei: buyGas } = sc.graph.db.prepare('SELECT buy_gas_wei FROM trades WHERE id = ?').get(pos.tradeId) as {
                buy_gas_wei: string | null;
            };
            const buyGasWei = BigInt(buyGas ?? '0');
            const state = must(exitStateRow(sc, pos.tradeId), 'the exit_state row');
            const fromCall = sc.node.callLog.length;

            const positions = await read();
            expect(positions).toHaveLength(1);
            const p = must(positions[0], 'the listed position');
            const quotedWei = v2AmountOut(pos.bought, sc.reserves.token, sc.reserves.weth);
            const pnl = Number(formatEther(-(costWei + buyGasWei)));
            expect(p).toMatchObject({
                tradeId: pos.tradeId,
                token: sc.token.toLowerCase(),
                chain: 'eth',
                currency: 'ETH',
                entryPrice: Number(formatEther(costWei)),
                buyCost: formatEther(costWei),
                currentPrice: Number(quotedWei) / 1e18,
                valueWei: quotedWei.toString(),
                valueReason: null,
                priceStale: false,
                pnl,
                sellRevenue: 0,
                poolType: 'v2',
                feeTier: null,
                dexName: sc.dex.name,
                exitStatus: null,
                exitFailureCount: 0,
                exitState: {
                    highWaterMark: state.high_water_mark,
                    trailingActivated: false,
                    partialTiersCompleted: [],
                    urgencyStartTs: state.urgency_start_ts,
                    originalTokenAmount: state.original_token_amount,
                },
            });
            expect(p.unrealizedPnl).toBe(Number(quotedWei) / 1e18 + pnl);
            // The route quoted the held amount once, on the router of the DEX the position was bought on.
            const quotes = exitQuotes(sc, fromCall);
            expect(quotes.map((q) => [q.to, q.amountIn])).toEqual([[getAddress(sc.dex.routerAddress), pos.bought]]);
        },
    );
});
