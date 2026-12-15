// test/realpath/triage/AUD-BUY-053.test.ts
// Phase 24 plan 24-25 Task 2 (D-120): AUD-BUY-053 (24-REVIEW.md WR-08).
//
// The finding: the exported src/bot.ts submitBuyTx still has an intent-less signing branch. Called with
// no intent it signs a buy under the wallet lock with only the Stop/pause check: no D-12 write-ahead
// intent row (a crash leaves no record of the signed buy), no in-lock held-token re-check and no in-lock
// risk re-check. No production caller uses it, but the function is exported, and D-ROLLBACK says no
// second signing path stays.
//
// How (on the real mechanism): the graph's own submitBuyTx on the ETH harness chain (Flashbots) with a
// transaction builder and no intent; the chain is driven so a bundle lands.
//   Correct:  the call throws, nothing is sent and no buy intent is written.
//   Observed: the buy is sent and lands, with no buy intent row.
//
// Fixed (plan 24-25 Task 2): the intent is required, the branch deleted, and a call without one throws
// before the wallet lock is taken. The claim is fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, it } from 'vitest';
import { parseEther } from 'ethers';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario } from '../harness/world.ts';
import { driveChain } from './fixtures/AUD-API-001-dashboard-sell.ts';

const DEAD = '0x000000000000000000000000000000000000dead';

describe('AUD-BUY-053: the exported submitBuyTx signs a buy with no intent row', () => {
    it('intent-less-buy-signed: submitBuyTx called with no intent signs and sends a buy and writes no buy intent', { timeout: 60_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        let outcome: 'returned' | 'threw' | undefined;
        (sc.graph.bot.submitBuyTx as (...a: unknown[]) => Promise<string>)(sc.ctx, async () => ({
            to: DEAD,
            value: parseEther('0.01'),
            data: '0x',
            gasLimit: 100_000n,
        })).then(
            () => (outcome = 'returned'),
            () => (outcome = 'threw'),
        );
        await driveChain(sc, { mode: 'land', until: () => outcome !== undefined, what: 'the intent-less submitBuyTx call settling', maxVirtualMs: 120_000 });
        const wallet = sc.wallet.address.toLowerCase();
        const sends = sc.node.submitted.filter((s) => (s.tx.from ?? '').toLowerCase() === wallet).length;
        const intents = (sc.graph.db.prepare('SELECT COUNT(*) AS n FROM buy_intents').get() as { n: number }).n;
        // closes-finding: AUD-BUY-053
        fixedBug(ctx, 'AUD-BUY-053', {
            claim: 'intent-less-buy-signed',
            correct: { outcome: 'threw', sends: 0, intents: 0 },
            actual: { outcome, sends, intents },
        });
    });
});
