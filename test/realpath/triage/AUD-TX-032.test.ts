// test/realpath/triage/AUD-TX-032.test.ts
// Phase 24 plan 24-16 (registered mid-phase under D-STOP-THE-LINE by the second 24-16 executor;
// fixed by the third under operator ruling D-93, card OD-45, ruling D-03): AUD-TX-032. A routine
// private sell escalation steps aside at its attempt boundary for a queued anti-rug exit (24-05,
// AUD-EXIT-014, D-03: src/utils/nonceAuthority.ts stepAsideFor), but an anti-rug exit takes the wallet
// lock TWICE, its approval wrap first and its sell second (src/exitEngine.ts, the two-acquisition
// structure 24-16 keeps). Before the fix the step-aside served only the first acquisition: when the
// approval wrap released (signing nothing, the allowance already in place), the anti-rug sell's own
// acquisition was not queued yet, so the lock went back to the stepped-aside routine escalation, which
// signed its next attempt; the anti-rug sell then waited that whole attempt too, and the exit's 60 s
// watchdog ended it before it could sign (antirug.exit.bounded-abort). 24-05's step-aside tests model
// the priority side as a single test acquisition (test/realpath/nonceLock.test.ts), so they never saw it.
//
// The fix (D-93): a priority exit run (an acquisition carrying its exit's ticket) that has not
// finished keeps the wallet between its acquisitions: no routine waiter, the stepped-aside holder
// included, is served until the run finishes (ticket.finish()), its watchdog signal aborts, or
// WATCHDOG_BUDGET_MS passes from its first priority request.
//
// Claim antirug-sell-waits-routine-next-attempt, on the real path: a real ETH V2 snipe of token A (the
// scenario token), bought and armed, its router allowance in place; a second token B (sushiswap-v2,
// fixtures/AUD-TX-003-second-launch.ts) sniped, landed and armed, its router allowance in place. B's
// routine stop-loss exit (src/exitEngine.ts executeFullSell) runs its private escalation, whose bundles
// no builder includes; once its first attempt is signed and two of its three target blocks have
// passed, an anti-rug exit of A is dispatched through the real src/anti-rug/exitTrigger.ts. Every
// other transaction of the wallet lands one slot after it is first seen
// (fixtures/AUD-API-001-dashboard-sell.ts driveChain). Correct: A's anti-rug sell is signed at B's
// attempt boundary, before B's next attempt, and the anti-rug exit succeeds. (Setup timing, third
// executor: the exit is dispatched two blocks into B's attempt rather than at its start, so that the
// rest of B's attempt window plus the anti-rug sell's own one-slot inclusion fits the exit's 60 s
// watchdog when the lock behaves correctly; dispatched at the attempt's start, B's whole window (about
// 48 s on this chain) plus the 12 s slot ends 50 ms past the watchdog whatever the lock does. With the
// bug the routine escalation signs its next attempt first and the exit still ends at its watchdog.)
//
// Plain cases (each guards the mechanism the fix creates, so its RED is under a named mutation of the
// fix, 24-FIX-PROTOCOL.md section 3 step 4), on the graph's own nonce lock and the fake clock:
//   - run-hold-bound-watchdog-abort / run-hold-bound-no-signal: an exit run that never queues its sell
//     releases the stepped-aside routine holder when its watchdog signal aborts, or, with no signal,
//     at WATCHDOG_BUDGET_MS from its first priority request (mutation: the hold has no bound);
//   - run-hold-two-antirug-exits: two anti-rug exit runs interleaved keep the routine holder out until
//     BOTH have finished (mutation: one run's finish ends every run's hold);
//   - run-hold-not-for-ticketless-priority-op: a priority op that is not an exit run (no ticket) takes
//     no hold, and the routine holder resumes right after it (mutation: every priority release holds).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256, Wallet, getAddress } from 'ethers';
import { encodeResult, type Submitted } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue } from '../harness/world.ts';
import { driveChain, heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { decodeSellRaw, sellsSubmitted } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { opEntries, opLogged, subscribedTo } from './fixtures/AUD-EXIT-002-position.ts';
import { liveGates, liveOverrides } from './fixtures/AUD-ANTIRUG-003-live.ts';
import { secondLaunch } from './fixtures/AUD-TX-003-second-launch.ts';
import { must } from '../../helpers/must.ts';

/** An unsafe three-signal anti-rug evaluation (the shape src/anti-rug/detector.ts hands triggerAntiRugExit). */
const RUG = {
    verdict: 'unsafe' as const,
    reason: 'three-signal-trigger' as const,
    signals: {
        lpRemovedPct: 80,
        destination: '0x000000000000000000000000000000000000dead',
        allowlistHit: 'unsafe' as const,
        sellSimSlippagePct: 90,
        v2ReservePctBelow: null,
    },
};

/** WATCHDOG_BUDGET_MS in test/.env.test (the anti-rug exit's watchdog and the run hold's bound). */
const WATCHDOG_MS = 60_000;

describe('AUD-TX-032: a routine sell escalation that steps aside for an anti-rug exit serves only its approval acquisition', () => {
    // Own time limit: about 4 minutes of fake time (two buys, the cooldown, the escalation and the
    // anti-rug exit) in 50 ms steps with a real event-loop turn each.
    it(
        "antirug-sell-waits-routine-next-attempt: an anti-rug exit queued behind another position's routine private sell is signed at the routine attempt boundary, before its next attempt, and succeeds",
        { timeout: 300_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(10) });
            const { node } = sc;
            liveGates(sc, 10);
            const wallet = sc.wallet.address.toLowerCase();
            const b = secondLaunch(sc);
            // A: the scenario token, bought and armed, its router allowance in place.
            const a = await heldPosition(sc);
            node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            // B: sniped 31 s later (past SNIPE_COOLDOWN_MS), landed and armed, its router allowance in place.
            node.setRead(b.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            await sc.graph.bot.startDexListener(sc.ctx, b.dex);
            await stepUntilTrue(() => subscribedTo(sc, b.dex.factoryAddress), { what: 'the second listener subscribing to PairCreated' });
            await stepFor(31_000, 100);
            await b.fire();
            const bRow = (): { id: number } | undefined =>
                sc.graph.db.prepare("SELECT id FROM trades WHERE token = ? AND action = 'buy'").get(b.token.toLowerCase()) as { id: number } | undefined;
            await driveChain(sc, {
                mode: 'land',
                until: () => bRow() !== undefined && subscribedTo(sc, b.pair) && opEntries('exit.monitor.started').length >= 2,
                what: 'B bought and armed',
                maxVirtualMs: 180_000,
            });
            await driveChain(sc, {
                mode: 'land',
                until: () => opEntries('antirug.register').length >= 2,
                what: "B's anti-rug registration",
                maxVirtualMs: 60_000,
            });
            const bTradeId = must(bRow(), 'bRow()').id;

            // B's routine stop-loss exit: its private sell bundles are never included.
            const bSells = (): Submitted[] =>
                node.submitted.filter((s) => (s.tx.from ?? '').toLowerCase() === wallet && decodeSellRaw(s.raw, b.dex.routerAddress, b.token) !== null);
            const aSells = (): Submitted[] => {
                const hashes = new Set(sellsSubmitted(sc).map((x) => x.hash));
                return node.submitted.filter((s) => hashes.has(s.hash));
            };
            const fromLog = recordedLogs().length;
            let bResult: boolean | 'threw' | undefined;
            sc.graph.exitEngine
                .executeFullSell(sc.ctx, b.dex, b.token, null, 'stop-loss', { kind: 'trade', tradeId: bTradeId }, 'triage AUD-TX-032 routine escalation')
                .then(
                    (v) => (bResult = v),
                    () => (bResult = 'threw'),
                );
            await driveChain(sc, {
                mode: 'land',
                landIf: (s) => !bSells().includes(s),
                until: () => bSells().length === 1,
                what: "B's first private sell attempt",
                maxVirtualMs: 60_000,
            });
            const bFirst = must(bSells()[0], 'bFirst');
            expect(bFirst.route).toBe('bundle');
            // Setup fact: B's first attempt holds the wallet's next nonce.
            expect(node.minedCount(sc.wallet.address)).toBe(bFirst.tx.nonce);
            // Setup timing: two of B's three target blocks pass before the anti-rug dispatch (see the header).
            await driveChain(sc, {
                mode: 'land',
                landIf: (s) => !bSells().includes(s),
                until: () => node.head >= must(bFirst.targetBlocks[1], 'bFirst.targetBlocks[1]'),
                what: "two of B's first attempt's target blocks passing",
                maxVirtualMs: 60_000,
            });

            // The anti-rug exit of A, queued behind B's escalation.
            const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger.ts');
            let aResult: boolean | 'threw' | undefined;
            triggerAntiRugExit(sc.ctx, sc.dex, sc.token, null, { kind: 'trade', tradeId: a.tradeId }, RUG).then(
                (v) => (aResult = v),
                () => (aResult = 'threw'),
            );
            const bNext = (): Submitted | undefined => bSells().find((s) => s.hash !== bFirst.hash);
            await driveChain(sc, {
                mode: 'land',
                landIf: (s) => !bSells().includes(s),
                until: () => aResult !== undefined && (aSells().length > 0 || bNext() !== undefined),
                what: "A's anti-rug exit ending",
                maxVirtualMs: 180_000,
            });
            const aSell = aSells()[0];
            const index = (s: Submitted | undefined): number => (s ? node.submitted.indexOf(s) : -1);
            const sellBeforeNext = aSell !== undefined && (bNext() === undefined || index(aSell) < index(bNext()));

            // closes-finding: AUD-TX-032
            fixedBug(ctx, 'AUD-TX-032', {
                claim: 'antirug-sell-waits-routine-next-attempt',
                correct: { antiRugSellBeforeRoutineNextAttempt: true, antiRugExitSucceeded: true },
                actual: { antiRugSellBeforeRoutineNextAttempt: sellBeforeNext, antiRugExitSucceeded: aResult === true },
            });
            // Correct-behavior details (each replaces a bug-shape assertion of the RED test): B stepped
            // aside, the anti-rug exit's run kept the wallet between its approval wrap and its sell, A's one
            // sell was signed and the exit was not aborted at its watchdog.
            expect(opEntries('mev.escalation.step-aside', fromLog).length).toBeGreaterThanOrEqual(1);
            expect(opLogged('nonce.lock.run-hold', fromLog)).toBe(true);
            expect(aSells().length).toBe(1);
            expect(opLogged('antirug.exit.bounded-abort', fromLog)).toBe(false);
            expect(getAddress(sc.token)).not.toBe(getAddress(b.token));
            // Let B's escalation end (its public fallback lands) before teardown; B resumed only after A's
            // exit finished, and its next attempt came after A's sell.
            await driveChain(sc, {
                mode: 'land',
                landIf: (s) => !bSells().includes(s) || s.route === 'public',
                until: () => bResult !== undefined,
                what: "B's routine exit ending",
                maxVirtualMs: 300_000,
            });
            expect(opLogged('mev.escalation.resumed', fromLog)).toBe(true);
            expect(bNext()).toBeDefined();
            expect(index(aSell)).toBeLessThan(index(bNext()));
        },
    );
});

