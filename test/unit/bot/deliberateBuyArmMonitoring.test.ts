// test/unit/bot/deliberateBuyArmMonitoring.test.ts
// Phase 21.3 / Plan 21.3-05 — STOP-THE-LINE-06: a landed deliberate buy MUST arm
// the exit monitor + register anti-rug protection (the SAME register->monitor
// wiring the snipe handler uses), or the held position is left UNMONITORED /
// RUG-UNPROTECTED — the exact LADYS-class harm v6.17 exists to prevent.
//
// THE GAP (RED against pre-fix code): executeDeliberateBuy recorded the buy via
// recordDeliberateBuy but NEVER called startExitMonitor / snapshotLpBaseline /
// registerAntiRugPosition. That wiring existed ONLY in the snipe handler. This
// test proves a landed deliberate buy now arms ALL THREE via the shared
// armPositionMonitoring helper, and that the NO-broadcast branches arm NOTHING.
//
// REAL-PATH / NO-PHANTOM DISCIPLINE (the CR-02 cardinal lesson, mirrored from
// noDoubleBuyReconcile.test.ts): we exercise the REAL chain
//   REAL escalatePrivateBuy -> REAL sendTxWithRetry -> REAL passthrough MevStrategy
//   (broadcasts via wallet.sendTransaction, returns hash H) -> REAL
//   submitWithReconciliation.
// We spy ONLY the external boundaries: DB / notifier / preflight affordability /
// reconcileInclusion + the three monitoring functions under test
// (startExitMonitor / snapshotLpBaseline / registerAntiRugPosition). We do NOT
// mock txManager or the MEV strategy — the broadcast + reconcile mechanism is real.
//
// Acceptance:
//   (a) public-fallback landed buy  -> startExitMonitor + snapshotLpBaseline +
//                                       registerAntiRugPosition all called once,
//                                       with the deliberate buy amount + resolved
//                                       tradeId + resolved V2 pair
//   (b) private-landed buy          -> same arming
//   (c) late-land included buy      -> same arming
//   (d) chain-truth ABORT / inconclusive fail-closed -> NONE called (no position)
//   (e) anti-rug baseline failure (snapshotLpBaseline throws) -> exit monitor
//       STILL armed + op:'antirug.baseline-snapshot-failed' log

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { withL1FeeOracle, NON_BINDING_GAS_CEILINGS, ETH_TIP_SCHEDULE } from '../../helpers/strategyChain.ts';
import { loadBotModules } from '../../helpers/botModules.ts';
import { initForTest } from '../../rails/initSetup.ts';

// Plan 24-12 (AUD-TX-002, OD-54, D-04, D-05): the passthrough strategy no longer reads tx.wait(3); it settles
// the send through the bounded settle helper (src/utils/txSettle.ts), which returns only once the nonce is
// settled (a receipt of one of its hashes, or the nonce consumed) and otherwise keeps the wallet lock and
// replaces the send at the bound. This file's stub chain never mines its send and never advances the nonce
// for it, the state in which the real helper (correctly) keeps waiting, so the old "wait() rejected, defer to
// the reconcile" step is modelled here by the helper's one outcome that defers to the reconcile: the nonce
// settled with no receipt for our hash ('nonce-consumed', hash null), which the passthrough reports
// nativeConfirmed false, exactly what the rejected wait() reported before. What this file tests (the decision
// after the reconcile, and the hash and nonce it reconciles) is unchanged; the helper itself is proven on the
// real path in test/realpath/txSettle.test.ts and test/realpath/triage/AUD-TX-002.test.ts.
// Plan 24-12 Task 11 (AUD-BUY-025, OD-54, D-04, D-05): the deliberate public buy no longer reads stx.wait()
// either; its public leg settles through the same helper. This file's public-buy stub (the router swap, hash
// 0xpublicbuyhash) resolves its wait() with the receipt the old `await stx.wait()` read, so that send's settle
// is modelled by that receipt: status 1 is 'mined' under the send's own hash (recorded exactly as the
// resolved wait() was), status 0 'reverted'.
type PublicBuyStub = { hash: string; nonce: number; wait?: () => Promise<{ status?: number } | null> };
async function settlePublicBuyStub(sent: PublicBuyStub) {
    const receipt = (await sent.wait?.()) as unknown as import('ethers').TransactionReceipt;
    return receipt.status === 1
        ? { kind: 'mined' as const, hash: sent.hash, receipt, replaced: false }
        : { kind: 'reverted' as const, hash: sent.hash, receipt };
}
vi.mock('../../../src/submission/txSettle.ts', async () => {
    const actual = await vi.importActual<typeof import('../../../src/submission/txSettle.ts')>('../../../src/submission/txSettle.ts');
    return {
        ...actual,
        settleUnderLock: async (sent: PublicBuyStub) =>
            sent.hash === '0xpublicbuyhash' ? settlePublicBuyStub(sent) : { kind: 'nonce-consumed' as const, nonce: sent.nonce, hash: null, receipt: null },
    };
});

