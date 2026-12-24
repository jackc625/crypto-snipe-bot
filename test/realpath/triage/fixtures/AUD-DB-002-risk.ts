// test/realpath/triage/fixtures/AUD-DB-002-risk.ts
// Phase 23 plan 23-11 (AUDIT-02): read the bot's own risk gate and risk SQL, for the risk-limit and
// database triage files of this plan (AUD-DB-002, AUD-DB-001, AUD-DB-003). Lives beside its tests:
// the harness is read-only for triage plans. Nothing here mocks anything and nothing writes a row.
//
// - graphRisk: the graph's own src/riskManager. loadGraph ran vi.resetModules() and then imported
//   the graph (src/bot.ts imports riskManager), so this import returns the module instance the bot
//   uses, with the limits it parsed from the env at that load (plan 23-09 proved the same for
//   nonceAuthority).
// - canSnipeNow: the real canSnipe with the arguments src/bot.ts passes it (the chain's own
//   snipeAmount and maxCapital from the loaded registry).
// - realizedLoss24h / totalExposure / openPositionCount: the real prepared statements of
//   src/utils/db.ts that canSnipe reads (getDailyRealizedLoss with the same rolling 24 h start,
//   getTotalExposure, getOpenPositionCount), on the graph's own connection.
// - tradeRows: every trades row, as the real insert sites wrote it.

import { formatEther } from 'ethers';
import type { Scenario } from '../../harness/world.ts';
import { must } from '../../../helpers/must.ts';

// Phase 24 plan 24-09 Task 8 (AUD-DB-002, OD-58, D-21): src/utils/db.ts reads the stored amounts in
// wei (dailyRealizedLossWei, totalExposureWei) instead of the SQL statements getDailyRealizedLoss and
// getTotalExposure. These readers use the wei functions when the loaded module has them and the old
// statements otherwise, so a test that reads them before its marker reaches that marker on the tree
// before the fix too (the R2 proof's RED run reverts src/ only). On the fixed tree the values are in
// ETH (the wei value through formatEther); before it they are the old statements' mixed-unit sums.
//
// Plan 24-09 Task 9 (AUD-DB-013, OD-58, D-21): the cost-basis formulas moved into src/riskManager.ts
// (dailyRealizedLossWei; the exposure cap reads exposureWeiCountedFor, the buying chain's
// currency). The readers take the risk manager's functions first, then the database module's wei
// functions (Task 8), then the old statements.
interface WeiRiskReaders {
    dailyRealizedLossWei?: (chain: string, sinceSec: number) => bigint;
    totalExposureWei?: () => bigint;
    exposureWeiCountedFor?: (chain: string) => bigint;
    getDailyRealizedLoss?: { get: (chain: string, since: number) => unknown };
    getTotalExposure?: { get: () => unknown };
}

export type RiskModule = typeof import('../../../../src/risk/riskManager.ts');
export type RiskCheckResult = ReturnType<RiskModule['canSnipe']>;

/** The graph's own src/riskManager (see the file header). */
export async function graphRisk(): Promise<RiskModule> {
    return import('../../../../src/risk/riskManager.ts');
}

/** The real canSnipe, called exactly as src/bot.ts calls it for the scenario chain. */
export async function canSnipeNow(sc: Scenario): Promise<RiskCheckResult> {
    const risk = await graphRisk();
    return risk.canSnipe(sc.ctx.chain.name, sc.ctx.chain.snipeAmount, sc.ctx.chain.maxCapital);
}

/** getDailyRealizedLoss for the scenario chain over the same rolling 24 h canSnipe uses. */
export async function realizedLoss24h(sc: Scenario): Promise<number> {
    const oneDayAgo = Math.floor(Date.now() / 1000) - 86400;
    const r = (await graphRisk()) as unknown as WeiRiskReaders;
    if (typeof r.dailyRealizedLossWei === 'function') return Number(formatEther(r.dailyRealizedLossWei(sc.ctx.chain.name, oneDayAgo)));
    const m = sc.graph.dbModule as unknown as WeiRiskReaders;
    if (typeof m.dailyRealizedLossWei === 'function') return Number(formatEther(m.dailyRealizedLossWei(sc.ctx.chain.name, oneDayAgo)));
    return (must(m.getDailyRealizedLoss, 'm.getDailyRealizedLoss').get(sc.ctx.chain.name, oneDayAgo) as { total_loss: number }).total_loss;
}

/** getTotalExposure, as canSnipe's exposure-cap check reads it (from Task 9: the scenario chain's currency). */
export async function totalExposure(sc: Scenario): Promise<number> {
    const r = (await graphRisk()) as unknown as WeiRiskReaders;
    if (typeof r.exposureWeiCountedFor === 'function') return Number(formatEther(r.exposureWeiCountedFor(sc.ctx.chain.name)));
    const m = sc.graph.dbModule as unknown as WeiRiskReaders;
    if (typeof m.totalExposureWei === 'function') return Number(formatEther(m.totalExposureWei()));
    return (must(m.getTotalExposure, 'm.getTotalExposure').get() as { total: number }).total;
}

/** getOpenPositionCount, as canSnipe's open-position check reads it. */
export function openPositionCount(sc: Scenario): number {
    return (sc.graph.dbModule.getOpenPositionCount.get() as { count: number }).count;
}

export interface FullTradeRow {
    id: number;
    token: string;
    chain: string;
    action: string;
    tx_hash: string | null;
    amount_in: string | null;
    amount_out: string | null;
    gas_cost: string | null;
    status: string;
}

/** Every trades row, in insert order, as the real insert sites wrote it. */
export function tradeRows(sc: Scenario): FullTradeRow[] {
    return sc.graph.db
        .prepare('SELECT id, token, chain, action, tx_hash, amount_in, amount_out, gas_cost, status FROM trades ORDER BY id')
        .all() as FullTradeRow[];
}
