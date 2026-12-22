// test/realpath/triage/AUD-TX-018.test.ts
// Phase 24 plan 24-03 Task 3 (R3, AC-16; card OD-55 / D-17): AUD-TX-018, a fee escalation does not
// guarantee a valid replacement bid: a retry at the same nonce can repeat the same bid or miss the
// node's replacement bump.
//
// The site (re-read at HEAD): src/utils/mevStrategies/reconciliation.ts submitWithReconciliation
// computes each attempt's priority fee as max(market rate, step x (attempt + 1)), clamped, with no
// reference to the bid the previous attempt submitted at the same nonce. A retry is a same-nonce
// replacement of that bid; geth (and BSC's and op-geth's pools) refuse a replacement unless the fee
// fields rise by at least 10 percent (txpool PriceBump 10; RESEARCH, go-ethereum #27616).
//
// Which route the claim applies to (plan: say so, keep the claim where it applies):
//   - bloXroute (BSC): bsc_private_tx hands the signed transaction to validators, whose pools apply
//     the replacement rule to a second transaction at one nonce. bloxroute.ts submits gasPrice =
//     market gasPrice + step x (attempt + 1), so the bump between attempts is step / (gasPrice +
//     step x attempt): under 10 percent whenever the market gas price is above about 9 steps (with
//     the default 1 gwei step, above 9 gwei, a BSC gas spike). THE CLAIM IS PROVEN HERE.
//   - Flashbots (ETH): each attempt is a new bundle, not a mempool replacement; builders weigh
//     bundles independently, so an equal bid is not invalid there (it is only pointless: with a
//     market tip above step x (attempt + 1) two attempts sign the same fee pair). Not claimed.
//   - passthrough (Base, Arbitrum): a retry at the same nonce would be a pool replacement too, but
//     the attempt's tx.wait(3) has no bound, so an attempt that never mines never reaches its retry
//     (the never-settling class AUD-TX-002 proves). Not claimed here.
//
// Proof on the real path: a real BSC V2 launch reaches the real listener and safety bank; the bot
// sends its buy through bloXroute at the scenario's market gas price of 10 gwei. Attempt 0 is not
// mined (no validator picked it up), so after the 45 s confirm window the escalation signs attempt
// 1 at the same nonce. Both signed transactions are decoded with real ethers from the bodies the
// relay received.
//
// Correct: the retry at the same nonce raises its fee by at least the 10 percent replacement bump
// (BSC is legacy: gasPrice is the one fee field). Today: 11 gwei then 12 gwei, a 9.09 percent bump,
// which a validator's pool refuses as "replacement transaction underpriced", so the escalation
// cannot replace attempt 0. Since plan 24-12 Task 6 (AUD-TX-016, OD-55, D-17) the tip schedule is
// BSC's own (BSC_PRIORITY_FEE_FLOOR_GWEI and BSC_PRIORITY_FEE_STEP_GWEI, 0.1 gwei each): 10.1 gwei
// then 10.2 gwei, a 0.99 percent bump, refused the same way.
//
// Plan 24-12 Task 7 fixed it (OD-55, D-17): every same-nonce retry of a public or relayed strategy is
// priced by ONE rule, replacementBid in src/utils/mevStrategies/reconciliation.ts: each fee field is
// max(market, previous x 1.125) rounded up (legacy: the one gasPrice; EIP-1559: maxFeePerGas and
// maxPriorityFeePerGas), capped by the leg's ceilings; a cap that leaves the bid under the bump signs
// nothing, logs mev.replacement.below-bump and alerts. The claim is converted to fixedBug (correct
// byte for byte); a second, plain case shows the ceiling refusal on the same BSC route.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Interface, Transaction } from 'ethers';
import type { TimelineEntry } from '../harness/capture.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue } from '../harness/world.ts';
import { listen, opEntries } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

const GWEI = 1_000_000_000n;
const MARKET_GAS_PRICE = 10n * GWEI;
const V2_BUY = new Interface([
    'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
]);

