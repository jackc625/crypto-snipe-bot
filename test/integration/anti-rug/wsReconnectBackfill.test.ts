// test/integration/anti-rug/wsReconnectBackfill.test.ts
// Phase 19 / Plan 19-04c — Anti-rug WS lifecycle (heartbeat + reconnect +
// backfill + HTTP polling fallback + tiered D-VIS-WS-HEALTH alerts).
//
// Tests 21-29 (9 total):
//   - Heartbeat-dead → terminate → reconnect (Test 21)
//   - Reconnect → re-subscribe with same filter union (Test 22)
//   - Reconnect → backfill via getLogsForBackfill chunked (Test 23)
//   - Backfill gap > maxBackfillBlocks → FAIL CLOSED + GAP DETECTED alert (Test 24)
//   - Backfilled events evaluate but DO NOT call triggerAntiRugExit (Test 25)
//   - HTTP polling fallback when wsProvider===null (Test 26)
//   - D-VIS-WS-HEALTH tiered alerts:
//     - 3 consecutive reconnect failures → WS RECONNECT FAILED alert (Test 27)
//     - Disconnect >60s → WS DISCONNECTED >60s alert (Test 28)
//     - Backfill gap > max → GAP DETECTED alert message format (Test 29)
//
// Phase 24 plan 24-07 (D-38, OD-11; AC-68): the anti-rug detector's own reconnect loop
// (handleWsClose) and heartbeat (setupHeartbeat) are gone; the chain's WebSocket owner
// (src/utils/provider.ts ChainWsOwner) alone reconnects and heartbeats, and anti-rug is its
// subscriber. These tests now drive the REAL owner instead of handleWsClose: the context's
// wsProvider is a getter for the owner's current provider (as createChainContext defines it), the
// provider double is built by the owner's own creator (so the socket is the owner's, with its
// 'error' listener), and the socket double replaces the WebSocket class of the ws module ethers
// loads (the module the owner builds sockets from), so nothing connects anywhere. A drop is the
// socket emitting 'close' (was: calling the detector's raw close handlers); a failed attempt is a
// socket that emits 'error' then 'close' before 'open' (was: a WebSocketProvider constructor that
// throws, which never happens in production). Each changed assertion is mapped old -> new in the
// owner commit's body; none is deleted without a counterpart.
//
// Mock strategy (mirrors test/integration/wsReconnect.test.ts):
//   - vi.doMock('ethers', ...) — class-based MockWebSocketProvider tracks
//     constructor calls + on(filter, cb) / off + .destroy() and exposes the socket its creator
//     made as .websocket (MockSocket: 'open' / 'error' / 'close' / 'pong' events, ping(),
//     terminate()).
//   - vi.doMock('../../../src/utils/db', ...) — upsertChainState + getChainState
//     as spy stmts so we can assert (lastSeen, currentBlock) round-trips and
//     drive the gap-detected branch.
//   - vi.doMock('../../../src/utils/notifier', ...) — sendCtxAlert as a spy so
//     we can assert exact Telegram alert message format per D-VIS-WS-HEALTH.
//   - vi.doMock('../../../src/api/ws/broadcaster', ...) — broadcast spy for the
//     chain_ws_health_change + antirug_event events Plan 19-06 consumes.
//   - vi.doMock('../../../src/anti-rug/exitTrigger', ...) — triggerAntiRugExit
//     spy so Test 25 can assert NEVER-CALLED on backfilled events.
//   - vi.doMock('../../../src/anti-rug/lpBaseline', ...) + injected
//     evaluateRugSignals via the FOUNDATION's _setEvaluateRugSignalsForTesting
//     hook so test 25 can inject a `verdict:'unsafe'` evaluator without
//     reaching the real V2/V3 signal evaluation in 19-04b.
//   - vi.useFakeTimers() — drives the owner's reconnect backoff, its 30s heartbeat interval
//     (Test 21) + the 60s disconnect threshold (Test 28).
//
// Each test gets a FRESH module instance via vi.resetModules() + vi.doMock + a
// dynamic await import() inside the test body — same module-isolation pattern
// as Phase 18 / Plan 19-04a/b tests.

import {
    describe,
    it,
    expect,
    vi,
    beforeEach,
    afterEach,
} from 'vitest';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

// ---------------------------------------------------------------------------
// Shared spy declarations (assigned in beforeEach)
// ---------------------------------------------------------------------------

let logInfo: ReturnType<typeof vi.fn>;
let logWarn: ReturnType<typeof vi.fn>;
let logError: ReturnType<typeof vi.fn>;
let logFatal: ReturnType<typeof vi.fn>;
let logDebug: ReturnType<typeof vi.fn>;

let sendCtxAlertMock: ReturnType<typeof vi.fn>;
let broadcastMock: ReturnType<typeof vi.fn>;
let triggerAntiRugExitMock: ReturnType<typeof vi.fn>;
let loadLpBaselineMock: ReturnType<typeof vi.fn>;

let upsertChainStateRun: ReturnType<typeof vi.fn>;
let getChainStateGet: ReturnType<typeof vi.fn>;

// The socket double: what the owner's creator builds instead of a ws WebSocket. It opens on the
// next microtask (as ws does after its handshake), unless socketFailuresRemaining is above zero:
// then it is refused, as ws refuses a connect (CLOSING at once, then 'error' and 'close' 1006 on
// the next tick, never 'open').
let mockSockets: MockSocket[];
let socketFailuresRemaining: number;

