// Phase 20 / Plan 20-04 / OPS-LIVE-01 — preflight() invocation wiring assertions.
//
// Asserts that startMultiChainBot() invokes preflight(registry) exactly once
// BETWEEN buildChainRegistry() and the chain-context loop. On FATAL the
// process exits without creating any chain context; on PASS the loop runs.
//
// Pattern follows test/integration/v3LiquidityWait.test.ts.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { loadBotModules } from '../helpers/botModules.ts';
import { initForTest } from '../rails/initSetup.ts';

// Module-scope spies — re-armed in beforeEach because vitest.config.ts has
// mockReset: true (which wipes implementations between tests).
const preflightMock = vi.fn();
const checkWalletBalanceMock = vi.fn();
const broadcastMock = vi.fn();
const sendCtxAlertMock = vi.fn();
const sendTelegramAlertMock = vi.fn();
const setPauseStateRunMock = vi.fn();
const getPauseStateGetMock = vi.fn();
const buildChainRegistryMock = vi.fn();
const getEnabledChainsMock = vi.fn();
const createChainContextMock = vi.fn();
const createMevStrategyMock = vi.fn();
const healthCheckMock = vi.fn();
const startApiServerMock = vi.fn();
const startTelegramListenerMock = vi.fn();
const verifyAllowlistMock = vi.fn();
const startChainAntiRugListenerMock = vi.fn();
const registerAntiRugPositionMock = vi.fn();

const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    throw new Error(`__process.exit(${code})__`);
}) as never);

// Module-scope mock instances for the db.prepare stmt API so we can re-arm
// them in beforeEach (vitest.config mockReset:true wipes between tests).
const dbStmtRunMock = vi.fn();
const dbStmtGetMock = vi.fn();
const dbStmtAllMock = vi.fn();
const dbPrepareMock = vi.fn();
// Phase 21.2-11 / S-1: the restart-resume scans read these exported statements;
// re-armed in beforeEach (mockReset:true wipes the .mockReturnValue otherwise).
const resumeExitMonitorAllMock = vi.fn();
const resumeAntiRugAllMock = vi.fn();

// Call-order witness so we can prove preflight runs BETWEEN buildChainRegistry
// and the first createChainContext call. Each spy pushes its label on every
// invocation; the assertion compares indices.
const callOrder: string[] = [];

// ---- Mocks (must be registered BEFORE the dynamic import) ----

vi.doMock('../../src/ops/preflight/index.ts', () => ({
    preflight: preflightMock,
    checkWalletBalance: checkWalletBalanceMock,
}));

vi.doMock('../../src/chain/index.ts', async () => {
    const actual = await vi.importActual<typeof import('../../src/chain/index.ts')>('../../src/chain/index.ts');
    return {
        ...actual,
        buildChainRegistry: buildChainRegistryMock,
        getEnabledChains: getEnabledChainsMock,
        createChainContext: createChainContextMock,
    };
});

