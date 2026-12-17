// test/unit/exitEngine/pollTelemetry.test.ts
// Phase 21 Plan 21-01 / Task 2 — EXIT-LIVE-01: each exit poll cycle emits a
// budget-vs-actual telemetry log. Both setInterval bodies (startExitMonitor and
// resumeExitMonitor) wrap the await pollExitStrategy(...) call with a
// performance.now() delta and emit ONE log per cycle:
//
//   { op: 'exit.poll.cycle', token, positions: 1, durationMs: <number>,
//     budgetMs: <pollIntervalMs=5000>, overruns: <boolean> }
//
// Locked schema (CONTEXT Claude's-Discretion + REQUIREMENTS EXIT-LIVE-01):
//   - positions: 1  — the engine runs ONE setInterval PER open position, so each
//     cycle evaluates exactly one position (derived from loop scope, no new timer).
//   - overruns (PLURAL) — boolean durationMs > budgetMs. The field NAME is locked
//     to `overruns`; this test asserts it is NOT spelled `overrun`.
//   - budgetMs equals the configured pollIntervalMs (5000 in the mocked config).
//
// This is additive logging only: timing wraps the existing call (no new await),
// and the clearInterval / interval-period semantics are unchanged.
//
// Test strategy: drive a single real poll tick via resumeExitMonitor (DB-state
// path needs no price for setup), control the measured duration by mocking
// performance.now() to return a deterministic delta, and assert the captured
// ctx.log.info call carrying op:'exit.poll.cycle'.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// -----------------------------------------------------------------------------
// Module mocks (mirror opEnrichment.test.ts / antiRugReason.test.ts)
// -----------------------------------------------------------------------------

const upsertExitStateRun = vi.fn();
const getExitStateGet = vi.fn();

vi.mock('../../../src/infra/db/index.ts', () => ({
    db: {},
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
    upsertExitState: { run: upsertExitStateRun },
    rebaselineExitState: { run: vi.fn() }, // plan 24-17 Task 3 (D-30): the legacy-row re-baseline statement
    getExitState: { get: getExitStateGet },
    deleteExitState: { run: vi.fn() },
    getTradeIdForPendingToken: { get: vi.fn() },
}));

vi.mock('../../../src/infra/logger.ts', () => ({
    logger: {
        child: () => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }),
    },
}));

vi.mock('../../../src/config/legacy.ts', () => ({
    CONFIG: {
        trailingStopPct: 15,
        trailingMinPct: 5,
        trailingMaxPct: 40,
        stopLossPercent: 25,
        partialSellTargets: '', // no partial tiers — keeps the poll tick simple
        exitPollIntervalMs: 5000,
        urgencyWindowMs: 30 * 60 * 1000,
        volatilityBaselineCV: 0.03,
        volatilityMaxSamples: 60,
        volatilityMinSamples: 12,
    },
}));

const registerExitMonitorMock = vi.fn();
// Per-position lock: real-enough behavior (first acquire wins) so the
// enqueue-and-return tests below exercise the worker's lock without a real Map.
const tryEnqueuePositionMock = vi.fn().mockReturnValue(true);
const releasePositionQueueMock = vi.fn();
vi.mock('../../../src/infra/concurrency/exitManager.ts', () => ({
    // Phase 24 plan 24-05 (AUD-EXIT-014): the same-token anti-rug upgrade (no routine exit to upgrade here).
    requestAntiRugUpgrade: () => null,
    markAntiRugAttempt: () => {},
    tryAcquireSellLock: vi.fn().mockReturnValue(true),
    releaseSellLock: vi.fn(),
    clearAllTimersForToken: vi.fn(),
    registerExitMonitor: registerExitMonitorMock,
    tryEnqueuePosition: tryEnqueuePositionMock,
    releasePositionQueue: releasePositionQueueMock,
}));

// withNonceLock: pass-through that still serializes (Finding C worker wraps the
// submit in it). Kept real so the drain semantics are exercised end-to-end.
vi.mock('../../../src/infra/concurrency/nonceAuthority.ts', async () => {
    const actual = await vi.importActual<typeof import('../../../src/infra/concurrency/nonceAuthority.ts')>('../../../src/infra/concurrency/nonceAuthority.ts');
    return { ...actual };
});

