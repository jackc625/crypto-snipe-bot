// test/realpath/modules/api/positionsHelper.test.ts
// Phase 28 plan 28-19 (TEST-06, D-07, D-08): the dashboard's position values (src/api/helpers/positions.ts
// buildPositionsWithLivePrices) with the real exit engine's queryPrice, the real database and the fake chain.
// Rewritten from test/unit/positionsHelper.test.ts, which mocked getPnL, the exit_state read and queryPrice and
// asserted what the mocks were told to return.
//
// Positions come from the real snipe (fixtures/AUD-API-001-dashboard-sell.ts heldPosition) and, where a case needs a
// row the chain cannot give (a second position in the same token, a closed one, one on a chain or DEX the bot has
// no context for), from the bot's own write statements (insertTrade, upsertExitState, closeZeroBalancePosition).
// Observed: the returned rows and the quote requests that reached the node.
//
// The cases the real-path suite already pins (the live value, the held amount quoted and the cost basis as Entry,
// a failed quote, a legacy row with no DEX) are named in 28-PRUNE-LIST.md.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { getAddress } from 'ethers';
import { encodeResult, labelAddress } from '../../harness/chain.ts';
import { createScenario, stepUntil, stepUntilTrue, v2AmountOut, v3AmountOut, type Scenario } from '../../harness/world.ts';
import { heldPosition } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { foreignTrade, landNextSell } from '../../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { exitQuotes, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';

// A real snipe plus the cold import of the bot graph.
const POSITION_TEST_TIMEOUT_MS = 60_000;

async function positionsHelper(): Promise<typeof import('../../../../src/api/helpers/positions.ts')> {
    return import('../../../../src/api/helpers/positions.ts');
}

/**
 * An open buy row of `token` written by the bot's own statements, with its exit_state seed (which also stores the
 * position's token total on the buy row, so its held amount is known). Returns the row id.
 */
function openRow(sc: Scenario, row: { token: string; chain: string; dexName: string; units: bigint; costWei: string }): number {
    const db = sc.graph.dbModule;
    const tradeId = Number(
        db.insertTrade.run({
            token: row.token.toLowerCase(),
            chain: row.chain,
            action: 'buy',
            txHash: `0x${row.token.slice(2, 10).padEnd(64, '7')}`,
            block: null,
            timestamp: Math.floor(Date.now() / 1000) - 60,
            amountIn: row.costWei,
            amountOut: null,
            gasCost: null,
            priceAtAction: null,
            status: 'pending',
            poolType: 'v2',
            feeTier: null,
            dexName: row.dexName,
        }).lastInsertRowid,
    );
    db.upsertExitState.run({
        tradeId,
        entryPrice: 1,
        highWaterMark: 1,
        trailingActivated: 0,
        partialTiersCompleted: '[]',
        originalTokenAmount: row.units.toString(),
        urgencyStartTs: Date.now(),
        volatilitySamples: '[]',
    });
    return tradeId;
}

/** Node calls since `fromCall` whose request names `token`. */
function callsNaming(sc: Scenario, token: string, fromCall: number): number {
    const word = token.toLowerCase().slice(2);
    return sc.node.callLog.slice(fromCall).filter((c) => JSON.stringify(c).toLowerCase().includes(word)).length;
}

const NO_VALUE = { currentPrice: null, valueWei: null, valueReason: 'quote-failed', priceStale: true, unrealizedPnl: null };

