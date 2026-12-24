// test/realpath/triage/AUD-API-002.test.ts
// Phase 23 plan 23-10 Task 1 (AUDIT-02): AUD-API-002 (RC-12), dashboard Stop disarms anti-rug.
//
// The site (src/api/routes/chains.ts POST /:name/stop): stoppedChains.add, then
// ctx.wsProvider.removeAllListeners() with no event argument, "Do NOT destroy the provider -- exit
// monitors may need it". In ethers 6.16.0 (abstract-provider.js removeAllListeners) that stops and
// deletes EVERY subscription on the provider: the DEX factory listeners and also the anti-rug
// rug-log filter that src/anti-rug/detector.ts startChainAntiRugListener installed on the same
// shared provider. POST /:name/start runs the bot's onRestart, which keeps a live provider and
// re-runs startDexListener per DEX; nothing calls startChainAntiRugListener. The heartbeat keeps
// broadcasting chain_ws_health_change "connected" every 30 s while the raw socket answers pings.
//
// Proof on the real path: a real in-process startMultiChainBot on the fake chain
// (fixtures/AUD-API-002-restart.ts withRealBoot, plan 23-24's recipe: real preflight, every DEX
// listener, the anti-rug lifecycle armed with no position, the real dashboard API with the bot's
// own onRestart, the real signal handler). After the boot, a real ETH V2 snipe through the
// listeners the boot started, bought, armed (exit monitor and anti-rug, the subscription read from
// the fake node's own list); no position exists at boot, so none is resumed. A control LP transfer
// to an allowlisted locker is evaluated, so the delivery path is shown working before Stop. The
// booted bot's own dashboard (real login, real routes, its loopback port, node:http) stops the
// chain, and in the second test starts it again: Start runs the real onRestart, the private
// closure inside startMultiChainBot (its "DEX listener restarted" lines are checked). Each test
// ends through the real SIGINT listener the boot added (operator decision 1A, plan 23-24). One
// heartbeat later, right after one of the exit monitor's polls (so the routine stop-loss cannot
// take part), the deployer pulls 95 percent of the liquidity through the real router
// (fixtures/AUD-EXIT-014-rug.ts: the pair's own Transfer, Sync and Burn logs). Measured, from the
// node and the bot: the node's subscriptions covering the pair, whether the bot evaluated the rug
// (its unsafe verdict schedules op antirug.confirm-gate.scheduled within milliseconds when the
// log arrives), and the WS-health state the dashboard was last told. The observation window is
// bounded: 3 s of fake time after the pull, less than one exit-poll interval (5 s).
//
// Anti-rug stays in dry-run (the default), so a fix that keeps the subscription evaluates the rug
// and at most logs a would-have-sold; nothing is sold either way. How many dispatches one pull
// makes is AUD-ANTIRUG-003's claim and is not asserted here.
//
// Fix signal (D-08): a Stop that removes only the factory listeners (anti-rug untouched) reads
// "looks fixed" on both claims, and an onRestart that also re-arms anti-rug reads "looks fixed" on
// the Start claim (fix-shaped src mutations, restored).
//
// Phase 24 plan 24-18 (D-39, OD-51, OD-11): fixed. Stop pauses only the chain's DEX factory
// subscribers on its WebSocket owner (pause('dex')) and Start resumes them (resume('dex')); anti-rug
// is never touched. Both claims are fixedBug, with the fixed shape pinned after each marker.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Interface, Wallet, ethers, parseEther } from 'ethers';
import { harnessState } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue, v2AmountOut, type Scenario } from '../harness/world.ts';
import { stepUntilOrFor } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { BOOT_OVERRIDES, chainRoute, deployBootContracts, withRealBoot } from './fixtures/AUD-API-002-restart.ts';
import { installSellPath } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { buyAndMine, buyRow, exitQuotes, opEntries, opLogged, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug.ts';
import { must } from '../../helpers/must.ts';

// Each test pays a real boot and, first in the file, the cold import of the bot graph, so each has
// an explicit limit like test/realpath/ordering/boot.test.ts (a realpath test that times out keeps
// running into the next test, AUD-TESTI-029). Measured on Node 22.16.0 (plan 23-32):
// stop-disarms-antirug 2.25 s and start-does-not-rearm-antirug 0.94 s alone; 5.71 s and 3.36 s
// under the full parallel run (210 files).
const RESTART_TEST_TIMEOUT_MS = 60_000;
const DEAD = '0x000000000000000000000000000000000000dead';
const V2_PAIR = new Interface([
    'function transfer(address to, uint256 value) returns (bool)',
    'event Transfer(address indexed from, address indexed to, uint256 value)',
]);

/** Subscriptions on the node whose filter covers `address`. */
function subscriptionsCovering(sc: Scenario, address: string): number {
    return sc.node.subscriptions.filter((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(address.toLowerCase())).length;
}

/** The WS-health state the dashboard was last told for the chain, since broadcast index `from`. */
function healthShown(chain: string, from: number): string | null {
    const shown = harnessState()
        .broadcasts.slice(from)
        .filter((b) => b.type === 'chain_ws_health_change' && (b.data as { chain?: string }).chain === chain)
        .map((b) => String((b.data as { state?: string }).state));
    return shown.length > 0 ? must(shown[shown.length - 1], 'shown[shown.length - 1]') : null;
}

/** A bought, armed ETH V2 position, bought through the listeners the real boot started. */
async function armedPosition(sc: Scenario<'v2'>): Promise<number> {
    const { buy } = await buyAndMine(sc);
    await waitAntiRugArmed(sc);
    expect(opLogged('exit.monitor.started')).toBe(true);
    installSellPath(sc, { bought: v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token) });
    const row = buyRow(sc);
    expect(row?.status).toBe('pending');
    return must(row, 'row').id;
}

/** Control: an LP-token transfer of the pair to an allowlisted locker reaches the evaluator. */
async function controlTransferEvaluated(sc: Scenario<'v2'>, tradeId: number): Promise<void> {
    const locker = sc.ctx.chain.antiRug.allowlistV2.map((e) => e.address).find((a) => a.toLowerCase() !== DEAD);
    expect(locker).toBeDefined();
    const holder = new Wallet(ethers.id('realpath.aud-api-002.lp-holder'));
    sc.node.setBalance(holder.address, parseEther('1'));
    const raw = await holder.signTransaction({
        chainId: 1,
        nonce: 0,
        to: sc.pair,
        value: 0n,
        gasLimit: 80_000n,
        type: 2,
        maxFeePerGas: 60_000_000_000n,
        maxPriorityFeePerGas: 1_000_000_000n,
        data: V2_PAIR.encodeFunctionData('transfer', [must(locker, 'locker'), 1_000n]),
    });
    const hash = sc.node.addForeignTransaction(raw);
    const log = V2_PAIR.encodeEventLog('Transfer', [holder.address, must(locker, 'locker'), 1_000n]);
    const from = recordedLogs().length;
    sc.node.mine({ include: [hash], logs: [{ address: sc.pair, topics: log.topics, data: log.data, transactionHash: hash }] });
    await stepUntilTrue(() => opEntries('antirug.allowlist-hit', from).some((o) => o.tradeId === tradeId), {
        what: 'the control LP transfer being evaluated before Stop',
    });
}

interface RugOutcome {
    antiRugSubscriptionsForPair: number;
    rugEvaluated: boolean;
    healthShown: string | null;
}

/**
 * One heartbeat (30 s) after `fromBroadcast`, right after an exit-monitor poll, pull 95 percent of
 * the liquidity and watch 3 s of fake time.
 */
async function rugAfterHeartbeat(sc: Scenario<'v2'>, tradeId: number, fromBroadcast: number): Promise<RugOutcome & { fromLog: number }> {
    await stepFor(31_000);
    const quotes = exitQuotes(sc).length;
    await stepUntilTrue(() => exitQuotes(sc).length > quotes, { what: 'one exit-monitor poll', maxSteps: 2_000 });
    const fromLog = recordedLogs().length;
    await pullLiquidity(sc, { removeBps: 9_500n });
    const evaluated = (): boolean => opEntries('antirug.confirm-gate.scheduled', fromLog).some((o) => o.tradeId === tradeId);
    await stepUntilOrFor(evaluated, 3_000);
    return {
        antiRugSubscriptionsForPair: subscriptionsCovering(sc, sc.pair),
        rugEvaluated: evaluated(),
        healthShown: healthShown('eth', fromBroadcast),
        fromLog,
    };
}

describe('AUD-API-002: dashboard Stop removes the anti-rug subscription and Start does not bring it back', () => {
    it(
        'stop-disarms-antirug: after the real Stop route, the node holds no anti-rug subscription for the pair, a 95 percent liquidity pull is never evaluated, and the dashboard is still told the chain is connected',
        { timeout: RESTART_TEST_TIMEOUT_MS },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: BOOT_OVERRIDES });
            deployBootContracts(sc);
            await withRealBoot(
                sc,
                async ({ dash, cookie }) => {
                    const tradeId = await armedPosition(sc);
                    expect(subscriptionsCovering(sc, sc.pair)).toBe(1);
                    await controlTransferEvaluated(sc, tradeId);

                    const fromCall = sc.node.callLog.length;
                    const fromBroadcast = harnessState().broadcasts.length;
                    expect(await chainRoute(dash, cookie, 'eth', 'stop')).toEqual({ ok: true, chain: 'eth', status: 'stopped' });
                    const out = await rugAfterHeartbeat(sc, tradeId, fromBroadcast);

                    // closes-finding: AUD-API-002
                    fixedBug(ctx, 'AUD-API-002', {
                        claim: 'stop-disarms-antirug',
                        correct: { antiRugSubscriptionsForPair: 1, rugEvaluated: true, healthShown: 'connected' },
                        actual: { antiRugSubscriptionsForPair: out.antiRugSubscriptionsForPair, rugEvaluated: out.rugEvaluated, healthShown: out.healthShown },
                    });
                    // The fixed shape, after the marker (was: the Stop route's removeAllListeners() unsubscribed
                    // every subscription, the anti-rug filter included, and left no logs subscription on the
                    // node). Stop paused only the DEX factory subscribers on the chain's WebSocket owner: one
                    // eth_unsubscribe per DEX, the factories are no longer subscribed, the anti-rug subscriber
                    // stays active and attached, and its pair subscription is the only logs subscription left.
                    const unsubscribes = sc.node.callLog.slice(fromCall).filter((c) => c.endpoint === 'ws' && c.method === 'eth_unsubscribe');
                    expect(unsubscribes).toHaveLength(sc.ctx.chain.dexes.length);
                    for (const dex of sc.ctx.chain.dexes) expect(subscriptionsCovering(sc, dex.factoryAddress)).toBe(0);
                    expect(sc.node.subscriptions.filter((s) => s.kind === 'logs')).toHaveLength(1);
                    const owner = must(sc.ctx.wsOwner, 'sc.ctx.wsOwner');
                    expect(
                        owner
                            .subscribers()
                            .filter((s) => s.kind === 'dex')
                            .map((s) => [s.state, s.attached]),
                    ).toEqual(sc.ctx.chain.dexes.map(() => ['paused', false]));
                    expect(
                        owner
                            .subscribers()
                            .filter((s) => s.kind === 'antirug')
                            .map((s) => [s.state, s.attached]),
                    ).toEqual([['active', true]]);
                    // The bot's own state says the position is protected, and the routine exit runs.
                    expect(sc.graph.registry.getRegisteredPositions('eth').map((p) => p.tradeId)).toEqual([tradeId]);
                    expect(sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token)).toBe(true);
                    // The pull was mined with the pair's own logs the filter watches.
                    expect(sc.node.logs.filter((l) => l.address.toLowerCase() === sc.pair.toLowerCase()).length).toBeGreaterThanOrEqual(4);
                    const shown = await dash.request('GET', '/api/chains', { cookie });
                    expect((shown.body as { chains: Array<{ name: string; status: string }> }).chains.map((c) => [c.name, c.status])).toEqual([
                        ['eth', 'stopped'],
                    ]);
                },
                { armedToken: sc.token },
            );
        },
    );

    it(
        'start-does-not-rearm-antirug: after the real Stop and Start routes (Start running the real onRestart of an in-process boot), the node still holds no anti-rug subscription for the pair and a liquidity pull is never evaluated',
        { timeout: RESTART_TEST_TIMEOUT_MS },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: BOOT_OVERRIDES });
            deployBootContracts(sc);
            await withRealBoot(
                sc,
                async ({ dash, cookie }) => {
                    const tradeId = await armedPosition(sc);
                    expect(subscriptionsCovering(sc, sc.pair)).toBe(1);
                    await controlTransferEvaluated(sc, tradeId);

                    const fromLogStart = recordedLogs().length;
                    await chainRoute(dash, cookie, 'eth', 'stop');
                    const fromBroadcast = harnessState().broadcasts.length;
                    const started = (await chainRoute(dash, cookie, 'eth', 'start')) as { status: string; warnings: string[] };
                    expect(started).toEqual({ ok: true, chain: 'eth', status: 'running', warnings: [] });
                    // Start re-attached every factory listener (holds for the bug and for a fix).
                    for (const dex of sc.ctx.chain.dexes)
                        await stepUntilTrue(() => subscriptionsCovering(sc, dex.factoryAddress) === 1, {
                            what: `the ${dex.name} factory listener after Start`,
                        });
                    const out = await rugAfterHeartbeat(sc, tradeId, fromBroadcast);

                    // closes-finding: AUD-API-002
                    fixedBug(ctx, 'AUD-API-002', {
                        claim: 'start-does-not-rearm-antirug',
                        correct: { antiRugSubscriptionsForPair: 1, rugEvaluated: true, healthShown: 'connected' },
                        actual: { antiRugSubscriptionsForPair: out.antiRugSubscriptionsForPair, rugEvaluated: out.rugEvaluated, healthShown: out.healthShown },
                    });
                    // The fixed shape, after the marker (was: Start re-ran the DEX listeners only and nothing
                    // re-armed anti-rug). Start resumed each DEX listener ("DEX listener restarted" per DEX);
                    // anti-rug was never removed, so it was not subscribed again either: every owner subscriber
                    // is active and attached, and the node holds each factory subscription plus the pair's.
                    expect(
                        recordedLogs()
                            .slice(fromLogStart)
                            .filter((l) => l.msg === 'DEX listener restarted'),
                    ).toHaveLength(sc.ctx.chain.dexes.length);
                    expect(opLogged('antirug.listener.subscribed', fromLogStart)).toBe(false);
                    // Plan 24-25 Task 3 (AUD-BUY-050): the boot registers anti-rug with the owner before the DEX listeners.
                    expect(
                        must(sc.ctx.wsOwner, 'sc.ctx.wsOwner')
                            .subscribers()
                            .map((s) => [s.kind, s.state, s.attached]),
                    ).toEqual([['antirug', 'active', true], ...sc.ctx.chain.dexes.map(() => ['dex', 'active', true])]);
                    expect(sc.graph.registry.getRegisteredPositions('eth').map((p) => p.tradeId)).toEqual([tradeId]);
                    expect(sc.node.subscriptions.filter((s) => s.kind === 'logs').length).toBe(sc.ctx.chain.dexes.length + 1);
                },
                { armedToken: sc.token },
            );
        },
    );
});
