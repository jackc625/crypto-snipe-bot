// test/realpath/nonceLock.test.ts
// Phase 24 plan 24-05 Task 6 (AUD-TX-003; OD-17, rulings D-06 and D-02; AC-22, AC-23, AC-24): the
// wallet nonce lock on the real path. Every case drives the graph's own withNonceLock
// (fixtures/AUD-TX-002-lock.ts graphWithNonceLock, the instance every buy and exit of the loaded
// graph uses) on the harness's fake clock, so each bound is reached by stepping time, never by a
// sleep, and every observation is a bounded window.
//
// Cases (commit A, D-06 bounded waits; the AC-24 priority-lane cases land with commit B):
//   - AC-22 routine: a routine waiter behind a holder kept past NONCE_LOCK_WAIT_MS (test/.env.test:
//     450000) rejects with NONCE_LOCK_WAIT_TIMEOUT exactly at the bound, one alert names the wallet
//     and a remediation pointer, one error log has op nonce.lock.wait-timeout, and after the holder
//     releases the timed-out op's body never runs.
//   - AC-22 priority: the same for a priority-lane waiter at NONCE_LOCK_PRIORITY_WAIT_MS (150000).
//   - AC-22 abandoned caller: an anti-rug exit dispatched through the real src/anti-rug/exitTrigger.ts
//     path (a real rug of a held position) queues behind a test-op holder that keeps the wallet lock
//     past WATCHDOG_BUDGET_MS (60000). When the exit's watchdog fires its lock waiter is removed at
//     once (op nonce.lock.wait-aborted, stage queued), and after the holder releases no approval or
//     sell of that position is sent for the abandoned dispatch.
//   - AC-23: wallet A held for the whole window, an op on wallet B starts and finishes at once.
//   - Grant boundary (review L130@0b6e6a0): (i) a waiter whose wait timer is due on the same tick on
//     which the holder releases, in both orders, ends exactly one of granted-and-ran or
//     rejected-and-never-ran, and the lock passes on to the next waiter; (ii) a waiter whose signal
//     aborts after the release granted it the lock but before its op's first statement never runs,
//     rejects NONCE_LOCK_ABORTED (stage granted), and the lock passes straight to the next waiter.
//
// AUD-TX-028 limit (plan notes): nothing here holds a read on a chain's HTTP provider. The holders
// are test ops whose bodies await a promise the test controls, so no RPC call is stalled.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256, Transaction, Wallet, getAddress } from 'ethers';
import type { OpEntry, SubmitEntry } from './harness/capture';
import { recordedAlerts, recordedLogs } from './harness/capture';
import { encodeResult } from './harness/chain';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from './harness/world';
import { driveChain, heldPosition } from './triage/fixtures/AUD-API-001-dashboard-sell';
import { ERC20, buyRow, exitQuotes, opLogged, subscribedTo } from './triage/fixtures/AUD-EXIT-002-position';
import { decodeSellRaw, sellRouterOf } from './triage/fixtures/AUD-EXIT-001-sell-path';
import { pullLiquidity } from './triage/fixtures/AUD-EXIT-014-rug';
import { graphWithNonceLock, missBundlesUntil } from './triage/fixtures/AUD-TX-002-lock';
import { secondLaunch } from './triage/fixtures/AUD-TX-003-second-launch';

const ROUTINE_BOUND_MS = 450_000;
const PRIORITY_BOUND_MS = 150_000;
const WATCHDOG_MS = 60_000;
const APPROVE = ERC20.getFunction('approve')!.selector;

interface Tracked<T> {
    promise: Promise<T>;
    outcome(): 'pending' | 'fulfilled' | 'rejected';
    error(): unknown;
    settledAt(): number | null;
}

function track<T>(promise: Promise<T>): Tracked<T> {
    let state: 'pending' | 'fulfilled' | 'rejected' = 'pending';
    let err: unknown;
    let at: number | null = null;
    promise.then(
        () => {
            state = 'fulfilled';
            at = Date.now();
        },
        (e: unknown) => {
            state = 'rejected';
            err = e;
            at = Date.now();
        },
    );
    return { promise, outcome: () => state, error: () => err, settledAt: () => at };
}

function errorCode(e: unknown): string | null {
    if (e && typeof e === 'object' && typeof (e as { code?: unknown }).code === 'string') return (e as { code: string }).code;
    return null;
}

