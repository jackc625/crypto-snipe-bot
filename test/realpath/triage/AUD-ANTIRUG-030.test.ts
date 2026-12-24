// test/realpath/triage/AUD-ANTIRUG-030.test.ts
// Phase 24 plan 24-24 Task 2 (D-120): AUD-ANTIRUG-030 (24-REVIEW.md CR-12, S1).
//
// The finding: ETH runs every live anti-rug exit through the confirm gate (confirmBlocks 1), and
// src/anti-rug/detector.ts scheduleConfirmBlocksGate loses a confirmed rug two ways:
//   1. at the confirm block the gate's handler removes itself and re-reads the signals; when that
//      re-read throws it logs "aborting dispatch (fail-closed)" and returns. The event was already
//      claimed unsafe, so later logs are ignored: one RPC error at the confirm block drops the rug
//      for good, with no alert (D-40: an unsafe verdict stays pending and is retried, within a bound);
//   2. the evaluators call event.claim() before awaiting the gate, and the gate's first statement is
//      await ctx.httpProvider.getBlockNumber(). When that rejects, the evaluator returns unknown with
//      the event already 'unsafe': no gate exists and every later log is "already handled".
//
// How (the reviewer's two cases, on the real mechanism): a real ETH V2 snipe, bought and armed,
// anti-rug live (fixtures/AUD-ANTIRUG-003-live.ts liveOverrides: live execute, confirmBlocks 1,
// breaker triggers 100). Right after an exit-monitor poll the deployer pulls 95 percent of the
// liquidity through the real router (fixtures/AUD-EXIT-014-rug.ts pullLiquidity), and the node fails
// one read at the stage the case names (FakeNode.failNext, a geth-shaped "header not found"):
//   - confirm-reread-error-drops-rug: the first getReserves read of the pair once the gate is
//     scheduled (the gate's re-read at the confirm block);
//   - blocknumber-error-after-claim-loses-event: eth_blockNumber from the moment the evaluator's
//     signal reads of the pull were sent until the evaluator's error is logged (the gate's first
//     getBlockNumber, after claim()).
// Then the chain runs for 60 s of fake time, an empty block every 12 s and every transaction of the
// wallet landed as the network would (driveFor).
//   Correct:  the anti-rug escape is dispatched within the window.
//   Observed before the 24-24 fix: no anti-rug dispatch.
// Since the fix, a failed re-read keeps the gate armed (it re-reads on the next block; after
// retryBlocks failed re-reads one [ANTI-RUG CONFIRM FAILED] alert), and an evaluator whose gate could
// not start gives back its claim and marks the event for retry. Both claims below are fixedBugs.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepUntilTrue } from '../harness/world.ts';
import { afterExitPoll, driveFor, liveGates, liveOverrides } from './fixtures/AUD-ANTIRUG-003-live.ts';
import { heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { opEntries, opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug.ts';
import { must } from '../../helpers/must.ts';

const TRIGGERS = 100;
const WINDOW_MS = 60_000;
const HEADER_NOT_FOUND = { code: -32000, message: 'header not found' };

describe('AUD-ANTIRUG-030: the confirm gate drops a confirmed rug on one RPC error', () => {
    it(
        "confirm-reread-error-drops-rug: the gate's re-read at the confirm block fails once, and the rug is never dispatched within 60 s of fake time",
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(TRIGGERS) });
            const { node } = sc;
            liveGates(sc, TRIGGERS);
            const pos = await heldPosition(sc);

            await afterExitPoll(sc);
            const fromLog = recordedLogs().length;
            const fault = node.failNext('eth_call', {
                selector: 'getReserves()',
                to: sc.pair,
                after: () => opLogged('antirug.confirm-gate.scheduled', fromLog),
                times: 1,
                error: HEADER_NOT_FOUND,
            });
            await pullLiquidity(sc, { removeBps: 9_500n });
            await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromLog), {
                what: 'the anti-rug confirm gate being scheduled',
                maxSteps: 2_000,
            });
            const dispatched = (): boolean => opEntries('antirug.exit.dispatch', fromLog).some((o) => o.tradeId === pos.tradeId);
            await driveFor(sc, dispatched, WINDOW_MS);
            // Setup facts: the one failed read was the gate's re-read, for this position.
            expect(fault.fired).toBe(1);
            expect(opEntries('antirug.confirm-gate.reeval-error', fromLog).filter((o) => o.tradeId === pos.tradeId).length).toBeGreaterThanOrEqual(1);

            // closes-finding: AUD-ANTIRUG-030
            fixedBug(ctx, 'AUD-ANTIRUG-030', {
                claim: 'confirm-reread-error-drops-rug',
                correct: { antiRugDispatched: true },
                actual: { antiRugDispatched: dispatched() },
            });
        },
    );

    it(
        "blocknumber-error-after-claim-loses-event: the gate's first getBlockNumber after claim() fails, and the rug is never dispatched within 60 s of fake time",
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(TRIGGERS) });
            const { node } = sc;
            liveGates(sc, TRIGGERS);
            const pos = await heldPosition(sc);

            await afterExitPoll(sc);
            const fromLog = recordedLogs().length;
            const fromCall = node.callLog.length;
            // Armed from the moment the evaluator's totalSupply read of the pull reached the node until the
            // evaluator's error is logged: the gate's getBlockNumber falls inside it (the block poller's
            // own reads in that window fail too, which ethers' poller absorbs).
            const signalReadsSent = (): boolean =>
                node.callLog.slice(fromCall).some((c) => c.method === 'eth_call' && c.to === sc.pair.toLowerCase() && c.selector === '0x18160ddd');
            const fault = node.failNext('eth_blockNumber', {
                after: () => signalReadsSent() && !opLogged('antirug.evaluator.v2-error', fromLog),
                times: 1_000,
                error: HEADER_NOT_FOUND,
            });
            await pullLiquidity(sc, { removeBps: 9_500n });
            await stepUntilTrue(() => opLogged('antirug.evaluator.v2-error', fromLog), { what: "the evaluator's error after its claim", maxSteps: 2_000 });
            const dispatched = (): boolean => opEntries('antirug.exit.dispatch', fromLog).some((o) => o.tradeId === pos.tradeId);
            await driveFor(sc, dispatched, WINDOW_MS);
            // Setup facts: the evaluator failed on the block-number read, after its signal reads, and no
            // gate was scheduled for the claimed event.
            expect(fault.fired).toBeGreaterThanOrEqual(1);
            const errors = opEntries('antirug.evaluator.v2-error', fromLog).filter((o) => o.tradeId === pos.tradeId);
            expect(errors.length).toBeGreaterThanOrEqual(1);
            expect(String(must(errors[0], 'errors[0]').err)).toMatch(/header not found/);

            // closes-finding: AUD-ANTIRUG-030
            fixedBug(ctx, 'AUD-ANTIRUG-030', {
                claim: 'blocknumber-error-after-claim-loses-event',
                correct: { antiRugDispatched: true },
                actual: { antiRugDispatched: dispatched() },
            });
        },
    );
});
