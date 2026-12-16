// src/utils/safetyProviders/mudra.ts
// Mudra Locker reports for BSC liquidity locks.
// API: GET https://api.mudra.website/api/v1/locker/pair/{pairAddress}
//
// Phase 24 plan 24-11 Task 10 (AUD-BUY-028, OD-30, D-14, D-15): the adapter returns one normalized
// per-lock record per entry of the API's data.locks array (src/utils/safetyProviders/lockShare.ts
// LockRecord) instead of "is any lock still active". The fields read are the ones the existing code
// and its fixtures use: amount (LP base units) and unlockDate (unix seconds). The API answer names no
// locker contract and the registry holds no Mudra locker address, so the record's locker is null and
// never guessed: computeLockedShare counts such a lock 0 and lists it (locker-not-reported), because
// its LP balance cannot be read to cap the report. A BSC lock is therefore counted only through a
// provider that names the holder: the V2 lock gate (src/utils/tokenSafety.ts) also asks GoPlus (BSC's
// token-security provider) on every check, which replaces the old Mudra-error fallback to GoPlus.

import axios from 'axios';
import { rpcTimeoutMs } from '../../infra/boundedRequest.ts';
import { withTimeout } from '../../infra/withTimeout.ts';
import type { ChainContext } from '../../chainRegistry.ts';
import type { LockRecord } from './lockShare.ts';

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
 * The Mudra locks reported for `pairAddress`, normalized. An API failure or no locks returns [] and logs why.
 *
 * Phase 24 plan 24-25 Task 5 (AUD-BUY-051, 24-REVIEW.md WR-07): one attempt, bounded by RPC_TIMEOUT_MS of
 * wall-clock time (axios' own timeout plus withTimeout, as unicrypt.ts), so a Mudra answer that never
 * comes cannot hold the BSC V2 safety bank (was a 10 s socket idle timeout inside a 4-attempt retry).
 */
export async function mudraLocks(ctx: ChainContext, pairAddress: string): Promise<LockRecord[]> {
    let data: { data?: { locks?: unknown } };
    try {
        const timeoutMs = rpcTimeoutMs();
        ({ data } = await withTimeout(
            () =>
                axios.get(`https://api.mudra.website/api/v1/locker/pair/${pairAddress}`, {
                    timeout: timeoutMs,
                }),
            timeoutMs,
            'mudra lock check',
        ));
    } catch (e) {
        ctx.log.warn({ err: e, pair: pairAddress, check: 'mudra' }, 'Mudra API failed; no Mudra lock is counted');
        return [];
    }
    const locks = Array.isArray(data?.data?.locks) ? (data.data.locks as Array<Record<string, unknown>>) : [];
    if (locks.length === 0) {
        ctx.log.warn({ pair: pairAddress, check: 'mudra' }, 'No Mudra lock found');
        return [];
    }
    return locks.map((lock): LockRecord => {
        const amount = baseUnits(lock.amount);
        const unlockTs = unixSeconds(lock.unlockDate);
        return {
            provider: 'mudra',
            locker: null,
            lockKey: `${amount === null ? 'null' : amount.toString()}:${unlockTs === null ? 'null' : String(unlockTs)}`,
            amount,
            unlockTs,
        };
    });
}
