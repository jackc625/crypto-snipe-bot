// test/realpath/triage/AUD-EXIT-002.test.ts
// Phase 23 plan 23-07 Task 1 (AUDIT-02, RC-07): AUD-EXIT-002, the exit monitor silently never
// starts when its first price quote fails, so a held position has no stop-loss, trailing stop,
// partial take-profit or 30-minute exit until a restart.
//
// The site (src/exitEngine.ts startExitMonitor): entryPrice = await queryPrice(...); queryPrice
// returns null on any error; on null the function logs "Cannot query initial price, exit monitor
// not started" and returns. No interval, no exit_state row, no retry, no alert. Its caller
// (src/bot.ts armPositionMonitoring) cannot tell, and goes on to the anti-rug registration.
//
// Proof on the real path: a real ETH V2 snipe (the AC-01 path: a real PairCreated through the real
// listener, detection, safety and a real Flashbots bundle signed by real ethers, mined by the
// simulated node, recorded in the real migrated database). getAmountsOut reads on the router fail
// with a real node answer. The fault names the method's selector and the router, and is armed only
// once the buy is mined (review concern 23-07 MEDIUM: the snipe's own getAmountsOut runs before
// submission, src/bot.ts handleNewPairForChain). Then six exit-poll intervals of fake time pass.
// Two claims, by how long the node keeps failing (review CR-07):
//   - first-quote-failure-leaves-position-unmonitored: every matching read fails for the whole
//     observation (a node that stays behind). A fix that retries the first quote once (or a few
//     times) still finds no price, so only a fix that changes the failure path (keep the interval
//     armed, or tell the operator) reads "looks fixed".
//   - first-quote-transient-failure-leaves-position-unmonitored: ONE read fails (a node that
//     catches up at once). Here a retry of the first quote is itself a correct fix, and reads
//     "looks fixed".
//
// What is measured: whether the held position ends up protected or the operator is told it is
// not. Correct is either: a live monitor exists (an exit-monitor timer in the bot's real
// registry), or an alert about THIS position (naming its token address or symbol, sent since the
// buy) says it is unprotected. Both fix shapes read "looks fixed" (D-08). An exit_state row alone
// is not protection (review WR-15): a fix that persists the row above the null return but keeps the
// return has no poll in the running process, and reads "the failure changed". An alert about
// something else (for example the anti-rug "positions on this chain are UNMONITORED" WS-health
// alert) does not count either. The details of today's failure (no timer, no row, no such alert,
// the error line, anti-rug armed) are asserted after the marker.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.
//
// Phase 24 plan 24-17 Task 1 (OD-35, D-29): fixed. Both claims are converted to fixedBug with `correct`
// unchanged. The assertions after the marker that pinned today's failure are replaced by their
// correct-behavior counterparts (old -> new):
//   - the first exit quote's amountIn equals the snipe amount -> the first exit quote is a token->WETH
//     quote on the router (the probe amount itself is D-30's, plan 24-17 Task 2);
//   - "Cannot query initial price, exit monitor not started" logged -> not logged; op
//     exit.monitor.unbaselined logged instead;
//   - op exit.monitor.started not logged -> logged;
//   - no exit-monitor timer -> the timer exists;
//   - no exit_state row -> a row exists: persistent, entry_price and high_water_mark NULL (unbaselined);
//     transient, both set from the first good quote;
//   - no unprotected-position alert -> persistent, exactly one alert (op exit.quote.null-streak) naming
//     the token, sent at EXIT_NULL_QUOTE_ALERT_COUNT consecutive null quotes; transient, no alert;
//   - no exit quote during the six poll intervals -> at least six (the poll loop runs);
//   - anti-rug registered -> unchanged;
//   - the only error line "Cannot query initial price, exit monitor not started" -> the unbaselined
//     line (and, persistent, the null-streak line).

