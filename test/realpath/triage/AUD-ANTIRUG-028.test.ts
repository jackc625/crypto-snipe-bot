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
//   Observed before the 24-24 fix: none (P1's backfill alone covered the downtime; P2's address was
//             first requested from the head P1's backfill reached).
// Since the fix, the resume registers every position without arming the chain (deferArm) and arms
// each chain once (startChainAntiRugListener with resume), reading from the boot checkpoint; the claim
// below is a fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, stepUntilTrue, v2AmountOut, type Scenario } from '../harness/world.ts';
import { driveChain } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { installSellPath } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug.ts';
import { pullSecondV2 } from './fixtures/AUD-ANTIRUG-004-retry.ts';
import { buyAndMine, buyRow, listen, opEntries, opLogged, subscribedTo, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import type { SecondV2Launch } from './fixtures/AUD-TX-002-two-tokens.ts';
import { secondLaunch } from './fixtures/AUD-TX-003-second-launch.ts';
import { must } from '../../helpers/must.ts';

const DEAD = '0x000000000000000000000000000000000000dead';
/** Contract code for the anti-rug allowlist entries, so the resume's allowlist check passes as on mainnet. */
const LOCKER_CODE = '0x608060405234801561001057600080fd5b50600436106100365760003560e01c8063';
const APPROVE_AT_BUY_ENDS = ['approval.at-buy.settled', 'approval.preempted-by-antirug', 'approval.at-buy.failed'];

function deployLockers(sc: Scenario): void {
    for (const e of [...sc.ctx.chain.antiRug.allowlistV2, ...sc.ctx.chain.antiRug.allowlistV3])
        if (e.address.toLowerCase() !== DEAD) sc.node.setCode(e.address, LOCKER_CODE);
}

function pendingBuyIds(sc: Scenario): number[] {
    return (
        sc.graph.db.prepare("SELECT id FROM trades WHERE chain = ? AND action = 'buy' AND status = 'pending' ORDER BY id").all(sc.chain) as Array<{
            id: number;
        }>
    ).map((r) => r.id);
}

function tradeIdOf(sc: Scenario, token: string): number {
    return (sc.graph.db.prepare("SELECT id FROM trades WHERE chain = ? AND token = ? AND action = 'buy'").get(sc.chain, token.toLowerCase()) as { id: number })
        .id;
}

/** The boot's own steps, in its order (src/bot.ts startMultiChainBot). */
async function bootSteps(sc: Scenario): Promise<void> {
    await stepUntil(sc.graph.bot.reconcileBuyIntents([sc.ctx]), { maxSteps: 20_000 });
    await stepUntil(sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]), { maxSteps: 20_000 });
    await stepUntil(sc.graph.bot.resumeAntiRugMonitoring([sc.ctx]), { maxSteps: 20_000 });
    await stepFor(3_000);
}