vi.doMock('../../src/infra/db/index.ts', () => {
    const stmt = { run: dbStmtRunMock, get: dbStmtGetMock, all: dbStmtAllMock };
    dbPrepareMock.mockReturnValue(stmt);
    return {
        listChainStops: { all: () => [] },
        insertChainStop: { run: () => ({ changes: 1 }) },
        deleteChainStop: { run: () => ({ changes: 1 }) }, // plan 24-28 Task 4 (AUD-API-028, D-259): no saved chain stop
        db: {
            prepare: dbPrepareMock,
            pragma: vi.fn(),
            exec: vi.fn(),
            transaction: vi.fn().mockImplementation((fn: any) => fn),
        },
        insertTrade: { run: vi.fn() },
        // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): the exit attempt statements (schema 15); a landed sell's row goes through insertTrade.
        insertExitAttempt: vi.fn(() => 1),
        appendExitAttemptHash: vi.fn(),
        resolveExitAttempt: vi.fn(() => true),
        markExitAttemptReorgedOut: vi.fn(() => true),
        getExitAttempt: vi.fn(() => undefined),
        selectUnresolvedExitAttempts: vi.fn(() => []),
        hasUnresolvedExitAttempt: vi.fn(() => false),
        // Plan 24-19 Task 9 (AUD-ANTIRUG-010, D-43): the anti-rug circuit breaker state (schema 16).
        recordBreakerTrip: vi.fn(),
        updateBreakerTripEvents: vi.fn(),
        recordBreakerReset: vi.fn(() => true),
        selectTrippedBreakers: vi.fn(() => []),
        getBreakerRow: vi.fn(() => undefined),
        selectOtherExitAttemptsOnChain: vi.fn(() => []),
        parseExitAttemptHashes: vi.fn(() => []),
        runInTransaction: vi.fn((fn: () => unknown) => fn()),
        recordLandedExitSell: vi.fn((_id: number | null, row: unknown, also?: (rowId: number, inserted: boolean) => void) => {
            const r = undefined as { lastInsertRowid?: number | bigint } | undefined;
            const rowId = Number(r?.lastInsertRowid ?? 1);
            also?.(rowId, true);
            return { rowId, inserted: true };
        }),
        updateTradeStatus: { run: vi.fn() },
        isTokenSniped: { get: vi.fn().mockReturnValue(undefined) },
        getTradeIdForPendingToken: { get: vi.fn() },
        upsertExitState: { run: vi.fn() },
        getExitState: { get: vi.fn() },
        deleteExitState: { run: vi.fn() },
        getOpenPositionCount: vi.fn().mockReturnValue(0),
        getTotalExposure: vi.fn().mockReturnValue(0),
        getDailyRealizedLoss: vi.fn().mockReturnValue(0),
        upsertLpBaseline: { run: vi.fn() },
        getLpBaseline: { get: vi.fn() },
        deleteLpBaseline: { run: vi.fn() },
        upsertChainState: { run: vi.fn() },
        getChainState: { get: vi.fn() },
        setAntirugDryRunStarted: { run: vi.fn() },
        getAntirugDryRunStarted: { get: vi.fn().mockReturnValue({ antirug_dry_run_started: null }) },
        // Plan 24-19 (284d784a): the boot's dry-run outcome run reads the pending events (none in this test).
        selectPendingDryRunEvents: vi.fn(() => []),
        getPauseState: { get: getPauseStateGetMock },
        setPauseState: { run: setPauseStateRunMock },
        clearPauseState: { run: vi.fn() },
        // Phase 21.2-11 / S-1: the boot-time restart-resume scans read these
        // pre-prepared exported statements (no open positions here → empty set).
        getResumeExitMonitorTrades: { all: resumeExitMonitorAllMock },
        getResumeAntiRugTrades: { all: resumeAntiRugAllMock },
        // Phase 24 plan 24-06 (D-08): the boot's database-owner step (startMultiChainBot) passes, claiming nothing.
        claimOrCheckDbOwner: () => ({ owner: '0xwallet', claimed: false }),
    };
});

vi.doMock('../../src/anti-rug/detector.ts', () => ({
    registerAntiRugPosition: registerAntiRugPositionMock,
    startChainAntiRugListener: startChainAntiRugListenerMock,
}));

vi.doMock('../../src/anti-rug/allowlist.ts', () => ({
    verifyAllowlistAtStartup: verifyAllowlistMock,
}));

vi.doMock('../../src/api/server.ts', () => ({
    startApiServer: startApiServerMock,
}));

vi.doMock('../../src/infra/notifier.ts', () => ({
    sendTelegramAlert: sendTelegramAlertMock,
    sendCtxAlert: sendCtxAlertMock,
}));

vi.doMock('../../src/detection/telegramListener.ts', () => ({
    startTelegramListener: startTelegramListenerMock,
}));

vi.doMock('../../src/infra/broadcast.ts', () => ({
    broadcast: broadcastMock,
    addClient: vi.fn(),
    getClientCount: vi.fn().mockReturnValue(0),
}));

vi.doMock('../../src/infra/providers/index.ts', () => ({
    getProvider: vi.fn().mockReturnValue({
        getNetwork: vi.fn().mockResolvedValue({ chainId: 1n }),
        getBalance: vi.fn().mockResolvedValue(BigInt('1000000000000000000')),
    }),
    // A plain function: mockReset (vitest.config) would wipe a vi.fn return value after the first
    // test, and since 24-06 (D-08) the boot reads the signing wallet's address for its owner step.
    getWallet: () => ({ address: '0xWallet' }),
    getWsProvider: vi.fn().mockReturnValue(null),
}));

