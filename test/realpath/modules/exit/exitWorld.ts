// test/realpath/modules/exit/exitWorld.ts
// Phase 28 plan 28-52 (TEST-10): helpers shared by this folder's coverage-gap tests (exitMonitorGaps, nonClosingExit,
// reorgedSell, recordedSaleFinality, exitAttemptRecord, publicExitSettle, fullSellEntry) and by the buy side's. They add no behavior to the
// simulated node: every answer is a read set through its public API or comes from a transaction it really mined.

import { MaxUint256 } from 'ethers';
import { encodeResult, REVERT_EMPTY } from '../../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, v2AmountOut, type Scenario, type ScenarioOptions } from '../../harness/world.ts';
import { heldPosition, type HeldPosition } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { decodeSellRaw, installSellPath, sellRouterOf, sellsSubmitted, type DecodedSell } from '../../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { buyAndMine, listen, opEntries, waitAntiRugArmed } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import type { ExitBudget } from '../../../../src/exit/exitBudget.ts';
import type { FullSellReason, PositionRef } from '../../../../src/exit/exitEngine.ts';

export interface SellReport {
    sold: boolean | null;
    reason: string | null;
    why?: string;
}

/** A real ETH V2 snipe, bought and armed, its sell side installed and its exit poll stopped, so only the test sells. */
export async function armedV2(opts: Partial<ScenarioOptions<'v2'>> = {}): Promise<{ sc: Scenario<'v2'>; pos: HeldPosition }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', ...opts });
    const pos = await heldPosition(sc);
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    return { sc, pos };
}

/** The wallet's allowance to every spender is already in place, so an exit signs no approval. */
export function allowanceInPlace(sc: Scenario): void {
    sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
}

/** The buy row cannot be written while the returned `clear` was not called: a real SQLite error on buy-row inserts only. */
export function refuseBuyRows(sc: Scenario): () => void {
    sc.graph.db.exec(
        "CREATE TRIGGER csb_test_buy_row_fault BEFORE INSERT ON trades WHEN NEW.action = 'buy' BEGIN SELECT RAISE(ABORT, 'test: buy row write fault'); END;",
    );
    return () => {
        sc.graph.db.exec('DROP TRIGGER csb_test_buy_row_fault');
    };
}

export interface MemoryPosition {
    sc: Scenario<'v2'>;
    intentId: number;
    ref: PositionRef;
    bought: bigint;
    /** Let the buy row be written again (the bot retries it every block). */
    clearFault: () => void;
}

/**
 * A real ETH V2 snipe whose buy row the database refuses: the landed position is armed in memory under its buy intent
 * (D-12). `beforeArm` runs once the buy is submitted, before it is mined.
 */
export async function memoryPosition(
    opts: { overrides?: Record<string, string>; beforeArm?: (sc: Scenario<'v2'>) => void; keepPoll?: boolean } = {},
): Promise<MemoryPosition> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: opts.overrides });
    await listen(sc);
    const clearFault = refuseBuyRows(sc);
    const { buy } = await buyAndMine(sc, {
        beforeMine: () => {
            opts.beforeArm?.(sc);
        },
    });
    await waitAntiRugArmed(sc);
    const bought = v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token);
    installSellPath(sc, { bought });
    if (opts.keepPoll !== true) sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    const row = sc.graph.db.prepare('SELECT id, trade_id FROM buy_intents WHERE token = ? AND chain = ?').get(sc.token.toLowerCase(), sc.chain) as
        { id: number; trade_id: number | null } | undefined;
    if (!row || row.trade_id !== null) throw new Error(`memoryPosition: no unlinked buy intent (${JSON.stringify(row)})`);
    return { sc, intentId: row.id, ref: { kind: 'intent', intentId: row.id }, bought, clearFault };
}

export interface RunningSell {
    done: () => boolean;
    result: () => boolean | 'threw';
}

/** Start the real executeFullSell of the scenario's token; `result()` is its answer once settled. */
export function startSell(sc: Scenario, reason: FullSellReason, ref: PositionRef, opts: { report?: SellReport; budget?: ExitBudget } = {}): RunningSell {
    let settled = false;
    let value: boolean | 'threw' = 'threw';
    sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, sc.feeTier, reason, ref, `test ${reason}`, opts).then(
        (v) => {
            settled = true;
            value = v;
        },
        () => {
            settled = true;
        },
    );
    return { done: () => settled, result: () => value };
}

/** The wallet's token balance answer: `wallet()` for the bot's wallet, the pool reserve for the pair, 0 otherwise. */
export function walletBalance(sc: Scenario, wallet: () => bigint): void {
    const w = sc.wallet.address.toLowerCase();
    sc.node.setRead(sc.token, 'balanceOf(address)', ({ args }) => {
        const who = String(args[0]).toLowerCase();
        if (who === sc.pair.toLowerCase()) return encodeResult(['uint256'], [sc.reserves.token]);
        return encodeResult(['uint256'], [who === w ? wallet() : 0n]);
    });
}

