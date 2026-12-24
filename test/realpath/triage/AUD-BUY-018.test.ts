// test/realpath/triage/AUD-BUY-018.test.ts
// Phase 24 plan 24-12 Task 9 (card OD-32, ruling D-16): AUD-BUY-018, a snipe's swap deadline is fixed
// once and the transaction is built once, so every later escalation attempt reuses it.
//
// The sites (re-read at HEAD): src/bot.ts executeBuy computes deadline = now + 60 s once, before the
// quote, the pause checks and the gates, and its builder encodes it; src/utils/txManager.ts
// sendTxWithRetry calls the builder ONCE and hands the same transaction to every attempt of the
// strategy's escalation (submitWithReconciliation). An attempt that misses waits out the 45 s confirm
// window before the next one, so the second attempt goes out with seconds of its deadline left
// and a third or fourth one after it has passed (the swap then reverts in simulation).
//
// Proof on the real path: a real ETH V2 launch reaches the real listener and safety bank; the bot
// sends its buy through the Flashbots strategy. Attempt 0's bundle is never included: each target
// block arrives 2 s after the bundle was first sent and holds none of the wallet's bundles (as
// AUD-TX-029.test.ts does for a sell), so attempt 0 ends early enough in its 60 s deadline for the
// escalation to sign attempt 1 (with a block 12 s after the bundle, attempt 0 ends after about 60 s
// and today's attempt 1 is refused by the relay's simulation as expired, nothing sent). Both signed
// transactions are decoded with real ethers from what the node received.
//
// Correct: attempt 1's calldata carries its own deadline, later than attempt 0's and a full window
// (60 s, within one second of rounding) ahead of attempt 1's own send time. Today: the same deadline.
//
// Plan 24-12 Task 9 fixed it (OD-32, D-16): sendTxWithRetry hands a buy's own builder to the strategy
// (BroadcastHandle.rebuild), and every attempt after the first signs a fresh build
// (reconciliation.ts attemptRequest: only the calldata changes, a changed target or value refuses);
// the snipe and deliberate-private builders take now + 60 s at each build and move the intent's and
// the reorg repair's validity window to it. The claim is converted to fixedBug.
//
// Hold points (AUD-TX-028): nothing here holds a call. Only the harness mocks are in use.

import { describe, expect, it } from 'vitest';
import { Interface, Transaction } from 'ethers';
import type { TimelineEntry } from '../harness/capture.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, type Scenario } from '../harness/world.ts';
import { listen, opEntries } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

/** The snipe's swap deadline window (src/bot.ts, now + 60 s). */
const WINDOW_SEC = 60n;
const V2_BUY = new Interface([
    'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
]);

/**
 * Step the fake clock stepMs (default 50 ms) at a time until `until()` holds. Each of the wallet's bundle transactions
 * gets its first block 2 s after it was first seen, then one every 12 s (its later target blocks), none
 * of which holds it (the AUD-TX-029.test.ts driver, for a buy).
 */
async function missBundlesEarly(sc: Scenario, until: () => boolean, what: string, maxVirtualMs = 200_000, stepMs = 50): Promise<void> {
    const wallet = sc.wallet.address.toLowerCase();
    const seen = new Map<string, number>();
    const end = Date.now() + maxVirtualMs;
    while (!until()) {
        if (Date.now() >= end) throw new Error(`missBundlesEarly: ${what} did not happen within ${maxVirtualMs} virtual ms`);
        await stepFor(stepMs);
        const bundled = sc.node.submitted.filter((s) => s.route === 'bundle' && s.status === 'accepted' && (s.tx.from ?? '').toLowerCase() === wallet);
        for (const s of bundled) if (!seen.has(s.hash)) seen.set(s.hash, Date.now());
        const due = bundled.filter((s) => Date.now() - must(seen.get(s.hash), 'seen.get(s.hash)') >= 2_000);
        if (due.length === 0) continue;
        sc.node.mine({ include: [] });
        for (const s of due) seen.set(s.hash, Date.now() + 12_000 - 2_000);
    }
}

