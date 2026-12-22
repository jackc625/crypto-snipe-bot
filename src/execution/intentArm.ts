import {
    getTradeById,
    upsertExitState,
    getLpBaseline,
    resolveBuyIntent,
    getBuyIntent,
    insertTradeAndLinkIntent,
    insertTradeAndHoldIntent,
    UNRESOLVED_INTENT_STATES,
} from '../infra/db/index.ts';
import type { BuyIntentRow } from '../infra/db/index.ts';
import { ERC20_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import { hasExitMonitorTimer } from '../infra/concurrency/exitManager.ts';
import { startExitMonitor, registerIntentPosition, rebindExitPosition, liveExitState, serializeExitState, type IntentSellRecord } from '../exit/exitEngine.ts';
import { intentRef, positionKey, tradeRef } from '../chain/positionRef.ts';
import type { DexConfig, ChainContext } from '../chain/index.ts';
import { snapshotLpBaseline, readLpBaseline, persistLpBaseline, type LpBaselineReading } from '../anti-rug/lpBaseline.ts';
import { registerAntiRugPosition } from '../anti-rug/detector.ts';
import { rebindAntiRugPosition, getRegisteredPositions } from '../anti-rug/registry.ts';
import { errText, alertErrorText, escalate } from '../infra/escalate.ts';
import { isShuttingDown } from '../infra/shutdownState.ts';
import { recordBuyGas } from './buyRecord.ts';
import {
    type IntentDecision,
    alertOnce,
    intentDex,
    recoveredTradeRow,
    snapshotRecoveredBaseline,
    intentFeeTier,
    closedBuyRow,
    readBuyGas,
    poolForTrade,
    factoryPool,
} from './intentCommon.ts';
import { startClosedRecordWriter } from './closedRecords.ts';
import { once } from '../infra/timers.ts';

// ---------------------------------------------------------------------------
// The outcome of a buy after any error once it was signed (Phase 24 plan 24-10 Task 4, AUD-BUY-002,
// OD-27, OD-6, D-12; review L243@0b6e6a0; plan check rounds 1-3)
//
// One routine decides from chain truth (decideIntent: every recorded hash's receipt, the wallet nonce,
// balanceOf), never "a clean zero-spend failure" by assumption:
//   - landed, its trades row written: the row is kept (never 'failed') and the position armed, the
//     arming retried each block until it holds (ensureArmedWithRetry); one alert names the error.
//   - landed, no trades row: the row is written from chain truth (recordLandedIntent), retried once at
//     once. When the trades table still refuses it (a persistent SQLite fault), the position is armed
//     under its intent identity (armUnderIntent): the exit monitor keeps its state in memory, anti-rug
//     judges it against an LP baseline read from the chain and held in memory (lp_baseline references
//     trades(id)); the intent stays unresolved, so it keeps counting as an open buy, and its watcher
//     retries the trades insert each block. When the insert succeeds, the row, its exit_state seed
//     (from the in-memory monitor state) and its LP baseline (its original snapshot_block kept) are
//     written in one transaction and the monitor and the anti-rug registration are rebound to the
//     trade id in the same synchronous step (rebindIntentPosition). A restart while the fault holds
//     recovers it the same way at boot (reconcileBuyIntents).
//   - a position that closes while armed under its intent identity (its sell landed; its sell row is
//     refused too) resolves its intent 'landed' with reason 'closed-before-row: <sell hash>' in the
//     close's own synchronous step (onIntentPositionClosed), so it stops counting and no retry or
//     boot reconciliation can write a 'pending' row for it; a contained writer then writes its closed
//     records once per block until the trades table accepts them (one transaction: the buy row
//     'sold', its buy gas and position units, its sell rows linked by buy_trade_id, the intent's
//     trade_id). At boot an intent left that way is written from chain truth (its buy receipt and the
//     sell receipts its reason names) by the same writer (reconcileClosedBeforeRowIntents).
//   - not landed with every recorded window passed and the nonce unused: a fail-clean, truthfully.
//   - could still land, or unknown: left open and re-checked each block (watchIntent); while a
//     signed buy's window is open its nonce lock is kept (holdWhileBuyCanLand).
// ---------------------------------------------------------------------------

/** What chain truth says landed for an intent: the receipt's hash (or, held, the latest recorded hash). */
interface LandedTruth {
    hash: string;
    block: number | null;
    /** true: the nonce is used and the token held, but no receipt is visible yet (held-receipt-pending). */
    held: boolean;
    /** The token units the receipt's Transfer logs paid the wallet, when known. */
    received: bigint | null;
    /** The wallet's balance, when the caller read it. */
    balance: bigint | null;
}

/** A position armed under its intent identity (no trades row yet). */
interface IntentArmed {
    ctx: ChainContext;
    dex: DexConfig;
    baseline: LpBaselineReading | null;
    buyHash: string;
    buyBlock: number | null;
    originalTokenAmount: bigint;
}

const intentArmed = new Map<number, IntentArmed>();

/**
 * Record a landed intent from chain truth (D-12): the trades row and the intent link (or the
 * held-receipt-pending hold) in one transaction, retried once at once; a position already armed under
 * its intent identity is rebound in the same step. Returns the decision; never throws for a refused
 * write (it arms under the intent identity instead).
 */
export async function recordLandedIntent(ctx: ChainContext, row: BuyIntentRow, landed: LandedTruth, live: boolean): Promise<IntentDecision> {
    const tradeRow = recoveredTradeRow(ctx, row, landed.hash, landed.block);
    const write = (also?: (tradeId: number) => void): number =>
        landed.held ? insertTradeAndHoldIntent(row.id, tradeRow, also) : insertTradeAndLinkIntent(row.id, tradeRow, also);
    const armed = intentArmed.get(row.id);
    if (armed) {
        // The per-block retry of a position armed under its intent identity.
        let tradeId: number;
        try {
            tradeId = write((id) => {
                seedReboundPosition(row.id, id, armed);
            });
        } catch (err) {
            ctx.log.warn(
                { err, op: 'buy.intent.trades-retry-failed', intentId: row.id, token: row.token },
                'The trades row of a position armed under its buy intent still cannot be written; retried at the next block',
            );
            return { kind: 'intent' };
        }
        rebindIntentPosition(ctx, row, tradeId, armed, landed.held);
        return landed.held ? { kind: 'held', tradeId } : { kind: 'recovered', tradeId };
    }
    // Plan 24-10 Task 5 (AUD-ANTIRUG-027, OD-27, D-12, D-66): the LP baseline is read before the trades
    // row and stored in the same transaction, so a kill right after this write cannot leave the
    // recovered position without its anti-rug baseline. A failed read writes the row without it; the
    // arming below takes the snapshot once more and alerts if that fails too.
    const dex = intentDex(ctx, row);
    let baseline: LpBaselineReading | null = null;
    if (dex && row.pair_or_pool) {
        try {
            baseline = await readLpBaseline(ctx, dex, row.pair_or_pool, intentFeeTier(row));
        } catch (err) {
            ctx.log.warn(
                { err, op: 'antirug.baseline-read-failed', intentId: row.id, pair: row.pair_or_pool },
                'The LP baseline of a recovered buy could not be read before its trades row was written; the arming takes the snapshot once more',
            );
        }
    }
    const readBaseline = baseline;
    const storeBaseline = readBaseline
        ? (id: number): void => {
              persistLpBaseline(id, readBaseline);
          }
        : undefined;
    let tradeId: number | null = null;
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 2 && tradeId === null; attempt++) {
        try {
            tradeId = write(storeBaseline);
        } catch (err) {
            lastErr = err;
            ctx.log.error(
                { err, op: 'buy.intent.trades-write-failed', intentId: row.id, token: row.token, hash: landed.hash, attempt },
                'The trades row of a landed buy could not be written',
            );
        }
    }
    if (tradeId === null) {
        const now = getBuyIntent.get(row.id);
        if (!now || !(UNRESOLVED_INTENT_STATES as readonly string[]).includes(now.state)) return { kind: 'resolved', state: 'landed' };
        await armUnderIntent(ctx, row, landed, lastErr);
        return { kind: 'intent' };
    }
    if (landed.held) {
        ctx.log.warn(
            {
                op: 'buy.intent.held-receipt-pending',
                intentId: row.id,
                tradeId,
                token: row.token,
                balance: landed.balance?.toString() ?? null,
                hash: landed.hash,
                unconfirmed: true,
            },
            'The buy nonce is consumed and the token is held, but no receipt is visible yet: tracked and armed from chain truth; the intent stays open until a receipt confirms it',
        );
        alertOnce(
            ctx,
            row.id,
            'recovered',
            `*[BUY RECOVERED]* \`${row.token}\` on ${ctx.chain.name}: the wallet holds ${landed.balance?.toString() ?? 'some'} of the token from a buy whose receipt is not visible yet (last hash ${landed.hash}, unconfirmed); tracked (trade ${tradeId}) and armed, re-checked each block.`,
        );
    } else {
        ctx.log.warn(
            {
                op: 'buy.intent.recovered',
                intentId: row.id,
                tradeId,
                token: row.token,
                hash: landed.hash,
                block: landed.block,
                received: landed.received?.toString() ?? null,
            },
            'A buy that landed with no trades row was recovered from chain truth: trades row written, position armed',
        );
        alertOnce(
            ctx,
            row.id,
            'recovered',
            `*[BUY RECOVERED]* \`${row.token}\` on ${ctx.chain.name}: the buy ${landed.hash} landed in block ${String(landed.block)} while no trades row existed; recorded from chain truth (trade ${tradeId}) and armed.`,
        );
    }
    if (live) await ensureArmedWithRetry(ctx, row, tradeId, landed.held ? null : landed.hash);
    else {
        if (!readBaseline) await snapshotRecoveredBaseline(ctx, row, tradeId);
        if (!landed.held) await recordBuyGas(ctx, tradeId, landed.hash);
    }
    return landed.held ? { kind: 'held', tradeId } : { kind: 'recovered', tradeId };
}

