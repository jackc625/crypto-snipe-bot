// test/unit/exitEngine/exitInclusionLadder.test.ts
// Phase 21.2 Plan 21.2-06 / Task 1 — the Finding A inclusion ladder inside
// `executeFullSell` (D-EXIT-INCLUSION + D-FALLBACK-TRIGGER + D-FALLBACK-NO-DOUBLE-SELL).
//
// The exit now: (1) escalates the sell PRIVATELY with the independent sell-leg
// ceiling (reason-aware attempt counts: anti-rug → 0-1 quick attempts; routine →
// N=2); (2) if not included, runs the no-double-sell guard — reconcileInclusion on
// the last private attempt ABORTS the public fallback if the private bundle landed
// late (the LADYS / STOP-THE-LINE-02 false-negative class), then re-fetches
// balanceOf and sells ONLY what is still held (abort if 0); (3) submits a direct
// public-mempool sell via swapExactTokensForETHSupportingFeeOnTransferTokens
// (fee-on-transfer-safe) with reason-aware slippage. Every submit (private
// escalation + public fallback + approval) routes through withNonceLock.
//
// Mock harness modeled on test/unit/exitEngine/antiRugReason.test.ts (the
// exitEngine mock harness) + test/unit/mevStrategies/inclusionReconciliation.test.ts
// (the reconcileInclusion mock harness). The private-escalation path and the public
// fallback router are mocked so the ladder's CONTROL FLOW (when it goes public, when
// it aborts) is the observable, not the real MEV submit / on-chain swap.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// -----------------------------------------------------------------------------
// Mocks
// -----------------------------------------------------------------------------

const insertTradeRun = vi.fn();
const updateTradeStatusRun = vi.fn();
const deleteExitStateRun = vi.fn();
// Phase 21.2-07 (Finding D balance-truth catch): executeFullSell now re-fetches
// balanceOf on BOTH the success path and the catch, and on a still-held result
// persists exit_failed_held via markExitFailedHeld. getExitState supplies the
// dust threshold's original_token_amount. These ladder tests model a SUCCESSFUL
// public sell (post-sell balance drops to 0 → genuine close), so markExitFailedHeld
// should not normally fire — but it must be present in the mock so the catch /
// dust read never throws on a missing export.
const markExitFailedHeldRun = vi.fn();

// Plan 24-12 Task 12 (AUD-EXIT-009, OD-54, D-04, D-05): the exit approvals and the public fallback sell settle
// through the bounded settle helper; this file's stub sends are modelled by their stub wait(), exactly what
// the old `await tx.wait()` read (test/helpers/exitSettleStub.ts). Every other settle is the real helper.
vi.mock('../../../src/submission/txSettle.ts', async () => {
    const actual = await vi.importActual<typeof import('../../../src/submission/txSettle.ts')>('../../../src/submission/txSettle.ts');
    const { exitSettleStub } = await import('../../helpers/exitSettleStub.ts');
    return { ...actual, settleUnderLock: exitSettleStub(actual.settleUnderLock as unknown as (...a: unknown[]) => Promise<unknown>) };
});

vi.mock('../../../src/infra/db/index.ts', () => ({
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
    updateTradeStatus: { run: updateTradeStatusRun },
    upsertExitState: { run: vi.fn() },
    // A row with a modest original so the dust threshold is well below the test
    // balances; the post-sell re-fetch returning 0 reads as a genuine close.
    getExitState: {
        get: () => ({
            trade_id: 1,
            entry_price: 1,
            high_water_mark: 1,
            trailing_activated: 0,
            partial_tiers_completed: '[]',
            original_token_amount: '1000000',
            urgency_start_ts: Date.now(),
            volatility_samples: '[1]',
            exit_failure_count: 0,
            exit_status: null,
        }),
    },
    deleteExitState: { run: deleteExitStateRun },
    markExitFailedHeld: { run: markExitFailedHeldRun },
    // Plan 24-27 (AUD-EXIT-036, AUD-EXIT-043): the db statements the exit engine added.
    resetExitFailures: { run: vi.fn() },
    deleteClosedTradeExitStates: vi.fn(() => []),
    getTradeIdForPendingToken: { get: vi.fn() },
}));

