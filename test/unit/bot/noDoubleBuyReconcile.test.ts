// test/unit/bot/noDoubleBuyReconcile.test.ts
// Phase 21.3 / Plan 21.3-03 — STOP-THE-LINE-05-C: the no-double-BUY guard (the
// highest-stakes inversion of the 21.2 no-double-sell — a double-BUY spends real
// ETH twice for one intent, UNrecoverable).
//
// REAL-PATH / NO-PHANTOM DISCIPLINE (the CR-02 cardinal lesson, mirrored from
// test/unit/exitEngine/noDoubleSellReconcile.test.ts): the guard MUST reconcile the
// hash the strategy ACTUALLY broadcast (BroadcastHandle.signedTxHash), never a
// locally pre-signed phantom. So this test exercises the REAL chain:
//   REAL escalatePrivateBuy -> REAL sendTxWithRetry -> REAL passthrough MevStrategy
//   (which broadcasts via wallet.sendTransaction and returns hash H via the
//   BroadcastHandle) -> REAL submitWithReconciliation.
// We spy ONLY reconcileInclusion (to READ the probed hash and CONTROL the outcome)
// plus the external boundaries (DB / notifier / the preflight affordability gate /
// the relay HTTP — there is none on passthrough). We assert HASH EQUALITY: the hash
// the guard reconciles EQUALS the broadcast hash H.
//
// The 5 outcomes (acceptance):
//   included                       -> 0 public buys (record the real hash)
//   landed-not-ours / inconclusive -> 0 public buys (fail-closed)
//   not-landed + balanceOf != 0    -> 0 public buys (chain-truth abort)
//   not-landed + nonce-consumed    -> 0 public buys (chain-truth abort)
//   not-landed + clean             -> exactly 1 public buy

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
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
// External-boundary mocks ONLY. We do NOT mock txManager (escalatePrivateBuy /
// sendTxWithRetry are REAL), nor the MEV strategy, nor submitWithReconciliation.
// reconcileInclusion is the ONE thing we spy.
// -----------------------------------------------------------------------------

const insertTradeRun = vi.fn();
const updateTradeStatusRun = vi.fn();
const recordSnipeMock = vi.fn();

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
        also?.(1);
        return 1;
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
        also?.(1);
        return 1;
    },
    getPauseState: { get: () => ({ paused: 0 }) },
    setPauseState: { run: vi.fn() },
    forceWalCheckpoint: vi.fn(),
    getResumeExitMonitorTrades: { all: vi.fn().mockReturnValue([]) },
    getResumeAntiRugTrades: { all: vi.fn().mockReturnValue([]) },
}));

