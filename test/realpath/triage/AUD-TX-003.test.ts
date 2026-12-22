// test/realpath/triage/AUD-TX-003.test.ts
// Phase 23 plan 23-09 Task 2 (AUDIT-02, AC-12, SPEC nonce constraint): RC-11 head-of-line
// blocking. src/bot.ts submitBuyTx = withNonceLock(wallet, () => sendTxWithRetry(...)) holds the
// wallet lock through every private attempt of a snipe buy (each a Flashbots bundle, its wait for
// the first target block, the stats call and the 45 s confirm window), until the escalation ends.
//
// Re-triaged on the realistic chain (Phase 23 review WR-01, operator ruling 2026-11-12): the relay
// now simulates the buy as a real one does, so once the buy's own 60 s deadline (src/bot.ts:1045,
// fixed when the swap is built) has passed, the next attempt's eth_callBundle answers
// "UniswapV2Router: EXPIRED" and the escalation ends there with "Flashbots simulate: tx would
// revert". It does not run the 4 attempts the finding first assumed. Measured here: B's first
// attempt is sent at once, its second about 52 s later, and the third attempt's simulation is
// refused about 105 s after the first submission, which is when B fails clean and lets the lock
// go. The anti-rug exit is dispatched about 8 s into B's escalation, so it still waits behind the
// buy for longer than its 60 s budget. The bug still holds; its lock hold is about 1.75 minutes,
// not about 4. The lock is strictly first-in first-out (src/utils/nonceAuthority.ts): no priority lane
// and no abort. An anti-rug exit of ANOTHER position on the same wallet (src/anti-rug/exitTrigger.ts
// triggerAntiRugExit -> executeFullSell(..., 'anti-rug') under withTimeout(WATCHDOG_BUDGET_MS,
// default 60000)) needs that lock for its approval (src/exitEngine.ts executeFullSell,
// withNonceLock(wallet, () => ensureApproval(...))), so it cannot start, the budget frees the
// caller at 60 s (antirug.exit.bounded-abort), and the abandoned executeFullSell stays queued and
// runs later, when the buy lets go.
//
// Proof on the real path, the order forced exactly (AC-12: every wait is a step of fake time, a
// mined block or a stepUntilTrue; nothing is held, so the bot's HTTP provider never stalls,
// AUD-TX-028). On one simulated ETH chain and one wallet:
//   1. Position A: a real uniswap-v2 snipe with anti-rug live (ETH_ANTIRUG_LIVE_EXECUTE=true),
//      bought, armed (exit monitor and anti-rug) and given the sell side of the chain
//      (fixtures/AUD-API-001-dashboard-sell.ts heldPosition).
//   2. 31 s later (past the 30 s snipe cooldown), token B launches on sushiswap-v2
//      (fixtures/AUD-TX-003-second-launch.ts) and the bot's real sushiswap listener snipes it. B's
//      bundles are never included: each gets its 12 s slot and an empty block
//      (fixtures/AUD-TX-002-lock.ts missBundlesUntil). The buy now holds the wallet lock.
//   3. Right after one of A's exit-monitor polls (a fixed 5 s interval), the deployer pulls 95
//      percent of A's liquidity through the real router (fixtures/AUD-EXIT-014-rug.ts); the real
//      detector evaluates the rug, schedules its one-block confirm gate, the next block is mined,
//      and it dispatches the anti-rug exit, which clears A's timers, so no routine stop-loss exit
//      of A can take A's sell lock first (asserted after the marker).
//
// What is measured, from the `at` field (fake-clock ms) of the timeline's op and submit entries
// (plan 23-02): whether A's emergency sell started (an approve or sell of A from the wallet, or its
// exit.full.submitted line) within the 60 s budget after antirug.exit.dispatch. Correct: it starts
// within its budget (card OD-17: a priority lane for anti-rug exits, an abortable buy escalation,
// or releasing the lock between attempts). Today: it does not; antirug.exit.bounded-abort is
// logged exactly 60 000 fake ms after the dispatch, while B's escalation still holds the lock. A
// fix-shaped in-memory mutant that lets the anti-rug approval skip the queue reads "looks fixed"
// (D-08); a wrong fix that gives only the anti-rug private SELL a priority lane (the approval still
// queues) records the bug unchanged. After the marker: the abort's elapsed time, B still
// escalating at the abort, then B's buy failing clean once the relay refuses its expired third
// attempt (lock held about 105 s) and only then A's abandoned exit sending its approval, and
// selling the remains.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.
//
// Phase 24 plan 24-05 (OD-17, rulings D-06 and D-02; two consecutive fix commits): converted to
// fixedBug. Commit A bounded every lock wait and removed a waiter whose caller gave up (claim
// timed-out-waiter-never-runs, the finding's "left queued" part). Commit B gave the lock a priority
// lane: every acquisition of an anti-rug exit (its approval and its sell) waits there, served before
// any routine waiter, and a buy escalation holding the lock yields to it once its in-flight attempt
// can no longer land (src/utils/mevStrategies/reconciliation.ts, NONCE_LOCK_PREEMPTED). The claim
// antirug-exit-queued-behind-buy now reads the anti-rug sell starting inside its budget with no
// further buy attempt signed before it (AC-24).

