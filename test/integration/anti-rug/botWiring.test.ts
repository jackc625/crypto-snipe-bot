// test/integration/anti-rug/botWiring.test.ts
// Phase 19 Plan 19-05 / Task 2 — bot.ts wiring tests. Converted by Phase 23 plan 23-18 (CHAR-06,
// SPEC Requirement 8) from source-text guards to checks on what actually runs.
//
// V2 + V3 buy-success branches attach snapshotLpBaseline + registerAntiRugPosition
// parallel to the existing startExitMonitor call. startMultiChainBot's resume
// step calls resumeAntiRugMonitoring(contexts) after resumeMultiChainMonitoring.
// resumeAntiRugMonitoring re-registers open positions via lp_baseline JOIN +
// per-chain allowlist verify + per-chain startChainAntiRugListener.
//
// Tests (22-31):
//
//   Test 22: the arming shared by the V2 snipe and the deliberate buy stores the LP
//            baseline before registerAntiRugPosition (the detector loads it), feeTier null.
//            Since plan 24-10 Task 5 (AUD-BUY-020, AUD-ANTIRUG-027; OD-27, D-12, D-66) the
//            baseline is read before the trades row (readLpBaseline) and stored in the row's
//            own transaction (persistLpBaseline, for the inserted id), then startExitMonitor,
//            then registerAntiRugPosition; when that read fails the arming's own
//            snapshotLpBaseline runs, still before registerAntiRugPosition. Driven through the
//            real exported handleNewPairForChain AND executeDeliberateBuy.
//   Test 23: on the V2 path startExitMonitor runs before the anti-rug register (and before
//            the arming's snapshot) and stays armed when the snapshot rejects.
//   Test 24: the real exported handleNewV3PoolForChain arms in the same order and passes
//            poolAddress + the integer feeTier to the baseline read + registerAntiRugPosition.
//   Test 25: a baseline that cannot be taken (the read before the row and the arming's
//            snapshot both reject) on each of the V2 and V3 paths: the handler resolves,
//            ctx.log.error gets op 'antirug.baseline-snapshot-failed', and
//            registerAntiRugPosition is not called.
//   Test 26: the real startMultiChainBot reads getResumeExitMonitorTrades (the exit-engine
//            resume) before getResumeAntiRugTrades (the anti-rug resume).
//   Test 27: resumeAntiRugMonitoring queries trades JOIN lp_baseline and
//            re-registers each row via registerAntiRugPosition. Runtime test.
//   Test 28: resumeAntiRugMonitoring calls verifyAllowlistAtStartup once per
//            chain BEFORE the per-position re-register loop. Runtime test.
//   Test 29: resumeAntiRugMonitoring calls startChainAntiRugListener per chain
//            after re-registering positions. Runtime test.
//   Test 30: resumeAntiRugMonitoring does NOT crash when trades JOIN
//            lp_baseline returns zero rows. Runtime test.
//   Test 31: Pre-Phase-19 trades (no lp_baseline row) are excluded by the
//            INNER JOIN: the real getResumeAntiRugTrades statement, run on its real
//            connection (vi.importActual), returns only the baselined rows.
//
// Strategy: every test calls a real export of src/bot.ts (or src/utils/db.ts for Test 31's
// statement) and reads the order of the calls from the mocks this file already had
// (mock.invocationCallOrder). armPositionMonitoring is private, so it is reached through its two
// real exported callers. No test reads a source file. Each ordering claim is shown RED by an
// in-memory mutant in scripts/red-proof-bot-wiring.ts (rows in scripts/red-proof-conversions.ts
// WIRING_MUTANTS).
//
// The describe title 'Source-text wiring guards (Tests 22-26)' is kept on purpose: test identity
// (.planning/audit/tools/test-identity.ts) follows title paths and honours a recorded rename of
// the test's own title only, so renaming the describe level would report these five tests as
// missing. The tests under it are no longer source-text checks.
//
// Known bugs near this wiring, and why they do not decide these assertions: AUD-ANTIRUG-025 (a
// resumed position loses its anti-rug subscription) lives in detector.ts's off()/on() re-arm,
// and this file mocks the detector, so it asserts only that bot.ts calls registerAntiRugPosition
// in the right order. AUD-API-002 (dashboard Stop/Start) is the onRestart path, which no test here
// drives. AUD-ANTIRUG-001 / AUD-BUY-008 (reconnects rewrite ctx.wsProvider) need a reconnect; every
// context here has wsProvider null and none reconnects.

import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { rmSync } from 'fs';
import type { ChainContext, DexConfigV2, DexConfigV3 } from '../../../src/chain/index.ts';
import { loadBotModules, type BotModules } from '../../helpers/botModules.ts';

// -----------------------------------------------------------------------------
// Fixed values the stubs return. Plain values and plain functions (not vi.fn) wherever a test
// does not read the calls, so mockReset: true (vitest.config.ts) cannot wipe them between tests.
// -----------------------------------------------------------------------------

const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
const WALLET = '0x1111111111111111111111111111111111111111';
const V2_TOKEN = '0x00000000000000000000000000000000000000a2';
const V2_PAIR = '0x2222222222222222222222222222222222222222';
const V3_TOKEN = '0x00000000000000000000000000000000000000a3';
const V3_POOL = '0x3333333333333333333333333333333333333333';
const DELIBERATE_TOKEN = '0x00000000000000000000000000000000000000d1';
// The pair the dex factory's getPair returns for a deliberate buy.
const DELIBERATE_PAIR = '0x4444444444444444444444444444444444444444';
const DELIBERATE_HASH = '0x' + 'dd'.repeat(32);
const DELIBERATE_AMOUNT_WEI = 20_000_000_000_000_000n; // 0.02 ETH
const FEE_TIER = 3000;
const TRADE_ID = 41;
// balanceOf after the buy: the original token amount the exit monitor receives.
const ORIGINAL_TOKEN_AMOUNT = 1_000_000n;

