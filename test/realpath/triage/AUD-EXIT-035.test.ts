// test/realpath/triage/AUD-EXIT-035.test.ts
// Phase 24 plan 24-27 Task 5 (AUD-EXIT-035, 24-REVIEW.md WR-10): the private sell attempts of an exit reuse one
// build, whose swap deadline is 60 s after that build, so the second routine attempt is already expired.
//
// The sites: src/exitEngine.ts buildV2SellTx / buildV3SellTx sign deadline = now + SELL_TX_DEADLINE_SEC (60);
// src/utils/txManager.ts sendTxWithRetry calls the builder once and gives the strategy `rebuild` only for a buy
// (AUD-BUY-018), so every later attempt of a sell escalation signs the first build. A missed first attempt takes
// about a minute (its target blocks and the confirm window), so attempt 2 of a routine private sell
// (MEV_SELL_FALLBACK_ATTEMPTS=2 in test/.env.test) goes out with its deadline gone, or is refused by the relay's
// simulation; it can never land, and the exit spends a minute of a falling stop-loss on it.
//
// Proof on the real path, claim second-private-attempt-expired: a real ETH V2 position, bought and armed by the
// running bot, its router allowance in place. A routine stop-loss exit (executeFullSell) runs; every private
// bundle misses its blocks; the public fallback is mined. The two private sell attempts are decoded from what
// the node received. Correct: the escalation signs and sends its second attempt, whose deadline is a full
// window (60 s, within one second of rounding) after its own send time, and the relay simulation refuses
// nothing.
//
// Converted to fixedBug with the fix: src/utils/txManager.ts sendTxWithRetry hands every send's builder to the
// strategy (BroadcastHandle.rebuild), so each later attempt of a sell escalation signs a fresh build (its own
// swap deadline; the floor is the builder's, unchanged).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256, Transaction } from 'ethers';
import { encodeResult } from '../harness/chain.ts';
import type { TimelineEntry } from '../harness/capture.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario } from '../harness/world.ts';
import { driveChain, heldPosition, sellsSince } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { opEntries, V2_ROUTER } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

/** The private sell's swap deadline window (src/exitEngine.ts SELL_TX_DEADLINE_SEC). */
const WINDOW_SEC = 60n;
const SELL = 'swapExactTokensForETHSupportingFeeOnTransferTokens';

describe('AUD-EXIT-035: the second private sell attempt of a routine exit reuses the first build and its expired deadline', () => {
    it(
        'second-private-attempt-expired: a routine exit whose first private attempt misses signs its second attempt with a deadline already gone, or the relay refuses it',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { node } = sc;
            const pos = await heldPosition(sc);
            node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const fromSubmit = node.submitted.length;
            const fromLog = recordedLogs().length;
            let result: boolean | 'threw' | undefined;
            sc.graph.exitEngine
                .executeFullSell(sc.ctx, sc.dex, sc.token, null, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId }, 'triage AUD-EXIT-035')
                .then(
                    (v) => (result = v),
                    () => (result = 'threw'),
                );
            await driveChain(sc, { mode: 'miss', until: () => result !== undefined, what: 'the exit returning' });

            // Precondition: the exit sold through its public fallback after the private leg missed.
            expect(result).toBe(true);
            const privateSells = sellsSince(sc, fromSubmit).filter((s) => s.route === 'bundle');
            expect(privateSells.length).toBeGreaterThanOrEqual(1);
            const deadlineOf = (raw: string): bigint => V2_ROUTER.decodeFunctionData(SELL, Transaction.from(raw).data)[4] as bigint;
            const sentSecOf = (hash: string): bigint => {
                const at = must(
                    sc.timeline.entries.find((e: TimelineEntry) => e.kind === 'submit' && (e as { hash?: string }).hash === hash),
                    "sc.timeline.entries.find((e: TimelineEntry) => e.kind === 'submit' && (e as { hash?: string }).hash === hash)",
                ).at;
                return BigInt(Math.floor(at / 1000));
            };
            const second = must(privateSells[1], 'second');

            // closes-finding: AUD-EXIT-035
            fixedBug(ctx, 'AUD-EXIT-035', {
                claim: 'second-private-attempt-expired',
                correct: { secondAttemptSent: true, secondDeadlineFullWindowAhead: true, simulateRefusals: 0 },
                actual: {
                    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
                    secondAttemptSent: second !== undefined,
                    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
                    secondDeadlineFullWindowAhead: second !== undefined && deadlineOf(second.raw) - sentSecOf(second.hash) >= WINDOW_SEC - 1n,
                    simulateRefusals: opEntries('flashbots.simulate.revert', fromLog).length,
                },
            });
            // The rebuilt attempt changed only its deadline: the same router, amount, floor and path as attempt 1.
            const args = privateSells.map((s) => V2_ROUTER.decodeFunctionData(SELL, Transaction.from(s.raw).data));
            expect(must(args[1], 'args[1]')[0]).toBe(must(args[0], 'args[0]')[0]);
            expect(must(args[1], 'args[1]')[1]).toBe(must(args[0], 'args[0]')[1]);
            expect(must(args[1], 'args[1]')[2]).toEqual(must(args[0], 'args[0]')[2]);
            expect(deadlineOf(second.raw) > deadlineOf(must(privateSells[0], 'privateSells[0]').raw)).toBe(true);
        },
    );
});
