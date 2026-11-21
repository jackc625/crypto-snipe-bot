// test/realpath/triage/AUD-DB-032.test.ts
// Phase 24 plan 24-23 Task 5 (card OD-58, D-120): AUD-DB-032 (24-REVIEW.md WR-33, S2).
//
// The finding: src/riskManager.ts openPositionExposures subtracts positionCostShares' charges from a
// pending position's cost to get the cost still deployed. positionCostShares charges the WHOLE
// remaining cost to a sell-side row when the position's token total is unknown (NULL or 0
// position_token_units: a version 11 backfill that found no exit_state row and no sells) or when the
// row's sold units are unknown (NULL amount_in). That is fail closed for the daily loss (the loss
// counts early), but for exposure it reads the position as gone: after its first partial sell the
// position counts 0 deployed while the wallet still holds most of it, so MAX_TOTAL_EXPOSURE and the
// per-chain MAX_CAPITAL cap under-count.
//
// How: a real scenario database (createScenario, the bot's own schema and connection) and the real
// insertTrade, then the bot's own reader, the risk manager's exposureWeiByChain (the one canSnipe
// uses). Two pending positions, each a 0.01 native buy (1e16 wei) with one linked partial sell:
//   - eth: the buy has NULL position_token_units (the reviewer's case); its partial sold 1e18 units.
//   - base: the buy's total is known (1e21 units, set as the exit_state seed sets it); its partial
//     sell row has NULL amount_in (sold units unknown), the second unknown the task's fix names.
//   Correct:  each chain still counts the whole 1e16 deployed (the share sold cannot be computed).
//   Observed: each reads 0.
//
// Nothing here touches the network or data/. Only the harness mocks are in use (harness/setup.ts);
// nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { parseEther } from 'ethers';
import { labelAddress } from '../harness/chain';
import { knownBug } from '../harness/knownBug';
import { createScenario, type Scenario } from '../harness/world';
import { graphRisk } from './fixtures/AUD-DB-002-risk';

const COST = parseEther('0.01');

/** A pending buy row as the V2 snipe handler writes it, then its one linked partial sell. */
function pendingPositionWithPartial(sc: Scenario, opts: { chain: string; label: string; hashByte: string; totalUnits: bigint | null; soldUnits: bigint | null }): number {
    const token = labelAddress(`realpath.plan-24-23.${opts.label}`).toLowerCase();
    const now = Math.floor(Date.now() / 1000);
    const buyId = Number(
        sc.graph.dbModule.insertTrade.run({
            token,
            chain: opts.chain,
            action: 'buy',
            txHash: `0x${opts.hashByte.repeat(32)}`,
            block: null,
            timestamp: now,
            amountIn: COST.toString(),
            amountOut: null,
            gasCost: null,
            priceAtAction: null,
            status: 'pending',
            poolType: 'v2',
            feeTier: null,
            dexName: sc.dex.name,
        }).lastInsertRowid,
    );
    if (opts.totalUnits !== null) sc.graph.db.prepare("UPDATE trades SET position_token_units = ? WHERE id = ? AND action = 'buy'").run(opts.totalUnits.toString(), buyId);
    sc.graph.dbModule.insertTrade.run({
        token,
        chain: opts.chain,
        action: 'partial_sell',
        txHash: `0x${opts.hashByte.repeat(31)}aa`,
        block: null,
        timestamp: now,
        amountIn: opts.soldUnits === null ? null : opts.soldUnits.toString(),
        amountOut: parseEther('0.002').toString(),
        gasCost: '0',
        priceAtAction: null,
        status: 'sold',
        poolType: 'v2',
        feeTier: null,
        dexName: sc.dex.name,
        buyTradeId: buyId,
    });
    return buyId;
}

describe('AUD-DB-032: a pending position with an unknown token total reads as zero exposure', () => {
    it('a partially sold position whose sold share cannot be computed keeps its whole cost deployed', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const ethBuy = pendingPositionWithPartial(sc, { chain: 'eth', label: 'unknown-total', hashByte: 'd1', totalUnits: null, soldUnits: 10n ** 18n });
        const baseBuy = pendingPositionWithPartial(sc, { chain: 'base', label: 'unknown-sold-units', hashByte: 'd2', totalUnits: 10n ** 21n, soldUnits: null });
        // Setup facts, true under the bug and every fix: both buys are pending at 1e16 wei, the eth
        // buy's total is NULL, and each has exactly one linked partial sell.
        const rows = sc.graph.db.prepare('SELECT id, action, status, amount_in, position_token_units, buy_trade_id FROM trades ORDER BY id').all() as Array<{ id: number; action: string; status: string; amount_in: string | null; position_token_units: string | null; buy_trade_id: number | null }>;
        expect(rows.filter((r) => r.action === 'buy').map((r) => [r.id, r.status, r.amount_in, r.position_token_units])).toEqual([
            [ethBuy, 'pending', COST.toString(), null],
            [baseBuy, 'pending', COST.toString(), (10n ** 21n).toString()],
        ]);
        expect(rows.filter((r) => r.action === 'partial_sell').map((r) => r.buy_trade_id)).toEqual([ethBuy, baseBuy]);
        const exposure = (await graphRisk()).exposureWeiByChain();
        knownBug(ctx, 'AUD-DB-032', {
            claim: 'unknown-total-reads-zero-exposure',
            correct: { eth: COST.toString(), base: COST.toString() },
            observed: { eth: '0', base: '0' },
            actual: { eth: String(exposure.eth ?? 'absent'), base: String(exposure.base ?? 'absent') },
            expectedPlain: 'A pending 0.01 position with one partial sell whose share cannot be computed (unknown token total, or unknown sold units) still counts 0.01 deployed.',
            actualPlain: 'Each such position counts 0 deployed, so the exposure and per-chain capital caps miss capital the wallet still holds.',
        });
    });
});
