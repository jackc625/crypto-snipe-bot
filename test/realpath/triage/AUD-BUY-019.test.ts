// test/realpath/triage/AUD-BUY-019.test.ts
// Phase 24 plan 24-11 Task 8 (RED first, 24-FIX-PROTOCOL.md section 3 step 2): AUD-BUY-019 (S3,
// card OD-33, ruling D-16), factory events are processed at the chain head only. The HTTP poller
// (src/bot.ts startHttpPollingListener) reads PairCreated for lastBlock+1..head and sets lastBlock =
// head, with no overlap rescan, so a factory log its head read never delivered (a block replaced
// after it was read, a head poll skipped, a restart one block late) is never evaluated.
//
// Real path, the trigger modelled at the RPC surface (24-FIX-PROTOCOL.md section 4: a log served only
// by a rescan range): a real ETH V2 launch is mined at block N (its real PairCreated in N); the real
// HTTP poller (ETH_WS_URL empty) starts afterwards, so its first head read starts at N+1 and no head
// read ever returns the log, while eth_getLogs over the last few blocks does. Blocks keep coming.
// MAX_OPEN_POSITIONS=0 stops an evaluated pair at the risk gate, right after "New pair detected", so
// nothing is bought. Measured: how many times the pair was evaluated ("New pair detected" for it).
//
// Fixed by plan 24-11 Task 8 (OD-33, D-16): each HTTP poll acts on its head range and also re-reads
// the last <PREFIX>_FACTORY_RESCAN_BLOCKS blocks (ETH 3) with the shared chunked getLogs helper,
// de-duplicated by pair against the poller's bounded set of evaluated pairs. The claim is a fixedBug
// call (correct unchanged); test/realpath/factoryRescan.test.ts shows a pair delivered by both the
// head and the rescan is evaluated once.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';

function evaluations(pair: string): number {
    return recordedLogs().filter((l) => l.msg === 'New pair detected' && String(l.obj?.pair).toLowerCase() === pair.toLowerCase()).length;
}

describe('AUD-BUY-019: factory events are processed at the head only; a log the head read missed is never evaluated', () => {
    it('factory-log-only-in-rescan-range-missed: a PairCreated the poller head reads never return, still within the last few blocks, is evaluated exactly once after the next poll', async (ctx) => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_WS_URL: '', MAX_OPEN_POSITIONS: '0' } })) as Scenario<'v2'>;
        const launch = await sc.fireNewPair();
        expect(sc.node.head).toBe(launch.block);

        // The poller starts one block late: its head reads begin at launch.block + 1.
        await sc.graph.bot.startDexListener(sc.ctx, sc.dex, sc.registry);
        await stepUntilTrue(() => recordedLogs().some((l) => l.msg === 'Listening for PairCreated events via HTTP polling'), {
            what: 'the HTTP poller starting',
        });
        expect(recordedLogs().find((l) => l.msg === 'Listening for PairCreated events via HTTP polling')?.obj?.startBlock).toBe(launch.block);

        // The next block arrives; several polls run (one every 2 s), each reading only its head range.
        sc.node.mine({});
        await stepFor(10_000);
        const headReads = sc.node.callLog.filter((c) => c.method === 'eth_getLogs');
        expect(headReads.length).toBeGreaterThan(0);
        // The log is still within the last 3 blocks (eth_getLogs over them returns it).
        expect(sc.node.head - launch.block).toBeLessThanOrEqual(3);

        // closes-finding: AUD-BUY-019
        fixedBug(ctx, 'AUD-BUY-019', {
            claim: 'factory-log-only-in-rescan-range-missed',
            correct: { evaluations: 1 },
            actual: { evaluations: evaluations(sc.pair) },
        });
        // The evaluation came from the rescan (no head read ever returned the log).
        expect(
            recordedLogs()
                .filter((l) => l.obj?.op === 'dex.rescan.found')
                .map((l) => String(l.obj?.pair).toLowerCase()),
        ).toEqual([sc.pair.toLowerCase()]);
        expect(sc.node.submitted).toHaveLength(0);
    });
});
