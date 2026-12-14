// test/realpath/factoryRescan.test.ts
// Phase 24 plan 24-11 Task 8 (AUD-BUY-019, OD-33, D-16): a correct-behavior case for the factory
// rescan, committed with its fix. Each HTTP poll acts on its head range and also re-reads the last
// <PREFIX>_FACTORY_RESCAN_BLOCKS blocks (ETH 3) behind the head, so the same PairCreated arrives at
// the head AND, on the next polls, inside the rescan range. Correct: the pair is evaluated exactly
// once (the poller's bounded set of evaluated pairs). Real path: a real V2 launch, the real HTTP
// poller (ETH_WS_URL empty); MAX_OPEN_POSITIONS=0 stops the evaluated pair at the risk gate.
//
// RED (a named guard mutation, recorded in the plan SUMMARY): with the evaluated-set check removed,
// the pair is evaluated on the head read and again by each rescan that still covers its block.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from './harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from './harness/world.ts';

function evaluations(pair: string): number {
    return recordedLogs().filter((l) => l.msg === 'New pair detected' && String(l.obj?.pair).toLowerCase() === pair.toLowerCase()).length;
}

describe('factory rescan (AUD-BUY-019, D-16): a pair delivered by the head read and by the rescan is evaluated once', () => {
    it("the launch is read at the head, then re-read by the next polls' rescan of the last 3 blocks: one evaluation", async () => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_WS_URL: '', MAX_OPEN_POSITIONS: '0' } })) as Scenario<'v2'>;
        expect(sc.ctx.chain.factoryRescanBlocks).toBe(3);
        await sc.graph.bot.startDexListener(sc.ctx, sc.dex, sc.registry);
        await stepUntilTrue(() => recordedLogs().some((l) => l.msg === 'Listening for PairCreated events via HTTP polling'), {
            what: 'the HTTP poller starting',
        });

        const launch = await sc.fireNewPair();
        await stepUntilTrue(() => evaluations(sc.pair) >= 1, { what: 'the head read evaluating the pair', maxSteps: 20_000 });
        // Two more blocks: each poll's rescan [head - 3, previous head] still covers the launch block.
        sc.node.mine({});
        await stepFor(4_000);
        sc.node.mine({});
        await stepFor(4_000);
        expect(sc.node.head - launch.block).toBe(2);

        // The rescan really re-read the launch block (an eth_getLogs starting below it, so not the head read [launch, launch]).
        const rescans = sc.node.callLog.filter((c) => {
            if (c.method !== 'eth_getLogs') return false;
            const f = (c.params as Array<{ fromBlock?: string; toBlock?: string }>)[0] ?? {};
            return Number(f.fromBlock) < launch.block && Number(f.toBlock) >= launch.block;
        });
        expect(rescans.length).toBeGreaterThanOrEqual(1);
        expect(evaluations(sc.pair)).toBe(1);
        expect(recordedLogs().filter((l) => l.obj?.op === 'dex.rescan.found')).toHaveLength(0);
        expect(sc.node.submitted).toHaveLength(0);
    });
});
