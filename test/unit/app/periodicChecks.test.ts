// test/unit/app/periodicChecks.test.ts
// Phase 27 plan 27-21 (QUAL-05; AC-33 to AC-35, NAC-9; card OD-80, ruling D-26): the repeating async loops
// skip a tick while their previous tick still runs (the D-33 skip rule), and every await in a guarded tick
// is bounded, so a call that never answers cannot silence its loop for good.
//
// Each case loads a fresh module graph (vi.resetModules), with the loop's outside calls mocked (the MEV
// strategy and the notifier), then installs fake timers: the registry reads the timer globals when it is
// called (27-20), so the loop and the RPC_TIMEOUT_MS bound both run on the fake clock. RPC_TIMEOUT_MS is
// the test env's 15000. The skip line is read from a spy on the bot logger's debug.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { initForTest } from '../../rails/initSetup.ts';

const FAKE = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate'] as const;
const MEV_HEALTH_INTERVAL_MS = 5 * 60 * 1000;
const RPC_TIMEOUT_MS = 15_000;

const healthCheck = vi.fn<() => Promise<boolean>>();
const sendCtxAlert = vi.fn<(ctx: unknown, message: string) => Promise<void>>();

interface FakeCtx {
    chain: { name: string; displayName: string };
    log: { debug: ReturnType<typeof vi.fn>; info: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };
}

function fakeCtx(name = 'eth'): FakeCtx {
    return { chain: { name, displayName: `[${name.toUpperCase()}]` }, log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } };
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => (resolve = r));
    return { promise, resolve };
}

/** The ops of the bot logger's debug lines (the spy's first argument). */
function debugOps(spy: ReturnType<typeof vi.spyOn>): unknown[] {
    return spy.mock.calls.map((c: unknown[]) => (c[0] as { op?: unknown } | undefined)?.op);
}

/** The error lines a context logged with `op`. */
function errorsWithOp(ctx: FakeCtx, op: string): Array<{ err?: unknown }> {
    return ctx.log.error.mock.calls.map((c) => c[0] as { op?: string; err?: unknown }).filter((f) => f?.op === op);
}

async function loadMevHealth(): Promise<{ start: (contexts: FakeCtx[]) => void; debug: ReturnType<typeof vi.spyOn> }> {
    vi.resetModules();
    vi.doMock('../../../src/submission/txManager.ts', () => ({ createMevStrategy: () => ({ healthCheck }) }));
    vi.doMock('../../../src/infra/notifier.ts', () => ({ sendCtxAlert }));
    const mod = await import('../../../src/app/periodicChecks.ts');
    const { log } = await import('../../../src/infra/botLog.ts');
    await initForTest();
    const debug = vi.spyOn(log, 'debug');
    vi.useFakeTimers({ toFake: [...FAKE] });
    sendCtxAlert.mockResolvedValue(undefined);
    return { start: (contexts) => void mod.startMevHealthCheck(contexts as never), debug };
}

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.doUnmock('../../../src/submission/txManager.ts');
    vi.doUnmock('../../../src/infra/notifier.ts');
});

describe('the periodic MEV health check (OD-80, AC-33 to AC-35, NAC-9)', () => {
    it('a tick that comes while the previous check still runs is dropped (not queued, not caught up) and logged at debug with op mev.health.skipped-in-flight', async () => {
        const { start, debug } = await loadMevHealth();
        const ctx = fakeCtx();
        // The first check finds the relay down and its alert is still being sent at the next interval.
        const alert = deferred();
        healthCheck.mockResolvedValue(false);
        sendCtxAlert.mockReturnValueOnce(alert.promise);
        start([ctx]);

        await vi.advanceTimersByTimeAsync(MEV_HEALTH_INTERVAL_MS);
        expect(healthCheck).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(MEV_HEALTH_INTERVAL_MS);
        expect(healthCheck, 'the overlapping tick made no second check').toHaveBeenCalledTimes(1);
        expect(debugOps(debug)).toEqual(['mev.health.skipped-in-flight']);

        // The first tick ends; the dropped tick is not run late.
        alert.resolve();
        await vi.advanceTimersByTimeAsync(0);
        expect(healthCheck, 'nothing queued').toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(MEV_HEALTH_INTERVAL_MS);
        expect(healthCheck, 'the next interval checks again').toHaveBeenCalledTimes(2);
        expect(debugOps(debug)).toEqual(['mev.health.skipped-in-flight']);
    });

    it('a check that rejects ends its tick (escalated as today) and the next tick checks again', async () => {
        const { start, debug } = await loadMevHealth();
        const ctx = fakeCtx();
        healthCheck.mockRejectedValueOnce(new Error('relay down')).mockResolvedValue(true);
        start([ctx]);

        await vi.advanceTimersByTimeAsync(MEV_HEALTH_INTERVAL_MS);
        expect(errorsWithOp(ctx, 'mev.health-check.failed')).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(MEV_HEALTH_INTERVAL_MS);
        expect(healthCheck).toHaveBeenCalledTimes(2);
        expect(debugOps(debug)).toEqual([]);
    });

    it('a check that never answers ends its tick after RPC_TIMEOUT_MS (escalated), and the next tick checks again (NAC-9)', async () => {
        const { start, debug } = await loadMevHealth();
        const ctx = fakeCtx();
        healthCheck.mockReturnValueOnce(new Promise<boolean>(() => {})).mockResolvedValue(true);
        start([ctx]);

        await vi.advanceTimersByTimeAsync(MEV_HEALTH_INTERVAL_MS);
        expect(healthCheck).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(RPC_TIMEOUT_MS - 1);
        expect(errorsWithOp(ctx, 'mev.health-check.failed'), 'still within the bound').toHaveLength(0);
        await vi.advanceTimersByTimeAsync(1);
        const failed = errorsWithOp(ctx, 'mev.health-check.failed');
        expect(failed).toHaveLength(1);
        expect(String((failed[0].err as Error | undefined)?.message)).toMatch(/after 15000 ?ms/);

        await vi.advanceTimersByTimeAsync(MEV_HEALTH_INTERVAL_MS - RPC_TIMEOUT_MS);
        expect(healthCheck, 'the next tick ran').toHaveBeenCalledTimes(2);
        expect(debugOps(debug)).toEqual([]);
    });
});