/**
 * Arm a landed position under its intent identity (D-12, review L243@0b6e6a0): its trades row cannot
 * be written, so the exit monitor runs with its state in memory and anti-rug judges it against a
 * baseline read from the chain now and held in memory. One alert names the write error and says the
 * position is monitored in memory. The intent stays unresolved (it keeps counting as an open buy, and
 * its watcher retries the trades insert each block). A failed chain read throws (the caller's re-check
 * is then inconclusive and runs again at the next block).
 */
async function armUnderIntent(ctx: ChainContext, row: BuyIntentRow, landed: LandedTruth, cause: unknown): Promise<void> {
    const ref = intentRef(row.id);
    const dex = intentDex(ctx, row);
    if (!dex) {
        escalate(
            ctx,
            'buy.intent.arm-failed',
            new Error(`no configured DEX ${String(row.dex_name)}`),
            `LANDED BUY NOT ARMED for ${row.token} (buy intent ${row.id}): its trades row cannot be written and its DEX is unknown; check the wallet by hand`,
            { intentId: row.id },
        );
        return;
    }
    const balance: bigint =
        landed.balance ??
        (await readContract(ctx, {
            address: row.token,
            abi: ERC20_ABI,
            fn: 'balanceOf',
            args: [ctx.wallet.address],
            runner: ctx.httpProvider,
            role: 'held',
        }));
    // Plan 24-25 Task 4 (AUD-BUY-049, WR-04): an intent with no pool recorded is still armed (the exit
    // monitor needs none); anti-rug reads the pool from the factory, and a failed read is handled as a
    // failed baseline read (alerted once; the position has no anti-rug).
    let pool: string | null = row.pair_or_pool;
    let baseline: LpBaselineReading | null = null;
    try {
        pool ??= await factoryPool(ctx, dex, row.token, intentFeeTier(row));
        baseline = await readLpBaseline(ctx, dex, pool, intentFeeTier(row));
    } catch (err) {
        ctx.log.error(
            { err, op: 'antirug.baseline-snapshot-failed', intentId: row.id, pair: row.pair_or_pool },
            'Anti-rug baseline read failed for a position armed under its buy intent; position UNMONITORED by anti-rug',
        );
        alertOnce(
            ctx,
            row.id,
            'antirug-not-armed',
            `*[ANTI-RUG NOT ARMED]* ${ctx.chain.name} — token ${row.token.toLowerCase()} (buy intent ${row.id}, no trade row yet) has NO anti-rug protection: its LP baseline could not be read (${errText(err)}). The exit monitor still runs; check the position.`,
        );
    }
    const armed: IntentArmed = { ctx, dex, baseline, buyHash: landed.hash, buyBlock: landed.block, originalTokenAmount: balance };
    intentArmed.set(row.id, armed);
    registerIntentPosition(row.id, (sells) => {
        onIntentPositionClosed(ctx, row.id, sells);
    });
    const reason = errText(cause);
    ctx.log.error(
        { op: 'buy.intent.armed-in-memory', intentId: row.id, token: row.token, hash: landed.hash, position: positionKey(ref), reason },
        'A landed buy whose trades row cannot be written: armed under its buy intent (exit monitor and anti-rug in memory); the trades row is retried each block',
    );
    alertOnce(
        ctx,
        row.id,
        'bookkeeping',
        `*[BUY LANDED — RECORD NOT WRITTEN]* \`${row.token}\` on ${ctx.chain.name}: the buy ${landed.hash} landed, but its trades row could not be written (${reason}). The position is monitored in memory under buy intent ${row.id} (exit monitor and anti-rug); the row is retried each block.`,
    );
    await startExitMonitor(ctx, dex, row.token, intentFeeTier(row), ctx.chain.snipeAmount, ref, balance);
    if (baseline && pool) await registerAntiRugPosition(ctx, dex, row.token, pool, ref, intentFeeTier(row), baseline);
}

