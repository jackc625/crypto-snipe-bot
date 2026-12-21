// test/realpath/triage/AUD-BUY-011.test.ts
// Phase 23 plan 23-06 Task 3 (AUDIT-02): AUD-BUY-011, dashboard "stop chain" did not stop buying.
// The stop route only marked the chain stopped (and removed the WebSocket listeners); nothing that
// buys read the mark: the HTTP pollers (a setInterval whose handle was discarded) kept polling and
// buying, Telegram alpha drops still routed to the stopped chain, and a buy already waiting for the
// wallet's nonce lock when Stop was pressed signed once the lock freed.
//
// Phase 24 plan 24-18 Task 2 (OD-29, D-46) fixed it: the stopped state is src/chainStop.ts, read by
// every buy entry point (the claim step of both buy handlers, the Telegram routing, a re-check inside
// the nonce lock right before the intent row and the first signature); Stop stops the chain's HTTP
// pollers and Start starts the same poller again (never a second one). The three claims are fixedBug.
//
// Proof on the real path: the real dashboard server (src/api/server.ts startApiServer) on a
// loopback port, the real login flow (POST /api/auth/login with DASHBOARD_API_KEY, the session
// cookie), and the real POST /api/chains/eth/stop, called with node:http (fixtures/
// AUD-BUY-011-dashboard.ts). GET /api/chains then reports the chain "stopped". Then:
//   - http-poller-buys-after-stop: on a chain configured without a WebSocket URL (ETH_WS_URL
//     empty), the real listener is the HTTP poller; after Stop it makes no factory query, so a
//     real V2 launch is never seen and nothing is bought.
//   - telegram-routes-to-stopped-chain: on a WebSocket chain, a Telegram message from an
//     allowlisted sender naming the token is not routed to the stopped chain; nothing is bought.
//   - queued-buy-signs-after-stop: a buy for eth passes every gate and waits behind a test op
//     holding the graph's own nonce lock; Stop is pressed; when the holder releases, the buy is
//     dropped inside the lock before anything is written or signed, and its claim and risk
//     reservation are released.
// Plain cases (D-46): a stopped HTTP chain started again (the Start route, then the HTTP half of
// onRestart, twice) runs one poller and does not buy a pair launched while it was stopped; a buy
// waiting for the lock when the bot is paused is dropped the same way (buy.skip.paused-at-sign).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { getAddress } from 'ethers';
import { recordedLogs } from '../harness/capture.ts';
import { encodeResult } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { botAlphaDropHandlers, deliverTelegramMessage } from '../harness/telegram.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import type { BuyHandlerOutcome } from '../../../src/execution/buyState.ts';
import { LOOPBACK_DASHBOARD_ENV, startDashboard, type Dashboard } from './fixtures/AUD-BUY-011-dashboard.ts';
import { graphWithNonceLock } from './fixtures/AUD-TX-002-lock.ts';

function logged(msg: string): Array<Record<string, unknown> | undefined> {
    return recordedLogs()
        .filter((l) => l.msg === msg)
        .map((l) => l.obj);
}

function opLogged(op: string, from = 0): Array<Record<string, unknown> | undefined> {
    return recordedLogs()
        .slice(from)
        .filter((l) => l.obj?.op === op)
        .map((l) => l.obj);
}

/** Step the clock until `pred` holds or `windowMs` of virtual time has passed. */
async function stepUntilOrFor(pred: () => boolean, windowMs: number): Promise<void> {
    const end = Date.now() + windowMs;
    while (!pred() && Date.now() < end) await stepFor(500);
}

/** The real dashboard for this scenario's graph, logged in. */
async function dashboardFor(sc: Scenario<'v2'>): Promise<{ dash: Dashboard; cookie: string }> {
    const { startApiServer } = await import('../../../src/api/server.ts');
    const dash = await startDashboard(startApiServer as never, [sc.ctx]);
    const cookie = await dash.login();
    return { dash, cookie };
}

/** Stop the chain through the real route, and read back what the dashboard shows. */
async function stopChain(dash: Dashboard, cookie: string): Promise<void> {
    // Without the session the route is refused (the real auth middleware is in front of it).
    const refused = await dash.request('POST', '/api/chains/eth/stop');
    expect(refused.status).toBe(401);
    const stop = await dash.request('POST', '/api/chains/eth/stop', { cookie });
    expect(stop.status).toBe(200);
    expect(stop.body).toEqual({ ok: true, chain: 'eth', status: 'stopped' });
    const shown = await dash.request('GET', '/api/chains', { cookie });
    expect(shown.status).toBe(200);
    expect((shown.body as { chains: Array<{ name: string; status: string }> }).chains.map((c) => [c.name, c.status])).toEqual([['eth', 'stopped']]);
    expect(logged('Chain listeners stopped via dashboard')).toHaveLength(1);
}

