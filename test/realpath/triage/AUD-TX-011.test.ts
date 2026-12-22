// test/realpath/triage/AUD-TX-011.test.ts
// Phase 24 plan 24-05 Task 3 (R3, RED first; card OD-54 / D-04): AUD-TX-011, the passthrough strategy
// swallows every wait() error, so a repriced replacement of the bot's own swap (same transaction,
// higher fee, same nonce) that mined is read as someone else's transaction.
//
// The sites (re-read at HEAD): src/utils/mevStrategies/passthrough.ts sends the swap with
// wallet.sendTransaction and awaits tx.wait(3); its catch logs passthrough.wait.timeout for every
// error and reports nativeConfirmed false without reading err.code, err.reason or err.receipt.
// src/utils/mevStrategies/reconciliation.ts submitWithReconciliation then reconciles the ORIGINAL
// hash only: no receipt, the wallet nonce advanced, so landed-not-ours, and the buy handler fails
// the snipe clean (no trades row) although the wallet bought the tokens. ethers v6 throws
// TRANSACTION_REPLACED from wait() with reason "repriced" when the transaction that took the nonce
// has the same to, data and value (node_modules/ethers/lib.commonjs/providers/provider.js wait,
// checkReplacement), carrying the replacement hash and its receipt.
//
// Reachability: a repricing comes from outside the process (the operator's wallet "speed up", a
// second process, a script). The test signs it with the bot's own wallet key, as such a speed-up
// would, and gives it to the public pool; the fake node replaces the bot's pending transaction under
// geth's 10 percent rule and mines the replacement. AUD-BUY-016 (a base V2 buy cannot land) is why
// this runs on a base V3 launch: the passthrough route with a buy the bot really sends.
//
// Claim repriced-replacement-read-as-not-ours. Correct (D-04: wait() errors are classified, so a
// replacement receipt is used): the buy is recorded under the replacement's hash. Today: the snipe
// fails clean and no buy is recorded.
//
// Phase 24 plan 24-05 (OD-54, D-04): converted to fixedBug. passthrough.ts classifies the wait error
// (reconciliation.ts classifyWaitError): our own repriced replacement that mined with status 1 is our
// swap, landed under the replacement's hash, which the buy row stores.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Transaction } from 'ethers';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { listen, opEntries, opLogged, subscribedTo } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

/** The buy row of the scenario token, with the hash it was stored under. */
function buyRowWithHash(sc: Scenario): { id: number; status: string; tx_hash: string | null } | undefined {
    return sc.graph.db
        .prepare("SELECT id, status, tx_hash FROM trades WHERE token = ? AND chain = ? AND action = 'buy'")
        .get(sc.token.toLowerCase(), sc.chain) as { id: number; status: string; tx_hash: string | null } | undefined;
}

describe("AUD-TX-011: a repriced replacement of the bot's own swap is read as not ours", () => {
    it(
        'repriced-replacement-read-as-not-ours: a base V3 public buy sped up at the same nonce and mined is reported as a failed snipe instead of a landed buy',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'base', dexType: 'v3' });
            const { node } = sc;
            await listen(sc);
            await sc.fireNewPool();
            await stepUntilTrue(() => node.submitted.length === 1, { what: 'the bot sending its base V3 buy' });
            const original = must(node.submitted[0], 'original');
            expect(original.route).toBe('public');
            expect(original.tx.type).toBe(2);

            // The speed-up: the same swap (to, data, value, nonce, gas limit) signed by the bot's wallet
            // with both fee fields 20 percent higher, sent to the public pool.
            const o = original.tx;
            const raw = await sc.wallet.signTransaction({
                type: 2,
                chainId: o.chainId,
                nonce: o.nonce,
                to: must(o.to, 'o.to'),
                data: o.data,
                value: o.value,
                gasLimit: o.gasLimit,
                maxFeePerGas: (must(o.maxFeePerGas, 'o.maxFeePerGas') * 12n) / 10n,
                maxPriorityFeePerGas: (must(o.maxPriorityFeePerGas, 'o.maxPriorityFeePerGas') * 12n) / 10n,
            });
            const replacementHash = node.addForeignTransaction(raw);
            expect(Transaction.from(raw).nonce).toBe(o.nonce);
            expect(node.statusOf(original.hash)).toBe('replaced');

            // The replacement mines in the next block, then blocks follow every 2 s (the base block
            // time) until the bot has decided, within a bounded 120 s of fake time.
            await stepFor(2_000, 50);
            node.mine();
            expect(node.isMined(replacementHash)).toBe(true);
            expect(node.isMined(original.hash)).toBe(false);
            for (let i = 0; i < 60; i++) {
                if (buyRowWithHash(sc) !== undefined || opLogged('buy.snipe.fail-clean')) break;
                await stepFor(2_000, 50);
                node.mine({ include: [] });
            }
            const row = buyRowWithHash(sc);

            // closes-finding: AUD-TX-011
            fixedBug(ctx, 'AUD-TX-011', {
                claim: 'repriced-replacement-read-as-not-ours',
                correct: { buyRecorded: true, recordedHash: replacementHash },
                actual: { buyRecorded: row !== undefined, recordedHash: row?.tx_hash ?? null },
            });
            // Correct-behavior detail (each replaces a pin of the buggy shape): the wait error was
            // classified as our repriced swap landing under the replacement's hash (no swallowed
            // passthrough.wait.timeout); no landed-not-ours reconcile; no fail-clean; a pending buy row.
            const landed = opEntries('passthrough.wait.repriced-landed');
            expect(landed).toHaveLength(1);
            expect(must(landed[0], 'landed[0]').replacementHash).toBe(replacementHash);
            expect(must(landed[0], 'landed[0]').txHash).toBe(original.hash);
            expect(opLogged('passthrough.wait.timeout')).toBe(false);
            expect(opLogged('mev.reconcile.landed-not-ours')).toBe(false);
            expect(opLogged('buy.snipe.fail-clean')).toBe(false);
            expect(must(row, 'row').status).toBe('pending');
            // Settle: with a recorded buy the position is armed before teardown.
            if (row !== undefined)
                await stepUntilTrue(() => subscribedTo(sc, sc.pair), { what: 'the anti-rug arming of the bought position', maxSteps: 20_000 });
        },
    );
});