vi.mock('../../../src/infra/logger.ts', () => ({
    logger: {
        child: () => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }),
    },
}));

// Plan 27-17 (OD-63): the legacy CONFIG module is gone. Its mock here also kept the boot's settings
// validation from running; the validation module is mocked instead, so that still holds.
vi.mock('../../../src/config/requiredEnv.ts', () => ({ validateEnvVars: () => {} }));

const clearAllTimersForTokenMock = vi.fn();
const tryAcquireSellLockMock = vi.fn();
const releaseSellLockMock = vi.fn();
vi.mock('../../../src/infra/concurrency/exitManager.ts', () => ({
    // Phase 24 plan 24-05 (AUD-EXIT-014): the same-token anti-rug upgrade (no routine exit to upgrade here).
    requestAntiRugUpgrade: () => null,
    markAntiRugAttempt: () => {},
    tryAcquireSellLock: tryAcquireSellLockMock,
    releaseSellLock: releaseSellLockMock,
    clearAllTimersForToken: clearAllTimersForTokenMock,
    registerExitMonitor: vi.fn(),
    // Phase 21.2-07: the timer stays armed (these ladder positions close
    // genuinely) so the re-arm never fires here.
    hasExitMonitorTimer: vi.fn().mockReturnValue(true),
    tryEnqueuePosition: vi.fn().mockReturnValue(true),
    releasePositionQueue: vi.fn(),
}));

const sendCtxAlertMock = vi.fn();
vi.mock('../../../src/infra/notifier.ts', () => ({
    sendCtxAlert: sendCtxAlertMock,
}));

// The private-escalation path. The ladder calls escalatePrivateSell for the
// PRIVATE leg; it returns whether the bundle landed, and (when not) the last
// attempt's signed-tx hash + submitted nonce for the no-double-sell guard. The
// default is "not landed" so the ladder proceeds to the guard + public fallback.
// `escalatePrivateSell`'s `attempts` arg (slot 3) is asserted for reason-aware
// attempt counts (Test 4). sendTxWithRetry is also mocked (the public fallback
// does NOT use it, but exitEngine imports it).
const sendTxWithRetryMock = vi.fn();
const escalatePrivateSellMock = vi.fn();
vi.mock('../../../src/submission/txManager.ts', () => ({
    sendTxWithRetry: sendTxWithRetryMock,
    escalatePrivateSell: escalatePrivateSellMock,
}));

const decodeReceiptMock = vi.fn();
vi.mock('../../../src/submission/receiptDecoder.ts', () => ({
    decodeReceipt: decodeReceiptMock,
}));

const unregisterAntiRugPositionMock = vi.fn();
vi.mock('../../../src/anti-rug/registry.ts', () => ({
    unregisterAntiRugPosition: unregisterAntiRugPositionMock,
}));

// The no-double-sell guard probe. Default 'not-landed' so the ladder proceeds to
// the public fallback; Test 1 overrides it to 'included' to assert the ABORT.
const reconcileInclusionMock = vi.fn();
vi.mock('../../../src/submission/mev/reconciliation.ts', async () => {
    const actual = await vi.importActual<typeof import('../../../src/submission/mev/reconciliation.ts')>('../../../src/submission/mev/reconciliation.ts');
    return {
        ...actual,
        reconcileInclusion: reconcileInclusionMock,
    };
});

