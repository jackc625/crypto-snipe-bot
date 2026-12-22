// test/realpath/modules/api/chains.test.ts
// Phase 28 plan 28-23 (TEST-06, D-07, D-08; AUD-TESTI-008): the dashboard's chain routes (src/api/routes/chains.ts:
// GET /api/chains, POST /api/chains/:name/stop and /start) on the real dashboard server, the real chain-stop state
// and its saved row, the chain's real WebSocket owner, the fake chain. Rewritten from
// test/integration/api/chains.test.ts, whose stop case ran on a fixture provider that held no subscription (so it
// could not see the anti-rug filter go) and never looked at buying.
//
// AUD-TESTI-008: Stop and Start on the booted bot (fixtures/AUD-API-002-restart.ts withRealBoot, Start running the
// bot's own onRestart) with a held position: the pair's anti-rug subscription stays on the node through both, only
// the DEX factory subscriptions go and come back, and a liquidity pull after them is still evaluated. On a chain
// polled over HTTP, Stop stops the poller: a pair launched while stopped is never queried for and nothing is signed.
// Observed: the routes' answers, the node's subscriptions and requests, the saved stop row, the dashboard broadcasts
// (the harness broadcaster) and the bot's log.
//
// The Start whose onRestart answers warnings is test/realpath/modules/app/chainRestart.test.ts (28-PRUNE-LIST.md).
// The Start whose onRestart rejects is driven with a callback that rejects, passed to chainRoutes the way the boot
// passes its own: the bot's onRestart turns every failure into a warning, so only a callback can take that arm.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { harnessState } from '../../harness/chain.ts';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, v2AmountOut, type Scenario } from '../../harness/world.ts';
import { openDashboard, stepUntilOrFor } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { BOOT_OVERRIDES, deployBootContracts, withRealBoot } from '../../triage/fixtures/AUD-API-002-restart.ts';
import { startRequest, type Reply } from '../../triage/fixtures/AUD-API-004-emergency.ts';
import { LOOPBACK_DASHBOARD_ENV, type Dashboard } from '../../triage/fixtures/AUD-BUY-011-dashboard.ts';
import { installSellPath } from '../../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { buyAndMine, buyRow, exitQuotes, opEntries, opLogged, waitAntiRugArmed } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { pullLiquidity } from '../../triage/fixtures/AUD-EXIT-014-rug.ts';
import { must } from '../../../helpers/must.ts';

// A real boot (or a real snipe) plus the cold import of the bot graph.
const CHAIN_TEST_TIMEOUT_MS = 60_000;

async function chainsModule(): Promise<typeof import('../../../../src/api/routes/chains.ts')> {
    return import('../../../../src/api/routes/chains.ts');
}

/** One dashboard request, the clock stepped until it is answered. */
async function call(dash: Dashboard, method: 'GET' | 'POST', path: string, cookie: string): Promise<{ status: number; body: unknown }> {
    const r = await stepUntil(dash.request(method, path, { cookie }));
    return { status: r.status, body: r.body };
}

interface ChainShown {
    name: string;
    displayName: string;
    status: string;
    wsConnected: boolean;
    snipeParams: Record<string, string>;
    exitStrategy: Record<string, unknown>;
    connection: { rpcUrl: string; wsUrl: string | null; chainId: number; lastBlock: number | null };
    dexes: string[];
}

function chainsOf(body: unknown): ChainShown[] {
    return (body as { chains: ChainShown[] }).chains;
}

