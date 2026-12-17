// test/unit/exitEngine/failedExitBalanceTruth.test.ts
// Phase 21.2 / Plan 21.2-07 — Finding D balance-truth teardown.
// D-FAILED-EXIT-KEEP-MONITORING + D-BALANCE-IS-TRUTH + D-PERSIST-FAILED-HELD.
//
// THE CAPITAL-SAFETY CROWN JEWEL. The cardinal invariant under test: a failed
// exit must NEVER strip anti-rug protection from a STILL-HELD position. Teardown
// is gated on a RE-FETCHED on-chain balanceOf (the only signal that did not lie
// in the LADYS harm). All assertions are OBSERVABLE-EFFECT based (no hollow
// expect(true)): unsubscribeAntiRug / deleteExitState NOT called on a still-held
// failure; markExitFailedHeld called; registerExitMonitor (re-arm) called; the
// routine pause skips a 6th submit; anti-rug bypasses the pause.
//
// Mock harness mirrors antiRugReason.test.ts (the Finding-D regression sibling).
//
// Tests:
//   1 CANONICAL keep-monitoring: failed exit, balanceOf > dust → KEEP anti-rug
//     (unsubscribe NOT called), NO deleteExitState, markExitFailedHeld called,
//     poll timer re-armed.
//   2 Genuine close: failed exit, balanceOf <= dust → teardown (unsubscribe +
//     deleteExitState) exactly as a real close.
//   3 Bounded routine retries: after N=5 routine failures the position pauses; a
//     6th ROUTINE trigger does NOT submit (escalatePrivateSell not called).
//   4 Anti-rug bypasses the pause: with routine paused, an anti-rug exit STILL
//     submits (escalatePrivateSell called).
//   5 Re-arm after a failed anti-rug exit on a still-held position: timer was
//     cleared (hasExitMonitorTimer=false) → registerExitMonitor re-armed AND
//     anti-rug KEPT (BOTH present).
//   6 Dust threshold boundary: exactly at the dust threshold → closed (teardown);
//     just above → held (keep monitoring).

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { initForTest } from '../../rails/initSetup.ts';

// -----------------------------------------------------------------------------
// Mocks
// -----------------------------------------------------------------------------

const insertTradeRun = vi.fn();
const updateTradeStatusRun = vi.fn();
const deleteExitStateRun = vi.fn();
const markExitFailedHeldRun = vi.fn();
const upsertExitStateRun = vi.fn();

// getExitState drives BOTH readOriginalTokenAmount (dust threshold) AND the
// re-read of exit_failure_count after markExitFailedHeld. We make it return a
// controllable row so the test can dial original_token_amount + the counter.
let exitStateRow: {
    trade_id: number;
    entry_price: number;
    probe_amount_raw?: string | null;
    token_decimals?: number | null;
    high_water_mark: number;
    trailing_activated: number;
    partial_tiers_completed: string;
    original_token_amount: string;
    urgency_start_ts: number;
    volatility_samples: string;
    exit_failure_count?: number;
    exit_status?: string | null;
} = {
    trade_id: 1,
    entry_price: 1,
    probe_amount_raw: '10000000000000000', // plan 24-17 Task 3 (D-30): the stored probe (1e16) and decimals (16) price as the mocked quote
    token_decimals: 16,
    high_water_mark: 1,
    trailing_activated: 0,
    partial_tiers_completed: '[]',
    original_token_amount: '1000000000000000000000', // 1000e18 — a large original
    urgency_start_ts: Date.now(),
    volatility_samples: '[1]',
    exit_failure_count: 0,
    exit_status: null,
};
function setExitFailureCount(n: number) {
    exitStateRow.exit_failure_count = n;
}
function setOriginalTokenAmount(s: string) {
    exitStateRow.original_token_amount = s;
}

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
    upsertExitState: { run: upsertExitStateRun },
    rebaselineExitState: { run: vi.fn() }, // plan 24-17 Task 3 (D-30): the legacy-row re-baseline statement
    getExitState: { get: () => exitStateRow },
    deleteExitState: { run: deleteExitStateRun },
    markExitFailedHeld: { run: markExitFailedHeldRun },
    // Plan 24-27 (AUD-EXIT-036, AUD-EXIT-043): the db statements the exit engine added.
    resetExitFailures: { run: vi.fn() },
    deleteClosedTradeExitStates: vi.fn(() => []),
    getTradeIdForPendingToken: { get: vi.fn() },
}));