vi.mock('../../../src/infra/notifier.ts', () => ({ sendCtxAlert: vi.fn() }));
vi.mock('../../../src/submission/txManager.ts', () => ({ sendTxWithRetry: vi.fn().mockResolvedValue('0xtxhash') }));
vi.mock('../../../src/submission/receiptDecoder.ts', () => ({
    decodeReceipt: vi.fn().mockResolvedValue({ amountOut: '1', gasCost: '1', blockNumber: 1 }),
}));
vi.mock('../../../src/anti-rug/registry.ts', () => ({ unregisterAntiRugPosition: vi.fn() }));

// ethers Contract mock with a controllable price (getAmountsOut) so queryPrice
// returns a number and the poll cycle runs to the telemetry log. The price is
// read from a mutable module var so a test can drop it below the stop-loss
// threshold to FORCE a trigger (entry=1000, stopLoss=25% → trigger at <=750).
const priceState = { amountOut: 1000n };
vi.mock('ethers', async () => {
    const actual = await vi.importActual<typeof import('ethers')>('ethers');
    function MockContract(this: Record<string, unknown>) {
        this.balanceOf = () => Promise.resolve(1_000_000_000_000_000_000n);
        this.allowance = () => Promise.resolve(0n);
        this.approve = () => Promise.resolve({ wait: () => Promise.resolve(null) });
        // price == entry (default) so no trigger fires; a test sets priceState
        // below to force a stop-loss trigger.
        // Plan 24-17 Task 2 (AUD-EXIT-003, D-30): the exit price is WETH wei per whole token from the probe quote and
        // the token's decimals; a resumed position probes with the buy amount (1e16), so 16 decimals keep this mock's
        // price equal to its quote, as before.
        (this as unknown as { decimals: () => Promise<bigint> }).decimals = () => Promise.resolve(16n);
        this.getAmountsOut = () => Promise.resolve([0n, priceState.amountOut]);
        this.interface = { encodeFunctionData: () => '0xdeadbeef' };
    }
    return { ...actual, Contract: MockContract };
});

// -----------------------------------------------------------------------------
// Fixtures
// -----------------------------------------------------------------------------

type LogSpy = ReturnType<typeof vi.fn>;
interface CtxLog {
    info: LogSpy;
    warn: LogSpy;
    debug: LogSpy;
    error: LogSpy;
}

function buildCtx(): { ctx: unknown; log: CtxLog } {
    const log: CtxLog = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() };
    const ctx = {
        chain: {
            name: 'eth',
            displayName: '[ETH]',
            wethAddress: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
            gas: { multiplier: 1.2, maxGasLimit: 500_000n },
            antiRug: { liveExecute: true, gasMultiplier: 2.0 },
        },
        wallet: { address: '0x1111111111111111111111111111111111111111' },
        httpProvider: {},
        log,
    };
    return { ctx, log };
}

const V2_DEX = {
    dexType: 'v2' as const,
    name: 'uniswap-v2',
    factoryAddress: '0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f',
    routerAddress: '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D',
};

// Persisted exit_state row so resumeExitMonitor takes the DB-state path (no
// price query needed for setup; entry==current price so no trigger fires).
const STATE_ROW = {
    trade_id: 300,
    entry_price: 1000,
    probe_amount_raw: '10000000000000000', // plan 24-17 Task 3 (D-30): the stored probe (1e16) and decimals (16) price as the mocked quote
    token_decimals: 16,
    high_water_mark: 1000,
    trailing_activated: 0,
    partial_tiers_completed: '[]',
    original_token_amount: '1000000000000000000',
    urgency_start_ts: Date.now(),
    volatility_samples: '[]',
};

// Pull the single poll-cycle telemetry log object from a ctx.log spy.
function pollCycleLog(log: CtxLog): Record<string, unknown> | undefined {
    for (const call of log.info.mock.calls) {
        const arg = call[0];
        if (arg && typeof arg === 'object' && arg.op === 'exit.poll.cycle') return arg;
    }
    return undefined;
}