/** A holder op the test releases: its body awaits a promise the test controls (no RPC call). */
function controlledBody(): { body: () => Promise<void>; release(): void } {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    return { body: () => gate, release: () => open() };
}

function opsAt(sc: Scenario, op: string, from = 0): OpEntry[] {
    return sc.timeline.entries.slice(from).filter((e): e is OpEntry => e.kind === 'op' && e.op === op);
}

function logsOf(op: string, from: number) {
    return recordedLogs()
        .slice(from)
        .filter((l) => l.obj?.op === op);
}

describe('nonce lock: bounded waits remove the waiter (D-06, AC-22) and wallets are independent (AC-23)', () => {
    it('AC-22 routine: a routine waiter rejects NONCE_LOCK_WAIT_TIMEOUT at NONCE_LOCK_WAIT_MS with one alert and one log, and never runs after the holder releases', async () => {
        await createScenario({ chain: 'eth', dexType: 'v2' });
        const withNonceLock = await graphWithNonceLock();
        const wallet = Wallet.createRandom().address;
        const logFrom = recordedLogs().length;
        const alertFrom = recordedAlerts().length;
        const h = controlledBody();
        const holder = track(withNonceLock(wallet, h.body, { op: 'test.holder' }));
        const queuedAt = Date.now();
        let bodyRan = false;
        const waiter = track(
            withNonceLock(wallet, async () => {
                bodyRan = true;
            }, { op: 'test.routine-waiter' }),
        );
        await stepFor(ROUTINE_BOUND_MS - 1_000, 1_000);
        expect(waiter.outcome()).toBe('pending');
        await stepFor(2_000, 100);
        expect(waiter.outcome()).toBe('rejected');
        expect(errorCode(waiter.error())).toBe('NONCE_LOCK_WAIT_TIMEOUT');
        expect(waiter.settledAt()! - queuedAt).toBe(ROUTINE_BOUND_MS);
        h.release();
        await Promise.allSettled([holder.promise, waiter.promise]);
        await stepFor(1_000, 100);
        expect(holder.outcome()).toBe('fulfilled');
        expect(bodyRan).toBe(false);
        const logs = logsOf('nonce.lock.wait-timeout', logFrom);
        expect(logs.map((l) => [l.level, l.obj?.wallet, l.obj?.heldBy, l.obj?.requestedBy, l.obj?.boundMs, l.obj?.boundKey])).toEqual([
            ['error', wallet.toLowerCase(), 'test.holder', 'test.routine-waiter', ROUTINE_BOUND_MS, 'NONCE_LOCK_WAIT_MS'],
        ]);
        const alerts = recordedAlerts().slice(alertFrom);
        expect(alerts).toHaveLength(1);
        expect(String(alerts[0].message)).toContain(wallet.toLowerCase());
        expect(String(alerts[0].message)).toContain('Remediation');
        expect(String(alerts[0].message)).toContain('NONCE_LOCK_WAIT_MS');
    });

    it('AC-22 priority: a priority-lane waiter rejects NONCE_LOCK_WAIT_TIMEOUT at NONCE_LOCK_PRIORITY_WAIT_MS and never runs', async () => {
        await createScenario({ chain: 'eth', dexType: 'v2' });
        const withNonceLock = await graphWithNonceLock();
        const wallet = Wallet.createRandom().address;
        const logFrom = recordedLogs().length;
        const alertFrom = recordedAlerts().length;
        const h = controlledBody();
        const holder = track(withNonceLock(wallet, h.body, { op: 'test.holder' }));
        const queuedAt = Date.now();
        let bodyRan = false;
        const waiter = track(
            withNonceLock(wallet, async () => {
                bodyRan = true;
            }, { lane: 'priority', op: 'test.priority-waiter' }),
        );
        await stepFor(PRIORITY_BOUND_MS - 1_000, 1_000);
        expect(waiter.outcome()).toBe('pending');
        await stepFor(2_000, 100);
        expect(errorCode(waiter.error())).toBe('NONCE_LOCK_WAIT_TIMEOUT');
        expect(waiter.settledAt()! - queuedAt).toBe(PRIORITY_BOUND_MS);
        h.release();
        await Promise.allSettled([holder.promise, waiter.promise]);
        await stepFor(1_000, 100);
        expect(bodyRan).toBe(false);
        const logs = logsOf('nonce.lock.wait-timeout', logFrom);
        expect(logs.map((l) => [l.obj?.lane, l.obj?.boundMs, l.obj?.boundKey])).toEqual([['priority', PRIORITY_BOUND_MS, 'NONCE_LOCK_PRIORITY_WAIT_MS']]);
        expect(recordedAlerts().slice(alertFrom)).toHaveLength(1);
    });

    it('AC-23: with wallet A held for the whole window, an op on wallet B starts and finishes at once', async () => {
        await createScenario({ chain: 'eth', dexType: 'v2' });
        const withNonceLock = await graphWithNonceLock();
        const a = Wallet.createRandom().address;
        const b = Wallet.createRandom().address;
        const h = controlledBody();
        const holder = track(withNonceLock(a, h.body, { op: 'test.holder-a' }));
        const startedAt = Date.now();
        let ranAt: number | null = null;
        const opB = track(
            withNonceLock(b, async () => {
                ranAt = Date.now();
                return 'b';
            }, { op: 'test.op-b' }),
        );
        await stepFor(10, 1);
        expect(opB.outcome()).toBe('fulfilled');
        expect(ranAt).toBe(startedAt);
        await stepFor(ROUTINE_BOUND_MS, 5_000);
        expect(holder.outcome()).toBe('pending');
        h.release();
        await holder.promise;
    });
});

