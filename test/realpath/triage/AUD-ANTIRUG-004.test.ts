// test/realpath/triage/AUD-ANTIRUG-004.test.ts
// Phase 23 plan 23-10 Task 3 (AUDIT-02, AC-12): AUD-ANTIRUG-004, a failed anti-rug escape is never
// retried by the detector.
//
// The sites: src/anti-rug/detector.ts scheduleConfirmBlocksGate removes its block handler before
// it re-evaluates (one gate is one attempt), awaits triggerAntiRugExit and discards the boolean; no
// pending-rug state is kept anywhere in the module, and dispatch is driven only by new logs (plus
// backfill replays and the V3 grace watcher). src/anti-rug/exitTrigger.ts clears every timer of
// the token before executeFullSell and, on a false result, only broadcasts exit-fired success
// false and counts the breaker; its comment says the position "retries on a later poll/anti-rug
// cycle", but no anti-rug cycle exists.
//
// Proof on the real path: a real ETH V2 snipe, bought and armed, anti-rug live
// (ETH_ANTIRUG_LIVE_EXECUTE=true, ETH_ANTIRUG_CONFIRM_BLOCKS=1, and
// ETH_ANTIRUG_CIRCUIT_BREAKER_TRIGGERS=100 so the breaker cannot decide the result; fixtures/
// AUD-ANTIRUG-003-live.ts). Right after an exit-monitor poll, the deployer pulls 95 percent of the
// liquidity through the real router (all three signals trip), the confirm block is mined and the
// anti-rug exit is dispatched. Its first submission, the token approval's eth_sendRawTransaction,
// is refused once by the node (FakeNode.failNext, aimed at that call only, with a geth-shaped
// "transaction underpriced" error, as a node refuses a transaction whose fee it will not accept),
// so the escape fails before any sell is sent. Then the chain runs for 2 minutes of fake time, an
// empty block every 12 s and every transaction of the wallet landed as the network would. Measured:
// whether anti-rug dispatched the escape again within that window. The routine exit monitor's own
// behavior after the failure is AUD-EXIT-007's ground and is neither driven nor asserted; any sell
// it makes carries reason stop-loss, never anti-rug.
//
// Why this failure and not a held sell lock: a refusal by the sell lock is AUD-EXIT-014's claim, and
// its fix (the anti-rug exit waits for, or pre-empts, the exit in flight) would remove the refusal
// this test needs. A refused approval is a failure no other finding's fix removes.
//
// Fix signal (D-08): a gate that keeps the unsafe verdict pending and re-dispatches on the next
// block while the position is still held (the recommendation, card ANTIRUG-01) reads "looks fixed"
// (fix-shaped src mutation, restored).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { harnessState, type Submitted } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepUntilTrue, v3AmountOut } from '../harness/world.ts';
import { driveBlocks, pullSecondV2 } from './fixtures/AUD-ANTIRUG-004-retry.ts';
import { installSellPath } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { secondV2Launch } from './fixtures/AUD-TX-002-two-tokens.ts';
import { afterExitPoll, breaker, driveFor, exitFiredSince, liveGates, liveOverrides, noExitInFlight } from './fixtures/AUD-ANTIRUG-003-live.ts';
import { heldPosition, sellsSince } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { buyAndMine, buyRow, listen, opEntries, opLogged, refuseApproveAtBuy, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug.ts';
import { must } from '../../helpers/must.ts';

const TRIGGERS = 100;
const WINDOW_MS = 120_000;
/** NONCE_LOCK_PRIORITY_WAIT_MS in test/.env.test. */
const PRIORITY_WAIT_MS = 150_000;

describe('AUD-ANTIRUG-004: a failed anti-rug escape is not retried', () => {
    it('failed-escape-not-retried: an anti-rug exit whose approval the node refuses is never dispatched again within 2 minutes of fake time while the position is still held', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(TRIGGERS) });
        const { node } = sc;
        liveGates(sc, TRIGGERS);
        // Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31): the escape must approve first, so the buy's own
        // approval (approve-at-buy) is refused once and fails (fixtures/AUD-EXIT-002-position.ts).
        refuseApproveAtBuy(sc);
        const pos = await heldPosition(sc);

        // The escape's first submission (its approval) is refused once. Plan 24-16 Task 4 (D-31): an
        // exit-time approval is private now (a Flashbots bundle on eth), so the refusal is the relay's
        // answer to its bundle simulation (was: the node's eth_sendRawTransaction of a public approve).
        const fromLog = recordedLogs().length;
        const fromBroadcast = harnessState().broadcasts.length;
        const fromSubmit = node.submitted.length;
        const refusal = node.failNext('eth_callBundle', {
            after: () => opLogged('antirug.exit.dispatch', fromLog),
            error: { code: -32000, message: 'transaction underpriced' },
        });

        await afterExitPoll(sc);
        await pullLiquidity(sc, { removeBps: 9_500n });
        await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromLog), { what: 'the anti-rug confirm gate being scheduled', maxSteps: 2_000 });
        node.mine({ include: [] });
        await stepUntilTrue(() => opLogged('antirug.exit.dispatch', fromLog), { what: 'the anti-rug exit being dispatched', maxSteps: 2_000 });
        const firstDispatches = (): number => opEntries('antirug.exit.dispatch', fromLog).length;
        // The escape returned after its refused approval: the refusal fired, an exit-fired broadcast
        // came, and no exit of the token is in flight. An outcome wait, never a count match of
        // broadcasts to dispatch logs, so the AUD-ANTIRUG-003 fix (an in-flight duplicate returns
        // early without a broadcast) does not stall this setup (review WR-09).
        await stepUntilTrue(() => refusal.fired >= 1 && exitFiredSince(fromBroadcast, pos.tradeId).length >= 1 && noExitInFlight(sc), {
            what: 'the anti-rug escape returning after its refused approval',
            maxSteps: 2_000,
        });
        const dispatchesOfTheRug = firstDispatches();
        expect(exitFiredSince(fromBroadcast, pos.tradeId).every((f) => f.success === false)).toBe(true);
        // The escape failed on a still-held position (no sell was sent).
        expect(must(buyRow(sc), 'buyRow(sc)').status).not.toBe('sold');
        expect(sellsSince(sc, fromSubmit)).toEqual([]);

        // The window: 2 minutes of fake time, a block every 12 s, the wallet's transactions landed.
        const fromRetry = recordedLogs().length;
        const retried = (): boolean => opEntries('antirug.exit.dispatch', fromRetry).length > 0;
        await driveFor(sc, retried, WINDOW_MS);

        // closes-finding: AUD-ANTIRUG-004
        fixedBug(ctx, 'AUD-ANTIRUG-004', {
            claim: 'failed-escape-not-retried',
            correct: { escapeDispatchedAgain: true },
            actual: { escapeDispatchedAgain: retried() },
        });
        // Details (plan 24-19 Task 2): the retry was the escape's next attempt on a new block, and it
        // sells the position; the breaker counted the one rug event once.
        expect(dispatchesOfTheRug).toBe(1);
        expect(opEntries('antirug.escape.retry', fromRetry).length).toBeGreaterThanOrEqual(1);
        await driveFor(sc, () => must(buyRow(sc), 'buyRow(sc)').status === 'sold' && noExitInFlight(sc), WINDOW_MS);
        expect(must(buyRow(sc), 'buyRow(sc)').status).toBe('sold');
        const cb = await breaker();
        expect(cb.getRecentTriggers('eth')).toHaveLength(1);
        expect(opEntries('antirug.retry.exhausted', fromLog)).toEqual([]);
    });
});