// Timing: the fixed escalation runs all four attempts (about 50 s of fake time each) before it ends;
// measured 12.8 s alone (Node 22.16.0), so the test has its own 60 s limit.
describe("AUD-BUY-018: later escalation attempts of a snipe reuse the first attempt's deadline (OD-32, D-16)", () => {
    it(
        'stale-deadline-reused: a Flashbots buy whose first attempt misses signs its second attempt with the same swap deadline, seconds from expiry',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { node } = sc;
            await listen(sc);
            await sc.fireNewPair();
            const fromLog = recordedLogs().length;
            const buys = () => node.submitted.filter((s) => s.route === 'bundle');
            // Attempt 0 is never included; the escalation's confirm window runs out and it retries.
            await missBundlesEarly(
                sc,
                () => buys().length >= 2 || opEntries('flashbots.simulate.revert', fromLog).length >= 1,
                'the escalation sending its second attempt',
            );
            expect(opEntries('flashbots.simulate.revert', fromLog)).toEqual([]);
            const firstTwo = buys().slice(0, 2);
            const s0 = must(firstTwo[0], 'the first buy send');
            const s1 = must(firstTwo[1], 'the second buy send');
            const [t0, t1] = [Transaction.from(s0.raw), Transaction.from(s1.raw)];
            // Setup facts: both are the bot's V2 buy of this token, at one nonce.
            expect(t0.from).toBe(sc.wallet.address);
            expect(t1.nonce).toBe(t0.nonce);
            const deadlineOf = (t: Transaction): bigint => V2_BUY.decodeFunctionData('swapExactETHForTokens', t.data)[3] as bigint;
            expect((V2_BUY.decodeFunctionData('swapExactETHForTokens', t1.data)[1] as string[]).map((a) => a.toLowerCase())).toEqual([
                sc.weth.toLowerCase(),
                sc.token.toLowerCase(),
            ]);
            expect(opEntries('mev.reconcile.not-landed', fromLog).length).toBeGreaterThanOrEqual(1);
            const [d0, d1] = [deadlineOf(t0), deadlineOf(t1)];
            const sentAt1 = must(
                sc.timeline.entries.find((e: TimelineEntry) => e.kind === 'submit' && (e as { hash?: string }).hash === s1.hash),
                "sc.timeline.entries.find((e: TimelineEntry) => e.kind === 'submit' && (e as { hash?: string }).hash === s1.hash)",
            ).at;
            const sentSec1 = BigInt(Math.floor(sentAt1 / 1000));

            // closes-finding: AUD-BUY-018
            fixedBug(ctx, 'AUD-BUY-018', {
                claim: 'stale-deadline-reused',
                correct: { secondDeadlineLater: true, secondDeadlineFullWindowAhead: true },
                actual: { secondDeadlineLater: d1 > d0, secondDeadlineFullWindowAhead: d1 - sentSec1 >= WINDOW_SEC - 1n },
            });
            // Counterparts (old -> new, plan 24-12 Task 9): "the one deadline, seconds from expiry" -> the
            // second attempt's deadline is its own build time + 60 s, and only its calldata changed: the
            // same router, value, path and minimum output as attempt 0.
            expect(d1 - sentSec1 <= WINDOW_SEC).toBe(true);
            expect(t1.to).toBe(t0.to);
            expect(t1.value).toBe(t0.value);
            const args0 = V2_BUY.decodeFunctionData('swapExactETHForTokens', t0.data);
            const args1 = V2_BUY.decodeFunctionData('swapExactETHForTokens', t1.data);
            expect(args1[0]).toBe(args0[0]);
            expect(args1[2]).toBe(args0[2]);
            // Let the escalation end (its later attempts pass the deadline and the pre-submit simulation
            // refuses them, or the budget runs out), so nothing is in flight at teardown.
            await missBundlesEarly(
                sc,
                () =>
                    opEntries('flashbots.simulate.revert', fromLog).length >= 1 ||
                    opEntries('mev.escalation.ceiling-hit', fromLog).length >= 1 ||
                    opEntries('mev.escalation.budget-exhausted', fromLog).length >= 1,
                'the escalation ending',
                400_000,
                250,
            );
        },
    );
});