vi.mock('../../../src/infra/logger.ts', () => ({
    logger: {
        child: () => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn(), fatal: vi.fn() }),
    },
}));

// Plan 27-17 (OD-63): the legacy CONFIG module is gone. Its mock here also kept the boot's settings
// validation from running; the validation module is mocked instead, so that still holds.
vi.mock('../../../src/config/requiredEnv.ts', () => ({ validateEnvVars: () => {} }));

const clearAllTimersForTokenMock = vi.fn();
const tryAcquireSellLockMock = vi.fn();
const releaseSellLockMock = vi.fn();
const registerExitMonitorMock = vi.fn();
const hasExitMonitorTimerMock = vi.fn();
vi.mock('../../../src/infra/concurrency/exitManager.ts', () => ({
    // Phase 24 plan 24-05 (AUD-EXIT-014): the same-token anti-rug upgrade (no routine exit to upgrade here).
    requestAntiRugUpgrade: () => null,
    markAntiRugAttempt: () => {},
    tryAcquireSellLock: tryAcquireSellLockMock,
    releaseSellLock: releaseSellLockMock,
    clearAllTimersForToken: clearAllTimersForTokenMock,
    registerExitMonitor: registerExitMonitorMock,
    hasExitMonitorTimer: hasExitMonitorTimerMock,
    tryEnqueuePosition: vi.fn().mockReturnValue(true),
    releasePositionQueue: vi.fn(),
}));

const withNonceLockMock = vi.fn(async (_chain: string, _addr: string, op: () => Promise<unknown>) => op());
vi.mock('../../../src/infra/concurrency/nonceAuthority.ts', () => ({
    // Phase 24 plan 24-05 (AUD-EXIT-014): every exit run creates a nonce-lock ticket.
    createNonceLockTicket: () => ({ promoted: false, promote: () => {}, finish: () => {} }),
    // Plan 24-12 Task 10 (D-57): every exit acquisition body reads its takeover grant through the lock
    // scope first; this mocked lock has no scope, so there is no grant (the path these cases test).
    currentNonceLockScope: () => null,
    withNonceLock: withNonceLockMock,
}));

const sendCtxAlertMock = vi.fn();
vi.mock('../../../src/infra/notifier.ts', () => ({
    sendCtxAlert: sendCtxAlertMock,
}));

const sendTxWithRetryMock = vi.fn();
const escalatePrivateSellMock = vi.fn();
vi.mock('../../../src/submission/txManager.ts', () => ({
    sendTxWithRetry: sendTxWithRetryMock,
    escalatePrivateSell: escalatePrivateSellMock,
}));

const reconcileInclusionMock = vi.fn();
const buildReconcileConfigMock = vi.fn();
vi.mock('../../../src/submission/mev/reconciliation.ts', () => ({
    reconcileInclusion: reconcileInclusionMock,
    buildReconcileConfig: buildReconcileConfigMock,
}));

const decodeReceiptMock = vi.fn();
vi.mock('../../../src/submission/receiptDecoder.ts', () => ({
    decodeReceipt: decodeReceiptMock,
}));

const unregisterAntiRugPositionMock = vi.fn();
vi.mock('../../../src/anti-rug/registry.ts', () => ({
    unregisterAntiRugPosition: unregisterAntiRugPositionMock,
}));

