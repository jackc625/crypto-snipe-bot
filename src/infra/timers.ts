// src/infra/timers.ts
//
// Phase 27 plan 27-20 (QUAL-05; AC-40, AC-41, AC-42; CONTEXT D-12, D-17; RESEARCH Pattern 9, Pitfalls 10-12):
// the disposables registry. Every timer the bot creates goes through it: one-shot timeouts (once, delay),
// repeating intervals (every) and immediates (immediate), each under a dotted name (`<area>.<purpose>`, the
// D-ALERTS op style) that names it in logs. Outside this file no src/ module calls a timer global
// (test/unit/timerBan.test.ts parses src/ and fails on one).
//
//   - The timer globals are looked up on globalThis at each call, never captured at import, so fake timers
//     a test installs after this module loaded still intercept (Pitfall 12: the real-path harness pins its
//     recordings on fake timers).
//   - Each handle keeps the unref behavior its call site had: `unref: true` unrefs it the moment it is
//     created (guarded, since a shim may lack unref), as the call sites did themselves before.
//   - A handle is live from its creation until it fires (a one-shot or an immediate), or until clear() or
//     disposeAll() stops it. liveCount() counts the live handles: process.getActiveResourcesInfo() cannot see
//     an unref'd timer (Pitfall 10), so the zero-timers check after shutdown (AC-41) asserts this count too.
//   - disposeAll() stops every live handle and closes the registry. The shutdown cleanup calls it after the
//     drains and right before it closes the database (AC-42, src/app/shutdown.ts runShutdownCleanup). A
//     request after that is not started: it is logged at warn with its name and gets an inert handle (a
//     delay never resolves), because nothing may run against a database that is closing.
//   - backstop() is the one exception (D-17): a named, always unref'd timeout that disposeAll() leaves armed
//     and liveCount() does not count. The two-stage shutdown arms its force-exit timer with it
//     ('shutdown.grace') before the cleanup starts, so a cleanup that hangs (closeDb included) still exits; it
//     ends with the process. A backstop is armed even after disposeAll(): refusing a safety net is never safer.

import { logger } from './logger.ts';

/** A one-shot or repeating timer handle (Node's Timeout, or the fake-timer object a test installed). */
export type TimerHandle = NodeJS.Timeout;
/** An immediate's handle. */
export type ImmediateHandle = NodeJS.Immediate;

type Kind = 'once' | 'every' | 'immediate' | 'backstop';

interface TimerOptions {
    /** Unref the handle when it is created, so it never keeps the process alive on its own. */
    unref?: boolean;
}

/** The live handles (one-shots and immediates until they fire), each with its name and kind. */
const live = new Map<object, { name: string; kind: Kind }>();
/** The armed backstops, by name (D-17): never disposed, never counted. */
const backstops = new Map<object, string>();
/** Every handle's kind, kept after it fires, so clear() always calls the matching clear function. */
const kinds = new WeakMap<object, Kind>();
/** The handles requests after disposeAll got: nothing to stop. */
const inertHandles = new WeakSet();
let disposed = false;

function unrefHandle(handle: { unref?: () => unknown }): void {
    if (typeof handle.unref === 'function') handle.unref();
}

/** The handle a request after disposeAll gets: started nothing, and every method a caller uses is a no-op. */
function inert(name: string, kind: Kind): TimerHandle & ImmediateHandle {
    logger.warn({ op: 'timers.after-dispose', name, kind }, 'A timer was requested after the shutdown disposed every timer; it was not started');
    const handle = {
        unref: () => handle,
        ref: () => handle,
        hasRef: () => false,
        refresh: () => handle,
    };
    inertHandles.add(handle);
    return handle as unknown as TimerHandle & ImmediateHandle;
}

/** Stop one handle with the clear function of its kind (a fake-timer clock refuses a mismatched one). */
function stop(handle: object, kind: Kind | undefined): void {
    if (kind === 'immediate') globalThis.clearImmediate(handle as ImmediateHandle);
    else if (kind === 'every') globalThis.clearInterval(handle as TimerHandle);
    else globalThis.clearTimeout(handle as TimerHandle);
}