class MockSocket extends EventEmitter {
    url: string;
    readyState = 0;
    isAlive?: boolean;
    pingCount = 0;
    terminateCount = 0;

    constructor(url: string) {
        super();
        this.url = url;
        mockSockets.push(this);
        queueMicrotask(() => {
            if (this.readyState !== 0) return;
            if (socketFailuresRemaining > 0) {
                socketFailuresRemaining -= 1;
                this.readyState = 2;
                process.nextTick(() => {
                    this.readyState = 3;
                    this.emit('error', Object.assign(new Error(`connect ECONNREFUSED (mock) ${url}`), { code: 'ECONNREFUSED' }));
                    this.emit('close', 1006, '');
                });
                return;
            }
            this.readyState = 1;
            this.emit('open');
        });
    }

    ping(): void {
        if (this.readyState === 0) throw new Error('WebSocket is not open: readyState 0 (CONNECTING)');
        this.pingCount += 1;
    }

    terminate(): void {
        this.terminateCount += 1;
        this.close();
    }

    close(): void {
        if (this.readyState === 3) return;
        this.readyState = 3;
        this.emit('close', 1006, '');
    }

    send(): void {}
}

// MockWebSocketProvider tracking — populated by the ethers mock factory.
interface MockWsInstance {
    onCalls: Array<[unknown, (logEvent: unknown) => void]>;
    offCalls: Array<[unknown, (logEvent: unknown) => void]>;
    destroyed: boolean;
    websocket: MockSocket;
    on(filter: unknown, handler: (logEvent: unknown) => void): void;
    off(filter: unknown, handler: (logEvent: unknown) => void): void;
    destroy(): Promise<void>;
}

let mockWsInstances: MockWsInstance[];

// The provider double ethers' WebSocketProvider becomes: the owner gives it its creator function,
// which it calls once, as ethers does, to get the socket.
class MockWebSocketProvider {
    onCalls: Array<[unknown, (logEvent: unknown) => void]> = [];
    offCalls: Array<[unknown, (logEvent: unknown) => void]> = [];
    destroyed = false;
    websocket: MockSocket;

    constructor(urlOrCreator: string | (() => unknown), _chainId?: number) {
        this.websocket = (typeof urlOrCreator === 'function' ? urlOrCreator() : new MockSocket(urlOrCreator)) as MockSocket;
        mockWsInstances.push(this as unknown as MockWsInstance);
    }
    on(filter: unknown, handler: (logEvent: unknown) => void) {
        this.onCalls.push([filter, handler]);
    }
    off(filter: unknown, handler: (logEvent: unknown) => void) {
        this.offCalls.push([filter, handler]);
    }
    async destroy(): Promise<void> {
        this.destroyed = true;
        this.websocket.close();
    }
}

// The ws module ethers itself loads, whose WebSocket export the owner reads at each build.
const wsExports = createRequire(createRequire(import.meta.url).resolve('ethers'))('ws') as { WebSocket: unknown };
const realWsClass = wsExports.WebSocket;

// ---------------------------------------------------------------------------
// Per-test setup
// ---------------------------------------------------------------------------

