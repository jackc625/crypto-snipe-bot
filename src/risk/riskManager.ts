// src/riskManager.ts
// Standalone risk gate module. All six risk controls checked in canSnipe() (the sixth, the per-chain capital cap, plan 24-09 Task 10).
// DB-backed state for positions/exposure/loss; in-memory Map for cooldowns (ephemeral per D-09).

import { getOpenPositionCount, positionsForRisk, selectUnresolvedIntents, type RiskBuyRow, type RiskSellRow } from '../infra/db/index.ts';
import { ethers } from 'ethers';
import { buyCostWei, buyGasWei, ethNumberToWei, gasWei, positionTokenUnits, sellProceedsWei, soldTokenUnits, weiToEth } from '../infra/amounts.ts';
import { knownCurrencyOf, nativeCurrencyOf } from '../chain/nativeCurrency.ts';

export { nativeCurrencyOf };
import { logger } from '../infra/logger.ts';
import { readEnvNumber, readOptionalEnvNumber } from '../config/envNumber.ts';

// --- Types (Research Pattern 1: result object, not boolean) ---

export interface RiskCheckResult {
    allowed: boolean;
    reason?: string; // 'position_size' | 'daily_loss_limit' | 'max_positions' | 'cooldown' | 'exposure_cap' | 'max-capital' | 'risk_data_unreadable'
    details?: string; // Human-readable for Telegram alert
}

// --- Config (Research Pattern 4: flat env vars with sensible defaults) ---

interface RiskConfig {
    maxOpenPositions: number;
    maxTotalExposure: number;
    dailyLossPct: number;
    snipeCooldownMs: number;
    maxPositionSize: number | null;
}

// Phase 24 plan 24-09 Task 1 (AUD-DB-001, OD-25, D-19, D-20): every limit is read through the one
// strict parser (src/utils/envNumber.ts), once, when this module loads. Unset or empty means the
// documented default (unchanged); a malformed or out-of-range value (`abc`, `10abc`, `NaN`) throws
// EnvNumberError naming the key, so loading the risk gate, and with it the bot's start, refuses
// instead of running with a limit that every comparison silently passes. MAX_POSITION_SIZE stays
// optional: unset means no extra cap (null), never an invented default (review L221@0b6e6a0).
function loadRiskConfig(): RiskConfig {
    return {
        maxOpenPositions: readEnvNumber('MAX_OPEN_POSITIONS'),
        maxTotalExposure: readEnvNumber('MAX_TOTAL_EXPOSURE'),
        dailyLossPct: readEnvNumber('DAILY_LOSS_PCT'),
        snipeCooldownMs: readEnvNumber('SNIPE_COOLDOWN_MS'),
        maxPositionSize: readOptionalEnvNumber('MAX_POSITION_SIZE'),
    };
}

const riskConfig = loadRiskConfig();

// --- Cooldown State (in-memory, ephemeral by design per D-09) ---

const lastSnipeTime = new Map<string, number>(); // chain name -> Date.now() timestamp

// --- Logger ---

const log = logger.child({ module: 'riskManager' });

// --- Cost-basis risk formulas ---
// Phase 24 plan 24-09 Task 9 (AUD-DB-013, OD-58, D-21): daily loss is computed per position on cost
// basis, exposure is the cost still deployed, buy gas is counted, and the exposure cap is compared per
// currency (ETH and BNB never summed). Every share of a position's cost comes from ONE function,
// positionCostShares, which reads only the position's buy row and the sell-side rows linked to it by
// buy_trade_id (src/utils/db.ts positionsForRisk), never exit_state, so it gives the same shares
// before and after the genuine close deletes the exit_state row. Sums are BigInt over rows.

/** One sell-side row's charge: its share of the position's cost and of its buy gas, in wei. */
export interface CostShare {
    row: RiskSellRow;
    costWei: bigint;
    buyGasWei: bigint;
}