// -----------------------------------------------------------------------------
// External-boundary mocks ONLY (mirror noDoubleBuyReconcile.test.ts) + spies on
// the three monitoring functions under test.
// -----------------------------------------------------------------------------

const insertTradeRun = vi.fn();
const updateTradeStatusRun = vi.fn();
const recordSnipeMock = vi.fn();

// The just-inserted buy row's tradeId: the id the trades insert returns (plan 24-10 Task 5, AUD-BUY-020).
const RESOLVED_TRADE_ID = 4242;

vi.mock('../../../src/infra/db/index.ts', () => ({
    // Plan 24-28 Task 4 (AUD-API-028, D-259): the saved chain stops src/chainStop.ts reads (none saved; plain
    // functions, which mockReset leaves alone). Without them every chain reads as stopped (fail closed).
    listChainStops: { all: () => [] },
    insertChainStop: { run: () => ({ changes: 1 }) },
    deleteChainStop: { run: () => ({ changes: 1 }) },
    db: {},
    insertTrade: { run: insertTradeRun },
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
        const r = (insertTradeRun as (r: unknown) => unknown)(row) as { lastInsertRowid?: number | bigint } | undefined;
        const rowId = Number(r?.lastInsertRowid ?? 1);
        also?.(rowId, true);
        return { rowId, inserted: true };
    }),
    // Plan 24-10 Task 5 (AUD-BUY-020, OD-27, D-12, D-66): a landed deliberate buy writes its trades row in one
    // transaction with its buy gas and LP baseline and links by the id that insert returns (a plain function
    // forwarding to the same spy, so mockReset cannot wipe it).
    insertTradeInTransaction: (params: unknown, also?: (id: number) => void) => {
        insertTradeRun(params);
        also?.(RESOLVED_TRADE_ID);
        return RESOLVED_TRADE_ID;
    },
    updateTradeStatus: { run: updateTradeStatusRun },
    isTokenSniped: { get: vi.fn().mockReturnValue(false) },
    // Plan 24-13 Task 1 (AUD-BUY-001, OD-26, D-24, D-12): the deliberate buy now writes its D-12 intent row inside
    // its nonce lock before signing (insertBuyIntent), runs the snipes' in-lock re-check (isTokenSniped and the
    // unresolved intents), appends every signed hash (appendIntentHash) and links its trades row to the intent in
    // one transaction (insertTradeAndLinkIntent, forwarding to the same spy). The intent path is not this file's
    // subject (test/realpath/triage/AUD-BUY-001.test.ts covers it): inert stubs; getBuyIntent reads no row, so a
    // run that recorded no landing leaves its chain-truth decision to the real-path tests.
    selectUnresolvedIntents: { all: () => [] },
    // Plan 24-13 (operator ruling D-70): the deliberate buy's open-position check (no open buy row here; inert stub).
    selectOpenBuyOfToken: { get: () => undefined },
    insertBuyIntent: { run: () => ({ lastInsertRowid: 1 }) },
    appendIntentHash: { run: () => undefined },
    resolveBuyIntent: { run: () => undefined },
    getBuyIntent: { get: () => undefined },
    insertTradeAndLinkIntent: (_intentId: number, params: unknown, also?: (id: number) => void) => {
        insertTradeRun(params);
        also?.(RESOLVED_TRADE_ID);
        return RESOLVED_TRADE_ID;
    },
    getPauseState: { get: () => ({ paused: 0 }) },
    setPauseState: { run: vi.fn() },
    forceWalCheckpoint: vi.fn(),
    getResumeExitMonitorTrades: { all: vi.fn().mockReturnValue([]) },
    getResumeAntiRugTrades: { all: vi.fn().mockReturnValue([]) },
}));

vi.mock('../../../src/risk/riskManager.ts', () => ({
    canSnipe: vi.fn().mockReturnValue({ allowed: true }),
    recordSnipe: recordSnipeMock,
    // Plan 24-13 Task 2 (AUD-SCRIPTS-004, D-26): the deliberate buy re-evaluates its guards inside its nonce
    // lock before signing; a direct call (no authorization) on this file's default state passes every guard.
    // The guards themselves are covered by test/realpath/triage/AUD-SCRIPTS-004.test.ts.
    evaluateDeliberateBuyGuards: () => [],
    releaseRiskBudget: () => undefined,
}));