/** The node's eth_getLogs calls on the scenario factory, from callLog index `from`. */
function factoryQueries(sc: Scenario<'v2'>, from: number): Array<{ fromBlock: number; toBlock: number }> {
    return sc.node.callLog
        .slice(from)
        .filter((c) => c.method === 'eth_getLogs' && JSON.stringify(c.params).toLowerCase().includes(sc.dex.factoryAddress.toLowerCase()))
        .map((c) => {
            const f = (c.params as Array<{ fromBlock?: string; toBlock?: string }>)[0];
            return { fromBlock: Number(f.fromBlock), toBlock: Number(f.toBlock) };
        });
}

/** A buy for eth past every gate, waiting behind a test op holding the graph's own nonce lock. */
async function queuedBuy(sc: Scenario<'v2'>): Promise<{
    release: () => void;
    lockHeld: Promise<void>;
    handlerSettled: () => boolean;
    handler: Promise<BuyHandlerOutcome>;
    token0: string;
    token1: string;
}> {
    const withNonceLock = await graphWithNonceLock();
    let entered = false;
    let release!: () => void;
    const gate = new Promise<void>((r) => {
        release = r;
    });
    const lockHeld = withNonceLock(sc.ctx.chain.name, sc.wallet.address, async () => {
        entered = true;
        await gate;
    });
    await stepUntilTrue(() => entered, { what: 'the test taking the wallet nonce lock' });
    const launch = await sc.fireNewPair();
    const [token0, token1] = [launch.log.topics[1], launch.log.topics[2]].map((t) => getAddress('0x' + t.slice(26)));
    let settled = false;
    const handler = sc.graph.bot.handleNewPairForChain(sc.ctx, sc.dex, token0, token1, sc.pair).finally(() => (settled = true));
    await stepUntilTrue(() => logged('All safety checks passed, buying').length === 1, { what: 'the buy passing its gates', maxSteps: 20_000 });
    await stepFor(5_000);
    expect({ handlerSettled: settled, submitted: sc.node.submitted.length }).toEqual({ handlerSettled: false, submitted: 0 });
    return { release, lockHeld, handlerSettled: () => settled, handler, token0, token1 };
}

