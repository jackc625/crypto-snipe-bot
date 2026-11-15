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
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Transaction } from 'ethers';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world';
import { listen, opEntries, opLogged, subscribedTo } from './fixtures/AUD-EXIT-002-position';

/** The buy row of the scenario token, with the hash it was stored under. */
function buyRowWithHash(sc: Scenario): { id: number; status: string; tx_hash: string | null } | undefined {
    return sc.graph.db.prepare("SELECT id, status, tx_hash FROM trades WHERE token = ? AND chain = ? AND action = 'buy'").get(sc.token.toLowerCase(), sc.chain) as
        | { id: number; status: string; tx_hash: string | null }
        | undefined;
}

describe('AUD-TX-011: a repriced replacement of the bot\'s own swap is read as not ours', () => {
    it('repriced-replacement-read-as-not-ours: a base V3 public buy sped up at the same nonce and mined is reported as a failed snipe instead of a landed buy', { timeout: 60_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'base', dexType: 'v3' });
        const { node } = sc;
        await listen(sc);
        await sc.fireNewPool();
        await stepUntilTrue(() => node.submitted.length === 1, { what: 'the bot sending its base V3 buy' });
        const original = node.submitted[0];
        expect(original.route).toBe('public');
        expect(original.tx.type).toBe(2);

        // The speed-up: the same swap (to, data, value, nonce, gas limit) signed by the bot's wallet
        // with both fee fields 20 percent higher, sent to the public pool.
        const o = original.tx;
        const raw = await sc.wallet.signTransaction({
            type: 2,
            chainId: o.chainId,
            nonce: o.nonce,
            to: o.to!,
            data: o.data,
            value: o.value,
            gasLimit: o.gasLimit,
            maxFeePerGas: (o.maxFeePerGas! * 12n) / 10n,
            maxPriorityFeePerGas: (o.maxPriorityFeePerGas! * 12n) / 10n,
        });
        const replacementHash = node.addForeignTransaction(raw);
        expect(Transaction.from(raw).nonce).toBe(o.nonce);
        expect(node.statusOf(original.hash)).toBe('replaced');

        // The replacement mines in the next block, then blocks follow every 2 s (the base block
        // time) until the bot has decided, within a bounded 120 s of fake time.
        await stepFor(2_000, 50);
        const replacementBlock = node.mine();
        expect(node.isMined(replacementHash)).toBe(true);
        expect(node.isMined(original.hash)).toBe(false);
        for (let i = 0; i < 60; i++) {
            if (buyRowWithHash(sc) !== undefined || opLogged('buy.snipe.fail-clean')) break;
            await stepFor(2_000, 50);
            node.mine({ include: [] });
        }
        const row = buyRowWithHash(sc);

        knownBug(ctx, 'AUD-TX-011', {
            claim: 'repriced-replacement-read-as-not-ours',
            correct: { buyRecorded: true, recordedHash: replacementHash },
            observed: { buyRecorded: false, recordedHash: null },
            actual: { buyRecorded: row !== undefined, recordedHash: row?.tx_hash ?? null },
            expectedPlain: 'A speed-up of the bot\'s own swap that mined (same transaction, higher fee, same nonce) is reported as the bot\'s landed buy, recorded under the replacement\'s hash, and the position is armed.',
            actualPlain: 'The bot read the replacement as someone else\'s transaction: its wait error was swallowed, the original hash had no receipt and the nonce had moved, so the snipe failed clean and no buy was recorded although the wallet holds the tokens.',
        });
        // Bug detail, after the marker: the wait error was the ethers TRANSACTION_REPLACED repriced
        // error naming the replacement; the reconcile called it landed-not-ours; the snipe failed clean.
        const waitErr = opEntries('passthrough.wait.timeout')[0]?.err as { code?: string; reason?: string; hash?: string } | undefined;
        expect(waitErr?.code).toBe('TRANSACTION_REPLACED');
        expect(waitErr?.reason).toBe('repriced');
        expect(waitErr?.hash).toBe(replacementHash);
        expect(opLogged('mev.reconcile.landed-not-ours')).toBe(true);
        expect(opLogged('buy.snipe.fail-clean')).toBe(true);
        expect(row).toBeUndefined();
        // Settle: with a recorded buy the position is armed before teardown.
        if (row !== undefined) await stepUntilTrue(() => subscribedTo(sc, sc.pair), { what: 'the anti-rug arming of the bought position', maxSteps: 20_000 });
    });
});