describe('nonce lock: the grant boundary (review L130@0b6e6a0)', () => {
    for (const order of ['release-first', 'timer-first'] as const) {
        it(`(i) ${order}: a waiter whose wait timer and the holder's release fall on the same tick ends in exactly one state, and the lock passes on`, async () => {
            await createScenario({ chain: 'eth', dexType: 'v2' });
            const withNonceLock = await graphWithNonceLock();
            const wallet = Wallet.createRandom().address;
            const logFrom = recordedLogs().length;
            const h = controlledBody();
            const holder = track(withNonceLock(wallet, h.body, { op: 'test.holder' }));
            // Both callbacks are due at the same instant; equal-time timers fire in creation order.
            if (order === 'release-first') setTimeout(() => h.release(), ROUTINE_BOUND_MS);
            let ran = false;
            const waiter = track(
                withNonceLock(wallet, async () => {
                    ran = true;
                }, { op: 'test.waiter' }),
            );
            if (order === 'timer-first') setTimeout(() => h.release(), ROUTINE_BOUND_MS);
            let nextRan = false;
            const next = track(
                withNonceLock(wallet, async () => {
                    nextRan = true;
                }, { op: 'test.next' }),
            );
            await stepFor(ROUTINE_BOUND_MS + 1_000, 1_000);
            await Promise.allSettled([holder.promise, waiter.promise, next.promise]);
            const granted = waiter.outcome() === 'fulfilled' && ran;
            const rejected = waiter.outcome() === 'rejected' && errorCode(waiter.error()) === 'NONCE_LOCK_WAIT_TIMEOUT' && !ran;
            expect(granted !== rejected, `exactly one of granted-and-ran (${granted}) or rejected-and-never-ran (${rejected})`).toBe(true);
            expect(order === 'release-first' ? granted : rejected).toBe(true);
            // A granted waiter's timer never fires afterwards (it was cleared in the grant step).
            expect(logsOf('nonce.lock.wait-timeout', logFrom)).toHaveLength(order === 'release-first' ? 0 : 1);
            // The lock was never left with no holder while a waiter remained: the next waiter ran.
            expect(next.outcome()).toBe('fulfilled');
            expect(nextRan).toBe(true);
        });
    }

    it('(ii) a waiter whose signal aborts after the release granted it the lock, before its op starts, never runs, and the lock passes straight to the next waiter', async () => {
        await createScenario({ chain: 'eth', dexType: 'v2' });
        const withNonceLock = await graphWithNonceLock();
        const wallet = Wallet.createRandom().address;
        const logFrom = recordedLogs().length;
        const caller = new AbortController();
        let open!: () => void;
        const gate = new Promise<void>((r) => (open = r));
        // The holder's last step schedules the abort two microtasks out: the holder's settle runs the
        // release (which grants the waiter) one microtask after the body returns, and the granted
        // waiter's op would start one microtask after that, so the abort lands between the grant and
        // the op's first statement.
        const holder = track(
            withNonceLock(wallet, async () => {
                await gate;
                queueMicrotask(() => queueMicrotask(() => caller.abort(new Error('the caller gave up'))));
            }, { op: 'test.holder' }),
        );
        let ran = false;
        const waiter = track(
            withNonceLock(wallet, async () => {
                ran = true;
            }, { op: 'test.waiter', signal: caller.signal }),
        );
        let nextRan = false;
        const next = track(
            withNonceLock(wallet, async () => {
                nextRan = true;
            }, { op: 'test.next' }),
        );
        open();
        await stepFor(100, 10);
        await Promise.allSettled([holder.promise, waiter.promise, next.promise]);
        expect(ran).toBe(false);
        expect(errorCode(waiter.error())).toBe('NONCE_LOCK_ABORTED');
        expect(logsOf('nonce.lock.wait-aborted', logFrom).map((l) => [l.obj?.requestedBy, l.obj?.stage])).toEqual([['test.waiter', 'granted']]);
        expect(next.outcome()).toBe('fulfilled');
        expect(nextRan).toBe(true);
    });
});

