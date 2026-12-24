// test/realpath/characterization/recordAttemptFromChain.test.ts
// Phase 27 plan 27-24 Task 3 (STRUCT-06, AC-16): characterization pins for recordAttemptFromChain
// (src/exit/attemptRecord.ts 61-199), written before its break-up (27-31). It runs only from decideExitAttempt,
// so each test runs the real boot pass (exitEngine.reconcileExitAttempts) on an unresolved exit attempt whose
// hash mined with a status-1 receipt, and asserts what today's code records: the sale row (its action), the
// attempt's resolution, the tiers it completes (exit_state and the live monitor state), the buy row, the
// position's close, the EXIT RECOVERED alert and the log ops.
//
// Branch lines pinned here (ids of src/exit/attemptRecord.ts at the 27-23 measurement): 94:12, 106:12, 128:8 (its
// implicit else), 159:8, 171:12 (its implicit else); and, so the pin set stays this one file, every other arm and
// nested function of the span the rest of the suite reached (70, 85-87, 90, 95, 99, 111, 128's true arm, 147,
// 159's false arm, 167-171, 187, 191, 194, 196, 197).
//
// The world: a real ETH V2 position bought and armed by the running bot (heldPosition, a temp-file database so a
// test can restart the bot as a process restart would; the boot pass runs before the resume, as at a real boot).
// The exit attempt rows, and the rows an earlier run left beside them (a sale row a taker's live path already
// wrote, a buy intent of an intent-identity position), are written as the bot writes them. The sales are real
// signed sells of the bot's wallet through the router, broadcast through the bot's own provider and mined on the
// FakeNode, so the token's balance answer (bought less every mined sell) is the chain's.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything. A failed read is the node's
// own error answer (FakeNode.failNext).

import { describe, expect, it } from 'vitest';
import { Interface } from 'ethers';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, type Scenario } from '../harness/world.ts';
import { heldPosition, type HeldPosition } from '../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { buyRow, exitStateRow, opEntries } from '../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

const ROUTER = new Interface([
    'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
]);

/** A real ETH V2 position with one take-profit tier (2x:50), bought and armed; its exit poll stopped so only the test acts. */
async function held(): Promise<{ sc: Scenario<'v2'>; pos: HeldPosition }> {
    const sc = await createScenario({
        chain: 'eth',
        dexType: 'v2',
        db: { file: createTempDbFile() },
        overrides: { PARTIAL_SELL_TARGETS: '2x:50' },
    });
    const pos = await heldPosition(sc);
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    return { sc, pos };
}

/** A real signed sell of `amount` of the position by the bot's wallet, broadcast through its own provider and mined. */
async function minedSale(sc: Scenario<'v2'>, amount: bigint): Promise<{ hash: string; nonce: number; block: number }> {
    const nonce = sc.node.minedCount(sc.wallet.address);
    const raw = await sc.wallet.signTransaction({
        type: 2,
        chainId: sc.node.chainId,
        nonce,
        to: sc.dex.routerAddress,
        data: ROUTER.encodeFunctionData('swapExactTokensForETHSupportingFeeOnTransferTokens', [
            amount,
            1n,
            [sc.token, sc.weth],
            sc.wallet.address,
            BigInt(Math.floor(Date.now() / 1000) + 3_600),
        ]),
        value: 0n,
        gasLimit: 300_000n,
        maxFeePerGas: 200_000_000_000n,
        maxPriorityFeePerGas: 2_000_000_000n,
    });
    const hash = (await stepUntil(sc.ctx.httpProvider.broadcastTransaction(raw))).hash;
    const block = sc.node.mine({ include: [hash] });
    return { hash, nonce, block };
}

