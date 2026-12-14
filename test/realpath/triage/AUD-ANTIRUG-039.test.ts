// test/realpath/triage/AUD-ANTIRUG-039.test.ts
// Phase 24 plan 24-31 Task 13 (D-120, D-669): AUD-ANTIRUG-039 (24-REVIEW.md CR-25, S1).
//
// The finding: src/anti-rug/detector.ts closeCompleteRugEvents closes every open rug event below the
// head that has no retry as handled-safe ('closed-safe'), including one whose first evaluation is
// still awaiting its RPC reads: the retry is created only by markUnknown, after the reads fail. When
// that evaluation then ends unknown, markUnknown returns because the event is no longer open: no
// retry, no alert, and the checkpoint moves past the rug. A slow read that fails is lost (the
// AUD-ANTIRUG-029 fix regressed through timing).
//
// How (the reviewer's case, on the real mechanism): a real ETH V2 snipe, bought and armed, anti-rug
// live (fixtures/AUD-ANTIRUG-003-live.ts liveOverrides: live execute, confirmBlocks 1, breaker
// triggers 100 so the breaker cannot decide the result). The deployer first removes 1 percent of the
// liquidity (a safe event, closed at the next block): the rug-event ticker is installed then and stays
// installed while handled events are kept (maxBackfillBlocks), as on a bot that has seen any event of
// its positions. Right after an exit-monitor poll the deployer pulls 95 percent through the real router
// in block N (fixtures/AUD-EXIT-014-rug.ts pullLiquidity: all three signals trip). The evaluator's
// first getReserves read of the pair after that pull is held at the node (FakeNode.hold, one call), so
// the bot's bounded transport rejects it after RPC_TIMEOUT_MS (15 s); block N+1 is mined as soon as the
// read is out, so the ticker's 4 s block poll hands it over while the read is still out. Then the chain
// runs for 60 s of fake time, an empty block every 12 s and every transaction of the wallet landed as
// the network would (driveFor).
//   Correct:  the event is not closed while its evaluation runs; the timed-out read leaves it owed, it
//             is evaluated again on a later block and the anti-rug escape is dispatched.
//   Observed before the 24-31 fix: the event is closed handled-safe at block N+1, the timed-out
//             evaluation's unknown is dropped, and no anti-rug dispatch happens within the window.
// Since the fix an event is not closed while an evaluation of it runs, and a late unknown reopens an
// event closed as handled-safe; the claim below is a fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue } from '../harness/world.ts';
import { afterExitPoll, driveFor, liveGates, liveOverrides } from './fixtures/AUD-ANTIRUG-003-live.ts';
import { heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { opEntries } from './fixtures/AUD-EXIT-002-position.ts';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug.ts';

const TRIGGERS = 100;
const WINDOW_MS = 60_000;

describe('AUD-ANTIRUG-039: an evaluation still running when the next block arrives has its rug event closed as handled-safe', () => {
    it(
        'event-closed-safe-while-evaluating: a 95 percent pull whose getReserves read times out after block N+1 reached the ticker is closed safe and never dispatched within 60 s of fake time',
        { timeout: 90_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(TRIGGERS) });
            const { node } = sc;
            liveGates(sc, TRIGGERS);
            const pos = await heldPosition(sc);

            // A safe event first: the ticker is installed and has taken its baseline block.
            await pullLiquidity(sc, { removeBps: 100n });
            node.mine();
            await stepFor(10_000);
            await afterExitPoll(sc);
            const fromLog = recordedLogs().length;
            let pulled = false;
            // One call only: the evaluator's first getReserves read after the pull is parked; later reads pass.
            const held = node.hold('eth_call', { selector: 'getReserves()', to: sc.pair, after: () => pulled && held.heldCount === 0 });
            pulled = true;
            const pull = await pullLiquidity(sc, { removeBps: 9_500n });
            await stepUntilTrue(() => held.parkedNow === 1, { what: "the evaluator's getReserves read parking", maxSteps: 20_000 });
            // Block N+1, while the read is still out.
            node.mine();
            const evaluatorError = (): boolean => opEntries('antirug.evaluator.v2-error', fromLog).some((o) => o.tradeId === pos.tradeId);
            await stepUntilTrue(evaluatorError, { what: 'the held read timing out at the bounded transport', maxSteps: 40_000 });
            const dispatched = (): boolean => opEntries('antirug.exit.dispatch', fromLog).some((o) => o.tradeId === pos.tradeId);
            await driveFor(sc, dispatched, WINDOW_MS);
            // Setup facts: the one held read was the evaluator's, it failed once, and block N+1 was mined before it ended.
            expect(held.heldCount).toBe(1);
            expect(opEntries('antirug.evaluator.v2-error', fromLog).filter((o) => o.tradeId === pos.tradeId)).toHaveLength(1);
            expect(node.head).toBeGreaterThan(pull.block + 1);
            const eventId = `@${pull.hash.toLowerCase().slice(0, 18)}`;
            const closedSafe = opEntries('antirug.event.closed-safe', fromLog).some((o) => o.tradeId === pos.tradeId && String(o.rugEventId).endsWith(eventId));

            // closes-finding: AUD-ANTIRUG-039
            fixedBug(ctx, 'AUD-ANTIRUG-039', {
                claim: 'event-closed-safe-while-evaluating',
                correct: { closedSafe: false, antiRugDispatched: true },
                actual: { closedSafe, antiRugDispatched: dispatched() },
            });
        },
    );
});