/** Log subscriptions on the node whose filter names `address`. */
function covering(sc: Scenario, address: string): number {
    return sc.node.subscriptions.filter((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(address.toLowerCase())).length;
}

/** The [name, status] of every chain in each chain_status_change broadcast since index `from`. */
function statusBroadcasts(from: number): Array<Array<[string, string]>> {
    return harnessState()
        .broadcasts.slice(from)
        .filter((b) => b.type === 'chain_status_change')
        .map((b) => chainsOf(b.data).map((c): [string, string] => [c.name, c.status]));
}

function savedStop(sc: Scenario): number {
    return (sc.graph.db.prepare("SELECT COUNT(*) AS n FROM chain_stop WHERE chain = 'eth'").get() as { n: number }).n;
}

describe('maskUrl', () => {
    it('extracts hostname from URL', async () => {
        const { maskUrl } = await chainsModule();
        expect(maskUrl('https://eth-mainnet.g.alchemy.com/v2/abc123')).toBe('eth-mainnet.g.alchemy.com');
    });

    it('returns (invalid url) for malformed input', async () => {
        const { maskUrl } = await chainsModule();
        expect(maskUrl('not-a-url')).toBe('(invalid url)');
    });
});

describe('the chain routes on the real path', () => {
    it(
        'GET /api/chains shows the chain running with its settings and the block its node answers, and disconnected when that read fails',
        { timeout: CHAIN_TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
            const { dash, cookie } = await openDashboard(sc);
            // Past ethers' request cache (250 ms), so each GET below reads the block from the node.
            await stepFor(1_000);
            const fromCall = sc.node.callLog.length;
            const shown = await call(dash, 'GET', '/api/chains', cookie);
            expect(shown.status).toBe(200);
            const { exitConfig } = sc.graph.exitEngine;
            expect(chainsOf(shown.body)).toEqual([
                expect.objectContaining({
                    name: 'eth',
                    displayName: sc.ctx.chain.displayName,
                    status: 'running',
                    snipeParams: {
                        snipeAmount: sc.ctx.chain.snipeAmount,
                        maxCapital: sc.ctx.chain.maxCapital,
                        minLiquidity: sc.ctx.chain.minLiquidityThreshold,
                    },
                    exitStrategy: {
                        trailingStopPct: exitConfig.trailingStopPct,
                        stopLossPct: exitConfig.stopLossPct,
                        partialSellTiers: exitConfig.partialSellTiers,
                        urgencyWindowMs: exitConfig.urgencyWindowMs,
                    },
                    connection: {
                        rpcUrl: new URL(sc.ctx.chain.httpRpcUrl).hostname,
                        wsUrl: sc.ctx.chain.wsRpcUrl ? new URL(sc.ctx.chain.wsRpcUrl).hostname : null,
                        chainId: 1,
                        lastBlock: sc.node.head,
                    },
                    dexes: sc.ctx.chain.dexes.map((d) => d.name),
                }),
            ]);
            expect(sc.node.callLog.slice(fromCall).filter((c) => c.method === 'eth_blockNumber').length).toBeGreaterThanOrEqual(1);

            // The node fails the block read: the chain is shown disconnected, with no block.
            await stepFor(1_000);
            const fault = sc.node.failNext('eth_blockNumber');
            const failed = await call(dash, 'GET', '/api/chains', cookie);
            expect(fault.fired).toBe(1);
            expect(chainsOf(failed.body).map((c) => [c.name, c.status, c.connection.lastBlock])).toEqual([['eth', 'disconnected', null]]);
        },
    );

    it(
        'Stop and Start refuse an unknown chain (404), a Start of a running chain and a second Stop (400); a Stop is saved and shown, and a Start with no restart callback says a bot restart is needed',
        { timeout: CHAIN_TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
            const { dash, cookie } = await openDashboard(sc);
            expect(await call(dash, 'POST', '/api/chains/polygon/stop', cookie)).toEqual({ status: 404, body: { error: 'Chain not found' } });
            expect(await call(dash, 'POST', '/api/chains/polygon/start', cookie)).toEqual({ status: 404, body: { error: 'Chain not found' } });
            expect(await call(dash, 'POST', '/api/chains/eth/start', cookie)).toEqual({ status: 400, body: { error: 'Chain is already running' } });
            expect(savedStop(sc)).toBe(0);

            expect(await call(dash, 'POST', '/api/chains/eth/stop', cookie)).toEqual({ status: 200, body: { ok: true, chain: 'eth', status: 'stopped' } });
            expect(savedStop(sc)).toBe(1);
            expect(await call(dash, 'POST', '/api/chains/eth/stop', cookie)).toEqual({ status: 400, body: { error: 'Chain already stopped' } });
            expect(chainsOf((await call(dash, 'GET', '/api/chains', cookie)).body).map((c) => [c.name, c.status])).toEqual([['eth', 'stopped']]);

            // The dashboard server opened here has no restart callback (the boot's is in the AUD-TESTI-008 case).
            expect(await call(dash, 'POST', '/api/chains/eth/start', cookie)).toEqual({
                status: 200,
                body: { ok: true, chain: 'eth', status: 'running', warnings: ['No restart callback configured. Full listener restart requires bot restart.'] },
            });
            expect(savedStop(sc)).toBe(0);
            expect(chainsOf((await call(dash, 'GET', '/api/chains', cookie)).body).map((c) => [c.name, c.status])).toEqual([['eth', 'running']]);
        },
    );

    it(
        'AUD-TESTI-008: Stop and Start on the booted bot keep a held position’s anti-rug filter: only the DEX factory subscriptions go and come back, each change is broadcast, and a liquidity pull afterwards is evaluated',
        { timeout: CHAIN_TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: BOOT_OVERRIDES });
            deployBootContracts(sc);
            await withRealBoot(
                sc,
                async ({ dash, cookie }) => {
                    // A real snipe through the listeners the boot started, bought and armed.
                    const { buy } = await buyAndMine(sc);
                    await waitAntiRugArmed(sc);
                    expect(opLogged('exit.monitor.started')).toBe(true);
                    installSellPath(sc, { bought: v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token) });
                    const tradeId = must(buyRow(sc), 'the buy row').id;
                    expect(covering(sc, sc.pair)).toBe(1);
                    const owner = must(sc.ctx.wsOwner, 'the chain WebSocket owner');

                    const fromStop = harnessState().broadcasts.length;
                    expect(await call(dash, 'POST', '/api/chains/eth/stop', cookie)).toEqual({
                        status: 200,
                        body: { ok: true, chain: 'eth', status: 'stopped' },
                    });
                    for (const dex of sc.ctx.chain.dexes) expect(covering(sc, dex.factoryAddress), `${dex.name} after Stop`).toBe(0);
                    expect(covering(sc, sc.pair)).toBe(1);
                    expect(owner.subscribers().map((s) => [s.kind, s.state, s.attached])).toEqual([
                        ['antirug', 'active', true],
                        ...sc.ctx.chain.dexes.map(() => ['dex', 'paused', false]),
                    ]);
                    await stepUntilTrue(() => statusBroadcasts(fromStop).length > 0, { what: 'the chain status broadcast after Stop' });
                    expect(statusBroadcasts(fromStop)).toEqual([[['eth', 'stopped']]]);

                    const fromStart = harnessState().broadcasts.length;
                    expect(await call(dash, 'POST', '/api/chains/eth/start', cookie)).toEqual({
                        status: 200,
                        body: { ok: true, chain: 'eth', status: 'running', warnings: [] },
                    });
                    for (const dex of sc.ctx.chain.dexes)
                        await stepUntilTrue(() => covering(sc, dex.factoryAddress) === 1, { what: `the ${dex.name} factory subscription after Start` });
                    expect(covering(sc, sc.pair)).toBe(1);
                    expect(owner.subscribers().map((s) => [s.kind, s.state, s.attached])).toEqual([
                        ['antirug', 'active', true],
                        ...sc.ctx.chain.dexes.map(() => ['dex', 'active', true]),
                    ]);
                    await stepUntilTrue(() => statusBroadcasts(fromStart).length > 0, { what: 'the chain status broadcast after Start' });
                    expect(statusBroadcasts(fromStart)).toEqual([[['eth', 'running']]]);
                    expect(
                        harnessState()
                            .broadcasts.slice(fromStop)
                            .filter((b) => b.type === 'chain_status'),
                    ).toEqual([]);

                    // The filter still delivers: right after one exit-monitor poll (so the routine exits take no part),
                    // the deployer pulls 95 percent of the liquidity, and the bot evaluates the pull as a rug.
                    const quotes = exitQuotes(sc).length;
                    await stepUntilTrue(() => exitQuotes(sc).length > quotes, { what: 'one exit-monitor poll', maxSteps: 2_000 });
                    const fromLog = recordedLogs().length;
                    await pullLiquidity(sc, { removeBps: 9_500n });
                    const evaluated = (): boolean => opEntries('antirug.confirm-gate.scheduled', fromLog).some((o) => o.tradeId === tradeId);
                    await stepUntilOrFor(evaluated, 3_000);
                    expect(evaluated()).toBe(true);
                },
                { armedToken: sc.token },
            );
        },
    );

    it(
        'AUD-TESTI-008: on a chain polled over HTTP, Stop stops the poller, so a pair launched while stopped is never queried for and no buy is signed',
        { timeout: CHAIN_TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_WS_URL: '', ...LOOPBACK_DASHBOARD_ENV } });
            const { node } = sc;
            expect(sc.ctx.wsProvider).toBeNull();
            const factoryQueries = (from: number): number =>
                node.callLog
                    .slice(from)
                    .filter((c) => c.method === 'eth_getLogs' && JSON.stringify(c.params).toLowerCase().includes(sc.dex.factoryAddress.toLowerCase())).length;
            await sc.graph.bot.startDexListener(sc.ctx, sc.dex);
            await stepUntilTrue(() => recordedLogs().some((l) => l.msg === 'Listening for PairCreated events via HTTP polling'), {
                what: 'the HTTP poller starting',
            });
            const { dash, cookie } = await openDashboard(sc);

            const fromLog = recordedLogs().length;
            expect(await call(dash, 'POST', '/api/chains/eth/stop', cookie)).toEqual({ status: 200, body: { ok: true, chain: 'eth', status: 'stopped' } });
            expect(opEntries('dex.http-poller.stopped', fromLog)).toEqual([{ op: 'dex.http-poller.stopped', dex: sc.dex.name, chain: 'eth' }]);

            const fromCall = node.callLog.length;
            const wallet = sc.wallet.address.toLowerCase();
            const signed = (): number => node.submitted.filter((s) => (s.tx.from ?? '').toLowerCase() === wallet).length;
            await sc.fireNewPair();
            await stepUntilOrFor(() => signed() > 0, 60_000);
            expect(factoryQueries(fromCall)).toBe(0);
            expect(signed()).toBe(0);
            expect(recordedLogs().filter((l) => l.msg === 'New pair detected')).toEqual([]);
        },
    );

    it(
        'a Start whose restart callback rejects still answers running with the failure as a warning, logs it, and broadcasts the chain running',
        { timeout: CHAIN_TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { chainRoutes } = await chainsModule();
            const app = express();
            app.use(express.json());
            app.use(
                '/api/chains',
                chainRoutes([sc.ctx], () => Promise.reject(new Error('Restart failed'))),
            );
            const server = app.listen(0, '127.0.0.1');
            await stepUntilTrue(() => server.listening, { what: 'the chain routes listening' });
            const port = (server.address() as AddressInfo).port;
            const post = async (path: string): Promise<Reply> => {
                const p = startRequest(port, 'POST', path, '');
                await stepUntilTrue(() => p.done(), { what: `the answer to POST ${path}` });
                return must(p.reply(), `the answer to POST ${path}`);
            };
            try {
                expect(await post('/api/chains/eth/stop')).toEqual({ status: 200, body: { ok: true, chain: 'eth', status: 'stopped' } });
                const fromBroadcast = harnessState().broadcasts.length;
                const fromLog = recordedLogs().length;
                expect(await post('/api/chains/eth/start')).toEqual({
                    status: 200,
                    body: { ok: true, chain: 'eth', status: 'running', warnings: ['Full restart failed: Restart failed'] },
                });
                expect(
                    recordedLogs()
                        .slice(fromLog)
                        .filter((l) => l.msg === 'Failed to restart chain listeners'),
                ).toHaveLength(1);
                await stepUntilTrue(() => statusBroadcasts(fromBroadcast).length > 0, { what: 'the chain status broadcast after the failed restart' });
                expect(statusBroadcasts(fromBroadcast)).toEqual([[['eth', 'running']]]);
                expect(savedStop(sc)).toBe(0);
            } finally {
                await stepUntil(
                    new Promise<void>((done) =>
                        server.close(() => {
                            done();
                        }),
                    ),
                );
            }
        },
    );
});
