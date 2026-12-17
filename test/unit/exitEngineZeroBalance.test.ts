// test/unit/exitEngineZeroBalance.test.ts
// Unit test for FIX-08 (task 01-03-03): when a token's wallet balance is zero,
// executeFullSell must:
//   - return true (position is "done")
//   - call updateTradeStatus.run('sold', ...)
//   - call clearAllTimersForToken(chain, token)
//   - call deleteExitState.run(tradeId)
//   - NOT call sendTxWithRetry (no on-chain sell needed)
//   - NOT call insertTrade.run (no trade row to record)
//
// Uses vi.resetModules() + vi.doMock() per test to control the ethers Contract
// balanceOf return value independently.

import { describe, it, expect, vi, beforeEach } from 'vitest';

describe('executeFullSell — zero balance stops monitoring (FIX-08)', () => {
    beforeEach(() => {
        vi.resetModules();
    });

    async function buildMocks(balanceOf: () => Promise<bigint>) {
        const insertTradeRun = vi.fn();
        const updateTradeStatusRun = vi.fn();
        const deleteExitStateRun = vi.fn();
        const clearAllTimersForTokenMock = vi.fn();
        const sendTxWithRetryMock = vi.fn();
        // Phase 21.2-06: executeFullSell's private leg now uses escalatePrivateSell.
        // These tests exercise the ZERO-balance early return (before the ladder), so
        // the symbol need only exist; default it to a landed result for safety.
        const escalatePrivateSellMock = vi.fn().mockResolvedValue({ landed: true, txHash: '0xhash' });

        vi.doMock('../../src/infra/db/index.ts', () => ({
            listChainStops: { all: () => [] },
            insertChainStop: { run: () => ({ changes: 1 }) },
            deleteChainStop: { run: () => ({ changes: 1 }) }, // plan 24-28 Task 4 (AUD-API-028, D-259): no saved chain stop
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
            getExitState: { get: vi.fn() },
            deleteExitState: { run: deleteExitStateRun },
            // Phase 21.2-07: balance-truth teardown persists a still-held failed
            // exit via markExitFailedHeld; the symbol must exist on the mock.
            markExitFailedHeld: { run: vi.fn() },
            // Plan 24-27 (AUD-EXIT-036, AUD-EXIT-043): the db statements the exit engine added.
            resetExitFailures: { run: vi.fn() },
            deleteClosedTradeExitStates: vi.fn(() => []),
            getTradeIdForPendingToken: { get: vi.fn() },
        }));

        vi.doMock('../../src/infra/logger.ts', () => ({
            logger: {
                child: () => ({
                    info: vi.fn(),
                    warn: vi.fn(),
                    debug: vi.fn(),
                    error: vi.fn(),
                    fatal: vi.fn(),
                }),
            },
        }));

        vi.doMock('../../src/config/legacy.ts', () => ({
            CONFIG: {
                trailingStopPct: 15,
                trailingMinPct: 5,
                trailingMaxPct: 40,
                stopLossPercent: 25,
                partialSellTargets: '',
                exitPollIntervalMs: 5000,
                urgencyWindowMs: 30 * 60 * 1000,
                volatilityBaselineCV: 0.03,
                volatilityMaxSamples: 60,
                volatilityMinSamples: 12,
            },
        }));

        vi.doMock('../../src/infra/concurrency/exitManager.ts', () => ({
            tryAcquireSellLock: vi.fn().mockReturnValue(true),
            releaseSellLock: vi.fn(),
            registerExitMonitor: vi.fn(),
            clearAllTimersForToken: clearAllTimersForTokenMock,
            // Phase 21.2-07: keepMonitoringFailedHeld reads hasExitMonitorTimer;
            // true = "timer still armed" so the control/zero-balance paths under
            // test keep their behavior. Per-position queue helpers also imported.
            hasExitMonitorTimer: vi.fn().mockReturnValue(true),
            tryEnqueuePosition: vi.fn().mockReturnValue(true),
            releasePositionQueue: vi.fn(),
        }));

        vi.doMock('../../src/infra/notifier.ts', () => ({
            sendCtxAlert: vi.fn().mockResolvedValue(undefined),
        }));

        vi.doMock('../../src/submission/txManager.ts', () => ({
            sendTxWithRetry: sendTxWithRetryMock,
            escalatePrivateSell: escalatePrivateSellMock,
        }));

        vi.doMock('../../src/submission/receiptDecoder.ts', () => ({
            decodeReceipt: vi.fn(),
        }));

        vi.doMock('ethers', async () => {
            const actual = await vi.importActual<typeof import('ethers')>('ethers');
            class MockContract {
                balanceOf = balanceOf;
                async allowance() {
                    return 1n << 200n;
                }
                async approve() {
                    return { wait: async () => ({}) };
                }
            }
            return { ...actual, Contract: MockContract };
        });

        const { executeFullSell } = await import('../../src/exit/exitEngine.ts');

        return {
            executeFullSell,
            insertTradeRun,
            updateTradeStatusRun,
            deleteExitStateRun,
            clearAllTimersForTokenMock,
            sendTxWithRetryMock,
        };
    }

    const mockCtx = {
        chain: {
            name: 'eth',
            wethAddress: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
            gas: { maxGasLimit: 300_000n },
            mevStrategy: 'flashbots',
            // Plan 24-16 (AUD-EXIT-001, D-28): the buy gate's maximum sell tax, which a routine V2 sell floor assumes for a position with no measured tax.
            honeypotChecker: { maxSellTaxBps: 1000 },
        },
        httpProvider: {} as any,
        wallet: { address: '0x1234567890abcdef1234567890abcdef12345678' } as any,
        log: {
            info: vi.fn(),
            warn: vi.fn(),
            error: vi.fn(),
            debug: vi.fn(),
        },
    } as any;

    const mockDex = {
        name: 'uni-v2',
        dexType: 'v2' as const,
        routerAddress: '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D',
        factoryAddress: '0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f',
    } as any;

    const TOKEN = '0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef';
    const TRADE_ID = 7;

    it('returns true when balance is zero (position already gone)', async () => {
        const { executeFullSell } = await buildMocks(async () => 0n);

        const result = await executeFullSell(mockCtx, mockDex, TOKEN, null, 'trailing-stop', { kind: 'trade', tradeId: TRADE_ID }, 'zero balance test');

        expect(result).toBe(true);
    });

    it('marks status as sold when balance is zero', async () => {
        const { executeFullSell, updateTradeStatusRun } = await buildMocks(async () => 0n);

        await executeFullSell(mockCtx, mockDex, TOKEN, null, 'stop-loss', { kind: 'trade', tradeId: TRADE_ID }, 'zero balance test');

        expect(updateTradeStatusRun).toHaveBeenCalledOnce();
        expect(updateTradeStatusRun).toHaveBeenCalledWith('sold', TOKEN.toLowerCase(), mockCtx.chain.name);
    });

    it('clears all timers for the token when balance is zero', async () => {
        const { executeFullSell, clearAllTimersForTokenMock } = await buildMocks(async () => 0n);

        await executeFullSell(mockCtx, mockDex, TOKEN, null, 'stop-loss', { kind: 'trade', tradeId: TRADE_ID }, 'zero balance test');

        expect(clearAllTimersForTokenMock).toHaveBeenCalledOnce();
        expect(clearAllTimersForTokenMock).toHaveBeenCalledWith(mockCtx.chain.name, TOKEN);
    });

    it('deletes exit state from DB when balance is zero', async () => {
        const { executeFullSell, deleteExitStateRun } = await buildMocks(async () => 0n);

        await executeFullSell(mockCtx, mockDex, TOKEN, null, 'trailing-stop', { kind: 'trade', tradeId: TRADE_ID }, 'zero balance test');

        expect(deleteExitStateRun).toHaveBeenCalledOnce();
        expect(deleteExitStateRun).toHaveBeenCalledWith(TRADE_ID);
    });

    it('does NOT call sendTxWithRetry when balance is zero (no on-chain sell needed)', async () => {
        const { executeFullSell, sendTxWithRetryMock } = await buildMocks(async () => 0n);

        await executeFullSell(mockCtx, mockDex, TOKEN, null, 'trailing-stop', { kind: 'trade', tradeId: TRADE_ID }, 'zero balance test');

        expect(sendTxWithRetryMock).not.toHaveBeenCalled();
    });

    it('does NOT record a trade row when balance is zero', async () => {
        const { executeFullSell, insertTradeRun } = await buildMocks(async () => 0n);

        await executeFullSell(mockCtx, mockDex, TOKEN, null, 'trailing-stop', { kind: 'trade', tradeId: TRADE_ID }, 'zero balance test');

        expect(insertTradeRun).not.toHaveBeenCalled();
    });

    it('non-zero balance still proceeds to on-chain sell (control case)', async () => {
        // Build mocks with non-zero balance and pre-configured sendTxWithRetry
        const insertTradeRun = vi.fn();
        const updateTradeStatusRun = vi.fn();
        const deleteExitStateRun = vi.fn();
        const clearAllTimersForTokenMock = vi.fn();
        const sendTxWithRetryMock = vi.fn().mockResolvedValue('0xhash');
        // Phase 21.2-06: the control case (non-zero balance) now drives the
        // inclusion ladder. The private leg LANDS → the on-chain sell happened.
        const escalatePrivateSellMock = vi.fn().mockResolvedValue({ landed: true, txHash: '0xhash' });

        vi.doMock('../../src/infra/db/index.ts', () => ({
            listChainStops: { all: () => [] },
            insertChainStop: { run: () => ({ changes: 1 }) },
            deleteChainStop: { run: () => ({ changes: 1 }) }, // plan 24-28 Task 4 (AUD-API-028, D-259): no saved chain stop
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
            getExitState: { get: vi.fn() },
            deleteExitState: { run: deleteExitStateRun },
            // Phase 21.2-07: balance-truth teardown persists a still-held failed
            // exit via markExitFailedHeld; the symbol must exist on the mock.
            markExitFailedHeld: { run: vi.fn() },
            // Plan 24-27 (AUD-EXIT-036, AUD-EXIT-043): the db statements the exit engine added.
            resetExitFailures: { run: vi.fn() },
            deleteClosedTradeExitStates: vi.fn(() => []),
            getTradeIdForPendingToken: { get: vi.fn() },
        }));
        vi.doMock('../../src/infra/logger.ts', () => ({
            logger: {
                child: () => ({
                    info: vi.fn(),
                    warn: vi.fn(),
                    debug: vi.fn(),
                    error: vi.fn(),
                    fatal: vi.fn(),
                }),
            },
        }));
        vi.doMock('../../src/config/legacy.ts', () => ({
            CONFIG: {
                trailingStopPct: 15,
                trailingMinPct: 5,
                trailingMaxPct: 40,
                stopLossPercent: 25,
                partialSellTargets: '',
                exitPollIntervalMs: 5000,
                urgencyWindowMs: 30 * 60 * 1000,
                volatilityBaselineCV: 0.03,
                volatilityMaxSamples: 60,
                volatilityMinSamples: 12,
            },
        }));
        vi.doMock('../../src/infra/concurrency/exitManager.ts', () => ({
            tryAcquireSellLock: vi.fn().mockReturnValue(true),
            releaseSellLock: vi.fn(),
            registerExitMonitor: vi.fn(),
            clearAllTimersForToken: clearAllTimersForTokenMock,
            // Phase 21.2-07: keepMonitoringFailedHeld reads hasExitMonitorTimer;
            // true = "timer still armed" so the control/zero-balance paths under
            // test keep their behavior. Per-position queue helpers also imported.
            hasExitMonitorTimer: vi.fn().mockReturnValue(true),
            tryEnqueuePosition: vi.fn().mockReturnValue(true),
            releasePositionQueue: vi.fn(),
        }));
        vi.doMock('../../src/infra/notifier.ts', () => ({
            sendCtxAlert: vi.fn().mockResolvedValue(undefined),
        }));
        vi.doMock('../../src/submission/txManager.ts', () => ({
            sendTxWithRetry: sendTxWithRetryMock,
            escalatePrivateSell: escalatePrivateSellMock,
        }));
        vi.doMock('../../src/submission/receiptDecoder.ts', () => ({
            decodeReceipt: vi.fn().mockResolvedValue({
                amountOut: '1000',
                gasCost: '100',
                blockNumber: 1,
            }),
        }));
        vi.doMock('ethers', async () => {
            const actual = await vi.importActual<typeof import('ethers')>('ethers');
            class MockContract {
                async balanceOf() {
                    return 1000000000000000000n;
                } // non-zero
                async allowance() {
                    return 1n << 200n;
                }
                async approve() {
                    return { wait: async () => ({}) };
                }
                // Plan 24-16 (AUD-EXIT-001, D-28): the router's quote of the amount sold, which a routine sell's floor needs.
                async getAmountsOut(amountIn: bigint) {
                    return [amountIn, 1_000_000_000_000_000n];
                }
            }
            return { ...actual, Contract: MockContract };
        });

        const { executeFullSell } = await import('../../src/exit/exitEngine.ts');

        await executeFullSell(mockCtx, mockDex, TOKEN, null, 'trailing-stop', { kind: 'trade', tradeId: TRADE_ID }, 'non-zero test');

        // The private leg of the inclusion ladder was driven (on-chain sell happened).
        expect(escalatePrivateSellMock).toHaveBeenCalledOnce();
        // Trade row was recorded
        expect(insertTradeRun).toHaveBeenCalledOnce();
    });
});
