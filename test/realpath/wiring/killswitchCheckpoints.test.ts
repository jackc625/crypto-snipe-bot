// test/realpath/wiring/killswitchCheckpoints.test.ts
// Phase 28 plan 28-25 (TEST-06, D-08; AUD-TESTI-009): the kill-switch checkpoints of a snipe (D-KILLSWITCH-CP1/CP2/
// CP3, src/execution/snipeV2.ts and snipeV3.ts), driven from outside the whole bot. Rewritten from
// test/integration/killswitchCheckpoints.test.ts, which called handleNewPairForChain / handleNewV3PoolForChain on a
// hand-built context with the safety bank, the transaction manager, the database, the providers and ethers mocked,
// and whose V3 cases asserted only "if the log fired" (AUD-TESTI-009).
//
// Here the whole bot boots in process on the fake chain (inProcessBoot.ts: the real startMultiChainBot) and the
// scenario's launch is mined and seen by the bot's own DEX listener. The pause is the bot's own: a row persisted
// before the boot (CP1), or the dashboard's real POST /api/controls/pause over loopback while the buy's quote is
// parked at the node (CP2) or after its bundle reached the relay (CP3). Every V2 case runs on V3 too, and every
// assertion holds unconditionally:
//   CP1  paused before the launch: the checkpoint is logged after the safety bank, before the buy's quote; nothing
//        signed.
//   CP2  paused while the quote is in flight: the quote was asked, the checkpoint is logged; nothing signed.
//   CP3  paused after the bundle reached the relay: the checkpoint is logged and the landed buy is still recorded
//        and armed (pause never panic-sells, D-PAUSE-SHAPE).
//   not paused: no checkpoint is logged, the buy is sent, lands, is recorded and armed.
// Observed: the bot's log ops, the node's eth_call log, the transactions it received, the trades and buy_intents rows.
// The other stops (a chain stopped from the dashboard, the anti-rug circuit breaker) are named in 28-25-SUMMARY.md.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import type * as net from 'node:net';
import { recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { connectDashboard } from '../triage/fixtures/AUD-BUY-011-dashboard.ts';
import { GET_AMOUNTS_OUT, V3_QUOTER, buyRow, msgLogged, opEntries, opLogged, waitAntiRugArmed } from '../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';
import { WIRING_BOOT_ENV, deployWiringContracts, settleSubscriptionTraffic, withBootedBot, type BootedBot } from './inProcessBoot.ts';

// A real boot, a launch and (CP3, not paused) a landed buy and its arming, plus the cold import of the bot graph.
const TEST_TIMEOUT_MS = 120_000;
const QUOTE_EXACT_INPUT_SINGLE = must(V3_QUOTER.getFunction('quoteExactInputSingle'), 'the V3 quote function').selector;
const SAFETY_PASSED = { v2: 'All safety checks passed, buying', v3: 'All V3 safety checks passed, buying' } as const;
const CHECKPOINTS = ['killswitch.cp1', 'killswitch.cp2', 'killswitch.cp3'];

type Dex = 'v2' | 'v3';

async function bootableScenario(dexType: Dex): Promise<Scenario> {
    const sc = await createScenario({ chain: 'eth', dexType, overrides: WIRING_BOOT_ENV });
    deployWiringContracts(sc);
    return sc;
}

/** The buy's quote at the node: the V2 router's getAmountsOut or the V3 quoter's quoteExactInputSingle. */
function quoteTarget(sc: Scenario): { to: string; selector: string } {
    return sc.dex.dexType === 'v3' ? { to: sc.dex.quoterAddress, selector: QUOTE_EXACT_INPUT_SINGLE } : { to: sc.dex.routerAddress, selector: GET_AMOUNTS_OUT };
}

/** The quote calls the node received after the log line `op` (on the shared sequence counter). */
function quotesAfter(sc: Scenario, op: string, fromLog: number): number {
    const q = quoteTarget(sc);
    const line = must(
        recordedLogs()
            .slice(fromLog)
            .find((l) => l.obj?.op === op),
        op,
    );
    return sc.node.callLog.filter((c) => c.seq > line.seq && c.method === 'eth_call' && c.to === q.to.toLowerCase() && c.selector === q.selector).length;
}

/** The launch, mined and delivered to the bot's own listener. */
async function launch(sc: Scenario): Promise<void> {
    if (sc.dex.dexType === 'v3') await sc.fireNewPool();
    else await sc.fireNewPair();
}

/** The checkpoint lines since `fromLog`: exactly one, for the scenario's token (and fee tier on V3). */
function expectCheckpoint(sc: Scenario, op: string, reason: string, fromLog: number): void {
    const entries = opEntries(op, fromLog);
    expect(entries).toEqual([expect.objectContaining({ op, reason, ...(sc.dex.dexType === 'v3' ? { feeTier: must(sc.feeTier, 'the fee tier') } : {}) })]);
    expect(String(must(entries[0], 'the checkpoint line').token).toLowerCase()).toBe(sc.token.toLowerCase());
}

function bundlesSent(sc: Scenario): number {
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.submitted.filter((s) => s.route === 'bundle' && (s.tx.from ?? '').toLowerCase() === wallet).length;
}

function intentStates(sc: Scenario): string[] {
    return (sc.graph.db.prepare('SELECT state FROM buy_intents ORDER BY id').all() as Array<{ state: string }>).map((r) => r.state);
}

/** Nothing was signed for the token: no transaction reached the node or a relay, no intent row, no trades row. */
function expectNothingSigned(sc: Scenario): void {
    expect(sc.node.submitted).toEqual([]);
    expect(sc.timeline.entries.filter((e) => e.kind === 'relay')).toEqual([]);
    expect(intentStates(sc)).toEqual([]);
    expect(buyRow(sc)).toBeUndefined();
}

/** The operator's Pause on the booted bot's own dashboard (login, then POST /api/controls/pause). */
async function pauseFromDashboard(bot: BootedBot, reason: string): Promise<void> {
    const dash = await connectDashboard((bot.server.address() as net.AddressInfo).port);
    const cookie = await dash.login();
    const r = await dash.request('POST', '/api/controls/pause', { cookie, json: { pausedBy: 'dashboard', reason } });
    expect(r).toMatchObject({ status: 200, body: { ok: true, paused: true, pausedBy: 'dashboard', reason } });
}

/** Mine the buy bundle at its target block, as ethers' bundle wait expects, and wait for its trades row and arming. */
async function landBuy(sc: Scenario): Promise<string> {
    const buy = must(
        sc.node.submitted.find((s) => s.route === 'bundle'),
        'the buy bundle',
    );
    await stepFor(12_000);
    sc.node.mine({ include: [buy.hash] });
    await stepUntilTrue(() => buyRow(sc) !== undefined, { what: 'the landed buy recorded', maxSteps: 20_000 });
    await waitAntiRugArmed(sc);
    return buy.hash;
}

async function stop(sc: Scenario, bot: BootedBot): Promise<void> {
    await settleSubscriptionTraffic(sc, 'before the signal');
    bot.sigint();
    expect(bot.exitCalls).toEqual([0]);
}

for (const dexType of ['v2', 'v3'] as const) {
    describe(`the kill switch of a ${dexType} snipe on the whole bot (AUD-TESTI-009)`, () => {
        it(
            `CP1: paused before the launch (a persisted pause row), the ${dexType} buy stops after the safety bank, before its own quote; nothing is signed`,
            { timeout: TEST_TIMEOUT_MS },
            async () => {
                const sc = await bootableScenario(dexType);
                sc.graph.dbModule.setPauseState.run(Math.floor(Date.now() / 1000), 'cli', 'paused before the boot');
                await withBootedBot(sc, async (bot) => {
                    await settleSubscriptionTraffic(sc, 'after the boot');
                    const fromLog = recordedLogs().length;
                    await launch(sc);
                    await stepUntilTrue(() => opLogged('killswitch.cp1', fromLog), { what: 'CP1', maxSteps: 20_000 });
                    expectCheckpoint(sc, 'killswitch.cp1', 'global-pause', fromLog);
                    expect(msgLogged(SAFETY_PASSED[dexType], fromLog), 'the safety bank passed first').toBe(true);
                    await stepFor(5_000);
                    // The buy's own quote comes after CP1 (the V3 safety bank quotes before it, the V2 bank does not).
                    expect(quotesAfter(sc, 'killswitch.cp1', fromLog), 'no quote after the checkpoint').toBe(0);
                    expect(opLogged('killswitch.cp2', fromLog) || opLogged('killswitch.cp3', fromLog)).toBe(false);
                    expectNothingSigned(sc);
                    await stop(sc, bot);
                });
            },
        );

        it(
            `CP2: Pause pressed on the dashboard while the ${dexType} quote is in flight: the quote was asked, the built buy is discarded before submit; nothing is signed`,
            { timeout: TEST_TIMEOUT_MS },
            async () => {
                const sc = await bootableScenario(dexType);
                await withBootedBot(sc, async (bot) => {
                    await settleSubscriptionTraffic(sc, 'after the boot');
                    const fromLog = recordedLogs().length;
                    const held = sc.node.hold('eth_call', { ...quoteTarget(sc), after: () => msgLogged(SAFETY_PASSED[dexType], fromLog) });
                    await launch(sc);
                    await stepUntilTrue(() => held.heldCount === 1, { what: 'the quote parked at the node', maxSteps: 20_000 });
                    await pauseFromDashboard(bot, `killswitch ${dexType} cp2`);
                    held.release();
                    await stepUntilTrue(() => opLogged('killswitch.cp2', fromLog), { what: 'CP2', maxSteps: 20_000 });
                    expectCheckpoint(sc, 'killswitch.cp2', 'global-pause', fromLog);
                    expect(opLogged('killswitch.cp1', fromLog)).toBe(false);
                    expect(held.heldCount, 'the quote was asked once').toBe(1);
                    await stepFor(5_000);
                    expectNothingSigned(sc);
                    await stop(sc, bot);
                });
            },
        );

        it(
            `CP3: Pause pressed on the dashboard after the ${dexType} bundle reached the relay: the checkpoint is logged and the landed buy is still recorded and armed`,
            { timeout: TEST_TIMEOUT_MS },
            async () => {
                const sc = await bootableScenario(dexType);
                await withBootedBot(sc, async (bot) => {
                    await settleSubscriptionTraffic(sc, 'after the boot');
                    const fromLog = recordedLogs().length;
                    await launch(sc);
                    await stepUntilTrue(() => bundlesSent(sc) === 1, { what: 'the buy bundle reaching the relay', maxSteps: 20_000 });
                    await pauseFromDashboard(bot, `killswitch ${dexType} cp3`);
                    const hash = await landBuy(sc);
                    expectCheckpoint(sc, 'killswitch.cp3', 'global-pause-after-submit', fromLog);
                    expect(opLogged('killswitch.cp1', fromLog) || opLogged('killswitch.cp2', fromLog)).toBe(false);
                    expect(buyRow(sc)).toMatchObject({ status: 'pending', pool_type: dexType });
                    expect(must(sc.graph.db.prepare("SELECT tx_hash FROM trades WHERE action = 'buy'").get(), 'the buy row')).toEqual({ tx_hash: hash });
                    expect(intentStates(sc)).toEqual(['landed']);
                    expect(opLogged('exit.monitor.started', fromLog), 'the exit monitor started').toBe(true);
                    await stop(sc, bot);
                });
            },
        );

        it(`not paused: no checkpoint is logged and the ${dexType} buy is sent, lands, is recorded and armed`, { timeout: TEST_TIMEOUT_MS }, async () => {
            const sc = await bootableScenario(dexType);
            await withBootedBot(sc, async (bot) => {
                await settleSubscriptionTraffic(sc, 'after the boot');
                const fromLog = recordedLogs().length;
                await launch(sc);
                await stepUntilTrue(() => bundlesSent(sc) === 1, { what: 'the buy bundle reaching the relay', maxSteps: 20_000 });
                const hash = await landBuy(sc);
                expect(CHECKPOINTS.filter((op) => opLogged(op, fromLog))).toEqual([]);
                expect(buyRow(sc)).toMatchObject({ status: 'pending', pool_type: dexType });
                expect(must(sc.graph.db.prepare("SELECT tx_hash FROM trades WHERE action = 'buy'").get(), 'the buy row')).toEqual({ tx_hash: hash });
                expect(intentStates(sc)).toEqual(['landed']);
                expect(opLogged('exit.monitor.started', fromLog), 'the exit monitor started').toBe(true);
                await stop(sc, bot);
            });
        });
    });
}