/**
 * The share of the position's cost (and buy gas) each of its sell-side rows is charged, in sell
 * order. A row's share is its sold token units over the buy row's position_token_units (both token
 * base units; the cost is multiplied first, so nothing rounds to 0), capped so the running total never
 * exceeds the whole. The position's closing row (its last sell-side row once the buy row is 'sold',
 * including a zero-balance close) takes what is left, so a closed position's charges sum to exactly
 * its cost and buy gas. A row whose units are unknown, or a position whose total is unknown, takes the
 * whole remaining share at that row (fail closed: the loss counts early, never late).
 */
export function positionCostShares(buyRow: RiskBuyRow, sellRows: readonly RiskSellRow[]): CostShare[] {
    const cost = buyCostWei(buyRow);
    const gas = buyGasWei(buyRow);
    const total = positionTokenUnits(buyRow);
    const closed = buyRow.status === 'sold';
    let chargedCost = 0n;
    let chargedGas = 0n;
    return sellRows.map((row, i): CostShare => {
        const units = soldTokenUnits(row);
        const remainder = (closed && i === sellRows.length - 1) || total === null || total <= 0n || units === null;
        let rowCost: bigint;
        let rowGas: bigint;
        if (remainder) {
            rowCost = cost - chargedCost;
            rowGas = gas - chargedGas;
        } else {
            rowCost = (cost * units) / total;
            rowGas = (gas * units) / total;
            if (chargedCost + rowCost > cost) rowCost = cost - chargedCost;
            if (chargedGas + rowGas > gas) rowGas = gas - chargedGas;
        }
        chargedCost += rowCost;
        chargedGas += rowGas;
        return { row, costWei: rowCost, buyGasWei: rowGas };
    });
}

/** A charged row's realized P&L in wei: proceeds - its cost share - its buy-gas share - its own gas. */
function sharePnlWei(share: CostShare): bigint {
    return (sellProceedsWei(share.row) ?? 0n) - share.costWei - share.buyGasWei - gasWei(share.row);
}

/**
 * RISK-02: realized losses on a chain over sell-side rows at or after `sinceSec`, in wei (zero or
 * negative): each losing row's cost-basis P&L (proceeds - its share of cost and buy gas - its own
 * gas) where that is below zero; a profitable row does not offset a losing one (as before). A
 * sell-side row linked to no buy is charged no cost (only its own gas against its proceeds).
 */
export function dailyRealizedLossWei(chainName: string, sinceSec: number): bigint {
    const { positions, unlinked } = positionsForRisk();
    let total = 0n;
    for (const { buy, sells } of positions) {
        if (buy.chain !== chainName || sells.length === 0) continue;
        for (const share of positionCostShares(buy, sells)) {
            if (share.row.timestamp < sinceSec) continue;
            const pnl = sharePnlWei(share);
            if (pnl < 0n) total += pnl;
        }
    }
    for (const row of unlinked) {
        if (row.chain !== chainName || row.timestamp < sinceSec) continue;
        const pnl = (sellProceedsWei(row) ?? 0n) - gasWei(row);
        if (pnl < 0n) total += pnl;
    }
    return total;
}

/**
 * The cost still deployed in each open (pending) position, in wei, by buy row id order.
 *
 * Phase 24 plan 24-23 Task 5 (AUD-DB-032, WR-33): when the share already sold cannot be computed
 * (the position's token total is unknown or 0, or a linked sell-side row's sold units are unknown),
 * nothing is subtracted: the whole buy cost stays deployed. positionCostShares charges the remaining
 * cost to such a row, which is fail closed for the daily loss (the loss counts early) but would read
 * the position as gone for exposure; for the caps, fail closed means still deployed. The daily loss
 * is unchanged.
 */
function openPositionExposures(): Array<{ chain: string; wei: bigint }> {
    const out: Array<{ chain: string; wei: bigint }> = [];
    for (const { buy, sells } of positionsForRisk().positions) {
        if (buy.status !== 'pending') continue;
        const total = positionTokenUnits(buy);
        const unknown = total === null || total <= 0n || sells.some((s) => soldTokenUnits(s) === null);
        let charged = 0n;
        if (!unknown) for (const share of positionCostShares(buy, sells)) charged += share.costWei;
        out.push({ chain: buy.chain, wei: buyCostWei(buy) - charged });
    }
    return out;
}