let perfSpy: ReturnType<typeof vi.spyOn> | undefined;

beforeEach(() => {
    upsertExitStateRun.mockReset();
    getExitStateGet.mockReset().mockReturnValue({ ...STATE_ROW });
    registerExitMonitorMock.mockReset();
    tryEnqueuePositionMock.mockReset().mockReturnValue(true);
    releasePositionQueueMock.mockReset();
    priceState.amountOut = 1000n; // default: no trigger
    vi.useFakeTimers();
});

afterEach(() => {
    perfSpy?.mockRestore();
    perfSpy = undefined;
    // Clear any registered interval so the fake-timer clock has nothing pending.
    for (const c of registerExitMonitorMock.mock.calls) {
        clearInterval(c[2] as ReturnType<typeof setInterval>);
    }
    vi.useRealTimers();
});

// Drive one poll tick and return the captured telemetry object.
// durationMs is forced by the sequence of performance.now() return values:
// the implementation calls performance.now() once before and once after the
// await, so [t0, t1] yields durationMs = t1 - t0. The engine is imported before the spy
// is installed: Vitest 5 calls performance.now() while importing and would use up t0.
async function runOnePollCycle(monitor: 'start' | 'resume', perfSequence: number[]): Promise<{ telemetry: Record<string, unknown> | undefined; log: CtxLog }> {
    const mod = await import('../../../src/exit/exitEngine.ts');
    let i = 0;
    perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => {
        const v = perfSequence[Math.min(i, perfSequence.length - 1)];
        i += 1;
        return v;
    });

    const { ctx, log } = buildCtx();

    if (monitor === 'resume') {
        await mod.resumeExitMonitor(
            ctx as Parameters<typeof mod.resumeExitMonitor>[0],
            V2_DEX as unknown as Parameters<typeof mod.resumeExitMonitor>[1],
            '0xToken00000000000000000000000000000000T30',
            null,
            '0.01',
            { kind: 'trade', tradeId: 300 },
        );
    } else {
        await mod.startExitMonitor(
            ctx as Parameters<typeof mod.startExitMonitor>[0],
            V2_DEX as unknown as Parameters<typeof mod.startExitMonitor>[1],
            '0xToken00000000000000000000000000000000T31',
            null,
            '0.01',
            { kind: 'trade', tradeId: 301 },
            1_000_000_000_000_000_000n,
        );
    }

    // Advance one interval period + flush the async tick.
    await vi.advanceTimersByTimeAsync(5000);
    return { telemetry: pollCycleLog(log), log };
}

// -----------------------------------------------------------------------------
// Tests — resumeExitMonitor body
// -----------------------------------------------------------------------------

describe('EXIT-LIVE-01 — resumeExitMonitor poll-cycle telemetry', () => {
    it('emits op:exit.poll.cycle with positions:1, numeric durationMs, budgetMs:5000', async () => {
        // t0=100, t1=150 → durationMs=50 (well under 5000 budget → overruns:false)
        const { telemetry } = await runOnePollCycle('resume', [100, 150]);

        expect(telemetry).toBeDefined();
        expect(telemetry!.op).toBe('exit.poll.cycle');
        expect(telemetry!.positions).toBe(1);
        expect(typeof telemetry!.durationMs).toBe('number');
        expect(Number.isFinite(telemetry!.durationMs as number)).toBe(true);
        expect(telemetry!.durationMs).toBe(50);
        expect(telemetry!.budgetMs).toBe(5000);
    });

    it('overruns:false when the poll completes within budget', async () => {
        // durationMs = 4999 < 5000 → overruns false
        const { telemetry } = await runOnePollCycle('resume', [0, 4999]);
        expect(telemetry).toBeDefined();
        expect(telemetry!.overruns).toBe(false);
    });

    it('overruns:true when the poll exceeds budget', async () => {
        // durationMs = 6000 > 5000 → overruns true
        const { telemetry } = await runOnePollCycle('resume', [0, 6000]);
        expect(telemetry).toBeDefined();
        expect(telemetry!.overruns).toBe(true);
    });

    it('the field is spelled "overruns" (plural), not "overrun"', async () => {
        const { telemetry } = await runOnePollCycle('resume', [0, 100]);
        expect(telemetry).toBeDefined();
        expect(Object.keys(telemetry!)).toContain('overruns');
        expect(Object.keys(telemetry!)).not.toContain('overrun');
    });
});

