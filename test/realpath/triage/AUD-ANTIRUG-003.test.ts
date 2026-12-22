// test/realpath/triage/AUD-ANTIRUG-003.test.ts
// Phase 23 plan 23-10 Task 3 (AUDIT-02, AC-12): AUD-ANTIRUG-003, the anti-rug circuit breaker
// counts dispatches, not rugs. Phase 24 plan 24-19 Task 1 (OD-47, D-40; UFV-06 agrees): fixed.
//
// The sites: src/anti-rug/detector.ts subscribes one filter for four topics on every registered
// pair (V2 Burn, V2 Transfer, V3 Burn, V3 Collect). Before the fix it evaluated each matching log on
// its own; each unsafe verdict scheduled its own confirm gate, each gate called triggerAntiRugExit,
// and src/anti-rug/exitTrigger.ts counted every call toward the breaker (src/anti-rug/
// circuitBreaker.ts), so the three matched logs of one removal (UFV-06: a real HORSE
// removeLiquidityETH at block 18401608 matched Transfer, Transfer, Burn) tripped the default
// threshold of 3. The fix: every matched log of one transaction is one rug event per position
// (events.ts rugEventIdOf); each log is evaluated on arrival with every earlier log of its event;
// the first unsafe verdict takes the event's one confirm gate and exit; a safe verdict leaves the
// event open until its block's logs are complete; the breaker counts an event once.
//
// Proof on the real path: a real ETH V2 snipe, bought and armed, anti-rug live
// (fixtures/AUD-ANTIRUG-003-live.ts). The deployer pulls 95 percent of the liquidity through the
// real router: ONE removal, whose block holds the pair's own logs in UniswapV2Pair order
// (fixtures/AUD-EXIT-014-rug.ts: Transfer deployer->pair, Transfer pair->0, Sync, Burn), real
// ethers encoders.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { harnessState, type HoldHandle } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepUntilTrue } from '../harness/world.ts';
import { afterExitPoll, breaker, exitFiredSince, liveGates, liveOverrides, noExitInFlight } from './fixtures/AUD-ANTIRUG-003-live.ts';
import { splitPull } from './fixtures/AUD-ANTIRUG-003-split.ts';
import { driveChain, heldPosition, stepUntilOrFor } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { buyRow, opEntries, opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug.ts';
import { must } from '../../helpers/must.ts';

const TRIGGERS = 3;
/** A threshold no count in the split case can reach, so the breaker never decides it. */
const HIGH_TRIGGERS = 100;

describe('AUD-ANTIRUG-003: the anti-rug circuit breaker counts each rug once', () => {
    it('breaker-counts-dispatches-not-rugs: one 95 percent liquidity pull, with the first anti-rug exit held in flight, counts one trigger and leaves the chain breaker untripped', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(TRIGGERS) });
        const { node } = sc;
        liveGates(sc, TRIGGERS);
        const cb = await breaker();
        const pos = await heldPosition(sc);
        expect(cb.getRecentTriggers('eth')).toEqual([]);

        // The first anti-rug exit is parked at its Flashbots simulation; later calls pass.
        const fromLog = recordedLogs().length;
        const fromBroadcast = harnessState().broadcasts.length;
        const sim: HoldHandle = node.hold('eth_callBundle', { after: () => opLogged('antirug.exit.dispatch', fromLog) && sim.heldCount === 0 });

        // One removal, right after an exit poll; one confirm block.
        await afterExitPoll(sc);
        const pull = await pullLiquidity(sc, { removeBps: 9_500n });
        await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromLog), { what: 'the anti-rug confirm gate being scheduled', maxSteps: 2_000 });
        node.mine({ include: [] });
        await stepUntilTrue(() => opLogged('antirug.exit.dispatch', fromLog), { what: 'the anti-rug exit being dispatched', maxSteps: 2_000 });
        // The confirm block's gates have all fired (no further block is mined before this read).
        await stepUntilOrFor(() => false, 100);
        const atConfirm = {
            gates: opEntries('antirug.confirm-gate.scheduled', fromLog).length,
            dispatches: opEntries('antirug.exit.dispatch', fromLog).length,
        };
        // The first exit approves (mined as the network would) and is parked at its simulation.
        await driveChain(sc, { mode: 'land', until: () => sim.parkedNow === 1, what: "the first anti-rug exit's simulation being held" });

        // Released, the held exit's bundle lands and the position is sold. Then one more second of
        // fake time, so every count of a returned exit has landed.
        sim.release();
        await driveChain(sc, {
            mode: 'land',
            until: () => must(buyRow(sc), 'buyRow(sc)').status === 'sold' && noExitInFlight(sc),
            what: 'the held anti-rug exit selling the position',
        });
        await stepUntilOrFor(() => false, 1_000);
        expect(atConfirm.dispatches).toBeGreaterThanOrEqual(1);

        // closes-finding: AUD-ANTIRUG-003
        fixedBug(ctx, 'AUD-ANTIRUG-003', {
            claim: 'breaker-counts-dispatches-not-rugs',
            correct: { triggersCountedForOneRug: 1, breakerTripped: false },
            actual: { triggersCountedForOneRug: cb.getRecentTriggers('eth').length, breakerTripped: cb.isCircuitBreakerTripped('eth') },
        });
        // Details: one gate and one dispatch for the one removal, the one trigger is the sold exit's,
        // tagged with the removal's event, and the other two matched logs were ignored as handled.
        expect(atConfirm).toEqual({ gates: 1, dispatches: 1 });
        expect(cb.getRecentTriggers('eth').map((t) => t.outcome)).toEqual(['exit-fired-success']);
        expect(must(cb.getRecentTriggers('eth')[0], "cb.getRecentTriggers('eth')[0]").rugEventId).toBe(
            `trade:${pos.tradeId}@${pull.hash.toLowerCase().slice(0, 18)}`,
        );
        expect(exitFiredSince(fromBroadcast, pos.tradeId).map((f) => f.success)).toEqual([true]);
        expect(opEntries('antirug.cb-tripped', fromLog)).toHaveLength(0);
        // The two LP Transfers waited for the Burn (plan 24-19 Task 3, AUD-ANTIRUG-021), which made
        // the one unsafe verdict.
        expect(opEntries('antirug.event.awaiting-burn', fromLog)).toHaveLength(2);
        expect([...opEntries('antirug.event.log-ignored', fromLog), ...opEntries('antirug.event.already-handled', fromLog)]).toHaveLength(0);
        const pairLogs = node.logs.filter((l) => l.transactionHash === pull.hash && l.address.toLowerCase() === sc.pair.toLowerCase());
        expect(pairLogs).toHaveLength(4);
    });

    it('split-removal-logs-dispatch-twice: one removal whose first LP Transfer arrives alone (below every threshold) and whose other logs arrive after it gets one unsafe verdict, one exit and one breaker count', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(HIGH_TRIGGERS) });
        const { node } = sc;
        liveGates(sc, HIGH_TRIGGERS);
        const cb = await breaker();
        await heldPosition(sc);
        const fromLog = recordedLogs().length;

        await afterExitPoll(sc);
        const pull = await splitPull(sc, { removeBps: 9_500n });
        // The first Transfer alone: evaluated against the pre-removal state, it trips nothing.
        await stepUntilOrFor(() => false, 1_000);
        expect(node.head).toBe(pull.block);
        expect(opLogged('antirug.confirm-gate.scheduled', fromLog)).toBe(false);
        const handledSafeBeforeBurn = opEntries('antirug.event.closed-safe', fromLog).length > 0;

        // The rest of the removal in the same block: Transfer(pair -> 0x0), Sync, Burn.
        pull.rest();
        await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromLog), { what: 'the anti-rug confirm gate being scheduled', maxSteps: 2_000 });
        await stepUntilOrFor(() => false, 1_000);
        node.mine({ include: [] });
        await stepUntilTrue(() => opLogged('antirug.exit.dispatch', fromLog), { what: 'the anti-rug exit being dispatched', maxSteps: 2_000 });
        await stepUntilOrFor(() => false, 100);
        await driveChain(sc, {
            mode: 'land',
            until: () => must(buyRow(sc), 'buyRow(sc)').status === 'sold' && noExitInFlight(sc),
            what: 'the anti-rug exit selling the position',
        });
        await stepUntilOrFor(() => false, 1_000);

        // closes-finding: AUD-ANTIRUG-003
        fixedBug(ctx, 'AUD-ANTIRUG-003', {
            claim: 'split-removal-logs-dispatch-twice',
            correct: { unsafeVerdicts: 1, exits: 1, breakerCounts: 1, handledSafeBeforeBurn: false },
            actual: {
                unsafeVerdicts: opEntries('antirug.confirm-gate.scheduled', fromLog).length,
                exits: opEntries('antirug.exit.dispatch', fromLog).length,
                breakerCounts: cb.getRecentTriggers('eth').length,
                handledSafeBeforeBurn,
            },
        });
    });

    it('latency: at confirmBlocks 0 the exit is dispatched from the log that makes the evidence unsafe, before the chain produces another block', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(HIGH_TRIGGERS) });
        liveGates(sc, HIGH_TRIGGERS);
        // ETH_ANTIRUG_CONFIRM_BLOCKS cannot be 0 (the parser's minimum is 1); the detector's
        // synchronous branch for 0 is set on the loaded config directly.
        (sc.ctx.chain.antiRug as { confirmBlocks: number }).confirmBlocks = 0;
        await heldPosition(sc);
        const fromLog = recordedLogs().length;
        await afterExitPoll(sc);
        const pull = await pullLiquidity(sc, { removeBps: 9_500n });
        await stepUntilTrue(() => opLogged('antirug.exit.dispatch', fromLog), { what: 'the anti-rug exit being dispatched', maxSteps: 2_000 });
        const headAtDispatch = sc.node.head;
        expect(headAtDispatch).toBe(pull.block);
        expect(opEntries('antirug.exit.dispatch', fromLog)).toHaveLength(1);
        await driveChain(sc, {
            mode: 'land',
            until: () => must(buyRow(sc), 'buyRow(sc)').status === 'sold' && noExitInFlight(sc),
            what: 'the anti-rug exit selling the position',
        });
        await stepUntilOrFor(() => false, 1_000);
        expect(opEntries('antirug.exit.dispatch', fromLog)).toHaveLength(1);
    });
});
