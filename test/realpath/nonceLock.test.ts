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
//     past the exit's give-up bound (src/exitEngine.ts exitGiveUpMs, the anti-rug ladder bound with
//     WATCHDOG_BUDGET_MS as its floor, plan 24-27 AUD-EXIT-032). When the exit's watchdog fires its
//     lock waiter is removed at once (op nonce.lock.wait-aborted, stage queued), and after the holder
//     releases no approval or sell of that position is sent for the abandoned dispatch. The case raises
//     NONCE_LOCK_PRIORITY_WAIT_MS past that bound so the watchdog, not the lock's own wait bound, ends
//     the wait.
//   - AC-23: wallet A held for the whole window, an op on wallet B starts and finishes at once.
//   - Grant boundary (review L130@0b6e6a0): (i) a waiter whose wait timer is due on the same tick on
//     which the holder releases, in both orders, ends exactly one of granted-and-ran or
//     rejected-and-never-ran, and the lock passes on to the next waiter; (ii) a waiter whose signal
//     aborts after the release granted it the lock but before its op's first statement never runs,
//     rejects NONCE_LOCK_ABORTED (stage granted), and the lock passes straight to the next waiter.
//
//   - Promotion (AUD-EXIT-014, OD-45, D-03; plan check round 3), each with a ticket-holding routine
//     waiter (op exit.sell) queued behind a test-op holder: (p1) the re-armed timer after a promotion
//     rejects at the priority bound from the promotion and the waiter never runs; (p2) an abort after
//     a promotion removes the waiter at once; (p3) a repeat promote() changes nothing (place, op,
//     timer); (p4) a promotion racing the routine timer or the grant on the same tick, both orders,
//     ends in exactly one state; (p5) arrival order against anti-rug waiters queued before and after
//     the promotion.
//   - Step-aside (AUD-EXIT-014, D-03): a routine stop-loss private sell whose attempt can no longer
//     land steps aside for a priority-lane op that consumes the wallet nonce, then resumes at the
//     re-read nonce: the resumed attempt lands as the one sell, or misses and the public fallback
//     still sells (no lost-race alarm, no inconclusive no-double-sell guard).
//
// AUD-TX-028 limit (plan notes): nothing here holds a read on a chain's HTTP provider. The holders
// are test ops whose bodies await a promise the test controls, so no RPC call is stalled.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256, Transaction, Wallet, getAddress } from 'ethers';
import type { OpEntry, SubmitEntry } from './harness/capture.ts';
import { recordedAlerts, recordedLogs } from './harness/capture.ts';
import { encodeResult } from './harness/chain.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from './harness/world.ts';
import { driveChain, heldPosition, sellsSince } from './triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { ERC20, buyRow, exitQuotes, opEntries, opLogged, refuseApproveAtBuy, subscribedTo } from './triage/fixtures/AUD-EXIT-002-position.ts';
import { decodeSellRaw, foreignTrade, sellRouterOf } from './triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { pullLiquidity } from './triage/fixtures/AUD-EXIT-014-rug.ts';
import { graphWithNonceLock, missBundlesUntil } from './triage/fixtures/AUD-TX-002-lock.ts';
import { secondLaunch } from './triage/fixtures/AUD-TX-003-second-launch.ts';
import { must } from '../helpers/must.ts';