// -----------------------------------------------------------------------------
// Tests — startExitMonitor body (the SECOND setInterval that must get the same wrap)
// -----------------------------------------------------------------------------

describe('EXIT-LIVE-01 — startExitMonitor poll-cycle telemetry (both bodies wrapped)', () => {
    it('startExitMonitor body also emits op:exit.poll.cycle with the full locked schema', async () => {
        // For startExitMonitor the first performance.now() call is the cycle t0
        // and the second is t1. The initial entryPrice query happens before the
        // interval is created (no performance.now there), so the sequence maps to
        // the first poll cycle. t0=10, t1=42 → durationMs=32.
        const { telemetry } = await runOnePollCycle('start', [10, 42]);

        expect(telemetry).toBeDefined();
        expect(telemetry!.op).toBe('exit.poll.cycle');
        expect(telemetry!.positions).toBe(1);
        expect(typeof telemetry!.durationMs).toBe('number');
        expect(telemetry!.budgetMs).toBe(5000);
        expect(typeof telemetry!.overruns).toBe('boolean');
    });
});

// -----------------------------------------------------------------------------
// Tests — Finding C: trigger ticks ENQUEUE + return 'continue' (Task 2)
// -----------------------------------------------------------------------------
//
// With priceState dropped below the stop-loss threshold (entry=1000,
// stopLoss=25% → trigger at currentPrice<=750), the poll tick detects a
// stop-loss trigger. Post-decoupling it must ENQUEUE on the serial worker and
// return 'continue' (NOT 'exited') — never awaiting the sell inline. We inject a
// controllable sell executor into the worker so the (slow) submit runs OFF the
// poll critical path; the poll-cycle telemetry must therefore report
// overruns:false even when that submit is slow.

// Find the exit.worker.enqueued log object on a ctx.log spy (proves enqueue).
function workerEnqueuedLog(log: CtxLog): Record<string, unknown> | undefined {
    for (const call of log.info.mock.calls) {
        const arg = call[0];
        if (arg && typeof arg === 'object' && arg.op === 'exit.worker.enqueued') return arg;
    }
    return undefined;
}