// MockContract.balanceOf returns the head of a queue (so we can simulate the
// initial balance read THEN the post-sell / catch re-fetch returning a different
// value). When the queue is exhausted, the last value repeats.
let balanceQueue: bigint[] = [1_000_000_000_000_000_000_000n];
function setBalanceSequence(...vals: bigint[]) {
    balanceQueue = vals.slice();
}
function nextBalance(): bigint {
    if (balanceQueue.length > 1) return balanceQueue.shift()!;
    return balanceQueue[0];
}
vi.mock('ethers', async () => {
    const actual = await vi.importActual<typeof import('ethers')>('ethers');
    function MockContract(this: Record<string, unknown>) {
        this.balanceOf = () => Promise.resolve(nextBalance());
        // Phase 24 plan 24-09 Task 5 (AUD-EXIT-022, OD-46, D-22): the dust check reads the token's
        // decimals; a real 18-decimal token answers 18. Its floor (1e14 raw units) is below Test 6's
        // relative threshold (1e17), so that boundary is unchanged.
        this.decimals = () => Promise.resolve(18n);
        // Plan 24-16 Task 4 (AUD-EXIT-004): a sufficient allowance, so no exit-time approval is sent (these
        // cases are not about approvals; a short allowance now goes through the private approval path).
        this.allowance = () => Promise.resolve(2n ** 256n - 1n);
        this.approve = () => Promise.resolve({ wait: () => Promise.resolve(null) });
        // Plan 24-16 (AUD-EXIT-001, D-28): a router answers a positive quote for the amount sold (a 0 quote
        // is no floor, so a routine exit would send nothing and never reach the failures this file counts).
        this.getAmountsOut = (amountIn: bigint) => Promise.resolve([amountIn, 1_000_000_000_000_000n]);
        this.swapExactTokensForETHSupportingFeeOnTransferTokens = () => Promise.resolve({ hash: '0xpublic', wait: () => Promise.resolve({ blockNumber: 1 }) });
        this.interface = { encodeFunctionData: () => '0xdeadbeef' };
    }
    return { ...actual, Contract: MockContract };
});

// -----------------------------------------------------------------------------
// Fixtures
// -----------------------------------------------------------------------------

function buildCtx() {
    return {
        chain: {
            name: 'eth',
            displayName: '[ETH]',
            wethAddress: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
            snipeAmount: '0.01',
            gas: { multiplier: 1.2, maxGasLimit: 500_000n },
            // Plan 24-16 (AUD-EXIT-001, D-28): the buy gate's maximum sell tax, which a routine V2 sell floor assumes for a position with no measured tax.
            honeypotChecker: { maxSellTaxBps: 1000 },
            antiRug: { liveExecute: true, gasMultiplier: 2.0 },
        },
        wallet: { address: '0x1111111111111111111111111111111111111111' },
        httpProvider: {},
        log: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn(), fatal: vi.fn() },
    } as unknown as Parameters<typeof import('../../../src/exit/exitEngine.ts').executeFullSell>[0];
}

const V2_DEX = {
    dexType: 'v2' as const,
    name: 'uniswap-v2',
    factoryAddress: '0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f',
    routerAddress: '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D',
};
const TOKEN = '0xToken00000000000000000000000000000000T07';

// Large held balance (well above the dust threshold for a 1000e18 original).
const HELD = 252_930_777_000_000_000_000n;

beforeEach(async () => {
    insertTradeRun.mockReset();
    updateTradeStatusRun.mockReset();
    deleteExitStateRun.mockReset();
    markExitFailedHeldRun.mockReset();
    upsertExitStateRun.mockReset();
    clearAllTimersForTokenMock.mockReset();
    tryAcquireSellLockMock.mockReset().mockReturnValue(true);
    releaseSellLockMock.mockReset();
    registerExitMonitorMock.mockReset();
    // Default: the timer IS still armed (a failed ROUTINE exit never cleared it),
    // so the re-arm does NOT double-fire. Anti-rug tests flip this to false.
    hasExitMonitorTimerMock.mockReset().mockReturnValue(true);
    withNonceLockMock.mockClear();
    sendCtxAlertMock.mockReset();
    sendTxWithRetryMock.mockReset().mockResolvedValue('0xtxhash');
    escalatePrivateSellMock.mockReset();
    reconcileInclusionMock.mockReset().mockResolvedValue({ outcome: 'not-landed', hash: null });
    buildReconcileConfigMock.mockReset().mockReturnValue({ confirmWindowMs: 1000, pollMs: 100 });
    decodeReceiptMock.mockReset().mockResolvedValue({ amountOut: '1', gasCost: '0', blockNumber: 1 });
    unregisterAntiRugPositionMock.mockReset();
    setExitFailureCount(0);
    setOriginalTokenAmount('1000000000000000000000');
    setBalanceSequence(HELD);
    delete process.env.EXIT_DUST_THRESHOLD_BPS;
    delete process.env.EXIT_ROUTINE_MAX_FAILURES;

    const { _resetRoutinePauseForTesting } = await import('../../../src/exit/exitEngine.ts');
    await initForTest();
    _resetRoutinePauseForTesting();
});

