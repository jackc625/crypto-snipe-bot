// src/riskManager.ts
// Standalone risk gate module. All six risk controls checked in canSnipe() (the sixth, the per-chain capital cap, plan 24-09 Task 10).
// DB-backed state for positions/exposure/loss; in-memory Map for cooldowns (ephemeral per D-09).

import { getOpenPositionCount, positionsForRisk, type RiskBuyRow, type RiskSellRow } from './utils/db';
import { ethers } from 'ethers';
import { buyCostWei, buyGasWei, ethNumberToWei, gasWei, positionTokenUnits, sellProceedsWei, soldTokenUnits, weiToEth } from './utils/amounts';
import { knownCurrencyOf, nativeCurrencyOf } from './utils/nativeCurrency';

export { nativeCurrencyOf };
import { logger } from './utils/logger';
import { readEnvNumber, readOptionalEnvNumber } from './utils/envNumber';

// --- Types (Research Pattern 1: result object, not boolean) ---

export interface RiskCheckResult {
    allowed: boolean;
    reason?: string;    // 'position_size' | 'daily_loss_limit' | 'max_positions' | 'cooldown' | 'exposure_cap' | 'max-capital' | 'risk_data_unreadable'
    details?: string;   // Human-readable for Telegram alert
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

/** The cost still deployed in each open (pending) position, in wei, by buy row id order. */
function openPositionExposures(): Array<{ chain: string; wei: bigint }> {
    const out: Array<{ chain: string; wei: bigint }> = [];
    for (const { buy, sells } of positionsForRisk().positions) {
        if (buy.status !== 'pending') continue;
        let charged = 0n;
        for (const share of positionCostShares(buy, sells)) charged += share.costWei;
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
export function canSnipe(chainName: string, amountNative: string, maxCapitalNative: string): RiskCheckResult {
    // Phase 24 plan 24-09 Task 8 (AUD-DB-002, OD-58, D-21): every comparison is wei with wei. A stored
    // amount that cannot be read (a wrong-unit row) refuses the snipe and logs why: fail closed, never
    // a limit read as 0 and never a crash of the listener.
    try {
        return canSnipeChecked(chainName, amountNative, maxCapitalNative);
    } catch (err) {
        const result: RiskCheckResult = { allowed: false, reason: 'risk_data_unreadable', details: `Risk data unreadable: ${err instanceof Error ? err.message : String(err)}` };
        log.error({ chain: chainName, reason: result.reason, err }, 'Risk check failed');
        return result;
    }
}

function canSnipeChecked(chainName: string, amountNative: string, maxCapitalNative: string): RiskCheckResult {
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
    const posResult = getOpenPositionCount.get() as { count: number };
    if (posResult.count >= riskConfig.maxOpenPositions) {
        const result: RiskCheckResult = {
            allowed: false,
            reason: 'max_positions',
            details: `Open positions (${posResult.count}) at limit (${riskConfig.maxOpenPositions})`,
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

    // Check 5: Total exposure (RISK-05, D-11/D-12)
    // Portfolio-level safety net above per-chain budgets. Plan 24-09 Task 9 (AUD-DB-013, D-21): the
    // cost still deployed in the buying chain's currency (ETH chains together, BNB apart), never ETH
    // plus BNB.
    const exposureWei = exposureWeiCountedFor(chainName);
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
    const chainDeployedWei = exposureWeiByChain()[chainName] ?? 0n;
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
