// test/realpath/triage/AUD-EXIT-047.test.ts
// Phase 24 plan 24-27 slice 6 (AUD-EXIT-047, registered by this slice from the 24-26 slice 7 observation): with
// MEV_SELL_FALLBACK_ATTEMPTS above 0, the private sell's budget-exhausted or ceiling-hit alert goes out on every exit
// poll whose private sell misses, and it says "resubmit manually" while the public fallback is about to run.
//
// The sites: src/utils/mevStrategies/reconciliation.ts submitWithReconciliation ends a missed escalation with an
// alert (mev.escalation.budget-exhausted or mev.escalation.ceiling-hit, its text ending "... or resubmit manually"),
// sent through the send's own channel (strategyHelperAlert, AUD-TX-046) on every escalation. The exit's private sell
// (src/exitEngine.ts fullSellLocked, submitPrivateSell) then goes on to the no-double-sell guard and its public
// fallback; the exit's own failure alert (handleNonClosingExit) is sent once per streak, the helper's alert once per
// poll.
//
// Proof on the real path, claim private-miss-alert-every-poll: a real ETH V2 position, bought and armed by the
// running bot, its router allowance in place. Its router refuses the public fallback's swap (a deadline beyond the
// private sell's 60 s: the read reverts, so the fallback's gas estimate reverts and it signs nothing); every private
// bundle misses its blocks. Three routine stop-loss exits (executeFullSell) run one after another, three polls of one
// failure streak (no sale lands between them). Correct: one alert names the private miss for the streak, and no
// alert tells the operator to resubmit manually while the bot's own fallback runs.
//
// Converted to fixedBug with the fix: the exit's private escalation sets BroadcastHandle.missAlertByCaller, so the
// helper records a missed end (BroadcastHandle.missed) without alerting it; fullSellLocked alerts it once per failure
// streak (privateMissAlert, op exit.private.missed), naming its no-double-sell check and public fallback.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256 } from 'ethers';
import { encodeResult, revertReason } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario } from '../harness/world.ts';
import { driveChain, exitStatusOf, heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { opEntries } from './fixtures/AUD-EXIT-002-position.ts';

const FOT_SELL = 'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)';

describe('AUD-EXIT-047: the private sell miss alert repeats on every poll and says resubmit manually before the fallback', () => {
    it(
        "private-miss-alert-every-poll: three exits of one failure streak whose private sell misses each send the helper's miss alert, telling the operator to resubmit manually",
        { timeout: 180_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { node } = sc;
            const pos = await heldPosition(sc);
            node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            // The router refuses the public fallback's swap (its deadline is beyond the private sell's 60 s window).
            node.setRead(sc.dex.routerAddress, FOT_SELL, ({ args }) =>
                (args[4] as bigint) > BigInt(Math.floor(Date.now() / 1000) + 60) ? revertReason('UniswapV2: INSUFFICIENT_OUTPUT_AMOUNT') : '0x',
            );
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            for (let poll = 1; poll <= 3; poll++) {
                let result: boolean | 'threw' | undefined;
                sc.graph.exitEngine
                    .executeFullSell(sc.ctx, sc.dex, sc.token, null, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId }, `triage AUD-EXIT-047 poll ${poll}`)
                    .then(
                        (v) => (result = v),
                        () => (result = 'threw'),
                    );
                await driveChain(sc, { mode: 'miss', until: () => result !== undefined, what: `exit ${poll} returning` });
                expect(result).toBe(false);
            }
            // Preconditions: each exit's private escalation missed, and the three failed exits are one streak.
            expect(opEntries('exit.private.not-landed', fromLog).length).toBe(3);
            expect(exitStatusOf(sc, pos.tradeId)?.exit_failure_count).toBe(3);
            const texts = recordedAlerts()
                .slice(fromAlert)
                .map((a) => String(a.message));

            // closes-finding: AUD-EXIT-047
            fixedBug(ctx, 'AUD-EXIT-047', {
                claim: 'private-miss-alert-every-poll',
                correct: { privateMissAlerts: 1, resubmitManually: 0 },
                actual: {
                    privateMissAlerts: texts.filter((t) => /not included|exhausted/i.test(t)).length,
                    resubmitManually: texts.filter((t) => t.includes('resubmit manually')).length,
                },
            });
            // Every miss is still logged; the one alert names the fallback that follows.
            expect(opEntries('exit.private.missed', fromLog).map((e) => e.alerted)).toEqual([true, false, false]);
            expect(texts.find((t) => t.includes('private sell not included'))).toContain('public fallback sell');
        },
    );
});