// -----------------------------------------------------------------------------
// Tests
// -----------------------------------------------------------------------------

describe('Phase 21.2 / Finding D — balance-truth failed-exit teardown', () => {
    it('Test 1 (CANONICAL): a failed exit on a STILL-HELD position KEEPS anti-rug + persists exit_failed_held + re-arms the poll timer', async () => {
        const { executeFullSell } = await import('../../../src/exit/exitEngine.ts');
        await initForTest();
        // The private leg throws → catch. balanceOf re-fetch returns HELD (> dust).
        escalatePrivateSellMock.mockRejectedValueOnce(new Error('tx revert'));
        setBalanceSequence(HELD, HELD);
        // Simulate the anti-rug path having cleared the timer before the sell so
        // the re-arm is observable (registerExitMonitor called).
        hasExitMonitorTimerMock.mockReturnValue(false);

        const ctx = buildCtx();
        const result = await executeFullSell(ctx, V2_DEX as never, TOKEN, null, 'anti-rug', { kind: 'trade', tradeId: 44 }, 'still-held failure');

        expect(result).toBe(false);
        // CROWN JEWEL: rug protection KEPT + state KEPT.
        expect(unregisterAntiRugPositionMock).not.toHaveBeenCalled();
        expect(deleteExitStateRun).not.toHaveBeenCalled();
        // exit_failed_held persisted (status + counter increment).
        expect(markExitFailedHeldRun).toHaveBeenCalledWith(44);
        // Poll timer re-armed (the position keeps being monitored/retried).
        expect(registerExitMonitorMock).toHaveBeenCalled();
    });

    it('Test 2: a failed exit on a GENUINELY-CLOSED position (balanceOf <= dust) tears down exactly as a real close', async () => {
        const { executeFullSell } = await import('../../../src/exit/exitEngine.ts');
        await initForTest();
        escalatePrivateSellMock.mockRejectedValueOnce(new Error('tx revert'));
        // Initial balance non-zero (so we get past the zero-balance early return),
        // then the catch re-fetch returns 0 → genuine close.
        setBalanceSequence(HELD, 0n);

        const ctx = buildCtx();
        const result = await executeFullSell(ctx, V2_DEX as never, TOKEN, null, 'anti-rug', { kind: 'trade', tradeId: 45 }, 'closed failure');

        expect(result).toBe(false);
        // Genuine close → FULL teardown.
        expect(deleteExitStateRun).toHaveBeenCalledWith(45);
        expect(unregisterAntiRugPositionMock).toHaveBeenCalledWith('eth', { kind: 'trade', tradeId: 45 });
        // NOT persisted as failed-held (it closed).
        expect(markExitFailedHeldRun).not.toHaveBeenCalled();
    });

    it('Test 3: after N=5 consecutive ROUTINE failures, routine retries pause — a 6th routine trigger does NOT submit', async () => {
        process.env.EXIT_ROUTINE_MAX_FAILURES = '5';
        const { executeFullSell } = await import('../../../src/exit/exitEngine.ts');
        await initForTest();

        // The 5th failure pushes exit_failure_count to 5 → pause set.
        setExitFailureCount(5);
        escalatePrivateSellMock.mockRejectedValueOnce(new Error('tx revert'));
        setBalanceSequence(HELD, HELD);

        const ctx = buildCtx();
        const r5 = await executeFullSell(ctx, V2_DEX as never, TOKEN, null, 'stop-loss', { kind: 'trade', tradeId: 46 }, 'routine failure 5');
        expect(r5).toBe(false);
        expect(markExitFailedHeldRun).toHaveBeenCalledWith(46);

        // 6th ROUTINE trigger while paused → skipped before any submit.
        escalatePrivateSellMock.mockClear();
        const r6 = await executeFullSell(ctx, V2_DEX as never, TOKEN, null, 'stop-loss', { kind: 'trade', tradeId: 46 }, 'routine trigger 6');
        expect(r6).toBe(false);
        expect(escalatePrivateSellMock).not.toHaveBeenCalled();
    });

    it('Test 4: with routine retries paused, an ANTI-RUG exit STILL fires (bypasses the pause)', async () => {
        process.env.EXIT_ROUTINE_MAX_FAILURES = '5';
        const { executeFullSell, isRoutinePaused } = await import('../../../src/exit/exitEngine.ts');
        await initForTest();

        // Drive a routine failure that trips the pause.
        setExitFailureCount(5);
        escalatePrivateSellMock.mockRejectedValueOnce(new Error('tx revert'));
        setBalanceSequence(HELD, HELD);
        const ctx = buildCtx();
        await executeFullSell(ctx, V2_DEX as never, TOKEN, null, 'stop-loss', { kind: 'trade', tradeId: 47 }, 'routine failure 5');
        expect(isRoutinePaused('eth', TOKEN)).toBe(true);

        // Now an anti-rug exit: it must NOT be skipped — it submits.
        escalatePrivateSellMock.mockReset();
        escalatePrivateSellMock.mockResolvedValue({ landed: true, txHash: '0xanti' });
        setBalanceSequence(HELD, 0n); // sell succeeds + closes
        const rAnti = await executeFullSell(ctx, V2_DEX as never, TOKEN, null, 'anti-rug', { kind: 'trade', tradeId: 47 }, 'anti-rug bypass');
        expect(escalatePrivateSellMock).toHaveBeenCalled();
        expect(rAnti).toBe(true);
    });

    it('Test 5: a failed ANTI-RUG exit on a still-held position re-arms the poll timer AND keeps anti-rug (BOTH present)', async () => {
        const { executeFullSell } = await import('../../../src/exit/exitEngine.ts');
        await initForTest();
        // The anti-rug path clears the timer before the sell (exitTrigger.ts:222);
        // simulate that the timer is now absent.
        hasExitMonitorTimerMock.mockReturnValue(false);
        escalatePrivateSellMock.mockRejectedValueOnce(new Error('tx revert'));
        setBalanceSequence(HELD, HELD);

        const ctx = buildCtx();
        await executeFullSell(ctx, V2_DEX as never, TOKEN, null, 'anti-rug', { kind: 'trade', tradeId: 48 }, 'anti-rug failed still-held');

        // BOTH: poll timer re-armed AND anti-rug NOT unsubscribed.
        expect(registerExitMonitorMock).toHaveBeenCalled();
        expect(unregisterAntiRugPositionMock).not.toHaveBeenCalled();
    });

    it('Test 6: dust threshold boundary — exactly at threshold = closed (teardown); just above = held (keep monitoring)', async () => {
        process.env.EXIT_DUST_THRESHOLD_BPS = '1'; // 0.01% of 1000e18 = 1e17
        const original = '1000000000000000000000'; // 1000e18
        setOriginalTokenAmount(original);
        const dust = (1000000000000000000000n * 1n) / 10_000n; // 1e17

        // --- AT the dust threshold → treated as CLOSED ---
        const { executeFullSell } = await import('../../../src/exit/exitEngine.ts');
        await initForTest();
        escalatePrivateSellMock.mockRejectedValueOnce(new Error('revert'));
        setBalanceSequence(HELD, dust); // re-fetch returns exactly dust
        const ctxClosed = buildCtx();
        await executeFullSell(ctxClosed, V2_DEX as never, TOKEN, null, 'anti-rug', { kind: 'trade', tradeId: 49 }, 'at-threshold');
        expect(deleteExitStateRun).toHaveBeenCalledWith(49);
        expect(unregisterAntiRugPositionMock).toHaveBeenCalledWith('eth', { kind: 'trade', tradeId: 49 });

        // --- JUST ABOVE the dust threshold → treated as HELD ---
        deleteExitStateRun.mockReset();
        unregisterAntiRugPositionMock.mockReset();
        markExitFailedHeldRun.mockReset();
        escalatePrivateSellMock.mockReset().mockRejectedValueOnce(new Error('revert'));
        setBalanceSequence(HELD, dust + 1n); // one wei above dust
        const ctxHeld = buildCtx();
        await executeFullSell(ctxHeld, V2_DEX as never, TOKEN, null, 'anti-rug', { kind: 'trade', tradeId: 50 }, 'just-above-threshold');
        expect(deleteExitStateRun).not.toHaveBeenCalled();
        expect(unregisterAntiRugPositionMock).not.toHaveBeenCalled();
        expect(markExitFailedHeldRun).toHaveBeenCalledWith(50);
    });
});