vi.mock('../../../src/infra/logger.ts', () => ({
    logger: { child: () => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn(), fatal: vi.fn() }) },
}));

const checkEntryExitAffordabilityMock = vi.fn().mockResolvedValue({ passed: true, reason: '', details: {} });
vi.mock('../../../src/ops/preflight/index.ts', () => ({
    preflight: vi.fn(),
    checkWalletBalance: vi.fn(),
    checkEntryExitAffordability: checkEntryExitAffordabilityMock,
}));
// Plan 27-12 (D-29): the execution-side affordability gate imports the check from its own module, so it is stubbed there too.
vi.mock('../../../src/risk/affordability.ts', () => ({
    checkEntryExitAffordability: checkEntryExitAffordabilityMock,
}));

const sendCtxAlertMock = vi.fn();
vi.mock('../../../src/infra/notifier.ts', () => ({ sendCtxAlert: sendCtxAlertMock, sendTelegramAlert: vi.fn() }));

vi.mock('../../../src/infra/broadcast.ts', () => ({ broadcast: vi.fn() }));

// The three monitoring functions under test — spied so we can assert the
// landed deliberate buy ARMS them with the right args. snapshotLpBaseline's
// impl is swappable so test (e) can make it throw.
const startExitMonitorMock = vi.fn().mockResolvedValue(undefined);
let snapshotLpBaselineImpl: (...args: unknown[]) => Promise<void> = async () => undefined;
const snapshotLpBaselineMock = vi.fn((...args: unknown[]) => snapshotLpBaselineImpl(...args));
// Plan 24-10 Task 5 (AUD-BUY-020, AUD-ANTIRUG-027; OD-27, D-12, D-66): the LP baseline is read before the
// trades row (readLpBaseline) and stored in the row's own transaction (persistLpBaseline); the arming
// takes a snapshot itself only when that read failed. readLpBaseline's impl is swappable so test (e)
// can make the read fail too.
const BASELINE_READING = { poolType: 'v2', pairOrPoolAddress: 'pair', snapshotBlock: 1 };
let readLpBaselineImpl: (...args: unknown[]) => Promise<unknown> = async () => BASELINE_READING;
const readLpBaselineMock = vi.fn((...args: unknown[]) => readLpBaselineImpl(...args));
const persistLpBaselineMock = vi.fn();
const registerAntiRugPositionMock = vi.fn().mockResolvedValue(undefined);

vi.mock('../../../src/exit/exitEngine.ts', async () => {
    const actual = await vi.importActual<typeof import('../../../src/exit/exitEngine.ts')>('../../../src/exit/exitEngine.ts');
    // Keep computePublicMinOut REAL (bot.ts imports it for the slippage math);
    // spy only startExitMonitor.
    return { ...actual, startExitMonitor: startExitMonitorMock };
});

vi.mock('../../../src/anti-rug/lpBaseline.ts', () => ({
    snapshotLpBaseline: snapshotLpBaselineMock,
    readLpBaseline: readLpBaselineMock,
    persistLpBaseline: persistLpBaselineMock,
    loadLpBaseline: vi.fn(),
    clearLpBaseline: vi.fn(),
}));

vi.mock('../../../src/anti-rug/detector.ts', () => ({
    registerAntiRugPosition: registerAntiRugPositionMock,
    startChainAntiRugListener: vi.fn().mockResolvedValue(undefined),
    stopAntiRugHttpPollers: vi.fn(),
}));
vi.mock('../../../src/anti-rug/registry.ts', () => ({
    // 25-REVIEW PRE-C1: every name src/bot.ts imports, as an empty registry answers (register is mocked).
    unregisterAntiRugPosition: vi.fn(),
    getRegisteredPositions: () => [],
    rebindAntiRugPosition: () => false,
}));

// The ONE reconcile spy (mirrors noDoubleBuyReconcile.test.ts). Controls the
// private-leg / guard outcome. Default 'not-landed' so the public branch runs.
const reconcileCalls: { hash: string; nonce: number }[] = [];
let reconcileImpl: (hash: string, nonce: number) => { outcome: string; hash?: string; receipt?: unknown } = () => ({ outcome: 'not-landed' });
const reconcileInclusionMock = vi.fn(async (hash: string, nonce: number) => {
    reconcileCalls.push({ hash, nonce });
    return reconcileImpl(hash, nonce);
});
vi.mock('../../../src/submission/mev/reconciliation.ts', async () => {
    const actual = await vi.importActual<typeof import('../../../src/submission/mev/reconciliation.ts')>('../../../src/submission/mev/reconciliation.ts');
    return { ...actual, reconcileInclusion: reconcileInclusionMock };
});