// Plan 24-10 Task 5 (AUD-BUY-020, OD-27, D-12, D-66): a landed deliberate buy now links by the id its own
// trades insert returns, so it always reaches the arming (before, this file's getTradeIdForPendingToken stub
// found no row and the arming was skipped with 'Could not find trade ID'). The arming is not this file's
// subject (test/unit/bot/deliberateBuyArmMonitoring.test.ts covers it), so its steps are inert stubs here.
vi.mock('../../../src/exit/exitEngine.ts', async () => {
    const actual = await vi.importActual<typeof import('../../../src/exit/exitEngine.ts')>('../../../src/exit/exitEngine.ts');
    return { ...actual, startExitMonitor: async () => undefined };
});
vi.mock('../../../src/anti-rug/lpBaseline.ts', () => ({
    snapshotLpBaseline: async () => undefined,
    readLpBaseline: async () => ({ poolType: 'v2', pairOrPoolAddress: 'pair', snapshotBlock: 1 }),
    persistLpBaseline: () => undefined,
    loadLpBaseline: () => null,
    clearLpBaseline: () => undefined,
}));
vi.mock('../../../src/anti-rug/detector.ts', () => ({
    registerAntiRugPosition: async () => undefined,
    startChainAntiRugListener: async () => undefined,
    stopAntiRugHttpPollers: () => undefined,
}));
vi.mock('../../../src/anti-rug/registry.ts', () => ({
    // 25-REVIEW PRE-C1: every name src/bot.ts imports, as an empty registry answers (register is mocked).
    unregisterAntiRugPosition: () => undefined,
    getRegisteredPositions: () => [],
    rebindAntiRugPosition: () => false,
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

// The mode-aware affordability gate — REAL gate logic is plan 02's concern (its own
// tests). Here we mock it to PASS so the deliberate path proceeds; the mode-threading
// is asserted via the mock's recorded call args.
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

// The ONE spy: reconcileInclusion. Records every (hash, nonce) and returns a
// controllable outcome. The strategy's internal reconcile uses it (must return
// 'not-landed' so the private leg does NOT land); the guard uses it on
// priv.lastSignedHash (the hash we assert HASH EQUALITY on).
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
// ethers Contract mock — the router (getAmountsOut + the public FoT buy) and the
// token (balanceOf). The private leg's tx is built via router.interface.encode and
// broadcast by the passthrough strategy via ctx.wallet.sendTransaction -> H.
// -----------------------------------------------------------------------------

let tokenBalance: bigint = 0n;
// WR-02 (21.3-06): the guard compares a balanceOf DELTA (tokens received by THIS
// buy), not an absolute balanceOf==0. balanceOfImpl lets a test return a different
// value across successive calls (the top-of-function snapshot vs the chain-truth
// check vs the post-buy record) so the delta can be exercised. Defaults to the
// static tokenBalance so existing tests are unchanged.
let balanceOfImpl: (() => bigint) | null = null;
const balanceOfMock = vi.fn(() => Promise.resolve(balanceOfImpl ? balanceOfImpl() : tokenBalance));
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

vi.mock('ethers', async () => {
    const actual = await vi.importActual<typeof import('ethers')>('ethers');
    function MockContract(this: Record<string, unknown>) {
        this.balanceOf = balanceOfMock;
        this.getAmountsOut = getAmountsOutMock;
        this.swapExactETHForTokensSupportingFeeOnTransferTokens = swapFoTBuyMock;
        this.interface = {
            encodeFunctionData: () => '0xdeadbeef',
        };
    }
    return { ...actual, Contract: MockContract };
});

// -----------------------------------------------------------------------------
// Fixtures — the BROADCAST hash H the passthrough strategy returns from
// wallet.sendTransaction. The guard must reconcile THIS, not a throwaway.
// -----------------------------------------------------------------------------

const WALLET = '0x1111111111111111111111111111111111111111';
const TOKEN = '0x12970E6868f88f6557B76120662c1B3E50A646bf'; // LADYS mainnet
const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
const BROADCAST_HASH_H = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb0001';
const SUBMITTED_NONCE = 7;
const AMOUNT_IN = 10_000_000_000_000_000n; // 0.01 ETH

let latestNonceValue = SUBMITTED_NONCE;

function makeWallet() {
    return {
        address: WALLET,
        // The passthrough strategy broadcasts via sendTransaction and returns
        // tx.hash. This is the REAL broadcast hash H. tx.wait(3) rejects ->
        // nativeConfirmed:false -> the strategy reconciles (our mocked
        // reconcileInclusion -> not-landed by default).
        sendTransaction: vi.fn().mockResolvedValue({
            hash: BROADCAST_HASH_H,
            wait: vi.fn().mockRejectedValue(new Error('wait timeout — defer to reconcile')),
        }),
        // populateTransaction is used by the deliberate private tx builder.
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
            getBalance: vi.fn().mockResolvedValue(10_000_000_000_000_000_000n), // 10 ETH
            call: withL1FeeOracle(async () => '0x'), // simulate-before-submit passes; plan 24-12 (AUD-TX-021): the Base L1-fee read answers 0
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

afterEach(() => {
    for (const [k, v] of Object.entries(SAVED_ENV)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }
});

beforeEach(async () => {
    vi.resetModules();
    process.env.MEV_CONFIRM_WINDOW_MS = '20';
    process.env.MEV_CONFIRM_POLL_MS = '5';
    process.env.DELIBERATE_BUY_PRIVATE_ATTEMPTS = '1'; // 1 quick private attempt → fast

    insertTradeRun.mockReset();
    updateTradeStatusRun.mockReset();
    recordSnipeMock.mockReset();
    sendCtxAlertMock.mockReset().mockResolvedValue(undefined); // the real sendCtxAlert returns a promise (24-16: approve-at-buy's contained failure alerts through it)
    checkEntryExitAffordabilityMock.mockReset().mockResolvedValue({ passed: true, reason: '', details: {} });
    reconcileInclusionMock.mockClear();
    reconcileCalls.length = 0;
    reconcileImpl = () => ({ outcome: 'not-landed' });

    swapFoTBuyMock.mockReset().mockResolvedValue({
        hash: '0xpublicbuyhash',
        wait: vi.fn().mockResolvedValue({ status: 1, blockNumber: 18_000_123 }),
    });
    getAmountsOutMock.mockReset().mockResolvedValue([0n, 1_000_000_000_000_000_000n]);

    balanceOfMock.mockClear();
    balanceOfImpl = null;
    tokenBalance = 0n;
    latestNonceValue = SUBMITTED_NONCE;
});

// -----------------------------------------------------------------------------
// Tests
// -----------------------------------------------------------------------------

// Whichever test runs first pays for the first import of src/bot, which takes about 5 s under a
// full parallel run. The unit project's default limit is 5 s (found by 22-15).
describe('Phase 21.3 — no-double-buy guard (STOP-THE-LINE-05-C) [REAL-PATH]', { timeout: 30_000 }, () => {
    it('REAL-PATH: the guard reconciles the hash the strategy ACTUALLY broadcast (BroadcastHandle.signedTxHash) — HASH EQUALITY, never a pre-signed phantom', async () => {
        // not-landed everywhere → the private leg surfaces lastSignedHash = H and the
        // guard 2a reconciles it. balanceOf 0 + nonce unconsumed → the public buy
        // would proceed, but we only assert the probed-hash equality here.
        const { executeDeliberateBuy } = await loadBotModules();
        await initForTest();
        const ctx = buildCtx() as unknown as Parameters<typeof executeDeliberateBuy>[0];

        await executeDeliberateBuy(ctx, TOKEN, AMOUNT_IN, V2_DEX as never);

        expect(reconcileCalls.length).toBeGreaterThan(0);
        const probedHashes = reconcileCalls.map((c) => c.hash);
        // CRITICAL: H appears as a probed hash (the guard reconciled the broadcast hash).
        expect(probedHashes).toContain(BROADCAST_HASH_H);
        // The guard probe (the LAST reconcile call, after the private leg surfaced
        // lastSignedHash) reconciles H + the submitted nonce specifically.
        const guardProbe = reconcileCalls[reconcileCalls.length - 1];
        expect(guardProbe.hash).toBe(BROADCAST_HASH_H);
        expect(guardProbe.nonce).toBe(SUBMITTED_NONCE);
    });

    it('reconcile outcome included -> ABORT the public buy (private landed late), record the real hash', async () => {
        reconcileImpl = (hash: string) =>
            hash === BROADCAST_HASH_H ? { outcome: 'included', hash: BROADCAST_HASH_H, receipt: { status: 1 } } : { outcome: 'not-landed' };

        const { executeDeliberateBuy } = await loadBotModules();
        await initForTest();
        const ctx = buildCtx() as unknown as Parameters<typeof executeDeliberateBuy>[0];

        const result = await executeDeliberateBuy(ctx, TOKEN, AMOUNT_IN, V2_DEX as never);

        // included → 0 public buys; the real reconciled hash is recorded + returned.
        expect(swapFoTBuyMock).not.toHaveBeenCalled();
        expect(result).toBe(BROADCAST_HASH_H);
        expect(insertTradeRun).toHaveBeenCalledTimes(1);
        expect(insertTradeRun.mock.calls[0][0].txHash).toBe(BROADCAST_HASH_H);
    });

    it('reconcile outcome landed-not-ours -> FAIL-CLOSED, do NOT broadcast the public buy', async () => {
        reconcileImpl = (hash: string) => (hash === BROADCAST_HASH_H ? { outcome: 'landed-not-ours' } : { outcome: 'not-landed' });
        // Even though balanceOf would be 0, the inconclusive reconcile fails closed FIRST.
        tokenBalance = 0n;

        const { executeDeliberateBuy } = await loadBotModules();
        await initForTest();
        const ctx = buildCtx() as unknown as Parameters<typeof executeDeliberateBuy>[0];

        const result = await executeDeliberateBuy(ctx, TOKEN, AMOUNT_IN, V2_DEX as never);

        expect(swapFoTBuyMock).not.toHaveBeenCalled();
        expect(result).toBeNull();
        expect(insertTradeRun).not.toHaveBeenCalled();
    });

    it('reconcile outcome reverted -> FAIL-CLOSED, do NOT broadcast the public buy', async () => {
        reconcileImpl = (hash: string) => (hash === BROADCAST_HASH_H ? { outcome: 'reverted', receipt: { status: 0 } } : { outcome: 'not-landed' });

        const { executeDeliberateBuy } = await loadBotModules();
        await initForTest();
        const ctx = buildCtx() as unknown as Parameters<typeof executeDeliberateBuy>[0];

        const result = await executeDeliberateBuy(ctx, TOKEN, AMOUNT_IN, V2_DEX as never);

        expect(swapFoTBuyMock).not.toHaveBeenCalled();
        expect(result).toBeNull();
    });

    it('not-landed + THIS buy received tokens (balanceOf delta != 0) -> ABORT (stricter than the sell guard: the private buy landed)', async () => {
        reconcileImpl = () => ({ outcome: 'not-landed' });
        // WR-02 (21.3-06): the trip is the DELTA, not the absolute balance. The
        // snapshot (call #1) sees 0; the chain-truth check (call #2) sees 5M → the
        // private buy's tokens arrived → ABORT. (Pre-WR-02 this asserted on an
        // absolute non-zero balance; the delta form is the precise signal.)
        let balCalls = 0;
        balanceOfImpl = () => {
            balCalls += 1;
            return balCalls <= 1 ? 0n : 5_000_000n;
        };
        latestNonceValue = SUBMITTED_NONCE; // nonce NOT consumed (so the delta is the trip)

        const { executeDeliberateBuy } = await loadBotModules();
        await initForTest();
        const ctx = buildCtx() as unknown as Parameters<typeof executeDeliberateBuy>[0];

        const result = await executeDeliberateBuy(ctx, TOKEN, AMOUNT_IN, V2_DEX as never);

        expect(swapFoTBuyMock).not.toHaveBeenCalled();
        expect(result).toBeNull();
    });

    it('not-landed + nonce consumed -> ABORT (stricter than the sell guard: a same-nonce tx landed)', async () => {
        reconcileImpl = () => ({ outcome: 'not-landed' });
        tokenBalance = 0n; // balance clean...

        const { executeDeliberateBuy } = await loadBotModules();
        await initForTest();
        const ctx = buildCtx() as unknown as Parameters<typeof executeDeliberateBuy>[0];
        // The strategy submits at SUBMITTED_NONCE; AFTER the private submit a
        // same-nonce tx lands → the guard's chain-truth getTransactionCount('latest')
        // reports an ADVANCED nonce. Return SUBMITTED_NONCE for the strategy's submit
        // probe(s), then SUBMITTED_NONCE+1 for the guard's chain-truth check.
        let nonceCalls = 0;
        (ctx.httpProvider.getTransactionCount as ReturnType<typeof vi.fn>).mockImplementation(async () => {
            nonceCalls += 1;
            return nonceCalls <= 1 ? SUBMITTED_NONCE : SUBMITTED_NONCE + 1;
        });

        const result = await executeDeliberateBuy(ctx, TOKEN, AMOUNT_IN, V2_DEX as never);

        expect(swapFoTBuyMock).not.toHaveBeenCalled();
        expect(result).toBeNull();
    });

    it('not-landed + balanceOf == 0 + nonce NOT consumed -> the public buy is broadcast exactly ONCE', async () => {
        reconcileImpl = () => ({ outcome: 'not-landed' });
        tokenBalance = 0n;
        latestNonceValue = SUBMITTED_NONCE; // clean — nonce not consumed

        const { executeDeliberateBuy } = await loadBotModules();
        await initForTest();
        const ctx = buildCtx() as unknown as Parameters<typeof executeDeliberateBuy>[0];

        const result = await executeDeliberateBuy(ctx, TOKEN, AMOUNT_IN, V2_DEX as never);

        // Exactly one public FoT buy; the real public hash is recorded + returned.
        expect(swapFoTBuyMock).toHaveBeenCalledTimes(1);
        expect(result).toBe('0xpublicbuyhash');
        expect(insertTradeRun).toHaveBeenCalledTimes(1);
        expect(insertTradeRun.mock.calls[0][0].txHash).toBe('0xpublicbuyhash');
        // The public FoT buy sends ETH value and NO approve (a buy spends ETH).
        const swapArgs = swapFoTBuyMock.mock.calls[0];
        const overrides = swapArgs[swapArgs.length - 1];
        expect(overrides.value).toBe(AMOUNT_IN);
    });

    it('the deliberate path requests mode=deliberate on the affordability gate (D-BUY-AFFORDABILITY-EXTEND)', async () => {
        reconcileImpl = () => ({ outcome: 'not-landed' });
        tokenBalance = 0n;
        latestNonceValue = SUBMITTED_NONCE;

        const { executeDeliberateBuy } = await loadBotModules();
        await initForTest();
        const ctx = buildCtx() as unknown as Parameters<typeof executeDeliberateBuy>[0];

        await executeDeliberateBuy(ctx, TOKEN, AMOUNT_IN, V2_DEX as never);

        // checkEntryExitAffordability(chain, mode) — the 2nd arg is 'deliberate'.
        expect(checkEntryExitAffordabilityMock).toHaveBeenCalled();
        expect(checkEntryExitAffordabilityMock.mock.calls[0][1]).toBe('deliberate');
    });
});

// =============================================================================
// WR-02 (21.3-06) — the chain-truth check compares a balanceOf DELTA (tokens
// received by THIS buy), not an absolute balanceOf==0. An already-held token no
// longer permanently blocks the public fallback when the nonce proves the private
// buy did not land — while still fail-closed on any received tokens / consumed nonce.
// =============================================================================
describe('Phase 21.3-06 — WR-02: chain-truth uses a balanceOf DELTA (already-held token) [REAL-PATH]', () => {
    it('an already-held token (heldBefore != 0) with the private NOT landing (delta 0, nonce unconsumed) ALLOWS the public fallback', async () => {
        reconcileImpl = () => ({ outcome: 'not-landed' });
        latestNonceValue = SUBMITTED_NONCE; // nonce NOT consumed
        // balanceOf returns the SAME non-zero held value at the top snapshot AND the
        // chain-truth check → delta == 0 → no tokens received by THIS buy. (The
        // post-buy record call also returns this; the value is just the monitor input.)
        const HELD_BEFORE = 5_000_000n;
        balanceOfImpl = () => HELD_BEFORE;

        const { executeDeliberateBuy } = await loadBotModules();
        await initForTest();
        const ctx = buildCtx() as unknown as Parameters<typeof executeDeliberateBuy>[0];

        const result = await executeDeliberateBuy(ctx, TOKEN, AMOUNT_IN, V2_DEX as never);

        // WR-02: delta 0 + nonce unconsumed → the public fallback IS allowed. Against
        // pre-fix absolute-balanceOf this aborts (heldBalance != 0n) — RED.
        expect(swapFoTBuyMock).toHaveBeenCalledTimes(1);
        expect(result).toBe('0xpublicbuyhash');
    });

    it('THIS buy received tokens (delta != 0) STILL ABORTS fail-closed (the private buy landed)', async () => {
        reconcileImpl = () => ({ outcome: 'not-landed' });
        latestNonceValue = SUBMITTED_NONCE; // nonce clean — the DELTA is the trip
        // Snapshot (call #1) sees the pre-buy held amount; the chain-truth check
        // (call #2) sees MORE → delta > 0 → tokens arrived from THIS buy → ABORT.
        const HELD_BEFORE = 5_000_000n;
        const HELD_AFTER = 9_000_000n; // delta = 4_000_000 (this buy's tokens)
        let calls = 0;
        balanceOfImpl = () => {
            calls += 1;
            return calls <= 1 ? HELD_BEFORE : HELD_AFTER;
        };

        const { executeDeliberateBuy } = await loadBotModules();
        await initForTest();
        const ctx = buildCtx() as unknown as Parameters<typeof executeDeliberateBuy>[0];

        const result = await executeDeliberateBuy(ctx, TOKEN, AMOUNT_IN, V2_DEX as never);

        expect(swapFoTBuyMock).not.toHaveBeenCalled();
        expect(result).toBeNull();
    });

    it('delta 0 BUT nonce consumed STILL ABORTS fail-closed (a same-nonce tx landed)', async () => {
        reconcileImpl = () => ({ outcome: 'not-landed' });
        const HELD_BEFORE = 5_000_000n;
        balanceOfImpl = () => HELD_BEFORE; // delta 0...
        // ...but the nonce advances after the private submit → consumed → ABORT.
        let nonceCalls = 0;
        // Override getTransactionCount: strategy probe(s) see SUBMITTED_NONCE; the
        // guard's chain-truth check sees SUBMITTED_NONCE+1.
        // (buildCtx wires getTransactionCount to latestNonceValue by default.)

        const { executeDeliberateBuy } = await loadBotModules();
        await initForTest();
        const ctx = buildCtx() as unknown as Parameters<typeof executeDeliberateBuy>[0];
        (ctx.httpProvider.getTransactionCount as ReturnType<typeof vi.fn>).mockImplementation(async () => {
            nonceCalls += 1;
            return nonceCalls <= 1 ? SUBMITTED_NONCE : SUBMITTED_NONCE + 1;
        });

        const result = await executeDeliberateBuy(ctx, TOKEN, AMOUNT_IN, V2_DEX as never);

        expect(swapFoTBuyMock).not.toHaveBeenCalled();
        expect(result).toBeNull();
    });
});

// =============================================================================
// WR-03 (21.3-06) — the public deliberate-buy getAmountsOut quote is guarded
// (try/catch + length check): a revert / short array fails CLOSED with a
// structured op:'buy.fallback.quote-failed' alert, never an uncaught crash.
// =============================================================================
describe('Phase 21.3-06 — WR-03: guarded public getAmountsOut quote [REAL-PATH]', () => {
    it('a public getAmountsOut that THROWS fails closed: op:buy.fallback.quote-failed, NO swap, returns null', async () => {
        reconcileImpl = () => ({ outcome: 'not-landed' });
        tokenBalance = 0n;
        latestNonceValue = SUBMITTED_NONCE;
        // The PRIVATE quote (call #1) succeeds so the private leg builds; the PUBLIC
        // quote (call #2, in the public fallback) throws.
        let quoteCalls = 0;
        getAmountsOutMock.mockReset().mockImplementation(async () => {
            quoteCalls += 1;
            if (quoteCalls <= 1) return [0n, 1_000_000_000_000_000_000n];
            throw new Error('pair removed mid-flight (getAmountsOut reverted)');
        });

        const { executeDeliberateBuy } = await loadBotModules();
        await initForTest();
        const ctx = buildCtx() as unknown as Parameters<typeof executeDeliberateBuy>[0];

        const result = await executeDeliberateBuy(ctx, TOKEN, AMOUNT_IN, V2_DEX as never);

        // Fail-closed: no uncaught throw, no swap, returns null.
        expect(swapFoTBuyMock).not.toHaveBeenCalled();
        expect(result).toBeNull();
        // A structured quote-failed alert fired.
        const alertMsgs = sendCtxAlertMock.mock.calls.map((c) => String(c[1] ?? ''));
        expect(alertMsgs.some((m) => /quote/i.test(m))).toBe(true);
    });

    it('a public getAmountsOut that returns a SHORT array (length < 2) fails closed (no swap, returns null)', async () => {
        reconcileImpl = () => ({ outcome: 'not-landed' });
        tokenBalance = 0n;
        latestNonceValue = SUBMITTED_NONCE;
        let quoteCalls = 0;
        getAmountsOutMock.mockReset().mockImplementation(async () => {
            quoteCalls += 1;
            if (quoteCalls <= 1) return [0n, 1_000_000_000_000_000_000n];
            return [0n]; // malformed short array → amountsOut[1] undefined
        });

        const { executeDeliberateBuy } = await loadBotModules();
        await initForTest();
        const ctx = buildCtx() as unknown as Parameters<typeof executeDeliberateBuy>[0];

        const result = await executeDeliberateBuy(ctx, TOKEN, AMOUNT_IN, V2_DEX as never);

        expect(swapFoTBuyMock).not.toHaveBeenCalled();
        expect(result).toBeNull();
    });
});