describe('AUD-BUY-011: dashboard Stop stops buying on the chain', () => {
    it('http-poller-buys-after-stop: on a chain without a WebSocket URL, after the real stop route the HTTP poller stops, so a new pair is never seen and nothing is bought', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_WS_URL: '', ...LOOPBACK_DASHBOARD_ENV } });
        const { node, graph } = sc;
        expect(sc.ctx.wsProvider).toBeNull();
        await graph.bot.startDexListener(sc.ctx, sc.dex, sc.registry);
        await stepUntilTrue(() => logged('Listening for PairCreated events via HTTP polling').length === 1, { what: 'the HTTP poller starting' });
        const { dash, cookie } = await dashboardFor(sc);
        await stopChain(dash, cookie);

        const callsBeforeLaunch = node.callLog.length;
        await sc.fireNewPair();
        await stepUntilOrFor(() => node.submitted.length > 0, 60_000);
        // closes-finding: AUD-BUY-011
        fixedBug(ctx, 'AUD-BUY-011', {
            claim: 'http-poller-buys-after-stop',
            correct: { chainShownStopped: true, buySubmittedAfterStop: false },
            actual: { chainShownStopped: true, buySubmittedAfterStop: node.submitted.length > 0 },
        });
        // Counterparts of the old detail pins (the poller kept querying the factory over the launch
        // block and the pair was detected): the poller was stopped by the route, made no factory query
        // after the stop, and the pair was never detected.
        expect(opLogged('dex.http-poller.stopped')).toEqual([{ op: 'dex.http-poller.stopped', dex: sc.dex.name, chain: 'eth' }]);
        expect(factoryQueries(sc, callsBeforeLaunch)).toEqual([]);
        expect(logged('New pair detected')).toHaveLength(0);
    });

    it('telegram-routes-to-stopped-chain: on a WebSocket chain, after the real stop route a Telegram alpha drop from an allowlisted sender is not routed to the stopped chain and nothing is bought', async (ctx) => {
        const sc = await createScenario({
            chain: 'eth',
            dexType: 'v2',
            overrides: { ...LOOPBACK_DASHBOARD_ENV, TELEGRAM_ALLOWED_SENDERS: '111222333', TELEGRAM_ALLOWED_CHANNELS: '-1001112223334' },
        });
        const { node, graph, dex, pair, token } = sc;
        await graph.bot.startDexListener(sc.ctx, dex, sc.registry);
        await stepUntilTrue(
            () =>
                node.subscriptions.some(
                    (s) => s.kind === 'logs' && String((s.filter as { address?: string }).address).toLowerCase() === dex.factoryAddress.toLowerCase(),
                ),
            { what: 'the factory subscription' },
        );
        const { dash, cookie } = await dashboardFor(sc);
        await stopChain(dash, cookie);

        // The WebSocket factory listener is paused: the launch reaches no handler.
        await sc.fireNewPair();
        await stepFor(10_000);
        expect(logged('New pair detected')).toHaveLength(0);
        expect(node.submitted).toHaveLength(0);

        // A trusted alpha drop for the token, on the live pair.
        node.setRead(dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [pair]));
        await graph.telegramListener.startTelegramListener([sc.ctx], { alphaDropHandlers: botAlphaDropHandlers(graph) });
        await stepUntil(deliverTelegramMessage({ text: `alpha ${token}`, senderId: '111222333', chatId: '-1001112223334' }));
        await stepUntilOrFor(() => node.submitted.length > 0, 60_000);
        // closes-finding: AUD-BUY-011
        fixedBug(ctx, 'AUD-BUY-011', {
            claim: 'telegram-routes-to-stopped-chain',
            correct: { chainShownStopped: true, buySubmittedAfterStop: false },
            actual: { chainShownStopped: true, buySubmittedAfterStop: node.submitted.length > 0 },
        });
        // Counterpart of the old detail pin (the drop was routed to eth): it was not routed; the skip
        // is logged for the chain.
        expect(logged('Routing alpha drop to chains')).toEqual([]);
        expect(opLogged('buy.skip.chain-stopped')).toEqual([{ op: 'buy.skip.chain-stopped', token: token.toLowerCase(), chain: 'eth', source: 'telegram' }]);
    });

    // Plan 24-18 Task 2 (review concern L425@0b6e6a0, suggestion L432@0b6e6a0): a buy handler that
    // passed every entry check before Stop was pressed can be waiting for the wallet's nonce lock; when
    // the lock frees after Stop, it must not sign. The buy for eth is the real V2 handler
    // (handleNewPairForChain, what the factory listener calls) on a mined launch.
    it('queued-buy-signs-after-stop: a buy waiting for the nonce lock when Stop is pressed is dropped before it signs, and its claim and reservation are released', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
        const { node, graph } = sc;
        const risk = (await import('../../../src/risk/riskManager.ts')) as typeof import('../../../src/risk/riskManager.ts');
        const { dash, cookie } = await dashboardFor(sc);
        const q = await queuedBuy(sc);

        await stopChain(dash, cookie);
        q.release();
        await stepUntil(q.lockHeld);
        await stepUntilOrFor(() => node.submitted.length > 0 || q.handlerSettled(), 60_000);
        // closes-finding: AUD-BUY-011
        fixedBug(ctx, 'AUD-BUY-011', {
            claim: 'queued-buy-signs-after-stop',
            correct: { submissions: 0, dropLogged: true, claimReleased: true, reservationReleased: true },
            actual: {
                submissions: node.submitted.length,
                dropLogged: recordedLogs().some((l) => l.obj?.op === 'buy.skip.chain-stopped-at-sign'),
                claimReleased: q.handlerSettled(),
                reservationReleased: risk.riskCountedInputs('eth').openPositions === 0,
            },
        });
        // Counterpart of the old detail pin (the buy wrote its intent row, signed): no intent row was
        // written; the drop names the chain.
        expect(graph.db.prepare('SELECT state FROM buy_intents').all()).toEqual([]);
        expect(logged('Buy dropped inside the wallet lock: the chain was stopped from the dashboard while it waited')).toHaveLength(1);

        // While the chain is stopped, a new detection is refused at the claim step.
        const fromStopped = recordedLogs().length;
        await stepUntil(graph.bot.handleNewPairForChain(sc.ctx, sc.dex, q.token0, q.token1, sc.pair));
        expect(opLogged('buy.skip.chain-stopped', fromStopped)).toEqual([
            { op: 'buy.skip.chain-stopped', token: getAddress(sc.token), chain: 'eth', source: 'v2:' + sc.dex.name },
        ]);

        // The claim was released: after Start (and with the bot paused so nothing is bought), a new
        // detection of the token gets past the claim step to the pause check.
        const pause = await dash.request('POST', '/api/controls/pause', { cookie, json: { reason: 'AUD-BUY-011 claim check', pausedBy: 'dashboard' } });
        expect(pause.status).toBe(200);
        const start = await dash.request('POST', '/api/chains/eth/start', { cookie });
        expect(start.status).toBe(200);
        const fromStart = recordedLogs().length;
        await stepUntil(graph.bot.handleNewPairForChain(sc.ctx, sc.dex, q.token0, q.token1, sc.pair), { maxSteps: 20_000 });
        expect({
            claimed: opLogged('buy.skip.claimed', fromStart).length,
            detected: recordedLogs()
                .slice(fromStart)
                .filter((l) => l.msg === 'New pair detected').length,
            cp1: opLogged('killswitch.cp1', fromStart).length,
            submitted: node.submitted.length,
        }).toEqual({ claimed: 0, detected: 1, cp1: 1, submitted: 0 });
        await stepUntil(q.handler);
    });

    it('Start is idempotent on an HTTP chain: started again after Stop it runs one poller, and a pair launched while the chain was stopped is not bought', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_WS_URL: '', ...LOOPBACK_DASHBOARD_ENV } });
        const { node, graph } = sc;
        await graph.bot.startDexListener(sc.ctx, sc.dex, sc.registry);
        await stepUntilTrue(() => logged('Listening for PairCreated events via HTTP polling').length === 1, { what: 'the HTTP poller starting' });
        const { dash, cookie } = await dashboardFor(sc);
        await stopChain(dash, cookie);

        // A launch while the chain is stopped.
        await sc.fireNewPair();
        await stepFor(5_000);

        // Start through the real route (this dashboard has no onRestart), then the HTTP half of the
        // bot's onRestart (startDexListener per DEX, which starts the poller without waiting for it):
        // two calls while the first is still starting share one start, and a call once it runs is
        // "already running".
        const start = await dash.request('POST', '/api/chains/eth/start', { cookie });
        expect(start.status).toBe(200);
        await graph.bot.startDexListener(sc.ctx, sc.dex, sc.registry);
        await graph.bot.startDexListener(sc.ctx, sc.dex, sc.registry);
        await stepUntilTrue(() => logged('Listening for PairCreated events via HTTP polling').length === 2, { what: 'the HTTP poller starting again' });
        await graph.bot.startDexListener(sc.ctx, sc.dex, sc.registry);
        await stepFor(1_000);
        expect(logged('Listening for PairCreated events via HTTP polling')).toHaveLength(2);
        expect(opLogged('dex.http-poller.already-running')).toEqual([{ op: 'dex.http-poller.already-running', dex: sc.dex.name, chain: 'eth' }]);
        const again = await dash.request('POST', '/api/chains/eth/start', { cookie });
        expect({ status: again.status, body: again.body }).toEqual({ status: 400, body: { error: 'Chain is already running' } });

        // One poller: one new block gives one head read of the factory (two pollers would give two),
        // and the rescan never reaches below the restart, so the stopped-window launch is not seen.
        const from = node.callLog.length;
        node.mine({ include: [] });
        await stepFor(10_000);
        const queries = factoryQueries(sc, from);
        expect(queries).toHaveLength(1);
        expect(queries[0].fromBlock).toBe(queries[0].toBlock);
        expect(logged('New pair detected')).toHaveLength(0);
        expect(opLogged('dex.rescan.found')).toHaveLength(0);
        expect(node.submitted).toHaveLength(0);
    });

    it('a buy waiting for the nonce lock when the bot is paused is dropped before it signs (buy.skip.paused-at-sign)', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
        const { node, graph } = sc;
        const risk = (await import('../../../src/risk/riskManager.ts')) as typeof import('../../../src/risk/riskManager.ts');
        const { dash, cookie } = await dashboardFor(sc);
        const q = await queuedBuy(sc);

        const pause = await dash.request('POST', '/api/controls/pause', { cookie, json: { reason: 'AUD-BUY-011 pause at sign', pausedBy: 'dashboard' } });
        expect(pause.status).toBe(200);
        q.release();
        await stepUntil(q.lockHeld);
        await stepUntilOrFor(() => node.submitted.length > 0 || q.handlerSettled(), 60_000);
        expect({
            submissions: node.submitted.length,
            drop: opLogged('buy.skip.paused-at-sign').length,
            handlerSettled: q.handlerSettled(),
            openPositions: risk.riskCountedInputs('eth').openPositions,
            intents: graph.db.prepare('SELECT state FROM buy_intents').all(),
        }).toEqual({ submissions: 0, drop: 1, handlerSettled: true, openPositions: 0, intents: [] });
        await stepUntil(q.handler);
    });
});