const ROUTINE_BOUND_MS = 450_000;
const PRIORITY_BOUND_MS = 150_000;
const WATCHDOG_MS = 60_000;
const APPROVE = must(ERC20.getFunction('approve'), "ERC20.getFunction('approve')").selector;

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
    return {
        body: () => gate,
        release: () => {
            open();
        },
    };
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
        const holder = track(withNonceLock('eth', wallet, h.body, { op: 'test.holder' }));
        const queuedAt = Date.now();
        let bodyRan = false;
        const waiter = track(
            withNonceLock(
                'eth',
                wallet,
                async () => {
                    bodyRan = true;
                },
                { op: 'test.routine-waiter' },
            ),
        );
        await stepFor(ROUTINE_BOUND_MS - 1_000, 1_000);
        expect(waiter.outcome()).toBe('pending');
        await stepFor(2_000, 100);
        expect(waiter.outcome()).toBe('rejected');
        expect(errorCode(waiter.error())).toBe('NONCE_LOCK_WAIT_TIMEOUT');
        expect(must(waiter.settledAt(), 'waiter.settledAt()') - queuedAt).toBe(ROUTINE_BOUND_MS);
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
        expect(must(alerts[0], 'alerts[0]').message).toContain(wallet.toLowerCase());
        expect(must(alerts[0], 'alerts[0]').message).toContain('Remediation');
        expect(must(alerts[0], 'alerts[0]').message).toContain('NONCE_LOCK_WAIT_MS');
    });

    it('AC-22 priority: a priority-lane waiter rejects NONCE_LOCK_WAIT_TIMEOUT at NONCE_LOCK_PRIORITY_WAIT_MS and never runs', async () => {
        await createScenario({ chain: 'eth', dexType: 'v2' });
        const withNonceLock = await graphWithNonceLock();
        const wallet = Wallet.createRandom().address;
        const logFrom = recordedLogs().length;
        const alertFrom = recordedAlerts().length;
        const h = controlledBody();
        const holder = track(withNonceLock('eth', wallet, h.body, { op: 'test.holder' }));
        const queuedAt = Date.now();
        let bodyRan = false;
        const waiter = track(
            withNonceLock(
                'eth',
                wallet,
                async () => {
                    bodyRan = true;
                },
                { lane: 'priority', op: 'test.priority-waiter' },
            ),
        );
        await stepFor(PRIORITY_BOUND_MS - 1_000, 1_000);
        expect(waiter.outcome()).toBe('pending');
        await stepFor(2_000, 100);
        expect(errorCode(waiter.error())).toBe('NONCE_LOCK_WAIT_TIMEOUT');
        expect(must(waiter.settledAt(), 'waiter.settledAt()') - queuedAt).toBe(PRIORITY_BOUND_MS);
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
        const holder = track(withNonceLock('eth', a, h.body, { op: 'test.holder-a' }));
        const startedAt = Date.now();
        let ranAt: number | null = null;
        const opB = track(
            withNonceLock(
                'eth',
                b,
                async () => {
                    ranAt = Date.now();
                    return 'b';
                },
                { op: 'test.op-b' },
            ),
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
            const holder = track(withNonceLock('eth', wallet, h.body, { op: 'test.holder' }));
            // Both callbacks are due at the same instant; equal-time timers fire in creation order.
            if (order === 'release-first')
                setTimeout(() => {
                    h.release();
                }, ROUTINE_BOUND_MS);
            let ran = false;
            const waiter = track(
                withNonceLock(
                    'eth',
                    wallet,
                    async () => {
                        ran = true;
                    },
                    { op: 'test.waiter' },
                ),
            );
            if (order === 'timer-first')
                setTimeout(() => {
                    h.release();
                }, ROUTINE_BOUND_MS);
            let nextRan = false;
            const next = track(
                withNonceLock(
                    'eth',
                    wallet,
                    async () => {
                        nextRan = true;
                    },
                    { op: 'test.next' },
                ),
            );
            await stepFor(ROUTINE_BOUND_MS + 1_000, 1_000);
            await Promise.allSettled([holder.promise, waiter.promise, next.promise]);
            const granted = waiter.outcome() === 'fulfilled' && ran;
            const rejected = waiter.outcome() === 'rejected' && errorCode(waiter.error()) === 'NONCE_LOCK_WAIT_TIMEOUT' && !ran;
            expect(granted !== rejected, `exactly one of granted-and-ran (${String(granted)}) or rejected-and-never-ran (${String(rejected)})`).toBe(true);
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
            withNonceLock(
                'eth',
                wallet,
                async () => {
                    await gate;
                    queueMicrotask(() => {
                        queueMicrotask(() => {
                            caller.abort(new Error('the caller gave up'));
                        });
                    });
                },
                { op: 'test.holder' },
            ),
        );
        let ran = false;
        const waiter = track(
            withNonceLock(
                'eth',
                wallet,
                async () => {
                    ran = true;
                },
                { op: 'test.waiter', signal: caller.signal },
            ),
        );
        let nextRan = false;
        const next = track(
            withNonceLock(
                'eth',
                wallet,
                async () => {
                    nextRan = true;
                },
                { op: 'test.next' },
            ),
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
    // Own time limit: about 12 minutes of fake time are stepped (a held position, a rug, the anti-rug
    // exit's give-up bound, the observation window). Plan 24-27 (AUD-EXIT-032): the bound is the exit's
    // own ladder bound (657 s at test/.env.test), no longer the 60 s floor, so the lock's priority wait
    // bound is raised past it for this case.
    it(
        'AC-22 abandoned caller: an anti-rug exit whose watchdog fires while it waits for the wallet lock is removed from the queue at once and sends nothing after the holder releases',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({
                chain: 'eth',
                dexType: 'v2',
                overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true', NONCE_LOCK_PRIORITY_WAIT_MS: '3600000' },
            });
            const { node } = sc;
            expect(sc.ctx.chain.antiRug.liveExecute).toBe(true);
            const giveUpMs = sc.graph.exitEngine.exitGiveUpMs(sc.ctx, 'anti-rug');
            expect(giveUpMs).toBeGreaterThan(WATCHDOG_MS);
            const pos = await heldPosition(sc);
            const withNonceLock = await graphWithNonceLock();

            // A routine test op takes the wallet lock and keeps it past the anti-rug watchdog.
            const h = controlledBody();
            const holder = track(withNonceLock(sc.ctx.chain.name, sc.wallet.address, h.body, { op: 'test.routine-holder' }));
            await stepFor(10, 1);

            const fromLog = recordedLogs().length;
            const fromEntry = sc.timeline.entries.length;
            await pullLiquidity(sc, { removeBps: 9_500n });
            await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromLog), {
                what: 'the anti-rug confirm gate being scheduled',
                maxSteps: 2_000,
            });
            node.mine({ include: [] });
            await stepUntilTrue(() => opLogged('antirug.exit.dispatch', fromLog), { what: 'the anti-rug exit being dispatched', maxSteps: 2_000 });
            const dispatch = must(opsAt(sc, 'antirug.exit.dispatch', fromEntry)[0], "opsAt(sc, 'antirug.exit.dispatch', fromEntry)[0]");
            expect(dispatch.fields.tradeId).toBe(pos.tradeId);

            await stepUntilTrue(() => opLogged('antirug.exit.bounded-abort', fromLog), {
                what: "the anti-rug exit's watchdog firing",
                stepMs: 100,
                maxSteps: Math.ceil(giveUpMs / 100) + 2_000,
            });
            const abortEntry = must(opsAt(sc, 'antirug.exit.bounded-abort', fromEntry)[0], "opsAt(sc, 'antirug.exit.bounded-abort', fromEntry)[0]");
            expect(abortEntry.at - dispatch.at).toBe(giveUpMs);
            // Its lock waiter was removed at the same instant (stage queued: it was waiting behind the holder).
            await stepFor(10, 1);
            const aborted = opsAt(sc, 'nonce.lock.wait-aborted', fromEntry);
            expect(aborted.map((e) => [e.at - dispatch.at, e.fields.stage, e.fields.wallet])).toEqual([[giveUpMs, 'queued', sc.wallet.address.toLowerCase()]]);

            // The holder releases one second later, before the re-armed exit poll can queue anything.
            const isAExit = (e: SubmitEntry): boolean =>
                e.from === getAddress(sc.wallet.address) &&
                ((e.to === getAddress(sc.token) && Transaction.from(e.raw).data.startsWith(APPROVE)) ||
                    decodeSellRaw(e.raw, sellRouterOf(sc), sc.token) !== null);
            const submitsFrom = sc.timeline.entries.length;
            await stepFor(1_000, 100);
            h.release();
            await holder.promise;
            // Bounded window: 3 s of fake time after the release, shorter than the 5 s exit poll.
            await stepFor(3_000, 50);
            const sent = sc.timeline.entries.slice(submitsFrom).filter((e): e is SubmitEntry => e.kind === 'submit' && isAExit(e));
            expect(sent).toEqual([]);
            expect(opsAt(sc, 'exit.full.submitted', fromEntry).filter((e) => e.fields.reason === 'anti-rug')).toEqual([]);
        },
    );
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
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true' } });
    const { node } = sc;
    const b = secondLaunch(sc);
    // Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31): the short-allowance case needs an exit-time
    // approval, so the buy's own approval (approve-at-buy) is refused once and fails.
    if (opts.allowanceShort) refuseApproveAtBuy(sc);
    const pos = await heldPosition(sc);
    if (!opts.allowanceShort) node.setRead(sc.token, 'allowance(address,address)', () => encodeResult(['uint256'], [MaxUint256]));
    await sc.graph.bot.startDexListener(sc.ctx, b.dex);
    await stepUntilTrue(() => subscribedTo(sc, b.dex.factoryAddress), { what: 'the sushiswap listener subscribing to PairCreated' });
    await stepFor(31_000, 100);
    const bRouter = getAddress(b.dex.routerAddress);
    const wallet = getAddress(sc.wallet.address);
    const entriesFrom = sc.timeline.entries.length;
    const bBuys = (): SubmitEntry[] =>
        sc.timeline.entries
            .slice(entriesFrom)
            .filter((e): e is SubmitEntry => e.kind === 'submit' && e.route === 'bundle' && e.from === wallet && e.to === bRouter);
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
    const dispatch = must(opsAt(sc, 'antirug.exit.dispatch', fromEntry)[0], "opsAt(sc, 'antirug.exit.dispatch', fromEntry)[0]");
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
    // rug, the buy's yield, the sell landing). Measured on Node 22.16.0 (plan 24-05): 1.3 to 1.5 s in
    // the plan's changed-files run, 2.6 to 2.9 s in the full railed run.
    it(
        'AC-24: with a buy escalation holding the wallet lock, an anti-rug sell (no approval needed) is signed before any further buy attempt',
        { timeout: 30_000 },
        async () => {
            const r = await buyHoldsLockWhenRugged({ allowanceShort: false });
            await missBundlesUntil(r.sc, { until: () => r.aSends().length > 0, what: "A's anti-rug sell being signed", maxVirtualMs: WATCHDOG_MS });
            const first = must(r.aSends()[0], 'r.aSends()[0]');
            expect(first.what).toBe('sell');
            expect(first.route).toBe('bundle');
            expect(first.at - r.dispatchAt).toBeLessThan(WATCHDOG_MS);
            // No further buy attempt was signed before it (B made one attempt, then yielded).
            expect(r.bBuys()).toHaveLength(1);
            expect(r.bBuys().every((e) => e.at < first.at)).toBe(true);
            expect(opsAt(r.sc, 'mev.escalation.preempted', r.fromEntry)).toHaveLength(1);
            // B's bundle never consumed its nonce, so the sell signs on it.
            expect(first.nonce).toBe(must(r.bBuys()[0], 'r.bBuys()[0]').nonce);
            await driveChain(r.sc, { mode: 'land', until: () => must(buyRow(r.sc), 'buyRow(r.sc)').status === 'sold', what: "A's anti-rug sell landing" });
            expect(r.bBuys()).toHaveLength(1);
            expect(opsAt(r.sc, 'buy.preempted-by-antirug', r.fromEntry)).toHaveLength(1);
        },
    );

    it(
        'AC-24 with an exit-time approval: the approval and then the sell of the anti-rug exit are both signed before any further buy attempt',
        { timeout: 30_000 },
        async () => {
            const r = await buyHoldsLockWhenRugged({ allowanceShort: true });
            await missBundlesUntil(r.sc, { until: () => r.aSends().length > 0, what: "A's exit-time approval being signed", maxVirtualMs: WATCHDOG_MS });
            expect(must(r.aSends()[0], 'r.aSends()[0]').what).toBe('approve');
            expect(must(r.aSends()[0], 'r.aSends()[0]').at - r.dispatchAt).toBeLessThan(WATCHDOG_MS);
            expect(must(r.aSends()[0], 'r.aSends()[0]').nonce).toBe(must(r.bBuys()[0], 'r.bBuys()[0]').nonce);
            // The approval is mined in the next block; the sell follows on the next nonce.
            await driveChain(r.sc, {
                mode: 'land',
                until: () => r.aSends().some((e) => e.what === 'sell'),
                what: "A's anti-rug sell being signed after its approval",
            });
            const sends = r.aSends();
            expect(sends.map((e) => e.what).slice(0, 2)).toEqual(['approve', 'sell']);
            expect(must(sends[1], 'sends[1]').nonce).toBe(must(sends[0], 'sends[0]').nonce + 1);
            expect(r.bBuys()).toHaveLength(1);
            expect(r.bBuys().every((e) => e.at < must(sends[0], 'sends[0]').at)).toBe(true);
            await driveChain(r.sc, { mode: 'land', until: () => must(buyRow(r.sc), 'buyRow(r.sc)').status === 'sold', what: "A's anti-rug sell landing" });
            expect(r.bBuys()).toHaveLength(1);
        },
    );

    it('AC-24 arrival order: two anti-rug sells arriving in order A, B are both served before a routine sell queued earlier, A before B', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const withNonceLock = await graphWithNonceLock();
        const { nonceLockOptsForExit } = sc.graph.exitEngine;
        const wallet = Wallet.createRandom().address;
        const order: string[] = [];
        const h = controlledBody();
        const holder = track(withNonceLock('eth', wallet, h.body, { op: 'test.holder' }));
        const routine = track(withNonceLock('eth', wallet, async () => void order.push('routine-sell'), nonceLockOptsForExit('stop-loss', 'sell')));
        const antiRugA = track(withNonceLock('eth', wallet, async () => void order.push('antirug-sell-A'), nonceLockOptsForExit('anti-rug', 'sell')));
        const antiRugB = track(withNonceLock('eth', wallet, async () => void order.push('antirug-sell-B'), nonceLockOptsForExit('anti-rug', 'sell')));
        expect(nonceLockOptsForExit('anti-rug', 'approve')).toEqual({ lane: 'priority', op: 'antirug.approve' });
        expect(nonceLockOptsForExit('stop-loss', 'approve')).toEqual({ lane: 'routine', op: 'exit.approve' });
        h.release();
        await Promise.allSettled([holder.promise, routine.promise, antiRugA.promise, antiRugB.promise]);
        await stepFor(10, 1);
        expect(order).toEqual(['antirug-sell-A', 'antirug-sell-B', 'routine-sell']);
    });
});