// withNonceLock: pass-through wrapper that RECORDS its wallet-address key so the
// nonce-wrapping assertions can verify the public swap + approval each ran inside
// withNonceLock(ctx.wallet.address, ...).
const withNonceLockCalls: string[] = [];
let nonceLockDepth = 0;
vi.mock('../../../src/infra/concurrency/nonceAuthority.ts', () => ({
    // Phase 24 plan 24-05 (AUD-EXIT-014): every exit run creates a nonce-lock ticket.
    createNonceLockTicket: () => ({ promoted: false, promote: () => {}, finish: () => {} }),
    // Plan 24-12 Task 10 (D-57): every exit acquisition body reads its takeover grant through the lock
    // scope first; this mocked lock's scope never holds a grant (the path these cases test).
    // Plan 24-16 Task 4 (AUD-EXIT-004): inside the mocked withNonceLock there is a scope, so the private
    // exit-time approval (approvePrivatelyLocked, which asserts the lock is held) can sign; outside it
    // there is none (was: null everywhere, before the approval asserted its lock).
    currentNonceLockScope: () => (nonceLockDepth > 0 ? { takeoverGrant: () => null } : null),
    withNonceLock: vi.fn(async (_chain: string, addr: string, op: () => Promise<unknown>) => {
        withNonceLockCalls.push(addr);
        nonceLockDepth++;
        try {
            return await op();
        } finally {
            nonceLockDepth--;
        }
    }),
}));

// Mock ethers Contract. balanceOf is controllable (drives sell-only-held +
// abort-on-zero); the V2 router methods (getAmountsOut +
// swapExactTokensForETHSupportingFeeOnTransferTokens) are observable so the
// public-fallback assertions can read amountIn / minOut. allowance returns 0 so
// the approval path fires (and is nonce-wrapped).
let balanceSequence: bigint[] = [];
let balanceCallCount = 0;
const swapFeeOnTransferMock = vi.fn();
const approveMock = vi.fn();
// Plan 24-16 Task 5 (AUD-EXIT-024): the token's current allowance (0 unless a case sets it).
let allowanceValue = 0n;
const getAmountsOutMock = vi.fn();

function nextBalance(): bigint {
    // Return the value at the current index, holding the last value for any
    // further calls (so the private leg's read and the guard re-fetch can differ).
    const idx = Math.min(balanceCallCount, balanceSequence.length - 1);
    balanceCallCount++;
    return balanceSequence[idx] ?? 0n;
}

vi.mock('ethers', async () => {
    const actual = await vi.importActual<typeof import('ethers')>('ethers');
    function MockContract(this: Record<string, unknown>) {
        this.balanceOf = () => Promise.resolve(nextBalance());
        this.allowance = () => Promise.resolve(allowanceValue);
        // Phase 27 OD-91 (AUD-TX-071): the fallback's own approval takes the same steps as its swap (below).
        this.approve = Object.assign((...a: unknown[]) => approveMock(...a), {
            populateTransaction: async (...a: unknown[]) => ({ to: '0x2222222222222222222222222222222222222222', data: '0x', approveArgs: a }),
        });
        this.getAmountsOut = getAmountsOutMock;
        // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): the public fallback populates its swap, signs it, reports
        // the hash to its exit attempt and then broadcasts it (the wallet's own sendTransaction steps); the
        // populated request carries the call's arguments to the wallet stub, whose broadcast calls the mock.
        this.swapExactTokensForETHSupportingFeeOnTransferTokens = Object.assign((...a: unknown[]) => swapFeeOnTransferMock(...a), {
            populateTransaction: async (...a: unknown[]) => ({ to: '0x2222222222222222222222222222222222222222', data: '0x', swapArgs: a }),
        });
        this.interface = { encodeFunctionData: () => '0xdeadbeef' };
    }
    return { ...actual, Contract: MockContract };
});

// -----------------------------------------------------------------------------
// Fixtures
// -----------------------------------------------------------------------------

const WALLET = '0x1111111111111111111111111111111111111111';

/**
 * Plan 24-17 Task 10 (AUD-EXIT-017, D-36): the wallet steps of the public fallback's own send (populate,
 * sign, broadcast). The broadcast calls swapFeeOnTransferMock with the arguments the swap was populated
 * with, so it is called once per sent fallback sell, exactly where the contract call was before. The fallback's own
 * approval (OD-91) does the same with approveMock.
 */