describe('nonce lock: an abandoned caller never runs later (D-06, AC-22)', () => {
    // Own time limit: about 3 minutes of fake time are stepped (a held position, a rug, the 60 s
    // watchdog, the observation window).
    it("AC-22 abandoned caller: an anti-rug exit whose watchdog fires while it waits for the wallet lock is removed from the queue at once and sends nothing after the holder releases", { timeout: 30_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true' } });
        const { node } = sc;
        expect(sc.ctx.chain.antiRug.liveExecute).toBe(true);
        const pos = await heldPosition(sc);
        const withNonceLock = await graphWithNonceLock();

        // A routine test op takes the wallet lock and keeps it past the anti-rug watchdog.
        const h = controlledBody();
        const holder = track(withNonceLock(sc.wallet.address, h.body, { op: 'test.routine-holder' }));
        await stepFor(10, 1);

        const fromLog = recordedLogs().length;
        const fromEntry = sc.timeline.entries.length;
        await pullLiquidity(sc, { removeBps: 9_500n });
        await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromLog), { what: 'the anti-rug confirm gate being scheduled', maxSteps: 2_000 });
        node.mine({ include: [] });
        await stepUntilTrue(() => opLogged('antirug.exit.dispatch', fromLog), { what: 'the anti-rug exit being dispatched', maxSteps: 2_000 });
        const dispatch = opsAt(sc, 'antirug.exit.dispatch', fromEntry)[0];
        expect(dispatch.fields.tradeId).toBe(pos.tradeId);

        await stepUntilTrue(() => opLogged('antirug.exit.bounded-abort', fromLog), { what: "the anti-rug exit's watchdog firing", stepMs: 100, maxSteps: 2_000 });
        const abortEntry = opsAt(sc, 'antirug.exit.bounded-abort', fromEntry)[0];
        expect(abortEntry.at - dispatch.at).toBe(WATCHDOG_MS);
        // Its lock waiter was removed at the same instant (stage queued: it was waiting behind the holder).
        await stepFor(10, 1);
        const aborted = opsAt(sc, 'nonce.lock.wait-aborted', fromEntry);
        expect(aborted.map((e) => [e.at - dispatch.at, e.fields.stage, e.fields.wallet])).toEqual([[WATCHDOG_MS, 'queued', sc.wallet.address.toLowerCase()]]);

        // The holder releases one second later, before the re-armed exit poll can queue anything.
        const isAExit = (e: SubmitEntry): boolean =>
            e.from === getAddress(sc.wallet.address) &&
            ((e.to === getAddress(sc.token) && Transaction.from(e.raw).data.startsWith(APPROVE)) || decodeSellRaw(e.raw, sellRouterOf(sc), sc.token) !== null);
        const submitsFrom = sc.timeline.entries.length;
        await stepFor(1_000, 100);
        h.release();
        await holder.promise;
        // Bounded window: 3 s of fake time after the release, shorter than the 5 s exit poll.
        await stepFor(3_000, 50);
        const sent = sc.timeline.entries.slice(submitsFrom).filter((e): e is SubmitEntry => e.kind === 'submit' && isAExit(e));
        expect(sent).toEqual([]);
        expect(opsAt(sc, 'exit.full.submitted', fromEntry).filter((e) => e.fields.reason === 'anti-rug')).toEqual([]);
    });
});

