// test/realpath/triage/AUD-ANTIRUG-008.test.ts
// Phase 24 plan 24-07 Task 3 (card OD-52, ruling D-44; the reconnect-alert claim closes with the
// single WebSocket owner, OD-11 / D-38): AUD-ANTIRUG-008. Anti-rug health does not track
// protection. Four claims, each in its own test, so each later fixedBug fails RED on its own label.
//
//   reconnect-alerts-cannot-fire       src/anti-rug/detector.ts handleWsClose: a constructed
//                                       provider counts as reconnected and the loop exits, so the
//                                       3-failure and >60 s tiers never fire, however long the
//                                       endpoint refuses (each refusal restarts the loop with fresh
//                                       counters). FIXED by plan 24-07's WebSocket owner commit
//                                       (OD-11, OD-52, D-38, D-44): the owner's one reconnect loop
//                                       judges an attempt by its socket ('error' or 'close' before
//                                       'open', or no 'open' within RPC_TIMEOUT_MS) and anti-rug
//                                       fires both tiers from its lifecycle events.
//   connected-without-subscription     startChainAntiRugListener broadcasts 'connected' with zero
//                                       positions (no rug-log subscription exists) and the HTTP
//                                       fallback broadcasts it before its first poll; the health
//                                       route says connected whenever a WebSocket provider object
//                                       exists.
//   allowlist-rpc-failure-inconsistent  src/bot.ts resumeAntiRugMonitoring: a boot allowlist check
//                                       that fails on an RPC error only logs and skips the chain's
//                                       resumed positions (no alert, no retry), while a later buy on
//                                       the same chain still arms anti-rug.
//   skipped-registration-only-logged   a position whose LP baseline could not be taken is left
//                                       without anti-rug with a log line only (src/bot.ts
//                                       armPositionMonitoring's catch, op antirug.baseline-snapshot-
//                                       failed; registerAntiRugPosition's no-baseline return).
// The last three are FIXED by plan 24-07's D-44 commit (OD-52, D-44), the commit right after the
// WebSocket owner commit: the health broadcast and GET /health's `antiRug` field say 'connected'
// only with a live rug-log subscription for the held positions or a completed HTTP fallback poll
// ('armed-no-positions' with none; the HTTP fallback 'starting' before its first poll); an
// allowlist check that fails on the RPC monitors the chain with the merged list, alerts once and
// re-checks in the background (30 s, doubling to 10 min); a skipped registration alerts naming the
// token and the chain. Every claim is now a fixedBug whose correct value is byte-for-byte the RED
// test's (d0b53e1).
//
// Measures chosen so another finding's fix cannot move them (each claim flips only through
// AUD-ANTIRUG-008's own fixes):
//   - alerts are read from the notifier record (recordedAlerts), broadcasts from the real
//     broadcaster (harnessState().broadcasts);
//   - "the health route says connected" is read through the real dashboard server
//     (startApiServer, GET /health, unauthenticated): the chain's `antiRug` field when the route
//     has one (D-44 adds it: the anti-rug state token, 'connected' only with a live rug-log
//     subscription or a completed fallback poll), otherwise today's `wsConnected`. Since plan
//     24-28 (AUD-API-026) the field is served behind the session, at GET /api/health/detail, and
//     is read there (the same value);
//   - claim 3 reads the detector's registered positions, not the node's subscriptions, so
//     AUD-ANTIRUG-025 (a resume drops the subscription) cannot change it.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { id } from 'ethers';
import { FakeWebSocket, harnessState } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, createTempDbFile, disposeScenarios, restartGraph, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { LOOPBACK_DASHBOARD_ENV, startDashboard } from './fixtures/AUD-BUY-011-dashboard.ts';
import { buyAndMine, buyRow, listen, opLogged, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

const DEAD = '0x000000000000000000000000000000000000dead';
/** Runtime code for an allowlisted locker: deployed contracts on mainnet, so getCode is non-empty. */
const LOCKER_CODE = '0x608060405234801561001057600080fd5b50600436106100365760003560e01c8063';
const GET_RESERVES = id('getReserves()').slice(0, 10);

/** The checker and every non-dead anti-rug allowlist address carry contract code, as on mainnet. */
function deployLockers(sc: Scenario): void {
    for (const e of [...sc.ctx.chain.antiRug.allowlistV2, ...sc.ctx.chain.antiRug.allowlistV3])
        if (e.address.toLowerCase() !== DEAD) sc.node.setCode(e.address, LOCKER_CODE);
}

/** The last chain_ws_health_change state broadcast for `chain` since broadcast index `from`. */
function lastHealthState(chain: string, from = 0): string | null {
    const evs = harnessState()
        .broadcasts.slice(from)
        .filter((b) => b.type === 'chain_ws_health_change' && (b.data as { chain?: string }).chain === chain);
    return evs.length > 0 ? String((must(evs[evs.length - 1], 'evs[evs.length - 1]').data as { state?: unknown }).state) : null;
}

/** Every chain_ws_health_change state broadcast for `chain` since `from`. */
function healthStates(chain: string, from = 0): string[] {
    return harnessState()
        .broadcasts.slice(from)
        .filter((b) => b.type === 'chain_ws_health_change' && (b.data as { chain?: string }).chain === chain)
        .map((b) => String((b.data as { state?: unknown }).state));
}

/**
 * The real health route's row for `chain` (see the header). Plan 24-28 Task 2 (AUD-API-026, IN-36): the chain's
 * `antiRug` state is served behind the session, at GET /api/health/detail (it was on the unauthenticated /health).
 */
async function healthRow(sc: Scenario): Promise<Record<string, unknown>> {
    const { startApiServer } = await import('../../../src/api/server.ts');
    const dash = await startDashboard(startApiServer, [sc.ctx]);
    const cookie = await dash.login();
    const reply = await dash.request('GET', '/api/health/detail', { cookie });
    const chains = (reply.body as { chains?: Array<Record<string, unknown>> }).chains ?? [];
    const row = chains.find((c) => c.name === sc.chain);
    if (!row) throw new Error(`health route has no row for ${sc.chain}: ${JSON.stringify(reply.body)}`);
    return row;
}

/** What the real health route says about `chain`'s anti-rug protection (see the header). */
async function healthSaysConnected(sc: Scenario): Promise<boolean> {
    const row = await healthRow(sc);
    return 'antiRug' in row ? row.antiRug === 'connected' : row.wsConnected === true;
}

/** Wait until no eth_subscribe/eth_unsubscribe reached the node for one virtual second (23-24). */
async function settleSubscriptions(sc: Scenario): Promise<void> {
    const traffic = (): number => sc.node.callLog.filter((c) => c.method === 'eth_subscribe' || c.method === 'eth_unsubscribe').length;
    let last = traffic();
    let stableSince = Date.now();
    await stepUntilTrue(
        () => {
            const n = traffic();
            if (n !== last) {
                last = n;
                stableSince = Date.now();
            }
            return Date.now() - stableSince >= 1_000;
        },
        { what: 'the subscription traffic settling', maxSteps: 40_000 },
    );
}

/** Each alert since index `from` as one string: the chain the notifier was given, then the message text. */
function alertsSince(from: number): string[] {
    return recordedAlerts()
        .slice(from)
        .map((a) => `${a.chain ?? ''} | ${a.message}`);
}

describe('AUD-ANTIRUG-008: anti-rug health signals do not track protection', () => {
    it(
        'reconnect-alerts-cannot-fire: with the endpoint refusing every connection for 150 s of harness time, neither the 3-failure nor the >60 s alert fires and no disconnected state is broadcast',
        { timeout: 180_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            deployLockers(sc);
            // A held position on eth, the anti-rug listener armed (the real snipe path).
            await listen(sc);
            await buyAndMine(sc);
            await waitAntiRugArmed(sc);
            await settleSubscriptions(sc);

            // The endpoint now refuses every new connection, and drops the live one.
            const fromAlert = recordedAlerts().length;
            const fromBroadcast = harnessState().broadcasts.length;
            const fromSockets = sc.node.socketsOpened;
            const fromAttempts = FakeWebSocket.instances.length;
            sc.node.refuseSocketOpens(true);
            sc.node.dropSocket();
            await stepUntilTrue(() => recordedLogs().some((l) => l.obj?.op === 'antirug.ws.disconnected'), { what: 'the anti-rug reconnect starting' });
            // A bounded window of harness time (the backoff, the 60 s tier and the 3-failure tier all
            // run on it); the bot's attempts are refused at the socket, as ws reports ECONNREFUSED.
            await stepFor(150_000, 100);
            const texts = alertsSince(fromAlert);
            // Setup fact, true under the bug and any fix: no connection opened during the window.
            expect(sc.node.socketsOpened).toBe(fromSockets);
            // Setup fact: the bot made at least three connection attempts in the window (a 1 s to 60 s
            // backoff makes seven in 150 s), so the 3-failure tier had its attempts.
            expect(FakeWebSocket.instances.length - fromAttempts).toBeGreaterThanOrEqual(3);

            // closes-finding: AUD-ANTIRUG-008
            fixedBug(ctx, 'AUD-ANTIRUG-008', {
                claim: 'reconnect-alerts-cannot-fire',
                correct: { disconnectedOver60sAlerts: 1, reconnectFailedAlerts: 1, disconnectedBroadcast: true },
                actual: {
                    disconnectedOver60sAlerts: texts.filter((t) => t.includes('[WS DISCONNECTED >60s]') && t.includes('eth')).length,
                    reconnectFailedAlerts: texts.filter((t) => t.includes('[WS RECONNECT FAILED]') && t.includes('eth')).length,
                    disconnectedBroadcast: healthStates('eth', fromBroadcast).includes('disconnected'),
                },
            });
            // Once the endpoint is back the owner reconnects and anti-rug reports connected again.
            sc.node.refuseSocketOpens(false);
            await stepFor(70_000, 100);
            expect(sc.node.socketsOpened).toBeGreaterThan(fromSockets);
            expect(lastHealthState('eth', fromBroadcast)).toBe('connected');
            await settleSubscriptions(sc);
        },
    );

    it(
        'connected-without-subscription: with zero held positions, and on the HTTP fallback before its first poll, the broadcast and the health route say connected although no rug-log subscription or poll exists',
        { timeout: 120_000 },
        async (ctx) => {
            // (a) eth over WebSocket, zero held positions: the boot shape (the listener armed with no
            // position, so no rug-log subscription exists).
            const ws = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
            const fromWs = harnessState().broadcasts.length;
            await stepUntil(ws.graph.detector.startChainAntiRugListener(ws.ctx));
            await stepFor(1_000);
            // Setup fact: no logs subscription exists on the node.
            expect(ws.node.subscriptions.filter((s) => s.kind === 'logs')).toEqual([]);
            const zeroPositions = {
                broadcastSaysConnected: lastHealthState('eth', fromWs) === 'connected',
                healthSaysConnected: await healthSaysConnected(ws),
            };
            await settleSubscriptions(ws);
            await disposeScenarios();

            // (b) eth with no WebSocket URL: the HTTP fallback, measured right after it started and
            // before its first poll interval elapsed.
            const http = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV, ETH_WS_URL: '' } });
            expect(http.ctx.wsProvider).toBeNull();
            const fromHttp = harnessState().broadcasts.length;
            const fromLogs = recordedLogs().length;
            await stepUntil(http.graph.detector.startChainAntiRugListener(http.ctx));
            // Setup fact: the fallback started and has not polled yet (no anti-rug getLogs reached the node).
            expect(
                recordedLogs()
                    .slice(fromLogs)
                    .some((l) => l.obj?.op === 'antirug.http-polling.started'),
            ).toBe(true);
            expect(http.node.callLog.filter((c) => c.method === 'eth_getLogs')).toEqual([]);
            const httpBeforeFirstPoll = {
                broadcastSaysConnected: lastHealthState('eth', fromHttp) === 'connected',
                healthSaysConnected: await healthSaysConnected(http),
            };

            // closes-finding: AUD-ANTIRUG-008
            fixedBug(ctx, 'AUD-ANTIRUG-008', {
                claim: 'connected-without-subscription',
                // prettier-ignore
                correct: { zeroPositions: { broadcastSaysConnected: false, healthSaysConnected: false }, httpBeforeFirstPoll: { broadcastSaysConnected: false, healthSaysConnected: false } },
                actual: { zeroPositions, httpBeforeFirstPoll },
            });
            // The states shown instead (D-44): the HTTP fallback reads 'starting' until its first poll
            // completes, then 'armed-no-positions' (it holds no position).
            expect((await healthRow(http)).antiRug).toBe('starting');
            await stepFor(2_500, 100);
            expect(http.node.callLog.some((c) => c.method === 'eth_blockNumber')).toBe(true);
            expect((await healthRow(http)).antiRug).toBe('armed-no-positions');
        },
    );

    it(
        'allowlist-rpc-failure-inconsistent: when the boot allowlist check fails on an RPC error, the resumed position is left unregistered with no alert and no retry',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
            deployLockers(sc);
            await listen(sc);
            await buyAndMine(sc);
            await waitAntiRugArmed(sc);
            await settleSubscriptions(sc);
            const trade = must(buyRow(sc), 'buyRow(sc)');

            // A restart; the boot's allowlist check meets an RPC failure on its first getCode.
            await restartGraph(sc);
            const fromAlert = recordedAlerts().length;
            const fromLog = recordedLogs().length;
            const lockers = new Set(
                [...sc.ctx.chain.antiRug.allowlistV2, ...sc.ctx.chain.antiRug.allowlistV3].map((e) => e.address.toLowerCase()).filter((a) => a !== DEAD),
            );
            sc.node.failNext('eth_getCode', { error: { code: -32603, message: 'upstream request timeout (injected)' } });
            const fromCall = sc.node.callLog.length;
            await stepUntil(sc.graph.bot.resumeAntiRugMonitoring([sc.ctx]));
            // Setup fact: the check failed on the RPC error (not on an entry with no code).
            expect(
                recordedLogs()
                    .slice(fromLog)
                    .some((l) => l.obj?.op === 'antirug.allowlist-verify-rpc-failed'),
            ).toBe(true);
            const firstCheckCalls = sc.node.callLog.slice(fromCall).filter((c) => c.method === 'eth_getCode').length;
            // A bounded window for a background retry (D-44: 30 s first, doubling).
            await stepFor(90_000, 100);
            const retried =
                sc.node.callLog.slice(fromCall).filter((c) => c.method === 'eth_getCode' && lockers.has(String((c.params as unknown[])[0]).toLowerCase()))
                    .length > firstCheckCalls;
            const alerted = alertsSince(fromAlert).some((t) => /allowlist/i.test(t) && t.includes('eth'));

            // closes-finding: AUD-ANTIRUG-008
            fixedBug(ctx, 'AUD-ANTIRUG-008', {
                claim: 'allowlist-rpc-failure-inconsistent',
                correct: { resumedPositionRegistered: true, operatorAlerted: true, checkRetried: true },
                actual: {
                    resumedPositionRegistered: sc.graph.registry.getRegisteredPositions('eth').some((p) => p.tradeId === trade.id),
                    operatorAlerted: alerted,
                    checkRetried: retried,
                },
            });
            // One failure alert, and the background re-check passed (its own alert) once the RPC answered.
            expect(alertsSince(fromAlert).filter((t) => t.includes('[ANTI-RUG ALLOWLIST CHECK FAILED]') && t.includes('eth'))).toHaveLength(1);
            expect(alertsSince(fromAlert).filter((t) => t.includes('[ANTI-RUG ALLOWLIST CHECK PASSED]') && t.includes('eth'))).toHaveLength(1);

            await settleSubscriptions(sc);
        },
    );

    it(
        'skipped-registration-only-logged: a position whose LP baseline could not be taken is left without anti-rug with a log line only, no alert naming its token and chain',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            deployLockers(sc);
            await listen(sc);
            const fromAlert = recordedAlerts().length;
            // The baseline snapshot's reserves read fails (armed once the buy is submitted, so the
            // first getReserves of the pair after the buy is the snapshot's). Plan 24-10 Task 5
            // (AUD-BUY-020, AUD-ANTIRUG-027; OD-27, D-12, D-66): the baseline is now read before the
            // trades row and, when that read fails, the arming takes the snapshot once more; both reads
            // fail here (times 2), so the baseline still cannot be taken.
            await buyAndMine(sc, {
                beforeMine: () => {
                    sc.node.failNext('eth_call', {
                        selector: GET_RESERVES,
                        to: sc.pair,
                        times: 2,
                        error: { code: -32603, message: 'upstream request timeout (injected)' },
                    });
                },
            });
            await stepUntilTrue(() => opLogged('antirug.baseline-snapshot-failed') || opLogged('antirug.register.no-baseline'), {
                what: 'the anti-rug registration being skipped',
            });
            await stepFor(5_000);
            // Setup fact: the position holds no anti-rug registration and its exit monitor runs.
            expect(sc.graph.registry.getRegisteredPositions('eth').some((p) => p.pairOrPoolAddress === sc.pair.toLowerCase())).toBe(false);
            expect(opLogged('exit.monitor.started')).toBe(true);
            const token = sc.token.toLowerCase();
            const named = alertsSince(fromAlert).filter((t) => /anti-?rug/i.test(t) && t.toLowerCase().includes(token) && t.includes('eth'));

            // closes-finding: AUD-ANTIRUG-008
            fixedBug(ctx, 'AUD-ANTIRUG-008', {
                claim: 'skipped-registration-only-logged',
                correct: { alertsNamingTokenAndChain: 1 },
                actual: { alertsNamingTokenAndChain: named.length },
            });
            expect(named[0]).toContain('[ANTI-RUG NOT ARMED]');
        },
    );
});