/** Inside the trades-insert transaction of a rebind: the exit_state seed and the LP baseline for the new id. */
function seedReboundPosition(intentId: number, tradeId: number, armed: IntentArmed): void {
    const state = liveExitState(intentRef(intentId));
    if (state) upsertExitState.run(serializeExitState({ ...state, ref: undefined, tradeId }));
    if (armed.baseline) persistLpBaseline(tradeId, armed.baseline);
}

/** Right after that transaction, in the same synchronous step: the monitor and anti-rug move to the trade id. */
function rebindIntentPosition(ctx: ChainContext, row: BuyIntentRow, tradeId: number, armed: IntentArmed, held: boolean): void {
    const from = intentRef(row.id);
    const monitor = rebindExitPosition(ctx.chain.name, from, tradeId);
    const antiRug = rebindAntiRugPosition(ctx.chain.name, from, tradeRef(tradeId));
    intentArmed.delete(row.id);
    ctx.log.warn(
        { op: 'buy.intent.rebound', intentId: row.id, tradeId, token: row.token, monitor, antiRug, held },
        'The trades row of a position armed under its buy intent is written: exit_state seeded, LP baseline stored, monitor and anti-rug rebound to the trade row',
    );
    alertOnce(
        ctx,
        row.id,
        'rebound',
        `*[BUY RECORDED]* \`${row.token}\` on ${ctx.chain.name}: the trades row of the buy monitored in memory is now written (trade ${tradeId}); exit monitor and anti-rug continue on it.`,
    );
    if (!held) void recordBuyGas(ctx, tradeId, armed.buyHash);
}

