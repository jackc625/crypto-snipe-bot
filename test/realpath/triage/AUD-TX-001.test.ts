// test/realpath/triage/AUD-TX-001.test.ts
// Phase 23 plan 23-09 Task 2 (AUDIT-02, SPEC nonce constraint): RC-10 (a), re-entrancy.
// src/utils/nonceAuthority.ts withNonceLock is a per-wallet promise chain: it reads the wallet's
// tail, chains the new op after it (prior.catch(() => {}).then(op)) and stores the new tail. It
// records nothing about who holds the lock, so an op that takes the same wallet's lock again from
// inside its own body queues behind itself: the nested acquire waits for the outer op to settle,
// and the outer op waits for the nested acquire. Every later op for that wallet then queues behind
// the outer one. This shipped once already (CR-01, documented at src/exitEngine.ts, the worker's
// outer lock around executeFullSell); the fix then removed the outer lock, it did not detect
// nesting. No production path nests today (the finding's sibling check traced all 12 lock sites);
// the defect is the missing guard, which is what this file proves on the real module.
//
// Proof on the real lock: the graph's own withNonceLock (fixtures/AUD-TX-002-lock.ts; the same
// instance every buy and exit of the loaded graph uses). An outer op for the scenario wallet calls
// withNonceLock for the same wallet inside its body; a third op for the wallet is queued after it.
// Over a stated window of 30 minutes of fake time, expectStillPending watches the outer call and
// the third op together.
//
// What is measured: whether the outer call settled and the third op started within the window.
// Correct: the nested acquire is detected (it throws, so the outer call settles with that error,
// or the lock is re-entrant for its holder, so the nested op runs), and the third op then starts.
// Today: neither settles nor starts within the window. Both fix shapes on card OD-17 read "looks
// fixed" (D-08; a throw-on-nested-acquire mutation of src/utils/nonceAuthority.ts was run, src
// restored byte for byte). The result is a bounded observation over the window, never "forever".
//
// Control (same file): the same nested shape on two different wallets completes at once, and the
// third op starts: the lock is per wallet, and only a same-wallet nesting deadlocks.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.
//
// Phase 24 plan 24-05 (OD-17, D-02, AC-21): converted to fixedBug. The ruling chose "throw": a
// nested acquire fails at once with NonceLockError NONCE_LOCK_REENTRANT and one error log line
// op nonce.lock.reentrant, the outer call settles with that error, and the wallet's later op runs.
// The second test (detached-acquire-during-hold, Pitfall 3) pins the other half of the rule: a
// continuation created inside a locked op that asks for the lock while the op still holds it is
// refused the same way, and one that asks after the release gets the lock. It uses a setTimeout
// callback bound to its creation context with AsyncResource.bind: Node's real Timeout runs its
// callback in the async context setTimeout was called in, but Vitest's fake clock calls timer
// callbacks from the clock's tick (measured on Node 22.16.0 with the harness's toFake list: an
// AsyncLocalStorage store set around setTimeout read undefined inside the fake-timer callback, and
// "inside" in a promise continuation), so the binding reproduces what the bot sees on real timers.

import { AsyncResource } from 'node:async_hooks';
import { describe, expect, it } from 'vitest';
import { Wallet, ethers } from 'ethers';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, expectStillPending, stepUntil, stepUntilTrue } from '../harness/world.ts';
import { graphWithNonceLock } from './fixtures/AUD-TX-002-lock.ts';
import { must } from '../../helpers/must.ts';

const WINDOW_MS = 30 * 60_000;

interface Tracked<T> {
    promise: Promise<T>;
    settled(): boolean;
    outcome(): 'pending' | 'fulfilled' | 'rejected';
    error(): unknown;
}

function track<T>(promise: Promise<T>): Tracked<T> {
    let state: 'pending' | 'fulfilled' | 'rejected' = 'pending';
    let err: unknown;
    promise.then(
        () => (state = 'fulfilled'),
        (e: unknown) => {
            state = 'rejected';
            err = e;
        },
    );
    return { promise, settled: () => state !== 'pending', outcome: () => state, error: () => err };
}

/** The `code` of a NonceLockError (or any error carrying a string code), else null. */
function errorCode(e: unknown): string | null {
    if (e && typeof e === 'object' && typeof (e as { code?: unknown }).code === 'string') return (e as { code: string }).code;
    return null;
}

