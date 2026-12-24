// test/realpath/modules/submission/sendRun.ts
// Phase 28 plan 28-20 (TEST-06, D-07, D-08): helpers shared by the submission module tests of this folder, taken from
// the characterization files (test/realpath/characterization/flashbotsStrategy.test.ts and its siblings), which each
// keep their own copy. Nothing here mocks anything: a send runs on the scenario's own graph, inside the graph's real
// withNonceLock, against the FakeNode and its relay.

import { recordedLogs } from '../../harness/capture.ts';
import { stepFor, type Scenario } from '../../harness/world.ts';

type TxManagerModule = typeof import('../../../../src/submission/txManager.ts');
type NonceAuthorityModule = typeof import('../../../../src/infra/concurrency/nonceAuthority.ts');

/** The graph's own module instances (loadGraph ran vi.resetModules first). */
export async function graphModules(): Promise<{ tx: TxManagerModule; lock: NonceAuthorityModule }> {
    return {
        tx: await import('../../../../src/submission/txManager.ts'),
        lock: await import('../../../../src/infra/concurrency/nonceAuthority.ts'),
    };
}

export interface Run<T> {
    done(): boolean;
    value(): T | Error | undefined;
}

/** Follow a promise without awaiting it: whether it ended, and its value or error. */
export function track<T>(p: Promise<T>): Run<T> {
    let done = false;
    let value: T | Error | undefined;
    p.then(
        (v) => {
            done = true;
            value = v;
        },
        (e: unknown) => {
            done = true;
            value = e instanceof Error ? e : new Error(String(e));
        },
    );
    return { done: () => done, value: () => value };
}

/** Run `body` inside the scenario wallet's real routine wallet lock (the graph's own withNonceLock). */
export async function underLock<T>(sc: Scenario, body: () => Promise<T>, op = 'exit.sell'): Promise<Run<T>> {
    const { lock } = await graphModules();
    return track(lock.withNonceLock(sc.ctx.chain.name, sc.ctx.wallet.address, body, { op }));
}

/** Step fake time, mining an empty block every 12 s while `mining()` holds, until `until()` holds (throws past `maxMs`). */
export async function drive(sc: Scenario, until: () => boolean, what: string, maxMs = 300_000, mining: () => boolean = () => true): Promise<void> {
    const end = Date.now() + maxMs;
    let next = Date.now() + 12_000;
    while (!until()) {
        if (Date.now() >= end) throw new Error(`drive: ${what} did not happen within ${String(maxMs)} virtual ms`);
        await stepFor(250, 50);
        if (Date.now() >= next) {
            if (mining()) sc.node.mine({ include: [] });
            next = Date.now() + 12_000;
        }
    }
}

/** The bundle transactions the relay received, in order (one entry per signed attempt). */
export function bundles(sc: Scenario): string[] {
    return sc.node.submitted.filter((s) => s.route === 'bundle').map((s) => s.hash);
}

/** The scenario wallet's public transactions the node received, in order. */
export function publicSends(sc: Scenario): string[] {
    const w = sc.wallet.address.toLowerCase();
    return sc.node.submitted.filter((s) => s.route === 'public' && (s.tx.from ?? '').toLowerCase() === w).map((s) => s.hash);
}

/** The relay calls of one method, in order. */
export function relayCalls(sc: Scenario, method: string): Array<{ params: unknown; headers?: Record<string, string> }> {
    return sc.node.relay.filter((r) => r.method === method);
}

/** The first params object of a relay call (eth_sendBundle and eth_callBundle send one). */
export function firstParam(call: { params: unknown }): Record<string, unknown> {
    const p: unknown = Array.isArray(call.params) ? (call.params as unknown[])[0] : undefined;
    if (typeof p !== 'object' || p === null) throw new Error('firstParam: the relay call carries no params object');
    return p as Record<string, unknown>;
}

/** The log objects of one op, in order. */
export function ops(op: string): Array<Record<string, unknown>> {
    return recordedLogs().flatMap((l) => (l.obj?.op === op ? [l.obj] : []));
}