function track(handle: object, name: string, kind: Kind): void {
    live.set(handle, { name, kind });
    kinds.set(handle, kind);
}

/** A one-shot's or an immediate's firing: the handle leaves the live set, then `fn` runs (synchronously, in the same turn). */
function fire(handle: object, fn: () => void): void {
    live.delete(handle);
    fn();
}

/** Run `fn` once after `ms` (setTimeout). */
export function once(name: string, ms: number, fn: () => void, opts: TimerOptions = {}): TimerHandle {
    if (disposed) return inert(name, 'once');
    const handle: TimerHandle = globalThis.setTimeout(() => {
        fire(handle, fn);
    }, ms);
    track(handle, name, 'once');
    if (opts.unref) unrefHandle(handle);
    return handle;
}

/** Run `fn` every `ms` until cleared (setInterval). The callback is passed through as given. */
export function every(name: string, ms: number, fn: () => unknown, opts: TimerOptions = {}): TimerHandle {
    if (disposed) return inert(name, 'every');
    const handle: TimerHandle = globalThis.setInterval(fn, ms);
    track(handle, name, 'every');
    if (opts.unref) unrefHandle(handle);
    return handle;
}

/**
 * Run `fn` once on the next turn of the event loop (setImmediate).
 *
 * @public No src/ module schedules an immediate today; the AC-40 ban (test/unit/timerBan.test.ts) sends any future one
 * here. Read by test/unit/infra/timers.test.ts through a dynamic import knip cannot follow.
 */
export function immediate(name: string, fn: () => void, opts: TimerOptions = {}): ImmediateHandle {
    if (disposed) return inert(name, 'immediate');
    const handle: ImmediateHandle = globalThis.setImmediate(() => {
        fire(handle, fn);
    });
    track(handle, name, 'immediate');
    if (opts.unref) unrefHandle(handle);
    return handle;
}

/** A promise that resolves after `ms` on a one-shot timer of this registry (unref'd when asked). */
export function delay(name: string, ms: number, opts: TimerOptions = {}): Promise<void> {
    return new Promise<void>((resolve) => {
        once(name, ms, resolve, opts);
    });
}

/**
 * D-17: a named timeout that is always unref'd, that disposeAll leaves armed and that liveCount does not count.
 * Only the shutdown force-exit timer uses it ('shutdown.grace').
 */
export function backstop(name: string, ms: number, fn: () => void): TimerHandle {
    const handle: TimerHandle = globalThis.setTimeout(() => {
        backstops.delete(handle);
        fn();
    }, ms);
    backstops.set(handle, name);
    kinds.set(handle, 'backstop');
    unrefHandle(handle);
    return handle;
}

/** Stop a handle this registry created (any kind); null, undefined and a spent handle are no-ops. */
export function clear(handle: TimerHandle | ImmediateHandle | null | undefined): void {
    if (handle === null || handle === undefined || inertHandles.has(handle)) return;
    live.delete(handle);
    backstops.delete(handle);
    stop(handle, kinds.get(handle));
}

/**
 * Stop every live handle and close the registry (AC-42): a later request is logged and not started. The armed
 * backstops stay armed (D-17). The shutdown cleanup calls it after the drains and before closeDb.
 */
export function disposeAll(): void {
    disposed = true;
    for (const [handle, { kind }] of live) stop(handle, kind);
    live.clear();
}

/** How many handles are live (the backstops excluded, D-17). */
export function liveCount(): number {
    return live.size;
}

/** The names of the live handles, for a check that reports what is still running. */
export function liveNames(): string[] {
    return [...live.values()].map((e) => e.name);
}

/** The names of the armed backstops (D-17: excluded from liveCount and disposeAll by name). */
export function armedBackstops(): string[] {
    return [...backstops.values()];
}

/** Whether disposeAll has run in this module instance. */
export function isDisposed(): boolean {
    return disposed;
}
