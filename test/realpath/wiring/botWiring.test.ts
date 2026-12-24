// test/realpath/wiring/botWiring.test.ts
// Phase 28 plan 28-22 (TEST-06, D-08; AUD-TESTI-006): the anti-rug wiring of the bot, driven from outside. Rewritten
// from test/integration/anti-rug/botWiring.test.ts, which mocked the resume statements, the detector, the LP baseline
// and the exit engine, gave every chain one DEX per pool type, and never checked which DEX a position resumed on.
//
// The resume: a real ETH snipe on sushiswap-v2, the second V2 DEX of the ETH template (uniswap-v2 is first), armed by
// the real code on a temp-file database; the process dies and comes back on the same file (restartGraph), and the
// whole bot boots in process (inProcessBoot.ts: the real startMultiChainBot) and ends through its real SIGINT
// handler. Observed: the boot's log lines in order, the anti-rug registry, the node's subscriptions and the exit
// monitor's first quotes.
//
// The arming: real snipes through the bot's own listener, where the LP baseline read fails once (the arming takes the
// snapshot itself) or cannot be taken at all, and a V3 snipe's fee tier. Observed: the ordered timeline of database
// writes and log ops (harness/capture.ts), the stored lp_baseline row, the registry and the node's subscriptions.
//
// Covered elsewhere on the real path (28-PRUNE-LIST.md): the arming order of the V2 snipe, the V3 snipe and the
// deliberate buy, and the resume order (test/realpath/ordering/boot.test.ts), a boot with no position (the same
// file), a V2 baseline that cannot be taken (triage/AUD-ANTIRUG-008.test.ts), and which rows the resume selects
// (triage/AUD-ANTIRUG-027.test.ts, test/realpath/wiring/exitFailedHeldResume.test.ts).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { getAddress, id } from 'ethers';
import type { FaultHandle } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { buyAndMine, buyRow, exitQuotes, listen, opEntries, opLogged, subscribedTo, waitAntiRugArmed } from '../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';
import { WIRING_BOOT_ENV, deployWiringContracts, settleSubscriptionTraffic, withBootedBot } from './inProcessBoot.ts';

const GET_RESERVES = id('getReserves()').slice(0, 10);
const LIQUIDITY = id('liquidity()').slice(0, 10);
const INJECTED = { code: -32603, message: 'upstream request timeout (injected)' };
// A snipe, a restart and a real boot, plus the cold import of the bot graph.
const TEST_TIMEOUT_MS = 120_000;

/** The arming steps from the scenario timeline since `from`: database writes and log ops, in order. */
function armingSteps(sc: Scenario, from: number, keep: readonly string[]): string[] {
    return sc.timeline.entries
        .slice(from)
        .map((e) => (e.kind === 'db' ? `db:${e.table}.${e.op}` : e.kind === 'op' ? `op:${e.op}` : null))
        .filter((x): x is string => x !== null && keep.includes(x));
}

function lpBaselineRow(sc: Scenario, tradeId: number): Record<string, unknown> | undefined {
    return sc.graph.db.prepare('SELECT pool_type, pair_or_pool_address, v3_fee_tier FROM lp_baseline WHERE trade_id = ?').get(tradeId) as
        Record<string, unknown> | undefined;
}

describe('the anti-rug resume of a whole-bot boot (AUD-TESTI-006)', () => {
    it(
        'after a restart a position bought on the second V2 DEX is verified against the allowlist, re-registered with anti-rug on that DEX, its pair subscribed, and its exit monitor quotes that DEX',
        { timeout: TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario<'v2'>({
                chain: 'eth',
                dexType: 'v2',
                dexName: 'sushiswap-v2',
                overrides: WIRING_BOOT_ENV,
                db: { file: createTempDbFile() },
            });
            deployWiringContracts(sc);
            expect(sc.ctx.chain.dexes.filter((d) => d.dexType === 'v2').map((d) => d.name)).toEqual(['uniswap-v2', 'sushiswap-v2']);
            const sushiRouter = getAddress(sc.dex.routerAddress);

            // The snipe on sushiswap-v2, armed by the real code; the stored row names its DEX.
            await listen(sc);
            await buyAndMine(sc);
            await waitAntiRugArmed(sc);
            const row = must(buyRow(sc), 'the buy row');
            expect(row).toEqual(expect.objectContaining({ status: 'pending', dex_name: 'sushiswap-v2', pool_type: 'v2' }));

            // The process dies and comes back on the same file: nothing is registered until the boot resumes it.
            await restartGraph(sc);
            expect(sc.graph.registry.getRegisteredPositions('eth')).toEqual([]);
            const pollMs = sc.graph.exitEngine.exitConfig.pollIntervalMs;

            await withBootedBot(sc, async (bot) => {
                const lines = recordedLogs().slice(bot.fromLog);
                const seqOf = (what: string, pred: (l: (typeof lines)[number]) => boolean): number => must(lines.find(pred), what).seq;
                const verified = seqOf('the allowlist check', (l) => l.msg === 'Anti-rug allowlist verified at startup');
                const registered = seqOf('the resumed registration', (l) => l.obj?.op === 'antirug.register' && l.obj.tradeId === row.id);
                // The allowlist is checked once for the chain, before the position is re-registered.
                expect(lines.filter((l) => l.msg === 'Anti-rug allowlist verified at startup')).toHaveLength(1);
                expect(verified).toBeLessThan(registered);
                // Re-registered once, on the DEX it was bought on.
                expect(sc.graph.registry.getRegisteredPositions('eth').map((p) => [p.tradeId, p.dex.name, p.pairOrPoolAddress])).toEqual([
                    [row.id, 'sushiswap-v2', sc.pair.toLowerCase()],
                ]);
                // The chain's anti-rug listener starts after the registration and subscribes the pair.
                await stepUntilTrue(() => subscribedTo(sc, sc.pair), { what: 'the resumed pair subscription' });
                const subscribed = seqOf('the anti-rug subscription', (l) => l.obj?.op === 'antirug.listener.subscribed');
                expect(registered).toBeLessThan(subscribed);

                // The resumed exit monitor quotes only the router of the DEX the position was bought on.
                await stepFor(pollMs + 1_000, 50);
                const quotes = exitQuotes(sc, bot.fromCall);
                expect(quotes.length).toBeGreaterThanOrEqual(1);
                expect(new Set(quotes.map((q) => getAddress(q.to)))).toEqual(new Set([sushiRouter]));
                expect(opEntries('exit.dex.unresolved', bot.fromLog)).toEqual([]);

                await settleSubscriptionTraffic(sc, 'before the signal');
                bot.sigint();
                expect(bot.exitCalls).toEqual([0]);
            });
        },
    );
});

