// test/realpath/modules/api/broadcastQuotes.test.ts
// Phase 28 plan 28-24 (TEST-06, D-07, D-08): the dashboard broadcast's position values (src/api/helpers/positions.ts
// buildPositionsWithLivePrices with the broadcast's option, reuseExitQuotes; Phase 27 plan 27-21, AUD-API-012, D-22,
// AC-37, AC-38) with the real exit monitor, the real exit pricing (queryPrice), the real database and the fake chain.
// Rewritten from test/unit/api/broadcastQuotes.test.ts, which mocked the database reads and queryPrice and wrote a
// probe price into the exit monitor's state by hand.
//
// The position is a real snipe (fixtures/AUD-API-001-dashboard-sell.ts heldPosition), whose exit monitor polls and
// keeps its probe price in memory. Where a case needs more positions they are written by the bot's own statements
// (fixtures/AUD-API-042-broadcast.ts). Observed: the returned values and the quote requests that reached the node. The
// fresh-probe case is pinned by test/realpath/exitPricing.test.ts (28-PRUNE-LIST.md). The bound case's other quoted
// position is not valued on the real transport (AUD-API-042, test/realpath/triage/AUD-API-042.test.ts).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { getAddress } from 'ethers';
import { encodeResult, revertWith } from '../../harness/chain.ts';
import { createScenario, expectStillPending, stepFor, stepUntil, stepUntilTrue, v2AmountOut, type Scenario } from '../../harness/world.ts';
import { heldPosition } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { GET_AMOUNTS_OUT, hungQuoteBroadcast } from '../../triage/fixtures/AUD-API-042-broadcast.ts';
import { exitQuotes } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import type { ExitLastQuote } from '../../../../src/exit/strategyMath.ts';
import { must } from '../../../helpers/must.ts';

// A real snipe plus the cold import of the bot graph.
const BROADCAST_TEST_TIMEOUT_MS = 60_000;

/** Today's LivePosition fields, in today's order (AC-38). */
const FIELDS = [
    'tradeId',
    'token',
    'chain',
    'currency',
    'entryPrice',
    'currentPrice',
    'priceStale',
    'valueWei',
    'valueReason',
    'unrealizedPnl',
    'pnl',
    'buyCost',
    'buyGas',
    'buyTime',
    'poolType',
    'feeTier',
    'sellRevenue',
    'dexName',
    'exitStatus',
    'exitFailureCount',
    'exitState',
];

async function positionsHelper(): Promise<typeof import('../../../../src/api/helpers/positions.ts')> {
    return import('../../../../src/api/helpers/positions.ts');
}

/** The value in wei of `held` token units at the exit monitor's probe price, as the broadcast computes it. */
function probeValueWei(q: ExitLastQuote, held: bigint): bigint {
    return BigInt(Math.round((q.pricePerToken * Number(held)) / 10 ** q.decimals));
}

/** A real snipe of the scenario token, held, and the first probe price its exit monitor keeps in memory. */
async function heldWithProbe(sc: Scenario): Promise<{ tradeId: number; bought: bigint }> {
    const pos = await heldPosition(sc);
    await stepUntilTrue(() => sc.graph.exitEngine.lastExitQuote(pos.tradeId) !== null, { what: "the exit monitor's first probe price" });
    return pos;
}

/** The exit monitor's probe price of `tradeId` now. */
function probeOf(sc: Scenario, tradeId: number): ExitLastQuote {
    return must(sc.graph.exitEngine.lastExitQuote(tradeId), `the probe price of trade ${tradeId}`);
}

/** Quotes of `amount` of the scenario token on `router` that reached the node since `fromCall`. */
function quotesOf(sc: Scenario, router: string, amount: bigint, fromCall: number): number {
    return exitQuotes(sc, fromCall).filter((q) => q.to === getAddress(router) && q.amountIn === amount).length;
}