function fallbackSigner(): {
    provider: { broadcastTransaction: () => Promise<unknown> };
    populateTransaction: (req: { swapArgs?: unknown[]; approveArgs?: unknown[] }) => Promise<Record<string, unknown>>;
    signTransaction: () => Promise<string>;
} {
    let send: () => Promise<unknown> = async () => undefined;
    return {
        provider: { broadcastTransaction: async () => send() },
        populateTransaction: async (req) => {
            const approval = req.approveArgs;
            send = approval ? async () => approveMock(...approval) : async () => swapFeeOnTransferMock(...(req.swapArgs ?? []));
            return {
                type: 2,
                chainId: 1n,
                nonce: 7,
                gasLimit: 300_000n,
                maxFeePerGas: 1n,
                maxPriorityFeePerGas: 1n,
                to: '0x2222222222222222222222222222222222222222',
                data: '0x',
                value: 0n,
            };
        },
        signTransaction: async () => '0x02f8',
    };
}

function buildCtx() {
    return {
        chain: {
            name: 'eth',
            displayName: '[ETH]',
            wethAddress: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
            // AUD-TX-019 (plan 24-12 Task 5): the shipped ETH total gas-price ceilings; the public fallback
            // prices at the calm market below (10 gwei base, 1 gwei tip), well under them.
            gas: {
                type: 'eip1559',
                multiplier: 1.2,
                maxGasLimit: 500_000n,
                maxGasPriceWei: 100_000_000_000n,
                antiRugMaxGasPriceWei: 300_000_000_000n,
                /* AUD-TX-016: ETH tip schedule */ priorityFeeStepWei: 1_000_000_000n,
                priorityFeeFloorWei: 1_000_000_000n,
            },
            // Plan 24-16 (AUD-EXIT-001, D-28): the buy gate's maximum sell tax, which a routine V2 sell floor assumes for a position with no measured tax.
            honeypotChecker: { maxSellTaxBps: 1000 },
            antiRug: { liveExecute: true, gasMultiplier: 2.0 },
        },
        wallet: { address: WALLET, ...fallbackSigner() },
        httpProvider: {
            getTransactionCount: vi.fn().mockResolvedValue(7),
            // AUD-TX-019: the public fallback reads the fee market before it sends.
            getBlock: vi.fn().mockResolvedValue({ baseFeePerGas: 10_000_000_000n }),
            getFeeData: vi.fn().mockResolvedValue({ maxPriorityFeePerGas: 1_000_000_000n, maxFeePerGas: 21_000_000_000n, gasPrice: 11_000_000_000n }),
        },
        log: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() },
    } as unknown as Parameters<typeof import('../../../src/exit/exitEngine.ts').executeFullSell>[0];
}

const V2_DEX = {
    dexType: 'v2' as const,
    name: 'uniswap-v2',
    factoryAddress: '0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f',
    routerAddress: '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D',
};

const TOKEN = '0x12970E6868f88f6557B76120662c1B3E50A646bf'; // LADYS mainnet

// Pin the Finding A env knobs to their documented defaults so the reason-aware
// attempt-count + slippage assertions are HERMETIC regardless of the operator's
// .env (the CR-01 lesson: an operator override must not silently defeat the test).
const SAVED_ENV: Record<string, string | undefined> = {
    MEV_SELL_FALLBACK_ATTEMPTS: process.env.MEV_SELL_FALLBACK_ATTEMPTS,
    MEV_SELL_ANTIRUG_SLIPPAGE_PCT: process.env.MEV_SELL_ANTIRUG_SLIPPAGE_PCT,
};

afterEach(() => {
    for (const [k, v] of Object.entries(SAVED_ENV)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }
});