describe('Finding C — poll trigger enqueues and returns (overruns stays false)', () => {
    it('Test 1: a stop-loss trigger ENQUEUES on the worker and returns continue (no inline await; interval not cleared)', async () => {
        priceState.amountOut = 500n; // < 750 → stop-loss trigger

        let executorStarted = false;
        let resolveSell: (() => void) | undefined;
        const sellExecutor = vi.fn(
            () =>
                new Promise<boolean>((res) => {
                    executorStarted = true;
                    resolveSell = () => res(true);
                }),
        );

        perfSpy = vi.spyOn(performance, 'now').mockReturnValue(0);
        const mod = await import('../../../src/exit/exitEngine.ts');
        mod._resetExitWorkerForTesting?.();
        mod._setSellExecutorForTesting(sellExecutor);

        const { ctx, log } = buildCtx();
        await mod.resumeExitMonitor(
            ctx as Parameters<typeof mod.resumeExitMonitor>[0],
            V2_DEX as unknown as Parameters<typeof mod.resumeExitMonitor>[1],
            '0xToken00000000000000000000000000000000T40',
            null,
            '0.01',
            { kind: 'trade', tradeId: 400 },
        );

        await vi.advanceTimersByTimeAsync(5000);

        // Enqueue happened (per-position lock acquired + worker enqueued log).
        expect(tryEnqueuePositionMock).toHaveBeenCalled();
        const enq = workerEnqueuedLog(log);
        expect(enq).toBeDefined();
        expect(enq!.reason).toBe('stop-loss');

        // The worker (off the poll tick) started the sell — proves it was
        // enqueued-and-drained, not awaited inline on the poll cycle.
        expect(executorStarted).toBe(true);

        // Interval NOT cleared on a trigger: registerExitMonitor armed a timer
        // and the poll body returned 'continue' (no clearInterval). We assert the
        // timer is still registered (drives Test 3's invariant too).
        expect(registerExitMonitorMock).toHaveBeenCalled();

        resolveSell?.();
        await vi.advanceTimersByTimeAsync(0);
        mod._resetExitWorkerForTesting?.();
    });

    it('Test 2: exit.poll.cycle reports overruns:false even with a SLOW worker sell (cycle does not block on it)', async () => {
        priceState.amountOut = 500n; // stop-loss trigger

        // A sell that never resolves within the cycle — if the poll AWAITED it
        // inline, durationMs would be huge and overruns would be true. The worker
        // runs it off-tick, so the cycle stays fast.
        const sellExecutor = vi.fn(
            () =>
                new Promise<boolean>(() => {
                    /* never resolves */
                }),
        );

        // The cycle measures performance.now() before/after pollExitStrategy. With
        // enqueue-and-return, that delta is tiny → force [t0=0, t1=10] (10ms).
        let i = 0;
        const seq = [0, 10];
        perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => {
            const v = seq[Math.min(i, seq.length - 1)];
            i += 1;
            return v;
        });

        const mod = await import('../../../src/exit/exitEngine.ts');
        mod._resetExitWorkerForTesting?.();
        mod._setSellExecutorForTesting(sellExecutor);

        const { ctx, log } = buildCtx();
        await mod.resumeExitMonitor(
            ctx as Parameters<typeof mod.resumeExitMonitor>[0],
            V2_DEX as unknown as Parameters<typeof mod.resumeExitMonitor>[1],
            '0xToken00000000000000000000000000000000T41',
            null,
            '0.01',
            { kind: 'trade', tradeId: 401 },
        );

        await vi.advanceTimersByTimeAsync(5000);

        const telemetry = pollCycleLog(log);
        expect(telemetry).toBeDefined();
        expect(telemetry!.durationMs).toBe(10);
        expect(telemetry!.overruns).toBe(false); // 10ms << 5000ms budget
        expect(telemetry!.budgetMs).toBe(5000);

        mod._resetExitWorkerForTesting?.();
    });

    it('Test 3: the interval stays ARMED on a trigger (not cleared on enqueue)', async () => {
        priceState.amountOut = 500n; // stop-loss trigger

        let resolveSell: (() => void) | undefined;
        const sellExecutor = vi.fn(
            () =>
                new Promise<boolean>((res) => {
                    resolveSell = () => res(true);
                }),
        );

        perfSpy = vi.spyOn(performance, 'now').mockReturnValue(0);
        const mod = await import('../../../src/exit/exitEngine.ts');
        mod._resetExitWorkerForTesting?.();
        mod._setSellExecutorForTesting(sellExecutor);

        const { ctx, log } = buildCtx();
        await mod.resumeExitMonitor(
            ctx as Parameters<typeof mod.resumeExitMonitor>[0],
            V2_DEX as unknown as Parameters<typeof mod.resumeExitMonitor>[1],
            '0xToken00000000000000000000000000000000T42',
            null,
            '0.01',
            { kind: 'trade', tradeId: 402 },
        );

        // Drive TWO poll periods. If the trigger had cleared the interval, the
        // SECOND cycle would never emit telemetry. With enqueue-and-return the
        // timer stays armed → a second cycle runs and emits another log.
        await vi.advanceTimersByTimeAsync(5000);
        const firstCount = log.info.mock.calls.filter((c) => c[0] && typeof c[0] === 'object' && c[0].op === 'exit.poll.cycle').length;
        await vi.advanceTimersByTimeAsync(5000);
        const secondCount = log.info.mock.calls.filter((c) => c[0] && typeof c[0] === 'object' && c[0].op === 'exit.poll.cycle').length;

        expect(firstCount).toBeGreaterThanOrEqual(1);
        // Timer still armed → at least one MORE cycle ran after the trigger.
        expect(secondCount).toBeGreaterThan(firstCount);

        resolveSell?.();
        await vi.advanceTimersByTimeAsync(0);
        mod._resetExitWorkerForTesting?.();
    });
});
