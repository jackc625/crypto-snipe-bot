// src/utils/safetyProviders/goplus.ts
// GoPlus Security API adapter for multi-chain safety checks.
// Covers ALL four chains: ETH (1), BSC (56), Base (8453), Arbitrum (42161).
// API: GET https://api.gopluslabs.io/api/v1/token_security/{chain_id}?contract_addresses={address}
// No API key needed for basic use.

import axios from 'axios';
import { logger } from '../../infra/logger.ts';
import { rpcTimeoutMs } from '../../infra/boundedRequest.ts';
import { withTimeout } from '../../infra/withTimeout.ts';
import type { ChainContext } from '../../chain/index.ts';
import type { LockRecord } from './lockShare.ts';

const log = logger.child({ module: 'safety-goplus' });

const GOPLUS_BASE_URL = 'https://api.gopluslabs.io/api/v1';

/**
 * One entry of token_security's lp_holders (docs.gopluslabs.io/reference/response-details,
 * "Top10 LP token holders info"). Phase 24 plan 24-11 (AUD-BUY-016, OD-30, D-14; RESEARCH C8,
 * Pitfall 8): the docs write is_locked as the string "1" / "0" but show an unquoted 1 once, so both
 * are accepted; percent is a fraction ("1 means 100% here"), as a string or a number.
 */
export interface GoPlusLpHolder {
    address: string;
    is_locked: string | number; // "1" / 1 locked, "0" / 0 not
    percent: string | number; // fraction of the LP supply, 1 = 100%
    locked_detail?: Array<{ amount?: string; end_time: string; opt_time?: string }>;
}

export interface GoPlusTokenResult {
    is_honeypot?: string; // '0' or '1'
    buy_tax?: string; // percentage string
    sell_tax?: string; // percentage string
    is_open_source?: string; // '0' or '1'
    is_proxy?: string; // '0' or '1'
    lp_holders?: GoPlusLpHolder[];
    /** The token's DEX pools ("pair" is the pool address); an empty array when is_in_dex is "0". */
    dex?: Array<{ liquidity_type?: string; name?: string; liquidity?: string; pair?: string }>;
}

/** GoPlus's is_locked flag, read as the docs write it ("1") or as one example shows it (1). */
export function goplusFlagSet(v: unknown): boolean {
    return String(v) === '1';
}

/**
 * GoPlus token_security for one token, or null (logged) when the request fails, times out or GoPlus
 * returns no data.
 *
 * Phase 24 plan 24-25 Task 5 (AUD-BUY-051, 24-REVIEW.md WR-07): one attempt, bounded by RPC_TIMEOUT_MS
 * of wall-clock time (axios' own timeout plus withTimeout, as src/utils/safetyProviders/unicrypt.ts:
 * axios' Node timeout is a socket idle timeout). The V2 lock gate asks GoPlus on every snipe and the
 * safety bank waits for it (a Promise.all), so the old 10 s idle timeout inside a 4-attempt retry held
 * every V2 snipe for about 47 s when GoPlus did not answer. A failed read counts no GoPlus lock (fail
 * closed for the gate).
 */
/** GoPlus's token_security answer: code 1 is success; result maps the lower-case token address. */
interface GoPlusReply {
    code?: number;
    result?: Record<string, GoPlusTokenResult> | null;
}

async function fetchGoPlusTokenSecurity(chainId: number, tokenAddress: string): Promise<GoPlusTokenResult | null> {
    try {
        const timeoutMs = rpcTimeoutMs();
        const { data } = await withTimeout(
            () =>
                axios.get<GoPlusReply>(`${GOPLUS_BASE_URL}/token_security/${chainId}`, {
                    params: { contract_addresses: tokenAddress },
                    timeout: timeoutMs,
                }),
            timeoutMs,
            'goplus token security',
        );

        if (data.code !== 1 || !data.result) {
            log.warn({ chainId, token: tokenAddress }, 'GoPlus returned no data');
            return null;
        }

        return data.result[tokenAddress.toLowerCase()] || null;
    } catch (err) {
        log.warn({ err, chainId, token: tokenAddress }, 'GoPlus API request failed');
        return null;
    }
}

// DELETED: goplusHoneypotCheck (Phase 24 plan 24-11, AUD-BUY-032, OD-30, D-14): unused (no buy path
// asked a third-party honeypot verdict), and it read an answer with no is_honeypot field as safe.