/**
 * Arm a landed position that has its trades row (idempotent: an exit monitor or anti-rug registration
 * already in place is kept), retried once per block until it holds; it stops once the row is no longer
 * an open buy or a shutdown began. Records the buy gas once armed. Contained: never throws (D-01).
 */
export function ensureArmedWithRetry(ctx: ChainContext, row: BuyIntentRow, tradeId: number, buyHash: string | null): Promise<void> {
    const ref = tradeRef(tradeId);
    const attempt = async (): Promise<void> => {
        const trade = getTradeById.get(tradeId) as { status: string; action: string } | undefined;
        if (!trade || trade.action !== 'buy' || trade.status !== 'pending') return;
        const dex = intentDex(ctx, row);
        if (!dex) {
            escalate(
                ctx,
                'buy.intent.arm-failed',
                new Error(`no configured DEX ${String(row.dex_name)}`),
                `LANDED BUY NOT ARMED for ${row.token} (trade ${tradeId})`,
                { intentId: row.id, tradeId },
            );
            return;
        }
        // Plan 24-25 Task 4 (AUD-BUY-049, WR-04): the exit monitor needs no pool, so it starts whenever the
        // DEX is known (was: nothing armed, and no retry, when the intent recorded no pool, as a deliberate
        // buy whose pair read failed leaves it). Anti-rug resolves the pool from the factory when the intent
        // has none (poolForTrade); a failed resolve alerts once and is retried each block like any arming step.
        if (!hasExitMonitorTimer(ctx.chain.name, row.token, positionKey(ref))) {
            const balance = await readContract(ctx, {
                address: row.token,
                abi: ERC20_ABI,
                fn: 'balanceOf',
                args: [ctx.wallet.address],
                runner: ctx.httpProvider,
                role: 'held',
            });
            await startExitMonitor(ctx, dex, row.token, intentFeeTier(row), ctx.chain.snipeAmount, ref, balance);
        }
        if (!getRegisteredPositions(ctx.chain.name).some((p) => positionKey(p.ref) === positionKey(ref))) {
            let pool: string;
            try {
                pool = row.pair_or_pool ?? (await poolForTrade(ctx, dex, tradeId, row.token, intentFeeTier(row)));
            } catch (err) {
                alertOnce(
                    ctx,
                    row.id,
                    'antirug-no-pool',
                    `*[ANTI-RUG NOT ARMED]* ${ctx.chain.name} — token ${row.token.toLowerCase()} (trade ${tradeId}) has NO anti-rug protection yet: its pool was not recorded and the factory read failed (${alertErrorText(err)}). The exit monitor runs; the pool is retried each block.`,
                );
                throw err;
            }
            if (!getLpBaseline.get(tradeId)) await snapshotLpBaseline(ctx, dex, tradeId, pool, intentFeeTier(row));
            await registerAntiRugPosition(ctx, dex, row.token, pool, ref, intentFeeTier(row));
        }
        if (buyHash) await recordBuyGas(ctx, tradeId, buyHash);
        ctx.log.info({ op: 'buy.outcome.armed', intentId: row.id, tradeId, token: row.token }, 'The landed buy is armed (exit monitor and anti-rug)');
    };
    const run = (): Promise<void> =>
        attempt().catch((err: unknown) => {
            ctx.log.warn(
                { err, op: 'buy.outcome.arm-retry', intentId: row.id, tradeId, token: row.token },
                'Arming the landed buy failed; retried at the next block',
            );
            if (isShuttingDown()) return;
            once('buy.arm-retry', ctx.chain.blockTimeMs ?? 12_000, () => void run(), { unref: true });
        });
    // The returned promise settles once the first attempt did (armed, or its retry scheduled).
    return run();
}