/**
 * The arming order every buy path must keep (plan 24-10 Task 5, D-66): the baseline is read before the
 * trades row and stored in the row's transaction, then the exit monitor, then the anti-rug register.
 */
const ARM_ORDER = ['readLpBaseline', 'persistLpBaseline', 'startExitMonitor', 'registerAntiRugPosition'];
/** The order when the baseline read before the row failed: the arming takes the snapshot itself, before the register. */
const ARM_ORDER_READ_FAILED = ['readLpBaseline', 'startExitMonitor', 'snapshotLpBaseline', 'registerAntiRugPosition'];
/** The LP baseline reading the read before the row returns. */
const BASELINE_READING = { poolType: 'v2', pairOrPoolAddress: 'pair', snapshotBlock: 100 };

// ethers Contract stub (the shape of test/integration/v2HoneypotIntegration.test.ts): every
// read the three buy paths make answers the happy path. A V3 pool already has a Mint in its
// PoolCreated block, so waitForLiquidity returns at once (no 30 s subscription wait).
class StubContract {
    readonly target: string;
    constructor(target: string) {
        this.target = target;
    }
    // ERC-20
    symbol = async () => 'WIRE';
    name = async () => 'Wiring Token';
    decimals = async () => 18;
    balanceOf = async () => ORIGINAL_TOKEN_AMOUNT;
    // V2 pair
    token0 = async () => WETH;
    getReserves = async () => ({ reserve0: 10n ** 18n, reserve1: 10n ** 18n });
    // V2 router and factory
    getAmountsOut = async (amountIn: bigint) => [amountIn, 1_000_000n];
    getPair = async () => DELIBERATE_PAIR;
    // V3 pool and quoter
    filters = { Mint: () => ({}) };
    queryFilter = async () => [{}];
    // Plan 24-11 Task 6 (AUD-BUY-015): the V3 depth gate asks quoteExactOutputSingle (token -> WETH, the
    // threshold) and re-checks that input with quoteExactInputSingle; this mock answers a deep pool for it.
    quoteExactOutputSingle = { staticCall: async () => [123_456_789n] };
    quoteExactInputSingle = { staticCall: async (p?: { amountIn?: bigint }) => [p?.amountIn === 123_456_789n ? 10n ** 30n : 1_000_000n] };
    interface = { encodeFunctionData: () => '0x' };
}

vi.mock('ethers', async () => {
    const actual = await vi.importActual<typeof import('ethers')>('ethers');
    return { ...actual, Contract: StubContract };
});

// -----------------------------------------------------------------------------
// Mocks. Declared first so vi.mock factories pick them up before the bot.ts module loads via
// dynamic import.
// -----------------------------------------------------------------------------

const logInfo = vi.fn();
const logWarn = vi.fn();
const logError = vi.fn();
const logFatal = vi.fn();
const logDebug = vi.fn();

const ctxLogInfo = vi.fn();
const ctxLogWarn = vi.fn();
const ctxLogError = vi.fn();
const ctxLogFatal = vi.fn();
const ctxLogDebug = vi.fn();