describe('nonce lock: a ticket promotion moves a queued routine waiter to the priority lane (AUD-EXIT-014, D-03)', () => {
    async function lockApi() {
        const m = await import('../../src/infra/concurrency/nonceAuthority.ts');
        return { withNonceLock: m.withNonceLock, createNonceLockTicket: m.createNonceLockTicket };
    }

    it('(p1) timer after promotion: the promoted waiter rejects at NONCE_LOCK_PRIORITY_WAIT_MS from the promotion, never runs, and the next waiter is granted', async () => {
        await createScenario({ chain: 'eth', dexType: 'v2' });
        const { withNonceLock, createNonceLockTicket } = await lockApi();
        const wallet = Wallet.createRandom().address;
        const logFrom = recordedLogs().length;
        const h = controlledBody();
        const holder = track(withNonceLock('eth', wallet, h.body, { op: 'test.holder' }));
        const ticket = createNonceLockTicket();
        let ran = false;
        const waiter = track(withNonceLock('eth', wallet, async () => void (ran = true), { lane: 'routine', op: 'exit.sell', ticket }));
        await stepFor(10_000, 1_000);
        const promotedAt = Date.now();
        ticket.promote();
        expect(logsOf('nonce.lock.promoted', logFrom).map((l) => [l.obj?.lane, l.obj?.fromOp, l.obj?.toOp])).toEqual([
            ['priority', 'exit.sell', 'antirug.sell'],
        ]);
        await stepFor(PRIORITY_BOUND_MS + 1_000, 500);
        expect(errorCode(waiter.error())).toBe('NONCE_LOCK_WAIT_TIMEOUT');
        expect(must(waiter.settledAt(), 'waiter.settledAt()') - promotedAt).toBe(PRIORITY_BOUND_MS);
        expect(logsOf('nonce.lock.wait-timeout', logFrom).map((l) => [l.obj?.lane, l.obj?.boundKey, l.obj?.requestedBy])).toEqual([
            ['priority', 'NONCE_LOCK_PRIORITY_WAIT_MS', 'antirug.sell'],
        ]);
        let nextRan = false;
        const next = track(withNonceLock('eth', wallet, async () => void (nextRan = true), { op: 'test.next' }));
        h.release();
        await Promise.allSettled([holder.promise, waiter.promise]);
        await stepFor(1_000, 100);
        expect(ran).toBe(false);
        expect(next.outcome()).toBe('fulfilled');
        expect(nextRan).toBe(true);
    });

    it('(p2) abort after promotion: the promoted waiter rejects NONCE_LOCK_ABORTED at once and never runs after the release', async () => {
        await createScenario({ chain: 'eth', dexType: 'v2' });
        const { withNonceLock, createNonceLockTicket } = await lockApi();
        const wallet = Wallet.createRandom().address;
        const h = controlledBody();
        const holder = track(withNonceLock('eth', wallet, h.body, { op: 'test.holder' }));
        const ticket = createNonceLockTicket();
        const abort = new AbortController();
        let ran = false;
        const waiter = track(withNonceLock('eth', wallet, async () => void (ran = true), { lane: 'routine', op: 'exit.sell', ticket, signal: abort.signal }));
        await stepFor(1_000, 100);
        ticket.promote();
        const abortedAt = Date.now();
        abort.abort(new Error('watchdog'));
        await stepFor(10, 1);
        expect(errorCode(waiter.error())).toBe('NONCE_LOCK_ABORTED');
        expect(waiter.settledAt()).toBe(abortedAt);
        let nextRan = false;
        const next = track(withNonceLock('eth', wallet, async () => void (nextRan = true), { op: 'test.next' }));
        h.release();
        await Promise.allSettled([holder.promise, waiter.promise]);
        await stepFor(1_000, 100);
        expect(ran).toBe(false);
        expect(next.outcome()).toBe('fulfilled');
        expect(nextRan).toBe(true);
    });

    for (const run of ['released', 'held'] as const) {
        it(`(p3) repeat promotion (${run}): a second promote() keeps the waiter's place ahead of a later anti-rug waiter, its op renamed once and its timer from the first promotion`, async () => {
            await createScenario({ chain: 'eth', dexType: 'v2' });
            const { withNonceLock, createNonceLockTicket } = await lockApi();
            const wallet = Wallet.createRandom().address;
            const logFrom = recordedLogs().length;
            const order: string[] = [];
            const h = controlledBody();
            const holder = track(withNonceLock('eth', wallet, h.body, { op: 'test.holder' }));
            const ticket = createNonceLockTicket();
            const promoted = track(withNonceLock('eth', wallet, async () => void order.push('promoted'), { lane: 'routine', op: 'exit.sell', ticket }));
            await stepFor(1_000, 100);
            const firstPromotionAt = Date.now();
            ticket.promote();
            await stepFor(1_000, 100);
            const b = track(withNonceLock('eth', wallet, async () => void order.push('antirug-B'), { lane: 'priority', op: 'antirug.sell' }));
            await stepFor(1_000, 100);
            ticket.promote();
            expect(logsOf('nonce.lock.promoted', logFrom)).toHaveLength(1);
            if (run === 'released') {
                h.release();
                await Promise.allSettled([holder.promise, promoted.promise, b.promise]);
                await stepFor(10, 1);
                expect(order).toEqual(['promoted', 'antirug-B']);
                return;
            }
            // To just past the FIRST promotion's priority bound, before B's own bound (queued 1 s later).
            await stepFor(PRIORITY_BOUND_MS - 2_000 + 100, 100);
            expect(errorCode(promoted.error())).toBe('NONCE_LOCK_WAIT_TIMEOUT');
            expect(must(promoted.settledAt(), 'promoted.settledAt()') - firstPromotionAt).toBe(PRIORITY_BOUND_MS);
            h.release();
            await Promise.allSettled([holder.promise, promoted.promise, b.promise]);
            await stepFor(10, 1);
            expect(order).toEqual(['antirug-B']);
        });
    }

    for (const race of ['timer-first', 'promote-first', 'grant-first', 'promote-then-grant'] as const) {
        it(`(p4) ${race}: a promotion and the ${race.includes('grant') ? 'grant' : 'routine timer'} on the same tick end in exactly one state`, async () => {
            await createScenario({ chain: 'eth', dexType: 'v2' });
            const { withNonceLock, createNonceLockTicket } = await lockApi();
            const wallet = Wallet.createRandom().address;
            const logFrom = recordedLogs().length;
            const h = controlledBody();
            const holder = track(withNonceLock('eth', wallet, h.body, { op: 'test.holder' }));
            const ticket = createNonceLockTicket();
            // Equal-time timers fire in creation order: a callback created before the waiter queues
            // runs before the waiter's own timer, one created after it runs after it.
            const at = race.includes('grant') ? 5_000 : ROUTINE_BOUND_MS;
            if (race === 'promote-first' || race === 'promote-then-grant')
                setTimeout(() => {
                    ticket.promote();
                }, at);
            if (race === 'grant-first')
                setTimeout(() => {
                    h.release();
                }, at);
            // A granted waiter keeps the lock until the test opens its gate, so a promotion that fires
            // while it runs finds it holding the lock (not already gone).
            let runs = 0;
            const wGate = controlledBody();
            const waiter = track(
                withNonceLock(
                    'eth',
                    wallet,
                    async () => {
                        runs++;
                        await wGate.body();
                    },
                    { lane: 'routine', op: 'exit.sell', ticket },
                ),
            );
            if (race === 'timer-first')
                setTimeout(() => {
                    ticket.promote();
                }, at);
            if (race === 'grant-first')
                setTimeout(() => {
                    ticket.promote();
                }, at);
            if (race === 'promote-then-grant')
                setTimeout(() => {
                    h.release();
                }, at);
            await stepFor(at + 1_000, 500);
            const promotions = logsOf('nonce.lock.promoted', logFrom).length;
            if (race === 'timer-first') {
                expect(errorCode(waiter.error())).toBe('NONCE_LOCK_WAIT_TIMEOUT');
                expect(promotions).toBe(0);
            } else if (race === 'promote-first') {
                expect(waiter.outcome()).toBe('pending');
                expect(promotions).toBe(1);
            } else if (race === 'grant-first') {
                expect(runs).toBe(1);
                expect(promotions).toBe(0);
            } else {
                expect(runs).toBe(1);
                expect(promotions).toBe(1);
            }
            wGate.release();
            h.release();
            await Promise.allSettled([holder.promise, waiter.promise]);
            // The exit run the ticket stands for is over (executeFullSell finishes its ticket in its
            // finally); a promoted run keeps the wallet until then (AUD-TX-032, D-93).
            ticket.finish();
            await stepFor(1_000, 100);
            // Never both: a rejected waiter never ran; a granted one ran once. And the lock is free.
            expect(runs).toBe(waiter.outcome() === 'fulfilled' ? 1 : 0);
            let laterRan = false;
            const later = track(withNonceLock('eth', wallet, async () => void (laterRan = true), { op: 'test.later' }));
            await stepFor(10, 1);
            expect(later.outcome()).toBe('fulfilled');
            expect(laterRan).toBe(true);
        });
    }

    it('(p5) arrival order: an anti-rug waiter queued before the promotion runs before the promoted waiter, one queued after it runs after it', async () => {
        await createScenario({ chain: 'eth', dexType: 'v2' });
        const { withNonceLock, createNonceLockTicket } = await lockApi();
        const wallet = Wallet.createRandom().address;
        const order: string[] = [];
        const h = controlledBody();
        const holder = track(withNonceLock('eth', wallet, h.body, { op: 'test.holder' }));
        const ticket = createNonceLockTicket();
        const p = track(withNonceLock('eth', wallet, async () => void order.push('promoted'), { lane: 'routine', op: 'exit.sell', ticket }));
        const a = track(withNonceLock('eth', wallet, async () => void order.push('antirug-A'), { lane: 'priority', op: 'antirug.sell' }));
        await stepFor(1_000, 100);
        ticket.promote();
        const b = track(withNonceLock('eth', wallet, async () => void order.push('antirug-B'), { lane: 'priority', op: 'antirug.sell' }));
        h.release();
        await Promise.allSettled([holder.promise, p.promise, a.promise, b.promise]);
        await stepFor(10, 1);
        expect(order).toEqual(['antirug-A', 'promoted', 'antirug-B']);
    });
});

