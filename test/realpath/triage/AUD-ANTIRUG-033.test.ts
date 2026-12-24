// test/realpath/triage/AUD-ANTIRUG-033.test.ts
// Phase 24 plan 24-24 Task 3 (D-120): AUD-ANTIRUG-033 (24-REVIEW.md WR-20, S1).
//
// The finding: src/anti-rug/detector.ts fullyEvaluatedThrough holds the processed checkpoint only
// below open rug events, live evaluations in flight and pending V3 Burns. A claimed (unsafe) event
// whose confirm gate is armed, or whose escape keeps failing and is retried each block for
// retryBlocks blocks, holds nothing, so the next heartbeat writes the checkpoint past the rug's
// block. Both live only in memory: if the bot stops in that window, the restart's backfill starts
// after the rug, nothing re-reads it, and the anti-rug escape never resumes for the still-held,
// rugged position.
//
// How (the reviewer's case, on the real mechanism): a real ETH V2 snipe, bought and armed, anti-rug
// live (fixtures/AUD-ANTIRUG-003-live.ts), on a database file. The buy's own approval is refused
// (refuseApproveAtBuy), so the escape must approve first. Right after an exit-monitor poll the
// deployer pulls 95 percent of the liquidity through the real router (fixtures/AUD-EXIT-014-rug.ts),
// the confirm block is mined and the escape starts; every escape approval (a Flashbots bundle on
// eth) is refused by the relay's bundle simulation, so the escape stays pending and is retried each
// block, across more than one 30 s heartbeat. Then the bot stops (restartGraph), the relay stops
// refusing, and the next start runs the boot's own steps in order (reconcileBuyIntents,
// resumeMultiChainMonitoring, resumeAntiRugMonitoring) and the chain runs for 3 minutes of fake time.
//   Correct:  the restart's backfill reads the pull again (an unsafe backfill verdict for the
//             position) and the anti-rug escape sells it.
//   Observed before the 24-24 fix: neither (the checkpoint had passed the pull before the stop).
// Since the fix fullyEvaluatedThrough holds the checkpoint below the event block of every armed
// confirm gate and pending escape; the claim below is a fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { afterExitPoll, driveFor, liveGates, liveOverrides } from './fixtures/AUD-ANTIRUG-003-live.ts';
import { heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { buyRow, opEntries, opLogged, refuseApproveAtBuy } from './fixtures/AUD-EXIT-002-position.ts';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug.ts';
import { must } from '../../helpers/must.ts';

const TRIGGERS = 100;
const DEAD = '0x000000000000000000000000000000000000dead';
/** Contract code for the anti-rug allowlist entries, so the resume's allowlist check passes as on mainnet. */
const LOCKER_CODE = '0x608060405234801561001057600080fd5b50600436106100365760003560e01c8063';

function deployLockers(sc: Scenario): void {
    for (const e of [...sc.ctx.chain.antiRug.allowlistV2, ...sc.ctx.chain.antiRug.allowlistV3])
        if (e.address.toLowerCase() !== DEAD) sc.node.setCode(e.address, LOCKER_CODE);
}

function cursor(sc: Scenario): number | undefined {
    return (sc.graph.db.prepare('SELECT last_seen_block AS b FROM chain_state WHERE chain = ?').get(sc.chain) as { b: number } | undefined)?.b;
}

/** The boot's own steps, in its order (src/bot.ts startMultiChainBot). */
async function bootSteps(sc: Scenario): Promise<void> {
    await stepUntil(sc.graph.bot.reconcileBuyIntents([sc.ctx]), { maxSteps: 20_000 });
    await stepUntil(sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]), { maxSteps: 20_000 });
    await stepUntil(sc.graph.bot.resumeAntiRugMonitoring([sc.ctx]), { maxSteps: 20_000 });
    await stepFor(3_000);
}

describe('AUD-ANTIRUG-033: pending escapes and confirm gates do not hold the checkpoint', () => {
    it(
        'restart-drops-pending-escape: a stop while the escape of a detected rug keeps failing loses the rug for good: the restart neither re-reads the pull nor sells',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() }, overrides: liveOverrides(TRIGGERS) });
            const { node } = sc;
            liveGates(sc, TRIGGERS);
            deployLockers(sc);
            refuseApproveAtBuy(sc);
            const pos = await heldPosition(sc);

            const fromLog = recordedLogs().length;
            let failing = true;
            // Every escape attempt's first submission (its private approval) is refused while `failing`.
            const refusal = node.failNext('eth_callBundle', {
                times: 1_000,
                after: () => failing && opLogged('antirug.exit.dispatch', fromLog),
                error: { code: -32000, message: 'transaction underpriced' },
            });
            await afterExitPoll(sc);
            const pull = await pullLiquidity(sc, { removeBps: 9_500n });
            await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromLog), {
                what: 'the anti-rug confirm gate being scheduled',
                maxSteps: 2_000,
            });
            node.mine({ include: [] });
            // Three failed attempts, one per 12 s block: the escape is pending across a 30 s heartbeat.
            await driveFor(sc, () => opEntries('antirug.escape.retry-pending', fromLog).length >= 3, 120_000);
            await stepFor(1_000);
            expect(refusal.fired).toBeGreaterThanOrEqual(3);
            expect(opLogged('antirug.retry.exhausted', fromLog)).toBe(false);
            expect(must(buyRow(sc), 'buyRow(sc)').status).toBe('pending');
            const checkpointAtStop = must(cursor(sc), 'cursor(sc)');

            // The bot stops; the relay stops refusing; the next start runs the boot's own steps.
            await restartGraph(sc);
            deployLockers(sc);
            failing = false;
            const fromRestart = recordedLogs().length;
            await bootSteps(sc);
            await driveFor(sc, () => must(buyRow(sc), 'buyRow(sc)').status === 'sold', 180_000);
            const pullReReadAfterRestart = opEntries('antirug.backfill.unsafe', fromRestart).some((o) => o.tradeId === pos.tradeId);
            const antiRugSold =
                must(buyRow(sc), 'buyRow(sc)').status === 'sold' && opEntries('exit.full.submitted', fromRestart).some((o) => o.reason === 'anti-rug');

            // closes-finding: AUD-ANTIRUG-033
            fixedBug(ctx, 'AUD-ANTIRUG-033', {
                claim: 'restart-drops-pending-escape',
                correct: { pullReReadAfterRestart: true, antiRugSold: true },
                actual: { pullReReadAfterRestart, antiRugSold },
            });
            // Detail: the checkpoint stayed below the pull while the escape was pending.
            expect(checkpointAtStop).toBeLessThan(pull.block);
        },
    );
});