/** An exit attempt row as ExitAttemptRecorder writes it (state 'signed'), naming the mined sale as its own hash. */
function seedAttempt(
    sc: Scenario,
    p: {
        ref: { tradeId: number } | { intentId: number };
        kind: 'full' | 'partial' | 'fallback' | 'antirug';
        sale: { hash: string; nonce: number };
        amount: bigint;
        tierTarget?: string;
    },
): number {
    return Number(
        sc.graph.db
            .prepare(
                `INSERT INTO exit_attempts (trade_id, intent_id, kind, tier_target, amount_raw, nonce, signed_hashes, state, created_block, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 'signed', ?, ?)`,
            )
            .run(
                'tradeId' in p.ref ? p.ref.tradeId : null,
                'intentId' in p.ref ? p.ref.intentId : null,
                p.kind,
                p.tierTarget ?? null,
                p.amount.toString(),
                p.sale.nonce,
                JSON.stringify([{ hash: p.sale.hash, nonce: p.sale.nonce, deadlineTs: Math.floor(Date.now() / 1000) + 600 }]),
                sc.node.head - 1,
                Math.floor(Date.now() / 1000),
            ).lastInsertRowid,
    );
}

/** A buy intent of the same token whose position is monitored under its intent (no trades row yet). */
function seedIntent(sc: Scenario, nonce: number): number {
    return Number(
        sc.graph.db
            .prepare(
                `INSERT INTO buy_intents (chain, token, wallet, source, pool_type, dex_name, fee_tier, pair_or_pool, amount_in_wei, nonce, signed_hashes, state, created_block, created_ts)
                 VALUES (?, ?, ?, 'snipe-v2', 'v2', ?, NULL, ?, '1000000000000000', ?, '[]', 'held-receipt-pending', ?, ?)`,
            )
            .run(sc.chain, sc.token.toLowerCase(), sc.wallet.address, sc.dex.name, sc.pair, nonce, sc.node.head - 1, Math.floor(Date.now() / 1000))
            .lastInsertRowid,
    );
}

/** The boot pass one second after the test's last block (past ethers' 250 ms request cache: a boot reads a fresh node). */
async function bootPass(sc: Scenario): Promise<void> {
    await stepFor(1_000, 100);
    await stepUntil(sc.graph.exitEngine.reconcileExitAttempts([sc.ctx]), { maxSteps: 20_000 });
}

function attemptState(sc: Scenario, id: number): { state: string; outcome: Record<string, unknown> } {
    const r = sc.graph.db.prepare('SELECT state, outcome_json FROM exit_attempts WHERE id = ?').get(id) as { state: string; outcome_json: string };
    return { state: r.state, outcome: JSON.parse(r.outcome_json) as Record<string, unknown> };
}

function sellRows(
    sc: Scenario,
): Array<{ id: number; action: string; tx_hash: string; buy_trade_id: number | null; pool_type: string; dex_name: string | null }> {
    return sc.graph.db.prepare("SELECT id, action, tx_hash, buy_trade_id, pool_type, dex_name FROM trades WHERE action != 'buy' ORDER BY id").all() as Array<{
        id: number;
        action: string;
        tx_hash: string;
        buy_trade_id: number | null;
        pool_type: string;
        dex_name: string | null;
    }>;
}

function recoveredAlerts(from: number): string[] {
    return recordedAlerts()
        .slice(from)
        .map((a) => a.message)
        .filter((m) => m.includes('[EXIT RECOVERED]'));
}

/** The stored completed tiers: the legacy index list (written back as stored, '[]') and the targets (the truth since schema 14). */
function completedTiers(sc: Scenario, tradeId: number): { indices: unknown; targets: unknown } | undefined {
    const row = sc.graph.db.prepare('SELECT partial_tiers_completed, partial_tiers_completed_targets FROM exit_state WHERE trade_id = ?').get(tradeId) as
        { partial_tiers_completed: string; partial_tiers_completed_targets: string | null } | undefined;
    if (!row) return undefined;
    return {
        indices: JSON.parse(row.partial_tiers_completed),
        targets: row.partial_tiers_completed_targets === null ? null : JSON.parse(row.partial_tiers_completed_targets),
    };
}

