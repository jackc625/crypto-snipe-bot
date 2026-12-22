// test/realpath/wiring/pauseFlow.test.ts
// Phase 28 plan 28-25 (TEST-06, D-08; AUD-TESTI-014, AUD-TESTI-015): the kill switch's pause and resume (OPS-LIVE-09,
// D-PAUSED-RESTART), driven from outside the whole bot. Rewritten from test/integration/pauseFlow.test.ts, whose route
// cases mounted the control routes on mocked pause statements, and whose restart case booted a bot with preflight, the
// chain registry, the database, the providers and the API server mocked, read the pause from a mocked getPauseState,
// and asserted neither listeners nor resumed exit monitors (AUD-TESTI-014). It also deleted DB_PATH after each case
// although it never set it (AUD-TESTI-015); nothing here writes process.env (the env is the scenario's overrides).
//
// Here the whole bot boots in process on the fake chain (inProcessBoot.ts: the real startMultiChainBot) and the
// operator acts through the bot's own dashboard over loopback (login, then POST /api/controls/pause and /resume):
//   - pause and resume on a running bot: the pause row (its reason sanitized) and the pause_state_change broadcast;
//     a launch the bot's own listener sees while paused is refused at the kill switch with nothing signed; after the
//     resume the row is cleared, the resume is broadcast, and an alpha drop of the same token is bought and armed;
//   - a pause persisted across a restart: a position is bought, the pause row is written, the process dies and comes
//     back on the same database file; the booted bot is still paused (the row and GET /api/controls/pause), its DEX
//     listeners are subscribed and the position's exit monitor is quoting its sell again (pause never stops exits,
//     D-PAUSE-SHAPE).
// The single-row CHECK of pause_state is pinned by test/realpath/migrations/migrations.golden.test.ts (the recorded
// schema), and GET /api/controls/pause's shape by test/realpath/characterization/controlRoutes.test.ts
// (28-PRUNE-LIST.md).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import type * as net from 'node:net';
import { getAddress, id } from 'ethers';
import { encodeResult, harnessState } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { deliverTelegramMessage } from '../harness/telegram.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { connectDashboard, type Dashboard } from '../triage/fixtures/AUD-BUY-011-dashboard.ts';
import { buyAndMine, buyRow, exitQuotes, listen, opEntries, opLogged, waitAntiRugArmed } from '../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';
import { WIRING_BOOT_ENV, deployWiringContracts, settleSubscriptionTraffic, withBootedBot, type BootedBot } from './inProcessBoot.ts';

// A real boot, a launch, a landed buy (and a restart), plus the cold import of the bot graph.
const TEST_TIMEOUT_MS = 120_000;
/** An allowlisted Telegram sender (TELEGRAM_ALLOW_MODE=either in test/.env.test; an empty list allows no one). */
const SENDER = '111222333';
const PAIR_CREATED_TOPIC = id('PairCreated(address,address,address,uint256)');
const POOL_CREATED_TOPIC = id('PoolCreated(address,address,uint24,int24,address)');

interface PauseRow {
    paused: number;
    paused_at: number | null;
    paused_by: string | null;
    reason: string | null;
}

function pauseRow(sc: Scenario): PauseRow {
    return sc.graph.dbModule.getPauseState.get() as PauseRow;
}

function pauseBroadcasts(from: number): unknown[] {
    return harnessState()
        .broadcasts.slice(from)
        .filter((b) => b.type === 'pause_state_change')
        .map((b) => b.data);
}

async function dashboardOf(bot: BootedBot): Promise<{ dash: Dashboard; cookie: string }> {
    const dash = await connectDashboard((bot.server.address() as net.AddressInfo).port);
    return { dash, cookie: await dash.login() };
}

async function stop(sc: Scenario, bot: BootedBot): Promise<void> {
    await settleSubscriptionTraffic(sc, 'before the signal');
    bot.sigint();
    expect(bot.exitCalls).toEqual([0]);
}