// ---------------------------------------------------------------------------------------------
// AC-24 (commit B, D-02): the priority lane. A buy escalation holding the wallet lock yields to an
// anti-rug exit once its in-flight attempt can no longer land, and anti-rug exits are served ahead
// of every routine waiter, in arrival order.
// ---------------------------------------------------------------------------------------------

type ASend = SubmitEntry & { what: 'approve' | 'sell' };

interface BuyHoldsLock {
    sc: Scenario<'v2'>;
    tradeId: number;
    dispatchAt: number;
    fromEntry: number;
    /** B's buy submissions (private bundles to the sushiswap router), in order. */
    bBuys(): SubmitEntry[];
    /** The wallet's approve or sell transactions of position A sent after the dispatch, in order. */
    aSends(): ASend[];
}

/**
 * Position A bought and armed; token B launched 31 s later and sniped privately, its bundles never
 * included (fixtures/AUD-TX-002-lock.ts missBundlesUntil, which mines an empty block every 12 s
 * while a wallet bundle is pending), so B's escalation holds the wallet lock; then A is rugged
 * (95 % of its liquidity pulled) and the real detector dispatches its anti-rug exit through
 * src/anti-rug/exitTrigger.ts. With `allowanceShort` false the router allowance of A is preset to
 * the maximum, so the exit needs no approval.
 */
async function buyHoldsLockWhenRugged(opts: { allowanceShort: boolean }): Promise<BuyHoldsLock> {
    const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true' } })) as Scenario<'v2'>;
    const { node } = sc;
    const b = secondLaunch(sc);
    const pos = await heldPosition(sc);
    if (!opts.allowanceShort) node.setRead(sc.token, 'allowance(address,address)', () => encodeResult(['uint256'], [MaxUint256]));
    await sc.graph.bot.startDexListener(sc.ctx, b.dex, sc.registry);
    await stepUntilTrue(() => subscribedTo(sc, b.dex.factoryAddress), { what: 'the sushiswap listener subscribing to PairCreated' });
    await stepFor(31_000, 100);
    const bRouter = getAddress(b.dex.routerAddress);
    const wallet = getAddress(sc.wallet.address);
    const entriesFrom = sc.timeline.entries.length;
    const bBuys = (): SubmitEntry[] =>
        sc.timeline.entries.slice(entriesFrom).filter((e): e is SubmitEntry => e.kind === 'submit' && e.route === 'bundle' && e.from === wallet && e.to === bRouter);
    await b.fire();
    await missBundlesUntil(sc, { until: () => bBuys().length === 1, what: "B's first private buy attempt", maxVirtualMs: 60_000 });
    const quotesBefore = exitQuotes(sc).length;
    await missBundlesUntil(sc, { until: () => exitQuotes(sc).length > quotesBefore, what: "one of A's exit-monitor polls", maxVirtualMs: 10_000 });
    const fromLog = recordedLogs().length;
    const fromEntry = sc.timeline.entries.length;
    await pullLiquidity(sc, { removeBps: 9_500n });
    await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromLog), { what: 'the anti-rug confirm gate being scheduled', maxSteps: 2_000 });
    node.mine({ include: [] });
    await stepUntilTrue(() => opLogged('antirug.exit.dispatch', fromLog), { what: 'the anti-rug exit being dispatched', maxSteps: 2_000 });
    const dispatch = opsAt(sc, 'antirug.exit.dispatch', fromEntry)[0];
    expect(dispatch.fields.tradeId).toBe(pos.tradeId);
    const aSends = (): ASend[] => {
        const out: ASend[] = [];
        for (const e of sc.timeline.entries.slice(fromEntry)) {
            if (e.kind !== 'submit' || e.from !== wallet) continue;
            if (e.to === getAddress(sc.token) && Transaction.from(e.raw).data.startsWith(APPROVE)) out.push({ ...e, what: 'approve' });
            else if (decodeSellRaw(e.raw, sellRouterOf(sc), sc.token) !== null) out.push({ ...e, what: 'sell' });
        }
        return out;
    };
    return { sc, tradeId: pos.tradeId, dispatchAt: dispatch.at, fromEntry, bBuys, aSends };
}