describe('recordAttemptFromChain characterization (src/exit/attemptRecord.ts 61-199)', () => {
    it(
        'pins 90:8, 95:16 and 111:8 (true arms), 99:47 and 147:30: a landed partial of a live position (the running bot) is recorded once, its tier completed in memory and in exit_state, alerted; the wallet still holds, so it stays open',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const sale = await minedSale(sc, pos.bought / 2n);
            const id = seedAttempt(sc, {
                ref: { tradeId: pos.tradeId },
                kind: 'partial',
                sale,
                amount: pos.bought / 2n,
                tierTarget: JSON.stringify(['2', '7']),
            });
            const fromAlert = recordedAlerts().length;
            const fromLog = recordedLogs().length;
            await bootPass(sc);
            expect(attemptState(sc, id)).toMatchObject({ state: 'landed', outcome: { hash: sale.hash, action: 'partial_sell' } });
            expect(sellRows(sc)).toMatchObject([
                { action: 'partial_sell', tx_hash: sale.hash, buy_trade_id: pos.tradeId, pool_type: 'v2', dex_name: sc.dex.name },
            ]);
            const rec = opEntries('exit.attempt.recovered-partial', fromLog);
            expect(rec).toHaveLength(1);
            expect(rec[0]).toMatchObject({ targets: ['2', '7'], inserted: true });
            expect(recoveredAlerts(fromAlert)).toEqual([
                `*[EXIT RECOVERED]* \`${sc.token.toLowerCase()}\` (trade ${pos.tradeId}): the partial sell ${sale.hash} landed while the bot was not tracking it; recorded from the chain (tiers 2, 7 completed), it is not sold again.`,
            ]);
            expect(opEntries('exit.attempt.recovered-partial.closed-position', fromLog)).toEqual([]);
            expect(buyRow(sc)?.status).toBe('pending');
            expect(completedTiers(sc, pos.tradeId)).toEqual({ indices: [], targets: ['7', '2'] });
        },
    );

    it(
        'pins 95:16 and 111:8 (false arms), 106:12 (false arm), 147:12 and 159:8 (false arms): after a restart (no live state) a landed partial that emptied the wallet completes its tier in the stored exit_state and closes the trade position (pending its depth)',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const sale = await minedSale(sc, pos.bought);
            await restartGraph(sc);
            const id = seedAttempt(sc, { ref: { tradeId: pos.tradeId }, kind: 'partial', sale, amount: pos.bought, tierTarget: JSON.stringify(['2']) });
            const fromLog = recordedLogs().length;
            await bootPass(sc);
            expect(attemptState(sc, id).state).toBe('landed');
            expect(sellRows(sc)).toMatchObject([{ action: 'partial_sell', tx_hash: sale.hash }]);
            expect(opEntries('exit.attempt.recovered-partial.closed-position', fromLog)).toHaveLength(1);
            expect(buyRow(sc)?.status).toBe('sold');
            // Not final at the confirmation depth yet: exit_state stays, with the tier completed.
            expect(completedTiers(sc, pos.tradeId)).toEqual({ indices: [], targets: ['2'] });
        },
    );

    it(
        'pins 106:12 (true arm) and 147:12 (true arm): with no live state and no exit_state row (its close already removed it) the partial row is written alone; a failed balance re-read keeps the position open (fail safe)',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const sale = await minedSale(sc, pos.bought);
            await restartGraph(sc);
            sc.graph.db.prepare('DELETE FROM exit_state WHERE trade_id = ?').run(pos.tradeId);
            const id = seedAttempt(sc, { ref: { tradeId: pos.tradeId }, kind: 'partial', sale, amount: pos.bought, tierTarget: JSON.stringify(['2']) });
            const fromLog = recordedLogs().length;
            await stepFor(1_000, 100);
            const fault = sc.node.failNext('eth_call', { to: sc.token, selector: 'balanceOf(address)' });
            await stepUntil(sc.graph.exitEngine.reconcileExitAttempts([sc.ctx]), { maxSteps: 20_000 });
            expect(fault.fired).toBe(1);
            expect(attemptState(sc, id).state).toBe('landed');
            expect(sellRows(sc)).toMatchObject([{ action: 'partial_sell', tx_hash: sale.hash }]);
            expect(exitStateRow(sc, pos.tradeId)).toBeUndefined();
            expect(opEntries('exit.attempt.recovered-partial.balance-failed', fromLog)).toHaveLength(1);
            expect(opEntries('exit.attempt.recovered-partial.closed-position', fromLog)).toEqual([]);
            expect(buyRow(sc)?.status).toBe('pending');
        },
    );

    it(
        'pins 94:12 (true arm), 159:8 (true arm) and 85-87 (their right operands): a landed partial of an intent-identity position writes its row with no tier store and, at or below dust, closes the intent position at once',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const sale = await minedSale(sc, pos.bought);
            const intentId = seedIntent(sc, sale.nonce - 1);
            const id = seedAttempt(sc, { ref: { intentId }, kind: 'partial', sale, amount: pos.bought, tierTarget: JSON.stringify(['2']) });
            const fromAlert = recordedAlerts().length;
            const fromLog = recordedLogs().length;
            await bootPass(sc);
            expect(attemptState(sc, id).state).toBe('landed');
            expect(sellRows(sc)).toMatchObject([{ action: 'partial_sell', tx_hash: sale.hash, buy_trade_id: null, pool_type: 'v2', dex_name: null }]);
            expect(opEntries('exit.attempt.recovered-partial.closed-position', fromLog)).toHaveLength(1);
            expect(recoveredAlerts(fromAlert)).toEqual([
                `*[EXIT RECOVERED]* \`${sc.token.toLowerCase()}\` (buy intent ${intentId} (no trade row yet)): the partial sell ${sale.hash} landed while the bot was not tracking it; recorded from the chain (tiers 2 completed), it is not sold again.`,
            ]);
        },
    );

    it(
        'pins 128:8 (implicit else): a landed partial whose sale row is already written (a taker recorded the same hash) is not written again and not alerted',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const sale = await minedSale(sc, pos.bought / 2n);
            sc.graph.db
                .prepare(
                    "INSERT INTO trades (token, chain, action, tx_hash, block, timestamp, amount_in, status, pool_type, buy_trade_id) VALUES (?, ?, 'sell', ?, ?, ?, ?, 'sold', 'v2', ?)",
                )
                .run(sc.token.toLowerCase(), sc.chain, sale.hash, sale.block, Math.floor(Date.now() / 1000), (pos.bought / 2n).toString(), pos.tradeId);
            const id = seedAttempt(sc, { ref: { tradeId: pos.tradeId }, kind: 'partial', sale, amount: pos.bought / 2n, tierTarget: JSON.stringify(['2']) });
            const fromAlert = recordedAlerts().length;
            const fromLog = recordedLogs().length;
            await bootPass(sc);
            expect(attemptState(sc, id)).toMatchObject({
                state: 'landed',
                outcome: { hash: sale.hash, sellRowId: must(sellRows(sc)[0], 'sellRows(sc)[0]').id },
            });
            expect(sellRows(sc)).toMatchObject([{ action: 'sell', tx_hash: sale.hash }]);
            expect(opEntries('exit.attempt.recovered-partial', fromLog)[0]).toMatchObject({ inserted: false });
            expect(recoveredAlerts(fromAlert)).toEqual([]);
        },
    );

    it(
        'pins 167-171, 187, 191, 194 (true arms) and 197:12 (false arm): a landed full sell that emptied the wallet is recorded as the sell, the buy row sold, alerted; final at the depth, the position is torn down',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const sale = await minedSale(sc, pos.bought);
            for (let i = 0; i < sc.ctx.chain.confirmDepth; i++) sc.node.mine({ include: [] });
            const id = seedAttempt(sc, { ref: { tradeId: pos.tradeId }, kind: 'full', sale, amount: pos.bought });
            const fromAlert = recordedAlerts().length;
            const fromLog = recordedLogs().length;
            await bootPass(sc);
            expect(attemptState(sc, id)).toMatchObject({ state: 'landed', outcome: { hash: sale.hash, action: 'sell' } });
            expect(sellRows(sc)).toMatchObject([{ action: 'sell', tx_hash: sale.hash, buy_trade_id: pos.tradeId }]);
            expect(opEntries('exit.attempt.recovered-sell', fromLog)[0]).toMatchObject({ closed: true, held: '0', inserted: true });
            expect(recoveredAlerts(fromAlert)).toEqual([
                `*[EXIT RECOVERED]* \`${sc.token.toLowerCase()}\` (trade ${pos.tradeId}): the sell ${sale.hash} landed while the bot was not tracking it; recorded from the chain and the position closed (sold).`,
            ]);
            expect(buyRow(sc)?.status).toBe('sold');
            expect(exitStateRow(sc, pos.tradeId)).toBeUndefined();
        },
    );

    it(
        'pins 167 (false), 168, 187 and 194 (false arms), 196:8 and 197:12 (true arms): a landed full sell that left the wallet holding part of the position is recorded as a partial_sell row and the position stays monitored',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const sale = await minedSale(sc, pos.bought / 2n);
            const id = seedAttempt(sc, { ref: { tradeId: pos.tradeId }, kind: 'fallback', sale, amount: pos.bought });
            const fromAlert = recordedAlerts().length;
            const fromLog = recordedLogs().length;
            await bootPass(sc);
            expect(attemptState(sc, id)).toMatchObject({ state: 'landed', outcome: { hash: sale.hash, action: 'partial_sell' } });
            expect(opEntries('exit.attempt.recovered-sell', fromLog)[0]).toMatchObject({ closed: false, held: (pos.bought - pos.bought / 2n).toString() });
            expect(recoveredAlerts(fromAlert)).toEqual([
                `*[EXIT RECOVERED]* \`${sc.token.toLowerCase()}\` (trade ${pos.tradeId}): the sell ${sale.hash} landed while the bot was not tracking it; recorded from the chain; the wallet still holds part of the position, which stays monitored.`,
            ]);
            expect(buyRow(sc)?.status).toBe('pending');
            expect(exitStateRow(sc, pos.tradeId)).toBeDefined();
        },
    );

    it(
        'pins 171:12 (implicit else) and 191:8 (implicit else): a landed full sell whose row a taker already wrote, with the buy row already sold, writes nothing again and sends no alert',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const sale = await minedSale(sc, pos.bought);
            sc.graph.db
                .prepare(
                    "INSERT INTO trades (token, chain, action, tx_hash, block, timestamp, amount_in, status, pool_type, buy_trade_id) VALUES (?, ?, 'sell', ?, ?, ?, ?, 'sold', 'v2', ?)",
                )
                .run(sc.token.toLowerCase(), sc.chain, sale.hash, sale.block, Math.floor(Date.now() / 1000), pos.bought.toString(), pos.tradeId);
            sc.graph.db.prepare("UPDATE trades SET status = 'sold' WHERE id = ?").run(pos.tradeId);
            const id = seedAttempt(sc, { ref: { tradeId: pos.tradeId }, kind: 'antirug', sale, amount: pos.bought });
            const fromAlert = recordedAlerts().length;
            const fromLog = recordedLogs().length;
            await bootPass(sc);
            expect(attemptState(sc, id).state).toBe('landed');
            expect(sellRows(sc)).toHaveLength(1);
            expect(opEntries('exit.attempt.recovered-sell', fromLog)[0]).toMatchObject({ closed: true, inserted: false });
            expect(recoveredAlerts(fromAlert)).toEqual([]);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );

    it(
        'pins 169:16 (second operand false) and 197:23 (true): a landed full sell of an intent-identity position that emptied the wallet is recorded as the sell and the intent position is not closed here (no trades row to close)',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const sale = await minedSale(sc, pos.bought);
            const intentId = seedIntent(sc, sale.nonce - 1);
            const id = seedAttempt(sc, { ref: { intentId }, kind: 'full', sale, amount: pos.bought });
            const fromLog = recordedLogs().length;
            await bootPass(sc);
            expect(attemptState(sc, id)).toMatchObject({ state: 'landed', outcome: { action: 'sell' } });
            expect(sellRows(sc)).toMatchObject([{ action: 'sell', tx_hash: sale.hash, buy_trade_id: null }]);
            expect(opEntries('exit.attempt.recovered-sell', fromLog)[0]).toMatchObject({ closed: true, inserted: true });
            // The trade position of the same token is untouched (its buy row stays pending).
            expect(buyRow(sc)?.status).toBe('pending');
        },
    );
});