vi.doMock('../../src/submission/txManager.ts', () => ({
    sendTxWithRetry: vi.fn().mockResolvedValue('0xtxhash'),
    createMevStrategy: createMevStrategyMock,
}));

// Default chain shape used by both buildChainRegistry mock impl + the
// PreflightChain shape consumed by checkWalletBalance.
function defaultChain() {
    return {
        chainId: 1,
        name: 'eth',
        displayName: '[ETH]',
        enabled: true,
        nativeCurrency: 'ETH',
        wethAddress: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
        httpRpcUrl: 'http://test',
        wsRpcUrl: null,
        dexes: [] as unknown[],
        // eth's real strategy: since AUD-EXIT-044 the boot refuses a passthrough chain (assertNoPassthroughChains).
        mevStrategy: 'flashbots' as const,
        mevConfig: {},
        safetyApis: { honeypot: 'honeypot.is' as const, liquidityLock: 'unicrypt' as const, tokenSecurity: 'goplus' as const },
        snipeAmount: '0.01',
        maxCapital: '1.0',
        gasBuffer: '0.005',
        blockAgeToleranceSec: 300,
        honeypotChecker: {
            deployedAddress: '0x0000000000000000000000000000000000000001',
            method: 'exactInputSingle' as const,
            maxBuyTaxBps: 1000,
            maxSellTaxBps: 1000,
        },
        antiRug: {},
        allowlist: [],
    };
}

function rearmAllMocks() {
    callOrder.length = 0;

    // Re-arm the db prepare/stmt mocks since mockReset:true wipes them.
    dbStmtRunMock.mockReset();
    dbStmtGetMock.mockReset().mockReturnValue({ paused: 0 });
    dbStmtAllMock.mockReset().mockReturnValue([]);
    dbPrepareMock.mockReset().mockReturnValue({ run: dbStmtRunMock, get: dbStmtGetMock, all: dbStmtAllMock });
    resumeExitMonitorAllMock.mockReset().mockReturnValue([]);
    resumeAntiRugAllMock.mockReset().mockReturnValue([]);

    preflightMock.mockReset().mockImplementation(async () => {
        callOrder.push('preflight');
    });
    checkWalletBalanceMock.mockReset().mockResolvedValue({
        chain: 'eth',
        check: 'wallet-balance',
        passed: true,
    });
    broadcastMock.mockReset();
    sendCtxAlertMock.mockReset().mockResolvedValue(undefined);
    sendTelegramAlertMock.mockReset().mockResolvedValue(undefined);
    setPauseStateRunMock.mockReset();
    getPauseStateGetMock.mockReset().mockReturnValue({ paused: 0 });
    healthCheckMock.mockReset().mockResolvedValue(true);
    createMevStrategyMock.mockReset().mockReturnValue({ healthCheck: healthCheckMock });
    startApiServerMock.mockReset().mockResolvedValue(undefined);
    startTelegramListenerMock.mockReset().mockResolvedValue({ stop: vi.fn() });
    verifyAllowlistMock.mockReset().mockResolvedValue(undefined);
    startChainAntiRugListenerMock.mockReset().mockResolvedValue(undefined);
    registerAntiRugPositionMock.mockReset().mockResolvedValue(undefined);
    exitSpy.mockClear();

    buildChainRegistryMock.mockReset().mockImplementation(() => {
        callOrder.push('buildChainRegistry');
        const registry = new Map<string, ReturnType<typeof defaultChain>>();
        registry.set('eth', defaultChain());
        return registry;
    });
    getEnabledChainsMock.mockReset().mockImplementation((registry: Map<string, unknown>) => Array.from(registry.values()).filter((c: any) => c.enabled));
    createChainContextMock.mockReset().mockImplementation((chain: any) => {
        callOrder.push('createChainContext');
        return {
            chain,
            httpProvider: {
                getNetwork: vi.fn().mockResolvedValue({ chainId: BigInt(chain.chainId) }),
                getBalance: vi.fn().mockResolvedValue(BigInt('1000000000000000000')),
            },
            wsProvider: null,
            wallet: { address: '0xWallet' },
            log: {
                info: vi.fn(),
                warn: vi.fn(),
                debug: vi.fn(),
                error: vi.fn(),
                fatal: vi.fn(),
            },
        };
    });
}