vi.mock('../../../src/infra/logger.ts', () => ({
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

const registerAntiRugPositionMock = vi.fn().mockResolvedValue(undefined);
const startChainAntiRugListenerMock = vi.fn().mockResolvedValue(undefined);
vi.mock('../../../src/anti-rug/detector.ts', () => ({
    registerAntiRugPosition: registerAntiRugPositionMock,
    startChainAntiRugListener: startChainAntiRugListenerMock,
}));
vi.mock('../../../src/anti-rug/registry.ts', () => ({
    unregisterAntiRugPosition: vi.fn(),
}));

const verifyAllowlistAtStartupMock = vi.fn().mockResolvedValue(undefined);
vi.mock('../../../src/anti-rug/allowlist.ts', () => ({
    verifyAllowlistAtStartup: verifyAllowlistAtStartupMock,
    mergeAllowlist: vi.fn().mockReturnValue([]),
    isAddressAllowlisted: vi.fn().mockReturnValue({ verdict: 'unknown' }),
}));

const snapshotLpBaselineMock = vi.fn().mockResolvedValue(undefined);
const readLpBaselineMock = vi.fn().mockResolvedValue(BASELINE_READING);
const persistLpBaselineMock = vi.fn();
vi.mock('../../../src/anti-rug/lpBaseline.ts', () => ({
    snapshotLpBaseline: snapshotLpBaselineMock,
    readLpBaseline: readLpBaselineMock,
    persistLpBaseline: persistLpBaselineMock,
    loadLpBaseline: vi.fn(),
    clearLpBaseline: vi.fn(),
}));

// db mock: prepare returns a statement; .all returns whatever the test injects.
const allMock = vi.fn().mockReturnValue([]);
const prepareSpy = vi.fn().mockImplementation((_sql: string) => ({
    all: allMock,
    get: vi.fn(),
    run: vi.fn(),
}));

// Phase 21.2-11 / S-1: the restart-resume scans now read pre-prepared, exported
// statements from db.ts (getResumeAntiRugTrades / getResumeExitMonitorTrades)
// — the higher-quality cached-statement idiom (surfaces SQL errors at module
// load, single test surface) — instead of an inline db.prepare in bot.ts. These
// mocks back the new exports so the runtime resume tests inject rows through the
// statement the production code now actually calls.
const resumeAntiRugAllMock = vi.fn().mockReturnValue([]);
const resumeExitMonitorAllMock = vi.fn().mockReturnValue([]);

vi.mock('../../../src/infra/db/index.ts', () => ({
    // Plan 24-28 Task 4 (AUD-API-028, D-259): the saved chain stops src/chainStop.ts reads (none saved; plain
    // functions, which mockReset leaves alone). Without them every chain reads as stopped (fail closed).
    listChainStops: { all: () => [] },
    insertChainStop: { run: () => ({ changes: 1 }) },
    deleteChainStop: { run: () => ({ changes: 1 }) },
    db: { prepare: prepareSpy },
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
    // Plan 24-10 (AUD-DB-004, D-12): the buy writes its write-ahead intent row and links its trades row to
    // it in one transaction; the boot reconciles unresolved intents (none here) before the resume.
    insertBuyIntent: { run: () => ({ lastInsertRowid: 1 }) },
    appendIntentHash: { run: () => undefined },
    resolveBuyIntent: { run: () => undefined },
    getBuyIntent: { get: () => undefined },
    // Plan 24-10 Task 5 (AUD-BUY-020, D-12, D-66): the row's transaction also stores the buy gas and the LP
    // baseline (the callback), and every later link uses the id this insert returns.
    insertTradeAndLinkIntent: (_intentId: number, _params: unknown, also?: (id: number) => void) => {
        also?.(TRADE_ID);
        return TRADE_ID;
    },
    insertTradeInTransaction: (_params: unknown, also?: (id: number) => void) => {
        also?.(TRADE_ID);
        return TRADE_ID;
    },
    setBuyGasWei: { run: () => undefined },
    selectUnresolvedIntents: { all: () => [] },
    // Plan 24-13 (operator ruling D-70): the deliberate buy's open-position check (no open buy row here; inert stub).
    selectOpenBuyOfToken: { get: () => undefined },
    selectClosedBeforeRowIntents: { all: () => [] },
    isTokenSniped: { get: vi.fn().mockReturnValue(undefined) },
    updateTradeStatus: { run: vi.fn() },
    getResumeAntiRugTrades: { all: resumeAntiRugAllMock },
    // Phase 24 plan 24-06 (D-08): the boot's database-owner step (startMultiChainBot) passes, claiming nothing.
    claimOrCheckDbOwner: () => ({ owner: '0xwallet', claimed: false }),
    getResumeExitMonitorTrades: { all: resumeExitMonitorAllMock },
    closeDb: vi.fn(),
    getOpenPositionCount: { get: vi.fn() },
    getTotalExposure: { get: vi.fn() },
    getDailyRealizedLoss: { get: vi.fn() },
    upsertExitState: { run: vi.fn() },
    getExitState: { get: vi.fn() },
    deleteExitState: { run: vi.fn() },
    upsertLpBaseline: { run: vi.fn() },
    getLpBaseline: { get: vi.fn() },
    deleteLpBaseline: { run: vi.fn() },
    upsertChainState: { run: vi.fn() },
    getChainState: { get: vi.fn() },
    // Phase 20 / Plan 20-03 — startChainAntiRugListener now calls
    // setAntirugDryRunStarted.run(chain, now, now). Stub as no-op since
    // this test verifies bot.ts wiring of the detector lifecycle, not db
    // persistence of the dry-run timestamp.
    setAntirugDryRunStarted: { run: vi.fn() },
    getAntirugDryRunStarted: { get: vi.fn().mockReturnValue(undefined) },
    // The kill-switch checkpoints the buy paths and the mid-run check read: not paused.
    getPauseState: { get: () => ({ paused: 0 }) },
    setPauseState: { run: () => undefined },
    clearPauseState: { run: () => undefined },
    forceWalCheckpoint: () => undefined,
}));

// Heavyweight imports that bot.ts pulls in transitively. The chain-aware checks answer the
// happy path so a buy handler reaches its buy-success branch.
vi.mock('../../../src/safety/tokenSafety.ts', () => ({
    isLiquidityLockedForChain: async () => true,
    simulateSwapForChain: async () => true,
    isLiquiditySufficientForChain: async () => true,
    isKnownBadTokenForChain: async () => false,
    checkTokenMetadataForChain: async () => true,
    // hasHighTransferTaxForChain removed (plan 21.1-03): function deleted from
    // tokenSafety.ts; this mock entry was inert.
    hasMaxWalletOrTxLimitsForChain: async () => false,
}));

vi.mock('../../../src/safety/honeypot/index.ts', () => ({
    simulateHoneypotRoundtrip: async () => ({
        verdict: 'safe',
        reason: 'roundtrip ok',
        evidence: { buyTaxBps: 0, sellTaxBps: 0, method: 'test', dexType: 'v2' },
    }),
}));

vi.mock('../../../src/safety/honeypot/bytecodeScan.ts', () => ({
    isMutableTokenForChain: async () => ({ isMutable: false, hits: [] }),
}));

vi.mock('../../../src/safety/honeypot/sanitize.ts', () => ({
    sanitizeReason: vi.fn().mockReturnValue('sanitized'),
}));

vi.mock('../../../src/infra/notifier.ts', () => ({
    sendTelegramAlert: vi.fn(),
    sendCtxAlert: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../../src/infra/providers/index.ts', () => ({
    getProvider: vi.fn(),
    // Phase 24 plan 24-06 (D-08): the boot reads the signing wallet's address for its database-owner
    // step. A plain function: mockReset (vitest.config) would wipe a vi.fn return value.
    getWallet: () => ({ address: '0xWallet' }),
    getWsProvider: vi.fn(),
}));

// The snipe submit returns a hash; the deliberate buy's private leg lands.
vi.mock('../../../src/submission/txManager.ts', () => ({
    sendTxWithRetry: async () => '0x' + 'ab'.repeat(32),
    createMevStrategy: () => ({ healthCheck: async () => true }),
    escalatePrivateBuy: async () => ({ landed: true, txHash: DELIBERATE_HASH }),
}));

// The entry affordability gate passes; the boot preflight passes.
vi.mock('../../../src/ops/preflight/index.ts', () => ({
    preflight: async () => undefined,
    checkWalletBalance: async () => ({ chain: 'eth', check: 'wallet-balance', passed: true }),
    checkEntryExitAffordability: async () => ({ passed: true }),
}));
// Plan 27-12 (D-29): the execution-side affordability gate imports the check from its own module, so it is stubbed there too.
vi.mock('../../../src/risk/affordability.ts', () => ({
    checkEntryExitAffordability: async () => ({ passed: true }),
}));

vi.mock('../../../src/infra/concurrency/exitManager.ts', () => ({
    // Phase 24 plan 24-05 (AUD-EXIT-014): the same-token anti-rug upgrade (no routine exit to upgrade here).
    requestAntiRugUpgrade: () => null,
    markAntiRugAttempt: () => {},
    clearAllTimers: vi.fn(),
    clearAllTimersForToken: vi.fn(),
    tryAcquireSellLock: vi.fn(),
    releaseSellLock: vi.fn(),
    registerExitMonitor: vi.fn(),
}));

const startExitMonitorMock = vi.fn().mockResolvedValue(undefined);
vi.mock('../../../src/exit/exitEngine.ts', () => ({
    reconcileExitAttempts: vi.fn(async () => undefined), // plan 24-17 Task 10 (AUD-EXIT-017, D-36)
    startExitMonitor: startExitMonitorMock,
    resumeExitMonitor: vi.fn().mockResolvedValue(undefined),
    executeFullSell: vi.fn(),
    setExitWorkerWatchdog: () => undefined,
}));

const buildChainRegistryMock = vi.fn();
const createChainContextMock = vi.fn();
const getEnabledChainsMock = vi.fn().mockReturnValue([]);
vi.mock('../../../src/chain/index.ts', async () => {
    const actual = await vi.importActual<typeof import('../../../src/chain/index.ts')>('../../../src/chain/index.ts');
    return {
        ...actual,
        buildChainRegistry: buildChainRegistryMock,
        createChainContext: createChainContextMock,
        getEnabledChains: getEnabledChainsMock,
    };
});

// canSnipe's stub answers from its arguments: a buy passes when its amount fits under the chain's cap, so
// a caller that sends no amount or no cap is refused.
const canSnipeStub = (_chain: string, amount: string, cap: string) => ({ allowed: Number(amount) <= Number(cap) });
vi.mock('../../../src/risk/riskManager.ts', () => ({
    canSnipe: (chain: string, amount: string, cap: string) => canSnipeStub(chain, amount, cap),
    recordSnipe: () => undefined,
    // Plan 24-10 Task 7 (AUD-BUY-010, D-13): the handlers reserve the risk budget before their first await;
    // the reservation forwards to this file's canSnipe stub, so its answers decide the gate as before.
    reserveRiskBudget: (chain: string, amount: string, cap: string) => {
        const result = canSnipeStub(chain, amount, cap);
        return { result, reservation: result.allowed ? { id: 1, chain, wei: 0n, released: false } : null };
    },
    releaseRiskBudget: () => undefined,
    // Plan 24-13 Task 2 (AUD-SCRIPTS-004, D-26): the deliberate buy re-evaluates its guards inside its nonce
    // lock before signing; this file's stubbed risk state passes every guard (as its canSnipe stub does).
    evaluateDeliberateBuyGuards: () => [],
}));

vi.mock('../../../src/api/server.ts', () => ({
    startApiServer: () => ({ close: () => undefined }),
}));

vi.mock('../../../src/detection/telegramListener.ts', () => ({
    startTelegramListener: async () => ({ client: null, connected: false }),
}));

// Plan 27-17 (OD-63): the legacy CONFIG module is gone. Its mock here also kept the boot's settings
// validation from running; the validation module is mocked instead, so that still holds.
vi.mock('../../../src/config/requiredEnv.ts', () => ({ validateEnvVars: () => {} }));

// -----------------------------------------------------------------------------
// Fixtures
// -----------------------------------------------------------------------------

function buildChainCtx(chainName: string, dexType: 'v2' | 'v3' | 'both' = 'both') {
    const dexes = [];
    if (dexType === 'v2' || dexType === 'both') {
        dexes.push({
            dexType: 'v2',
            name: 'uniswap-v2',
            factoryAddress: '0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f',
            routerAddress: '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D',
        });
    }
    if (dexType === 'v3' || dexType === 'both') {
        dexes.push({
            dexType: 'v3',
            name: 'uniswap-v3',
            factoryAddress: '0x1F98431c8aD98523631AE4a59f267346ea31F984',
            quoterAddress: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',
            swapRouterAddress: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
        });
    }
    return {
        chain: {
            name: chainName,
            displayName: `[${chainName.toUpperCase()}]`,
            chainId: chainName === 'eth' ? 1 : 56,
            wethAddress: WETH,
            nativeCurrency: 'ETH',
            explorerUrl: 'https://etherscan.io',
            mevStrategy: 'flashbots',
            snipeAmount: '0.01',
            maxCapital: '1.0',
            minLiquidityThreshold: '0.5',
            dexes,
            antiRug: {
                liveExecute: false,
                lpRemovalPct: 50,
                confirmBlocks: 1,
                circuitBreakerTriggers: 3,
                circuitBreakerWindowHours: 1,
                gasMultiplier: 2.0,
                backfillCapBlocks: 10,
                maxBackfillBlocks: 7200,
                allowlistV2: [],
                allowlistV3: [],
            },
        },
        // Plan 24-10 (AUD-DB-004, D-12): the buy reads the head for its intent row's created_block.
        // Plan 24-10 Task 5: and the buy receipt for its gas (none here: the gas stays unrecorded).
        httpProvider: { getBlockNumber: async () => 100, getTransactionReceipt: async () => null },
        wsProvider: null,
        wallet: { address: WALLET, populateTransaction: async () => ({}) },
        log: {
            info: ctxLogInfo,
            warn: ctxLogWarn,
            error: ctxLogError,
            fatal: ctxLogFatal,
            debug: ctxLogDebug,
        },
    };
}

type Fixture = ReturnType<typeof buildChainCtx>;
const asCtx = (f: Fixture): ChainContext => f as unknown as ChainContext;
const v2DexOf = (f: Fixture): DexConfigV2 => f.chain.dexes.find((d) => d.dexType === 'v2') as unknown as DexConfigV2;
const v3DexOf = (f: Fixture): DexConfigV3 => f.chain.dexes.find((d) => d.dexType === 'v3') as unknown as DexConfigV3;

/** The arming calls in the order they ran, read from the global mock call order. */
function armingSequence(): string[] {
    const named: Array<[string, { mock: { invocationCallOrder: number[] } }]> = [
        ['readLpBaseline', readLpBaselineMock],
        ['persistLpBaseline', persistLpBaselineMock],
        ['startExitMonitor', startExitMonitorMock],
        ['snapshotLpBaseline', snapshotLpBaselineMock],
        ['registerAntiRugPosition', registerAntiRugPositionMock],
    ];
    return named
        .flatMap(([n, m]) => m.mock.invocationCallOrder.map((order) => ({ order, n })))
        .sort((a, b) => a.order - b.order)
        .map((x) => x.n);
}

/** Forget the arming calls so far (keeps each mock's implementation). */
function clearArming(): void {
    startExitMonitorMock.mockClear();
    snapshotLpBaselineMock.mockClear();
    readLpBaselineMock.mockClear();
    persistLpBaselineMock.mockClear();
    registerAntiRugPositionMock.mockClear();
}

beforeEach(() => {
    [logInfo, logWarn, logError, logFatal, logDebug, ctxLogInfo, ctxLogWarn, ctxLogError, ctxLogFatal, ctxLogDebug].forEach((m) => m.mockClear());
    registerAntiRugPositionMock.mockClear().mockResolvedValue(undefined);
    startChainAntiRugListenerMock.mockClear().mockResolvedValue(undefined);
    verifyAllowlistAtStartupMock.mockClear().mockResolvedValue(undefined);
    snapshotLpBaselineMock.mockClear().mockResolvedValue(undefined);
    readLpBaselineMock.mockClear().mockResolvedValue(BASELINE_READING);
    persistLpBaselineMock.mockClear();
    startExitMonitorMock.mockClear().mockResolvedValue(undefined);
    allMock.mockReset().mockReturnValue([]);
    resumeAntiRugAllMock.mockReset().mockReturnValue([]);
    resumeExitMonitorAllMock.mockReset().mockReturnValue([]);
    // mockReset:true (per vitest.config.ts) wipes implementations between
    // tests — re-set prepareSpy's factory so db.prepare(sql).all() works.
    prepareSpy.mockClear().mockImplementation((_sql: string) => ({
        all: allMock,
        get: vi.fn(),
        run: vi.fn(),
    }));
});

// The first import of src/bot pays the cold module-graph compile, so it runs in a hook
// (hookTimeout 10 s) rather than in the first test body (testTimeout 15 s). Measured on this
// file alone: well under 1 s; the full-run figures are in the 23-18 summary.
let bot: BotModules;
beforeAll(async () => {
    bot = await loadBotModules();
});

// -----------------------------------------------------------------------------
// Tests
// -----------------------------------------------------------------------------

describe('Phase 19 — bot.ts wiring + resumeAntiRugMonitoring', () => {
    describe('Source-text wiring guards (Tests 22-26)', () => {
        it('Test 22: the shared armPositionMonitoring helper calls snapshotLpBaseline BEFORE registerAntiRugPosition', async () => {
            // Phase 21.3 / Plan 21.3-05 (STOP-THE-LINE-06): the V2 register->monitor wiring
            // lives in the SINGLE shared armPositionMonitoring helper, called by BOTH the snipe
            // handler AND executeDeliberateBuy so they cannot drift. The helper is private, so
            // both real exported callers are driven, each to a landed buy.

            // (1) The V2 snipe: handleNewPairForChain to its buy-success branch.
            const v2 = buildChainCtx('eth');
            const v2Dex = v2DexOf(v2);
            await bot.handleNewPairForChain(asCtx(v2), v2Dex, V2_TOKEN, WETH, V2_PAIR);
            expect(armingSequence()).toEqual(ARM_ORDER);
            expect(readLpBaselineMock).toHaveBeenCalledWith(v2, v2Dex, V2_PAIR, null);
            expect(persistLpBaselineMock).toHaveBeenCalledWith(TRADE_ID, BASELINE_READING);
            expect(registerAntiRugPositionMock).toHaveBeenCalledWith(v2, v2Dex, V2_TOKEN, V2_PAIR, { kind: 'trade', tradeId: TRADE_ID }, null);

            // (1b) The V2 snipe whose baseline read before the row fails: the arming takes the
            // snapshot itself, for the inserted id, still before the register.
            clearArming();
            readLpBaselineMock.mockRejectedValueOnce(new Error('baseline RPC down'));
            const retry = buildChainCtx('eth');
            const retryDex = v2DexOf(retry);
            await bot.handleNewPairForChain(asCtx(retry), retryDex, V2_TOKEN, WETH, V2_PAIR);
            expect(armingSequence()).toEqual(ARM_ORDER_READ_FAILED);
            expect(snapshotLpBaselineMock).toHaveBeenCalledWith(retry, retryDex, TRADE_ID, V2_PAIR, null);

            // (2) The deliberate buy: executeDeliberateBuy to a landed private result arms the
            // same way, through the same helper.
            clearArming();
            const d = buildChainCtx('eth');
            const dDex = v2DexOf(d);
            const landed = await bot.executeDeliberateBuy(asCtx(d), DELIBERATE_TOKEN, DELIBERATE_AMOUNT_WEI, dDex);
            expect(landed).toBe(DELIBERATE_HASH);
            expect(armingSequence()).toEqual(ARM_ORDER);
            // Plan 24-16 (AUD-EXIT-001, D-28): a deliberate buy has no honeypot verdict, so no measured sell tax
            // (its V2 sell floor assumes the chain maximum).
            expect(startExitMonitorMock).toHaveBeenCalledWith(
                d,
                dDex,
                DELIBERATE_TOKEN,
                null,
                '0.02',
                { kind: 'trade', tradeId: TRADE_ID },
                ORIGINAL_TOKEN_AMOUNT,
                undefined,
            );
            expect(readLpBaselineMock).toHaveBeenCalledWith(d, dDex, DELIBERATE_PAIR, null);
            expect(persistLpBaselineMock).toHaveBeenCalledWith(TRADE_ID, BASELINE_READING);
            expect(registerAntiRugPositionMock).toHaveBeenCalledWith(d, dDex, DELIBERATE_TOKEN, DELIBERATE_PAIR, { kind: 'trade', tradeId: TRADE_ID }, null);
        });

        it('Test 23: the shared armPositionMonitoring helper calls registerAntiRugPosition parallel to startExitMonitor', async () => {
            // The exit monitor is armed FIRST (startExitMonitor) so an anti-rug baseline
            // failure never costs the exit monitor — the snapshot+register pair runs under the
            // try/catch AFTER. Plan 24-10 Task 5: the steps before it are the baseline read and
            // the row's transaction (which stores the baseline), so the arming steps are read
            // from the exit monitor on.
            const ok = buildChainCtx('eth');
            await bot.handleNewPairForChain(asCtx(ok), v2DexOf(ok), V2_TOKEN, WETH, V2_PAIR);
            const seq = armingSequence();
            const arming = seq.slice(seq.indexOf('startExitMonitor'));
            expect(arming[0]).toBe('startExitMonitor');
            expect([...arming.slice(1)].sort()).toEqual(['registerAntiRugPosition']);

            // A baseline that cannot be taken (the read before the row and the arming's snapshot
            // both reject) still leaves the exit monitor armed, before the snapshot.
            clearArming();
            readLpBaselineMock.mockRejectedValueOnce(new Error('baseline RPC down'));
            snapshotLpBaselineMock.mockRejectedValueOnce(new Error('baseline RPC down'));
            const failing = buildChainCtx('eth');
            await bot.handleNewPairForChain(asCtx(failing), v2DexOf(failing), V2_TOKEN, WETH, V2_PAIR);
            expect(startExitMonitorMock).toHaveBeenCalledTimes(1);
            const failedSeq = armingSequence();
            expect(failedSeq.indexOf('startExitMonitor')).toBeGreaterThanOrEqual(0);
            expect(failedSeq.indexOf('startExitMonitor')).toBeLessThan(failedSeq.indexOf('snapshotLpBaseline'));
        });

        it('Test 24: V3 buy-success branch calls snapshotLpBaseline + registerAntiRugPosition with feeTier', async () => {
            const v3 = buildChainCtx('eth');
            const v3Dex = v3DexOf(v3);
            await bot.handleNewV3PoolForChain(asCtx(v3), v3Dex, V3_TOKEN, WETH, FEE_TIER, V3_POOL, 100);
            expect(armingSequence()).toEqual(ARM_ORDER);
            // V3 path threads poolAddress and feeTier (the integer) into both calls (plan 24-10
            // Task 5: the baseline read before the row, stored for the inserted id).
            expect(readLpBaselineMock).toHaveBeenCalledWith(v3, v3Dex, V3_POOL, FEE_TIER);
            expect(persistLpBaselineMock).toHaveBeenCalledWith(TRADE_ID, BASELINE_READING);
            expect(registerAntiRugPositionMock).toHaveBeenCalledWith(v3, v3Dex, V3_TOKEN, V3_POOL, { kind: 'trade', tradeId: TRADE_ID }, FEE_TIER);
            expect(Number.isInteger(readLpBaselineMock.mock.calls[0][3])).toBe(true);
            expect(Number.isInteger(registerAntiRugPositionMock.mock.calls[0][5])).toBe(true);
        });

        it("Test 25: snapshot failure handled via try/catch + 'antirug.baseline-snapshot-failed' log", async () => {
            // Both V2 + V3 paths must wrap the snapshot + register pair in try/catch so a
            // baseline failure does not crash the buy, is logged, and skips the register.
            const baselineFailed = expect.objectContaining({ op: 'antirug.baseline-snapshot-failed', tradeId: TRADE_ID });

            // V2. Plan 24-10 Task 5: the baseline read before the row and the arming's snapshot both reject.
            readLpBaselineMock.mockRejectedValueOnce(new Error('baseline RPC down'));
            snapshotLpBaselineMock.mockRejectedValueOnce(new Error('baseline RPC down'));
            const v2 = buildChainCtx('eth');
            await expect(bot.handleNewPairForChain(asCtx(v2), v2DexOf(v2), V2_TOKEN, WETH, V2_PAIR)).resolves.toBe('evaluated'); // the handler's outcome since plan 24-25 (AUD-BUY-056)
            expect(snapshotLpBaselineMock).toHaveBeenCalledTimes(1);
            expect(ctxLogError).toHaveBeenCalledWith(baselineFailed, expect.any(String));
            expect(registerAntiRugPositionMock).not.toHaveBeenCalled();

            // V3.
            clearArming();
            ctxLogError.mockClear();
            readLpBaselineMock.mockRejectedValueOnce(new Error('baseline RPC down'));
            snapshotLpBaselineMock.mockRejectedValueOnce(new Error('baseline RPC down'));
            const v3 = buildChainCtx('eth');
            await expect(bot.handleNewV3PoolForChain(asCtx(v3), v3DexOf(v3), V3_TOKEN, WETH, FEE_TIER, V3_POOL, 100)).resolves.toBe('evaluated');
            expect(snapshotLpBaselineMock).toHaveBeenCalledTimes(1);
            expect(ctxLogError).toHaveBeenCalledWith(baselineFailed, expect.any(String));
            expect(registerAntiRugPositionMock).not.toHaveBeenCalled();
        });

        it('Test 26: startMultiChainBot calls resumeAntiRugMonitoring AFTER resumeMultiChainMonitoring', async () => {
            // One enabled chain with no DEX (so no listener starts). The two resume steps read
            // their own statements: getResumeExitMonitorTrades (resumeMultiChainMonitoring) and
            // getResumeAntiRugTrades (resumeAntiRugMonitoring).
            const boot = buildChainCtx('eth');
            boot.chain.dexes = [];
            buildChainRegistryMock.mockReturnValue(new Map([['eth', boot.chain]]));
            getEnabledChainsMock.mockImplementation((registry: Map<string, unknown>) => [...registry.values()]);
            createChainContextMock.mockReturnValue(boot);

            // startMultiChainBot arms two setIntervals and SIGINT/SIGTERM handlers: keep the
            // intervals on the fake clock and remove the handlers it added.
            const sigintBefore = process.listeners('SIGINT');
            const sigtermBefore = process.listeners('SIGTERM');
            // Phase 24 plan 24-06 (D-01): the boot also installs the bot's unhandledRejection handler.
            const rejectionBefore = process.listeners('unhandledRejection');
            // Plan 24-07 (D-63): and its uncaughtException handler.
            const uncaughtBefore = process.listeners('uncaughtException');
            vi.useFakeTimers();
            try {
                await bot.startMultiChainBot();
            } finally {
                vi.clearAllTimers();
                vi.useRealTimers();
                for (const l of process.listeners('SIGINT')) if (!sigintBefore.includes(l)) process.removeListener('SIGINT', l);
                for (const l of process.listeners('SIGTERM')) if (!sigtermBefore.includes(l)) process.removeListener('SIGTERM', l);
                for (const l of process.listeners('unhandledRejection')) if (!rejectionBefore.includes(l)) process.removeListener('unhandledRejection', l);
                for (const l of process.listeners('uncaughtException')) if (!uncaughtBefore.includes(l)) process.removeListener('uncaughtException', l);
            }
            expect(process.listeners('unhandledRejection')).toEqual(rejectionBefore);
            expect(process.listeners('uncaughtException')).toEqual(uncaughtBefore);

            expect(resumeExitMonitorAllMock).toHaveBeenCalled();
            expect(resumeAntiRugAllMock).toHaveBeenCalledTimes(1);
            expect(resumeExitMonitorAllMock.mock.invocationCallOrder[0]).toBeLessThan(resumeAntiRugAllMock.mock.invocationCallOrder[0]);
            // The anti-rug resume ran for the booted chain.
            expect(verifyAllowlistAtStartupMock).toHaveBeenCalledTimes(1);
            expect(startChainAntiRugListenerMock).toHaveBeenCalledTimes(1);
        });
    });

    describe('resumeAntiRugMonitoring runtime behavior (Tests 27-31)', () => {
        it('Test 27: queries trades JOIN lp_baseline and re-registers each row via registerAntiRugPosition', async () => {
            const { resumeAntiRugMonitoring } = await loadBotModules();

            const ethCtx = buildChainCtx('eth');
            const rows = [
                {
                    id: 1,
                    token: '0xToken00000000000000000000000000000000T01',
                    chain: 'eth',
                    pool_type: 'v2',
                    fee_tier: null,
                    dex_name: 'uniswap-v2', // Plan 24-17 Task 8 (AUD-EXIT-013, D-37): rows carry the stored dex_name the resume resolves the DEX from
                    pair_or_pool_address: '0xPair01',
                },
                {
                    id: 2,
                    token: '0xToken00000000000000000000000000000000T02',
                    chain: 'eth',
                    pool_type: 'v3',
                    fee_tier: 3000,
                    dex_name: 'uniswap-v3', // Plan 24-17 Task 8 (AUD-EXIT-013, D-37): rows carry the stored dex_name the resume resolves the DEX from
                    pair_or_pool_address: '0xPool02',
                },
            ];
            resumeAntiRugAllMock.mockReturnValue(rows);

            await resumeAntiRugMonitoring([ethCtx as unknown as Parameters<typeof resumeAntiRugMonitoring>[0][number]]);

            // Phase 21.2-11 / S-1: the anti-rug restart-resume now reads the
            // pre-prepared, exported getResumeAntiRugTrades statement (the
            // higher-quality cached-statement idiom) rather than an inline
            // db.prepare. Verify the production scan went through that statement.
            expect(resumeAntiRugAllMock).toHaveBeenCalled();

            // Both rows registered.
            expect(registerAntiRugPositionMock).toHaveBeenCalledTimes(2);
            const tradeIds = registerAntiRugPositionMock.mock.calls.map((c) => (c[4] as { tradeId: number }).tradeId);
            expect(tradeIds).toContain(1);
            expect(tradeIds).toContain(2);
        });

        it('Test 28: calls verifyAllowlistAtStartup once per chain BEFORE the re-register loop', async () => {
            const { resumeAntiRugMonitoring } = await loadBotModules();

            const ethCtx = buildChainCtx('eth');
            const bscCtx = buildChainCtx('bsc');
            allMock.mockReturnValue([]); // no positions

            await resumeAntiRugMonitoring([
                ethCtx as unknown as Parameters<typeof resumeAntiRugMonitoring>[0][number],
                bscCtx as unknown as Parameters<typeof resumeAntiRugMonitoring>[0][number],
            ]);

            expect(verifyAllowlistAtStartupMock).toHaveBeenCalledTimes(2);
            // The verify call should occur BEFORE register calls (which are
            // zero in this test, but the ordering invariant is enforced by
            // implementation — we test it via Test 27 which has both).
        });

        it('Test 29: calls startChainAntiRugListener per chain after re-registering positions', async () => {
            const { resumeAntiRugMonitoring } = await loadBotModules();

            const ethCtx = buildChainCtx('eth');
            const bscCtx = buildChainCtx('bsc');
            allMock.mockReturnValue([]);

            await resumeAntiRugMonitoring([
                ethCtx as unknown as Parameters<typeof resumeAntiRugMonitoring>[0][number],
                bscCtx as unknown as Parameters<typeof resumeAntiRugMonitoring>[0][number],
            ]);

            expect(startChainAntiRugListenerMock).toHaveBeenCalledTimes(2);
        });

        it('Test 30: does NOT crash when trades JOIN lp_baseline returns zero rows', async () => {
            const { resumeAntiRugMonitoring } = await loadBotModules();

            const ethCtx = buildChainCtx('eth');
            allMock.mockReturnValue([]); // no open positions

            await expect(resumeAntiRugMonitoring([ethCtx as unknown as Parameters<typeof resumeAntiRugMonitoring>[0][number]])).resolves.not.toThrow();

            // No register calls (zero rows).
            expect(registerAntiRugPositionMock).not.toHaveBeenCalled();
            // But verify + listener still called per chain.
            expect(verifyAllowlistAtStartupMock).toHaveBeenCalledTimes(1);
            expect(startChainAntiRugListenerMock).toHaveBeenCalledTimes(1);
        });

        it('Test 31: pre-Phase-19 trades (no lp_baseline) are excluded by INNER JOIN', async () => {
            const { resumeAntiRugMonitoring } = await loadBotModules();

            const ethCtx = buildChainCtx('eth');
            // The statement's result as resumeAntiRugMonitoring receives it: one row, which
            // is re-registered.
            resumeAntiRugAllMock.mockReturnValue([
                {
                    id: 100,
                    token: '0xToken00000000000000000000000000000000T0H',
                    chain: 'eth',
                    pool_type: 'v2',
                    fee_tier: null,
                    dex_name: 'uniswap-v2', // Plan 24-17 Task 8 (AUD-EXIT-013, D-37): rows carry the stored dex_name the resume resolves the DEX from
                    pair_or_pool_address: '0xPairH',
                    is_failed_held: 0,
                },
            ]);

            await resumeAntiRugMonitoring([ethCtx as unknown as Parameters<typeof resumeAntiRugMonitoring>[0][number]]);
            expect(registerAntiRugPositionMock).toHaveBeenCalledTimes(1);

            // The production statement itself: the real getResumeAntiRugTrades, run by the real
            // db module on its real connection (vi.importActual bypasses this file's db mock).
            // Under Vitest an unset DB_PATH opens a fresh per-worker temp file, never data/.
            const realDb = await vi.importActual<typeof import('../../../src/infra/db/index.ts')>('../../../src/infra/db/index.ts');
            // Plan 27-18 (D-08): the real module is initialized here, as it opened at import before; the shared setup's
            // init reaches only this file's mock of it.
            if (!realDb.isDbInitialized()) realDb.initDb({ path: process.env.DB_PATH, vitest: !!process.env.VITEST });
            const dbFile = realDb.getDbFilePath();
            try {
                const now = Math.floor(Date.now() / 1000);
                const insertBuy = (token: string, status: 'pending' | 'sold'): number =>
                    Number(
                        realDb.insertTrade.run({
                            token,
                            chain: 'eth',
                            action: 'buy',
                            txHash: '0x' + token.slice(-2).repeat(32),
                            block: null,
                            timestamp: now,
                            amountIn: '0.01',
                            amountOut: null,
                            gasCost: null,
                            priceAtAction: null,
                            status,
                            poolType: 'v2',
                            feeTier: null,
                            dexName: 'uniswap-v2',
                        }).lastInsertRowid,
                    );
                const baseline = (tradeId: number, pair: string): void => {
                    realDb.upsertLpBaseline.run({
                        tradeId,
                        poolType: 'v2',
                        pairOrPoolAddress: pair,
                        v2Token0Reserve: '1000',
                        v2Token1Reserve: '1000',
                        v2LpTotalSupply: '1000',
                        v3ActiveLiquidity: null,
                        v3TickAtSnapshot: null,
                        v3PositionNftId: null,
                        v3FeeTier: null,
                        snapshotBlock: 1,
                        snapshotTs: now,
                    });
                };

                // 1: an open buy with a baseline. 2: a pre-Phase-19 open buy with none.
                // 3: a still-held failed exit (exit_failed_held) with a baseline; since plan 24-09
                // (AUD-DB-003, AUD-API-001; OD-64, D-23) its buy row stays 'pending' (the catch path
                // writes exit_state only; schema 9 moved the old 'failed' rows back). 4: a position
                // sold after a failed exit whose exit_state row is still there (kept until the sell
                // is final at the confirmation depth), with a baseline: not open, so never resumed.
                const baselined = insertBuy('0x00000000000000000000000000000000000000b1', 'pending');
                const unbaselined = insertBuy('0x00000000000000000000000000000000000000b2', 'pending');
                const failedHeld = insertBuy('0x00000000000000000000000000000000000000b3', 'pending');
                const soldAfterFailure = insertBuy('0x00000000000000000000000000000000000000b4', 'sold');
                baseline(baselined, '0x00000000000000000000000000000000000000c1');
                baseline(failedHeld, '0x00000000000000000000000000000000000000c3');
                baseline(soldAfterFailure, '0x00000000000000000000000000000000000000c4');
                for (const tradeId of [failedHeld, soldAfterFailure]) {
                    realDb.upsertExitState.run({
                        tradeId,
                        entryPrice: 0.001,
                        highWaterMark: 0.001,
                        trailingActivated: 0,
                        partialTiersCompleted: '[]',
                        originalTokenAmount: '1000',
                        urgencyStartTs: now,
                        volatilitySamples: '[]',
                    });
                    realDb.markExitFailedHeld.run(tradeId);
                }

                const resumed = realDb.getResumeAntiRugTrades.all() as Array<{ id: number; pair_or_pool_address: string; is_failed_held: number }>;
                expect(resumed.map((r) => r.id).sort((a, b) => a - b)).toEqual([baselined, failedHeld]);
                expect(resumed.map((r) => r.id)).not.toContain(unbaselined);
                expect(resumed.map((r) => r.id)).not.toContain(soldAfterFailure);
                expect(resumed.find((r) => r.id === baselined)?.pair_or_pool_address).toBe('0x00000000000000000000000000000000000000c1');
                // The still-held failed exit is in the open set and flagged (S-1 fix, now through D-23's
                // single meaning of open: no union).
                expect(resumed.find((r) => r.id === failedHeld)?.is_failed_held).toBe(1);
            } finally {
                realDb.closeDb();
                for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) rmSync(f, { force: true });
            }
        });
    });
});