// -----------------------------------------------------------------------------
// ethers Contract mock — router (getAmountsOut + public FoT buy), token
// (balanceOf), and the V2 factory (getPair → the resolved pair address). The
// private leg's tx is built via router.interface.encode + broadcast by the
// passthrough strategy via ctx.wallet.sendTransaction -> H.
// -----------------------------------------------------------------------------

// balanceOf is read at TWO distinct moments on the public-buy path:
//   1. the chain-truth no-double-buy guard (MUST be 0 to allow the public buy —
//      a non-zero balance means tokens were already received → ABORT), and
//   2. the post-buy originalTokenAmount read inside the arming helper (MUST be
//      the received token amount → passed to startExitMonitor).
// So balanceOf is a function, defaulted per-test: tests that drive the public
// branch return 0 BEFORE the public buy lands and POST_BUY_BALANCE AFTER.
let balanceOfImpl: () => bigint = () => 0n;
const balanceOfMock = vi.fn(() => Promise.resolve(balanceOfImpl()));
const RESOLVED_PAIR = '0xpa1r000000000000000000000000000000000001';
const swapFoTBuyMock = vi.fn();
// Plan 24-12 (AUD-TX-027, OD-72, D-18): the public leg estimates its gas through the router method
// (capped at the chain maxGasLimit); an ordinary swap estimate, under the cap.
const swapFoTEstimateMock = vi.fn().mockResolvedValue(200_000n);
(swapFoTBuyMock as unknown as { estimateGas: typeof swapFoTEstimateMock }).estimateGas = swapFoTEstimateMock;
// Plan 24-13 Task 1 (D-12): the public leg populates the router call, signs it, appends its hash to the intent
// row and broadcasts the signed bytes (provider.broadcastTransaction) instead of sending through the router
// method. swapFoTBuyMock stays the public buy's broadcast: populateTransaction records the router call's
// arguments and the broadcast calls swapFoTBuyMock with them (its result is the sent transaction, as before).
let lastPublicPopulate: unknown[] = [];
(swapFoTBuyMock as unknown as { populateTransaction: (...args: unknown[]) => Promise<Record<string, unknown>> }).populateTransaction = async (
    ...args: unknown[]
) => {
    lastPublicPopulate = args;
    const overrides = args[args.length - 1] as Record<string, unknown>;
    return {
        to: '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D',
        data: '0x',
        value: overrides.value,
        gasLimit: overrides.gasLimit,
        ...(overrides.maxFeePerGas !== undefined
            ? { maxFeePerGas: overrides.maxFeePerGas, maxPriorityFeePerGas: overrides.maxPriorityFeePerGas, type: 2 }
            : {}),
    };
};
const broadcastPublicBuy = vi.fn(async () => swapFoTBuyMock(...lastPublicPopulate));
/** A real signature of the populated public buy (any key: the hash only goes to the stubbed intent row). */
async function signPublicBuy(tx: unknown): Promise<string> {
    const { Wallet: RealWallet } = await vi.importActual<typeof import('ethers')>('ethers');
    return new RealWallet('0x' + '11'.repeat(32)).signTransaction(tx as Parameters<InstanceType<typeof RealWallet>['signTransaction']>[0]);
}
const getAmountsOutMock = vi.fn();
const getPairMock = vi.fn();

vi.mock('ethers', async () => {
    const actual = await vi.importActual<typeof import('ethers')>('ethers');
    function MockContract(this: Record<string, unknown>) {
        this.balanceOf = balanceOfMock;
        this.getAmountsOut = getAmountsOutMock;
        this.swapExactETHForTokensSupportingFeeOnTransferTokens = swapFoTBuyMock;
        this.getPair = getPairMock;
        this.interface = {
            encodeFunctionData: () => '0xdeadbeef',
        };
    }
    return { ...actual, Contract: MockContract };
});

// -----------------------------------------------------------------------------
// Fixtures
// -----------------------------------------------------------------------------

const WALLET = '0x1111111111111111111111111111111111111111';
const TOKEN = '0x12970E6868f88f6557B76120662c1B3E50A646bf'; // LADYS mainnet
const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
const BROADCAST_HASH_H = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb0001';
const SUBMITTED_NONCE = 7;
const AMOUNT_IN = 10_000_000_000_000_000n; // 0.01 ETH
// The post-buy on-chain balance (token amount received) — passed to the monitor.
const POST_BUY_BALANCE = 242_380_000_000_000_000_000_000_000n;

let latestNonceValue = SUBMITTED_NONCE;