import { describe, expect, it } from 'vitest';
import { Transaction, Wallet, getAddress } from 'ethers';
import type { OpEntry, SubmitEntry } from '../harness/capture.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { driveChain, heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { ERC20, buyRow, exitQuotes, opLogged, subscribedTo } from './fixtures/AUD-EXIT-002-position.ts';
import { decodeSellRaw, sellRouterOf, sellsSubmitted } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug.ts';
import { graphWithNonceLock, missBundlesUntil } from './fixtures/AUD-TX-002-lock.ts';
import { secondLaunch } from './fixtures/AUD-TX-003-second-launch.ts';
import { must } from '../../helpers/must.ts';

const BUDGET_MS = 60_000;
const ROUTINE_WAIT_MS = 450_000;
const APPROVE = must(ERC20.getFunction('approve'), "ERC20.getFunction('approve')").selector;

function opsAt(sc: Scenario, op: string, from = 0): OpEntry[] {
    return sc.timeline.entries.slice(from).filter((e): e is OpEntry => e.kind === 'op' && e.op === op);
}

function submitsAt(sc: Scenario, from = 0): SubmitEntry[] {
    return sc.timeline.entries.slice(from).filter((e): e is SubmitEntry => e.kind === 'submit');
}

describe('AUD-TX-003: a snipe buy holds the wallet nonce lock through its private attempts, so an anti-rug exit of another position cannot start (RC-11)', () => {
    // Own time limit: about 6 minutes of fake time are stepped. Measured on Node 22.16.0: 1.8 s alone
    // and 6.2 s in the full parallel `npm test` run, above 40 percent of the 15 s default (before
    // the submission classifier was cached it took 9 s alone and timed out at 15 s in the full run).
    it(
        'antirug-exit-queued-behind-buy: a rug of position A while a snipe of token B escalates privately gets an emergency sell that does not start within its 60 s budget and runs only after the buy lets go',
        { timeout: 30_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true' } });
            const { node } = sc;
            expect(sc.ctx.chain.antiRug.liveExecute).toBe(true);
            const b = secondLaunch(sc);

            // 1. Position A, bought and armed.
            const pos = await heldPosition(sc);
            expect(sc.graph.registry.getRegisteredPositions('eth').map((p) => p.tradeId)).toEqual([pos.tradeId]);

            // 2. Token B launches 31 s later (past the 30 s cooldown) and the bot snipes it; its bundles miss.
            await sc.graph.bot.startDexListener(sc.ctx, b.dex);
            await stepUntilTrue(() => subscribedTo(sc, b.dex.factoryAddress), { what: 'the sushiswap listener subscribing to PairCreated' });
            await stepFor(31_000, 100);
            const bRouter = getAddress(b.dex.routerAddress);
            const bBuys = (): string[] =>
                node.submitted.filter((s) => s.route === 'bundle' && s.tx.to !== null && getAddress(s.tx.to) === bRouter).map((s) => s.hash);
            await b.fire();
            await missBundlesUntil(sc, { until: () => bBuys().length === 1, what: "B's first private buy attempt", maxVirtualMs: 60_000 });
            const bFirstSubmit = must(
                submitsAt(sc).find((e) => e.hash === bBuys()[0]),
                'submitsAt(sc).find((e) => e.hash === bBuys()[0])',
            );

            // 3. Right after one of A's exit polls, the rug; the confirm block; the anti-rug dispatch.
            const quotesBefore = exitQuotes(sc).length;
            await missBundlesUntil(sc, { until: () => exitQuotes(sc).length > quotesBefore, what: "one of A's exit-monitor polls", maxVirtualMs: 10_000 });
            const fromLog = recordedLogs().length;
            const fromEntry = sc.timeline.entries.length;
            await pullLiquidity(sc, { removeBps: 9_500n });
            await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromLog), {
                what: 'the anti-rug confirm gate being scheduled',
                maxSteps: 2_000,
            });
            node.mine({ include: [] });
            await stepUntilTrue(() => opLogged('antirug.exit.dispatch', fromLog), { what: 'the anti-rug exit being dispatched', maxSteps: 2_000 });
            const dispatch = must(opsAt(sc, 'antirug.exit.dispatch', fromEntry)[0], 'dispatch');
            expect(dispatch.fields.tradeId).toBe(pos.tradeId);

            // A's emergency sell has started once the wallet sends an approve or sell of A, or logs it.
            // Each submission is classified once (a Transaction recovers its sender on every read of
            // `from`, too slow to repeat at every 50 ms step); the timeline entry already carries the
            // sender and target, and the raw transaction is decoded with real ethers.
            const isAExit = new Map<string, boolean>();
            const classify = (e: SubmitEntry): boolean => {
                let v = isAExit.get(e.hash);
                if (v === undefined) {
                    const fromWallet = e.from === getAddress(sc.wallet.address);
                    const approveOfA = e.to === getAddress(sc.token) && Transaction.from(e.raw).data.startsWith(APPROVE);
                    v = fromWallet && (approveOfA || decodeSellRaw(e.raw, sellRouterOf(sc), sc.token) !== null);
                    isAExit.set(e.hash, v);
                }
                return v;
            };
            const aStarts = (): number[] => [
                ...submitsAt(sc, fromEntry)
                    .filter(classify)
                    .map((e) => e.at),
                ...opsAt(sc, 'exit.full.submitted', fromEntry)
                    .filter((e) => e.fields.reason === 'anti-rug')
                    .map((e) => e.at),
            ];
            await missBundlesUntil(sc, {
                until: () => aStarts().length > 0 || opLogged('antirug.exit.bounded-abort', fromLog),
                what: "A's emergency sell starting or its budget running out",
                maxVirtualMs: BUDGET_MS + 10_000,
            });
            const startedInBudget = aStarts().some((at) => at - dispatch.at <= BUDGET_MS);
            const firstAStart = aStarts().length > 0 ? Math.min(...aStarts()) : null;
            // B's buy attempts signed after the dispatch and before A's emergency sell started (AC-24: none).
            const bAttemptsBeforeEmergencySell = submitsAt(sc, fromEntry).filter(
                (e) => bBuys().includes(e.hash) && (firstAStart === null || e.at < firstAStart),
            ).length;

            // Phase 24 plan 24-05 (AUD-TX-003 commit B, OD-17, D-02): converted to fixedBug; correct is
            // stricter (the anti-rug exit starts within its budget AND no further buy attempt is signed
            // before it, AC-24).
            // closes-finding: AUD-TX-003
            fixedBug(ctx, 'AUD-TX-003', {
                claim: 'antirug-exit-queued-behind-buy',
                correct: { emergencySellStartedWithinBudget: true, buyAttemptsSignedBeforeEmergencySell: 0 },
                actual: { emergencySellStartedWithinBudget: startedInBudget, buyAttemptsSignedBeforeEmergencySell: bAttemptsBeforeEmergencySell },
            });

            // Correct-behavior detail, after the marker. The anti-rug exit waited in the wallet lock's
            // priority lane; B's buy escalation, holding the lock, read yieldRequested, waited until its
            // one in-flight attempt could no longer land (the head past its last target block, no
            // receipt, nonce not advanced) and gave up: one mev.escalation.preempted, one
            // buy.preempted-by-antirug, no fail-clean, no second attempt. A's emergency sell then started
            // inside its budget (no watchdog abort), first with the very nonce B's attempt had used, which
            // B's bundle never consumed and no longer could. Pins replaced (old -> new): the 60 s abort ->
            // no abort; no A send at the abort -> A's first send inside the budget; B still escalating with
            // 2 or more attempts -> B gave up after 1; B failing clean after the relay refused its expired
            // third attempt (about 105 s of lock hold) -> B preempted within one "can no longer land"
            // window; A's abandoned exit sending only after B let go -> A selling the position now.
            expect(opsAt(sc, 'antirug.exit.bounded-abort', fromEntry)).toEqual([]);
            expect(firstAStart).not.toBeNull();
            expect(must(firstAStart, 'firstAStart') - dispatch.at).toBeLessThan(BUDGET_MS);
            const preempted = opsAt(sc, 'mev.escalation.preempted', fromEntry);
            expect(preempted).toHaveLength(1);
            expect(must(preempted[0], 'preempted[0]').at).toBeLessThanOrEqual(must(firstAStart, 'firstAStart'));
            expect(bBuys()).toHaveLength(1);
            expect(opLogged('buy.snipe.fail-clean')).toBe(false);
            const bNonce = must(
                node.submitted.find((s) => s.hash === bBuys()[0]),
                'node.submitted.find((s) => s.hash === bBuys()[0])',
            ).tx.nonce;
            // Plan 24-19 (AUD-ANTIRUG-003): the one dispatch's sell is logged (exit.full.submitted, which
            // ended the wait above) a step before its submission reaches the node; wait for that send.
            await missBundlesUntil(sc, {
                until: () => submitsAt(sc, fromEntry).some(classify),
                what: "A's first emergency send reaching the node",
                maxVirtualMs: 10_000,
            });
            const firstASend = must(
                submitsAt(sc, fromEntry)
                    .filter(classify)
                    .sort((x, y) => x.at - y.at)[0],
                'firstASend',
            );
            expect(firstASend.nonce).toBe(bNonce);
            // The one "can no longer land" window: B's first submission to its yield, at most 3 target
            // blocks x 12 s + a poll and an RPC bound (24-FIX-PROTOCOL.md section 11, about 51 s).
            expect(must(preempted[0], 'preempted[0]').at - bFirstSubmit.at).toBeLessThanOrEqual(3 * 12_000 + 15_000 + 4_000);
            // No routine exit of A ran before the anti-rug dispatch or took A's sell lock from it. The
            // first anti-rug exit took the lock; the pull's other pair logs each dispatched again at the
            // same fake time (how many is AUD-ANTIRUG-003's claim, not asserted here), and each of those
            // was refused by that held sell lock, for reason anti-rug, at once.
            expect(opsAt(sc, 'exit.full.submitted').filter((e) => e.at < dispatch.at)).toEqual([]);
            const dispatches = opsAt(sc, 'antirug.exit.dispatch', fromEntry);
            expect(dispatches.every((d) => d.at === dispatch.at && d.fields.tradeId === pos.tradeId)).toBe(true);
            const refusals = recordedLogs()
                .slice(fromLog)
                .filter((l) => l.msg === 'Another exit already handling token, skipping');
            expect(refusals).toHaveLength(dispatches.length - 1);
            expect(refusals.every((l) => l.obj?.reason === 'anti-rug' && l.obj?.token === sc.token)).toBe(true);

            // B's handler reports the yield (once) and does not retry; A's exit sells the position.
            await stepUntilTrue(() => opLogged('buy.preempted-by-antirug', fromLog), { what: "B's handler reporting the yield", maxSteps: 2_000 });
            expect(opsAt(sc, 'buy.preempted-by-antirug', fromEntry)).toHaveLength(1);
            await driveChain(sc, { mode: 'land', until: () => must(buyRow(sc), 'buyRow(sc)').status === 'sold', what: "A's emergency sell landing" });
            expect(sellsSubmitted(sc).length).toBeGreaterThanOrEqual(1);
            expect(bBuys()).toHaveLength(1);
        },
    );

    it('timed-out-waiter-never-runs: a routine waiter behind a holder kept past NONCE_LOCK_WAIT_MS is dropped and never runs after the holder releases', async (ctx) => {
        // Phase 24 plan 24-05 (OD-17, D-06; the finding's "left queued" part): the graph's own
        // withNonceLock on the fake clock. A test op holds the wallet lock past the routine bound
        // (test/.env.test NONCE_LOCK_WAIT_MS=450000), then releases; the waiter's outcome is read with
        // Promise.allSettled after the release and a microtask flush, so the old lock (no bound: the
        // waiter runs once the holder lets go) yields a value, never a hang.
        await createScenario({ chain: 'eth', dexType: 'v2' });
        const withNonceLock = await graphWithNonceLock();
        const wallet = Wallet.createRandom().address;
        let open!: () => void;
        const gate = new Promise<void>((r) => (open = r));
        const holder = withNonceLock('eth', wallet, () => gate, { op: 'test.holder' });
        let bodyRan = false;
        const waiter = withNonceLock(
            'eth',
            wallet,
            async () => {
                bodyRan = true;
            },
            { op: 'test.routine-waiter' },
        );
        // Settle handlers are attached before time is stepped, so the waiter's rejection (if any) is handled.
        const outcomes = Promise.allSettled([holder, waiter]);
        await stepFor(ROUTINE_WAIT_MS + 1_000, 1_000);
        open();
        const [, settled] = await outcomes;
        await stepFor(100, 10);
        const rejectedWith = settled.status === 'rejected' ? ((settled.reason as { code?: string } | undefined)?.code ?? 'rejected-without-code') : null;

        // closes-finding: AUD-TX-003
        fixedBug(ctx, 'AUD-TX-003', {
            claim: 'timed-out-waiter-never-runs',
            correct: { rejectedWith: 'NONCE_LOCK_WAIT_TIMEOUT', bodyRan: false },
            actual: { rejectedWith, bodyRan },
        });
    });
});
