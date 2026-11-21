// test/realpath/triage/AUD-ANTIRUG-029.test.ts
// Phase 24 plan 24-24 Task 2 (D-120): AUD-ANTIRUG-029 (24-REVIEW.md CR-11, S1).
//
// The finding: when the anti-rug evaluator's signal reads throw (one RPC error on getReserves,
// totalSupply, liquidity or balanceOf), src/anti-rug/detector.ts evaluateV2MultiSignal and
// evaluateV3MultiSignal log "verdict=unknown (fail-closed)" and return unknown. The rug event stays
// open, and at the next block closeCompleteRugEvents closes it as handled-safe. Nothing retries an
// unknown: later logs of the event are ignored, and the checkpoint moves past the rug's block. One
// transient RPC error while a rug's logs are evaluated means the rug is never acted on, and nothing
// alerts.
//
// How (the reviewer's case, on the real mechanism): a real ETH V2 snipe, bought and armed, anti-rug
// live (fixtures/AUD-ANTIRUG-003-live.ts liveOverrides: live execute, confirmBlocks 1, breaker
// triggers 100 so the breaker cannot decide the result). Right after an exit-monitor poll the
// deployer pulls 95 percent of the liquidity through the real router (fixtures/AUD-EXIT-014-rug.ts
// pullLiquidity: all three signals trip), and the first getReserves read of the pair after the pull
// fails once at the node (FakeNode.failNext, a geth-shaped "header not found"). Then the chain runs
// for 60 s of fake time, an empty block every 12 s and every transaction of the wallet landed as the
// network would (driveFor).
//   Correct:  the evaluation is retried on a later block and the anti-rug escape is dispatched.
//   Observed: no anti-rug dispatch within the window (the event was closed as handled-safe).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../harness/capture';
import { knownBug } from '../harness/knownBug';
import { createScenario } from '../harness/world';
import { afterExitPoll, driveFor, liveGates, liveOverrides } from './fixtures/AUD-ANTIRUG-003-live';
import { heldPosition } from './fixtures/AUD-API-001-dashboard-sell';
import { opEntries } from './fixtures/AUD-EXIT-002-position';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug';

const TRIGGERS = 100;
const WINDOW_MS = 60_000;

describe('AUD-ANTIRUG-029: one RPC error at evaluation closes the rug event as handled-safe', () => {
    it('evaluation-error-closes-event-safe: a 95 percent pull whose first getReserves read fails once is never dispatched within 60 s of fake time', { timeout: 60_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(TRIGGERS) });
        const { node } = sc;
        liveGates(sc, TRIGGERS);
        const pos = await heldPosition(sc);

        await afterExitPoll(sc);
        const fromLog = recordedLogs().length;
        let pulled = false;
        const fault = node.failNext('eth_call', { selector: 'getReserves()', to: sc.pair, after: () => pulled, times: 1, error: { code: -32000, message: 'header not found' } });
        pulled = true;
        await pullLiquidity(sc, { removeBps: 9_500n });
        const dispatched = (): boolean => opEntries('antirug.exit.dispatch', fromLog).some((o) => o.tradeId === pos.tradeId);
        await driveFor(sc, dispatched, WINDOW_MS);
        // Setup facts: the one failed read was the evaluator's, for this position.
        expect(fault.fired).toBe(1);
        expect(opEntries('antirug.evaluator.v2-error', fromLog).filter((o) => o.tradeId === pos.tradeId)).toHaveLength(1);

        knownBug(ctx, 'AUD-ANTIRUG-029', {
            claim: 'evaluation-error-closes-event-safe',
            correct: { antiRugDispatched: true },
            observed: { antiRugDispatched: false },
            actual: { antiRugDispatched: dispatched() },
            expectedPlain: 'A rug whose first evaluation hits one RPC error is evaluated again on a later block and the anti-rug exit is sent.',
            actualPlain: 'The rug event is closed as handled-safe after one RPC error; the rug is never acted on and nothing alerts.',
        });
    });
});