/** The V2 router's quote on the scenario reserves in both directions, or a revert while `dead()` holds. */
export function routerQuote(sc: Scenario<'v2'>, dead: () => boolean): void {
    sc.node.setRead(sc.dex.routerAddress, 'getAmountsOut(uint256,address[])', ({ args }) => {
        if (dead()) return REVERT_EMPTY;
        const amountIn = args[0] as bigint;
        const selling = (args[1] as string[])[0]?.toLowerCase() === sc.token.toLowerCase();
        const out = selling ? v2AmountOut(amountIn, sc.reserves.token, sc.reserves.weth) : v2AmountOut(amountIn, sc.reserves.weth, sc.reserves.token);
        return encodeResult(['uint256[]'], [[amountIn, out]]);
    });
}

export function alertsSince(from: number): string[] {
    return recordedAlerts()
        .slice(from)
        .map((a) => a.message);
}

/** The wallet's sells of the scenario token submitted at or after node.submitted index `from`. */
export function sellsFrom(sc: Scenario, from: number): DecodedSell[] {
    return sellsSubmitted(sc).filter((s) => sc.node.submitted.findIndex((x) => x.hash === s.hash) >= from);
}

/** The one mined sell of the scenario token submitted at or after `from`. */
export function minedSell(sc: Scenario, from: number): DecodedSell {
    const mined = sellsFrom(sc, from).filter((s) => sc.node.isMined(s.hash));
    const [sell] = mined;
    if (sell === undefined || mined.length !== 1) throw new Error(`minedSell: expected one mined sell, got ${String(mined.length)}`);
    return sell;
}

/** Tokens the wallet's mined sells of the scenario token have sold. */
export function minedSold(sc: Scenario): bigint {
    const router = sellRouterOf(sc);
    return sc.node.submitted.filter((s) => s.status === 'mined').reduce((sum, s) => sum + (decodeSellRaw(s.raw, router, sc.token)?.amountIn ?? 0n), 0n);
}

/** The block a mined transaction is in. */
export function blockOf(sc: Scenario, hash: string): number {
    const b = sc.node.submitted.find((s) => s.hash === hash)?.block;
    if (b == null) throw new Error(`blockOf: ${hash} is not mined`);
    return b;
}

/** A 0-value transaction of the bot's wallet at `nonce`, sent from outside the bot (its owner's own wallet app); its hash. */
export async function walletElsewhere(sc: Scenario, nonce: number): Promise<string> {
    const raw = await sc.wallet.signTransaction({
        type: 2,
        chainId: sc.node.chainId,
        nonce,
        to: sc.wallet.address,
        value: 0n,
        gasLimit: 21_000n,
        maxFeePerGas: 500_000_000_000n,
        maxPriorityFeePerGas: 50_000_000_000n,
    });
    const answer = (await sc.node.handle({ jsonrpc: '2.0', id: 1, method: 'eth_sendRawTransaction', params: [raw] })) as { result?: string; error?: unknown };
    if (typeof answer.result !== 'string') throw new Error(`walletElsewhere: the node refused it: ${JSON.stringify(answer.error)}`);
    return answer.result;
}

/** One empty block per 12 s of fake time until `until()` holds (at most `max` blocks). */
export async function emptyBlocksUntil(sc: Scenario, until: () => boolean, what: string, max = 12): Promise<void> {
    for (let i = 0; i < max && !until(); i++) {
        await stepFor(12_000, 50);
        sc.node.mine({ include: [] });
    }
    await stepFor(1_000, 50);
    if (!until()) throw new Error(`emptyBlocksUntil: ${what} did not happen within ${String(max)} blocks`);
}

export interface SellRow {
    id: number;
    action: string;
    tx_hash: string | null;
    block: number | null;
    amount_in: string;
}

/** The token's sell-side trades rows, oldest first. */
export function sellRows(sc: Scenario): SellRow[] {
    return sc.graph.db
        .prepare("SELECT id, action, tx_hash, block, amount_in FROM trades WHERE token = ? AND chain = ? AND action != 'buy' ORDER BY id")
        .all(sc.token.toLowerCase(), sc.chain) as SellRow[];
}

export function attemptRows(sc: Scenario): Array<{ id: number; kind: string; state: string; outcome: Record<string, unknown> | null }> {
    const rows = sc.graph.db.prepare('SELECT id, kind, state, outcome_json FROM exit_attempts ORDER BY id').all() as Array<{
        id: number;
        kind: string;
        state: string;
        outcome_json: string | null;
    }>;
    return rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        state: r.state,
        outcome: r.outcome_json === null ? null : (JSON.parse(r.outcome_json) as Record<string, unknown>),
    }));
}

/** How many anti-rug registrations the bot has logged (for settleAntiRugArming before a test ends). */
export function antiRugRegistrations(): number {
    return recordedLogs().filter((l) => l.obj?.op === 'antirug.register').length;
}

/** The one log entry of `op` since `from`. */
export function oneOp(op: string, from: number): Record<string, unknown> {
    const found = opEntries(op, from);
    const [entry] = found;
    if (entry === undefined || found.length !== 1) throw new Error(`oneOp: expected one ${op} log, got ${String(found.length)}`);
    return entry;
}
