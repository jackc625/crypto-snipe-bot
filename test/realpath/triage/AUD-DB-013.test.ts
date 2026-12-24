// test/realpath/triage/AUD-DB-013.test.ts
// Phase 24 plan 24-09 Task 9 (AUD-DB-013, OD-58, D-21): beyond the unit mix-up (AUD-DB-002, fixed in
// Task 8), the risk formulas are wrong: each sell-side row is charged the full buy cost in the daily
// loss, exposure subtracts sale proceeds instead of the cost sold (negative after a profitable
// partial), buy gas is never recorded, ETH and BNB amounts are added into one total against one cap,
// and today's token-and-chain join (src/utils/db.ts sellsOfBuy: same token, same chain, sell at or
// after the buy) matches a sell to every earlier buy of the token.
//
// The sites (at 4deac5c): src/utils/db.ts dailyRealizedLossWei sums, for each (buy, sell-side row)
// pair the join produces, proceeds - the buy's FULL cost - the buy row's gas_cost (NULL at every buy
// writer, src/bot.ts recordDeliberateBuy and both snipe handlers) - the row's gas, where that is below
// zero; exposureWeiByChain / totalExposureWei take each pending buy's cost minus its token and chain's
// partial_sell PROCEEDS; src/riskManager.ts canSnipe compares totalExposureWei (every chain, ETH and
// BNB together) with MAX_TOTAL_EXPOSURE.
//
// Proof on the real path. Each position is bought and armed by the real ETH V2 snipe (the AC-01 path,
// fixtures/AUD-API-001-dashboard-sell.ts heldPosition); every sell-side row is written by the real exit
// path through the real receipt decoder (fixtures/AUD-EXIT-001-sell-path.ts landNextSell: the router's
// own constant-product answer on the pool's reserves) or by the real resume's zero-balance close
// (src/bot.ts resumeMultiChainMonitoring, plan 24-09 Task 6). Partial sells come from tiers just above
// 1x (another wallet buys a little), so each partial is at a small loss on cost basis; the stop-loss
// comes from another wallet dumping half the pool's token reserve. The expected D-21 values are
// computed here from the stored rows and the buy's own receipt (fixtures/AUD-DB-013-shares.ts): a
// sell-side row is charged its share of cost and buy gas (sold token units over the position's
// total), the closing row takes the rest, so a position's cost and buy gas are charged exactly once.
// The readers are the bot's own (riskWeiReaders: the risk manager's when it exports them, the
// database module's before the fix). One claim per test:
//   - partial-sell-charged-full-cost: one buy, two partial sells (1.002x:20, 1.05x:20), each at a
//     small loss. Correct: the daily loss charges each partial its 20% share of cost and buy gas.
//   - exposure-subtracts-proceeds: a 2x:90 partial at about 2.25x. Correct: the position's exposure is
//     its unsold 10% of cost (positive), not cost minus proceeds (negative).
//   - buy-gas-not-counted: one buy and one stop-loss full sell. Correct: the daily loss includes the
//     buy's gas (gasUsed x effectiveGasPrice of its receipt).
//   - currencies-summed: an open ETH position (0.01) and an open BSC position (0.05 BNB, a pending buy
//     row as the BSC snipe handler writes it), MAX_TOTAL_EXPOSURE 0.025. Correct: the next 0.01 ETH
//     snipe is not refused by the exposure cap (ETH 0.02 is within 0.025; BNB is another currency).
//   - zero-balance-close-after-partial-charged-wrong: one buy, a 40% partial at a small loss, then a
//     restart whose resume finds a zero balance and writes the zero-balance close. Correct: cost + buy
//     gas + the partial's gas - its proceeds, the cost charged exactly once.
//   - zero-balance-close-without-exit-state-charged-wrong: one buy with no exit_state row, closed by the
//     resume at zero balance. Correct: cost + buy gas.
//   - full-sell-after-partial-charged-after-close: a 40% partial at a small loss, then a stop-loss full
//     sell of the rest through the real executeFullSell, whose genuine close deletes exit_state; the
//     loss is read after the close. Correct: cost + buy gas + both gases - both proceeds.
//   - repeat-token-sells-matched-to-every-buy: position A of the token bought and closed by a stop-loss
//     sell, then a second position B of the same token left by an older build (a pending buy, its
//     exit_state row and a 40% partial sell at a loss; the snipe path never buys a token twice, so
//     these rows are seeded as that build wrote them, schema version 10) and a restart on that database.
//     Correct: each sell-side row is charged against its own position only.
//
// Fixed by plan 24-09 Task 9 (OD-58, D-21; schema version 11): buy rows record the receipt's gas
// (buy_gas_wei) and the position's token total (position_token_units, written with the exit_state
// seed and kept after the close), every sell-side row names its buy (buy_trade_id; the version 11
// step backfills existing rows: the latest landed buy of the token and chain with a lower id at or
// before the sell), and the risk formulas live in src/riskManager.ts with one share function,
// positionCostShares (daily loss, exposure, the dashboard P&L series); the exposure cap is compared
// per currency. Each claim is a fixedBug call with its knownBug `correct` byte for byte; each pin
// of the buggy value after it has its correct-behavior counterpart.
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { parseEther } from 'ethers';
import { encodeResult, labelAddress } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { heldPosition, type HeldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { canSnipeNow, graphRisk, tradeRows } from './fixtures/AUD-DB-002-risk.ts';
import {
    amountsOf,
    buyGasFromChain,
    dailyLoss24hWei,
    expectedCostBasisLoss,
    riskWeiReaders,
    seedOldBuildPosition,
    sellSideRows,
} from './fixtures/AUD-DB-013-shares.ts';
import { foreignTrade, landNextSell } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, exitStateRow, opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { runDeliberateUpgrade } from './fixtures/deliberateUpgrade.ts';
import { must } from '../../helpers/must.ts';

/**
 * Each claim drives a real buy and up to two real sells or a restart; measured alone 0.2 to 2.1 s of
 * real time (plan 24-09 Task 9 RED run), so this limit is far above the realpath testTimeout's need
 * and only bounds a slow full run, as AUD-DB-003's restart claim does.
 */
const CLAIM_TIMEOUT_MS = 60_000;

interface Bought {
    pos: HeldPosition;
    cost: bigint;
    buyGas: bigint;
}

/** A real bought and armed position, with its stored cost and the gas its buy receipt paid. */
async function boughtPosition(sc: Scenario): Promise<Bought> {
    const pos = await heldPosition(sc);
    const row = must(
        tradeRows(sc).find((r) => r.id === pos.tradeId),
        'tradeRows(sc).find((r) => r.id === pos.tradeId)',
    );
    const cost = BigInt(must(row.amount_in, 'row.amount_in'));
    const buyGas = await buyGasFromChain(sc, must(row.tx_hash, 'row.tx_hash'));
    // Setup facts, true under the bug and every fix: the buy's cost is stored in wei (AUD-DB-002) and
    // the buy really paid gas.
    expect(cost).toBe(parseEther(sc.ctx.chain.snipeAmount));
    expect(buyGas).toBeGreaterThan(0n);
    return { pos, cost, buyGas };
}

/** The buy row's version 11 columns. */
function storedPosition(sc: Scenario, tradeId: number): { buy_gas_wei: string | null; position_token_units: string | null } {
    return sc.graph.db.prepare('SELECT buy_gas_wei, position_token_units FROM trades WHERE id = ?').get(tradeId) as {
        buy_gas_wei: string | null;
        position_token_units: string | null;
    };
}

/** A sell-side row's buy_trade_id (version 11). */
function linkOf(sc: Scenario, rowId: number): number | null {
    return (sc.graph.db.prepare('SELECT buy_trade_id FROM trades WHERE id = ?').get(rowId) as { buy_trade_id: number | null }).buy_trade_id;
}

/** Another wallet buys `buyEth`; the bot's next partial sell lands; returns once its row is written. */
async function landPartial(sc: Scenario, buyEth: bigint, rowsBefore: number): Promise<void> {
    const fromLog = recordedLogs().length;
    const fromSubmit = sc.node.submitted.length;
    await foreignTrade(sc, { buyEth });
    await landNextSell(sc, { fromSubmit });
    await stepUntilTrue(
        () => opLogged('exit.partial.executed', fromLog) && sellSideRows(sc).filter((r) => r.action === 'partial_sell').length === rowsBefore + 1,
        { what: 'the partial sell row', maxSteps: 20_000 },
    );
}

/** Another wallet dumps half the pool's token reserve; the stop-loss full sell lands and closes the position. */
async function landStopLossClose(sc: Scenario): Promise<void> {
    const fromSubmit = sc.node.submitted.length;
    await foreignTrade(sc, { sellTokens: sc.reserves.token / 2n });
    await landNextSell(sc, { fromSubmit });
    await stepUntilTrue(() => buyRow(sc)?.status === 'sold' && sellSideRows(sc).some((r) => r.action === 'sell'), {
        what: 'the sell row and the position closing',
        maxSteps: 20_000,
    });
}

/** The wallet's token balance reads zero from now on (the tokens left outside the bot). */
function walletHoldsNothing(sc: Scenario): void {
    sc.node.setRead(sc.token, 'balanceOf(address)', ({ args }) => {
        const who = String(args[0]).toLowerCase();
        return encodeResult(['uint256'], [who === sc.pair.toLowerCase() ? sc.reserves.token : 0n]);
    });
}

/**
 * Restart on the same database (restartGraph), then step the fake clock past the time before the
 * restart: restartGraph rewinds the clock to the scenario start (AUD-TESTI-034, Phase 29), and these
 * claims compare row times across the restart (the daily-loss window, today's join by timestamp).
 */
async function restartKeepingTime(sc: Scenario): Promise<void> {
    const before = Date.now();
    await restartGraph(sc);
    await stepFor(before - Date.now() + 2_000, 50);
}

/** The position's genuine close is final: blocks are mined until its exit_state row is gone. */
async function untilCloseFinal(sc: Scenario, tradeId: number): Promise<void> {
    for (let i = 0; i < 10 && exitStateRow(sc, tradeId) !== undefined; i++) {
        await stepFor(12_000, 50);
        sc.node.mine({ include: [] });
    }
}

/** Run the real resume (after a restart); returns once the zero-balance close row exists. */
async function resumeZeroBalance(sc: Scenario): Promise<void> {
    await stepUntil(sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]));
    await stepUntilTrue(() => buyRow(sc)?.status === 'sold' && sellSideRows(sc).some((r) => r.action === 'sell' && r.tx_hash === null), {
        what: 'the zero-balance close row',
        maxSteps: 2_000,
    });
}