/** Deployed capital per chain, in wei (chains with no open position are absent). */
export function exposureWeiByChain(): Record<string, bigint> {
    const out: Record<string, bigint> = {};
    for (const p of openPositionExposures()) out[p.chain] = (out[p.chain] ?? 0n) + p.wei;
    return out;
}

/**
 * Deployed capital per native currency, in wei (ETH and BNB kept apart, D-21). A chain the currency
 * table does not know is listed under its own name.
 */
export function exposureWeiByCurrency(): Record<string, bigint> {
    const out: Record<string, bigint> = {};
    for (const p of openPositionExposures()) {
        const cur = knownCurrencyOf(p.chain) ?? p.chain;
        out[cur] = (out[cur] ?? 0n) + p.wei;
    }
    return out;
}

/**
 * The deployed capital a new buy on `chainName` is compared against, in wei: the open positions of
 * every chain with the same native currency (ETH chains together, BNB apart, D-21). A chain whose
 * currency is not known could be in any currency, so it is never left out (fail closed): its open
 * positions count against every currency, and a buy on it is compared against everything deployed.
 */
export function exposureWeiCountedFor(chainName: string): bigint {
    const cur = knownCurrencyOf(chainName);
    let total = 0n;
    for (const p of openPositionExposures()) {
        const pc = knownCurrencyOf(p.chain);
        if (cur === null || pc === null || pc === cur) total += p.wei;
    }
    return total;
}

/** One point of the dashboard P&L series: a sell-side row's cost-basis P&L, in wei. */
export interface PnLEvent {
    sellTime: number;
    sellId: number;
    chain: string;
    token: string;
    action: string;
    pnlWei: bigint;
}

/**
 * The dashboard P&L series (Phase 10 D-07): one event per sell-side row at or after `fromSec`, its
 * cost-basis P&L from positionCostShares (a row linked to no buy: proceeds - its gas), in sell time
 * then id order.
 */
export function pnlEvents(fromSec?: number): PnLEvent[] {
    const { positions, unlinked } = positionsForRisk();
    const out: PnLEvent[] = [];
    const push = (row: RiskSellRow, pnlWei: bigint): void => {
        if (fromSec !== undefined && row.timestamp < fromSec) return;
        out.push({ sellTime: row.timestamp, sellId: row.id, chain: row.chain, token: row.token, action: row.action, pnlWei });
    };
    for (const { buy, sells } of positions) {
        if (sells.length === 0) continue;
        for (const share of positionCostShares(buy, sells)) push(share.row, sharePnlWei(share));
    }
    for (const row of unlinked) push(row, (sellProceedsWei(row) ?? 0n) - gasWei(row));
    out.sort((x, y) => x.sellTime - y.sellTime || x.sellId - y.sellId);
    return out;
}

// --- Public API ---

/**
 * Gate function: checks all 6 risk rules in sequence. First failure returns.
 * Called BEFORE expensive safety API calls (anti-pattern guidance: fast-fail).
 *
 * @param chainName - Chain identifier (e.g. 'eth', 'bsc')
 * @param amountNative - Snipe amount in native currency (e.g. '0.01')
 * @param maxCapitalNative - Per-chain max capital from ChainConfig (e.g. '1.0')
 */
// --- Reservations and in-flight buys (plan 24-10 Task 7, AUD-BUY-010, OD-28, D-13; AC-30) ---
//
// A buy handler reserves its open-position slot and its exposure synchronously, before its first
// await (reserveRiskBudget runs canSnipe and records the reservation in the same synchronous step),
// so concurrent handlers for different tokens can never all pass the caps. One hand-over rule keeps
// each buy counted exactly once (review L244@0b6e6a0): the reservation is released in the SAME
// synchronous step that inserts the buy's intent row (inside the nonce lock, src/bot.ts submitBuyTx);
// the intent then counts (states claimed, signed and held-receipt-pending, the set
// selectUnresolvedIntents selects, while its trade_id is NULL) until the trades-insert transaction
// sets its trade_id, after which the trades row counts; an intent resolved not-landed or reverted
// stops counting at resolution, and a landed one never counts. A handler that never reached an
// intent releases its reservation when it returns (releaseRiskBudget in its finally), whatever ended
// it (a skip, a gate, a failure, NONCE_LOCK_PREEMPTED or a lock wait that gave up).