describe('the dashboard broadcast values on the real path (AUD-API-012, D-22, AC-37, AC-38)', () => {
    it(
        'a probe price is reused up to two exit-poll intervals old; one older is not reused and the held amount is quoted',
        { timeout: BROADCAST_TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const pos = await heldWithProbe(sc);
            const router = sc.dex.routerAddress;
            const pollMs = sc.graph.exitEngine.exitConfig.pollIntervalMs;
            // From here the router answers the quote of the held amount only: every later probe of the monitor fails, so
            // the probe price it keeps stops being renewed.
            const heldValue = v2AmountOut(pos.bought, sc.reserves.token, sc.reserves.weth);
            sc.node.setRead(router, GET_AMOUNTS_OUT, ({ args }) =>
                args[0] === pos.bought ? encodeResult(['uint256[]'], [[pos.bought, heldValue]]) : revertWith('0x'),
            );
            await stepFor(pollMs);
            const q = probeOf(sc, pos.tradeId);
            const { buildPositionsWithLivePrices } = await positionsHelper();

            // Exactly two exit-poll intervals old: reused, no quote of the held amount.
            await stepFor(q.at + 2 * pollMs - Date.now());
            let fromCall = sc.node.callLog.length;
            // A reused value reads nothing, so no time passes while it is computed.
            const [fresh] = await buildPositionsWithLivePrices([sc.ctx], { reuseExitQuotes: true });
            expect(quotesOf(sc, router, pos.bought, fromCall), 'no quote of its own').toBe(0);
            expect(fresh).toMatchObject({ tradeId: pos.tradeId, valueWei: probeValueWei(q, pos.bought).toString(), priceStale: false, valueReason: null });

            // One millisecond older: quoted.
            expect(probeOf(sc, pos.tradeId)).toEqual(q);
            await stepFor(q.at + 2 * pollMs + 1 - Date.now());
            fromCall = sc.node.callLog.length;
            const [stale] = await stepUntil(buildPositionsWithLivePrices([sc.ctx], { reuseExitQuotes: true }));
            expect(quotesOf(sc, router, pos.bought, fromCall)).toBe(1);
            expect(stale).toMatchObject({ tradeId: pos.tradeId, valueWei: heldValue.toString(), priceStale: false, valueReason: null });
        },
    );

    it(
        "a quote that does not answer within RPC_TIMEOUT_MS is today's failed quote, and every other position is still sent, in order",
        { timeout: BROADCAST_TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { pos, hanging, quoted, parked } = await hungQuoteBroadcast(sc);
            const { buildPositionsWithLivePrices } = await positionsHelper();
            const { rpcTimeoutMs } = await import('../../../../src/infra/boundedRequest.ts');

            const q = probeOf(sc, pos.tradeId);
            const fromCall = sc.node.callLog.length;
            const sending = buildPositionsWithLivePrices([sc.ctx], { reuseExitQuotes: true });
            await expectStillPending(sending, rpcTimeoutMs() - 1, { what: 'the broadcast values, within the bound' });
            const sent = await stepUntil(sending, { stepMs: 1, maxSteps: 1 });

            expect(parked.heldCount, 'the sushiswap-v2 quote reached the node and was never answered').toBe(1);
            expect(sent.map((p) => p.tradeId)).toEqual([pos.tradeId, hanging, quoted]);
            expect(sent[0]).toMatchObject({ valueWei: probeValueWei(q, pos.bought).toString(), priceStale: false, valueReason: null });
            expect(quotesOf(sc, sc.dex.routerAddress, pos.bought, fromCall), 'the snipe is valued at its probe price').toBe(0);
            expect(sent[1]).toMatchObject({ valueWei: null, currentPrice: null, priceStale: true, valueReason: 'quote-failed', unrealizedPnl: null });
            // The uniswap-v2 position is sent; its value is AUD-API-042's knownBug (its quote rides the parked batch).
            for (const p of sent) expect(Object.keys(p)).toEqual(FIELDS);
        },
    );

    it(
        'without the option (GET /api/positions) every position is quoted as before, a fresh probe price notwithstanding',
        { timeout: BROADCAST_TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const pos = await heldWithProbe(sc);
            const { buildPositionsWithLivePrices } = await positionsHelper();

            const q = probeOf(sc, pos.tradeId);
            expect(Date.now() - q.at).toBeLessThanOrEqual(2 * sc.graph.exitEngine.exitConfig.pollIntervalMs);
            const fromCall = sc.node.callLog.length;
            const [p] = await stepUntil(buildPositionsWithLivePrices([sc.ctx]));

            expect(quotesOf(sc, sc.dex.routerAddress, pos.bought, fromCall)).toBe(1);
            expect(p).toMatchObject({
                tradeId: pos.tradeId,
                valueWei: v2AmountOut(pos.bought, sc.reserves.token, sc.reserves.weth).toString(),
                priceStale: false,
            });
            expect(Object.keys(must(p, 'the position'))).toEqual(FIELDS);
        },
    );
});
