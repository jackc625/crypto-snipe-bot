// test/realpath/triage/AUD-ANTIRUG-005.test.ts
// Phase 23 plan 23-10 Task 3 (AUDIT-02, AC-12): AUD-ANTIRUG-005, the backfill does not keep its
// own contract.
//
// The sites (src/anti-rug/detector.ts): backfillSinceLastSeen replays the logs of the window
// (chain_state.last_seen_block + 1 .. head) through evaluateRugSignalsShim, which is the live
// evaluator; the evaluator itself schedules the confirm gate on an unsafe verdict, and the gate
// calls triggerAntiRugExit. The code's own contract, in three comments (startChainAntiRugListener,
// the backfill header and the replay loop, D-BACKFILL): backfilled triggers log
// antirug.backfill.too-late and NEVER call triggerAntiRugExit. On the WebSocket path
// last_seen_block is written only inside backfillSinceLastSeen; the live dispatcher
// (dispatchEvent) never advances it.
//
// Proof on the real path: a real ETH V2 snipe, bought and armed (the arming backfill writes the
// cursor at the head), anti-rug live (ETH_ANTIRUG_LIVE_EXECUTE=true, ETH_ANTIRUG_CONFIRM_BLOCKS=1,
// ETH_ANTIRUG_CIRCUIT_BREAKER_TRIGGERS=100 so the breaker cannot decide the result; fixtures/
// AUD-ANTIRUG-003-live.ts), and the deployer's real 95 percent router liquidity pull (all three
// signals trip; fixtures/AUD-EXIT-014-rug.ts).
//   - backfill-fires-live-exit: the fake node closes the socket from its side (dropSocket, 1006)
//     right after an exit-monitor poll, and the pull is mined while no socket is open, so no live
//     subscription sees it. One second later the anti-rug reconnect re-subscribes and runs the real
//     backfill, whose window holds the pull. Precondition, true for the bug and the contract alike:
//     the backfill evaluated the pull unsafe (op antirug.backfill.too-late with the live gates on).
//     Then one confirm block. Measured within 30 s of fake time: whether triggerAntiRugExit was
//     reached from that backfill (op antirug.exit.dispatch) and a new anti-rug sell entered
//     node.submitted (op exit.full.submitted with reason anti-rug, and the bundle on the node).
//   - live-dispatch-does-not-advance-cursor: the pull is delivered live on the open socket and
//     dispatched (precondition: op antirug.exit.dispatch, so a dry run or a gate miss fails here),
//     and the exit sells. Measured from the real database: whether chain_state.last_seen_block
//     reached the block of the log the bot dispatched live.
// The routine stop-loss takes no part: a pro-rata removal leaves the price unchanged, and each
// action starts right after an exit poll.
//
// Which contract is right for a still-held position (exit on a backfilled rug, or alert only) is
// card ANTIRUG-02's decision; this file holds the code to its own documented contract, as the plan
// directs. Sub-claims 3 to 5 stay code-read.
//
// Fix signals (D-08), fix-shaped src mutations, restored: a backfill replay that cannot schedule
// the confirm gate reads "looks fixed" on the first claim; a dispatcher that writes the dispatched
// log's block to chain_state reads "looks fixed" on the second.
//
// Phase 24 plan 24-19 Task 4 (OD-48, D-41, card ANTIRUG-02): fixed. The policy is exit-if-held after a
// fresh live re-read, so the first claim's correct behavior is now that ruling's (it was the code's
// own D-BACKFILL comment): the reconnect backfill replays the pull through the same rug event as a
// live log and exits the still-held position exactly once, its dispatch carrying the event id (before
// the fix: one exit too, but through the evaluator with no event, so the breaker and the event rules
// never saw it). chain_state.last_seen_block is the processed checkpoint, advanced by the live stream
// on each heartbeat (second claim) and by the backfill chunk by chunk; a failed backfill holds it at
// the pre-gap block and is retried (third claim, failed-backfill-gap-skipped, added RED first).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { afterExitPoll, breaker, driveFor, liveGates, liveOverrides } from './fixtures/AUD-ANTIRUG-003-live.ts';
import { heldPosition, sellsSince } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { buyRow, opEntries, opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug.ts';
import { byLength, must } from '../../helpers/must.ts';

const TRIGGERS = 100;

function cursor(sc: Scenario): number | undefined {
    return (sc.graph.db.prepare('SELECT last_seen_block AS b FROM chain_state WHERE chain = ?').get('eth') as { b: number } | undefined)?.b;
}

describe('AUD-ANTIRUG-005: the anti-rug backfill does not keep its own contract', () => {
    it('backfill-fires-live-exit: a rug mined while the socket was down is replayed by the reconnect backfill through its rug event, and the still-held position is exited exactly once (D-41 exit-if-held)', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(TRIGGERS) });
        const { node } = sc;
        liveGates(sc, TRIGGERS);
        const pos = await heldPosition(sc);
        const armedAt = must(cursor(sc), 'cursor(sc)');

        await afterExitPoll(sc);
        const fromLog = recordedLogs().length;
        const fromSubmit = node.submitted.length;
        node.dropSocket();
        const pull = await pullLiquidity(sc, { removeBps: 9_500n });
        expect(node.subscriptions).toEqual([]);
        // The reconnect's backfill replays the window holding the pull and evaluates it unsafe.
        await stepUntilTrue(() => opEntries('antirug.backfill.unsafe', fromLog).some((o) => o.tradeId === pos.tradeId), {
            what: 'the reconnect backfill evaluating the pull',
            maxSteps: 2_000,
        });
        const window = opEntries('antirug.backfill.window', fromLog);
        expect(window).toHaveLength(1);
        expect(Number(must(window[0], 'window[0]').fromBlock)).toBeLessThanOrEqual(pull.block);
        expect(Number(must(window[0], 'window[0]').toBlock)).toBeGreaterThanOrEqual(pull.block);
        node.mine({ include: [] });
        await driveFor(sc, () => must(buyRow(sc), 'buyRow(sc)').status === 'sold', 120_000);
        const eventId = `trade:${pos.tradeId}@${pull.hash.slice(0, 18).toLowerCase()}`;
        // Typed by length, so the proof's dispatches[0] after its length check reads no unchecked index (its text is fixed).
        const dispatches = byLength(opEntries('antirug.exit.dispatch', fromLog).filter((o) => o.tradeId === pos.tradeId));

        // closes-finding: AUD-ANTIRUG-005
        fixedBug(ctx, 'AUD-ANTIRUG-005', {
            claim: 'backfill-fires-live-exit',
            correct: { gapRugSells: 1, dispatchedThroughRugEvent: true },
            actual: {
                gapRugSells: sellsSince(sc, fromSubmit).length,
                dispatchedThroughRugEvent: dispatches.length === 1 && dispatches[0].rugEventId === eventId,
            },
        });
        // Details: the cursor moved past the pull, the position is sold, the breaker counted the one
        // rug event once, and no 'too late' line or broadcast claims the opposite.
        expect(armedAt).toBeLessThan(pull.block);
        // Plan 24-24 Task 3 (AUD-ANTIRUG-033): the escape held the cursor below the pull until it sold;
        // the next heartbeat moves it past.
        await driveFor(sc, () => (cursor(sc) ?? -1) >= pull.block, 60_000);
        expect(cursor(sc)).toBeGreaterThanOrEqual(pull.block);
        expect(opEntries('antirug.ws.reconnected', fromLog)).toHaveLength(1);
        expect(must(buyRow(sc), 'buyRow(sc)').status).toBe('sold');
        expect((await breaker()).getRecentTriggers('eth')).toHaveLength(1);
        expect(opLogged('antirug.backfill.too-late', fromLog)).toBe(false);
    });

    it('live-dispatch-does-not-advance-cursor: a rug log dispatched live leaves chain_state.last_seen_block at the arming backfill block, behind the log the bot already acted on', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(TRIGGERS) });
        const { node } = sc;
        liveGates(sc, TRIGGERS);
        const pos = await heldPosition(sc);
        const armedAt = must(cursor(sc), 'cursor(sc)');

        await afterExitPoll(sc);
        const fromLog = recordedLogs().length;
        const pull = await pullLiquidity(sc, { removeBps: 9_500n });
        await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromLog), {
            what: 'the live anti-rug confirm gate being scheduled',
            maxSteps: 2_000,
        });
        node.mine({ include: [] });
        await stepUntilTrue(() => opEntries('antirug.exit.dispatch', fromLog).some((o) => o.tradeId === pos.tradeId), {
            what: 'the live anti-rug exit being dispatched',
            maxSteps: 2_000,
        });
        await driveFor(sc, () => must(buyRow(sc), 'buyRow(sc)').status === 'sold', 120_000);
        expect(must(buyRow(sc), 'buyRow(sc)').status).toBe('sold');

        // The live stream advances the processed checkpoint on its next heartbeat (every 30 s).
        await driveFor(sc, () => (cursor(sc) ?? -1) >= pull.block, 60_000);

        // closes-finding: AUD-ANTIRUG-005
        fixedBug(ctx, 'AUD-ANTIRUG-005', {
            claim: 'live-dispatch-does-not-advance-cursor',
            correct: { cursorReachedDispatchedLogBlock: true },
            actual: { cursorReachedDispatchedLogBlock: (cursor(sc) ?? -1) >= pull.block },
        });
        // Details: the cursor moved from the arming block with no backfill (the live stream moved it),
        // and never past the node's head.
        expect(must(cursor(sc), 'cursor(sc)')).toBeGreaterThan(armedAt);
        expect(must(cursor(sc), 'cursor(sc)')).toBeLessThan(node.head);
        expect(opEntries('antirug.backfill.window', fromLog)).toEqual([]);
        expect(opLogged('antirug.backfill.unsafe', fromLog)).toBe(false);
    });

    // Plan 24-28 slice 2 (AUD-TESTI-041): measured on Node 22 (2026-11-23) 8.5 to 10.5 s alone; it reached the realpath
    // project's 15 s default in both whole realpath runs of that slice. 60 s keeps four times its time alone.
    it(
        'failed-backfill-gap-skipped: a reconnect backfill that fails leaves the checkpoint at the pre-gap block, and the rug log inside the gap is acted on once after the retry',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(TRIGGERS) });
            const { node } = sc;
            liveGates(sc, TRIGGERS);
            const pos = await heldPosition(sc);

            await afterExitPoll(sc);
            const fromLog = recordedLogs().length;
            const fromSubmit = node.submitted.length;
            const preGap = must(cursor(sc), 'cursor(sc)');
            node.dropSocket();
            const pull = await pullLiquidity(sc, { removeBps: 9_500n });
            expect(node.subscriptions).toEqual([]);
            // The reconnect's own backfill read of the gap fails once (the anti-rug backfill starts right
            // after its reconnected line).
            const fault = node.failNext('eth_getLogs', { after: () => opLogged('antirug.ws.reconnected', fromLog) });
            await stepUntilTrue(() => opLogged('antirug.backfill.getlogs-failed', fromLog), { what: 'the reconnect backfill failing', maxSteps: 2_000 });
            const checkpointAtFailure = cursor(sc);
            // Live blocks arrive on the new socket and are evaluated meanwhile.
            for (let i = 0; i < 3; i++) {
                node.mine({ include: [] });
                await afterExitPoll(sc);
            }
            const lastLiveBlock = node.head;
            const exited = (): boolean => sellsSince(sc, fromSubmit).length > 0 && (cursor(sc) ?? -1) >= lastLiveBlock;
            await driveFor(sc, exited, 120_000);

            // closes-finding: AUD-ANTIRUG-005
            fixedBug(ctx, 'AUD-ANTIRUG-005', {
                claim: 'failed-backfill-gap-skipped',
                correct: { checkpointAtFailure: preGap, exitsForGapRug: 1, checkpointPastLiveBlocks: true },
                actual: {
                    checkpointAtFailure,
                    exitsForGapRug: sellsSince(sc, fromSubmit).length,
                    checkpointPastLiveBlocks: (cursor(sc) ?? -1) >= lastLiveBlock,
                },
            });
            // Details: the injected failure hit the anti-rug backfill and alerted once, the pull sits inside
            // the gap, the retry's exit went through the pull's rug event, and the position is sold.
            expect(fault.fired).toBe(1);
            expect(preGap).toBeLessThan(pull.block);
            expect(opEntries('antirug.backfill.getlogs-failed', fromLog)).toHaveLength(1);
            expect(recordedAlerts().filter((x) => x.message.includes('[ANTI-RUG BACKFILL FAILED]'))).toHaveLength(1);
            const dispatches = opEntries('antirug.exit.dispatch', fromLog).filter((o) => o.tradeId === pos.tradeId);
            expect(dispatches.map((o) => o.rugEventId)).toEqual([`trade:${pos.tradeId}@${pull.hash.slice(0, 18).toLowerCase()}`]);
            await driveFor(sc, () => must(buyRow(sc), 'buyRow(sc)').status === 'sold', 120_000);
            expect(must(buyRow(sc), 'buyRow(sc)').status).toBe('sold');
        },
    );
});