/** A buy's reserved slot and exposure (one open position, `wei` of exposure on `chain`). */
export interface RiskReservation {
    readonly id: number;
    readonly chain: string;
    readonly wei: bigint;
    released: boolean;
}

const reservations = new Map<number, RiskReservation>();
let nextReservationId = 1;

/**
 * The in-flight buys counted beside the open trades rows: live reservations (but `exclude`) and unresolved
 * intents with no trades row yet (but the intent `excludeIntentId`: plan 24-25 Task 1, AUD-BUY-044, the
 * deliberate buy's own intent when its public leg re-runs the guards, as its amount is counted by itself).
 */
function inFlightBuys(exclude: RiskReservation | null, excludeIntentId: number | null = null): Array<{ chain: string; wei: bigint }> {
    const out: Array<{ chain: string; wei: bigint }> = [];
    for (const r of reservations.values()) if (r !== exclude) out.push({ chain: r.chain, wei: r.wei });
    for (const intent of selectUnresolvedIntents.all()) {
        if (intent.trade_id !== null) continue;
        if (excludeIntentId !== null && intent.id === excludeIntentId) continue;
        // Integer text in wei; anything else throws, which canSnipe turns into a refusal (fail closed).
        out.push({ chain: intent.chain, wei: BigInt(intent.amount_in_wei) });
    }
    return out;
}

/**
 * What canSnipe compares with its caps for a buy on `chainName`: the open positions, the exposure
 * in the chain's currency and the chain's deployed capital, with every in-flight buy counted once.
 */
export function riskCountedInputs(
    chainName: string,
    exclude: RiskReservation | null = null,
): { openPositions: number; exposureWei: bigint; chainDeployedWei: bigint } {
    return {
        openPositions: countedOpenPositions(exclude),
        exposureWei: countedExposureWei(chainName, exclude),
        chainDeployedWei: countedChainDeployedWei(chainName, exclude),
    };
}

// Each part is computed only where canSnipe's check reads it, so the order of its checks is kept (the
// open-position count reads no stored amount, as before).

function countedOpenPositions(exclude: RiskReservation | null, excludeIntentId: number | null = null): number {
    return (getOpenPositionCount.get() as { count: number }).count + inFlightBuys(exclude, excludeIntentId).length;
}

function countedExposureWei(chainName: string, exclude: RiskReservation | null, excludeIntentId: number | null = null): bigint {
    const cur = knownCurrencyOf(chainName);
    let total = exposureWeiCountedFor(chainName);
    for (const p of inFlightBuys(exclude, excludeIntentId)) {
        const pc = knownCurrencyOf(p.chain);
        if (cur === null || pc === null || pc === cur) total += p.wei;
    }
    return total;
}

function countedChainDeployedWei(chainName: string, exclude: RiskReservation | null, excludeIntentId: number | null = null): bigint {
    let total = exposureWeiByChain()[chainName] ?? 0n;
    for (const p of inFlightBuys(exclude, excludeIntentId)) if (p.chain === chainName) total += p.wei;
    return total;
}

/**
 * Check the caps and, when they pass, reserve this buy's slot and exposure in the same synchronous
 * step (D-13). Returns the check's result and the reservation (null when refused).
 */
export function reserveRiskBudget(
    chainName: string,
    amountNative: string,
    maxCapitalNative: string,
    opts: { force?: boolean } = {},
): { result: RiskCheckResult; reservation: RiskReservation | null } {
    const result = canSnipe(chainName, amountNative, maxCapitalNative);
    // Plan 24-13 Task 2 (AUD-SCRIPTS-004, OD-69, D-26, D-13; review L313@0b6e6a0): the deliberate buy's
    // reservation is taken with force, so it is recorded even over a cap (it still blocks the snipes while
    // the operator types) and a cap it exceeds is reported by evaluateDeliberateBuyGuards as a guard the
    // operator may override by name; a plain reservation would refuse at a full cap and leave no override.
    // A function parameter only the deliberate flow passes (no env, flag or config reaches it).
    if (!result.allowed && opts.force !== true) return { result, reservation: null };
    const reservation: RiskReservation = { id: nextReservationId++, chain: chainName, wei: ethers.parseEther(amountNative), released: false };
    reservations.set(reservation.id, reservation);
    return { result, reservation };
}