import { describe, expect, it } from 'vitest';
import { getAddress } from 'ethers';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor } from '../harness/world.ts';
import {
    GET_AMOUNTS_OUT,
    buyAndMine,
    buyRow,
    exitQuotes,
    exitStateRow,
    listen,
    msgLogged,
    opLogged,
    waitAntiRugArmed,
} from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

/** An alert telling the operator a position has no exit monitoring (any wording a fix might use). */
const UNPROTECTED = /unprotected|unmonitored|not monitored|no exit monitor|monitor (not started|failed)|exit monitor.*(fail|not)/i;

/**
 * The shared proof of both claims. `persistent`: every matching getAmountsOut fails until the six
 * poll intervals have passed; otherwise exactly one fails. It returns what it observed for the claim
 * (the test callback asserts it with fixedBug) and the remaining behavior checks, which the callback
 * runs after that assertion, in the order the proof always had.
 */
async function firstQuoteFailure(persistent: boolean): Promise<{ protectedOrOperatorTold: boolean; checkBehavior: () => void }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
    const { node, token } = sc;
    const pollMs = sc.graph.exitEngine.exitConfig.pollIntervalMs;
    expect(pollMs).toBe(5_000);
    await listen(sc);

    let monitorQuote: ReturnType<typeof node.failNext> | undefined;
    let faultWindow = true;
    const fromAlertBuy = recordedAlerts().length;
    const { buy } = await buyAndMine(sc, {
        beforeMine: (b) => {
            expect(b.route).toBe('bundle');
            // The getAmountsOut reads on the router after the buy is mined, starting with the exit
            // monitor's entry quote: geth's answer from a node that has not caught up yet. One read
            // (transient) or every read until the observation ends (persistent).
            monitorQuote = node.failNext('eth_call', {
                selector: GET_AMOUNTS_OUT,
                to: sc.dex.routerAddress,
                after: () => faultWindow && node.isMined(b.hash),
                times: persistent ? 1_000 : 1,
                error: { code: -32000, message: 'header not found' },
            });
        },
    });
    expect(node.isMined(buy.hash)).toBe(true);
    const fromCall = node.callLog.findIndex((c) => c.method === 'eth_getTransactionReceipt');
    await waitAntiRugArmed(sc);
    // Six exit-poll intervals: nothing retries, re-arms or alerts in that time.
    const fromAlert = recordedAlerts().length;
    const quotesBeforeObservation = exitQuotes(sc).length;
    await stepFor(6 * pollMs, 50);
    faultWindow = false;

    // Setup facts, true under the bug and under either fix: the fault fired, the buy is
    // recorded as an open position, and the tokens are held.
    expect(must(monitorQuote, 'monitorQuote').fired).toBeGreaterThanOrEqual(1);
    const row = buyRow(sc);
    expect(row?.status).toBe('pending');
    const heldStateRow = row ? exitStateRow(sc, row.id) : undefined;
    const timer = sc.graph.exitManager.hasExitMonitorTimer('eth', token);
    // An unprotected-position alert counts only when it is about this position (review WR-15).
    const aboutThisPosition = (m: string): boolean => m.toLowerCase().includes(token.toLowerCase()) || m.includes('RPLT');
    const unprotectedAlert = recordedAlerts()
        .slice(fromAlertBuy)
        .some((a) => UNPROTECTED.test(a.message) && aboutThisPosition(a.message));

    const protectedOrOperatorTold = timer || unprotectedAlert;
    return {
        protectedOrOperatorTold,
        checkBehavior: () => {
            // How it behaves now (D-29). The failed call was the monitor's entry quote: token -> WETH on the
            // router, the first such quote after the buy.
            const firstExitQuote = exitQuotes(sc, Math.max(0, fromCall))[0];
            expect(firstExitQuote).toEqual(expect.objectContaining({ to: getAddress(sc.dex.routerAddress), tokenOut: getAddress(sc.weth) }));
            expect(msgLogged('Cannot query initial price, exit monitor not started')).toBe(false);
            expect(opLogged('exit.monitor.unbaselined')).toBe(true);
            expect(opLogged('exit.monitor.started')).toBe(true);
            expect(timer).toBe(true);
            expect(heldStateRow).toBeDefined();
            if (persistent) {
                // Still unbaselined: no quote ever succeeded, and nothing was invented.
                expect(must(heldStateRow, 'heldStateRow').entry_price).toBeNull();
                expect(must(heldStateRow, 'heldStateRow').high_water_mark).toBeNull();
                expect(opLogged('exit.monitor.baselined')).toBe(false);
            } else {
                // The first good quote (the next poll) set both to that price.
                expect(must(heldStateRow, 'heldStateRow').entry_price).toBeGreaterThan(0);
                expect(must(heldStateRow, 'heldStateRow').high_water_mark).toBe(must(heldStateRow, 'heldStateRow').entry_price);
                expect(opLogged('exit.monitor.baselined')).toBe(true);
            }
            // The poll loop runs: at least one exit quote per poll interval.
            expect(exitQuotes(sc).length - quotesBeforeObservation).toBeGreaterThanOrEqual(6);
            const observedAlerts = recordedAlerts()
                .slice(fromAlert)
                .map((a) => a.message);
            if (persistent) {
                // One alert at EXIT_NULL_QUOTE_ALERT_COUNT consecutive null quotes, about this position, never one per poll.
                expect(observedAlerts).toHaveLength(1);
                expect(aboutThisPosition(must(observedAlerts[0], 'observedAlerts[0]'))).toBe(true);
                expect(observedAlerts[0]).toMatch(/consecutive exit polls without a price quote/);
                expect(opLogged('exit.quote.null-streak')).toBe(true);
            } else {
                expect(observedAlerts).toEqual([]);
                expect(opLogged('exit.quote.null-streak')).toBe(false);
            }
            // Anti-rug registered the position as before.
            expect(sc.graph.registry.getRegisteredPositions('eth').some((p) => p.tradeId === must(row, 'row').id)).toBe(true);
            // The error lines are the unbaselined arming and, when the quotes keep failing, the one null-streak
            // line. The false first-start gap of a fresh database (AUD-ANTIRUG-024, registered by plan 23-01) is
            // left out of the comparison: it is another finding's line (review WR-19).
            expect(
                recordedLogs()
                    .filter((l) => l.level === 'error')
                    .map((l) => l.msg)
                    .filter((m) => m !== '[GAP DETECTED] backfill skipped — gap exceeds maxBackfillBlocks'),
            ).toEqual([
                'Exit monitor armed UNBASELINED: the first price quote failed; stop-loss and trailing start at the first good quote',
                ...(persistent ? ['No price quote for EXIT_NULL_QUOTE_ALERT_COUNT consecutive exit polls'] : []),
            ]);
        },
    };
}