/**
 * The close hook of a position armed under its intent identity (exitEngine teardownIntentClose), in the
 * close's synchronous step: the intent is resolved 'landed' with reason closed-before-row naming its
 * sells, so it stops counting as an open buy and nothing writes a pending row for it (the watcher stops,
 * and insertTradeAndLinkIntent refuses a resolved intent); then the closed-record writer starts.
 */
function onIntentPositionClosed(ctx: ChainContext, intentId: number, sells: IntentSellRecord[]): void {
    const armed = intentArmed.get(intentId);
    intentArmed.delete(intentId);
    const full = sells.filter((x) => x.row.action === 'sell' && x.row.txHash).map((x) => x.row.txHash as string);
    const partials = sells.filter((x) => x.row.action === 'partial_sell' && x.row.txHash).map((x) => x.row.txHash as string);
    const reason = `closed-before-row: ${full[full.length - 1] ?? 'no-sell'}${partials.length ? ` partials=${partials.join(',')}` : ''}`;
    resolveBuyIntent.run({ id: intentId, state: 'landed', reason });
    const row = getBuyIntent.get(intentId);
    ctx.log.warn(
        { op: 'buy.intent.closed-before-row', intentId, token: row?.token, reason, sells: sells.length },
        'A position monitored under its buy intent closed before its trades row was written: intent resolved; its closed records are written once the trades table accepts them',
    );
    if (!row || !armed) {
        escalate(
            ctx,
            'buy.intent.closed-records-unknown',
            new Error(`intent ${intentId} has no arming record`),
            `CLOSED POSITION RECORDS NOT WRITTEN for buy intent ${intentId}: check its trades by hand`,
            { intentId },
        );
        return;
    }
    startClosedRecordWriter(ctx, row, async () => {
        const gas = await readBuyGas(ctx, armed.buyHash);
        return {
            buyRow: closedBuyRow(ctx, row, armed.buyHash, armed.buyBlock),
            buyGasWei: gas,
            units: armed.originalTokenAmount.toString(),
            sells: sells.map((x) => ({ row: x.row, rowId: x.rowId })),
        };
    });
}