describe('the anti-rug arming of a snipe', () => {
    it(
        'a V2 snipe whose LP baseline read before the trades row fails takes the snapshot itself after the exit monitor starts, stores it, and only then registers and subscribes the pair',
        { timeout: TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            await listen(sc);
            const fromTimeline = sc.timeline.entries.length;
            const fromLog = recordedLogs().length;
            // Armed once the buy is submitted, so the first getReserves of the pair after it is the read before the row.
            let fault: FaultHandle | undefined;
            await buyAndMine(sc, {
                beforeMine: () => {
                    fault = sc.node.failNext('eth_call', { selector: GET_RESERVES, to: sc.pair, times: 1, error: INJECTED });
                },
            });
            await waitAntiRugArmed(sc);
            const tradeId = must(buyRow(sc), 'the buy row').id;

            expect(must(fault, 'the baseline read fault').fired).toBe(1);
            expect(
                armingSteps(sc, fromTimeline, [
                    'db:trades.insert',
                    'db:exit_state.insert',
                    'op:exit.monitor.started',
                    'db:lp_baseline.insert',
                    'op:antirug.lp-baseline.snapshot',
                    'op:antirug.register',
                    'op:antirug.listener.subscribed',
                ]),
            ).toEqual([
                'db:trades.insert',
                'db:exit_state.insert',
                'op:exit.monitor.started',
                'db:lp_baseline.insert',
                'op:antirug.lp-baseline.snapshot',
                'op:antirug.register',
                'op:antirug.listener.subscribed',
            ]);
            expect(lpBaselineRow(sc, tradeId)).toEqual({ pool_type: 'v2', pair_or_pool_address: sc.pair.toLowerCase(), v3_fee_tier: null });
            expect(opEntries('antirug.baseline-snapshot-failed', fromLog)).toEqual([]);
            expect(sc.graph.registry.getRegisteredPositions('eth').map((p) => p.tradeId)).toEqual([tradeId]);
            expect(subscribedTo(sc, sc.pair)).toBe(true);
        },
    );

    it('a V3 snipe registers its pool with the integer fee tier, which its stored baseline carries too', { timeout: TEST_TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
        await listen(sc);
        await buyAndMine(sc);
        await waitAntiRugArmed(sc);
        const tradeId = must(buyRow(sc), 'the buy row').id;

        const positions = sc.graph.registry.getRegisteredPositions('eth');
        expect(positions.map((p) => [p.tradeId, p.pairOrPoolAddress, p.feeTier])).toEqual([[tradeId, sc.pair.toLowerCase(), 3000]]);
        expect(Number.isInteger(must(positions[0], 'the registered position').feeTier)).toBe(true);
        expect(lpBaselineRow(sc, tradeId)).toEqual({ pool_type: 'v3', pair_or_pool_address: sc.pair.toLowerCase(), v3_fee_tier: 3000 });
        expect(subscribedTo(sc, sc.pair)).toBe(true);
    });

    it(
        'a V3 snipe whose LP baseline cannot be taken (the read before the row and the snapshot both fail) logs antirug.baseline-snapshot-failed, keeps its exit monitor, and registers nothing',
        { timeout: TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
            await listen(sc);
            const fromLog = recordedLogs().length;
            await buyAndMine(sc, {
                beforeMine: () => {
                    sc.node.failNext('eth_call', { selector: LIQUIDITY, to: sc.pair, times: 2, error: INJECTED });
                },
            });
            await stepUntilTrue(() => opLogged('antirug.baseline-snapshot-failed', fromLog), {
                what: 'the anti-rug registration being skipped',
                maxSteps: 10_000,
            });
            await stepFor(5_000);
            const tradeId = must(buyRow(sc), 'the buy row').id;

            expect(opEntries('antirug.baseline-snapshot-failed', fromLog).map((e) => e.tradeId)).toEqual([tradeId]);
            expect(opLogged('exit.monitor.started', fromLog)).toBe(true);
            expect(sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token)).toBe(true);
            expect(lpBaselineRow(sc, tradeId)).toBeUndefined();
            expect(sc.graph.registry.getRegisteredPositions('eth')).toEqual([]);
            expect(opEntries('antirug.register', fromLog)).toEqual([]);
        },
    );
});
