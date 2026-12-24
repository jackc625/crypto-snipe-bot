// test/realpath/modules/api/wsPush.test.ts
// Phase 28 plan 28-24 (TEST-06, D-07, D-08): the dashboard's position push (src/api/server.ts, the 5 s
// api.positions-broadcast interval: one broadcast at a time, positions_update with the values of
// buildPositionsWithLivePrices with reuseExitQuotes) on the real dashboard server, its real /ws upgrade and session
// check, the real positions helper, exit monitor, database and the fake chain. Rewritten from
// test/integration/api/wsPush.test.ts, which mocked the helper, the routes, the auth middleware, the ws handler, the
// database, the risk manager and the exit engine, and wrote process.env directly (AUD-TESTI-015).
//
// The dashboard broadcaster is the allowed fake (harness/setup.ts): it records each broadcast and counts the clients
// the real /ws handler adds. A dashboard client is a real ws client logged in through the real login. Env through the
// scenario overrides (LOOPBACK_DASHBOARD_ENV). The old chain_status_change case called the broadcast mock and
// asserted that mock was called (AUD-TESTI-016); it is deleted (28-PRUNE-LIST.md).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, vi } from 'vitest';
import { getAddress } from 'ethers';
import { WebSocket as WsClient } from 'ws';
import { encodeResult, harnessState } from '../../harness/chain.ts';
import { createScenario, stepFor, stepUntilTrue, v2AmountOut, type Scenario } from '../../harness/world.ts';
import { v2Dex } from '../../harness/v2Dex.ts';
import { heldPosition, openDashboard } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { LOOPBACK_DASHBOARD_ENV } from '../../triage/fixtures/AUD-BUY-011-dashboard.ts';
import { exitQuotes, opEntries } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { GET_AMOUNTS_OUT, hungQuoteBroadcast } from '../../triage/fixtures/AUD-API-042-broadcast.ts';
import { must } from '../../../helpers/must.ts';

// A real snipe plus the cold import of the bot graph.
const PUSH_TEST_TIMEOUT_MS = 60_000;
const BROADCAST_MS = 5_000;

// The real setImmediate, captured when this module loads (before a scenario installs the fake clock).
const REAL_SET_IMMEDIATE: (cb: () => void) => unknown = globalThis.setImmediate;
const realTurn = (): Promise<void> => new Promise<void>((resolve) => REAL_SET_IMMEDIATE(resolve));

/** Move the fake clock 10 ms per real event-loop turn (a socket is real I/O) until `done` holds or `ms` passed. */
async function turnFor(ms: number, done: () => boolean): Promise<void> {
    const end = Date.now() + ms;
    while (!done() && Date.now() < end) {
        await vi.advanceTimersByTimeAsync(10);
        await realTurn();
    }
}

interface PushedPosition {
    tradeId: number;
    token: string;
    currentPrice: number | null;
    priceStale: boolean;
    valueWei: string | null;
    unrealizedPnl: number | null;
}

interface PositionsUpdate {
    positions: PushedPosition[];
    chains: Array<{ name: string; displayName: string; enabled: boolean }>;
}

/** The positions_update broadcasts recorded since `from`. */
function positionUpdates(from: number): PositionsUpdate[] {
    return harnessState()
        .broadcasts.slice(from)
        .filter((b) => b.type === 'positions_update')
        .map((b) => b.data as PositionsUpdate);
}

/** The real dashboard of the scenario, with `clients` real ws clients connected to its /ws, logged in. */
async function dashboardWithClients(sc: Scenario, clients: number): Promise<WsClient[]> {
    const { dash, cookie } = await openDashboard(sc);
    const url = `${dash.baseUrl.replace(/^http:/, 'ws:')}/ws`;
    const sockets: WsClient[] = [];
    for (let i = 0; i < clients; i++) {
        const ws = new WsClient(url, { headers: { cookie } });
        sockets.push(ws);
        await turnFor(10_000, () => ws.readyState === WsClient.OPEN);
        expect(ws.readyState, 'the client is connected to the real /ws').toBe(WsClient.OPEN);
    }
    return sockets;
}

function closeAll(sockets: WsClient[]): void {
    for (const ws of sockets) if (ws.readyState !== WsClient.CLOSED) ws.terminate();
}