/** Release a reservation (idempotent; null is a no-op). */
export function releaseRiskBudget(reservation: RiskReservation | null | undefined): void {
    if (!reservation || reservation.released) return;
    reservation.released = true;
    reservations.delete(reservation.id);
}

export function canSnipe(chainName: string, amountNative: string, maxCapitalNative: string, opts: { exclude?: RiskReservation | null } = {}): RiskCheckResult {
    // Phase 24 plan 24-09 Task 8 (AUD-DB-002, OD-58, D-21): every comparison is wei with wei. A stored
    // amount that cannot be read (a wrong-unit row) refuses the snipe and logs why: fail closed, never
    // a limit read as 0 and never a crash of the listener.
    try {
        return canSnipeChecked(chainName, amountNative, maxCapitalNative, opts.exclude ?? null);
    } catch (err) {
        const result: RiskCheckResult = {
            allowed: false,
            reason: 'risk_data_unreadable',
            details: `Risk data unreadable: ${err instanceof Error ? err.message : String(err)}`,
        };
        log.error({ chain: chainName, reason: result.reason, err }, 'Risk check failed');
        return result;
    }
}

function canSnipeChecked(chainName: string, amountNative: string, maxCapitalNative: string, exclude: RiskReservation | null): RiskCheckResult {
    const amountWei = ethers.parseEther(amountNative);
    const amount = parseFloat(amountNative);

    // Check 1: Position size (RISK-01, D-01/D-02)
    // If maxPositionSize is set, reject if snipe amount exceeds hard cap.
    // Per D-02: reject entirely, never auto-reduce.
    if (riskConfig.maxPositionSize !== null && amount > riskConfig.maxPositionSize) {
        const result: RiskCheckResult = {
            allowed: false,
            reason: 'position_size',
            details: `Position size ${amountNative} exceeds max ${riskConfig.maxPositionSize}`,
        };
        log.warn({ chain: chainName, reason: result.reason, details: result.details }, 'Risk check failed');
        return result;
    }

    // Check 2: Daily loss circuit breaker (RISK-02, D-04/D-05/D-06/D-07)
    // Query realized losses in rolling 24h window for this chain.
    // Only halts new snipes; existing positions keep monitoring (D-07).
    const oneDayAgo = Math.floor(Date.now() / 1000) - 86400;
    const lossWei = dailyRealizedLossWei(chainName, oneDayAgo);
    const lossThresholdWei = -dailyLossThresholdWei(maxCapitalNative);

    if (lossWei <= lossThresholdWei) {
        const result: RiskCheckResult = {
            allowed: false,
            reason: 'daily_loss_limit',
            details: `Daily loss on ${chainName}: ${Math.abs(weiToEth(lossWei)).toFixed(4)} exceeds ${riskConfig.dailyLossPct}% of ${maxCapitalNative}`,
        };
        log.warn({ chain: chainName, reason: result.reason, details: result.details }, 'Risk check failed');
        return result;
    }

    // Check 3: Open positions (RISK-03, D-08/D-10)
    // Global count across all chains.
    // Plan 24-10 Task 7 (AUD-BUY-010, D-13): each cap counts the open trades rows plus every in-flight
    // buy (reservations but `exclude`, and unresolved intents with no trades row yet), each once.
    const openPositions = countedOpenPositions(exclude);
    if (openPositions >= riskConfig.maxOpenPositions) {
        const result: RiskCheckResult = {
            allowed: false,
            reason: 'max_positions',
            details: `Open positions (${openPositions}) at limit (${riskConfig.maxOpenPositions})`,
        };
        log.warn({ chain: chainName, reason: result.reason, details: result.details }, 'Risk check failed');
        return result;
    }

    // Check 4: Cooldown (RISK-04, D-09)
    // Per-chain cooldown. Different chains can snipe concurrently.
    const lastTime = lastSnipeTime.get(chainName);
    if (lastTime !== undefined && Date.now() - lastTime < riskConfig.snipeCooldownMs) {
        const remainingMs = riskConfig.snipeCooldownMs - (Date.now() - lastTime);
        const remainingSec = Math.ceil(remainingMs / 1000);
        const result: RiskCheckResult = {
            allowed: false,
            reason: 'cooldown',
            details: `Cooldown active on ${chainName}: ${remainingSec}s remaining`,
        };
        log.warn({ chain: chainName, reason: result.reason, details: result.details }, 'Risk check failed');
        return result;
    }
    // Plan 24-10 Task 7 (AUD-BUY-010, OD-28, D-13): the cooldown is stamped when a buy is submitted, so
    // a buy still in flight on this chain (reserved, or its intent unresolved with no trades row yet)
    // also holds it: concurrent handlers for different tokens no longer all pass the cooldown.
    if (riskConfig.snipeCooldownMs > 0) {
        const inFlightHere = inFlightBuys(exclude).filter((p) => p.chain === chainName).length;
        if (inFlightHere > 0) {
            const result: RiskCheckResult = {
                allowed: false,
                reason: 'cooldown',
                details: `Cooldown active on ${chainName}: ${inFlightHere} buy(s) still in flight`,
            };
            log.warn({ chain: chainName, reason: result.reason, details: result.details }, 'Risk check failed');
            return result;
        }
    }

    // Check 5: Total exposure (RISK-05, D-11/D-12)
    // Portfolio-level safety net above per-chain budgets. Plan 24-09 Task 9 (AUD-DB-013, D-21): the
    // cost still deployed in the buying chain's currency (ETH chains together, BNB apart), never ETH
    // plus BNB.
    const exposureWei = countedExposureWei(chainName, exclude);
    if (exposureWei + amountWei > ethNumberToWei(riskConfig.maxTotalExposure)) {
        const result: RiskCheckResult = {
            allowed: false,
            reason: 'exposure_cap',
            details: `Total exposure (${weiToEth(exposureWei).toFixed(4)} + ${amountNative}) would exceed cap (${riskConfig.maxTotalExposure})`,
        };
        log.warn({ chain: chainName, reason: result.reason, details: result.details }, 'Risk check failed');
        return result;
    }

    // Check 6: Per-chain capital cap (plan 24-09 Task 10, AUD-DB-014, OD-58, D-21)
    // <PREFIX>_MAX_CAPITAL is the most capital this chain may have deployed, as .env.example documents
    // it ("max native currency deployed on this chain"): the cost still held in the chain's open
    // positions (the unsold cost share, positionCostShares) plus this buy must not exceed it, in wei.
    // It stays the daily-loss base (Check 2).
    const chainDeployedWei = countedChainDeployedWei(chainName, exclude);
    if (chainDeployedWei + amountWei > ethers.parseEther(maxCapitalNative)) {
        const result: RiskCheckResult = {
            allowed: false,
            reason: 'max-capital',
            details: `Deployed on ${chainName} (${weiToEth(chainDeployedWei).toFixed(4)} + ${amountNative}) would exceed its max capital (${maxCapitalNative})`,
        };
        log.warn({ chain: chainName, reason: result.reason, details: result.details }, 'Risk check failed');
        return result;
    }

    // All checks passed
    log.debug({ chain: chainName, amount: amountNative }, 'Risk check passed');
    return { allowed: true };
}