function makeWallet() {
    return {
        address: WALLET,
        sendTransaction: vi.fn().mockResolvedValue({
            hash: BROADCAST_HASH_H,
            wait: vi.fn().mockRejectedValue(new Error('wait timeout — defer to reconcile')),
        }),
        populateTransaction: vi.fn().mockImplementation(async (tx: Record<string, unknown>) => ({ ...tx })),
        signTransaction: vi.fn().mockImplementation(signPublicBuy),
        // Plan 24-13 Task 1 (D-12): with the deliberate buy's intent hook set, the passthrough strategy signs each
        // private attempt, records its hash, then broadcasts through the wallet's provider; that broadcast answers
        // what this wallet's sendTransaction answers (a test that replaces sendTransaction replaces it too).
        get provider() {
            const self = this as unknown as { sendTransaction: (tx: unknown) => unknown };
            return { broadcastTransaction: (raw: string) => self.sendTransaction({ raw }) };
        },
    };
}

function buildCtx() {
    return {
        chain: {
            name: 'base',
            displayName: '[BASE]',
            mevStrategy: 'passthrough' as const,
            mevConfig: {},
            wethAddress: WETH,
            snipeAmount: '0.01',
            gas: {
                multiplier: 1.2,
                maxGasLimit: 500_000n,
                /* AUD-TX-019: mock fees are not this chain's real ones; the ceiling is not under test here */ ...NON_BINDING_GAS_CEILINGS,
                /* AUD-TX-016: ETH-sized mock fees, ETH tip schedule */ ...ETH_TIP_SCHEDULE,
            },
        },
        wallet: makeWallet(),
        httpProvider: {
            getTransactionCount: vi.fn().mockImplementation(async () => latestNonceValue),
            getFeeData: vi.fn().mockResolvedValue({
                maxFeePerGas: 50_000_000_000n,
                maxPriorityFeePerGas: 1_000_000_000n,
                gasPrice: 50_000_000_000n,
            }),
            // Plan 24-12 (AUD-TX-007, OD-55, D-17): the entry gate and the strategies read the REAL base
            // fee from the latest block; it is the base fee this fee data implies (maxFeePerGas = 2 x base
            // + priority), so every priced and submitted number is unchanged.
            getBlock: vi.fn().mockResolvedValue({ number: 100, baseFeePerGas: 24_500_000_000n }),
            getNetwork: vi.fn().mockResolvedValue({ chainId: 8453n }),
            getBalance: vi.fn().mockResolvedValue(10_000_000_000_000_000_000n),
            // Plan 24-12 (AUD-TX-021): the Base strategy's L1-fee read answers 0; every other call '0x'.
            call: withL1FeeOracle(async () => '0x'),
            getTransactionReceipt: vi.fn().mockResolvedValue(null),
            getBlockNumber: vi.fn().mockResolvedValue(18_000_000),
            broadcastTransaction: broadcastPublicBuy,
        },
        log: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() },
    };
}

const V2_DEX = {
    dexType: 'v2' as const,
    name: 'uniswap-v2',
    factoryAddress: '0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f',
    routerAddress: '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D',
};

const SAVED_ENV: Record<string, string | undefined> = {
    MEV_CONFIRM_WINDOW_MS: process.env.MEV_CONFIRM_WINDOW_MS,
    MEV_CONFIRM_POLL_MS: process.env.MEV_CONFIRM_POLL_MS,
    DELIBERATE_BUY_PRIVATE_ATTEMPTS: process.env.DELIBERATE_BUY_PRIVATE_ATTEMPTS,
};

// The first import of src/bot compiles the whole bot graph, about 5 s under a full parallel run,
// which used up the first test's 5 s limit. Paying for it here keeps that limit on every test, so
// a real hang in the money path still fails fast. Each test still re-imports src/bot after
// vi.resetModules(), so this adds no shared state.
beforeAll(async () => {
    await loadBotModules();
    await initForTest();
}, 30_000);

afterEach(() => {
    for (const [k, v] of Object.entries(SAVED_ENV)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }
});