describe('WebSocket position broadcast on the real path (DASH-01-e)', () => {
    it('skips broadcast when no WebSocket clients connected', { timeout: PUSH_TEST_TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
        await heldPosition(sc);
        await dashboardWithClients(sc, 0);
        const from = harnessState().broadcasts.length;

        await stepFor(2 * BROADCAST_MS + 100);

        expect(positionUpdates(from)).toEqual([]);
    });

    it(
        'with a client connected, every 5 s positions_update carries the real position valued at its exit probe price (reuseExitQuotes) and the chain statuses',
        { timeout: PUSH_TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
            const pos = await heldPosition(sc);
            await stepUntilTrue(() => sc.graph.exitEngine.lastExitQuote(pos.tradeId) !== null, { what: "the exit monitor's first probe price" });
            const sockets = await dashboardWithClients(sc, 1);
            try {
                const from = harnessState().broadcasts.length;
                const fromCall = sc.node.callLog.length;
                await stepUntilTrue(() => positionUpdates(from).length === 1, { what: 'the first positions_update', maxSteps: BROADCAST_MS / 10 + 100 });

                const update = must(positionUpdates(from)[0], 'the positions_update');
                expect(update.chains).toEqual([{ name: 'eth', displayName: sc.ctx.chain.displayName, enabled: true }]);
                expect(update.positions.map((p) => p.tradeId)).toEqual([pos.tradeId]);
                const p = must(update.positions[0], 'the pushed position');
                // The broadcast asked for the exit monitors' fresh prices: the position is valued at the probe price
                // times the held amount, and no quote of the held amount reached the node.
                const q = must(sc.graph.exitEngine.lastExitQuote(pos.tradeId), 'the probe price');
                const valueWei = BigInt(Math.round((q.pricePerToken * Number(pos.bought)) / 10 ** q.decimals));
                expect(p).toMatchObject({
                    token: sc.token.toLowerCase(),
                    valueWei: valueWei.toString(),
                    currentPrice: Number(valueWei) / 1e18,
                    priceStale: false,
                });
                expect(p.unrealizedPnl).toBeTypeOf('number');
                const router = getAddress(sc.dex.routerAddress);
                expect(exitQuotes(sc, fromCall).filter((c) => c.to === router && c.amountIn === pos.bought)).toEqual([]);
            } finally {
                closeAll(sockets);
            }
        },
    );

    // Plan 27-21 (card OD-80, D-26; AUD-API-012; AC-33 to AC-35): one broadcast at a time.
    it(
        'a broadcast tick that comes while the previous one still builds is dropped (not queued) and logged at debug with op api.broadcast.skipped-in-flight',
        { timeout: PUSH_TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
            // A position whose quote the node parks keeps the first build waiting (fixtures/AUD-API-042-broadcast.ts).
            const { units, parked } = await hungQuoteBroadcast(sc);
            const sushiRouter = v2Dex(
                must(
                    sc.ctx.chain.dexes.find((d) => d.name === 'sushiswap-v2'),
                    'the sushiswap-v2 DEX',
                ),
            ).routerAddress.toLowerCase();
            const fromCall = sc.node.callLog.length;
            const sushiQuotes = (): number => sc.node.callLog.slice(fromCall).filter((c) => c.method === 'eth_call' && c.to === sushiRouter).length;
            const skipped = (): number => opEntries('api.broadcast.skipped-in-flight').length;
            const sockets = await dashboardWithClients(sc, 1);
            try {
                const from = harnessState().broadcasts.length;
                await stepUntilTrue(() => parked.heldCount === 1, { what: 'the first build’s quote parked', maxSteps: BROADCAST_MS / 10 + 100 });
                expect(skipped()).toBe(0);

                // The next tick comes while the first build still waits: dropped and logged.
                await stepFor(BROADCAST_MS);
                expect(sushiQuotes(), 'the overlapping tick built nothing').toBe(1);
                expect(skipped()).toBe(1);
                expect(positionUpdates(from)).toEqual([]);

                // The node answers: the first build is sent, and nothing was queued behind it.
                sc.node.setRead(sushiRouter, GET_AMOUNTS_OUT, encodeResult(['uint256[]'], [[units, v2AmountOut(units, sc.reserves.token, sc.reserves.weth)]]));
                parked.release();
                await stepUntilTrue(() => positionUpdates(from).length === 1, { what: 'the first build sent' });
                expect(sushiQuotes(), 'nothing queued').toBe(1);

                // The next interval builds again.
                await stepUntilTrue(() => positionUpdates(from).length === 2, { what: 'the next interval’s broadcast', maxSteps: BROADCAST_MS / 10 + 100 });
                expect(sushiQuotes()).toBe(2);
                expect(skipped()).toBe(1);
            } finally {
                closeAll(sockets);
            }
        },
    );
});
