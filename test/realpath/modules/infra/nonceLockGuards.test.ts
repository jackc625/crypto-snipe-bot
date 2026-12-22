// test/realpath/modules/infra/nonceLockGuards.test.ts
// Phase 28 plan 28-53 (TEST-10, D-25): direct cases on the bot's own wallet lock (src/infra/concurrency/nonceAuthority.ts,
// nonceLockQueue.ts), the instance every buy and exit of the loaded graph uses, on the harness's fake clock. They cover a
// scope used after its op ended or while its lock is lent, a call outside any lock, a chain or wallet that has no name,
// and a wallet no op holds while an exit run keeps it between its acquisitions. The lending primitive itself is
// test/realpath/nonceLock.test.ts.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, type Scenario } from '../../harness/world.ts';
import { opEntries } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';
import { track } from '../submission/sendRun.ts';
import type { NonceLockScope } from '../../../../src/infra/concurrency/nonceAuthority.ts';

const ROUTINE_BOUND_MS = 450_000;
const NOT_THE_HOLDER = /lendToPriority: wallet .*: the caller \(test\.holder\) is not the active holder of the lock/;
const GRANT = { nonce: 7, payload: null };

type LockModule = typeof import('../../../../src/infra/concurrency/nonceAuthority.ts');

async function world(): Promise<{ sc: Scenario; lock: LockModule; wallet: string }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
    return { sc, lock: await import('../../../../src/infra/concurrency/nonceAuthority.ts'), wallet: sc.wallet.address };
}

/** A promise the test opens. */
function gate(): { wait: Promise<void>; open: () => void } {
    let open!: () => void;
    const wait = new Promise<void>((r) => (open = r));
    return {
        wait,
        open: () => {
            open();
        },
    };
}

/** True once `p` resolved, read after one second of fake time. */
async function resolvedWithin1s(p: Promise<void>): Promise<boolean> {
    let done = false;
    void p.then(() => (done = true));
    await stepFor(1_000, 100);
    return done;
}

describe('a lock scope that no longer holds the wallet', () => {
    it('after its op ended while another op holds the wallet: it lends nothing, steps aside for nobody, and reads no yield and no waiter', async () => {
        const { lock, wallet } = await world();
        const scopes: NonceLockScope[] = [];
        await lock.withNonceLock(
            'eth',
            wallet,
            async () => {
                scopes.push(must(lock.currentNonceLockScope('eth', wallet), 'the scope inside the op'));
            },
            { op: 'test.holder' },
        );
        const scope = must(scopes[0], 'the ended op scope');
        const next = gate();
        const holder = track(lock.withNonceLock('eth', wallet, () => next.wait, { op: 'test.next' }));
        const ran: string[] = [];
        const waiter = track(lock.withNonceLock('eth', wallet, async () => ran.push('antirug'), { lane: 'priority', op: 'antirug.sell' }));
        await stepFor(100);

        expect(scope.isActive()).toBe(false);
        expect(scope.yieldRequested()).toBe(false);
        expect(scope.priorityWaiterOps()).toEqual([]);
        expect(() => scope.lendToPriority(GRANT, () => true)).toThrow(NOT_THE_HOLDER);
        await scope.stepAside();
        expect(await resolvedWithin1s(scope.whenYieldRequested())).toBe(false);
        expect(opEntries('nonce.lock.step-aside')).toEqual([]);
        expect(lock.nonceLockHolderOp('eth', wallet)).toBe('test.next');
        expect(ran).toEqual([]);

        next.open();
        await stepFor(100);
        expect([holder.done(), waiter.done(), ran]).toEqual([true, true, ['antirug']]);
    });

    it('while its lock is lent: it cannot lend a second time or step aside, and reads no yield and no waiter, until the taker ends', async () => {
        const { lock, wallet } = await world();
        const scopes: NonceLockScope[] = [];
        const start = gate();
        const lender = track(
            lock.withNonceLock(
                'eth',
                wallet,
                async () => {
                    const scope = must(lock.currentNonceLockScope('eth', wallet), 'the lender scope');
                    scopes.push(scope);
                    await start.wait;
                    return scope.lendToPriority(GRANT, (op) => op === 'antirug.sell');
                },
                { op: 'test.holder' },
            ),
        );
        const taking = gate();
        const taker = track(lock.withNonceLock('eth', wallet, () => taking.wait, { lane: 'priority', op: 'antirug.sell' }));
        const second = track(lock.withNonceLock('eth', wallet, async () => 'second', { lane: 'priority', op: 'antirug.approve' }));
        await stepFor(100);
        start.open();
        await stepFor(100);
        const scope = must(scopes[0], 'the lender scope');
        expect(lock.nonceLockHolderOp('eth', wallet)).toBe('antirug.sell');

        expect(scope.yieldRequested()).toBe(false);
        expect(scope.priorityWaiterOps()).toEqual([]);
        expect(() => scope.lendToPriority(GRANT, () => true)).toThrow(NOT_THE_HOLDER);
        await scope.stepAside();
        expect(opEntries('nonce.lock.step-aside')).toEqual([]);
        expect(await resolvedWithin1s(scope.whenYieldRequested())).toBe(false);
        expect([lender.done(), lock.nonceLockHolderOp('eth', wallet)]).toEqual([false, 'antirug.sell']);

        taking.open();
        await stepFor(100);
        expect([taker.done(), second.done()]).toEqual([true, true]);
        expect(lender.value()).toEqual({ status: 'unused' });
    });

    it('a lend with no priority op waiting throws and names none, and a step aside with none waiting keeps the wallet', async () => {
        const { lock, wallet } = await world();
        const gaveUp = new AbortController();
        const attempt = gate();
        const seen: string[] = [];
        const sell = track(
            lock.withNonceLock(
                'eth',
                wallet,
                async () => {
                    const scope = must(lock.currentNonceLockScope('eth', wallet), 'the sell scope');
                    await attempt.wait;
                    // The anti-rug op asked for the wallet and gave up before the attempt ended.
                    await scope.stepAside();
                    seen.push(`still held: ${String(scope.isActive())}`);
                    expect(() => scope.lendToPriority(GRANT, () => true)).toThrow('no eligible priority waiter is queued (priority ops: none)');
                },
                { op: 'exit.sell' },
            ),
        );
        const antiRug = track(
            lock.withNonceLock('eth', wallet, async () => seen.push('antirug ran'), { lane: 'priority', op: 'antirug.sell', signal: gaveUp.signal }),
        );
        await stepFor(100);
        gaveUp.abort();
        await stepFor(100);
        expect(antiRug.value()).toMatchObject({ code: 'NONCE_LOCK_ABORTED' });
        attempt.open();
        await stepFor(100);
        expect([sell.done(), sell.value(), seen]).toEqual([true, undefined, ['still held: true']]);
        expect(opEntries('nonce.lock.step-aside')).toEqual([]);
    });

    it('asked for outside any lock, there is no scope', async () => {
        const { lock, wallet } = await world();
        expect(lock.currentNonceLockScope('eth', wallet)).toBeNull();
        // Inside the lock of one wallet, another wallet has no scope either.
        const inside = await lock.withNonceLock('eth', wallet, async () => lock.currentNonceLockScope('eth', '0x0000000000000000000000000000000000000001'));
        expect(inside).toBeNull();
    });
});

