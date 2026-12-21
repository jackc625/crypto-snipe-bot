// Phase 20 / Plan 20-04 / OPS-LIVE-02 (mid-run path) — auto-pause-on-undercut wiring.
//
// Asserts that startMultiChainBot() schedules a setInterval at
// MID_RUN_CHECK_INTERVAL_SEC (default 300s = 300_000ms) and that on undercut
// the global pause flag flips with paused_by='preflight', a broadcast fires
// with 'pause_state_change', a Telegram alert is sent, and the path is
// idempotent (T-20-04: re-firing while already paused does NOT alert again).

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { loadBotModules } from '../helpers/botModules.ts';
import { initForTest } from '../rails/initSetup.ts';

// Module-scope spies — re-armed in beforeEach because mockReset: true in
// vitest.config.ts wipes implementations between tests.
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
const fatalLogMock = vi.fn();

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
        forceWalCheckpoint: vi.fn(),
        // Phase 21.2-11 / S-1: the restart-resume scans read these pre-prepared
        // exported statements (no open positions in this test → empty set).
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
    // Re-arm the db prepare/stmt mocks since mockReset:true wipes them.
    dbStmtRunMock.mockReset();
    dbStmtGetMock.mockReset().mockReturnValue({ paused: 0 });
    dbStmtAllMock.mockReset().mockReturnValue([]);
    dbPrepareMock.mockReset().mockReturnValue({ run: dbStmtRunMock, get: dbStmtGetMock, all: dbStmtAllMock });
    resumeExitMonitorAllMock.mockReset().mockReturnValue([]);
    resumeAntiRugAllMock.mockReset().mockReturnValue([]);

    preflightMock.mockReset().mockResolvedValue(undefined);
    checkWalletBalanceMock.mockReset();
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
    fatalLogMock.mockReset();
    exitSpy.mockClear();

    buildChainRegistryMock.mockReset().mockImplementation(() => {
        const registry = new Map<string, ReturnType<typeof defaultChain>>();
        registry.set('eth', defaultChain());
        return registry;
    });
    getEnabledChainsMock.mockReset().mockImplementation((registry: Map<string, unknown>) => Array.from(registry.values()).filter((c: any) => c.enabled));
    createChainContextMock.mockReset().mockImplementation((chain: any) => ({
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
            fatal: fatalLogMock,
        },
    }));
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

describe('mid-run wallet undercut', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        rearmAllMocks();
        delete process.env.MID_RUN_CHECK_INTERVAL_SEC;
    });

    afterEach(() => {
        vi.useRealTimers();
        delete process.env.MID_RUN_CHECK_INTERVAL_SEC;
    });

    it('schedules setInterval at MID_RUN_CHECK_INTERVAL_SEC (default 300_000ms) and calls checkWalletBalance per chain context on tick', async () => {
        checkWalletBalanceMock.mockResolvedValue({
            chain: 'eth',
            check: 'wallet-balance',
            passed: true,
        });
        const bot = await loadBotModules();
        await initForTest();
        await bot.startMultiChainBot();

        const callsBefore = checkWalletBalanceMock.mock.calls.length;
        await vi.advanceTimersByTimeAsync(300_000);
        expect(checkWalletBalanceMock.mock.calls.length).toBeGreaterThan(callsBefore);
    });

    it('on undercut: flips pause flag with paused_by=preflight, broadcasts pause_state_change, sends sendCtxAlert containing *BOT PAUSED*, emits pino fatal', async () => {
        checkWalletBalanceMock.mockResolvedValue({
            chain: 'eth',
            check: 'wallet-balance',
            passed: false,
            reason: 'wallet balance below floor: 0.001 < 0.105 ETH',
            details: { balance: '0.001', floor: '0.105' },
        });
        // getPauseState defaults to { paused: 0 } from rearmAllMocks
        const bot = await loadBotModules();
        await initForTest();
        await bot.startMultiChainBot();

        await vi.advanceTimersByTimeAsync(300_000);
        // Drain the promise queue inside the setInterval callback
        await vi.advanceTimersByTimeAsync(0);

        expect(setPauseStateRunMock).toHaveBeenCalled();
        const callArgs = setPauseStateRunMock.mock.calls[0];
        // Args: (paused_at_unix_ts, paused_by, reason)
        expect(callArgs[1]).toBe('preflight');
        expect(String(callArgs[2])).toContain('wallet balance below floor');

        expect(broadcastMock).toHaveBeenCalledWith('pause_state_change', expect.objectContaining({ paused: true, pausedBy: 'preflight' }));

        expect(sendCtxAlertMock).toHaveBeenCalled();
        const pauseAlert = sendCtxAlertMock.mock.calls.find((c) => String(c[1]).includes('*BOT PAUSED*'));
        expect(pauseAlert).toBeDefined();

        expect(fatalLogMock).toHaveBeenCalled();
    });

    it('T-20-04 idempotence: when already paused, second tick does NOT call setPauseState, broadcast, or sendCtxAlert again', async () => {
        checkWalletBalanceMock.mockResolvedValue({
            chain: 'eth',
            check: 'wallet-balance',
            passed: false,
            reason: 'wallet balance below floor: 0.001 < 0.105 ETH',
            details: { balance: '0.001', floor: '0.105' },
        });
        // Simulate already-paused state from before startup.
        getPauseStateGetMock.mockReturnValue({ paused: 1, paused_at: 123, paused_by: 'preflight', reason: 'prior' });

        const bot = await loadBotModules();
        await initForTest();
        await bot.startMultiChainBot();

        await vi.advanceTimersByTimeAsync(300_000);
        await vi.advanceTimersByTimeAsync(0);

        expect(setPauseStateRunMock).not.toHaveBeenCalled();
        expect(broadcastMock).not.toHaveBeenCalledWith('pause_state_change', expect.anything());
        const pauseAlerts = sendCtxAlertMock.mock.calls.filter((c) => String(c[1]).includes('*BOT PAUSED*'));
        expect(pauseAlerts.length).toBe(0);
    });

    it('env override MID_RUN_CHECK_INTERVAL_SEC=60 → setInterval scheduled at 60_000ms', async () => {
        process.env.MID_RUN_CHECK_INTERVAL_SEC = '60';
        checkWalletBalanceMock.mockResolvedValue({
            chain: 'eth',
            check: 'wallet-balance',
            passed: true,
        });
        const bot = await loadBotModules();
        await initForTest();
        await bot.startMultiChainBot();

        // Before 60_000ms: no mid-run call (allow short ticks for the initial
        // promise-chain settling done by startMultiChainBot to drain).
        await vi.advanceTimersByTimeAsync(59_000);
        const callsAt59s = checkWalletBalanceMock.mock.calls.length;

        // After 60_000ms: mid-run call fires
        await vi.advanceTimersByTimeAsync(2_000);
        const callsAt61s = checkWalletBalanceMock.mock.calls.length;
        expect(callsAt61s).toBeGreaterThan(callsAt59s);
    });
});