// Plan 24-19 Task 2 (AUD-ANTIRUG-004, OD-45, D-40, D-03, D-57): the retry belongs to its rug event and
// keeps trying behind a stuck nonce.
describe('AUD-ANTIRUG-004: the retry of a failed escape', () => {
    it("escape-behind-unreplaceable-stuck-nonce-dropped: a detected rug on T whose first escape is dropped at its priority lock-wait bound behind U's anti-rug sell stuck at the anti-rug ceiling is retried each block and signs on the next nonce once U's sell mines, counted once", async (ctx) => {
        // Roles (as in AUD-TX-002 antirug-behind-unreplaceable-stuck-nonce-silent): U is the scenario's
        // V3 token, whose anti-rug sell is sent clamped at the anti-rug ceiling and held unmined (no
        // replacement fits); T is a second token (a mined V2 snipe) that the detector watches. Here T's
        // escape comes from a real rug on T's pair through the detector, not a direct dispatch.
        // Plan 24-27 (AUD-EXIT-032): the anti-rug exit now gives up at its own ladder bound (597 s on Base at
        // test/.env.test), longer than NONCE_LOCK_PRIORITY_WAIT_MS (150 s), so T's first escape, queued
        // behind the stuck sell, is dropped by the lock's own wait bound (D-06), not by its watchdog. The
        // retry window (150 blocks of 2 s) is shorter than the give-up bound, so the lock bound is the one
        // that leaves room for the D-40 retries this case is about.
        const sc = await createScenario({
            chain: 'base',
            dexType: 'v3',
            overrides: { BASE_ANTIRUG_LIVE_EXECUTE: 'true', BASE_MAX_GAS_PRICE_GWEI: '0.013', BASE_ANTIRUG_MAX_GAS_PRICE_GWEI: '0.015' },
        });
        const antiRugCeiling = 15_000_000n;
        const blockMs = 2_000;
        await listen(sc);
        const { buy: uBuy } = await buyAndMine(sc);
        sc.node.mine({ include: [] });
        sc.node.mine({ include: [] });
        await waitAntiRugArmed(sc);
        const uRow = buyRow(sc);
        if (!uRow || uRow.status !== 'pending') throw new Error(`no pending buy row for U (${JSON.stringify(uRow)})`);
        installSellPath(sc, { bought: v3AmountOut(uBuy.tx.value, sc.reserves.weth, sc.reserves.token, must(sc.feeTier, 'sc.feeTier')) });
        const t = secondV2Launch(sc);
        await t.listen();
        await driveBlocks(sc, { blockMs, forMs: 31_000, held: new Set() });
        const wallet = sc.wallet.address.toLowerCase();
        const fromT = sc.node.submitted.length;
        await t.fire();
        const tBuys = (): Submitted[] =>
            sc.node.submitted
                .slice(fromT)
                .filter((s) => (s.tx.from ?? '').toLowerCase() === wallet && s.tx.to?.toLowerCase() === t.dex.routerAddress.toLowerCase());
        await stepUntilTrue(() => tBuys().length === 1, { what: 'the bot sending its snipe buy of T', maxSteps: 20_000 });
        const tRowOf = (): { id: number; status: string } | undefined =>
            sc.graph.db.prepare("SELECT id, status FROM trades WHERE token = ? AND action = 'buy'").get(t.token) as { id: number; status: string } | undefined;
        await driveBlocks(sc, { blockMs, forMs: 60_000, held: new Set(), until: () => tRowOf() !== undefined && opEntries('antirug.register').length >= 2 });
        const tRow = tRowOf();
        if (!tRow || tRow.status !== 'pending') throw new Error(`no pending buy row for T (${JSON.stringify(tRow)})`);
        expect(opEntries('antirug.register').some((e) => String(e.pair).toLowerCase() === t.pair.toLowerCase())).toBe(true);

        // U's anti-rug sell, sent at the anti-rug ceiling and held unmined past its wait bound.
        const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger.ts');
        const held = new Set<string>();
        const fromU = sc.node.submitted.length;
        const uSellOf = (): Submitted | undefined =>
            sc.node.submitted
                .slice(fromU)
                .find((s) => (s.tx.from ?? '').toLowerCase() === wallet && s.tx.to?.toLowerCase() === sc.dex.swapRouterAddress.toLowerCase());
        let uDone: boolean | 'threw' | undefined;
        triggerAntiRugExit(sc.ctx, sc.dex, sc.token, sc.feeTier, { kind: 'trade', tradeId: uRow.id }, U_RUG).then(
            (v) => (uDone = v),
            () => (uDone = 'threw'),
        );
        await driveBlocks(sc, { blockMs, forMs: 60_000, held, until: () => uSellOf() !== undefined, holdIf: (s) => s === uSellOf() });
        const uSell = uSellOf();
        if (!uSell) throw new Error("U's anti-rug sell was not sent");
        const stuckNonce = uSell.tx.nonce;
        expect(uSell.tx.maxFeePerGas).toBe(antiRugCeiling);
        await driveBlocks(sc, { blockMs, forMs: 66_000, held });
        expect(sc.node.minedCount(sc.wallet.address)).toBe(stuckNonce);

        // The rug on T: the detector's confirm gate, then T's first escape, which waits behind the
        // stuck sell and is dropped at the lock's priority wait bound.
        const fromLog = recordedLogs().length;
        const fromAlerts = recordedAlerts().length;
        const pull = await pullSecondV2(sc, t, { removeBps: 9_500n });
        await driveBlocks(sc, { blockMs, forMs: 30_000, held, until: () => opEntries('antirug.exit.dispatch', fromLog).length >= 1 });
        expect(opEntries('antirug.exit.dispatch', fromLog)).toHaveLength(1);
        const tEvent = `trade:${tRow.id}@${pull.hash.toLowerCase().slice(0, 18)}`;
        await driveBlocks(sc, { blockMs, forMs: PRIORITY_WAIT_MS + 30_000, held, until: () => opEntries('antirug.escape.retry-pending', fromLog).length >= 1 });
        const headAtFailure = sc.node.head;
        const firstDroppedAtLockBound = opEntries('nonce.lock.wait-timeout', fromLog).some(
            (e) => e.lane === 'priority' && e.boundKey === 'NONCE_LOCK_PRIORITY_WAIT_MS',
        );
        const firstAbortedAtWatchdog = opLogged('antirug.exit.bounded-abort', fromLog);
        // The retry: dispatched again on the next block, still behind the stuck sell.
        await driveBlocks(sc, { blockMs, forMs: 10_000, held, until: () => opEntries('antirug.escape.retry', fromLog).length >= 1 });
        const firstRetry = opEntries('antirug.escape.retry', fromLog)[0];
        const retriedEachBlock = firstRetry !== undefined && Number(firstRetry.block) <= headAtFailure + 1;

        // U's stuck sell mines (the base fee fell under its bid); T's next attempt signs on the next nonce.
        const fromTSend = sc.node.submitted.length;
        held.delete(uSell.hash);
        const tSend = (): Submitted | undefined =>
            sc.node.submitted.slice(fromTSend).find((s) => (s.tx.from ?? '').toLowerCase() === wallet && s.hash !== uSell.hash);
        await driveBlocks(sc, { blockMs, forMs: 300_000, held, until: () => tRowOf()?.status === 'sold' && uDone !== undefined });
        const done = opEntries('antirug.escape.done', fromLog).find((e) => e.rugEventId === tEvent);
        const cb = await breaker();

        // closes-finding: AUD-ANTIRUG-004
        fixedBug(ctx, 'AUD-ANTIRUG-004', {
            claim: 'escape-behind-unreplaceable-stuck-nonce-dropped',
            correct: { retriedEachBlock: true, tSignedOnNonce: stuckNonce + 1, withinRetryBlocks: true, exhaustedAlerts: 0, breakerCountForEvent: 1 },
            actual: {
                retriedEachBlock,
                tSignedOnNonce: tSend()?.tx.nonce ?? null,
                withinRetryBlocks: done?.outcome === 'sold',
                exhaustedAlerts: opEntries('antirug.retry.exhausted', fromLog).length,
                breakerCountForEvent: cb.getRecentTriggers('base').filter((e) => e.rugEventId === tEvent).length,
            },
        });
        // Details: the first escape was dropped at the lock's priority wait bound, before its watchdog
        // (D-57: nothing took the stuck nonce over), the breaker stayed untripped, and no exhausted alert
        // was sent.
        expect(firstDroppedAtLockBound).toBe(true);
        expect(firstAbortedAtWatchdog).toBe(false);
        expect(sc.ctx.chain.antiRug.retryBlocks).toBe(150);
        expect(opEntries('antirug.confirm-gate.scheduled', fromLog).map((e) => e.rugEventId)).toEqual([tEvent]);
        expect(cb.isCircuitBreakerTripped('base')).toBe(false);
        expect(
            recordedAlerts()
                .slice(fromAlerts)
                .filter((a) => /RETRY EXHAUSTED/.test(a.message)),
        ).toEqual([]);
    });

    it('five failed retries of one rug event count once; a second removal on the same position counts as a second event', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(3) });
        const { node } = sc;
        liveGates(sc, 3);
        refuseApproveAtBuy(sc);
        await heldPosition(sc);
        const cb = await breaker();
        const fromLog = recordedLogs().length;
        let failing = true;
        // Every escape attempt's first submission (its private approval) is refused while `failing`.
        const refusal = node.failNext('eth_callBundle', {
            times: 1_000,
            after: () => failing && opLogged('antirug.exit.dispatch', fromLog),
            error: { code: -32000, message: 'transaction underpriced' },
        });
        await afterExitPoll(sc);
        const pull1 = await pullLiquidity(sc, { removeBps: 9_500n });
        await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromLog), { what: 'the anti-rug confirm gate being scheduled', maxSteps: 2_000 });
        node.mine({ include: [] });
        await driveFor(sc, () => opEntries('antirug.escape.retry-pending', fromLog).length >= 5, 300_000);
        const event1 = `trade:${must(buyRow(sc), 'buyRow(sc)').id}@${pull1.hash.toLowerCase().slice(0, 18)}`;
        const afterFive = {
            failedAttempts: opEntries('antirug.escape.retry-pending', fromLog).length,
            countForEvent: cb.getRecentTriggers('eth').filter((e) => e.rugEventId === event1).length,
            tripped: cb.isCircuitBreakerTripped('eth'),
        };
        expect(afterFive).toEqual({ failedAttempts: 5, countForEvent: 1, tripped: false });
        expect(refusal.fired).toBeGreaterThanOrEqual(5);

        // A second removal transaction on the same still-held position: a second event.
        const fromSecond = recordedLogs().length;
        const pull2 = await pullLiquidity(sc, { removeBps: 5_000n });
        const event2 = `trade:${must(buyRow(sc), 'buyRow(sc)').id}@${pull2.hash.toLowerCase().slice(0, 18)}`;
        await driveFor(sc, () => cb.getRecentTriggers('eth').some((e) => e.rugEventId === event2), 120_000);
        expect(opEntries('antirug.confirm-gate.scheduled', fromSecond).map((e) => e.rugEventId)).toEqual([event2]);
        expect(cb.getRecentTriggers('eth').map((e) => e.rugEventId)).toEqual([event1, event2]);
        expect(cb.isCircuitBreakerTripped('eth')).toBe(false);

        // The refusals stop; the next retry sells.
        failing = false;
        await driveFor(sc, () => must(buyRow(sc), 'buyRow(sc)').status === 'sold' && noExitInFlight(sc), 300_000);
        expect(must(buyRow(sc), 'buyRow(sc)').status).toBe('sold');
        expect(cb.getRecentTriggers('eth')).toHaveLength(2);
        expect(cb.isCircuitBreakerTripped('eth')).toBe(false);
    });
});

const U_RUG = {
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