/**
 * A routine stop-loss exit of the held position whose first private attempt misses holds the wallet
 * lock; a priority-lane test op (op antirug.sell, as an anti-rug sell of another token takes) then
 * queues. Its body signs one public self-transfer and waits for it to be mined, so it consumes the
 * wallet nonce the routine sell's first attempt was signed on. The router allowance is preset to the
 * maximum, so the exit needs no approval. The routine sell steps aside once its first attempt can no
 * longer land (head past its last target block) and resumes after the priority op.
 */
async function routineSellStepsAside(): Promise<{
    sc: Scenario;
    fromSubmit: number;
    fromLog: number;
    firstSell: { hash: string; nonce: number };
    priority: { nonce: number | null; ranAt: number | null; settled: Promise<unknown> };
}> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
    const { node } = sc;
    await heldPosition(sc);
    node.setRead(sc.token, 'allowance(address,address)', () => encodeResult(['uint256'], [MaxUint256]));
    const withNonceLock = await graphWithNonceLock();
    const fromSubmit = node.submitted.length;
    const fromLog = recordedLogs().length;
    await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
    await driveChain(sc, { mode: 'miss', until: () => sellsSince(sc, fromSubmit).length >= 1, what: "the routine exit's first private sell attempt" });
    const first = must(sellsSince(sc, fromSubmit)[0], 'sellsSince(sc, fromSubmit)[0]');
    expect(first.route).toBe('bundle');
    expect(opEntries('exit.full.submitted', fromLog).map((o) => o.reason)).toEqual(['stop-loss']);
    const priority = { nonce: null as number | null, ranAt: null as number | null, settled: Promise.resolve() as Promise<unknown> };
    priority.settled = withNonceLock(
        sc.ctx.chain.name,
        sc.wallet.address,
        async () => {
            priority.ranAt = Date.now();
            const tx = await sc.ctx.wallet.sendTransaction({ to: sc.wallet.address, value: 0n });
            priority.nonce = tx.nonce;
            await tx.wait();
        },
        { lane: 'priority', op: 'antirug.sell' },
    );
    // Missed slots until the routine sell has stepped aside and resumed after the priority op (whose
    // public transaction the drive mines).
    await driveChain(sc, {
        mode: 'miss',
        until: () => opLogged('mev.escalation.resumed', fromLog) && priority.nonce !== null,
        what: 'the routine sell stepping aside and resuming after the priority op',
        maxVirtualMs: 120_000,
    });
    return { sc, fromSubmit, fromLog, firstSell: { hash: first.hash, nonce: first.tx.nonce }, priority };
}

