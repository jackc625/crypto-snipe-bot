// test/unit/infra/timers.test.ts
// Phase 27 plan 27-20 Task 1 (QUAL-05; AC-40 to AC-42; CONTEXT D-17; RESEARCH Pattern 9, Pitfalls 10 and 12): the
// disposables registry, src/infra/timers.ts.
//
// Each case loads a fresh copy of the registry (vi.resetModules), because disposeAll closes the copy it runs
// on. Fake timers are installed AFTER that load, so a registry that captured the timer globals at import
// would schedule real timers and the fake clock would never fire them (Pitfall 12). The unref cases use real
// timers and clear them at once, because Node's own handle answers hasRef(). Nothing is mocked; the one spy
// is on the logger instance's warn, to read the after-dispose line.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { initForTest } from '../../rails/initSetup.ts';

type Timers = typeof import('../../../src/infra/timers.ts');
type Logger = (typeof import('../../../src/infra/logger.ts'))['logger'];

const FAKE = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate'] as const;

/** A fresh registry and the logger of the same module graph, initialized as an entry would. */
async function freshRegistry(): Promise<{ timers: Timers; logger: Logger }> {
    vi.resetModules();
    const timers = await import('../../../src/infra/timers.ts');
    const { logger } = await import('../../../src/infra/logger.ts');
    await initForTest();
    return { timers, logger };
}

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('the disposables registry fires as the raw globals would, under fake timers installed after it loaded (Pitfall 12)', () => {
    it('a one-shot, a repeating and an immediate fire on the fake clock, and a fired one-shot or immediate is no longer live', async () => {
        const { timers } = await freshRegistry();
        vi.useFakeTimers({ toFake: [...FAKE] });
        const fired: string[] = [];
        timers.once('test.once', 1_000, () => fired.push('once'));
        const interval = timers.every('test.every', 400, () => fired.push('every'));
        timers.immediate('test.immediate', () => fired.push('immediate'));
        expect(vi.getTimerCount(), 'fake timers scheduled').toBe(3);
        expect(timers.liveCount()).toBe(3);
        expect(timers.liveNames().sort()).toEqual(['test.every', 'test.immediate', 'test.once']);

        vi.advanceTimersByTime(0);
        expect(fired).toEqual(['immediate']);
        expect(timers.liveCount(), 'the immediate fired').toBe(2);
        vi.advanceTimersByTime(999);
        expect(fired).toEqual(['immediate', 'every', 'every']);
        vi.advanceTimersByTime(1);
        expect(fired).toEqual(['immediate', 'every', 'every', 'once']);
        expect(timers.liveNames(), 'the one-shot fired').toEqual(['test.every']);

        timers.clear(interval);
        expect(timers.liveCount()).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
        vi.advanceTimersByTime(5_000);
        expect(fired).toHaveLength(4);
    });

    it('delay resolves after its time, and clear stops a pending one-shot and an immediate (null, undefined and a spent handle are no-ops)', async () => {
        const { timers } = await freshRegistry();
        vi.useFakeTimers({ toFake: [...FAKE] });
        let resolved = false;
        void timers.delay('test.delay', 250).then(() => (resolved = true));
        await vi.advanceTimersByTimeAsync(249);
        expect(resolved).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(resolved).toBe(true);

        const fired: string[] = [];
        const t = timers.once('test.once', 10, () => fired.push('once'));
        const i = timers.immediate('test.immediate', () => fired.push('immediate'));
        timers.clear(t);
        timers.clear(i);
        timers.clear(null);
        timers.clear(undefined);
        timers.clear(t);
        vi.advanceTimersByTime(100);
        expect(fired).toEqual([]);
        expect(timers.liveCount()).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
    });
});

