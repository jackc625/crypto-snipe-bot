// test/realpath/triage/AUD-BUY-061.test.ts
// Phase 24 plan 24-31 Task 9 (D-120, D-669): AUD-BUY-061 (24-REVIEW.md CR-21), card OD-6 / D-01.
//
// The finding: at a restart, src/bot.ts resumeAntiRugMonitoring registers each open position without
// arming the chain (deferArm) and then arms the chain once (armResumedChain), which subscribes the
// registered addresses and then awaits the downtime backfill. A position whose registration threw is
// retried one block later (retryResumedRegistration). The retry registers deferred unless the chain is in
// resumeArmedChains, which armResumedChain sets only after the backfill returns. A retry that runs while
// the arm is still backfilling therefore registers deferred, and a deferred registration never refreshes
// the subscription: the pair is not in the live rug-log filter, the log says retried, and nothing alerts.
// A later liquidity pull on it is not read.
//
// Claim (the reviewer's case), on the real mechanism: two open positions from the real snipe path on ETH
// (P1 the scenario token on uniswap-v2, P2 a second token on sushiswap-v2, as AUD-ANTIRUG-028's test buys
// them), then the process dies and comes back on the same database file (restartGraph) and the boot's own
// steps run (reconcileBuyIntents, resumeMultiChainMonitoring, resumeAntiRugMonitoring). P1's stored pool
// address is damaged (not text) so its first registration throws; the row is repaired once that failure
// is logged, so the retry succeeds. P2 registers, so the chain's arm subscribes P2's pair and backfills the
// downtime for it; that backfill is held at its first eth_getLogs (the fake node's hold) until P1's retry
// has registered it; then it is released and the resume completes. Then 95 percent of P1's liquidity is
// pulled (the pair's own Transfer, Transfer, Sync and Burn logs).
//   - retry-during-resume-backfill-not-subscribed: Correct: the pull is evaluated for the position (an
//     anti-rug confirm gate is scheduled for it). Observed: nothing evaluates it.
//
// Fixed by plan 24-31 Task 9 (D-01): armResumedChain keeps the chain's arm in progress (resumeArming); a
// retried registration that lands deferred while it runs waits for it and, the chain being armed, refreshes
// the live subscription (startChainAntiRugListener) and is reported armed late with the [ANTI-RUG ARMED
// LATE] alert. The claim is a fixedBug call (correct unchanged).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { driveChain } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug.ts';
import { buyAndMine, listen, opEntries, opLogged, subscribedTo, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { secondLaunch } from './fixtures/AUD-TX-003-second-launch.ts';

const DEAD = '0x000000000000000000000000000000000000dead';
/** Contract code for the anti-rug allowlist entries, so the resume's allowlist check passes as on mainnet. */
const LOCKER_CODE = '0x608060405234801561001057600080fd5b50600436106100365760003560e01c8063';
const APPROVE_AT_BUY_ENDS = ['approval.at-buy.settled', 'approval.preempted-by-antirug', 'approval.at-buy.failed'];

function deployLockers(sc: Scenario): void {
    for (const e of [...sc.ctx.chain.antiRug.allowlistV2, ...sc.ctx.chain.antiRug.allowlistV3])
        if (e.address.toLowerCase() !== DEAD) sc.node.setCode(e.address, LOCKER_CODE);
}

function tradeIdOf(sc: Scenario, token: string): number {
    return (sc.graph.db.prepare("SELECT id FROM trades WHERE chain = ? AND token = ? AND action = 'buy'").get(sc.chain, token.toLowerCase()) as { id: number })
        .id;
}

describe('AUD-BUY-061: a resumed position registered on a retry during the resume backfill never joins the live rug-log subscription', () => {
    it(
        'retry-during-resume-backfill-not-subscribed: a liquidity pull on a position whose resume registration was retried while the arm was backfilling is not read',
        { timeout: 120_000 },
        async (ctx) => {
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
                until: () =>
                    opEntries('antirug.register').length >= 2 &&
                    subscribedTo(sc, b.pair) &&
                    recordedLogs().filter((l) => APPROVE_AT_BUY_ENDS.includes(String(l.obj?.op))).length >= 2,
                what: "token B's buy registered with anti-rug and its approve-at-buy ended",
            });
            await stepFor(3_000);
            const tradeId = tradeIdOf(sc, sc.token);
            const p2 = tradeIdOf(sc, b.token);

            // The bot stops; the chain moves on, so the restart owes a downtime backfill.
            await restartGraph(sc);
            deployLockers(sc);
            for (let i = 0; i < 3; i++) sc.node.mine();
            const stored = sc.graph.db.prepare('SELECT pair_or_pool_address AS a FROM lp_baseline WHERE trade_id = ?').get(tradeId) as { a: string };
            sc.graph.db.prepare("UPDATE lp_baseline SET pair_or_pool_address = X'00' WHERE trade_id = ?").run(tradeId);
            // The arm's downtime backfill (for P2, the one position registered then) parks at its first log read.
            const backfillRead = sc.node.hold('eth_getLogs');

            const fromLog = recordedLogs().length;
            await stepUntil(sc.graph.bot.reconcileBuyIntents([sc.ctx]), { maxSteps: 20_000 });
            await stepUntil(sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]), { maxSteps: 20_000 });
            let resumeDone = false;
            const resume = sc.graph.bot.resumeAntiRugMonitoring([sc.ctx]).then(() => {
                resumeDone = true;
            });
            // The first registration throws on the damaged row; the row is repaired so the retry succeeds.
            await stepUntilTrue(() => opLogged('antirug.resume.register-failed', fromLog), { what: 'the first registration failing', maxSteps: 20_000 });
            sc.graph.db.prepare('UPDATE lp_baseline SET pair_or_pool_address = ? WHERE trade_id = ?').run(stored.a, tradeId);
            await stepUntilTrue(() => backfillRead.parkedNow >= 1, { what: "the resume arm's backfill parking at its first log read", maxSteps: 20_000 });
            // P1's retry runs one block later, while the arm is still backfilling, and registers it.
            const registered = (): number[] => sc.graph.registry.getRegisteredPositions(sc.chain).map((p) => p.tradeId as number);
            await stepUntilTrue(() => registered().includes(tradeId), { what: "P1's retried registration", maxSteps: 40_000 });
            expect(backfillRead.parkedNow, 'the arm was still backfilling when the retry registered P1').toBe(1);
            expect(resumeDone).toBe(false);
            // The arm completes.
            backfillRead.release();
            await stepUntil(resume, { maxSteps: 20_000 });
            await stepFor(3_000);
            // Setup facts: both positions are registered, P1 on the retry.
            expect(registered().sort()).toEqual([tradeId, p2].sort());
            expect(opEntries('antirug.resume.register-retried', fromLog).map((o) => o.tradeId)).toEqual([tradeId]);

            // 95 percent of P1's liquidity is pulled.
            const fromPull = recordedLogs().length;
            await pullLiquidity(sc, { removeBps: 9_500n });
            await stepFor(5_000);
            const confirmGates = opEntries('antirug.confirm-gate.scheduled', fromPull).filter((o) => o.tradeId === tradeId).length;

            // closes-finding: AUD-BUY-061
            fixedBug(ctx, 'AUD-BUY-061', {
                claim: 'retry-during-resume-backfill-not-subscribed',
                correct: { pullEvaluated: true },
                actual: { pullEvaluated: confirmGates >= 1 },
            });
            // The retry was reported armed late (the downtime backfill ran without it), with its one alert.
            expect(opEntries('antirug.resume.register-retried', fromLog).map((o) => o.armedLate)).toEqual([true]);
            expect(
                recordedAlerts()
                    .map((a) => String(a.message))
                    .filter((m) => m.includes('[ANTI-RUG ARMED LATE]') && m.includes(`trade ${tradeId}`)),
            ).toHaveLength(1);
        },
    );
});