beforeEach(() => {
    vi.resetModules();
    vi.useRealTimers();

    logInfo = vi.fn();
    logWarn = vi.fn();
    logError = vi.fn();
    logFatal = vi.fn();
    logDebug = vi.fn();

    sendCtxAlertMock = vi.fn().mockResolvedValue(undefined);
    broadcastMock = vi.fn();
    triggerAntiRugExitMock = vi.fn().mockResolvedValue(true);
    loadLpBaselineMock = vi.fn();

    upsertChainStateRun = vi.fn();
    getChainStateGet = vi.fn().mockReturnValue(undefined);

    mockWsInstances = [];
    mockSockets = [];
    socketFailuresRemaining = 0;
    wsExports.WebSocket = MockSocket;

    vi.doMock('../../../src/utils/logger', () => ({
        logger: {
            child: () => ({
                info: logInfo,
                warn: logWarn,
                error: logError,
                fatal: logFatal,
                debug: logDebug,
            }),
            info: logInfo,
            warn: logWarn,
            error: logError,
            fatal: logFatal,
            debug: logDebug,
        },
    }));

    vi.doMock('../../../src/utils/notifier', () => ({
        sendCtxAlert: sendCtxAlertMock,
    }));

    vi.doMock('../../../src/api/ws/broadcaster', () => ({
        broadcast: broadcastMock,
    }));

    vi.doMock('../../../src/anti-rug/exitTrigger', () => ({
        triggerAntiRugExit: triggerAntiRugExitMock,
        // Plan 24-19 Task 2: the detector dispatches through dispatchAntiRugExit (the outcome told apart).
        dispatchAntiRugExit: async (...args: unknown[]) => ((await triggerAntiRugExitMock(...args)) ? 'sold' : 'failed'),
    }));

    vi.doMock('../../../src/anti-rug/lpBaseline', () => ({
        loadLpBaseline: loadLpBaselineMock,
    }));

    // Capture upsertChainState.run + getChainState.get bindings.
    vi.doMock('../../../src/utils/db', () => ({
        listChainStops: { all: () => [] }, insertChainStop: { run: () => ({ changes: 1 }) }, deleteChainStop: { run: () => ({ changes: 1 }) }, // plan 24-28 Task 4 (AUD-API-028, D-259): no saved chain stop
        upsertChainState: { run: upsertChainStateRun },
        getChainState: { get: getChainStateGet },
        // Stubs for any other db symbols that detector.ts may import.
        db: { prepare: vi.fn() },
        insertTrade: vi.fn(),
        updateTradeStatus: vi.fn(),
        isTokenSniped: vi.fn(),
        getOpenPositionCount: vi.fn(),
        getTotalExposure: vi.fn(),
        getDailyRealizedLoss: vi.fn(),
        upsertExitState: vi.fn(),
        getExitState: vi.fn(),
        deleteExitState: vi.fn(),
        getTradeIdForPendingToken: vi.fn(),
        upsertLpBaseline: { run: vi.fn() },
        getLpBaseline: { get: vi.fn() },
        deleteLpBaseline: { run: vi.fn() },
        // Phase 20 / Plan 20-03 — startChainAntiRugListener now calls
        // setAntirugDryRunStarted.run(chain, now, now). Stub as no-op since
        // this test verifies WS lifecycle (heartbeat + reconnect + backfill),
        // not db persistence of the dry-run timestamp.
        setAntirugDryRunStarted: { run: vi.fn() },
        getAntirugDryRunStarted: { get: vi.fn().mockReturnValue(undefined) },
    }));

    // Mock ethers — class-based WebSocketProvider (namespace and named export, so the owner's
    // `ethers.WebSocketProvider` reaches it); bare-bones Contract.
    vi.doMock('ethers', async () => {
        const actual = await vi.importActual<typeof import('ethers')>('ethers');

        return {
            ...actual,
            WebSocketProvider: MockWebSocketProvider,
            ethers: { ...actual.ethers, WebSocketProvider: MockWebSocketProvider },
            // Contract — minimal mock; only used by the V2/V3 evaluator paths
            // which 19-04c does NOT exercise (we inject the evaluator shim
            // via _setEvaluateRugSignalsForTesting so the real evaluator is
            // never reached in these tests).
            Contract: class MockContract {
                constructor() {}
            },
        };
    });
});

afterEach(async () => {
    // Best-effort registry reset between tests — this also clears any
    // anti-rug disconnect timers (they would otherwise bleed into the next test).
    try {
        const mod = await import('../../../src/anti-rug/detector');
        if (typeof mod._resetRegistryForTesting === 'function') {
            mod._resetRegistryForTesting();
        }
    } catch {
        // Module may not have loaded — that's fine.
    }
    // Clear any remaining pending timers BEFORE switching back to real
    // timers, so background work scheduled by the production code (e.g.
    // the owner's reconnect-backoff sleeps and heartbeat interval) does not
    // race through real time and call into now-unmocked binaries.
    if (vi.isFakeTimers()) {
        vi.clearAllTimers();
    }
    vi.useRealTimers();
    wsExports.WebSocket = realWsClass;
    // NOTE: do NOT call vi.doUnmock here. vi.resetModules() at the start
    // of the next beforeEach reloads the module graph fresh, and the
    // next beforeEach re-establishes vi.doMock for each dependency. An
    // explicit vi.doUnmock here could fight with module-graph caching
    // edge cases when a prior test's production code still holds an
    // import reference (e.g. a still-pending Promise inside the reconnect
    // loop). The cleanest invariant is: doMock in beforeEach, then
    // resetModules at the start of the next beforeEach handles isolation.
});

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

interface StubChainCtx {
    chain: {
        name: string;
        displayName: string;
        chainId: number;
        wsRpcUrl: string | null;
        antiRug: {
            backfillCapBlocks: number;
            maxBackfillBlocks: number;
            lpRemovalPct: number;
            confirmBlocks: number;
            allowlistV2: unknown[];
            allowlistV3: unknown[];
        };
    };
    wsProvider: unknown;
    httpProvider: {
        getBlockNumber: ReturnType<typeof vi.fn>;
        getLogs: ReturnType<typeof vi.fn>;
        getCode: ReturnType<typeof vi.fn>;
        on: ReturnType<typeof vi.fn>;
        off: ReturnType<typeof vi.fn>;
    };
}

function buildCtx(opts: {
    withWs?: boolean;
    backfillCapBlocks?: number;
    maxBackfillBlocks?: number;
    chainName?: string;
} = {}): StubChainCtx {
    const withWs = opts.withWs ?? true;
    return {
        chain: {
            name: opts.chainName ?? 'eth',
            displayName: '[ETH]',
            chainId: 1,
            wsRpcUrl: withWs ? 'wss://test.example.com' : null,
            antiRug: {
                backfillCapBlocks: opts.backfillCapBlocks ?? 10,
                maxBackfillBlocks: opts.maxBackfillBlocks ?? 7200,
                lpRemovalPct: 50,
                confirmBlocks: 0,
                allowlistV2: [],
                allowlistV3: [],
            },
        },
        // With a WebSocket URL, buildCtxWithWs replaces this with the owner getter.
        wsProvider: null,
        httpProvider: {
            getBlockNumber: vi.fn().mockResolvedValue(18_000_000),
            getLogs: vi.fn().mockResolvedValue([]),
            getCode: vi.fn().mockResolvedValue('0x60'),
            on: vi.fn(),
            off: vi.fn(),
        },
    };
}