// --- The deliberate buy's guards (plan 24-13 Task 2, AUD-SCRIPTS-004, OD-69, D-26) ---
//
// One evaluator returns EVERY guard that refuses a deliberate buy, by name, from the same live state the
// snipes read (canSnipe's dynamic checks above: the risk limits with every in-flight buy counted once,
// excluding the deliberate buy's own reservation; plus the anti-rug circuit breaker and the global pause,
// which the caller reads live and passes in). The startup flow runs it before the confirmation prompt (a
// refusing guard may be overridden for that one buy by typing OVERRIDE <guard>), and executeDeliberateBuy
// runs it again inside its nonce lock right before the intent row and the first signature, refusing on
// any guard the authorization did not override (review L312@0b6e6a0: confirmation-time approval is not
// signing-time safety). A risk read that fails refuses as 'risk-data-unreadable', which no override covers.

/** The guards a deliberate buy runs, by the name an override types. */
export const DELIBERATE_BUY_GUARDS = [
    'max-position-size',
    'max-open-positions',
    'max-total-exposure',
    'max-capital',
    'cooldown',
    'daily-loss',
    'circuit-breaker',
    'pause',
] as const;
export type DeliberateBuyGuard = (typeof DELIBERATE_BUY_GUARDS)[number];
/** A refusal no override covers: the risk data could not be read (fail closed). */
export const DELIBERATE_GUARD_UNREADABLE = 'risk-data-unreadable';