describe('nonce lock: the priority lane (D-02, AC-24)', () => {
    // Own time limit: about 4 minutes of fake time are stepped (a held position, a second launch, a
    // rug, the buy's yield, the sell landing).
    it('AC-24: with a buy escalation holding the wallet lock, an anti-rug sell (no approval needed) is signed before any further buy attempt', { timeout: 30_000 }, async () => {
        const r = await buyHoldsLockWhenRugged({ allowanceShort: false });
        await missBundlesUntil(r.sc, { until: () => r.aSends().length > 0, what: "A's anti-rug sell being signed", maxVirtualMs: WATCHDOG_MS });
        const first = r.aSends()[0];
        expect(first.what).toBe('sell');
        expect(first.route).toBe('bundle');
        expect(first.at - r.dispatchAt).toBeLessThan(WATCHDOG_MS);
        // No further buy attempt was signed before it (B made one attempt, then yielded).
        expect(r.bBuys()).toHaveLength(1);
        expect(r.bBuys().every((e) => e.at < first.at)).toBe(true);
        expect(opsAt(r.sc, 'mev.escalation.preempted', r.fromEntry)).toHaveLength(1);
        // B's bundle never consumed its nonce, so the sell signs on it.
        expect(first.nonce).toBe(r.bBuys()[0].nonce);
        await driveChain(r.sc, { mode: 'land', until: () => buyRow(r.sc)!.status === 'sold', what: "A's anti-rug sell landing" });
        expect(r.bBuys()).toHaveLength(1);
        expect(opsAt(r.sc, 'buy.preempted-by-antirug', r.fromEntry)).toHaveLength(1);
    });

    it('AC-24 with an exit-time approval: the approval and then the sell of the anti-rug exit are both signed before any further buy attempt', { timeout: 30_000 }, async () => {
        const r = await buyHoldsLockWhenRugged({ allowanceShort: true });
        await missBundlesUntil(r.sc, { until: () => r.aSends().length > 0, what: "A's exit-time approval being signed", maxVirtualMs: WATCHDOG_MS });
        expect(r.aSends()[0].what).toBe('approve');
        expect(r.aSends()[0].at - r.dispatchAt).toBeLessThan(WATCHDOG_MS);
        expect(r.aSends()[0].nonce).toBe(r.bBuys()[0].nonce);
        // The approval is mined in the next block; the sell follows on the next nonce.
        await driveChain(r.sc, { mode: 'land', until: () => r.aSends().some((e) => e.what === 'sell'), what: "A's anti-rug sell being signed after its approval" });
        const sends = r.aSends();
        expect(sends.map((e) => e.what).slice(0, 2)).toEqual(['approve', 'sell']);
        expect(sends[1].nonce).toBe(sends[0].nonce + 1);
        expect(r.bBuys()).toHaveLength(1);
        expect(r.bBuys().every((e) => e.at < sends[0].at)).toBe(true);
        await driveChain(r.sc, { mode: 'land', until: () => buyRow(r.sc)!.status === 'sold', what: "A's anti-rug sell landing" });
        expect(r.bBuys()).toHaveLength(1);
    });

    it('AC-24 arrival order: two anti-rug sells arriving in order A, B are both served before a routine sell queued earlier, A before B', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const withNonceLock = await graphWithNonceLock();
        const { nonceLockOptsForExit } = sc.graph.exitEngine;
        const wallet = Wallet.createRandom().address;
        const order: string[] = [];
        const h = controlledBody();
        const holder = track(withNonceLock(wallet, h.body, { op: 'test.holder' }));
        const routine = track(withNonceLock(wallet, async () => void order.push('routine-sell'), nonceLockOptsForExit('stop-loss', 'sell')));
        const antiRugA = track(withNonceLock(wallet, async () => void order.push('antirug-sell-A'), nonceLockOptsForExit('anti-rug', 'sell')));
        const antiRugB = track(withNonceLock(wallet, async () => void order.push('antirug-sell-B'), nonceLockOptsForExit('anti-rug', 'sell')));
        expect(nonceLockOptsForExit('anti-rug', 'approve')).toEqual({ lane: 'priority', op: 'antirug.approve' });
        expect(nonceLockOptsForExit('stop-loss', 'approve')).toEqual({ lane: 'routine', op: 'exit.approve' });
        h.release();
        await Promise.allSettled([holder.promise, routine.promise, antiRugA.promise, antiRugB.promise]);
        await stepFor(10, 1);
        expect(order).toEqual(['antirug-sell-A', 'antirug-sell-B', 'routine-sell']);
    });
});