describe('pause and resume through the dashboard of the whole bot (OPS-LIVE-09)', () => {
    it(
        'a running bot paused from the dashboard stores the sanitized reason and broadcasts it, refuses a launch at the kill switch with nothing signed, and once resumed clears the row, broadcasts it and buys an alpha drop of the same token',
        { timeout: TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...WIRING_BOOT_ENV, TELEGRAM_ALLOWED_SENDERS: SENDER } });
            deployWiringContracts(sc);
            await withBootedBot(sc, async (bot) => {
                await settleSubscriptionTraffic(sc, 'after the boot');
                const { dash, cookie } = await dashboardOf(bot);

                // Pause, with a reason carrying control characters, Markdown and 500 more characters than fit.
                const fromBroadcast = harnessState().broadcasts.length;
                const before = Math.floor(Date.now() / 1000);
                const hostile = '\x00\x01\x02' + 'A'.repeat(500) + '\x7F[evil](http://x)';
                const paused = await dash.request('POST', '/api/controls/pause', { cookie, json: { reason: hostile, pausedBy: 'dashboard' } });
                const stored = 'A'.repeat(120);
                expect(paused).toMatchObject({ status: 200, body: { ok: true, paused: true, pausedBy: 'dashboard', reason: stored } });
                const row = pauseRow(sc);
                expect(row).toMatchObject({ paused: 1, paused_by: 'dashboard', reason: stored });
                expect(must(row.paused_at, 'paused_at')).toBeGreaterThanOrEqual(before);
                expect(pauseBroadcasts(fromBroadcast)).toEqual([{ paused: true, pausedBy: 'dashboard', reason: stored }]);

                // A launch the bot's own listener sees while paused stops at CP1; nothing is signed.
                const fromLog = recordedLogs().length;
                await sc.fireNewPair();
                await stepUntilTrue(() => opLogged('killswitch.cp1', fromLog), { what: 'CP1', maxSteps: 20_000 });
                expect(opEntries('killswitch.cp1', fromLog)).toEqual([expect.objectContaining({ reason: 'global-pause' })]);
                await stepFor(5_000);
                expect(sc.node.submitted).toEqual([]);
                expect(buyRow(sc)).toBeUndefined();

                // Resume: the row is cleared and the resume broadcast.
                const fromResume = harnessState().broadcasts.length;
                const resumed = await dash.request('POST', '/api/controls/resume', { cookie });
                expect(resumed).toMatchObject({ status: 200, body: { ok: true, paused: false } });
                expect(pauseRow(sc)).toEqual({ paused: 0, paused_at: null, paused_by: null, reason: null });
                expect(pauseBroadcasts(fromResume)).toEqual([{ paused: false }]);

                // Buying again: an alpha drop naming the same token is bought through the bot's own handler and armed.
                sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
                await stepUntil(deliverTelegramMessage({ text: `gem ${sc.token}`, senderId: SENDER, chatId: '-1001112223334' }));
                await stepUntilTrue(() => sc.node.submitted.length === 1, { what: 'the buy after the resume', maxSteps: 20_000 });
                const buy = must(sc.node.submitted[0], 'the buy');
                expect(buy.route).toBe('bundle');
                await stepFor(12_000);
                sc.node.mine({ include: [buy.hash] });
                await stepUntilTrue(() => buyRow(sc) !== undefined, { what: 'the landed buy recorded', maxSteps: 20_000 });
                await waitAntiRugArmed(sc);
                expect(buyRow(sc)).toMatchObject({ status: 'pending', pool_type: 'v2' });
                await stop(sc, bot);
            });
        },
    );
});

describe('a pause persisted across a restart (D-PAUSED-RESTART)', () => {
    it(
        'a bot restarted with the pause row set and an open position boots still paused (the row and GET /api/controls/pause), with its DEX listeners subscribed and the position’s exit monitor quoting its sell',
        { timeout: TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: WIRING_BOOT_ENV, db: { file: createTempDbFile() } });
            deployWiringContracts(sc);
            await listen(sc);
            await buyAndMine(sc);
            await waitAntiRugArmed(sc);
            const position = must(buyRow(sc), 'the buy row');
            // The pause, written by the bot's own statement (the one the routes run) before the process dies.
            sc.graph.dbModule.setPauseState.run(1_700_000_000, 'cli', 'paused before the restart');

            await restartGraph(sc);
            const pollMs = sc.graph.exitEngine.exitConfig.pollIntervalMs;
            await withBootedBot(sc, async (bot) => {
                // Still paused: the row the restarted process reads, and the dashboard's answer.
                expect(pauseRow(sc)).toEqual({ paused: 1, paused_at: 1_700_000_000, paused_by: 'cli', reason: 'paused before the restart' });
                const { dash, cookie } = await dashboardOf(bot);
                expect(await dash.request('GET', '/api/controls/pause', { cookie })).toMatchObject({
                    status: 200,
                    body: { paused: true, pausedAt: 1_700_000_000, pausedBy: 'cli', reason: 'paused before the restart' },
                });

                // The DEX listeners: one factory subscription per DEX of the chain.
                await settleSubscriptionTraffic(sc, 'after the boot');
                const factories = (topic: string): string[] =>
                    sc.node.subscriptions
                        .filter((s) => s.kind === 'logs' && JSON.stringify((s.filter as { topics?: unknown }).topics) === JSON.stringify([topic]))
                        .map((s) => String((s.filter as { address?: unknown }).address).toLowerCase())
                        .sort();
                const dexes = (type: 'v2' | 'v3'): string[] =>
                    sc.ctx.chain.dexes
                        .filter((d) => d.dexType === type)
                        .map((d) => d.factoryAddress.toLowerCase())
                        .sort();
                expect(factories(PAIR_CREATED_TOPIC)).toEqual(dexes('v2'));
                expect(factories(POOL_CREATED_TOPIC)).toEqual(dexes('v3'));

                // The resumed exit monitor quotes the position's sell on its own router while the bot is paused.
                expect(opEntries('exit.monitor.resumed', bot.fromLog).map((e) => e.tradeId)).toEqual([position.id]);
                await stepFor(pollMs + 1_000, 50);
                const quotes = exitQuotes(sc, bot.fromCall);
                expect(quotes.length).toBeGreaterThanOrEqual(1);
                expect(new Set(quotes.map((q) => getAddress(q.to)))).toEqual(new Set([getAddress(sc.dex.routerAddress)]));
                expect(pauseRow(sc).paused).toBe(1);
                await stop(sc, bot);
            });
        },
    );
});