/** The live state the deliberate guards read beside the risk tables (read by the caller at the moment of evaluation). */
export interface DeliberateGuardState {
    /** The global pause flag (pause_state.paused === 1). */
    paused: boolean;
    /** The anti-rug circuit breaker of the buy's chain is tripped. */
    breakerTripped: boolean;
}

/**
 * Every guard that refuses a deliberate buy of `instruction.amountWei` on `ctx.chain`, in DELIBERATE_BUY_GUARDS
 * order (empty: all pass). `excludeReservation` is the deliberate buy's own reservation (it is counted by
 * the amount itself, so it is left out of the in-flight buys, as canSnipe's re-check excludes a snipe's).
 * `excludeIntentId` is the deliberate buy's own intent row, left out the same way once it exists (plan 24-25
 * Task 1, AUD-BUY-044: the public leg's signing-time check, where the intent holds the buy's slot).
 */
export function evaluateDeliberateBuyGuards(
    ctx: { chain: { name: string; maxCapital: string } },
    instruction: { amountWei: bigint },
    opts: { excludeReservation?: RiskReservation | null; excludeIntentId?: number | null; state: DeliberateGuardState },
): string[] {
    const chainName = ctx.chain.name;
    const exclude = opts.excludeReservation ?? null;
    const ownIntent = opts.excludeIntentId ?? null;
    const amountWei = instruction.amountWei;
    const refused: string[] = [];
    try {
        if (riskConfig.maxPositionSize !== null && amountWei > ethNumberToWei(riskConfig.maxPositionSize)) refused.push('max-position-size');
        if (countedOpenPositions(exclude, ownIntent) >= riskConfig.maxOpenPositions) refused.push('max-open-positions');
        if (countedExposureWei(chainName, exclude, ownIntent) + amountWei > ethNumberToWei(riskConfig.maxTotalExposure)) refused.push('max-total-exposure');
        if (countedChainDeployedWei(chainName, exclude, ownIntent) + amountWei > ethers.parseEther(ctx.chain.maxCapital)) refused.push('max-capital');
        const lastTime = lastSnipeTime.get(chainName);
        const cooling = lastTime !== undefined && Date.now() - lastTime < riskConfig.snipeCooldownMs;
        const inFlightHere = riskConfig.snipeCooldownMs > 0 && inFlightBuys(exclude, ownIntent).some((p) => p.chain === chainName);
        if (cooling || inFlightHere) refused.push('cooldown');
        const lossWei = dailyRealizedLossWei(chainName, Math.floor(Date.now() / 1000) - 86400);
        if (lossWei <= -dailyLossThresholdWei(ctx.chain.maxCapital)) refused.push('daily-loss');
    } catch (err) {
        log.error(
            { chain: chainName, err, op: 'deliberate.guards.unreadable' },
            'Deliberate buy guards: the risk data could not be read; refusing (fail closed)',
        );
        refused.push(DELIBERATE_GUARD_UNREADABLE);
    }
    if (opts.state.breakerTripped) refused.push('circuit-breaker');
    if (opts.state.paused) refused.push('pause');
    return refused;
}

