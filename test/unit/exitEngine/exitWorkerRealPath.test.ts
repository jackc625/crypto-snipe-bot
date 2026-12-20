// test/unit/exitEngine/exitWorkerRealPath.test.ts
// Phase 21.2 Plan 21.2-12 / Task 1 — CR-01 regression: the re-entrant
// withNonceLock deadlock on the worker exit path.
//
// THE CARDINAL LESSON (21.2-REVIEW.md): CR-01 shipped because every test that
// touched the worker exit path MOCKED the mechanism that breaks —
// exitWorker.test.ts substitutes a fake executor via _setSellExecutorForTesting
// (the REAL executeFullSell never runs), and exitInclusionLadder.test.ts mocks
// withNonceLock to a non-serializing passthrough (`op()`), which deletes the
// promise-chaining that DEADLOCKS. So neither test could ever observe the
// double-lock hang.
//
// This test deliberately exercises the REAL path:
//   * the REAL ExitWorker.drain (NO _setSellExecutorForTesting — the worker
//     drives its default realSellExecutor === executeFullSell)
//   * the REAL withNonceLock (nonceAuthority is NOT mocked — the genuine
//     non-reentrant promise-chain mutex is in play)
//   * a mocked ERC-20 whose allowance (0) < balance FORCES ensureApproval to
//     actually run an approve under withNonceLock(ctx.wallet.address, ...)
//
// Against the PRE-FIX code the worker drain wraps the whole submit in
// withNonceLock (exitEngine.ts:1254) and executeFullSell then re-acquires the
// SAME wallet's lock for its approval (exitEngine.ts:826/829) → the inner
// acquire waits for the outer to settle, the outer waits for the inner →
// PERMANENT DEADLOCK. The drain promise NEVER resolves, so this test TIMES OUT
// (the RED proof). It also proves the orphaned executeFullSell never reaches its
// finally{releaseSellLock}: the per-token sell-lock stays stranded and a
// subsequent DIRECT anti-rug exit cannot acquire it.
//
// After the CR-01 fix (single-level locking — the worker no longer wraps the
// executor in withNonceLock; executeFullSell's own per-signing-site locks
// serialize it) the drain RESOLVES, the sell-lock is released, and a follow-up
// tryAcquireSellLock succeeds.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { initForTest } from '../../rails/initSetup.ts';

// -----------------------------------------------------------------------------
// Module mocks — ONLY the external boundaries. We do NOT mock nonceAuthority
// (the deadlock mechanism), the worker, executeFullSell, or ensureApproval.
// The private leg (escalatePrivateSell) is mocked to "not landed" with NO
// lastSignedHash so the ladder goes straight to the no-double-sell guard's
// balanceOf branch and then the public fallback — exercising the SECOND
// withNonceLock-wrapped signing sites (the approval + swap in
// executePublicFallbackSell). sendTxWithRetry is mocked (unused on this branch
// but imported by exitEngine).
// -----------------------------------------------------------------------------

const insertTradeRun = vi.fn();
const updateTradeStatusRun = vi.fn();
const deleteExitStateRun = vi.fn();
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

vi.mock('../../../src/infra/notifier.ts', () => ({ sendCtxAlert: vi.fn() }));

const sendTxWithRetryMock = vi.fn();
const escalatePrivateSellMock = vi.fn();
vi.mock('../../../src/submission/txManager.ts', () => ({
    sendTxWithRetry: sendTxWithRetryMock,
    escalatePrivateSell: escalatePrivateSellMock,
}));

vi.mock('../../../src/submission/receiptDecoder.ts', () => ({
    decodeReceipt: vi.fn().mockResolvedValue({ amountOut: '1', gasCost: '1', blockNumber: 1 }),
}));
vi.mock('../../../src/anti-rug/registry.ts', () => ({ unregisterAntiRugPosition: vi.fn() }));

// CRITICAL: nonceAuthority is NOT mocked. The REAL withNonceLock (the
// non-reentrant promise-chain mutex) is what makes the double-lock deadlock.

// Mock ethers Contract so allowance (0) < balance FORCES the approval branch to
// fire (which signs an approve INSIDE withNonceLock). The approve + swap each
// "wait" resolves so a single-level-locked submit can complete; only the
// re-entrant double-lock can hang it.
let balanceSequence: bigint[] = [];
let balanceCallCount = 0;
const approveMock = vi.fn();
const swapFeeOnTransferMock = vi.fn();
const getAmountsOutMock = vi.fn();

function nextBalance(): bigint {
    const idx = Math.min(balanceCallCount, balanceSequence.length - 1);
    balanceCallCount++;
    return balanceSequence[idx] ?? 0n;
}