// Build a ctx whose wsProvider is the chain WebSocket owner's current provider, as
// createChainContext defines it (the owner's first provider is built by getWsProvider).
async function buildCtxWithWs(opts: {
    backfillCapBlocks?: number;
    maxBackfillBlocks?: number;
    chainName?: string;
} = {}): Promise<{ ctx: StubChainCtx; wsProvider: MockWsInstance }> {
    const ctx = buildCtx({ ...opts, withWs: true });
    const provider = await import('../../../src/utils/provider');
    provider.getWsProvider(ctx.chain.name, ctx.chain.wsRpcUrl!, ctx.chain.chainId);
    const owner = provider.getWsOwner(ctx.chain.name, ctx.chain.wsRpcUrl!, ctx.chain.chainId);
    Object.defineProperty(ctx, 'wsProvider', { get: () => owner.current, enumerable: true, configurable: true });
    Object.defineProperty(ctx, 'wsOwner', { value: owner, enumerable: false });
    // The socket opens on the next microtask.
    await Promise.resolve();
    expect(owner.isUp()).toBe(true);
    return { ctx, wsProvider: owner.current as unknown as MockWsInstance };
}

/** The endpoint drops the live connection: its socket emits 'close' (was: the detector's close handlers called directly). */
function dropSocket(wsProvider: MockWsInstance): void {
    wsProvider.websocket.close();
}

function makeBaseline(poolType: 'v2' | 'v3', addr: string, tradeId: number) {
    return {
        tradeId,
        poolType,
        pairOrPoolAddress: addr.toLowerCase(),
        v2Token0Reserve: poolType === 'v2' ? '1000000000000000000' : null,
        v2Token1Reserve: poolType === 'v2' ? '2000000000000000000' : null,
        v2LpTotalSupply: poolType === 'v2' ? '1000000000' : null,
        v3ActiveLiquidity: poolType === 'v3' ? '1000000000000000000' : null,
        v3TickAtSnapshot: poolType === 'v3' ? 100 : null,
        v3PositionNftId: null,
        v3FeeTier: poolType === 'v3' ? 3000 : null,
        snapshotBlock: 18_000_000,
        snapshotTs: 1_700_000_000,
    };
}

const V2_DEX = {
    dexType: 'v2' as const,
    name: 'uniswap-v2',
    factoryAddress: '0xf000000000000000000000000000000000000001',
    routerAddress: '0xf000000000000000000000000000000000000002',
};

// ===========================================================================
// Heartbeat — Test 21
// ===========================================================================

describe('Phase 19 — Anti-rug WS lifecycle: heartbeat', () => {
    it('Test 21: heartbeat-dead path — isAlive=false at next interval → ws.terminate() → close fires reconnect', async () => {
        vi.useFakeTimers();

        const mod = await import('../../../src/anti-rug/detector');
        const { ctx, wsProvider } = await buildCtxWithWs();
        const pair = '0xaaaa0000000000000000000000000000000000a1';

        loadLpBaselineMock.mockReturnValueOnce(makeBaseline('v2', pair, 21));
        await mod.registerAntiRugPosition(
            ctx as unknown as Parameters<typeof mod.registerAntiRugPosition>[0],
            V2_DEX as unknown as Parameters<typeof mod.registerAntiRugPosition>[1],
            '0xToken210000000000000000000000000000000000',
            pair,
            { kind: 'trade', tradeId: 21 },
            null,
        );
        // No prior chain_state — backfill returns early.
        getChainStateGet.mockReturnValue(undefined);
        await mod.startChainAntiRugListener(
            ctx as unknown as Parameters<typeof mod.startChainAntiRugListener>[0],
        );

        // Sanity: one WS subscription installed.
        expect(wsProvider.onCalls.length).toBeGreaterThan(0);
        // Sanity: the owner's heartbeat 'pong' listener and its 'close' listener are on the socket
        // (was: the detector's pongHandlers / closeHandlers arrays of the old socket double).
        expect(wsProvider.websocket.listenerCount('pong')).toBeGreaterThan(0);
        expect(wsProvider.websocket.listenerCount('close')).toBeGreaterThan(0);

        // First heartbeat tick: the owner pings the open socket and now waits for a pong.
        await vi.advanceTimersByTimeAsync(30_000);
        expect(wsProvider.websocket.pingCount).toBeGreaterThanOrEqual(1);
        // (was: isAlive set false on the socket by the detector's tick; the owner keeps that
        // pong-pending flag itself.) No pong yet and nothing replaced: still the one provider.
        expect(wsProvider.websocket.terminateCount).toBe(0);
        expect(mockWsInstances.length).toBe(1);

        // Force the second tick — production code does:
        //   if (!alive) return ws.terminate();
        // Capture the existing terminate count to assert progress.
        const terminateCountBefore = wsProvider.websocket.terminateCount;
        await vi.advanceTimersByTimeAsync(30_000);
        // ws.terminate() was called because no pong arrived between intervals.
        expect(wsProvider.websocket.terminateCount).toBeGreaterThan(
            terminateCountBefore,
        );
        // Terminate fires the 'close' handler, which triggers the reconnect
        // path. Advance through reconnect backoff (1s) + buffer for the
        // reconnect await chain. We do NOT use runAllTimersAsync here because
        // the heartbeat setInterval (re-armed by the successful reconnect)
        // would loop forever for the test timer-budget.
        await vi.advanceTimersByTimeAsync(2_000);
        expect(mockWsInstances.length).toBeGreaterThanOrEqual(2);
    });
});