describe("AUD-TX-032 plain cases: the exit run hold on the graph's own nonce lock (D-93)", () => {
    async function api() {
        await createScenario({ chain: 'eth', dexType: 'v2' });
        return import('../../../src/infra/concurrency/nonceAuthority.ts');
    }
    function gate(): { wait: () => Promise<void>; open(): void } {
        let open!: () => void;
        const p = new Promise<void>((r) => (open = r));
        return {
            wait: () => p,
            open: () => {
                open();
            },
        };
    }
    function logsOf(op: string, from: number): Array<Record<string, unknown>> {
        return recordedLogs()
            .slice(from)
            .filter((l) => l.obj?.op === op)
            .map((l) => must(l.obj, 'l.obj'));
    }
    type Api = Awaited<ReturnType<typeof api>>;
    /**
     * A routine holder (op exit.sell) that, once released by `go`, steps aside for the queued priority
     * waiter and records when it holds the lock again.
     */
    function routineHolder(
        m: Api,
        wallet: string,
        order: string[],
        go: { wait: () => Promise<void> },
    ): { done: Promise<void>; resumedAt: () => number | null } {
        let at: number | null = null;
        const done = m.withNonceLock(
            'eth',
            wallet,
            async () => {
                await go.wait();
                await must(m.currentNonceLockScope('eth', wallet), "m.currentNonceLockScope('eth', wallet)").stepAside();
                at = Date.now();
                order.push('routine-resumed');
            },
            { lane: 'routine', op: 'exit.sell' },
        );
        return { done, resumedAt: () => at };
    }

    for (const variant of ['watchdog-abort', 'no-signal'] as const) {
        it(`run-hold-bound-${variant}: an exit run that never queues its sell releases the stepped-aside routine holder ${variant === 'watchdog-abort' ? 'when its watchdog signal aborts' : 'at WATCHDOG_BUDGET_MS from its first priority request'}`, async () => {
            const m = await api();
            const wallet = Wallet.createRandom().address;
            const order: string[] = [];
            const logFrom = recordedLogs().length;
            const go = gate();
            const h = routineHolder(m, wallet, order, go);
            const run = m.createNonceLockTicket();
            const watchdog = new AbortController();
            const t0 = Date.now();
            const approve = m.withNonceLock('eth', wallet, async () => void order.push('antirug-approve'), {
                lane: 'priority',
                op: 'antirug.approve',
                ticket: run,
                ...(variant === 'watchdog-abort' ? { signal: watchdog.signal } : {}),
            });
            go.open();
            await approve;
            await stepFor(10, 1);
            // The run never queues its sell and never finishes. The abort comes at 50 s, before the bound.
            const abortAt = 50_000;
            if (variant === 'watchdog-abort') {
                await stepFor(abortAt - 100, 50);
                expect(h.resumedAt()).toBeNull();
                watchdog.abort(new Error('watchdog'));
                await stepFor(20, 1);
                expect(h.resumedAt()).not.toBeNull();
                expect(must(h.resumedAt(), 'h.resumedAt()') - t0).toBeLessThan(abortAt + 50);
                expect(logsOf('nonce.lock.run-hold.ended', logFrom).map((e) => e.cause)).toEqual(['aborted']);
            } else {
                await stepFor(WATCHDOG_MS - 100, 50);
                expect(h.resumedAt()).toBeNull();
                await stepFor(200, 1);
                expect(h.resumedAt()).not.toBeNull();
                expect(must(h.resumedAt(), 'h.resumedAt()') - t0).toBeGreaterThanOrEqual(WATCHDOG_MS);
                expect(must(h.resumedAt(), 'h.resumedAt()') - t0).toBeLessThan(WATCHDOG_MS + 100);
                expect(logsOf('nonce.lock.run-hold.ended', logFrom).map((e) => e.cause)).toEqual(['bound']);
            }
            await h.done;
            expect(order).toEqual(['antirug-approve', 'routine-resumed']);
            run.finish();
        });
    }

    it('run-hold-two-antirug-exits: two anti-rug exit runs interleaved keep the stepped-aside routine holder out until both have finished, each sell in arrival order', async () => {
        const m = await api();
        const wallet = Wallet.createRandom().address;
        const order: string[] = [];
        const go = gate();
        const h = routineHolder(m, wallet, order, go);
        const r1 = m.createNonceLockTicket();
        const r2 = m.createNonceLockTicket();
        const lane = { lane: 'priority' as const };
        const a1 = m.withNonceLock('eth', wallet, async () => void order.push('exit1-approve'), { ...lane, op: 'antirug.approve', ticket: r1 });
        const a2 = m.withNonceLock('eth', wallet, async () => void order.push('exit2-approve'), { ...lane, op: 'antirug.approve', ticket: r2 });
        go.open();
        await Promise.all([a1, a2]);
        await stepFor(10, 1);
        expect(order).toEqual(['exit1-approve', 'exit2-approve']);
        await m.withNonceLock('eth', wallet, async () => void order.push('exit1-sell'), { ...lane, op: 'antirug.sell', ticket: r1 });
        r1.finish();
        await stepFor(10, 1);
        // Exit 2 has not made its sell yet: the routine holder is still out.
        expect(h.resumedAt()).toBeNull();
        await m.withNonceLock('eth', wallet, async () => void order.push('exit2-sell'), { ...lane, op: 'antirug.sell', ticket: r2 });
        await stepFor(10, 1);
        expect(h.resumedAt()).toBeNull();
        r2.finish();
        await h.done;
        expect(order).toEqual(['exit1-approve', 'exit2-approve', 'exit1-sell', 'exit2-sell', 'routine-resumed']);
    });

    it('run-hold-not-for-ticketless-priority-op: a priority op that is not an exit run takes no hold, and the stepped-aside routine holder resumes right after it', async () => {
        const m = await api();
        const wallet = Wallet.createRandom().address;
        const order: string[] = [];
        const logFrom = recordedLogs().length;
        const go = gate();
        const h = routineHolder(m, wallet, order, go);
        let doneAt = 0;
        const p = m.withNonceLock(
            'eth',
            wallet,
            async () => {
                order.push('priority-op');
                doneAt = Date.now();
            },
            { lane: 'priority', op: 'test.priority' },
        );
        go.open();
        await p;
        await stepFor(20, 1);
        expect(h.resumedAt()).not.toBeNull();
        await h.done;
        expect(order).toEqual(['priority-op', 'routine-resumed']);
        expect(must(h.resumedAt(), 'h.resumedAt()') - doneAt).toBeLessThan(20);
        expect(logsOf('nonce.lock.run-hold', logFrom)).toEqual([]);
    });
});
