import type { PreflightStaleTrade } from '../../../infra/db/dbPath.ts';
import { readEnvNumber } from '../../../config/envNumber.ts';
import type { PreflightResult } from '../../../risk/checkResult.ts';
import { log } from '../common.ts';

// ---------------------------------------------------------------------------
// Stale-data warnings — D-STALE-THRESHOLDS
// ---------------------------------------------------------------------------

/**
 * One-shot scan at startup for pending-buy trades whose timestamp exceeds the
 * STALE_WARN_SEC threshold. Per D-STALE-THRESHOLDS defaults are 120s warn /
 * 600s error. The SQL filter only returns rows older than the warn threshold;
 * the in-memory split between warn / error happens by recomputing age per row.
 *
 * Does NOT block startup. Return shape is PreflightResult[] for API symmetry
 * but passed:true on every row — log fires (`{ op: 'stale-position', ... }`)
 * ARE the observable per the test contract.
 */
export async function checkStaleData(
    // Plan 24-14 Task 4 (AUD-DB-026): the CLI passes the rows read through the probe copy (with the
    // cutoff staleCutoffSec() gives); the boot passes nothing and the bot's statement runs.
    staleRows?: PreflightStaleTrade[],
): Promise<PreflightResult[]> {
    // Plan 24-09 Task 1 (AUD-DB-001, D-19): through the one strict parser; unset or empty means
    // the defaults 120 / 600 s, a malformed value refuses (the boot read it first).
    const warnSec = readEnvNumber('STALE_WARN_SEC');
    const errorSec = readEnvNumber('STALE_ERROR_SEC');
    const nowSec = Math.floor(Date.now() / 1000);

    // WR-06: use the cached prepared statement from db.ts (module-load) instead
    // of re-preparing on every call. Any SQL syntax error now surfaces at
    // require-time rather than first invocation, matching the pattern used by
    // every other prepared statement in the codebase.
    const rows = (staleRows ?? (await import('../../../infra/db/index.ts')).getStaleTradesQuery.all(nowSec - warnSec)) as Array<{
        id: number;
        token: string;
        chain: string;
        timestamp: number;
    }>;

    const results: PreflightResult[] = [];
    for (const row of rows) {
        const ageSec = nowSec - Number(row.timestamp);
        const payload = {
            op: 'stale-position',
            tradeId: row.id,
            ageSec,
            token: row.token,
            chain: row.chain,
        };
        if (ageSec > errorSec) {
            log.error(payload, 'Stale pending position exceeds STALE_ERROR_SEC threshold');
        } else {
            log.warn(payload, 'Stale pending position exceeds STALE_WARN_SEC threshold');
        }
        results.push({
            chain: row.chain,
            check: 'stale-data',
            passed: true,
            details: { tradeId: row.id, ageSec, token: row.token },
        });
    }
    return results;
}
