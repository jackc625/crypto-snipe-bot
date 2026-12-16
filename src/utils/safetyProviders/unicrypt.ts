// src/utils/safetyProviders/unicrypt.ts
// Unicrypt liquidity lock reports for ETH.
// API: GET https://api.unicrypt.network/api/v2/locker/pair/{pairAddress}?chainId={chainId}
//
// Phase 24 plan 24-11 Task 10 (AUD-BUY-028, OD-30, D-14, D-15): the adapter returns one normalized
// per-lock record per entry of the API's locks array (src/utils/safetyProviders/lockShare.ts
// LockRecord) instead of "is any lock still active"; the V2 lock gate (src/utils/tokenSafety.ts)
// sums the active amounts with the other providers' reports, caps each locker at its on-chain LP
// balance and counts burns from the chain itself. The fields read are the ones the existing code and
// its fixtures use: id (the lock id, when given), amount (LP base units) and unlock_date (unix
// seconds). The API names no locker contract, so the locker is the chain's Unicrypt / UNCX
// UniLockerV2 from the registry's V2 locker allowlist (unicryptV2Locker); a chain with none reports
// null (the gate then counts nothing for it). The old on-chain burn-check fallback is gone: the gate
// reads the burn addresses' LP balances on every check, provider answer or not.

import axios from 'axios';
import { rpcTimeoutMs } from '../../infra/boundedRequest.ts';
import { withTimeout } from '../../infra/withTimeout.ts';
import type { ChainContext } from '../../chainRegistry.ts';
import type { LockRecord } from './lockShare.ts';

const UNICRYPT_API = 'https://api.unicrypt.network/api/v2/locker/pair/';

/**
 * The chain's Unicrypt / UNCX UniLockerV2 (lowercase): the hardcoded V2 locker-allowlist entry
 * (src/chainRegistry.ts HARDCODED_V2_ALLOWLIST, carried on ctx.chain.antiRug.allowlistV2) whose
 * lockerName starts "Unicrypt " or "UNCX ". null when the chain has none. An operator overlay entry
 * is not used: only the registry's own address decides whose LP balance caps a Unicrypt report.
 */
function unicryptV2Locker(ctx: ChainContext): string | null {
    const entry = (ctx.chain.antiRug?.allowlistV2 ?? []).find((e) => e.provenance === 'hardcoded' && /^(Unicrypt|UNCX) /.test(e.lockerName));
    return entry ? entry.address.toLowerCase() : null;
}

/** A non-negative integer amount as the API wrote it (a decimal string or a safe integer), else null. */
function baseUnits(v: unknown): bigint | null {
    if (typeof v === 'string' && /^\d+$/.test(v.trim())) return BigInt(v.trim());
    if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) return BigInt(v);
    return null;
}

/** Unix seconds as the API wrote them (a number or a decimal string), else null. */
function unixSeconds(v: unknown): number | null {
    const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v.trim()) : NaN;
    return Number.isFinite(n) ? n : null;
}

/**
 * The Unicrypt locks reported for `pairAddress`, normalized. An API failure (bounded by RPC_TIMEOUT_MS,
 * AUD-BUY-016) or an answer with no locks returns [] and logs why.
 *
 * Phase 24 plan 24-25 Task 5 (AUD-BUY-051, 24-REVIEW.md WR-07, the sibling of the GoPlus and Mudra
 * reads): one attempt. Inside the old 4-attempt retry, an answer that never came held the V2 safety
 * bank 4 x RPC_TIMEOUT_MS plus 7 s of backoff (67 s at the default) although each attempt was bounded.
 */
export async function unicryptLocks(ctx: ChainContext, pairAddress: string): Promise<LockRecord[]> {
    let data: { locks?: unknown };
    try {
        // Phase 24 plan 24-11 (AUD-BUY-016, OD-30, D-14): the request is bounded by RPC_TIMEOUT_MS,
        // axios' own timeout plus a wall-clock bound (axios' Node timeout is a socket idle timeout,
        // the bloXroute relay call's pattern), so a lock answer that never arrives cannot stall the
        // V2 safety bank.
        const timeoutMs = rpcTimeoutMs();
        ({ data } = await withTimeout(
            () => axios.get(`${UNICRYPT_API}${pairAddress}?chainId=${ctx.chain.chainId}`, { timeout: timeoutMs }),
            timeoutMs,
            'unicrypt lock check',
        ));
    } catch (e) {
        ctx.log.warn({ err: e, pair: pairAddress, check: 'unicrypt' }, 'Unicrypt API failed; no Unicrypt lock is counted');
        return [];
    }
    const locks = Array.isArray(data?.locks) ? (data.locks as Array<Record<string, unknown>>) : [];
    if (locks.length === 0) {
        ctx.log.warn({ pair: pairAddress, check: 'unicrypt' }, 'No liquidity lock found');
        return [];
    }
    const locker = unicryptV2Locker(ctx);
    return locks.map((lock): LockRecord => {
        const amount = baseUnits(lock.amount);
        const unlockTs = unixSeconds(lock.unlock_date);
        const id = lock.id;
        const lockKey =
            typeof id === 'string' || typeof id === 'number'
                ? `id:${String(id)}`
                : `${amount === null ? 'null' : amount.toString()}:${unlockTs === null ? 'null' : String(unlockTs)}`;
        return { provider: 'unicrypt', locker, lockKey, amount, unlockTs };
    });
}
