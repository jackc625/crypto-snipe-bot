// test/realpath/wiring/exitFailedHeldResume.test.ts
// Phase 28 plan 28-19 (TEST-06, D-08; AUD-TESTU-005): a restart re-protects every position whose exit failed while the
// wallet still holds it, each with its own DEX and its own probe amount. Rewritten from
// test/unit/bot/exitFailedHeldResume.test.ts, which mocked the two resume statements (getResumeExitMonitorTrades,
// getResumeAntiRugTrades, the S-1 fix), the exit engine and anti-rug, and never checked the DEX or the amount a
// position resumed with (AUD-EXIT-013 and AUD-EXIT-015 were invisible to it).
//
// Driven from outside the whole bot, on a temp-file database:
//   - two real ETH snipes through the real DEX listeners, on the chain's two V2 DEXes: token A on uniswap-v2 and token
//     B on sushiswap-v2 (fixtures/AUD-TX-003-second-launch.ts), each armed (trades, lp_baseline and exit_state rows,
//     its stored probe, its anti-rug registration), all written by the real code;
//   - each marked failed-held by the bot's own statement (markExitFailedHeld, the write keepMonitoringFailedHeld makes
//     after a failed exit), and a third position, token C, written through the bot's own statements as sold after a
//     failed exit (its exit_state row still stamped exit_failed_held);
//   - the process dies and comes back on the same file with ETH_SNIPE_AMOUNT 0.01 -> 0.002 (restartGraph), and the
//     real startMultiChainBot runs (inProcessBoot.ts), resumes, and ends through its real SIGINT handler.
// Observed: the resume's log ops, the exit_state rows, the anti-rug registry, the exit timers and, for each token, the
// first price quotes the resumed monitor sent to the node (router and amount). C has no reads on the node: a read of
// it would be a stray, which fails the test.
//
// The zero-balance branch of the resume (a failed-held row the wallet no longer holds is closed, not resumed) is
// test/realpath/triage/AUD-DB-003.test.ts › zero-balance-landed-row-reopened-or-failed; a plain pending position's
// resume is test/realpath/ordering/boot.test.ts (28-PRUNE-LIST.md).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { getAddress } from 'ethers';
import { labelAddress } from '../harness/chain.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, type Scenario } from '../harness/world.ts';
import { driveChain, exitStatusOf } from '../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { bootListeners } from '../triage/fixtures/AUD-API-002-restart.ts';
import { GET_AMOUNTS_OUT, V2_ROUTER, buyAndMine, buyRow, exitStateRow, opEntries, waitAntiRugArmed } from '../triage/fixtures/AUD-EXIT-002-position.ts';
import { settleAntiRugArming } from '../triage/fixtures/AUD-TX-002-lock.ts';
import { secondLaunch } from '../triage/fixtures/AUD-TX-003-second-launch.ts';
import { must } from '../../helpers/must.ts';
import { WIRING_BOOT_ENV, deployWiringContracts, settleSubscriptionTraffic, withBootedBot } from './inProcessBoot.ts';

// Two snipes, a restart and a real boot, plus the cold import of the bot graph.
const RESUME_TEST_TIMEOUT_MS = 120_000;

interface Quote {
    token: string;
    router: string;
    amountIn: bigint;
}

/** Every exit-direction V2 quote (getAmountsOut(amount, [token, WETH])) the bot sent since `fromCall`, in order. */
function exitQuotesByToken(sc: Scenario, fromCall: number): Quote[] {
    const out: Quote[] = [];
    for (const c of sc.node.callLog.slice(fromCall)) {
        if (c.method !== 'eth_call' || c.selector !== GET_AMOUNTS_OUT || !c.data || !c.to) continue;
        const args = V2_ROUTER.decodeFunctionData('getAmountsOut', c.data);
        const path = (args[1] as string[]).map((a) => getAddress(a));
        if (path.length !== 2 || path[1] !== getAddress(sc.weth)) continue;
        out.push({ token: must(path[0], 'the quoted token'), router: getAddress(c.to), amountIn: args[0] as bigint });
    }
    return out;
}

/** Token C: a position sold after a failed exit, written through the bot's own statements (see the file header). */
function soldAfterFailedExit(sc: Scenario): { token: string; tradeId: number } {
    const db = sc.graph.dbModule;
    const token = labelAddress('wiring.resume.sold-after-failed-exit').toLowerCase();
    const nowSec = Math.floor(Date.now() / 1000);
    const base = { token, chain: 'eth', block: null, priceAtAction: null, poolType: 'v2', feeTier: null, dexName: 'uniswap-v2' };
    const tradeId = Number(
        db.insertTrade.run({
            ...base,
            action: 'buy',
            txHash: `0x${'c5'.repeat(32)}`,
            timestamp: nowSec - 600,
            amountIn: '10000000000000000',
            amountOut: null,
            gasCost: null,
            status: 'pending',
        }).lastInsertRowid,
    );
    db.upsertExitState.run({
        tradeId,
        entryPrice: 1,
        highWaterMark: 1,
        trailingActivated: 0,
        partialTiersCompleted: '[]',
        originalTokenAmount: '1000000',
        urgencyStartTs: Date.now() - 600_000,
        volatilitySamples: '[]',
    });
    db.markExitFailedHeld.run(tradeId);
    db.insertTrade.run({
        ...base,
        action: 'sell',
        txHash: `0x${'d6'.repeat(32)}`,
        timestamp: nowSec - 60,
        amountIn: '1000000',
        amountOut: '9000000000000000',
        gasCost: '100000000000000',
        status: 'sold',
        buyTradeId: tradeId,
    });
    db.updateTradeStatusById.run('sold', tradeId);
    return { token, tradeId };
}

