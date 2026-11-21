// test/realpath/triage/AUD-ANTIRUG-028.test.ts
// Phase 24 plan 24-24 Task 1 (D-120): AUD-ANTIRUG-028 (24-REVIEW.md CR-10, S1).
//
// The finding: after a restart, src/bot.ts resumeAntiRugMonitoring registers the open positions one
// at a time (Step 3), and each registerAntiRugPosition ends with startChainAntiRugListener, which
// awaits the backfill of [checkpoint + 1, head] (src/anti-rug/detector.ts runBackfill). The backfill
// reads only the addresses registered at that moment and writes the checkpoint up to the head. So the
// first position's backfill moves the checkpoint past the whole downtime, and every later position's
// downtime window is never requested: a liquidity pull on it while the bot was stopped is never
// evaluated, and nothing alerts.
//
// How (the reviewer's case, on the real mechanism): a real ETH snipe of the scenario token on
// uniswap-v2 (P1), then a real snipe of a second token on sushiswap-v2 (P2,
// fixtures/AUD-TX-003-second-launch.ts), both bought and armed, on a database file. The bot stops
// (restartGraph). While it is down the deployer key pulls 95 percent of P2's liquidity through the
// real router (fixtures/AUD-ANTIRUG-004-retry.ts pullSecondV2: the pair's own Transfer, Transfer,
// Sync and Burn logs, reserves and LP supply moving pro rata), and a few empty blocks follow. The
// next start runs the boot's own steps in order (reconcileBuyIntents, resumeMultiChainMonitoring,
// resumeAntiRugMonitoring).
//   Correct:  the restart's backfill reads P2's pull once: one unsafe backfill verdict for P2.
//   Observed: none (P1's backfill alone covered the downtime; P2's address was first requested from
//             the head P1's backfill reached).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../harness/capture';
import { knownBug } from '../harness/knownBug';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world';
import { driveChain } from './fixtures/AUD-API-001-dashboard-sell';
import { pullSecondV2 } from './fixtures/AUD-ANTIRUG-004-retry';
import { buyAndMine, listen, opEntries, subscribedTo, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position';
import type { SecondV2Launch } from './fixtures/AUD-TX-002-two-tokens';
import { secondLaunch } from './fixtures/AUD-TX-003-second-launch';

const DEAD = '0x000000000000000000000000000000000000dead';
/** Contract code for the anti-rug allowlist entries, so the resume's allowlist check passes as on mainnet. */
const LOCKER_CODE = '0x608060405234801561001057600080fd5b50600436106100365760003560e01c8063';
const APPROVE_AT_BUY_ENDS = ['approval.at-buy.settled', 'approval.preempted-by-antirug', 'approval.at-buy.failed'];

function deployLockers(sc: Scenario): void {
    for (const e of [...sc.ctx.chain.antiRug.allowlistV2, ...sc.ctx.chain.antiRug.allowlistV3]) if (e.address.toLowerCase() !== DEAD) sc.node.setCode(e.address, LOCKER_CODE);
}

function pendingBuyIds(sc: Scenario): number[] {
    return (sc.graph.db.prepare("SELECT id FROM trades WHERE chain = ? AND action = 'buy' AND status = 'pending' ORDER BY id").all(sc.chain) as Array<{ id: number }>).map((r) => r.id);
}

function tradeIdOf(sc: Scenario, token: string): number {
    return (sc.graph.db.prepare("SELECT id FROM trades WHERE chain = ? AND token = ? AND action = 'buy'").get(sc.chain, token.toLowerCase()) as { id: number }).id;
}

/** The boot's own steps, in its order (src/bot.ts startMultiChainBot). */
async function bootSteps(sc: Scenario): Promise<void> {
    await stepUntil(sc.graph.bot.reconcileBuyIntents([sc.ctx]), { maxSteps: 20_000 });
    await stepUntil(sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]), { maxSteps: 20_000 });
    await stepUntil(sc.graph.bot.resumeAntiRugMonitoring([sc.ctx]), { maxSteps: 20_000 });
    await stepFor(3_000);
}

describe('AUD-ANTIRUG-028: the restart backfill covers only the first resumed position', () => {
    it('restart-second-position-downtime-skipped: a 95 percent pull on the second of two held positions while the bot was stopped is never evaluated by the restart backfill', { timeout: 90_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
        deployLockers(sc);
        const b = secondLaunch(sc);

        // P1: the scenario token on uniswap-v2, bought and armed.
        await listen(sc);
        await buyAndMine(sc);
        await waitAntiRugArmed(sc);

        // P2: token B on sushiswap-v2, launched past the 30 s per-chain snipe cooldown, bought and armed.
        await sc.graph.bot.startDexListener(sc.ctx, b.dex, sc.registry);
        await stepUntilTrue(() => subscribedTo(sc, b.dex.factoryAddress), { what: 'the sushiswap listener subscribing to PairCreated' });
        await stepFor(31_000, 100);
        await b.fire();
        await driveChain(sc, {
            mode: 'land',
            until: () => opEntries('antirug.register').length >= 2 && subscribedTo(sc, b.pair) && recordedLogs().filter((l) => APPROVE_AT_BUY_ENDS.includes(String(l.obj?.op))).length >= 2,
            what: "token B's buy registered with anti-rug and its approve-at-buy ended",
        });
        await stepFor(3_000);
        const p1 = tradeIdOf(sc, sc.token);
        const p2 = tradeIdOf(sc, b.token);
        expect(pendingBuyIds(sc)).toEqual([p1, p2]);

        // The bot stops; while it is down P2's liquidity is pulled and the chain moves on.
        await restartGraph(sc);
        deployLockers(sc);
        const pull = await pullSecondV2(sc, b as unknown as SecondV2Launch, { removeBps: 9_500n });
        for (let i = 0; i < 3; i++) sc.node.mine();
        expect(sc.node.head).toBeGreaterThan(pull.block);

        const fromLog = recordedLogs().length;
        await bootSteps(sc);
        // Setup facts: both positions are open and registered with anti-rug after the start.
        expect(pendingBuyIds(sc)).toEqual([p1, p2]);
        expect(sc.graph.detector.getRegisteredPositions(sc.chain).map((p) => p.tradeId).sort()).toEqual([p1, p2].sort());
        // The start did replay a window from the stored checkpoint, past the pull's block.
        const windows = opEntries('antirug.backfill.window', fromLog);
        expect(windows.some((w) => Number(w.fromBlock) <= pull.block && Number(w.toBlock) >= pull.block)).toBe(true);
        const p2Unsafe = opEntries('antirug.backfill.unsafe', fromLog).filter((o) => o.tradeId === p2).length;

        knownBug(ctx, 'AUD-ANTIRUG-028', {
            claim: 'restart-second-position-downtime-skipped',
            correct: { p2UnsafeBackfillVerdicts: 1 },
            observed: { p2UnsafeBackfillVerdicts: 0 },
            actual: { p2UnsafeBackfillVerdicts: p2Unsafe },
            expectedPlain: 'After a restart, a liquidity pull on any held position made while the bot was stopped is read once by the restart backfill and acted on.',
            actualPlain: 'Only the first resumed position is backfilled over the downtime; a pull on the second position is never evaluated and nothing alerts.',
        });
    });
});