beforeEach(() => {
    vi.resetModules();
    process.env.MEV_CONFIRM_WINDOW_MS = '20';
    process.env.MEV_CONFIRM_POLL_MS = '5';
    process.env.DELIBERATE_BUY_PRIVATE_ATTEMPTS = '1';

    insertTradeRun.mockReset();
    updateTradeStatusRun.mockReset();
    recordSnipeMock.mockReset();
    sendCtxAlertMock.mockReset().mockResolvedValue(undefined); // the real sendCtxAlert returns a promise (24-16: approve-at-buy's contained failure alerts through it)
    checkEntryExitAffordabilityMock.mockReset().mockResolvedValue({ passed: true, reason: '', details: {} });
    reconcileInclusionMock.mockClear();
    reconcileCalls.length = 0;
    reconcileImpl = () => ({ outcome: 'not-landed' });

    startExitMonitorMock.mockReset().mockResolvedValue(undefined);
    snapshotLpBaselineMock.mockClear();
    readLpBaselineMock.mockClear();
    readLpBaselineImpl = async () => BASELINE_READING;
    persistLpBaselineMock.mockReset();
    snapshotLpBaselineImpl = async () => undefined;
    registerAntiRugPositionMock.mockReset().mockResolvedValue(undefined);

    getPairMock.mockReset().mockResolvedValue(RESOLVED_PAIR);

    swapFoTBuyMock.mockReset().mockResolvedValue({
        hash: '0xpublicbuyhash',
        wait: vi.fn().mockResolvedValue({ status: 1, blockNumber: 18_000_123 }),
    });
    getAmountsOutMock.mockReset().mockResolvedValue([0n, 1_000_000_000_000_000_000n]);

    balanceOfMock.mockClear();
    // Default: a held position exists (post-buy). Tests that drive the PUBLIC
    // branch override balanceOfImpl to return 0 for the chain-truth guard, then
    // POST_BUY_BALANCE after the public buy lands.
    balanceOfImpl = () => POST_BUY_BALANCE;
    latestNonceValue = SUBMITTED_NONCE;
});

// Helper: drive the public-buy branch — balanceOf is 0 for the chain-truth
// guard (so the public buy proceeds), then POST_BUY_BALANCE for the post-buy
// originalTokenAmount read inside the arming helper.
function publicBranchBalanceSequence() {
    let landed = false;
    swapFoTBuyMock.mockReset().mockImplementation(async () => {
        landed = true;
        return { hash: '0xpublicbuyhash', wait: vi.fn().mockResolvedValue({ status: 1, blockNumber: 18_000_123 }) };
    });
    balanceOfImpl = () => (landed ? POST_BUY_BALANCE : 0n);
}

// -----------------------------------------------------------------------------
// Tests
// -----------------------------------------------------------------------------