describe('the wallet lock refuses a key it cannot name', () => {
    it.each([
        ['an empty chain name', '', '0xabc', /the chain must be a chain name such as 'eth', got ""/],
        ['an empty wallet address', 'eth', '', /the wallet address must be a non-empty string, got ""/],
    ])('%s: withNonceLock rejects and the op never runs', async (_what, chain, address, message) => {
        const { lock } = await world();
        let ran = false;
        await expect(
            lock.withNonceLock(chain, address, async () => {
                ran = true;
            }),
        ).rejects.toThrow(message);
        expect(ran).toBe(false);
    });
});

describe('a wallet nobody holds', () => {
    it('a caller gives up in the moment it gets the free wallet: its op never runs and the wallet is free for the next op', async () => {
        const { lock, wallet } = await world();
        const caller = new AbortController();
        let ran = false;
        const first = track(
            lock.withNonceLock(
                'eth',
                wallet,
                async () => {
                    ran = true;
                },
                { op: 'exit.sell', signal: caller.signal },
            ),
        );
        // The lock is taken at once; its op starts one microtask later.
        caller.abort(new Error('the watchdog fired'));
        await stepFor(100);
        expect(first.value()).toMatchObject({ code: 'NONCE_LOCK_ABORTED', heldBy: null, requestedBy: 'exit.sell' });
        expect(opEntries('nonce.lock.wait-aborted')).toMatchObject([{ stage: 'granted', heldBy: null, reason: 'the watchdog fired' }]);
        expect(ran).toBe(false);
        expect(await lock.withNonceLock('eth', wallet, async () => 'next')).toBe('next');
    });

    it('between two steps of an anti-rug exit: a queued sell reads as waiting for nobody, one that gives up and one that times out both name nobody, and neither runs', async () => {
        const { lock, wallet } = await world();
        const h = gate();
        const holder = track(lock.withNonceLock('eth', wallet, () => h.wait, { op: 'test.holder' }));
        const ran: string[] = [];
        const ticket = lock.createNonceLockTicket();
        const timesOut = track(lock.withNonceLock('eth', wallet, async () => ran.push('timed out'), { op: 'exit.sell', ticket }));
        const caller = new AbortController();
        const givesUp = track(lock.withNonceLock('eth', wallet, async () => ran.push('gave up'), { op: 'exit.approve', signal: caller.signal }));

        // Shortly before the routine wait bound the anti-rug exit asks for the wallet and runs its first step.
        await stepFor(ROUTINE_BOUND_MS - 20_000, 1_000);
        const run = lock.createNonceLockTicket();
        const approval = track(
            lock.withNonceLock('eth', wallet, async () => ran.push('antirug approval'), { lane: 'priority', op: 'antirug.approve', ticket: run }),
        );
        await stepFor(1_000, 100);
        h.open();
        await stepFor(100);
        expect([holder.done(), approval.done(), ran]).toEqual([true, true, ['antirug approval']]);
        expect(lock.nonceLockHolderOp('eth', wallet)).toBeNull();
        expect(lock.ticketLockWait(ticket)).toEqual({ holderOp: null });

        caller.abort();
        await stepFor(100);
        expect(givesUp.value()).toMatchObject({ code: 'NONCE_LOCK_ABORTED', heldBy: null });

        const alertsFrom = recordedAlerts().length;
        const logsFrom = recordedLogs().length;
        await stepFor(20_000, 1_000);
        expect(timesOut.value()).toMatchObject({ code: 'NONCE_LOCK_WAIT_TIMEOUT', heldBy: null, requestedBy: 'exit.sell' });
        expect(opEntries('nonce.lock.wait-timeout', logsFrom)).toMatchObject([{ heldBy: null, boundMs: ROUTINE_BOUND_MS }]);
        const alerts = recordedAlerts().slice(alertsFrom);
        expect(alerts).toHaveLength(1);
        expect(alerts[0]?.message).toContain('held by nobody');
        expect(alerts[0]?.message).toContain('(op unknown)');

        run.finish();
        await stepFor(100);
        expect(ran).toEqual(['antirug approval']);
        expect(await lock.withNonceLock('eth', wallet, async () => 'next')).toBe('next');
    });
});