describe('AUD-TX-018: an escalation retry is not a valid replacement bid', () => {
    it(
        'retry-bid-not-valid-replacement: a bloXroute buy whose first attempt did not land retries at the same nonce with a fee under the 10 percent replacement bump',
        { timeout: 30_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'bsc', dexType: 'v2' });
            const { node } = sc;
            node.setFees({ gasPrice: MARKET_GAS_PRICE });
            await listen(sc);
            await sc.fireNewPair();
            const fromLog = recordedLogs().length;
            const relayed = (): string[] =>
                sc.timeline.entries
                    .filter((e: TimelineEntry) => e.kind === 'relay' && e.relay === 'bloxroute' && e.method === 'bsc_private_tx')
                    .map((e) => String(((e as { params?: { transaction?: string } }).params ?? {}).transaction))
                    .map((r) => (r.startsWith('0x') ? r : `0x${r}`));
            // Attempt 0 is never mined; the escalation's confirm window (45 s) runs out and it retries.
            await stepUntilTrue(() => relayed().length >= 2, { what: 'the escalation sending its second attempt', stepMs: 50, maxSteps: 4_000 });
            const attempts = relayed()
                .slice(0, 2)
                .map((r) => Transaction.from(r));
            const a0 = must(attempts[0], 'attempt 0');
            const a1 = must(attempts[1], 'attempt 1');
            // Setup facts: both are the bot's buy, at one nonce, on the legacy fee field.
            expect(a0.from).toBe(sc.wallet.address);
            expect(a1.from).toBe(sc.wallet.address);
            expect(a1.nonce).toBe(a0.nonce);
            // The same swap (router, amount, path, recipient); since plan 24-12 Task 9 (AUD-BUY-018, OD-32,
            // D-16) each attempt is rebuilt with its own fresh swap deadline, so only the deadline differs.
            expect(a1.to).toBe(a0.to);
            expect(a1.value).toBe(a0.value);
            const b0 = V2_BUY.decodeFunctionData('swapExactETHForTokens', a0.data);
            const b1 = V2_BUY.decodeFunctionData('swapExactETHForTokens', a1.data);
            expect([b1[0], b1[1], b1[2]]).toEqual([b0[0], b0[1], b0[2]]);
            expect(b1[3] as bigint).toBeGreaterThanOrEqual(b0[3] as bigint);
            expect([a0.type, a1.type]).toEqual([0, 0]);
            expect(opEntries('mev.reconcile.not-landed', fromLog).length).toBeGreaterThanOrEqual(1);

            // closes-finding: AUD-TX-018
            fixedBug(ctx, 'AUD-TX-018', {
                claim: 'retry-bid-not-valid-replacement',
                correct: { retryRaisesFeeByReplacementBump: true },
                // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
                actual: { retryRaisesFeeByReplacementBump: a1.gasPrice! * 100n >= a0.gasPrice! * 110n },
            });
            // Counterpart (old -> new, plan 24-12 Task 7): "the two bids one step apart on top of the market
            // price (10.1 then 10.2 gwei)" -> attempt 0 bids the market plus BSC's floor, and the retry at the
            // same nonce bids exactly 12.5% above it, rounded up (the replacementBid rule).
            expect(a0.gasPrice).toBe(MARKET_GAS_PRICE + GWEI / 10n);
            expect(a1.gasPrice).toBe((must(a0.gasPrice, 'a0.gasPrice') * 9n + 7n) / 8n);
            // Let the escalation end, so nothing is in flight at teardown: since AUD-BUY-018's fix (plan 24-12
            // Task 9) every attempt carries a fresh deadline, so the attempt budget ends it
            // (mev.escalation.budget-exhausted); before it, later attempts passed the swap's 60 s deadline and
            // the pre-submit simulation refused them.
            await stepUntilTrue(
                () =>
                    opEntries('bloxroute.simulate.revert', fromLog).length >= 1 ||
                    opEntries('mev.escalation.ceiling-hit', fromLog).length >= 1 ||
                    opEntries('mev.escalation.budget-exhausted', fromLog).length >= 1,
                { what: 'the escalation ending', stepMs: 50, maxSteps: 8_000 },
            );
        },
    );

    // Plain case (plan 24-12 Task 7, the legacy-chain ceiling refusal; its RED under a named mutation is
    // in the 24-12 SUMMARY). The BSC market gas price is 18 gwei under the 20 gwei routine ceiling
    // (BSC_MAX_GAS_PRICE_GWEI default): attempt 0 bids 18.1 gwei; the retry at the same nonce would need
    // 20.3625 gwei (12.5% more), above the ceiling, so it is refused below-bump: nothing more is signed or
    // relayed, mev.replacement.below-bump is logged naming the ceiling key, and the operator is alerted.
    it(
        'a bloXroute same-nonce retry that the 12.5% bump would lift above the leg ceiling is not sent: mev.replacement.below-bump, alerted, nothing more relayed',
        { timeout: 30_000 },
        async () => {
            const NEAR_CEILING = 18n * GWEI;
            const sc = await createScenario({ chain: 'bsc', dexType: 'v2' });
            const { node } = sc;
            node.setFees({ gasPrice: NEAR_CEILING });
            await listen(sc);
            await sc.fireNewPair();
            const fromLog = recordedLogs().length;
            const relayed = (): string[] =>
                sc.timeline.entries
                    .filter((e: TimelineEntry) => e.kind === 'relay' && e.relay === 'bloxroute' && e.method === 'bsc_private_tx')
                    .map((e) => String(((e as { params?: { transaction?: string } }).params ?? {}).transaction))
                    .map((r) => (r.startsWith('0x') ? r : `0x${r}`));
            await stepUntilTrue(() => opEntries('mev.replacement.below-bump', fromLog).length >= 1 || relayed().length >= 2, {
                what: 'the retry being priced',
                stepMs: 50,
                maxSteps: 4_000,
            });
            const refused = opEntries('mev.replacement.below-bump', fromLog);
            expect(refused).toHaveLength(1);
            expect(refused[0]).toEqual(expect.objectContaining({ field: 'gasPrice', knob: 'BSC_MAX_GAS_PRICE_GWEI', capWei: (20n * GWEI).toString() }));
            const a0 = Transaction.from(relayed()[0]);
            expect(a0.gasPrice).toBe(NEAR_CEILING + GWEI / 10n);
            expect(must(refused[0], 'refused[0]').neededWei).toBe(((must(a0.gasPrice, 'a0.gasPrice') * 9n + 7n) / 8n).toString());
            expect(relayed()).toHaveLength(1);
            // One alert names the refusal and the ceiling key; the escalation ended (5 s later nothing more
            // was relayed and no second alert came).
            await stepFor(5_000);
            expect(relayed()).toHaveLength(1);
            const belowBump = recordedAlerts().filter((a) => typeof a.message === 'string' && a.message.startsWith('MEV retry NOT SENT'));
            expect(belowBump).toHaveLength(1);
            expect(must(belowBump[0], 'belowBump[0]').message).toContain('BSC_MAX_GAS_PRICE_GWEI');
            expect(must(belowBump[0], 'belowBump[0]').message).toContain('may still land');
        },
    );
});