describe('Phase 21.3 — landed deliberate buy ARMS monitoring (STOP-THE-LINE-06) [REAL-PATH]', () => {
    it('(a) public-fallback landed buy ARMS startExitMonitor + snapshotLpBaseline + registerAntiRugPosition (resolved tradeId + V2 pair + deliberate amount)', async () => {
        reconcileImpl = () => ({ outcome: 'not-landed' });
        publicBranchBalanceSequence();
        latestNonceValue = SUBMITTED_NONCE;

        const { executeDeliberateBuy } = await loadBotModules();
        await initForTest();
        const ctx = buildCtx() as unknown as Parameters<typeof executeDeliberateBuy>[0];

        const result = await executeDeliberateBuy(ctx, TOKEN, AMOUNT_IN, V2_DEX as never);

        // The public buy landed.
        expect(swapFoTBuyMock).toHaveBeenCalledTimes(1);
        expect(result).toBe('0xpublicbuyhash');

        // ARM #1: the exit monitor — startExitMonitor(ctx, dex, token, feeTier=null,
        // buyAmountNative='0.01', tradeId, originalTokenAmount=POST_BUY_BALANCE).
        expect(startExitMonitorMock).toHaveBeenCalledTimes(1);
        const exitArgs = startExitMonitorMock.mock.calls[0];
        expect(exitArgs[2]).toBe(TOKEN); // tokenAddress
        expect(exitArgs[3]).toBeNull(); // feeTier (V2)
        expect(exitArgs[4]).toBe('0.01'); // buyAmountNative (deliberate amount, NOT snipeAmount-by-accident)
        expect(exitArgs[5]).toEqual({ kind: 'trade', tradeId: RESOLVED_TRADE_ID }); // the position (plan 24-10, AUD-BUY-002)
        expect(exitArgs[6]).toBe(POST_BUY_BALANCE); // originalTokenAmount (post-buy balanceOf)

        // ARM #2: the LP baseline (plan 24-10 Task 5, AUD-BUY-020, D-66; was snapshotLpBaseline after the
        // row): read for the resolved pair, feeTier null, before the row, and stored for the inserted
        // trade id in the row's own transaction; the arming takes no second snapshot.
        expect(readLpBaselineMock).toHaveBeenCalledTimes(1);
        const readArgs = readLpBaselineMock.mock.calls[0];
        expect(readArgs[2]).toBe(RESOLVED_PAIR);
        expect(readArgs[3]).toBeNull();
        expect(persistLpBaselineMock).toHaveBeenCalledTimes(1);
        expect(persistLpBaselineMock).toHaveBeenCalledWith(RESOLVED_TRADE_ID, BASELINE_READING);
        expect(snapshotLpBaselineMock).not.toHaveBeenCalled();

        // ARM #3: registerAntiRugPosition(ctx, dex, token, pair, tradeId, feeTier=null).
        expect(registerAntiRugPositionMock).toHaveBeenCalledTimes(1);
        const regArgs = registerAntiRugPositionMock.mock.calls[0];
        expect(regArgs[2]).toBe(TOKEN);
        expect(regArgs[3]).toBe(RESOLVED_PAIR);
        expect(regArgs[4]).toEqual({ kind: 'trade', tradeId: RESOLVED_TRADE_ID });
        expect(regArgs[5]).toBeNull();
    });

    it('(b) private-landed buy ARMS the same monitoring trio', async () => {
        // The private bundle lands on the first attempt: the strategy's broadcast
        // wait() RESOLVES (status 1) → sendTxWithRetry resolves → escalatePrivateBuy
        // returns { landed:true, txHash:H } → the private-landed branch
        // (executeDeliberateBuy :457) records + arms WITHOUT touching the no-double-buy
        // guard or the public buy.
        reconcileImpl = () => ({ outcome: 'not-landed' });
        balanceOfImpl = () => POST_BUY_BALANCE;

        const { executeDeliberateBuy } = await loadBotModules();
        await initForTest();
        const ctx = buildCtx() as unknown as Parameters<typeof executeDeliberateBuy>[0];
        // Make the broadcast wait RESOLVE so the private leg lands (landed:true).
        (ctx.wallet as unknown as { sendTransaction: ReturnType<typeof vi.fn> }).sendTransaction = vi.fn().mockResolvedValue({
            hash: BROADCAST_HASH_H,
            wait: vi.fn().mockResolvedValue({ status: 1, blockNumber: 18_000_055, hash: BROADCAST_HASH_H }),
        });
        // Phase 24 plan 24-05 (AUD-TX-020, OD-54, D-04): the native confirmation is checked against the
        // signed hash's receipt; the mined transaction's receipt is the same status-1 one the wait read.
        (ctx.httpProvider as unknown as { getTransactionReceipt: ReturnType<typeof vi.fn> }).getTransactionReceipt = vi
            .fn()
            .mockResolvedValue({ status: 1, blockNumber: 18_000_055, blockHash: '0x' + 'b1'.repeat(32), hash: BROADCAST_HASH_H });

        const result = await executeDeliberateBuy(ctx, TOKEN, AMOUNT_IN, V2_DEX as never);

        // No public buy; the private bundle landed.
        expect(swapFoTBuyMock).not.toHaveBeenCalled();
        expect(result).toBe(BROADCAST_HASH_H);

        // All three armed for the landed private position.
        expect(startExitMonitorMock).toHaveBeenCalledTimes(1);
        expect(startExitMonitorMock.mock.calls[0][5]).toEqual({ kind: 'trade', tradeId: RESOLVED_TRADE_ID });
        expect(persistLpBaselineMock).toHaveBeenCalledWith(RESOLVED_TRADE_ID, BASELINE_READING);
        expect(registerAntiRugPositionMock).toHaveBeenCalledTimes(1);
        expect(registerAntiRugPositionMock.mock.calls[0][3]).toBe(RESOLVED_PAIR);
    });

    it('(c) late-land included buy (no-double-buy guard reconciles included) ARMS the same monitoring trio', async () => {
        // The private leg does NOT land within its attempt budget (the passthrough
        // strategy's wait() rejects → escalatePrivateBuy returns landed:false +
        // surfaces lastSignedHash=H). The no-double-buy guard 2a then reconciles H and
        // gets 'included' (late land) → ABORT the public buy, record the real hash,
        // AND arm monitoring for the held position.
        reconcileImpl = (hash: string) =>
            hash === BROADCAST_HASH_H ? { outcome: 'included', hash: BROADCAST_HASH_H, receipt: { status: 1 } } : { outcome: 'not-landed' };
        // Late-land: the guard reconcile returns 'included' BEFORE the chain-truth
        // balanceOf guard, so the only balanceOf read is the post-record arming read.
        balanceOfImpl = () => POST_BUY_BALANCE;

        const { executeDeliberateBuy } = await loadBotModules();
        await initForTest();
        const ctx = buildCtx() as unknown as Parameters<typeof executeDeliberateBuy>[0];

        const result = await executeDeliberateBuy(ctx, TOKEN, AMOUNT_IN, V2_DEX as never);

        // Late-land → no public buy; the real reconciled hash recorded.
        expect(swapFoTBuyMock).not.toHaveBeenCalled();
        expect(result).toBe(BROADCAST_HASH_H);

        // All three armed for the late-landed position.
        expect(startExitMonitorMock).toHaveBeenCalledTimes(1);
        expect(persistLpBaselineMock).toHaveBeenCalledWith(RESOLVED_TRADE_ID, BASELINE_READING);
        expect(registerAntiRugPositionMock).toHaveBeenCalledTimes(1);
    });

    it('(d1) chain-truth ABORT (balanceOf delta != 0, no broadcast) ARMS NOTHING — no position was opened', async () => {
        reconcileImpl = () => ({ outcome: 'not-landed' });
        // WR-02 (21.3-06): the trip is the DELTA. The snapshot (call #1) sees 0; the
        // chain-truth check (call #2) sees 5M → THIS buy's tokens arrived (the private
        // buy DID land) → the guard ABORTS the public buy fail-closed. NO
        // recordDeliberateBuy on this branch.
        let balCalls = 0;
        balanceOfImpl = () => {
            balCalls += 1;
            return balCalls <= 1 ? 0n : 5_000_000n;
        };
        latestNonceValue = SUBMITTED_NONCE;

        const { executeDeliberateBuy } = await loadBotModules();
        await initForTest();
        const ctx = buildCtx() as unknown as Parameters<typeof executeDeliberateBuy>[0];

        const result = await executeDeliberateBuy(ctx, TOKEN, AMOUNT_IN, V2_DEX as never);

        expect(result).toBeNull();
        expect(swapFoTBuyMock).not.toHaveBeenCalled();
        // No position opened → arm NOTHING.
        expect(startExitMonitorMock).not.toHaveBeenCalled();
        expect(snapshotLpBaselineMock).not.toHaveBeenCalled();
        expect(persistLpBaselineMock).not.toHaveBeenCalled();
        expect(registerAntiRugPositionMock).not.toHaveBeenCalled();
        expect(insertTradeRun).not.toHaveBeenCalled();
    });

    it('(d2) inconclusive fail-closed (landed-not-ours) ARMS NOTHING', async () => {
        reconcileImpl = (hash: string) => (hash === BROADCAST_HASH_H ? { outcome: 'landed-not-ours' } : { outcome: 'not-landed' });
        balanceOfImpl = () => 0n;

        const { executeDeliberateBuy } = await loadBotModules();
        await initForTest();
        const ctx = buildCtx() as unknown as Parameters<typeof executeDeliberateBuy>[0];

        const result = await executeDeliberateBuy(ctx, TOKEN, AMOUNT_IN, V2_DEX as never);

        expect(result).toBeNull();
        expect(swapFoTBuyMock).not.toHaveBeenCalled();
        expect(startExitMonitorMock).not.toHaveBeenCalled();
        expect(snapshotLpBaselineMock).not.toHaveBeenCalled();
        expect(persistLpBaselineMock).not.toHaveBeenCalled();
        expect(registerAntiRugPositionMock).not.toHaveBeenCalled();
    });

    it('(e) anti-rug baseline failure (snapshotLpBaseline throws) STILL arms the exit monitor + logs antirug.baseline-snapshot-failed', async () => {
        reconcileImpl = () => ({ outcome: 'not-landed' });
        publicBranchBalanceSequence();
        latestNonceValue = SUBMITTED_NONCE;
        // The baseline read before the row fails, and so does the arming's own snapshot — the exit
        // monitor must NOT be lost (plan 24-10 Task 5: the row is written without a baseline).
        readLpBaselineImpl = async () => {
            throw new Error('reserves RPC failed');
        };
        snapshotLpBaselineImpl = async () => {
            throw new Error('reserves RPC failed');
        };

        const { executeDeliberateBuy } = await loadBotModules();
        await initForTest();
        const ctx = buildCtx() as unknown as Parameters<typeof executeDeliberateBuy>[0];

        const result = await executeDeliberateBuy(ctx, TOKEN, AMOUNT_IN, V2_DEX as never);

        // The public buy still landed + recorded.
        expect(swapFoTBuyMock).toHaveBeenCalledTimes(1);
        expect(result).toBe('0xpublicbuyhash');

        // Exit monitor STILL armed (awaited BEFORE the snapshot/register try/catch).
        expect(startExitMonitorMock).toHaveBeenCalledTimes(1);
        // snapshot was attempted (and threw) → register was SKIPPED by the catch; nothing was stored.
        expect(snapshotLpBaselineMock).toHaveBeenCalledTimes(1);
        expect(persistLpBaselineMock).not.toHaveBeenCalled();
        expect(registerAntiRugPositionMock).not.toHaveBeenCalled();
        // The documented baseline-failed error log fired.
        const loggedFailed = (ctx.log.error as ReturnType<typeof vi.fn>).mock.calls.some((c: unknown[]) => {
            const payload = c[0] as { op?: string } | undefined;
            return payload?.op === 'antirug.baseline-snapshot-failed';
        });
        expect(loggedFailed).toBe(true);
    });
});