describe('AUD-TX-001: withNonceLock has no owner tracking, so a nested same-wallet acquire never settles (RC-10 re-entrancy)', () => {
    it('nested-acquire-never-settles: a same-wallet acquire inside a withNonceLock op leaves the outer call unsettled and a later op for the wallet unstarted within a 30-minute fake-time window', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const withNonceLock = await graphWithNonceLock();
        const wallet = sc.wallet.address;
        let outerStarted = false;
        let nestedRan = false;
        let thirdStartedAt: number | null = null;
        const outer = track(
            withNonceLock(sc.ctx.chain.name, wallet, async () => {
                outerStarted = true;
                // The same wallet, spelled the way a checksummed caller spells it (keys are lowercased).
                await withNonceLock(sc.ctx.chain.name, ethers.getAddress(wallet), async () => {
                    nestedRan = true;
                    return 'nested';
                });
                return 'outer';
            }),
        );
        const third = track(
            withNonceLock(sc.ctx.chain.name, wallet.toLowerCase(), async () => {
                thirdStartedAt = Date.now();
                return 'third';
            }),
        );
        // Either settling ends the watch; expectStillPending throws only when one did.
        const either = Promise.race([
            outer.promise.then(
                () => undefined,
                () => undefined,
            ),
            third.promise.then(
                () => undefined,
                () => undefined,
            ),
        ]);
        const start = Date.now();
        let settledInWindow = false;
        try {
            await expectStillPending(either, WINDOW_MS, { stepMs: 1_000, what: 'the outer call and the third op for the wallet' });
        } catch (e) {
            if (!outer.settled() && !third.settled()) throw e;
            settledInWindow = true;
        }
        // Let a settled outer call hand the lock on, so a fix shows the third op starting too.
        if (settledInWindow)
            await stepUntil(
                third.promise.then(
                    () => undefined,
                    () => undefined,
                ),
                { maxSteps: 100 },
            );

        // closes-finding: AUD-TX-001
        fixedBug(ctx, 'AUD-TX-001', {
            claim: 'nested-acquire-never-settles',
            correct: { outerCallSettled: true, outerErrorCode: 'NONCE_LOCK_REENTRANT', laterOperationStarted: true },
            actual: {
                outerCallSettled: outer.settled(),
                outerErrorCode: errorCode(outer.error()),
                // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
                laterOperationStarted: thirdStartedAt !== null,
            },
        });

        expect(settledInWindow).toBe(true);
        expect(Date.now() - start).toBeLessThan(WINDOW_MS);
        expect(outerStarted).toBe(true);
        expect(nestedRan).toBe(false);
        expect(outer.outcome()).toBe('rejected');
        expect(third.outcome()).toBe('fulfilled');
        // The refusal is reported: exactly one error line, op nonce.lock.reentrant, naming the holder.
        const problems = recordedLogs().filter((l) => l.level === 'warn' || l.level === 'error' || l.level === 'fatal');
        expect(problems.map((l) => [l.level, l.obj?.op])).toEqual([['error', 'nonce.lock.reentrant']]);
        expect(must(problems[0], 'problems[0]').obj).toMatchObject({ wallet: wallet.toLowerCase(), heldBy: 'unnamed', requestedBy: 'unnamed' });
        expect(recordedAlerts()).toEqual([]);
        expect(thirdStartedAt).not.toBeNull();
    });

    it('detached-acquire-during-hold: a continuation created inside a locked op is refused while the op holds the lock and gets the lock after the release', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const withNonceLock = await graphWithNonceLock();
        const wallet = sc.wallet.address;
        const start = Date.now();
        let duringHold: Tracked<string> | null = null;
        let afterRelease: Tracked<string> | null = null;
        let releasedAt: number | null = null;
        const outer = track(
            withNonceLock(sc.ctx.chain.name, wallet, async () => {
                // Fire-and-forget work started inside the hold (see the file header for the binding).
                setTimeout(
                    AsyncResource.bind(() => {
                        duringHold = track(withNonceLock(sc.ctx.chain.name, wallet, async () => 'during'));
                    }),
                    1_000,
                );
                setTimeout(
                    AsyncResource.bind(() => {
                        afterRelease = track(withNonceLock(sc.ctx.chain.name, wallet, async () => 'after'));
                    }),
                    10_000,
                );
                // The outer op holds the lock for 5 s of fake time.
                await new Promise<void>((r) => setTimeout(r, 5_000));
                releasedAt = Date.now();
                return 'outer';
            }),
        );
        // A bounded window: 20 s of fake time in 500 ms steps; nothing is awaited without a bound.
        await stepUntilTrue(() => Date.now() - start >= 20_000, { stepMs: 500, maxSteps: 41, what: '20 s of fake time' });
        const outcomeOf = (t: Tracked<string> | null): string => {
            if (t === null) return 'not-started';
            if (t.outcome() === 'rejected') return `rejected:${errorCode(t.error()) ?? 'other'}`;
            return t.outcome();
        };

        fixedBug(ctx, 'AUD-TX-001', {
            claim: 'detached-acquire-during-hold',
            correct: { duringHold: 'rejected:NONCE_LOCK_REENTRANT', afterRelease: 'fulfilled' },
            actual: { duringHold: outcomeOf(duringHold), afterRelease: outcomeOf(afterRelease) },
        });

        expect(outer.outcome()).toBe('fulfilled');
        expect(releasedAt).toBe(start + 5_000);
        const problems = recordedLogs().filter((l) => l.level === 'warn' || l.level === 'error' || l.level === 'fatal');
        expect(problems.map((l) => [l.level, l.obj?.op])).toEqual([['error', 'nonce.lock.reentrant']]);
    });

    it('control: the same nested shape on two different wallets completes at once and the later op for the first wallet starts', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const withNonceLock = await graphWithNonceLock();
        const wallet = sc.wallet.address;
        const other = new Wallet(ethers.id('realpath.plan-23-09.other-wallet')).address;
        let nestedRan = false;
        const outer = withNonceLock(sc.ctx.chain.name, wallet, async () => {
            await withNonceLock(sc.ctx.chain.name, other, async () => {
                nestedRan = true;
            });
            return 'outer';
        });
        const third = withNonceLock(sc.ctx.chain.name, wallet, async () => 'third');
        expect(await stepUntil(outer, { maxSteps: 10 })).toBe('outer');
        expect(await stepUntil(third, { maxSteps: 10 })).toBe('third');
        expect(nestedRan).toBe(true);
    });
});