describe('each handle keeps its unref behavior', () => {
    it('unref: true unrefs the handle at creation; without it the handle stays ref', async () => {
        const { timers } = await freshRegistry();
        const plain = timers.once('test.ref', 60_000, () => undefined);
        const unrefd = timers.once('test.unref', 60_000, () => undefined, { unref: true });
        const loop = timers.every('test.every-unref', 60_000, () => undefined, { unref: true });
        const imm = timers.immediate('test.immediate-unref', () => undefined, { unref: true });
        try {
            expect(plain.hasRef()).toBe(true);
            expect(unrefd.hasRef()).toBe(false);
            expect(loop.hasRef()).toBe(false);
            expect(imm.hasRef()).toBe(false);
            expect(timers.liveCount()).toBe(4);
        } finally {
            timers.disposeAll();
        }
        expect(timers.liveCount()).toBe(0);
    });
});

describe('disposeAll (AC-42) and the named backstop (D-17)', () => {
    it('disposeAll stops every live handle and liveCount is 0; a request after it is not started and is logged at warn with its name', async () => {
        const { timers, logger } = await freshRegistry();
        vi.useFakeTimers({ toFake: [...FAKE] });
        const fired: string[] = [];
        timers.once('test.once', 100, () => fired.push('once'));
        timers.every('test.every', 100, () => fired.push('every'));
        timers.immediate('test.immediate', () => fired.push('immediate'));
        expect(timers.isDisposed()).toBe(false);

        timers.disposeAll();
        expect(timers.isDisposed()).toBe(true);
        expect(timers.liveCount()).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
        vi.advanceTimersByTime(1_000);
        expect(fired).toEqual([]);

        const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
        const late = timers.once('test.after-dispose', 10, () => fired.push('late'));
        const lateLoop = timers.every('test.after-dispose-every', 10, () => fired.push('late-every'));
        let lateResolved = false;
        void timers.delay('test.after-dispose-delay', 10).then(() => (lateResolved = true));
        expect(vi.getTimerCount(), 'nothing was started').toBe(0);
        expect(timers.liveCount()).toBe(0);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(fired).toEqual([]);
        expect(lateResolved).toBe(false);
        expect(warn.mock.calls.map((c) => [(c[0] as { op?: string }).op, (c[0] as { name?: string }).name])).toEqual([
            ['timers.after-dispose', 'test.after-dispose'],
            ['timers.after-dispose', 'test.after-dispose-every'],
            ['timers.after-dispose', 'test.after-dispose-delay'],
        ]);
        // The inert handle answers what a caller does with a handle, and clearing it is a no-op.
        expect(late.unref()).toBe(late);
        expect(late.hasRef()).toBe(false);
        timers.clear(late);
        timers.clear(lateLoop);
    });

    it('a backstop registered by name survives disposeAll, is unref, is not counted, and fires at its time', async () => {
        const { timers } = await freshRegistry();
        const real = timers.backstop('test.backstop-ref', 60_000, () => undefined);
        expect(real.hasRef(), 'a backstop is always unref').toBe(false);
        timers.clear(real);
        expect(timers.armedBackstops()).toEqual([]);

        vi.useFakeTimers({ toFake: [...FAKE] });
        const fired: string[] = [];
        timers.backstop('shutdown.grace', 8_000, () => fired.push('grace'));
        timers.every('test.every', 1_000, () => fired.push('every'));
        expect(timers.liveCount(), 'the backstop is not counted').toBe(1);
        expect(timers.armedBackstops()).toEqual(['shutdown.grace']);

        timers.disposeAll();
        expect(timers.liveCount()).toBe(0);
        expect(timers.armedBackstops(), 'disposeAll leaves the backstop armed').toEqual(['shutdown.grace']);
        expect(vi.getTimerCount(), 'only the backstop is scheduled').toBe(1);
        // A backstop is armed even after disposeAll: a safety net is never refused.
        timers.backstop('test.late-backstop', 9_000, () => fired.push('late-backstop'));
        expect(timers.armedBackstops()).toEqual(['shutdown.grace', 'test.late-backstop']);

        vi.advanceTimersByTime(7_999);
        expect(fired).toEqual([]);
        vi.advanceTimersByTime(1);
        expect(fired).toEqual(['grace']);
        expect(timers.armedBackstops()).toEqual(['test.late-backstop']);
        vi.advanceTimersByTime(1_000);
        expect(fired).toEqual(['grace', 'late-backstop']);
        expect(timers.armedBackstops()).toEqual([]);
    });
});
