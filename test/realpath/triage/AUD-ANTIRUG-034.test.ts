// test/realpath/triage/AUD-ANTIRUG-034.test.ts
// Phase 24 plan 24-24 Task 3 (D-120): AUD-ANTIRUG-034 (24-REVIEW.md WR-21, S1).
//
// The finding: src/anti-rug/detector.ts checkpointFor creates the chain's checkpoint state with
// `gap: false`. startChainAntiRugListener registers anti-rug with the chain WebSocket owner first
// (from then on the owner's 30 s heartbeat reaches advanceCheckpointFromLive), and only after its
// owner.serialize(refresh) does it start the first backfill. A heartbeat in between finds no backfill
// running and no gap open, and writes the owner's last live block - 1 over a stored checkpoint that
// may be the whole downtime old. The backfill that follows then reads from there: the downtime is
// never read.
//
// How (the reviewer's case, on the real mechanism): a real ETH snipe of the scenario token, bought
// and armed, on a database file. The bot stops (restartGraph) and three blocks are mined while it is
// down. The restarted bot runs no resume (so the restart resume's boot-checkpoint read of plan 24-24
// Task 1 takes no part); a real snipe of a second token (fixtures/AUD-TX-003-second-launch.ts) is
// its first anti-rug arm. The owner's queue is busy while that arm runs: two other changes are
// queued in it through the owner's own serialize (the first before the buy, the second right after
// anti-rug's registration was queued behind it), and the second holds the queue across one 30 s
// heartbeat, as any slow change queued in the owner would. Then the queue is released.
//   Correct:  the checkpoint is still the stored pre-restart block when the first backfill starts,
//             and that backfill reads the downtime.
//   Observed before the 24-24 fix: the heartbeat wrote last live block - 1 first (block 21000007,
//             the pre-restart checkpoint was lower), and the backfill read from there.
// Since the fix the checkpoint state starts with its gap open, so only the first completed backfill
// opens the live advance; the claim below is a fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { driveChain } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { buyAndMine, listen, opEntries, subscribedTo, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { secondLaunch } from './fixtures/AUD-TX-003-second-launch.ts';
import { must } from '../../helpers/must.ts';

function cursor(sc: Scenario): number | undefined {
    return (sc.graph.db.prepare('SELECT last_seen_block AS b FROM chain_state WHERE chain = ?').get(sc.chain) as { b: number } | undefined)?.b;
}

describe('AUD-ANTIRUG-034: a heartbeat before the first backfill moves the checkpoint over the downtime', () => {
    it(
        "heartbeat-before-first-backfill-skips-downtime: the restarted bot's first anti-rug arm waits in a busy owner queue across one heartbeat, which writes the checkpoint past the downtime before the backfill reads it",
        { timeout: 90_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
            const b = secondLaunch(sc);
            await listen(sc);
            await buyAndMine(sc);
            await waitAntiRugArmed(sc);

            // The bot stops; three blocks are mined while it is down.
            await restartGraph(sc);
            const preRestart = must(cursor(sc), 'cursor(sc)');
            for (let i = 0; i < 3; i++) sc.node.mine();
            const downEnd = sc.node.head;
            expect(downEnd).toBeGreaterThan(preRestart + 1);

            const owner = must(sc.ctx.wsOwner, 'sc.ctx.wsOwner');
            const fromLog = recordedLogs().length;
            // A real snipe of token B on the restarted bot (past the per-chain 30 s snipe cooldown).
            await sc.graph.bot.startDexListener(sc.ctx, b.dex);
            await stepUntilTrue(() => subscribedTo(sc, b.dex.factoryAddress), { what: 'the second listener subscribing to its factory' });
            await stepFor(31_000, 100);
            // The first queued change holds the owner's queue until anti-rug's registration is queued behind it.
            let releaseFirst!: () => void;
            const first = owner.serialize(() => new Promise<void>((resolve) => (releaseFirst = resolve)));
            await b.fire();
            await driveChain(sc, {
                mode: 'land',
                until: () => opEntries('antirug.register', fromLog).some((o) => o.pair === b.pair.toLowerCase()),
                what: "token B's buy registering with anti-rug",
            });
            // The second change is queued now, behind anti-rug's registration and ahead of its refresh.
            let releaseSecond!: () => void;
            const second = owner.serialize(() => new Promise<void>((resolve) => (releaseSecond = resolve)));
            releaseFirst();
            await first;
            await stepUntilTrue(() => owner.subscribers().some((s) => s.name === 'antirug' && s.state === 'active'), {
                what: "anti-rug's registration with the owner",
            });
            // One heartbeat (30 s) passes with the refresh, and so the first backfill, waiting in the queue.
            await stepFor(31_000, 100);
            expect(opEntries('antirug.backfill.window', fromLog)).toEqual([]);
            const checkpointBeforeFirstBackfill = cursor(sc);
            releaseSecond();
            await second;
            await stepUntilTrue(() => subscribedTo(sc, b.pair) && opEntries('antirug.listener.subscribed', fromLog).length >= 1, {
                what: "token B's rug-log subscription",
                maxSteps: 20_000,
            });
            await stepFor(3_000);
            const downtimeRead = opEntries('antirug.backfill.window', fromLog).some(
                (w) => Number(w.fromBlock) <= preRestart + 1 && Number(w.toBlock) >= downEnd,
            );

            // closes-finding: AUD-ANTIRUG-034
            fixedBug(ctx, 'AUD-ANTIRUG-034', {
                claim: 'heartbeat-before-first-backfill-skips-downtime',
                correct: { checkpointBeforeFirstBackfill: preRestart, downtimeRead: true },
                actual: { checkpointBeforeFirstBackfill, downtimeRead },
            });
        },
    );
});