/**
 * The daily-loss breaker's threshold for a chain, in wei (a positive amount): maxCapital x
 * DAILY_LOSS_PCT / 100, the percentage scaled by 1e6 so a fractional percentage is kept to six
 * decimals. canSnipe trips when the chain's realized loss reaches it.
 */
export function dailyLossThresholdWei(maxCapitalNative: string): bigint {
    return (ethers.parseEther(maxCapitalNative) * BigInt(Math.round(riskConfig.dailyLossPct * 1e6))) / 100_000_000n;
}

/** One chain's daily loss in the breaker's own terms (plan 24-09 Task 12, AUD-API-017, D-21). */
export interface ChainDailyLoss {
    /** The chain's realized loss over the rolling 24 hours, in wei (integer text, 0 or more). */
    lossWei: string;
    /** Its breaker threshold, in wei (integer text). */
    thresholdWei: string;
    /**
     * The loss as a percentage of the threshold, rounded down to two decimals, so it reads 100 or
     * more exactly when canSnipe's comparison trips the breaker (0 when the threshold is 0).
     */
    pct: number;
}

/** The global risk limits canSnipe enforces, as parsed once when this module loaded. */
export interface RiskLimits {
    maxOpenPositions: number;
    maxTotalExposure: number;
    dailyLossPct: number;
    snipeCooldownMs: number;
    /** null: no extra cap beyond the per-chain snipe amount. */
    maxPositionSize: number | null;
    /** Plan 24-09 Task 12 (AUD-API-017): each requested chain's daily loss against its breaker. */
    dailyLoss: Record<string, ChainDailyLoss>;
}

/**
 * Phase 24 plan 24-09 Task 2 (AUD-API-003, OD-25, D-20): the limits the risk gate enforces, for the
 * dashboard. The routes ask this function instead of re-reading process.env on every request, so
 * what the operator sees is exactly what canSnipe compares against. Plan 24-09 Task 12 (AUD-API-017,
 * OD-58, D-21): for each chain given (its name and the max capital canSnipe is called with), its
 * daily loss with the breaker's own reader, threshold and comparison.
 */
export function getRiskLimits(chains: ReadonlyArray<{ name: string; maxCapital: string }> = []): RiskLimits {
    const sinceSec = Math.floor(Date.now() / 1000) - 86400;
    const dailyLoss: Record<string, ChainDailyLoss> = {};
    for (const c of chains) {
        const loss = -dailyRealizedLossWei(c.name, sinceSec);
        const threshold = dailyLossThresholdWei(c.maxCapital);
        dailyLoss[c.name] = {
            lossWei: loss.toString(),
            thresholdWei: threshold.toString(),
            pct: threshold > 0n ? Number((loss * 10_000n) / threshold) / 100 : 0,
        };
    }
    return { ...riskConfig, dailyLoss };
}

/**
 * Record a successful snipe for cooldown tracking.
 * Call AFTER successful TX submission (Pitfall 5: never before TX confirmation).
 */
export function recordSnipe(chainName: string): void {
    lastSnipeTime.set(chainName, Date.now());
    log.debug({ chain: chainName }, 'Snipe cooldown recorded');
}

/**
 * Query portfolio exposure at any time (RISK-05, D-11).
 * Returns total deployed capital and per-chain breakdown from DB.
 */
export function getPortfolioExposure(): { total: number; byChain: Record<string, number>; byCurrency: Record<string, number> } {
    // ETH/BNB numbers for the API (the deployed capital is computed in wei above). Plan 24-09 Task 9
    // (AUD-DB-013, D-21): byCurrency keeps ETH and BNB apart; `total` is the dashboard's display sum of
    // every chain (its per-currency display is plan 24-09 Task 12's), and no risk check reads it.
    const byChain: Record<string, number> = {};
    let totalWei = 0n;
    for (const [chain, wei] of Object.entries(exposureWeiByChain())) {
        byChain[chain] = weiToEth(wei);
        totalWei += wei;
    }
    const byCurrency: Record<string, number> = {};
    for (const [cur, wei] of Object.entries(exposureWeiByCurrency())) byCurrency[cur] = weiToEth(wei);
    return {
        total: weiToEth(totalWei),
        byChain,
        byCurrency,
    };
}