// ===========================================================================
// Reconnect — Tests 22, 27
// ===========================================================================

describe('Phase 19 — Anti-rug WS lifecycle: reconnect', () => {
    it('Test 22: reconnect re-subscribes with the same filter (address-union + topic-union) on the new wsProvider', async () => {
        vi.useFakeTimers();

        const mod = await import('../../../src/anti-rug/detector');
        const { ctx, wsProvider } = await buildCtxWithWs();
        const pair = '0xbbbb0000000000000000000000000000000000a2';

        loadLpBaselineMock.mockReturnValueOnce(makeBaseline('v2', pair, 22));
        await mod.registerAntiRugPosition(
            ctx as unknown as Parameters<typeof mod.registerAntiRugPosition>[0],
            V2_DEX as unknown as Parameters<typeof mod.registerAntiRugPosition>[1],
            '0xToken220000000000000000000000000000000000',
            pair,
            { kind: 'trade', tradeId: 22 },
            null,
        );
        getChainStateGet.mockReturnValue(undefined);
        await mod.startChainAntiRugListener(
            ctx as unknown as Parameters<typeof mod.startChainAntiRugListener>[0],
        );

        // Capture the original filter from the initial subscription.
        const originalFilter = wsProvider.onCalls[wsProvider.onCalls.length - 1][0] as {
            address: string[];
            topics: string[][];
        };
        expect(originalFilter.address).toContain(pair.toLowerCase());

        // Fire 'close' on the original ws to trigger the reconnect path.
        dropSocket(wsProvider);
        // Reconnect uses exponential backoff starting at 1s; drive past the
        // first attempt. Bounded advance (NOT runAllTimersAsync) so the
        // post-reconnect heartbeat setInterval doesn't loop forever.
        await vi.advanceTimersByTimeAsync(2_000);

        // A new wsProvider was constructed.
        expect(mockWsInstances.length).toBeGreaterThanOrEqual(2);
        const newWs = mockWsInstances[mockWsInstances.length - 1];

        // The new ws has a fresh .on() call with the same filter union.
        expect(newWs.onCalls.length).toBeGreaterThan(0);
        const newFilter = newWs.onCalls[newWs.onCalls.length - 1][0] as {
            address: string[];
            topics: string[][];
        };
        // Same address union.
        expect(newFilter.address).toEqual(originalFilter.address);
        // Topic union preserved across reconnect.
        expect(newFilter.topics.length).toBe(originalFilter.topics.length);
        expect(newFilter.topics[0]).toEqual(originalFilter.topics[0]);
        // Reconnect succeeded — health broadcast went out.
        expect(broadcastMock).toHaveBeenCalledWith(
            'chain_ws_health_change',
            expect.objectContaining({ state: 'connected' }),
        );
    });

    it('Test 27: 3 consecutive WebSocketProvider construction failures → WS RECONNECT FAILED Telegram alert (D-VIS-WS-HEALTH)', async () => {
        vi.useFakeTimers();

        const mod = await import('../../../src/anti-rug/detector');
        const { ctx, wsProvider } = await buildCtxWithWs();
        const pair = '0xcccc0000000000000000000000000000000000a3';

        loadLpBaselineMock.mockReturnValueOnce(makeBaseline('v2', pair, 27));
        await mod.registerAntiRugPosition(
            ctx as unknown as Parameters<typeof mod.registerAntiRugPosition>[0],
            V2_DEX as unknown as Parameters<typeof mod.registerAntiRugPosition>[1],
            '0xToken270000000000000000000000000000000000',
            pair,
            { kind: 'trade', tradeId: 27 },
            null,
        );
        getChainStateGet.mockReturnValue(undefined);
        await mod.startChainAntiRugListener(
            ctx as unknown as Parameters<typeof mod.startChainAntiRugListener>[0],
        );

        // The next 3 reconnect attempts fail: each attempt's socket emits 'error' before 'open'
        // (was: the next 3 WebSocketProvider constructions throw, which never happens in production).
        socketFailuresRemaining = 3;
        // Fire 'close' on the original ws to trigger reconnect.
        dropSocket(wsProvider);
        // Drive the exponential backoff: 1s + 2s + 4s + 8s = 15s covers the
        // first 4 attempts (3 failures + 1 success). Use bounded advance
        // (NOT runAllTimersAsync) so the post-reconnect heartbeat setInterval
        // doesn't loop forever.
        await vi.advanceTimersByTimeAsync(20_000);

        // sendCtxAlert was called with the WS RECONNECT FAILED message format.
        const reconnectFailedCall = sendCtxAlertMock.mock.calls.find(
            (c) =>
                typeof c[1] === 'string' &&
                c[1].includes('[WS RECONNECT FAILED]') &&
                c[1].includes('3 consecutive reconnect attempts failed'),
        );
        expect(reconnectFailedCall).toBeTruthy();
        // Chain name in the alert.
        expect(reconnectFailedCall![1] as string).toContain('eth');
        // After eventual success, a new ws was installed: the owner built five providers (the
        // first, three failed attempts, the success) and destroyed every one it replaced, so exactly
        // one is alive and it is the context's provider (was: at least two left alive).
        expect(mockWsInstances.length).toBe(5);
        const successfulInstances = mockWsInstances.filter((w) => !w.destroyed);
        expect(successfulInstances).toEqual([ctx.wsProvider]);
        expect(successfulInstances[0].websocket.readyState).toBe(1);
    });

    it('Test 28: disconnect duration >60s → WS DISCONNECTED >60s alert (D-VIS-WS-HEALTH)', async () => {
        vi.useFakeTimers();

        const mod = await import('../../../src/anti-rug/detector');
        const { ctx, wsProvider } = await buildCtxWithWs();
        const pair = '0xdddd0000000000000000000000000000000000a4';

        loadLpBaselineMock.mockReturnValueOnce(makeBaseline('v2', pair, 28));
        await mod.registerAntiRugPosition(
            ctx as unknown as Parameters<typeof mod.registerAntiRugPosition>[0],
            V2_DEX as unknown as Parameters<typeof mod.registerAntiRugPosition>[1],
            '0xToken280000000000000000000000000000000000',
            pair,
            { kind: 'trade', tradeId: 28 },
            null,
        );
        getChainStateGet.mockReturnValue(undefined);
        await mod.startChainAntiRugListener(
            ctx as unknown as Parameters<typeof mod.startChainAntiRugListener>[0],
        );

        // Make ALL subsequent attempts fail (each socket emits 'error' before 'open') so the
        // reconnect loop keeps spinning past the 60s threshold.
        socketFailuresRemaining = 100; // effectively infinite
        // Fire 'close' to trigger reconnect.
        dropSocket(wsProvider);
        // Advance time past the 60s threshold — backoff sequence
        // 1+2+4+8+16+32+60+60 = 183s; 90s is enough to fire the >60s alert
        // (which checks elapsed disconnected duration on every retry).
        await vi.advanceTimersByTimeAsync(90_000);

        // sendCtxAlert called with WS DISCONNECTED >60s.
        const disconnect60sCall = sendCtxAlertMock.mock.calls.find(
            (c) =>
                typeof c[1] === 'string' &&
                c[1].includes('[WS DISCONNECTED >60s]'),
        );
        expect(disconnect60sCall).toBeTruthy();
        // Chain name + UNMONITORED phrasing in the alert.
        const msg = disconnect60sCall![1] as string;
        expect(msg).toContain('eth');
        expect(msg).toContain('UNMONITORED');

        // chain_ws_health_change broadcast with state='disconnected'.
        const disconnectedHealthCall = broadcastMock.mock.calls.find(
            (c) =>
                c[0] === 'chain_ws_health_change' &&
                (c[1] as { state?: string }).state === 'disconnected',
        );
        expect(disconnectedHealthCall).toBeTruthy();
    });
});