vi.mock('ethers', async () => {
    const actual = await vi.importActual<typeof import('ethers')>('ethers');
    function MockContract(this: Record<string, unknown>) {
        this.balanceOf = () => Promise.resolve(nextBalance());
        this.allowance = () => Promise.resolve(0n); // < balance → approval fires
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
const TOKEN = '0x12970E6868f88f6557B76120662c1B3E50A646bf'; // LADYS mainnet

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
    };
}

const V2_DEX = {
    dexType: 'v2' as const,
    name: 'uniswap-v2',
    factoryAddress: '0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f',
    routerAddress: '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D',
};

type EnqueueArg = Parameters<(typeof import('../../../src/exit/exitEngine.ts'))['enqueueExit']>[0];

function item(overrides: Partial<EnqueueArg> & { tokenAddress: string; reason: EnqueueArg['reason']; tradeId: number }): EnqueueArg {
    // Plan 24-10 Task 4 (AUD-BUY-002): a work item carries its position reference.
    const { tradeId, ...rest } = overrides;
    return {
        ctx: buildCtx() as unknown as EnqueueArg['ctx'],
        dex: V2_DEX as unknown as EnqueueArg['dex'],
        feeTier: null,
        reasonDetail: `${overrides.reason} detail`,
        ref: { kind: 'trade', tradeId },
        ...rest,
    } as EnqueueArg;
}

/**
 * Resolve when the per-position queue lock for {chain, token} has been released
 * (the worker's drain finally ran), or reject after `timeoutMs`. A pending
 * (deadlocked) drain never releases the lock, so this rejects → the RED proof.
 */
function waitForPositionReleased(
    exitMgr: typeof import('../../../src/infra/concurrency/exitManager.ts'),
    chain: string,
    token: string,
    timeoutMs: number,
): Promise<void> {
    return new Promise((resolve, reject) => {
        const deadline = Date.now() + timeoutMs;
        const tick = () => {
            // tryEnqueuePosition returns true iff the position is FREE. If free,
            // immediately release it again so we don't strand it ourselves.
            if (exitMgr.tryEnqueuePosition(chain, token)) {
                exitMgr.releasePositionQueue(chain, token);
                resolve();
                return;
            }
            if (Date.now() >= deadline) {
                reject(new Error('worker drain did not settle within budget (deadlock)'));
                return;
            }
            setTimeout(tick, 5);
        };
        tick();
    });
}

let mod: typeof import('../../../src/exit/exitEngine.ts');
let nonceMod: typeof import('../../../src/infra/concurrency/nonceAuthority.ts');
let exitMgr: typeof import('../../../src/infra/concurrency/exitManager.ts');

beforeEach(async () => {
    vi.resetModules();
    mod = await import('../../../src/exit/exitEngine.ts');
    nonceMod = await import('../../../src/infra/concurrency/nonceAuthority.ts');
    exitMgr = await import('../../../src/infra/concurrency/exitManager.ts');
    await initForTest();
    nonceMod._resetNonceChainsForTesting();
    exitMgr._resetSellLocksForTesting();

    insertTradeRun.mockReset();
    updateTradeStatusRun.mockReset();
    deleteExitStateRun.mockReset();
    markExitFailedHeldRun.mockReset();
    sendTxWithRetryMock.mockReset();

    // Private leg: NOT landed, and NO lastSignedHash → the no-double-sell guard
    // skips reconcile (2a) and goes straight to the balanceOf branch (2b) and the
    // public fallback — exercising the SECOND set of withNonceLock-wrapped signing
    // sites (the public-fallback approval + swap). This is the path the worker's
    // outer lock deadlocks against.
    escalatePrivateSellMock.mockReset().mockResolvedValue({ landed: false });

    // approve + swap each resolve cleanly so a single-level-locked submit COMPLETES.
    approveMock.mockReset().mockResolvedValue({ wait: vi.fn().mockResolvedValue(null) });
    swapFeeOnTransferMock.mockReset().mockResolvedValue({
        hash: '0xpublicsellhash',
        wait: vi.fn().mockResolvedValue({ status: 1, blockNumber: 18_000_123 }),
    });
    getAmountsOutMock.mockReset().mockResolvedValue([0n, 1_000_000_000_000_000n]);

    // call 1 = initial balance, call 2 = guard re-fetch (held), call 3 = post-sell.
    balanceSequence = [1_000_000n, 1_000_000n, 0n];
    balanceCallCount = 0;
});

afterEach(() => {
    mod._resetExitWorkerForTesting?.();
});

// -----------------------------------------------------------------------------
// Tests
// -----------------------------------------------------------------------------

describe('Phase 21.2 / CR-01 — worker exit path does NOT re-entrant-deadlock (REAL path)', () => {
    it('a REAL worker→executeFullSell→approval exit RESOLVES (no deadlock) and releases the sell-lock', async () => {
        // Drive the REAL worker with its REAL default executor (executeFullSell)
        // and the REAL withNonceLock. NO _setSellExecutorForTesting here.
        const enqueued = mod.enqueueExit(item({ tokenAddress: TOKEN, reason: 'trailing-stop', tradeId: 200 }));
        expect(enqueued).toBe(true);

        // The drain must settle (release the per-position queue lock) within a
        // short budget. Against the PRE-FIX double-lock the inner approval lock
        // waits on the outer worker lock forever → this rejects (RED). After the
        // fix it resolves well under budget.
        await expect(waitForPositionReleased(exitMgr, 'eth', TOKEN, 2_000)).resolves.toBeUndefined();

        // The public-fallback swap actually fired (the submit completed, it did
        // not hang before the swap). Proves we exercised the real signing path.
        expect(swapFeeOnTransferMock).toHaveBeenCalledTimes(1);
        // The approval fired under the lock too (allowance 0 < balance).
        expect(approveMock).toHaveBeenCalled();
    });

    it('after the worker exit settles, a subsequent DIRECT anti-rug exit can acquire the sell-lock (it is not stranded)', async () => {
        mod.enqueueExit(item({ tokenAddress: TOKEN, reason: 'stop-loss', tradeId: 201 }));

        await expect(waitForPositionReleased(exitMgr, 'eth', TOKEN, 2_000)).resolves.toBeUndefined();

        // The per-token SELL lock (acquired+released INSIDE executeFullSell's
        // finally{releaseSellLock}) must be free now. Against the pre-fix deadlock
        // executeFullSell never reaches its finally → this lock stays held → the
        // direct anti-rug exit (exitTrigger → tryAcquireSellLock) is permanently
        // blocked for this token.
        expect(exitMgr.tryAcquireSellLock('eth', TOKEN) !== null).toBe(true);
        exitMgr.releaseSellLock('eth', TOKEN);
    });
});