/** Drive the chain until `until`, then mine empty blocks 12 s apart until the position is closed (the close waits for the confirmation depth). */
async function driveThenClose(sc: Scenario, mode: 'land' | 'miss', until: () => boolean, what: string): Promise<void> {
    await driveChain(sc, { mode, until, what, maxVirtualMs: 300_000 });
    for (let i = 0; i < 10 && must(buyRow(sc), 'buyRow(sc)').status !== 'sold'; i++) {
        sc.node.mine({ include: [] });
        await stepFor(12_000, 100);
    }
    expect(must(buyRow(sc), 'buyRow(sc)').status).toBe('sold');
}

describe('nonce lock: a routine private sell steps aside for a priority op between attempts (AUD-EXIT-014, D-03)', () => {
    // Own time limit: a held position, a stop-loss, one missed attempt, the priority op and the
    // resumed sell, about 1.5 minutes of fake time (the missed-again case about 4 minutes). Measured
    // on Node 22.16.0: 0.8 s and 7.1 s in the plan's changed-files run, 1.5 s and 10.5 s in the full
    // railed run.
    it(
        'step-aside then the resumed attempt lands: one sell at the re-read nonce, the first attempt never lands, no false alarm',
        { timeout: 30_000 },
        async () => {
            const r = await routineSellStepsAside();
            const { sc } = r;
            await driveThenClose(sc, 'land', () => opLogged('exit.full.private-landed', r.fromLog), 'the resumed routine sell landing');
            await r.priority.settled;
            expect(opEntries('mev.escalation.step-aside', r.fromLog)).toHaveLength(1);
            expect(opEntries('mev.escalation.resumed', r.fromLog)).toHaveLength(1);
            // The priority op signed on the first attempt's nonce, the resumed attempt on the next one.
            expect(r.priority.nonce).toBe(r.firstSell.nonce);
            const sells = sellsSince(sc, r.fromSubmit);
            const distinct = [...new Map(sells.map((s) => [s.hash, s])).values()];
            expect(distinct.map((s) => s.tx.nonce)).toEqual([r.firstSell.nonce, r.firstSell.nonce + 1]);
            // Exactly one sell landed, the resumed one; the first attempt never did.
            const mined = distinct.filter((s) => s.block !== null);
            expect(mined.map((s) => s.tx.nonce)).toEqual([r.firstSell.nonce + 1]);
            expect(
                must(
                    sc.node.submitted.find((s) => s.hash === r.firstSell.hash),
                    'sc.node.submitted.find((s) => s.hash === r.firstSell.hash)',
                ).block,
            ).toBeNull();
            // No lost-race alarm, no inconclusive guard, no public fallback.
            expect(opEntries('mev.reconcile.landed-not-ours', r.fromLog)).toEqual([]);
            expect(opEntries('exit.fallback.failsafe.inconclusive', r.fromLog)).toEqual([]);
            expect(opEntries('exit.fallback.public.submit', r.fromLog)).toEqual([]);
            expect(opEntries('exit.full.private-landed', r.fromLog).map((o) => o.reason)).toEqual(['stop-loss']);
        },
    );

    it('step-aside then the resumed attempt misses: the public fallback still sells the position', { timeout: 30_000 }, async () => {
        const r = await routineSellStepsAside();
        const { sc } = r;
        await driveThenClose(
            sc,
            'miss',
            () => sellsSince(sc, r.fromSubmit).some((s) => s.route === 'public' && s.block !== null),
            'the public fallback selling the position',
        );
        await r.priority.settled;
        expect(opEntries('mev.escalation.step-aside', r.fromLog)).toHaveLength(1);
        expect(r.priority.nonce).toBe(r.firstSell.nonce);
        const sells = sellsSince(sc, r.fromSubmit);
        const privateNonces = [...new Set(sells.filter((s) => s.route === 'bundle').map((s) => s.tx.nonce))];
        expect(privateNonces).toEqual([r.firstSell.nonce, r.firstSell.nonce + 1]);
        const publicSells = sells.filter((s) => s.route === 'public');
        expect(publicSells).toHaveLength(1);
        expect(must(publicSells[0], 'publicSells[0]').tx.nonce).toBe(r.firstSell.nonce + 1);
        expect(must(publicSells[0], 'publicSells[0]').block).not.toBeNull();
        expect(opEntries('exit.fallback.public.submit', r.fromLog).map((o) => o.reason)).toEqual(['stop-loss']);
        expect(opEntries('exit.fallback.failsafe.inconclusive', r.fromLog)).toEqual([]);
        expect(opEntries('mev.reconcile.landed-not-ours', r.fromLog)).toEqual([]);
    });
});