describe('AUD-DB-013: the daily-loss and exposure formulas are not cost-basis, per-currency or per-position', () => {
    it(
        'partial-sell-charged-full-cost: one buy and two partial sells at a small loss each; the daily loss charges each partial the full buy cost',
        { timeout: CLAIM_TIMEOUT_MS },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { PARTIAL_SELL_TARGETS: '1.002x:20,1.05x:20' } });
            const { pos, cost, buyGas } = await boughtPosition(sc);
            await landPartial(sc, (sc.reserves.weth * 3n) / 2000n, 0);
            await landPartial(sc, (sc.reserves.weth * 3n) / 100n, 1);
            const rows = sellSideRows(sc);
            // Setup facts: two partial sells of 20% each, the position still open, each row losing on cost basis.
            expect(rows.map((r) => r.action)).toEqual(['partial_sell', 'partial_sell']);
            expect(rows.map((r) => BigInt(must(r.amount_in, 'r.amount_in')))).toEqual([(pos.bought * 20n) / 100n, (pos.bought * 20n) / 100n]);
            expect(buyRow(sc)?.status).toBe('pending');
            for (const r of rows) expect(BigInt(must(r.amount_out, 'r.amount_out'))).toBeLessThan((cost * 20n) / 100n + BigInt(must(r.gas_cost, 'r.gas_cost')));
            const expected = expectedCostBasisLoss({ cost, buyGas, totalUnits: pos.bought, rows: rows.map(amountsOf), closed: false });
            const loss = await dailyLoss24hWei(sc);

            // closes-finding: AUD-DB-013
            fixedBug(ctx, 'AUD-DB-013', {
                claim: 'partial-sell-charged-full-cost',
                correct: { eachPartialChargedItsShare: true },
                actual: { eachPartialChargedItsShare: loss === expected },
            });
            // Counterparts of the old pins (each partial charged the whole cost, no buy gas): the loss is
            // exactly the two 20% shares' cost-basis losses; the buy row stores its receipt gas and the
            // position total, and each partial row names its buy.
            expect(loss).toBe(expected);
            expect(storedPosition(sc, pos.tradeId)).toEqual({ buy_gas_wei: buyGas.toString(), position_token_units: pos.bought.toString() });
            expect(rows.map((r) => linkOf(sc, r.id))).toEqual([pos.tradeId, pos.tradeId]);
        },
    );

    it(
        'exposure-subtracts-proceeds: after a profitable 2x partial sell of 90%, the position exposure is cost minus proceeds, which is negative',
        { timeout: CLAIM_TIMEOUT_MS },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { PARTIAL_SELL_TARGETS: '2x:90' } });
            const { pos, cost } = await boughtPosition(sc);
            await landPartial(sc, sc.reserves.weth / 2n, 0);
            const partial = must(sellSideRows(sc)[0], 'the partial sell row');
            const sold = BigInt(must(partial.amount_in, 'partial.amount_in'));
            const proceeds = BigInt(must(partial.amount_out, 'partial.amount_out'));
            // Setup facts: 90% sold at a profit through the real partial path, the position still open.
            expect(sold).toBe((pos.bought * 90n) / 100n);
            expect(proceeds).toBeGreaterThan(cost);
            expect(buyRow(sc)?.status).toBe('pending');
            const unsoldCost = cost - (cost * sold) / pos.bought;
            const exposure = (await riskWeiReaders(sc)).exposureWeiByChain()[sc.ctx.chain.name] ?? 0n;

            // closes-finding: AUD-DB-013
            fixedBug(ctx, 'AUD-DB-013', {
                claim: 'exposure-subtracts-proceeds',
                correct: { exposureIsUnsoldCost: true },
                actual: { exposureIsUnsoldCost: exposure === unsoldCost },
            });
            // Counterparts of the old pins (cost - proceeds, negative): the unsold 10% of the cost, positive.
            expect(exposure).toBe(unsoldCost);
            expect(exposure).toBeGreaterThan(0n);
            expect(linkOf(sc, partial.id)).toBe(pos.tradeId);
        },
    );

    it('buy-gas-not-counted: one buy and one stop-loss full sell; the daily loss leaves out the buy gas', { timeout: CLAIM_TIMEOUT_MS }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { pos, cost, buyGas } = await boughtPosition(sc);
        await landStopLossClose(sc);
        const rows = sellSideRows(sc);
        expect(rows.map((r) => [r.action, BigInt(must(r.amount_in, 'r.amount_in'))])).toEqual([['sell', pos.bought]]);
        const expected = expectedCostBasisLoss({ cost, buyGas, totalUnits: pos.bought, rows: rows.map(amountsOf), closed: true });
        const loss = await dailyLoss24hWei(sc);

        // closes-finding: AUD-DB-013
        fixedBug(ctx, 'AUD-DB-013', {
            claim: 'buy-gas-not-counted',
            correct: { buyGasCounted: true },
            actual: { buyGasCounted: loss === expected },
        });
        // Counterparts of the old pins (no buy gas in the loss): the loss counts the buy receipt's gas,
        // which the buy row now stores.
        const s = must(rows.map(amountsOf)[0], 'the sell amounts');
        expect(loss).toBe(s.proceeds - cost - buyGas - s.gas);
        expect(buyRow(sc)).toMatchObject({ status: 'sold' });
        expect(storedPosition(sc, pos.tradeId).buy_gas_wei).toBe(buyGas.toString());
    });

    it(
        'currencies-summed: an open ETH position and an open BNB position count against one exposure cap, so the next ETH snipe is refused',
        { timeout: CLAIM_TIMEOUT_MS },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { MAX_TOTAL_EXPOSURE: '0.025', SNIPE_COOLDOWN_MS: '0' } });
            const { cost } = await boughtPosition(sc);
            // An open BSC position, as the BSC snipe handler writes its buy row (cost 0.05 BNB in wei).
            const bnbCost = parseEther('0.05');
            sc.graph.dbModule.insertTrade.run({
                token: labelAddress('realpath.plan-24-09.bsc-position').toLowerCase(),
                chain: 'bsc',
                action: 'buy',
                txHash: `0x${'c3'.repeat(32)}`,
                block: null,
                timestamp: Math.floor(Date.now() / 1000),
                amountIn: bnbCost.toString(),
                amountOut: null,
                gasCost: null,
                priceAtAction: null,
                status: 'pending',
                poolType: 'v2',
                feeTier: null,
                dexName: 'pancakeswap-v2',
            });
            // Setup facts: the ETH exposure plus the next 0.01 ETH snipe is within the 0.025 cap; the ETH
            // and BNB amounts together are above it.
            expect(cost + parseEther('0.01')).toBeLessThanOrEqual(parseEther('0.025'));
            expect(cost + bnbCost + parseEther('0.01')).toBeGreaterThan(parseEther('0.025'));
            const result = await canSnipeNow(sc);

            // closes-finding: AUD-DB-013
            fixedBug(ctx, 'AUD-DB-013', {
                claim: 'currencies-summed',
                correct: { bnbCountedAgainstEthCap: false },
                actual: { bnbCountedAgainstEthCap: result.reason === 'exposure_cap' },
            });
            // Counterparts of the old pins (refused with exposure_cap): allowed; the BNB position is kept in
            // its own currency and chain.
            expect(result).toEqual({ allowed: true });
            const risk = (await graphRisk()) as unknown as { exposureWeiByCurrency(): Record<string, bigint> };
            expect(risk.exposureWeiByCurrency()).toEqual({ ETH: cost, BNB: bnbCost });
            expect((await riskWeiReaders(sc)).exposureWeiByChain()).toEqual({ eth: cost, bsc: bnbCost });
        },
    );

    it(
        'zero-balance-close-after-partial-charged-wrong: a 40% partial at a small loss, then a resume that closes the position at zero balance; the cost is charged once per row and no buy gas',
        { timeout: CLAIM_TIMEOUT_MS },
        async (ctx) => {
            const sc = await createScenario({
                chain: 'eth',
                dexType: 'v2',
                db: { file: createTempDbFile() },
                overrides: { PARTIAL_SELL_TARGETS: '1.002x:40' },
            });
            const { pos, cost, buyGas } = await boughtPosition(sc);
            await landPartial(sc, (sc.reserves.weth * 3n) / 2000n, 0);
            expect(BigInt(must(must(sellSideRows(sc)[0], 'sellSideRows(sc)[0]').amount_out, 'sellSideRows(sc)[0].amount_out'))).toBeLessThan(
                (cost * 40n) / 100n + BigInt(must(must(sellSideRows(sc)[0], 'sellSideRows(sc)[0]').gas_cost, 'sellSideRows(sc)[0].gas_cost')),
            );
            walletHoldsNothing(sc);
            await restartKeepingTime(sc);
            await resumeZeroBalance(sc);
            const rows = sellSideRows(sc);
            // Setup facts: the partial row, then the zero-balance close (no hash, zero proceeds and gas) for
            // the 60% the partial left.
            expect(rows.map((r) => r.action)).toEqual(['partial_sell', 'sell']);
            expect(rows[1]).toMatchObject({ tx_hash: null, amount_in: (pos.bought - (pos.bought * 40n) / 100n).toString(), amount_out: '0', gas_cost: '0' });
            const expected = expectedCostBasisLoss({ cost, buyGas, totalUnits: pos.bought, rows: rows.map(amountsOf), closed: true });
            const loss = await dailyLoss24hWei(sc);
            expect(expected).toBe(amountsOf(must(rows[0], 'rows[0]')).proceeds - cost - buyGas - amountsOf(must(rows[0], 'rows[0]')).gas);

            // closes-finding: AUD-DB-013
            fixedBug(ctx, 'AUD-DB-013', {
                claim: 'zero-balance-close-after-partial-charged-wrong',
                correct: { costBasisChargedOnce: true },
                actual: { costBasisChargedOnce: loss === expected },
            });
            // Counterparts of the old pins (the cost twice, no buy gas): cost + buy gas once; the close row
            // names its buy.
            expect(loss).toBe(expected);
            expect(rows.map((r) => linkOf(sc, r.id))).toEqual([pos.tradeId, pos.tradeId]);
        },
    );

    it(
        'zero-balance-close-without-exit-state-charged-wrong: a position with no exit_state row closed at zero balance by the resume; the daily loss leaves out the buy gas',
        { timeout: CLAIM_TIMEOUT_MS },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
            const { pos, cost, buyGas } = await boughtPosition(sc);
            walletHoldsNothing(sc);
            await restartKeepingTime(sc);
            // The position has no exit_state row (as a position whose monitor never seeded one).
            sc.graph.db.prepare('DELETE FROM exit_state WHERE trade_id = ?').run(pos.tradeId);
            expect(exitStateRow(sc, pos.tradeId)).toBeUndefined();
            await resumeZeroBalance(sc);
            const rows = sellSideRows(sc);
            expect(rows).toEqual([expect.objectContaining({ action: 'sell', tx_hash: null, amount_in: null, amount_out: '0', gas_cost: '0' })]);
            const loss = await dailyLoss24hWei(sc);

            // closes-finding: AUD-DB-013
            fixedBug(ctx, 'AUD-DB-013', {
                claim: 'zero-balance-close-without-exit-state-charged-wrong',
                correct: { costAndBuyGasCharged: true },
                actual: { costAndBuyGasCharged: loss === -(cost + buyGas) },
            });
            // Counterparts of the old pins (the cost only): cost + buy gas; the close row names its buy.
            expect(loss).toBe(-(cost + buyGas));
            expect(linkOf(sc, must(rows[0], 'rows[0]').id)).toBe(pos.tradeId);
        },
    );

    it(
        'full-sell-after-partial-charged-after-close: a 40% partial, then a stop-loss full sell that closes the position and deletes exit_state; read after the close, the daily loss charges the cost once per row',
        { timeout: CLAIM_TIMEOUT_MS },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { PARTIAL_SELL_TARGETS: '1.002x:40' } });
            const { pos, cost, buyGas } = await boughtPosition(sc);
            await landPartial(sc, (sc.reserves.weth * 3n) / 2000n, 0);
            await landStopLossClose(sc);
            await untilCloseFinal(sc, pos.tradeId);
            const rows = sellSideRows(sc);
            // Setup facts: the partial sold 40%, the full sell the remaining 60%; the genuine close deleted
            // exit_state, so the loss below is read after the close.
            expect(rows.map((r) => [r.action, BigInt(must(r.amount_in, 'r.amount_in'))])).toEqual([
                ['partial_sell', (pos.bought * 40n) / 100n],
                ['sell', pos.bought - (pos.bought * 40n) / 100n],
            ]);
            expect(exitStateRow(sc, pos.tradeId)).toBeUndefined();
            const amounts = rows.map(amountsOf);
            const p = must(amounts[0], 'the partial sell amounts');
            const s = must(amounts[1], 'the final sell amounts');
            const expected = expectedCostBasisLoss({ cost, buyGas, totalUnits: pos.bought, rows: [p, s], closed: true });
            expect(expected).toBe(p.proceeds + s.proceeds - cost - buyGas - p.gas - s.gas);
            const loss = await dailyLoss24hWei(sc);

            // closes-finding: AUD-DB-013
            fixedBug(ctx, 'AUD-DB-013', {
                claim: 'full-sell-after-partial-charged-after-close',
                correct: { costBasisChargedOnce: true },
                actual: { costBasisChargedOnce: loss === expected },
            });
            // Counterparts of the old pins (the cost once per row, no buy gas): the cost and buy gas once,
            // read after the close from the rows that survive it (the buy row keeps the position total).
            expect(loss).toBe(expected);
            expect(storedPosition(sc, pos.tradeId)).toEqual({ buy_gas_wei: buyGas.toString(), position_token_units: pos.bought.toString() });
        },
    );

    it(
        "repeat-token-sells-matched-to-every-buy: a token bought, sold and closed, then bought again and partially sold; the second position's sell is charged against both buys",
        { timeout: CLAIM_TIMEOUT_MS },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
            const first = await boughtPosition(sc);
            await landStopLossClose(sc);
            const firstSell = must(sellSideRows(sc)[0], 'the first sell row');
            // The second position is bought later (a later second than the first position's sell).
            await stepFor(2_000, 50);
            // The second position of the same token, as an older build left it (see the file header), a
            // 40% partial sell at a loss.
            const costB = parseEther('0.01');
            const totalB = 2_000n * 10n ** 18n;
            const soldB = (totalB * 40n) / 100n;
            const second = seedOldBuildPosition(sc, {
                token: sc.token,
                buyHash: `0x${'d4'.repeat(32)}`,
                sellHash: `0x${'e5'.repeat(32)}`,
                atSec: Math.floor(Date.now() / 1000),
                cost: costB,
                totalUnits: totalB,
                soldUnits: soldB,
                proceeds: parseEther('0.003'),
                sellGas: parseEther('0.0001'),
            });
            expect(second.buyId).toBeGreaterThan(firstSell.id);
            // Restart on that database (version 10, the version that build left). Plan 24-14 (AUD-DB-006,
            // D-54): a start no longer migrates it (DB_REFUSED_OLDER_SCHEMA), so the deliberate upgrade runs
            // first, as npm run db:upgrade does (the real version 11 and 12 steps, on its own connection).
            sc.graph.db.pragma('user_version = 10');
            runDeliberateUpgrade(sc.graph.db.name);
            await restartKeepingTime(sc);
            const rows = sellSideRows(sc);
            expect(rows.map((r) => r.id)).toEqual([firstSell.id, second.sellId]);
            const amounts = rows.map(amountsOf);
            const a = must(amounts[0], "the first token's sell amounts");
            const b = must(amounts[1], "the second token's sell amounts");
            const expected =
                expectedCostBasisLoss({ cost: first.cost, buyGas: first.buyGas, totalUnits: first.pos.bought, rows: [a], closed: true }) +
                expectedCostBasisLoss({ cost: costB, buyGas: 0n, totalUnits: totalB, rows: [b], closed: false });
            const loss = await dailyLoss24hWei(sc);

            // closes-finding: AUD-DB-013
            fixedBug(ctx, 'AUD-DB-013', {
                claim: 'repeat-token-sells-matched-to-every-buy',
                correct: { eachSellChargedToItsOwnBuy: true },
                actual: { eachSellChargedToItsOwnBuy: loss === expected },
            });
            // Counterparts of the old pins (the second partial charged against both buys): each sell row is
            // linked to its own buy (the version 11 backfill linked the old rows) and charged once.
            expect(loss).toBe(expected);
            expect([linkOf(sc, firstSell.id), linkOf(sc, second.sellId)]).toEqual([first.pos.tradeId, second.buyId]);
            expect(storedPosition(sc, second.buyId).position_token_units).toBe(totalB.toString());
        },
    );
});