beforeEach(() => {
    // Documented defaults (also in .env.example): routine = 2 private attempts,
    // anti-rug fallback slippage = 15%.
    process.env.MEV_SELL_FALLBACK_ATTEMPTS = '2';
    process.env.MEV_SELL_ANTIRUG_SLIPPAGE_PCT = '15';

    insertTradeRun.mockReset();
    updateTradeStatusRun.mockReset();
    deleteExitStateRun.mockReset();
    clearAllTimersForTokenMock.mockReset();
    tryAcquireSellLockMock.mockReset().mockReturnValue(true);
    releaseSellLockMock.mockReset();
    sendCtxAlertMock.mockReset();
    decodeReceiptMock.mockReset().mockResolvedValue({
        amountOut: '1000000000',
        gasCost: '0',
        blockNumber: 18_000_000,
    });
    unregisterAntiRugPositionMock.mockReset();
    reconcileInclusionMock.mockReset().mockResolvedValue({ outcome: 'not-landed' });

    // Private escalation: NOT landed by default → ladder goes to the guard +
    // public fallback. It reports the last attempt's signed hash + nonce so the
    // no-double-sell guard can reconcile the exact attempt.
    sendTxWithRetryMock.mockReset();
    escalatePrivateSellMock.mockReset().mockResolvedValue({
        landed: false,
        lastSignedHash: '0xlastprivateattempthash',
        lastNonce: 7,
    });

    swapFeeOnTransferMock.mockReset().mockResolvedValue({
        hash: '0xpublicsellhash',
        wait: vi.fn().mockResolvedValue({ status: 1, blockNumber: 18_000_123 }),
    });
    approveMock.mockReset().mockResolvedValue({ wait: vi.fn().mockResolvedValue(null) });
    allowanceValue = 0n;
    getAmountsOutMock.mockReset().mockResolvedValue([0n, 1_000_000_000_000_000n]); // ~0.001 ETH out

    markExitFailedHeldRun.mockReset();
    // Phase 21.2-07: the THIRD balanceOf read is the success-path post-sell
    // re-fetch (D-BALANCE-IS-TRUTH). A SUCCESSFUL public sell drops the balance to
    // ~0, so the trailing 0n makes the post-sell re-fetch read a GENUINE close
    // (teardown), preserving these Finding-A tests' original "sold" intent. (call
    // 1 = initial balance, call 2 = guard re-fetch / held amount, call 3 = post-sell.)
    balanceSequence = [1_000_000n, 1_000_000n, 0n];
    balanceCallCount = 0;
    withNonceLockCalls.length = 0;
});

// -----------------------------------------------------------------------------
// Tests
// -----------------------------------------------------------------------------

