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
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Transaction } from 'ethers';
import type { TimelineEntry } from '../harness/capture';
import { recordedLogs } from '../harness/capture';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepUntilTrue } from '../harness/world';
import { listen, opEntries } from './fixtures/AUD-EXIT-002-position';

const GWEI = 1_000_000_000n;
const MARKET_GAS_PRICE = 10n * GWEI;

describe('AUD-TX-018: an escalation retry is not a valid replacement bid', () => {
    it('retry-bid-not-valid-replacement: a bloXroute buy whose first attempt did not land retries at the same nonce with a fee under the 10 percent replacement bump', { timeout: 30_000 }, async (ctx) => {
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
        const [a0, a1] = relayed().slice(0, 2).map((r) => Transaction.from(r));
        // Setup facts: both are the bot's buy, at one nonce, on the legacy fee field.
        expect(a0.from).toBe(sc.wallet.address);
        expect(a1.from).toBe(sc.wallet.address);
        expect(a1.nonce).toBe(a0.nonce);
        expect(a1.data).toBe(a0.data);
        expect([a0.type, a1.type]).toEqual([0, 0]);
        expect(opEntries('mev.reconcile.not-landed', fromLog).length).toBeGreaterThanOrEqual(1);

        knownBug(ctx, 'AUD-TX-018', {
            claim: 'retry-bid-not-valid-replacement',
            correct: { retryRaisesFeeByReplacementBump: true },
            observed: { retryRaisesFeeByReplacementBump: false },
            actual: { retryRaisesFeeByReplacementBump: a1.gasPrice! * 100n >= a0.gasPrice! * 110n },
            expectedPlain: 'Each retry of a private transaction at the same nonce raises its fee by at least the 10 percent a node needs to accept a replacement, so the higher bid can actually replace the stuck one.',
            actualPlain: 'With the BSC market gas price at 10 gwei the bloXroute buy retried at the same nonce at 10.2 gwei after 10.1 gwei, a 0.99 percent bump that a validator pool refuses as an underpriced replacement.',
        });
        // Bug detail, after the marker: the two bids, one step apart on top of the market price (BSC's
        // own floor and step since AUD-TX-016's fix, 0.1 gwei each; before it, the 1 gwei global step).
        expect([a0.gasPrice, a1.gasPrice]).toEqual([MARKET_GAS_PRICE + GWEI / 10n, MARKET_GAS_PRICE + (2n * GWEI) / 10n]);
        // Let the escalation end (its later attempts pass the swap's 60 s deadline and the
        // pre-submit simulation refuses them), so nothing is in flight at teardown.
        await stepUntilTrue(() => opEntries('bloxroute.simulate.revert', fromLog).length >= 1 || opEntries('mev.escalation.ceiling-hit', fromLog).length >= 1, { what: 'the escalation ending', stepMs: 50, maxSteps: 8_000 });
    });
});