// ===========================================================================
// Backfill — Tests 23, 24, 25, 29
// ===========================================================================

describe('Phase 19 — Anti-rug WS lifecycle: backfillSinceLastSeen', () => {
    it('Test 23: post-reconnect backfill calls getLogsForBackfill with (lastSeen+1, current, addresses, topics) — chunked via cap=10', async () => {
        vi.useFakeTimers();

        const mod = await import('../../../src/anti-rug/detector');
        const { ctx, wsProvider } = await buildCtxWithWs({ backfillCapBlocks: 10 });
        const pair = '0xeeee0000000000000000000000000000000000a5';

        loadLpBaselineMock.mockReturnValueOnce(makeBaseline('v2', pair, 23));
        await mod.registerAntiRugPosition(
            ctx as unknown as Parameters<typeof mod.registerAntiRugPosition>[0],
            V2_DEX as unknown as Parameters<typeof mod.registerAntiRugPosition>[1],
            '0xToken230000000000000000000000000000000000',
            pair,
            { kind: 'trade', tradeId: 23 },
            null,
        );

        // Chain state shows lastSeen=18_000_000; current returns 18_000_030 → gap of 30 blocks.
        getChainStateGet.mockReturnValue({
            last_seen_block: 18_000_000,
            last_updated_ts: 1_700_000_000,
        });
        ctx.httpProvider.getBlockNumber.mockResolvedValue(18_000_030);
        ctx.httpProvider.getLogs.mockResolvedValue([]); // no events to evaluate

        // Trigger reconnect → backfill path.
        dropSocket(wsProvider);
        // Bounded advance past the 1s backoff + the cascade of awaits in
        // handleWsClose → startChainAntiRugListener → backfillSinceLastSeen.
        // Use 5s to drain the multi-tick microtask chain (the heartbeat
        // setInterval first fires at 30s so it does not loop forever within
        // this bound).
        await vi.advanceTimersByTimeAsync(5_000);

        // backfill called getLogs in chunks of cap=10.
        // gap=30 → calls cover [18_000_001, 18_000_010], [18_000_011, 18_000_020],
        // [18_000_021, 18_000_030] = 3 chunks.
        const getLogsCalls = ctx.httpProvider.getLogs.mock.calls;
        expect(getLogsCalls.length).toBe(3);
        const callTuples = getLogsCalls.map((c) => {
            const param = c[0] as { fromBlock: number; toBlock: number };
            return [param.fromBlock, param.toBlock];
        });
        expect(callTuples).toEqual([
            [18_000_001, 18_000_010],
            [18_000_011, 18_000_020],
            [18_000_021, 18_000_030],
        ]);

        // chain_state.last_seen_block updated to the current block.
        expect(upsertChainStateRun).toHaveBeenCalledWith(
            'eth',
            18_000_030,
            expect.any(Number),
        );
    });

    it('Test 24: backfill gap > maxBackfillBlocks → FAIL CLOSED (no getLogs calls); GAP DETECTED alert + broadcast', async () => {
        vi.useFakeTimers();

        const mod = await import('../../../src/anti-rug/detector');
        const { ctx, wsProvider } = await buildCtxWithWs({
            backfillCapBlocks: 10,
            maxBackfillBlocks: 7200,
        });
        const pair = '0xffff0000000000000000000000000000000000a6';

        loadLpBaselineMock.mockReturnValueOnce(makeBaseline('v2', pair, 24));
        await mod.registerAntiRugPosition(
            ctx as unknown as Parameters<typeof mod.registerAntiRugPosition>[0],
            V2_DEX as unknown as Parameters<typeof mod.registerAntiRugPosition>[1],
            '0xToken240000000000000000000000000000000000',
            pair,
            { kind: 'trade', tradeId: 24 },
            null,
        );

        // Gap = 99_000 blocks — far exceeds maxBackfillBlocks=7200.
        getChainStateGet.mockReturnValue({
            last_seen_block: 17_900_000,
            last_updated_ts: 1_700_000_000,
        });
        ctx.httpProvider.getBlockNumber.mockResolvedValue(18_000_000);

        // Trigger reconnect → backfill.
        dropSocket(wsProvider);
        await vi.advanceTimersByTimeAsync(5_000);

        // FAIL CLOSED: no getLogs calls made.
        expect(ctx.httpProvider.getLogs).not.toHaveBeenCalled();

        // GAP DETECTED Telegram alert.
        const gapAlert = sendCtxAlertMock.mock.calls.find(
            (c) =>
                typeof c[1] === 'string' &&
                c[1].includes('[GAP DETECTED]'),
        );
        expect(gapAlert).toBeTruthy();
        const msg = gapAlert![1] as string;
        expect(msg).toContain('eth');
        expect(msg).toContain('100000'); // gap blocks count
        expect(msg).toContain('17900000-18000000'); // range

        // antirug_event broadcast with kind='gap-detected'.
        const gapBroadcast = broadcastMock.mock.calls.find(
            (c) =>
                c[0] === 'antirug_event' &&
                (c[1] as { kind?: string }).kind === 'gap-detected',
        );
        expect(gapBroadcast).toBeTruthy();
    });

    it('Test 25 (plan 24-19 Task 4, D-41): a backfilled event goes through its rug event like a live log; an unsafe verdict logs antirug.backfill.unsafe and is acted on by the evaluator (exit-if-held), never reported as too late', async () => {
        vi.useFakeTimers();

        const mod = await import('../../../src/anti-rug/detector');
        // Inject a verdict='unsafe' evaluator so backfilled events reach the unsafe branch
        // deterministically (the stub schedules nothing itself).
        const evaluator = vi.fn().mockResolvedValue({
                verdict: 'unsafe',
                reason: 'three-signal-trigger',
                signals: {
                    lpRemovedPct: 90,
                    destination: '0xattacker',
                    allowlistHit: 'unsafe',
                    sellSimSlippagePct: null,
                    v2ReservePctBelow: 80,
                },
            });
        mod._setEvaluateRugSignalsForTesting(evaluator);

        const { ctx, wsProvider } = await buildCtxWithWs({ backfillCapBlocks: 10 });
        const pair = '0x1111000000000000000000000000000000000aa7';

        loadLpBaselineMock.mockReturnValueOnce(makeBaseline('v2', pair, 25));
        await mod.registerAntiRugPosition(
            ctx as unknown as Parameters<typeof mod.registerAntiRugPosition>[0],
            V2_DEX as unknown as Parameters<typeof mod.registerAntiRugPosition>[1],
            '0xToken250000000000000000000000000000000000',
            pair,
            { kind: 'trade', tradeId: 25 },
            null,
        );

        getChainStateGet.mockReturnValue({
            last_seen_block: 18_000_000,
            last_updated_ts: 1_700_000_000,
        });
        ctx.httpProvider.getBlockNumber.mockResolvedValue(18_000_005);
        // Backfill returns one synthetic event for the registered pair.
        const syntheticBurnLog = {
            address: pair,
            topics: ['0xtopicburn'],
            data: '0x',
            blockNumber: 18_000_003,
        };
        ctx.httpProvider.getLogs.mockResolvedValue([syntheticBurnLog]);

        dropSocket(wsProvider);
        await vi.advanceTimersByTimeAsync(2_000);

        // The backfill hands the log to the evaluator with its rug event (as a live dispatch does);
        // the exit is the evaluator's (the stub schedules none), never the backfill's own.
        const backfillCall = evaluator.mock.calls.find((c) => (c[2] as { blockNumber?: number }).blockNumber === 18_000_003);
        expect(backfillCall).toBeTruthy();
        expect((backfillCall![3] as { id?: string } | undefined)?.id).toMatch(/^trade:25@/);
        expect(triggerAntiRugExitMock).not.toHaveBeenCalled();

        // antirug.backfill.unsafe log line emitted at warn level, with the event id.
        const unsafeLog = logWarn.mock.calls.find(
            (c) =>
                typeof c[0] === 'object' &&
                c[0] !== null &&
                (c[0] as { op?: string }).op === 'antirug.backfill.unsafe',
        );
        expect(unsafeLog).toBeTruthy();
        expect((unsafeLog![0] as { rugEventId?: string }).rugEventId).toMatch(/^trade:25@/);

        // No 'too-late' broadcast: the verdict is acted on, not reported as too late.
        const tooLateBroadcast = broadcastMock.mock.calls.find(
            (c) =>
                c[0] === 'antirug_event' &&
                (c[1] as { outcome?: string }).outcome === 'too-late',
        );
        expect(tooLateBroadcast).toBeUndefined();
    });

    it('Test 29: GAP DETECTED alert format matches CONTEXT.md D-VIS-WS-HEALTH wording', async () => {
        vi.useFakeTimers();

        const mod = await import('../../../src/anti-rug/detector');
        const { ctx, wsProvider } = await buildCtxWithWs({
            backfillCapBlocks: 10,
            maxBackfillBlocks: 7200,
        });
        const pair = '0x2222000000000000000000000000000000000aa8';

        loadLpBaselineMock.mockReturnValueOnce(makeBaseline('v2', pair, 29));
        await mod.registerAntiRugPosition(
            ctx as unknown as Parameters<typeof mod.registerAntiRugPosition>[0],
            V2_DEX as unknown as Parameters<typeof mod.registerAntiRugPosition>[1],
            '0xToken290000000000000000000000000000000000',
            pair,
            { kind: 'trade', tradeId: 29 },
            null,
        );

        // Exact gap = 10000 blocks, exceeds max=7200.
        getChainStateGet.mockReturnValue({
            last_seen_block: 17_990_000,
            last_updated_ts: 1_700_000_000,
        });
        ctx.httpProvider.getBlockNumber.mockResolvedValue(18_000_000);

        dropSocket(wsProvider);
        await vi.advanceTimersByTimeAsync(5_000);

        const gapAlert = sendCtxAlertMock.mock.calls.find(
            (c) =>
                typeof c[1] === 'string' &&
                c[1].includes('[GAP DETECTED]'),
        );
        expect(gapAlert).toBeTruthy();
        const msg = gapAlert![1] as string;
        // Verbatim phrasing per CONTEXT.md D-VIS-WS-HEALTH (Warning 9):
        //   '[GAP DETECTED] {chain} missed {N} blocks ({lastSeen}-{currentBlock}); backfill skipped per D-BACKFILL fail-closed; review anti-rug events manually'
        expect(msg).toMatch(/\[GAP DETECTED\]/);
        expect(msg).toMatch(/missed 10000 blocks/);
        expect(msg).toMatch(/\(17990000-18000000\)/);
        expect(msg).toMatch(/backfill skipped/);
        expect(msg).toMatch(/D-BACKFILL fail-closed/);
        expect(msg).toMatch(/review anti-rug events manually/);
    });
});