describe('AUD-ANTIRUG-028: the restart backfill covers only the first resumed position', () => {
    it(
        'restart-second-position-downtime-skipped: a 95 percent pull on the second of two held positions while the bot was stopped is never evaluated by the restart backfill',
        { timeout: 90_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
            deployLockers(sc);
            const b = secondLaunch(sc);

            // P1: the scenario token on uniswap-v2, bought and armed.
            await listen(sc);
            await buyAndMine(sc);
            await waitAntiRugArmed(sc);

            // P2: token B on sushiswap-v2, launched past the 30 s per-chain snipe cooldown, bought and armed.
            await sc.graph.bot.startDexListener(sc.ctx, b.dex);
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
            expect(
                sc.graph.registry
                    .getRegisteredPositions(sc.chain)
                    .map((p) => p.tradeId)
                    .sort(),
            ).toEqual([p1, p2].sort());
            // The start did replay a window from the stored checkpoint, past the pull's block.
            const windows = opEntries('antirug.backfill.window', fromLog);
            expect(windows.some((w) => Number(w.fromBlock) <= pull.block && Number(w.toBlock) >= pull.block)).toBe(true);
            const p2Unsafe = opEntries('antirug.backfill.unsafe', fromLog).filter((o) => o.tradeId === p2).length;

            // closes-finding: AUD-ANTIRUG-028
            fixedBug(ctx, 'AUD-ANTIRUG-028', {
                claim: 'restart-second-position-downtime-skipped',
                correct: { p2UnsafeBackfillVerdicts: 1 },
                actual: { p2UnsafeBackfillVerdicts: p2Unsafe },
            });
        },
    );

    // Plain case (no fixedBug claim): the side branch of the same fix on a chain WITHOUT a WebSocket URL
    // (24-24 D-319/D-345): the anti-rug HTTP poller is already running when the restart resume arms the chain.
    it(
        'http-chain-resume-rewinds-running-poller: a pull during the downtime is read when the resume arms a chain whose HTTP poller already moved its cursor to the head',
        { timeout: 90_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() }, overrides: { ETH_WS_URL: '' } });
            expect(sc.ctx.wsProvider).toBeNull();
            deployLockers(sc);
            const cursor = (): number | undefined =>
                (sc.graph.db.prepare('SELECT last_seen_block AS b FROM chain_state WHERE chain = ?').get('eth') as { b: number } | undefined)?.b;

            // First start: the HTTP DEX poller finds the snipe; it is bought and armed.
            let fromLog = recordedLogs().length;
            await sc.graph.bot.startDexListener(sc.ctx, sc.dex);
            await stepUntilTrue(
                () =>
                    recordedLogs()
                        .slice(fromLog)
                        .some((l) => l.msg === 'Listening for PairCreated events via HTTP polling'),
                { what: 'the HTTP DEX poller starting' },
            );
            // The chain's anti-rug poller (no positions yet): its first tick moves the cursor to the head.
            await sc.graph.detector.startChainAntiRugListener(sc.ctx);
            await stepUntilTrue(() => cursor() === sc.node.head, { what: 'the anti-rug poller moving the cursor to the head' });
            await sc.fireNewPair();
            await stepUntilTrue(() => sc.node.submitted.length === 1, { what: 'the bot submitting its buy', maxSteps: 20_000 });
            const buy = must(sc.node.submitted[0], 'buy');
            await stepFor(12_000);
            sc.node.mine({ include: [buy.hash] });
            await stepUntilTrue(() => opLogged('exit.monitor.started') && opLogged('antirug.register'), { what: 'the position being armed', maxSteps: 20_000 });
            installSellPath(sc, { bought: v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token) });
            const tradeId = must(buyRow(sc), 'buyRow(sc)').id;
            sc.node.mine();
            sc.node.mine();
            await stepUntilTrue(() => cursor() === sc.node.head, { what: 'the anti-rug poll following the head' });
            const storedBeforeRestart = must(cursor(), 'cursor()');

            // The bot stops; while it is down 95 percent of the liquidity is pulled and the chain moves on.
            await restartGraph(sc);
            deployLockers(sc);
            const pull = await pullLiquidity(sc, { removeBps: 9_500n });
            for (let i = 0; i < 3; i++) sc.node.mine();
            expect(pull.block).toBeGreaterThan(storedBeforeRestart);
            expect(sc.node.head).toBeGreaterThan(pull.block);

            // The next start: an earlier arm of the chain (as a reconciled buy intent's registration makes, before
            // the resume) starts the HTTP poller with no position registered. Its no-positions tick moves the
            // stored cursor past the downtime.
            fromLog = recordedLogs().length;
            await sc.graph.detector.startChainAntiRugListener(sc.ctx);
            await stepUntilTrue(() => opLogged('antirug.http-polling.started', fromLog), { what: 'the anti-rug HTTP poller starting' });
            await stepUntilTrue(() => cursor() === sc.node.head, { what: 'the position-less poller moving the cursor to the head' });
            // Setup fact: the downtime is behind the cursor and nothing has evaluated the pull.
            expect(must(cursor(), 'cursor()')).toBeGreaterThanOrEqual(pull.block);
            expect(opEntries('antirug.confirm-gate.scheduled', fromLog)).toEqual([]);
            expect(sc.graph.registry.getRegisteredPositions('eth')).toEqual([]);

            // The boot's resume: registers the position without arming, then arms the chain once as a restart
            // resume, with the poller already running (the httpPollRewindTo branch).
            await stepUntil(sc.graph.bot.resumeAntiRugMonitoring([sc.ctx]), { maxSteps: 20_000 });
            expect(opEntries('antirug.http-polling.rewind', fromLog).length, 'the resume handed its boot checkpoint to the running poller').toBe(1);
            expect(opEntries('antirug.http-polling.started', fromLog).length, 'no second poller started').toBe(1);
            await stepFor(10_000);

            // The downtime's pull is read, not skipped.
            const scheduled = opEntries('antirug.confirm-gate.scheduled', fromLog).filter((o) => o.tradeId === tradeId);
            expect(scheduled.length, 'the downtime pull was evaluated for the position').toBeGreaterThanOrEqual(1);
            expect(sc.graph.registry.getRegisteredPositions('eth').map((p) => p.tradeId)).toEqual([tradeId]);
        },
    );
});
