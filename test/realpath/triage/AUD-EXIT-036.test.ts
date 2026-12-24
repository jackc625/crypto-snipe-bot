// test/realpath/triage/AUD-EXIT-036.test.ts
// Phase 24 plan 24-27 Task 4 (AUD-EXIT-036, 24-REVIEW.md WR-11): exit_failure_count is never reset, so the
// "consecutive failures" routine pause is cumulative.
//
// The sites: src/exitEngine.ts handleNonClosingExit counts every counted failure with markExitFailedHeld
// (src/utils/db.ts: exit_failure_count + 1, never reset while the exit_state row lives) and pauses routine
// exits once the count reaches EXIT_ROUTINE_MAX_FAILURES (5 in test/.env.test). A landed sale resets
// nothing, and a landed sale that left the position held ('still-held-after-sell') is itself counted. The
// code's comments and the pause alert say "consecutive".
//
// Proof on the real path, claim failures-hours-apart-pause-routine-exits: a real ETH V2 position, bought
// and armed by the running bot, its router allowance in place. The token moves half of the tokens each
// sale names (a stand-in for the fee-on-transfer remainder or partial fill the code names: the wallet's
// balanceOf is re-served as the bought amount less half of every mined sale). Five routine stop-loss exits
// (executeFullSell) fail one hour apart, each before it signs (the wallet's first balance read of the exit
// fails once: a counted 'exit-error'), and between each two a routine stop-loss exit lands its private
// sale, which leaves half the balance held. The position's poll is stopped during each hour, so no other
// exit runs. Correct: the landed sales reset the count, so after the fifth failure it is 1 and routine
// exits are not paused.
//
// Converted to fixedBug with the fix: a landed sale (full or partial) resets exit_failure_count and the
// in-memory counter and lifts the routine pause; a landed sale that left the position held
// ('still-held-after-sell') is not counted and alerts on its own.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256 } from 'ethers';
import { encodeResult } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntil, type Scenario } from '../harness/world.ts';
import { driveChain, exitStatusOf, heldPosition, sellsSince } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { decodeSellRaw, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { ERC20, opEntries } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

const BALANCE_OF = must(ERC20.getFunction('balanceOf'), "ERC20.getFunction('balanceOf')").selector;

/** The token moves half of what each sale names: the wallet holds `bought` less half of every mined sale. */
function halfMovingSales(sc: Scenario, bought: bigint): void {
    const { node, token, pair, reserves } = sc;
    const wallet = sc.wallet.address.toLowerCase();
    const router = sellRouterOf(sc);
    const moved = (): bigint =>
        node.submitted
            .filter((s) => s.status === 'mined' && (s.tx.from ?? '').toLowerCase() === wallet)
            .map((s) => decodeSellRaw(s.raw, router, token))
            .reduce((a, d) => a + (d?.amountIn ?? 0n) / 2n, 0n);
    node.setRead(token, 'balanceOf(address)', ({ args }) => {
        const who = String(args[0]).toLowerCase();
        if (who === pair.toLowerCase()) return encodeResult(['uint256'], [reserves.token]);
        if (who === wallet) return encodeResult(['uint256'], [bought - moved()]);
        return encodeResult(['uint256'], [0n]);
    });
}

describe('AUD-EXIT-036: exit_failure_count is never reset, so the consecutive-failures pause is cumulative', () => {
    it(
        'failures-hours-apart-pause-routine-exits: five failed exits an hour apart, with landed sales between them, pause routine exits',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { node } = sc;
            const pos = await heldPosition(sc);
            node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            halfMovingSales(sc, pos.bought);
            const ref = { kind: 'trade' as const, tradeId: pos.tradeId };
            const fromSubmit = node.submitted.length;
            const fromLog = recordedLogs().length;
            const hourApart = async (): Promise<void> => {
                sc.graph.exitManager.clearAllTimersForToken('eth', sc.token);
                await stepFor(3_600_000, 60_000);
            };
            const failedExit = async (): Promise<void> => {
                node.failNext('eth_call', { selector: BALANCE_OF, to: sc.token, error: { code: -32000, message: 'header not found' } });
                await stepUntil(sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, null, 'stop-loss', ref, 'triage AUD-EXIT-036 failure'), {
                    maxSteps: 20_000,
                });
            };
            const landedSale = async (): Promise<void> => {
                let done = false;
                void sc.graph.exitEngine
                    .executeFullSell(sc.ctx, sc.dex, sc.token, null, 'stop-loss', ref, 'triage AUD-EXIT-036 sale')
                    .finally(() => (done = true));
                await driveChain(sc, { mode: 'land', until: () => done, what: 'the stop-loss exit ending' });
            };
            for (let i = 0; i < 5; i++) {
                if (i > 0) {
                    await hourApart();
                    await landedSale();
                }
                await hourApart();
                await failedExit();
            }
            const paused = sc.graph.exitEngine.isRoutinePaused('eth', sc.token);
            const salesLanded = sellsSince(sc, fromSubmit).filter((s) => node.isMined(s.hash)).length;
            // Precondition: the first failure was the counted exit-error of a failed balance read.
            expect(opEntries('exit.failed.held', fromLog)[0]?.why).toBe('exit-error');

            // closes-finding: AUD-EXIT-036
            fixedBug(ctx, 'AUD-EXIT-036', {
                claim: 'failures-hours-apart-pause-routine-exits',
                correct: { paused: false, failureCount: 1, salesLanded: 4 },
                actual: { paused, failureCount: exitStatusOf(sc, pos.tradeId)?.exit_failure_count ?? null, salesLanded },
            });
            // Every failure counted (five exit-errors), no landed sale counted, and each landed sale that left tokens alerted once.
            expect(opEntries('exit.failed.held', fromLog).map((o) => o.why)).toEqual(['exit-error', 'exit-error', 'exit-error', 'exit-error', 'exit-error']);
            expect(opEntries('exit.failed.held', fromLog).map((o) => o.failureCount)).toEqual([1, 1, 1, 1, 1]);
            expect(recordedAlerts().filter((a) => a.message.includes('sell left tokens')).length).toBe(4);
        },
    );
});
