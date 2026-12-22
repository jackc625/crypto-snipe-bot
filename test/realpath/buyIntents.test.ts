// test/realpath/buyIntents.test.ts
// Phase 24 plan 24-10 Task 2 (D-12, OD-18, OD-27; schema version 12): a plain correct-behavior test
// of the write-ahead buy intent statements in src/utils/db.ts (insertBuyIntent, appendIntentHash,
// resolveBuyIntent, selectUnresolvedIntents, getBuyIntent), on the bot's own database connection as
// the real-path harness builds it (real migrations on a real temp database file). The statements
// have no caller in this commit; the buy handlers, the boot reconciliation and the risk gate use
// them from the plan's later tasks.
//
// What is asserted:
//   - an insert is 'claimed', stores the token, wallet and pair lowercased, '[]' hashes and the
//     claim's head block;
//   - each appended hash moves 'claimed' to 'signed', records its nonce, and the window columns hold
//     the latest lastTargetBlock / deadlineTs over the non-takeover hashes (a takeover hash extends
//     no window, D-57);
//   - resolveBuyIntent moves an unresolved intent to a terminal state once (a second resolution
//     changes nothing), and a hash is never appended to a resolved intent;
//   - selectUnresolvedIntents returns exactly the intents in 'claimed', 'signed' and
//     'held-receipt-pending', oldest first.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { createScenario, createTempDbFile, type Scenario } from './harness/world.ts';
import { must } from '../helpers/must.ts';

const H = (n: number): string => `0x${n.toString(16).padStart(64, '0')}`;

async function scenario(): Promise<Scenario> {
    return createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
}

function insert(sc: Scenario, token: string, createdBlock = 100): number {
    const r = sc.graph.dbModule.insertBuyIntent.run({
        chain: 'eth',
        token,
        wallet: sc.wallet.address,
        source: 'snipe-v2',
        poolType: 'v2',
        dexName: 'uniswap-v2',
        feeTier: null,
        pairOrPool: '0xAbCdEf0000000000000000000000000000000001',
        amountInWei: '10000000000000000',
        createdBlock,
        createdTs: 1700000000,
    });
    return Number(r.lastInsertRowid);
}

describe('buy intent statements (plan 24-10 Task 2, D-12, schema version 12)', () => {
    it('an insert is claimed with lowercased addresses, no hashes and the claim head; appended hashes sign it and widen its window, a takeover hash does not', async () => {
        const sc = await scenario();
        const m = sc.graph.dbModule;
        const id = insert(sc, '0xDeAdBeEf00000000000000000000000000000002', 1234);
        const row = m.getBuyIntent.get(id);
        expect(row).toMatchObject({
            id,
            chain: 'eth',
            token: '0xdeadbeef00000000000000000000000000000002',
            wallet: sc.wallet.address.toLowerCase(),
            source: 'snipe-v2',
            pool_type: 'v2',
            pair_or_pool: '0xabcdef0000000000000000000000000000000001',
            amount_in_wei: '10000000000000000',
            nonce: null,
            signed_hashes: '[]',
            state: 'claimed',
            resolution_reason: null,
            trade_id: null,
            created_block: 1234,
            valid_until_block: null,
            valid_until_ts: null,
            created_ts: 1700000000,
            resolved_ts: null,
        });

        m.appendIntentHash.run(id, { hash: H(1), nonce: 5, lastTargetBlock: 1237 });
        expect(m.getBuyIntent.get(id)).toMatchObject({ state: 'signed', nonce: 5, valid_until_block: 1237, valid_until_ts: null });
        m.appendIntentHash.run(id, { hash: H(2), nonce: 5, lastTargetBlock: 1240 });
        m.appendIntentHash.run(id, { hash: H(3), nonce: 5, deadlineTs: 1700000600 });
        // A takeover hash (D-57) records the hash but extends no window.
        m.appendIntentHash.run(id, { hash: H(4), nonce: 5, lastTargetBlock: 9999, deadlineTs: 1800000000, takeover: { by: 'antirug-sell' } });
        const after = must(m.getBuyIntent.get(id), 'm.getBuyIntent.get(id)');
        expect(after).toMatchObject({ state: 'signed', nonce: 5, valid_until_block: 1240, valid_until_ts: 1700000600 });
        expect(m.parseIntentHashes(after)).toEqual([
            { hash: H(1), nonce: 5, lastTargetBlock: 1237 },
            { hash: H(2), nonce: 5, lastTargetBlock: 1240 },
            { hash: H(3), nonce: 5, deadlineTs: 1700000600 },
            { hash: H(4), nonce: 5, lastTargetBlock: 9999, deadlineTs: 1800000000, takeover: { by: 'antirug-sell' } },
        ]);
    });

    it('a resolution is terminal and happens once; no hash is appended to a resolved or missing intent; unresolved means claimed, signed or held-receipt-pending', async () => {
        const sc = await scenario();
        const m = sc.graph.dbModule;
        const claimed = insert(sc, '0x1000000000000000000000000000000000000001');
        const signed = insert(sc, '0x1000000000000000000000000000000000000002');
        m.appendIntentHash.run(signed, { hash: H(10), nonce: 1, lastTargetBlock: 110 });
        const held = insert(sc, '0x1000000000000000000000000000000000000003');
        m.appendIntentHash.run(held, { hash: H(11), nonce: 2, lastTargetBlock: 111 });
        sc.graph.db.prepare("UPDATE buy_intents SET state = 'held-receipt-pending' WHERE id = ?").run(held);
        // A held-receipt-pending intent keeps its state when another hash is recorded.
        m.appendIntentHash.run(held, { hash: H(12), nonce: 2, lastTargetBlock: 112 });
        expect(m.getBuyIntent.get(held)).toMatchObject({ state: 'held-receipt-pending', valid_until_block: 112 });
        const resolved = insert(sc, '0x1000000000000000000000000000000000000004');

        expect(m.resolveBuyIntent.run({ id: resolved, state: 'not-landed', reason: 'refused-before-sign: test', resolvedTs: 1700000100 }).changes).toBe(1);
        expect(m.getBuyIntent.get(resolved)).toMatchObject({
            state: 'not-landed',
            resolution_reason: 'refused-before-sign: test',
            resolved_ts: 1700000100,
            trade_id: null,
        });
        // Terminal: a second resolution changes nothing.
        expect(m.resolveBuyIntent.run({ id: resolved, state: 'landed', reason: 'late', tradeId: null }).changes).toBe(0);
        expect(m.getBuyIntent.get(resolved)).toMatchObject({ state: 'not-landed', resolution_reason: 'refused-before-sign: test' });
        expect(() => m.appendIntentHash.run(resolved, { hash: H(13), nonce: 3 })).toThrow(/already resolved \(not-landed\)/);
        expect(() => m.appendIntentHash.run(999999, { hash: H(14), nonce: 3 })).toThrow(/no buy intent 999999/);

        expect(m.selectUnresolvedIntents.all().map((r) => [r.id, r.state])).toEqual([
            [claimed, 'claimed'],
            [signed, 'signed'],
            [held, 'held-receipt-pending'],
        ]);
        expect([...m.UNRESOLVED_INTENT_STATES]).toEqual(['claimed', 'signed', 'held-receipt-pending']);
    });
});