// ===========================================================================
// HTTP polling fallback — Test 26
// ===========================================================================

describe('Phase 19 — Anti-rug WS lifecycle: HTTP polling fallback', () => {
    it('Test 26: ctx.wsProvider===null → startChainAntiRugListener uses HTTP polling; updates chain_state.last_seen_block per poll', async () => {
        vi.useFakeTimers();

        const mod = await import('../../../src/anti-rug/detector');
        const ctx = buildCtx({ withWs: false });
        const pair = '0x3333000000000000000000000000000000000aa9';

        // Configure getBlockNumber to return increasing values across polls:
        // initial seed call → 18_000_000; subsequent poll ticks → 18_000_005.
        // mockImplementation is installed BEFORE registerAntiRugPosition so
        // the seed call inside the production code path gets a known value.
        let pollIdx = 0;
        ctx.httpProvider.getBlockNumber.mockImplementation(async () => {
            pollIdx += 1;
            if (pollIdx === 1) return 18_000_000;
            return 18_000_005;
        });
        ctx.httpProvider.getLogs.mockResolvedValue([]);
        getChainStateGet.mockReturnValue(undefined);

        loadLpBaselineMock.mockReturnValueOnce(makeBaseline('v2', pair, 26));
        // registerAntiRugPosition internally calls startChainAntiRugListener
        // which routes to startHttpPollingAntiRug because ctx.wsProvider===null.
        await mod.registerAntiRugPosition(
            ctx as unknown as Parameters<typeof mod.registerAntiRugPosition>[0],
            V2_DEX as unknown as Parameters<typeof mod.registerAntiRugPosition>[1],
            '0xToken260000000000000000000000000000000000',
            pair,
            { kind: 'trade', tradeId: 26 },
            null,
        );

        // Advance through one poll tick (default 2s like bot.ts:758-810).
        await vi.advanceTimersByTimeAsync(2_500);

        // upsertChainState.run called with the new block (18_000_005).
        const upsertCall = upsertChainStateRun.mock.calls.find(
            (c) => c[0] === 'eth' && c[1] === 18_000_005,
        );
        expect(upsertCall).toBeTruthy();

        // getLogs was called for the poll window.
        expect(ctx.httpProvider.getLogs).toHaveBeenCalled();
    });
});