/** The LP token decimals of a Uniswap V2-style pair (UniswapV2ERC20 fixes 18; the forks keep it). */
const V2_LP_DECIMALS = 18;

/** A GoPlus decimal LP-token amount ("123.45", or a number) in LP base units, else null. */
function lpBaseUnits(v: unknown): bigint | null {
    const text = typeof v === 'number' && Number.isFinite(v) && v >= 0 ? String(v) : typeof v === 'string' ? v.trim() : '';
    if (!/^\d+(\.\d+)?$/.test(text)) return null;
    const [whole, frac = ''] = text.split('.');
    if (whole === undefined) return null;
    // Digits past the LP token's decimals are below one base unit: dropped (rounded down).
    return BigInt(whole) * 10n ** BigInt(V2_LP_DECIMALS) + BigInt((frac + '0'.repeat(V2_LP_DECIMALS)).slice(0, V2_LP_DECIMALS));
}

/**
 * The V2 liquidity locks GoPlus token_security reports for the pair being bought, normalized
 * (src/utils/safetyProviders/lockShare.ts LockRecord).
 *
 * Phase 24 plan 24-11 (AUD-BUY-016, OD-30, D-14): GoPlus is asked about the TOKEN being bought. Its
 * lp_holders describe the token's LP ("When is_in_dex: 0, there will be no return", so an LP pair
 * asked about as a token has none: the old pair query read every V2 launch as not locked). The
 * holders are read only when GoPlus lists the pair being bought among the token's DEX pools; a
 * token whose GoPlus answer does not name this pair reports no lock for it ([], fail closed).
 * is_locked is accepted as "1" or 1 (goplusFlagSet).
 *
 * Plan 24-11 Task 10 (AUD-BUY-028, D-15): each lp_holders entry flagged locked contributes one
 * record per locked_detail element, with that element's amount (decimal LP tokens, converted to
 * base units) and end_time, and the holder address as the locker; a locked holder with no
 * locked_detail (GoPlus omits it for a black-hole address) contributes one record with no amount,
 * which counts 0 unless the holder is a burn address, whose LP balance the gate reads on chain.
 * GoPlus gives no lock id, so the lock key is "<amount>:<end_time>". The share itself is the gate's
 * (src/utils/tokenSafety.ts isLiquidityLockedForChain, computeLockedShare).
 */
export async function goplusLocks(ctx: ChainContext, tokenAddress: string, pairAddress: string): Promise<LockRecord[]> {
    const result = await fetchGoPlusTokenSecurity(ctx.chain.chainId, tokenAddress);
    if (!result || !result.lp_holders) return []; // no lock info = nothing counted

    const pair = pairAddress.toLowerCase();
    const listsPair = (result.dex ?? []).some((d) => typeof d.pair === 'string' && d.pair.toLowerCase() === pair);
    if (!listsPair) {
        ctx.log.warn(
            { op: 'safety.lock.goplus-pair-not-listed', token: tokenAddress, pair: pairAddress, check: 'goplus' },
            'GoPlus lists no lock data for this pair, counting no GoPlus lock',
        );
        return [];
    }

    const records: LockRecord[] = [];
    for (const holder of result.lp_holders) {
        if (!goplusFlagSet(holder.is_locked)) continue;
        const locker = typeof holder.address === 'string' && holder.address !== '' ? holder.address.toLowerCase() : null;
        const details = Array.isArray(holder.locked_detail) ? holder.locked_detail : [];
        if (details.length === 0) {
            records.push({ provider: 'goplus', locker, lockKey: 'no-detail', amount: null, unlockTs: null });
            continue;
        }
        for (const detail of details) {
            const amount = lpBaseUnits(detail.amount);
            const end = parseInt(detail.end_time, 10);
            const unlockTs = Number.isFinite(end) ? end : null;
            records.push({
                provider: 'goplus',
                locker,
                lockKey: `${amount === null ? 'null' : amount.toString()}:${unlockTs === null ? 'null' : String(unlockTs)}`,
                amount,
                unlockTs,
            });
        }
    }
    return records;
}

export async function goplusTokenSecurity(ctx: ChainContext, tokenAddress: string): Promise<GoPlusTokenResult | null> {
    return fetchGoPlusTokenSecurity(ctx.chain.chainId, tokenAddress);
}