describe('nonce lock: the takeover lending primitive (D-57, D-58; 24-12 builds the takeover on it)', () => {
    async function api() {
        await createScenario({ chain: 'eth', dexType: 'v2' });
        return import('../../src/infra/concurrency/nonceAuthority.ts');
    }
    const isSell = (op: string): boolean => op === 'antirug.sell';
    // AUD-TESTI-033: a bounded fake-time window (the bodies make no RPC call), so a lender that never
    // resumes fails here, naming the wait, instead of hanging until the test timeout.
    const settle = async (...ps: Promise<unknown>[]): Promise<void> => {
        let settled = false;
        void Promise.allSettled(ps).then(() => {
            settled = true;
        });
        await stepUntilTrue(() => settled, { stepMs: 10, maxSteps: 100, what: "the case's lock calls (the lender included) all settling" });
        await stepFor(10, 1);
    };

    it('(i) a lend hands the lock to the first eligible priority waiter, which reads the grant, and the lender resumes with its result', async () => {
        const m = await api();
        const wallet = Wallet.createRandom().address;
        const order: string[] = [];
        const ready = controlledBody();
        let result: unknown;
        let seen: unknown = 'not-run';
        const lender = track(
            m.withNonceLock(
                'eth',
                wallet,
                async () => {
                    const scope = must(m.currentNonceLockScope('eth', wallet), "m.currentNonceLockScope('eth', wallet)");
                    await ready.body();
                    result = await scope.lendToPriority({ nonce: 7, payload: 'p' }, isSell);
                    order.push('lender-resumed');
                },
                { op: 'test.lender' },
            ),
        );
        const taker = track(
            m.withNonceLock(
                'eth',
                wallet,
                async () => {
                    const g = must(m.currentNonceLockScope('eth', wallet), "m.currentNonceLockScope('eth', wallet)").takeoverGrant();
                    seen = g === null ? null : { wallet: g.wallet, nonce: g.nonce, payload: g.payload };
                    g?.settle({ status: 'taken', hash: '0xabc' });
                    order.push('taker');
                },
                { lane: 'priority', op: 'antirug.sell' },
            ),
        );
        ready.release();
        await settle(lender.promise, taker.promise);
        expect(seen).toEqual({ wallet: wallet.toLowerCase(), nonce: 7, payload: 'p' });
        expect(result).toEqual({ status: 'taken', hash: '0xabc' });
        expect(order).toEqual(['taker', 'lender-resumed']);
    });

    it('(ii) an unsettled grant runs no ineligible priority waiter and no routine waiter: the lender resumes unused before both', async () => {
        const m = await api();
        const wallet = Wallet.createRandom().address;
        const order: string[] = [];
        const ready = controlledBody();
        let result: unknown;
        const lender = track(
            m.withNonceLock(
                'eth',
                wallet,
                async () => {
                    const scope = must(m.currentNonceLockScope('eth', wallet), "m.currentNonceLockScope('eth', wallet)");
                    await ready.body();
                    result = await scope.lendToPriority({ nonce: 1, payload: null }, isSell);
                    order.push('lender-resumed');
                },
                { op: 'test.lender' },
            ),
        );
        const routine = track(m.withNonceLock('eth', wallet, async () => void order.push('routine'), { op: 'exit.sell' }));
        const inel = track(m.withNonceLock('eth', wallet, async () => void order.push('ineligible'), { lane: 'priority', op: 'antirug.other' }));
        const taker = track(m.withNonceLock('eth', wallet, async () => void order.push('taker'), { lane: 'priority', op: 'antirug.sell' }));
        ready.release();
        await settle(lender.promise, routine.promise, inel.promise, taker.promise);
        expect(result).toEqual({ status: 'unused' });
        expect(order).toEqual(['taker', 'lender-resumed', 'ineligible', 'routine']);
    });

    it('(iii) after a taken grant, priority waiters queued meanwhile run before the lender and no routine waiter does', async () => {
        const m = await api();
        const wallet = Wallet.createRandom().address;
        const order: string[] = [];
        const ready = controlledBody();
        const lender = track(
            m.withNonceLock(
                'eth',
                wallet,
                async () => {
                    const scope = must(m.currentNonceLockScope('eth', wallet), "m.currentNonceLockScope('eth', wallet)");
                    await ready.body();
                    await scope.lendToPriority({ nonce: 1, payload: null }, isSell);
                    order.push('lender-resumed');
                },
                { op: 'test.lender' },
            ),
        );
        const routine = track(m.withNonceLock('eth', wallet, async () => void order.push('routine'), { op: 'exit.sell' }));
        const takerGate = controlledBody();
        const taker = track(
            m.withNonceLock(
                'eth',
                wallet,
                async () => {
                    must(
                        must(m.currentNonceLockScope('eth', wallet), "m.currentNonceLockScope('eth', wallet)").takeoverGrant(),
                        "m.currentNonceLockScope('eth', wallet).takeoverGrant()",
                    ).settle({ status: 'taken', hash: '0x1' });
                    await takerGate.body();
                    order.push('taker');
                },
                { lane: 'priority', op: 'antirug.sell' },
            ),
        );
        ready.release();
        await stepFor(10, 1);
        // Queued from outside the taker's call chain while it holds the lock.
        const later = track(m.withNonceLock('eth', wallet, async () => void order.push('priority-later'), { lane: 'priority', op: 'antirug.approve' }));
        takerGate.release();
        await settle(lender.promise, routine.promise, taker.promise, later.promise);
        expect(order).toEqual(['taker', 'priority-later', 'lender-resumed', 'routine']);
    });

    it('(iv) a lender kept past NONCE_LOCK_WAIT_MS and NONCE_LOCK_PRIORITY_WAIT_MS neither times out nor is aborted by its caller', async () => {
        const m = await api();
        const wallet = Wallet.createRandom().address;
        const logFrom = recordedLogs().length;
        const ready = controlledBody();
        const long = controlledBody();
        const abort = new AbortController();
        let result: unknown;
        const lender = track(
            m.withNonceLock(
                'eth',
                wallet,
                async () => {
                    const scope = must(m.currentNonceLockScope('eth', wallet), "m.currentNonceLockScope('eth', wallet)");
                    await ready.body();
                    result = await scope.lendToPriority({ nonce: 1, payload: null }, isSell);
                },
                { op: 'test.lender', signal: abort.signal },
            ),
        );
        const takerGate = controlledBody();
        track(
            m.withNonceLock(
                'eth',
                wallet,
                async () => {
                    must(
                        must(m.currentNonceLockScope('eth', wallet), "m.currentNonceLockScope('eth', wallet)").takeoverGrant(),
                        "m.currentNonceLockScope('eth', wallet).takeoverGrant()",
                    ).settle({ status: 'taken', hash: '0x1' });
                    await takerGate.body();
                },
                { lane: 'priority', op: 'antirug.sell' },
            ),
        );
        ready.release();
        await stepFor(10, 1);
        // Queued (from outside the taker's call chain) while the taker holds the lock, so it runs
        // before the lender and holds the lock long.
        track(m.withNonceLock('eth', wallet, () => long.body(), { lane: 'priority', op: 'antirug.approve' }));
        takerGate.release();
        await stepFor(1_000, 100);
        abort.abort(new Error('caller gave up'));
        await stepFor(ROUTINE_BOUND_MS + PRIORITY_BOUND_MS + 10_000, 1_000);
        expect(lender.outcome()).toBe('pending');
        long.release();
        // A bounded window (the bodies make no RPC call), so a lender that never resumes reads pending.
        await stepFor(1_000, 10);
        expect(lender.outcome()).toBe('fulfilled');
        expect(result).toEqual({ status: 'taken', hash: '0x1' });
        expect(logsOf('nonce.lock.wait-timeout', logFrom)).toEqual([]);
        expect(logsOf('nonce.lock.wait-aborted', logFrom)).toEqual([]);
    });

    it('(v) whenYieldRequested resolves when a priority waiter queues, and priorityWaiterOps names its op', async () => {
        const m = await api();
        const wallet = Wallet.createRandom().address;
        const h = controlledBody();
        let scope: ReturnType<typeof m.currentNonceLockScope> = null;
        // Read through a function: tsc narrows the closure-set `scope` to null at the call site.
        const scopeNow = (): ReturnType<typeof m.currentNonceLockScope> => scope;
        const holder = track(
            m.withNonceLock(
                'eth',
                wallet,
                async () => {
                    scope = m.currentNonceLockScope('eth', wallet);
                    await h.body();
                },
                { op: 'test.holder' },
            ),
        );
        await stepFor(10, 1);
        const woke = track(must(scopeNow(), 'scope').whenYieldRequested());
        const routine = track(m.withNonceLock('eth', wallet, async () => {}, { op: 'exit.sell' }));
        await stepFor(10, 1);
        expect(woke.outcome()).toBe('pending');
        expect(must(scopeNow(), 'scope').priorityWaiterOps()).toEqual([]);
        const prio = track(m.withNonceLock('eth', wallet, async () => {}, { lane: 'priority', op: 'antirug.sell' }));
        await stepFor(10, 1);
        expect(woke.outcome()).toBe('fulfilled');
        expect(must(scopeNow(), 'scope').priorityWaiterOps()).toEqual(['antirug.sell']);
        h.release();
        await settle(holder.promise, routine.promise, prio.promise);
    });

    it('(vi) lendToPriority with no eligible waiter throws and changes nothing: the holder stays active and every waiter keeps its place', async () => {
        const m = await api();
        const wallet = Wallet.createRandom().address;
        const order: string[] = [];
        const ready = controlledBody();
        let thrown: unknown = null;
        let activeAfter: boolean | null = null;
        const holder = track(
            m.withNonceLock(
                'eth',
                wallet,
                async () => {
                    const scope = must(m.currentNonceLockScope('eth', wallet), "m.currentNonceLockScope('eth', wallet)");
                    await ready.body();
                    try {
                        await scope.lendToPriority({ nonce: 1, payload: null }, isSell);
                    } catch (e) {
                        thrown = e;
                    }
                    activeAfter = scope.isActive();
                    order.push('holder-done');
                },
                { op: 'test.holder' },
            ),
        );
        const routine = track(m.withNonceLock('eth', wallet, async () => void order.push('routine'), { op: 'exit.sell' }));
        const inel = track(m.withNonceLock('eth', wallet, async () => void order.push('ineligible'), { lane: 'priority', op: 'antirug.other' }));
        ready.release();
        await settle(holder.promise, routine.promise, inel.promise);
        expect(String(thrown)).toContain('no eligible priority waiter');
        expect(activeAfter).toBe(true);
        expect(order).toEqual(['holder-done', 'ineligible', 'routine']);
    });

    it('(vii) isActive reads false while the lock is lent and true once the lender resumes', async () => {
        const m = await api();
        const wallet = Wallet.createRandom().address;
        const ready = controlledBody();
        const reads: Array<[string, boolean]> = [];
        let scope: ReturnType<typeof m.currentNonceLockScope> = null;
        const lender = track(
            m.withNonceLock(
                'eth',
                wallet,
                async () => {
                    scope = m.currentNonceLockScope('eth', wallet);
                    await ready.body();
                    await must(scope, 'scope').lendToPriority({ nonce: 1, payload: null }, isSell);
                    reads.push(['resumed', must(scope, 'scope').isActive()]);
                },
                { op: 'test.lender' },
            ),
        );
        const taker = track(
            m.withNonceLock('eth', wallet, async () => void reads.push(['while-lent', must(scope, 'scope').isActive()]), {
                lane: 'priority',
                op: 'antirug.sell',
            }),
        );
        ready.release();
        await settle(lender.promise, taker.promise);
        expect(reads).toEqual([
            ['while-lent', false],
            ['resumed', true],
        ]);
    });

    it('(viii) a taker that throws without settling: the lender resumes unused before an ineligible priority waiter and a routine waiter queued meanwhile', async () => {
        const m = await api();
        const wallet = Wallet.createRandom().address;
        const order: string[] = [];
        const ready = controlledBody();
        let result: unknown;
        const queued: Tracked<void>[] = [];
        track(
            m.withNonceLock(
                'eth',
                wallet,
                async () => {
                    const scope = must(m.currentNonceLockScope('eth', wallet), "m.currentNonceLockScope('eth', wallet)");
                    await ready.body();
                    result = await scope.lendToPriority({ nonce: 1, payload: null }, isSell);
                    order.push('lender-resumed');
                },
                { op: 'test.lender' },
            ),
        );
        const takerGate = controlledBody();
        const taker = track(
            m.withNonceLock(
                'eth',
                wallet,
                async () => {
                    await takerGate.body();
                    throw new Error('taker failed before signing');
                },
                { lane: 'priority', op: 'antirug.sell' },
            ),
        );
        ready.release();
        await stepFor(10, 1);
        // Queued from outside the taker's call chain while it holds the lock.
        queued.push(track(m.withNonceLock('eth', wallet, async () => void order.push('ineligible'), { lane: 'priority', op: 'antirug.other' })));
        queued.push(track(m.withNonceLock('eth', wallet, async () => void order.push('routine'), { op: 'exit.sell' })));
        takerGate.release();
        // A bounded window (the bodies make no RPC call), so a lender that never resumes reads pending.
        await stepFor(1_000, 10);
        expect(taker.outcome()).toBe('rejected');
        expect(result).toEqual({ status: 'unused' });
        expect(order).toEqual(['lender-resumed', 'ineligible', 'routine']);
    });

    it('(ix) a taker whose signal aborts after the grant, before its op starts, never runs; the grant passes to the next eligible waiter and no routine or ineligible waiter runs meanwhile', async () => {
        const m = await api();
        const wallet = Wallet.createRandom().address;
        const order: string[] = [];
        const ready = controlledBody();
        const abort = new AbortController();
        let result: unknown;
        let secondSaw: unknown = 'not-run';
        let firstRan = false;
        track(
            m.withNonceLock(
                'eth',
                wallet,
                async () => {
                    const scope = must(m.currentNonceLockScope('eth', wallet), "m.currentNonceLockScope('eth', wallet)");
                    await ready.body();
                    const lent = scope.lendToPriority({ nonce: 3, payload: null }, isSell);
                    abort.abort(new Error('watchdog'));
                    result = await lent;
                    order.push('lender-resumed');
                },
                { op: 'test.lender' },
            ),
        );
        track(m.withNonceLock('eth', wallet, async () => void order.push('routine'), { op: 'exit.sell' }));
        track(m.withNonceLock('eth', wallet, async () => void order.push('ineligible'), { lane: 'priority', op: 'antirug.other' }));
        const first = track(m.withNonceLock('eth', wallet, async () => void (firstRan = true), { lane: 'priority', op: 'antirug.sell', signal: abort.signal }));
        track(
            m.withNonceLock(
                'eth',
                wallet,
                async () => {
                    const g = must(m.currentNonceLockScope('eth', wallet), "m.currentNonceLockScope('eth', wallet)").takeoverGrant();
                    // It reads the grant and returns without settling it: the lent nonce stays unsettled.
                    secondSaw = g === null ? null : g.nonce;
                    order.push('second');
                },
                { lane: 'priority', op: 'antirug.sell' },
            ),
        );
        ready.release();
        // A bounded window (the bodies make no RPC call), so a lender that never resumes reads pending.
        await stepFor(1_000, 10);
        expect(firstRan).toBe(false);
        expect(errorCode(first.error())).toBe('NONCE_LOCK_ABORTED');
        expect(secondSaw).toBe(3);
        expect(result).toEqual({ status: 'unused' });
        expect(order).toEqual(['second', 'lender-resumed', 'ineligible', 'routine']);
    });

    it('(x) whenYieldRequested(eligible) stays pending while only an ineligible priority waiter is queued and resolves when a ticket promotion moves an eligible waiter into the priority queue', async () => {
        const m = await api();
        const wallet = Wallet.createRandom().address;
        const h = controlledBody();
        let scope: ReturnType<typeof m.currentNonceLockScope> = null;
        // Read through a function: tsc narrows the closure-set `scope` to null at the call site.
        const scopeNow = (): ReturnType<typeof m.currentNonceLockScope> => scope;
        const holder = track(
            m.withNonceLock(
                'eth',
                wallet,
                async () => {
                    scope = m.currentNonceLockScope('eth', wallet);
                    await h.body();
                },
                { op: 'test.holder' },
            ),
        );
        await stepFor(10, 1);
        const woke = track(must(scopeNow(), 'scope').whenYieldRequested(isSell));
        const inel = track(m.withNonceLock('eth', wallet, async () => {}, { lane: 'priority', op: 'antirug.other' }));
        const ticket = m.createNonceLockTicket();
        const promoted = track(m.withNonceLock('eth', wallet, async () => {}, { lane: 'routine', op: 'exit.sell', ticket }));
        await stepFor(10, 1);
        expect(woke.outcome()).toBe('pending');
        ticket.promote();
        await stepFor(10, 1);
        expect(woke.outcome()).toBe('fulfilled');
        h.release();
        await settle(holder.promise, inel.promise, promoted.promise);
    });

    it('(xi) a promoted taker: lendToPriority grants a routine waiter a ticket promotion renamed antirug.sell, and its op reads the grant', async () => {
        const m = await api();
        const wallet = Wallet.createRandom().address;
        const ready = controlledBody();
        let result: unknown;
        let thrown: unknown = null;
        let seen: unknown = 'not-run';
        const ticket = m.createNonceLockTicket();
        const lender = track(
            m.withNonceLock(
                'eth',
                wallet,
                async () => {
                    const scope = must(m.currentNonceLockScope('eth', wallet), "m.currentNonceLockScope('eth', wallet)");
                    await ready.body();
                    try {
                        result = await scope.lendToPriority({ nonce: 9, payload: 'x' }, isSell);
                    } catch (e) {
                        thrown = e;
                    }
                },
                { op: 'test.lender' },
            ),
        );
        const waiter = track(
            m.withNonceLock(
                'eth',
                wallet,
                async () => {
                    const g = must(m.currentNonceLockScope('eth', wallet), "m.currentNonceLockScope('eth', wallet)").takeoverGrant();
                    seen = g === null ? null : g.nonce;
                    g?.settle({ status: 'taken', hash: '0x9' });
                },
                { lane: 'routine', op: 'exit.sell', ticket },
            ),
        );
        await stepFor(10, 1);
        ticket.promote();
        ready.release();
        // The taker's exit run ends with its op (AUD-TX-032, D-93: a promoted run keeps the wallet until
        // it finishes, so the lender, waiting at the head of the routine queue, resumes after it).
        await waiter.promise.catch(() => {});
        ticket.finish();
        await settle(lender.promise, waiter.promise);
        expect(thrown).toBeNull();
        expect(seen).toBe(9);
        expect(result).toEqual({ status: 'taken', hash: '0x9' });
    });
});