describe('AUD-EXIT-002: a failed first quote leaves a held position with no exit monitor (RC-07)', () => {
    it('first-quote-failure-leaves-position-unmonitored: with getAmountsOut failing from monitor start, the held position is still monitored (unbaselined) and the operator is alerted once', async (ctx) => {
        const { protectedOrOperatorTold, checkBehavior } = await firstQuoteFailure(true);
        // closes-finding: AUD-EXIT-002
        fixedBug(ctx, 'AUD-EXIT-002', {
            claim: 'first-quote-failure-leaves-position-unmonitored',
            correct: { protectedOrOperatorTold: true },
            actual: { protectedOrOperatorTold },
        });
        checkBehavior();
    });

    it('first-quote-transient-failure-leaves-position-unmonitored: after one failed getAmountsOut at monitor start the monitor is armed and baselines on the next good quote', async (ctx) => {
        const { protectedOrOperatorTold, checkBehavior } = await firstQuoteFailure(false);
        // closes-finding: AUD-EXIT-002
        fixedBug(ctx, 'AUD-EXIT-002', {
            claim: 'first-quote-transient-failure-leaves-position-unmonitored',
            correct: { protectedOrOperatorTold: true },
            actual: { protectedOrOperatorTold },
        });
        checkBehavior();
    });
});