describe('buildPositionsWithLivePrices on the real path', () => {
    it(
        'every open position is listed and quoted for its own held amount on its DEX, and a closed position is left out',
        { timeout: POSITION_TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const pos = await heldPosition(sc);
            const secondUnits = pos.bought / 3n;
            const second = openRow(sc, { token: sc.token, chain: 'eth', dexName: sc.dex.name, units: secondUnits, costWei: '5000000000000000' });
            const closedToken = labelAddress('positions-helper.closed-token');
            const closed = openRow(sc, { token: closedToken, chain: 'eth', dexName: sc.dex.name, units: 1_000_000n, costWei: '10000000000000000' });
            sc.graph.dbModule.closeZeroBalancePosition(closed);
            const { buildPositionsWithLivePrices } = await positionsHelper();

            const fromCall = sc.node.callLog.length;
            const positions = await stepUntil(buildPositionsWithLivePrices([sc.ctx]));
            expect(positions.map((p) => p.tradeId).sort((a, b) => Number(a) - Number(b))).toEqual([pos.tradeId, second]);
            const byId = (id: number) =>
                must(
                    positions.find((p) => p.tradeId === id),
                    `the position of trade ${id}`,
                );
            for (const [id, held] of [
                [pos.tradeId, pos.bought],
                [second, secondUnits],
            ] as const) {
                expect(byId(id)).toMatchObject({
                    valueWei: v2AmountOut(held, sc.reserves.token, sc.reserves.weth).toString(),
                    valueReason: null,
                    priceStale: false,
                });
            }
            // One quote per open position, each of its own held amount, both on the router of the DEX it names.
            const quotes = exitQuotes(sc, fromCall);
            expect(quotes.map((q) => q.amountIn).sort((a, b) => (a < b ? -1 : 1))).toEqual([secondUnits, pos.bought]);
            expect(new Set(quotes.map((q) => q.to))).toEqual(new Set([getAddress(sc.dex.routerAddress)]));
            expect(callsNaming(sc, closedToken, fromCall)).toBe(0);
        },
    );

    it('a position on a chain no context was given for is listed with no value (quote-failed) and nothing is asked of the node for it', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const token = labelAddress('positions-helper.arb-token');
        const tradeId = openRow(sc, { token, chain: 'arb', dexName: 'uniswap-v2', units: 1_000_000n, costWei: '10000000000000000' });
        const { buildPositionsWithLivePrices } = await positionsHelper();

        const fromCall = sc.node.callLog.length;
        const positions = await stepUntil(buildPositionsWithLivePrices([sc.ctx]));
        expect(positions).toHaveLength(1);
        expect(positions[0]).toMatchObject({ tradeId, chain: 'arb', ...NO_VALUE });
        expect(callsNaming(sc, token, fromCall)).toBe(0);
    });

    it('a position whose stored DEX is not configured on its chain is listed with no value (quote-failed) and never quoted on another DEX', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const token = labelAddress('positions-helper.removed-dex-token');
        const tradeId = openRow(sc, { token, chain: 'eth', dexName: 'removed-dex', units: 1_000_000n, costWei: '10000000000000000' });
        expect(sc.ctx.chain.dexes.map((d) => d.name)).not.toContain('removed-dex');
        const { buildPositionsWithLivePrices } = await positionsHelper();

        const fromCall = sc.node.callLog.length;
        const positions = await stepUntil(buildPositionsWithLivePrices([sc.ctx]));
        expect(positions).toHaveLength(1);
        expect(positions[0]).toMatchObject({ tradeId, dexName: 'removed-dex', ...NO_VALUE });
        expect(callsNaming(sc, token, fromCall)).toBe(0);
    });

    it(
        'after a real partial sell, unrealizedPnl is the held amount’s value plus the realized P&L net of the cost, the buy gas and the sell gas',
        { timeout: POSITION_TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { PARTIAL_SELL_TARGETS: '2x:25', SNIPE_COOLDOWN_MS: '1000' } });
            const pos = await heldPosition(sc);
            const fromSubmit = sc.node.submitted.length;
            await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
            await landNextSell(sc, { fromSubmit });
            await stepUntilTrue(() => opLogged('exit.partial.executed'), { what: 'the partial sell row', maxSteps: 20_000 });
            const rows = sc.graph.db.prepare('SELECT action, amount_in, amount_out, gas_cost, buy_gas_wei FROM trades ORDER BY id').all() as Array<{
                action: string;
                amount_in: string | null;
                amount_out: string | null;
                gas_cost: string | null;
                buy_gas_wei: string | null;
            }>;
            const buy = must(
                rows.find((r) => r.action === 'buy'),
                'the buy row',
            );
            const partial = must(
                rows.find((r) => r.action === 'partial_sell'),
                'the partial sell row',
            );
            const cost = BigInt(must(buy.amount_in, 'the buy cost'));
            const buyGas = BigInt(must(buy.buy_gas_wei, 'the buy gas'));
            const proceeds = BigInt(must(partial.amount_out, 'the partial proceeds'));
            const sellGas = BigInt(must(partial.gas_cost, 'the partial gas'));
            expect(buyGas).toBeGreaterThan(0n);
            expect(sellGas).toBeGreaterThan(0n);
            const held = pos.bought - BigInt(must(partial.amount_in, 'the partial amount'));
            const valueWei = v2AmountOut(held, sc.reserves.token, sc.reserves.weth);
            const { buildPositionsWithLivePrices } = await positionsHelper();

            const p = must((await stepUntil(buildPositionsWithLivePrices([sc.ctx])))[0], 'the position');
            expect(p).toMatchObject({ tradeId: pos.tradeId, valueWei: valueWei.toString(), priceStale: false });
            expect(must(p.unrealizedPnl, 'the unrealized P&L')).toBeCloseTo((Number(valueWei) + Number(proceeds - cost - buyGas - sellGas)) / 1e18, 12);
        },
    );

    it.each(['pancakeswap-v3', 'uniswap-v3'])(
        'a BSC V3 position bought on %s is quoted on that DEX’s quoter for its held amount and fee tier',
        { timeout: POSITION_TEST_TIMEOUT_MS },
        async (dexName) => {
            const sc = await createScenario<'v3'>({ chain: 'bsc', dexType: 'v3', dexName });
            expect(sc.ctx.chain.dexes.filter((d) => d.dexType === 'v3').map((d) => d.name)).toEqual(['uniswap-v3', 'pancakeswap-v3']);
            // bloXroute simulates the bot's approve-at-buy with an eth_call of the token's approve, which a real token answers.
            sc.node.setRead(sc.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
            const pos = await heldPosition(sc);
            expect(sc.dex.name).toBe(dexName);
            const quoter = getAddress(sc.dex.quoterAddress);
            const { buildPositionsWithLivePrices } = await positionsHelper();

            const fromCall = sc.node.callLog.length;
            const p = must((await stepUntil(buildPositionsWithLivePrices([sc.ctx])))[0], 'the position');
            const feeTier = must(sc.feeTier, 'the scenario fee tier');
            expect(p).toMatchObject({
                tradeId: pos.tradeId,
                dexName,
                feeTier,
                valueWei: v3AmountOut(pos.bought, sc.reserves.token, sc.reserves.weth, feeTier).toString(),
                priceStale: false,
            });
            const quotes = exitQuotes(sc, fromCall);
            expect(quotes.map((q) => ({ to: q.to, amountIn: q.amountIn }))).toEqual([{ to: quoter, amountIn: pos.bought }]);
        },
    );
});