describe('Phase 21.2 / Finding A — executeFullSell inclusion ladder', () => {
    it('Test 1 (LADYS no-double-sell — CANONICAL): private reported not-included but reconcileInclusion finds it INCLUDED → public fallback ABORTED', async () => {
        const { executeFullSell } = await import('../../../src/exit/exitEngine.ts');

        // The private leg reports NOT landed (relay lied), but the no-double-sell
        // guard finds the last private attempt actually landed late (the LADYS /
        // STOP-THE-LINE-02 false-negative). The public fallback MUST be aborted.
        reconcileInclusionMock.mockResolvedValue({
            outcome: 'included',
            hash: '0xlateprivatelandedhash',
            receipt: { status: 1, blockNumber: 18_000_050 },
        });
        // The private bundle landed late (no guard re-fetch on the 'included'
        // branch). Calls: 1 = initial balance, 2 = success-path post-sell re-fetch
        // → 0n = genuine close (D-BALANCE-IS-TRUTH), so teardown runs as before.
        balanceSequence = [1_000_000n, 0n];
        balanceCallCount = 0;

        const result = await executeFullSell(
            buildCtx(),
            V2_DEX as unknown as Parameters<typeof executeFullSell>[1],
            TOKEN,
            null,
            'trailing-stop',
            { kind: 'trade', tradeId: 100 },
            'trailing stop',
        );

        // The guard ran on the last private attempt.
        expect(reconcileInclusionMock).toHaveBeenCalled();
        // CRITICAL (no-double-sell): the public swap is NOT submitted.
        expect(swapFeeOnTransferMock).not.toHaveBeenCalled();
        // Treated as a landed sell.
        expect(result).toBe(true);
        expect(updateTradeStatusRun).toHaveBeenCalledWith('sold', TOKEN.toLowerCase(), 'eth');
    });

    it('Test 2 (sell-only-held): private not-landed + reconcile not-landed → public sell uses the RE-FETCHED reduced balance as amountIn', async () => {
        const { executeFullSell } = await import('../../../src/exit/exitEngine.ts');

        // First balanceOf (private leg setup) returns the original; the guard
        // re-fetch returns a REDUCED amount → the public sell must use the reduced
        // balance as amountIn, NOT the original. The trailing 0n is the success-
        // path post-sell re-fetch (21.2-07) → genuine close → teardown.
        balanceSequence = [1_000_000n, 250_000n, 0n];
        balanceCallCount = 0;

        const result = await executeFullSell(
            buildCtx(),
            V2_DEX as unknown as Parameters<typeof executeFullSell>[1],
            TOKEN,
            null,
            'trailing-stop',
            { kind: 'trade', tradeId: 101 },
            'trailing stop',
        );

        expect(result).toBe(true);
        expect(swapFeeOnTransferMock).toHaveBeenCalledTimes(1);
        // amountIn (first positional arg) equals the RE-FETCHED reduced balance.
        const amountIn = swapFeeOnTransferMock.mock.calls[0][0] as bigint;
        expect(amountIn).toBe(250_000n);
    });

    it('Test 3 (abort on zero balance): re-fetched balanceOf returns 0 → public fallback aborts (no swap submitted)', async () => {
        const { executeFullSell } = await import('../../../src/exit/exitEngine.ts');

        // Private setup balance non-zero; guard re-fetch returns 0 (already sold).
        balanceSequence = [1_000_000n, 0n];
        balanceCallCount = 0;

        const result = await executeFullSell(
            buildCtx(),
            V2_DEX as unknown as Parameters<typeof executeFullSell>[1],
            TOKEN,
            null,
            'trailing-stop',
            { kind: 'trade', tradeId: 102 },
            'trailing stop',
        );

        // No public swap on a zero held balance.
        expect(swapFeeOnTransferMock).not.toHaveBeenCalled();
        // Zero held → the position is closed (treated as sold).
        expect(result).toBe(true);
        expect(updateTradeStatusRun).toHaveBeenCalledWith('sold', TOKEN.toLowerCase(), 'eth');
    });

    it('Test 4 (reason-aware attempts): anti-rug uses <=1 private attempt; routine uses MEV_SELL_FALLBACK_ATTEMPTS (2)', async () => {
        const { executeFullSell } = await import('../../../src/exit/exitEngine.ts');

        // Anti-rug: capture the attempt budget passed to the private escalation
        // (escalatePrivateSell arg slot 3).
        await executeFullSell(
            buildCtx(),
            V2_DEX as unknown as Parameters<typeof executeFullSell>[1],
            TOKEN,
            null,
            'anti-rug',
            { kind: 'trade', tradeId: 103 },
            'rug',
        );
        const antiRugAttempts = escalatePrivateSellMock.mock.calls[0][2] as number;
        expect(antiRugAttempts).toBeLessThanOrEqual(1);

        escalatePrivateSellMock.mockClear();
        // Reset the balance sequence for the SECOND executeFullSell call — the
        // anti-rug call above advanced balanceCallCount past the sequence (whose
        // tail is the post-sell 0n), so without this reset the routine call's
        // initial balance read would be 0 → zero-balance early return (no private
        // escalation). (call 1 = initial, 2 = guard re-fetch, 3 = post-sell close.)
        balanceSequence = [1_000_000n, 1_000_000n, 0n];
        balanceCallCount = 0;

        // Routine: default MEV_SELL_FALLBACK_ATTEMPTS = 2.
        await executeFullSell(
            buildCtx(),
            V2_DEX as unknown as Parameters<typeof executeFullSell>[1],
            TOKEN,
            null,
            'trailing-stop',
            { kind: 'trade', tradeId: 104 },
            'trailing stop',
        );
        const routineAttempts = escalatePrivateSellMock.mock.calls[0][2] as number;
        expect(routineAttempts).toBe(2);
    });

    it('Test 5 (reason-aware slippage): anti-rug public fallback uses WIDER slippage (>=10%) than a routine fallback (configured 5%)', async () => {
        const { executeFullSell } = await import('../../../src/exit/exitEngine.ts');

        // getAmountsOut → expectedOut = 1_000_000 wei so minOut math is exact.
        getAmountsOutMock.mockResolvedValue([0n, 1_000_000n]);

        // Routine fallback: 5% slippage → minOut = 950_000.
        await executeFullSell(
            buildCtx(),
            V2_DEX as unknown as Parameters<typeof executeFullSell>[1],
            TOKEN,
            null,
            'trailing-stop',
            { kind: 'trade', tradeId: 105 },
            'trailing stop',
        );
        const routineMinOut = swapFeeOnTransferMock.mock.calls[0][1] as bigint;

        swapFeeOnTransferMock.mockClear();
        getAmountsOutMock.mockResolvedValue([0n, 1_000_000n]);
        // Trailing 0n = the success-path post-sell re-fetch → genuine close (21.2-07).
        balanceSequence = [1_000_000n, 1_000_000n, 0n];
        balanceCallCount = 0;

        // Anti-rug fallback: wider (>=10%) slippage → minOut <= 900_000.
        await executeFullSell(
            buildCtx(),
            V2_DEX as unknown as Parameters<typeof executeFullSell>[1],
            TOKEN,
            null,
            'anti-rug',
            { kind: 'trade', tradeId: 106 },
            'rug',
        );
        const antiRugMinOut = swapFeeOnTransferMock.mock.calls[0][1] as bigint;

        // Anti-rug widens slippage → a LOWER minOut than routine.
        expect(antiRugMinOut).toBeLessThan(routineMinOut);
        // Routine = configured 5% slippage → minOut = 95% of expectedOut.
        expect(routineMinOut).toBe(950_000n);
        // Anti-rug >= 10% slippage → minOut <= 90% of expectedOut.
        expect(antiRugMinOut).toBeLessThanOrEqual(900_000n);
    });

    it('Test 6 (nonce-wrapped): the public fallback swap + approval each run inside withNonceLock(ctx.chain.name, ctx.wallet.address, ...)', async () => {
        const { executeFullSell } = await import('../../../src/exit/exitEngine.ts');

        await executeFullSell(
            buildCtx(),
            V2_DEX as unknown as Parameters<typeof executeFullSell>[1],
            TOKEN,
            null,
            'trailing-stop',
            { kind: 'trade', tradeId: 107 },
            'trailing stop',
        );

        // The public swap ran exactly once and the public-fallback approval fired.
        // EVERY signing op (private-leg approval + public-fallback approval + public
        // swap) routed through withNonceLock(ctx.wallet.address, ...). With the test
        // MockContract reporting allowance 0, both the private-leg and the public-
        // fallback approvals fire, and there are >=3 nonce-lock acquisitions, all
        // keyed on the wallet address.
        // Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31; D-92): the private leg's approval goes through
        // the chain's private route (the tx manager, on the routine 'sell' leg), and only the public
        // fallback's own approval is a public send (capped, D-92). Was: approveMock (a public approve)
        // called twice.
        expect(swapFeeOnTransferMock).toHaveBeenCalledTimes(1);
        expect(approveMock).toHaveBeenCalledTimes(1);
        expect(sendTxWithRetryMock).toHaveBeenCalledTimes(1);
        expect((sendTxWithRetryMock.mock.calls[0][6] as { leg?: string }).leg).toBe('sell');
        expect(withNonceLockCalls.length).toBeGreaterThanOrEqual(3);
        for (const addr of withNonceLockCalls) {
            expect(addr).toBe(WALLET);
        }
    });

    // Plan 24-16 Task 5 (AUD-EXIT-024, OD-37, D-31; D-92): a reset-required token with a short non-zero
    // allowance. The direct approval's estimate reverts (CALL_EXCEPTION), so the private leg's approval
    // resets first (approve(0) then the amount, both through the private route), and so does the public
    // fallback's own approval (approve(router, 0), settled, then approve(router, held), both public and
    // capped). RED under the named mutation "the fallback approval never resets": 24-16 SUMMARY.
    it('AUD-EXIT-024: with a reset-required token over a short non-zero allowance, the private-leg and the public-fallback approvals each reset to 0 first', async () => {
        const { executeFullSell } = await import('../../../src/exit/exitEngine.ts');
        allowanceValue = 1_000n;
        const ctx = buildCtx() as unknown as { httpProvider: Record<string, unknown> };
        ctx.httpProvider.estimateGas = vi
            .fn()
            .mockRejectedValue(Object.assign(new Error('execution reverted: approve from non-zero'), { code: 'CALL_EXCEPTION' }));

        await executeFullSell(
            ctx as unknown as Parameters<typeof executeFullSell>[0],
            V2_DEX as unknown as Parameters<typeof executeFullSell>[1],
            TOKEN,
            null,
            'trailing-stop',
            { kind: 'trade', tradeId: 108 },
            'trailing stop',
        );

        // The public fallback's own approvals: 0 first, then the held amount.
        expect(approveMock.mock.calls.map((c) => (c[1] as bigint) === 0n)).toEqual([true, false]);
        // The private leg's approval: two sends through the tx manager on leg 'sell' (0, then the amount).
        expect(sendTxWithRetryMock).toHaveBeenCalledTimes(2);
        expect(swapFeeOnTransferMock).toHaveBeenCalledTimes(1);
    });

    // Plan 24-16 Task 6 (AUD-EXIT-011, OD-43, D-32): an exit-time approval can take blocks to settle, so
    // the private routine sell's floor is taken again from a fresh sell quote after it, right before the
    // sell. Here the pool pays 1,000,000 at the first quote and 800,000 after the approval. RED under the
    // named mutation "the private path keeps its pre-approval floor": 24-16 SUMMARY.
    it("AUD-EXIT-011: after the private leg's exit-time approval the routine floor is taken again from a fresh quote, right before the sell (D-32)", async () => {
        const { executeFullSell } = await import('../../../src/exit/exitEngine.ts');
        getAmountsOutMock.mockReset().mockResolvedValueOnce([0n, 1_000_000n]).mockResolvedValue([0n, 800_000n]);
        const ctx = buildCtx();
        await executeFullSell(
            ctx,
            V2_DEX as unknown as Parameters<typeof executeFullSell>[1],
            TOKEN,
            null,
            'stop-loss',
            { kind: 'trade', tradeId: 109 },
            'stop loss',
        );
        const infos = (ctx.log.info as unknown as { mock: { calls: unknown[][] } }).mock.calls.map(
            (c) => c[0] as { op?: string; quote?: string; floor?: string },
        );
        const first = infos.filter((o) => o?.op === 'exit.sell.floor');
        const again = infos.filter((o) => o?.op === 'exit.sell.floor-requoted');
        expect(first.map((o) => o.quote)).toEqual(['1000000']);
        expect(again.map((o) => o.quote)).toEqual(['800000']);
        expect(BigInt(again[0].floor!)).toBeLessThan(800_000n);
        expect(BigInt(again[0].floor!)).toBeLessThan(BigInt(first[0].floor!));
    });
});