// Phase 24 plan 24-06 (D-01): every in-process startMultiChainBot below installs the bot's
// process-level unhandledRejection handler. A handler left in this worker would turn a later test's
// stray rejection into a bot shutdown, so each test removes the listeners it added (an identity
// diff against a snapshot taken first) and the list must equal the snapshot again.
// Plan 24-07 (D-63): the boot installs the bot's uncaughtException handler with it; the same
// snapshot, removal and check cover that list.
let unhandledRejectionBefore: NodeJS.UnhandledRejectionListener[] = [];
let uncaughtExceptionBefore: NodeJS.UncaughtExceptionListener[] = [];
beforeEach(() => {
    unhandledRejectionBefore = process.listeners('unhandledRejection');
    uncaughtExceptionBefore = process.listeners('uncaughtException');
});
afterEach(() => {
    for (const l of process.listeners('unhandledRejection')) if (!unhandledRejectionBefore.includes(l)) process.removeListener('unhandledRejection', l);
    for (const l of process.listeners('uncaughtException')) if (!uncaughtExceptionBefore.includes(l)) process.removeListener('uncaughtException', l);
    expect(process.listeners('unhandledRejection')).toEqual(unhandledRejectionBefore);
    expect(process.listeners('uncaughtException')).toEqual(uncaughtExceptionBefore);
});

describe('preflight() invocation', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        rearmAllMocks();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('invokes preflight exactly once BETWEEN buildChainRegistry and the first createChainContext call', async () => {
        const bot = await loadBotModules();
        await initForTest();
        await bot.startMultiChainBot();

        expect(preflightMock).toHaveBeenCalledTimes(1);
        const buildIdx = callOrder.indexOf('buildChainRegistry');
        const preflightIdx = callOrder.indexOf('preflight');
        const createIdx = callOrder.indexOf('createChainContext');
        expect(buildIdx).toBeGreaterThanOrEqual(0);
        expect(preflightIdx).toBeGreaterThan(buildIdx);
        expect(createIdx).toBeGreaterThan(preflightIdx);
    });

    it('does NOT call createChainContext when preflight() invokes process.exit(1)', async () => {
        preflightMock.mockImplementationOnce(async () => {
            callOrder.push('preflight');
            process.exit(1);
        });
        const bot = await loadBotModules();
        await initForTest();

        // The mocked process.exit throws — either our custom marker OR vitest's
        // own "unexpectedly called" wrapper (both prove exit was called and
        // unwound the stack before chain-context creation).
        await expect(bot.startMultiChainBot()).rejects.toThrow();

        expect(preflightMock).toHaveBeenCalledTimes(1);
        expect(exitSpy).toHaveBeenCalledWith(1);
        expect(createChainContextMock).not.toHaveBeenCalled();
    });

    it('proceeds to chain-context creation when preflight() resolves cleanly', async () => {
        const bot = await loadBotModules();
        await initForTest();
        await bot.startMultiChainBot();

        expect(preflightMock).toHaveBeenCalledTimes(1);
        expect(exitSpy).not.toHaveBeenCalled();
        expect(createChainContextMock).toHaveBeenCalledTimes(1);
        // Plan 25-18 (CLEAN-03): the bot passes its own alpha-drop handlers to the listener, the same
        // function objects it exports (alphaDrop no longer imports the bot to reach them).
        expect(startTelegramListenerMock).toHaveBeenCalledTimes(1);
        const handlers = startTelegramListenerMock.mock.calls[0][1].alphaDropHandlers;
        expect(Object.keys(handlers).sort()).toEqual(['handleNewPairForChain', 'handleNewV3PoolForChain', 'v3LiquidityGate']);
        expect(handlers.handleNewPairForChain).toBe(bot.handleNewPairForChain);
        expect(handlers.handleNewV3PoolForChain).toBe(bot.handleNewV3PoolForChain);
        expect(handlers.v3LiquidityGate).toBe(bot.v3LiquidityGate);
    });
});