describe('restart resume of failed-held positions, driven from outside the whole bot (AUD-TESTU-005, S-1)', () => {
    it(
        'after a restart on the same file with a new snipe amount, each failed-held position resumes on its own DEX with its stored probe and its anti-rug registration, and the sold one is not resumed',
        { timeout: RESUME_TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario<'v2'>({ chain: 'eth', dexType: 'v2', overrides: WIRING_BOOT_ENV, db: { file: createTempDbFile() } });
            deployWiringContracts(sc);
            expect(sc.dex.name).toBe('uniswap-v2');
            expect(sc.ctx.chain.snipeAmount).toBe('0.01');

            // Position A on uniswap-v2, then position B on sushiswap-v2, both through the real listeners.
            await bootListeners(sc);
            await buyAndMine(sc);
            await waitAntiRugArmed(sc);
            const b = secondLaunch(sc);
            expect(b.dex.name).toBe('sushiswap-v2');
            await stepFor(31_000);
            await b.fire();
            await driveChain(sc, { mode: 'land', until: () => opEntries('antirug.register').length === 2, what: "token B's buy registering with anti-rug" });
            await settleAntiRugArming(sc, 2);

            const tradeA = must(buyRow(sc), 'the buy row of token A').id;
            const tradeB = must(
                sc.graph.db.prepare("SELECT id FROM trades WHERE token = ? AND action = 'buy'").get(b.token.toLowerCase()) as { id: number } | undefined,
                'the buy row of token B',
            ).id;
            const routerA = getAddress(sc.dex.routerAddress);
            const routerB = getAddress(b.dex.routerAddress);
            // Both exits failed with the tokens still held (the bot's own failed-held write), and C was sold after one.
            sc.graph.dbModule.markExitFailedHeld.run(tradeA);
            sc.graph.dbModule.markExitFailedHeld.run(tradeB);
            const c = soldAfterFailedExit(sc);
            const savedA = must(exitStateRow(sc, tradeA), 'the exit_state row of A');
            const savedB = must(exitStateRow(sc, tradeB), 'the exit_state row of B');
            const probeA = BigInt(must(savedA.probe_amount_raw, 'the stored probe of A'));
            const probeB = BigInt(must(savedB.probe_amount_raw, 'the stored probe of B'));

            // The process dies and comes back on the same file with a smaller snipe amount.
            await restartGraph(sc, { env: { ETH_SNIPE_AMOUNT: '0.002' } });
            expect(sc.ctx.chain.snipeAmount).toBe('0.002');
            expect(exitStateRow(sc, tradeA)).toEqual(savedA);
            expect(exitStateRow(sc, tradeB)).toEqual(savedB);
            const pollMs = sc.graph.exitEngine.exitConfig.pollIntervalMs;

            await withBootedBot(sc, async (bot) => {
                // The resume selected exactly the two held positions, both as failed-held, and resumed each.
                const ids = (entries: Array<Record<string, unknown>>): number[] => entries.map((e) => Number(e.tradeId)).sort((x, y) => x - y);
                // exit.failed-held.resumed is logged by both resumes: the exit monitor's (with the pool type) and anti-rug's.
                const failedHeld = opEntries('exit.failed-held.resumed', bot.fromLog);
                expect(ids(failedHeld.filter((e) => e.poolType === 'v2'))).toEqual([tradeA, tradeB]);
                expect(ids(failedHeld.filter((e) => e.poolType === undefined))).toEqual([tradeA, tradeB]);
                expect(ids(opEntries('exit.monitor.resumed', bot.fromLog))).toEqual([tradeA, tradeB]);
                expect(sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token)).toBe(true);
                expect(sc.graph.exitManager.hasExitMonitorTimer('eth', b.token)).toBe(true);
                // Each re-registered with anti-rug on its own DEX; C not at all.
                expect(
                    sc.graph.registry
                        .getRegisteredPositions('eth')
                        .map((p) => [p.tradeId, p.dex.name])
                        .sort((x, y) => Number(x[0]) - Number(y[0])),
                ).toEqual([
                    [tradeA, 'uniswap-v2'],
                    [tradeB, 'sushiswap-v2'],
                ]);

                // The first poll interval of the resumed monitors.
                await stepFor(pollMs + 1_000, 50);
                const quotes = exitQuotesByToken(sc, bot.fromCall);
                const of = (token: string): Quote[] => quotes.filter((q) => q.token === getAddress(token));
                // Each token is quoted only through the router of the DEX it was bought on, and its first quote is its
                // stored probe (not one derived from the new 0.002 snipe amount).
                expect(new Set(of(sc.token).map((q) => q.router))).toEqual(new Set([routerA]));
                expect(new Set(of(b.token).map((q) => q.router))).toEqual(new Set([routerB]));
                expect(must(of(sc.token)[0], 'the first resumed quote of A').amountIn).toBe(probeA);
                expect(must(of(b.token)[0], 'the first resumed quote of B').amountIn).toBe(probeB);
                // The rows keep their failed-held state; C's rows are untouched and nothing reached the node for it.
                expect(exitStatusOf(sc, tradeA)).toEqual({ exit_status: 'exit_failed_held', exit_failure_count: 1 });
                expect(exitStatusOf(sc, tradeB)).toEqual({ exit_status: 'exit_failed_held', exit_failure_count: 1 });
                expect(sc.graph.db.prepare('SELECT status FROM trades WHERE id = ?').get(c.tradeId)).toEqual({ status: 'sold' });
                expect(sc.node.callLog.slice(bot.fromCall).filter((call) => JSON.stringify(call).toLowerCase().includes(c.token.slice(2)))).toEqual([]);

                await settleSubscriptionTraffic(sc, 'before the signal');
                bot.sigint();
                expect(bot.exitCalls).toEqual([0]);
            });
        },
    );
});
