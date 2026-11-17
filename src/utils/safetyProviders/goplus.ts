// src/utils/safetyProviders/goplus.ts
// GoPlus Security API adapter for multi-chain safety checks.
// Covers ALL four chains: ETH (1), BSC (56), Base (8453), Arbitrum (42161).
// API: GET https://api.gopluslabs.io/api/v1/token_security/{chain_id}?contract_addresses={address}
// No API key needed for basic use.

import axios from 'axios';
import { retry } from '../retry';
import { logger } from '../logger';
import type { ChainContext } from '../../chainRegistry';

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
    is_locked: string | number;    // "1" / 1 locked, "0" / 0 not
    percent: string | number;      // fraction of the LP supply, 1 = 100%
    locked_detail?: Array<{ amount?: string; end_time: string; opt_time?: string }>;
}

export interface GoPlusTokenResult {
    is_honeypot?: string;          // '0' or '1'
    buy_tax?: string;              // percentage string
    sell_tax?: string;             // percentage string
    is_open_source?: string;       // '0' or '1'
    is_proxy?: string;             // '0' or '1'
    lp_holders?: GoPlusLpHolder[];
    /** The token's DEX pools ("pair" is the pool address); an empty array when is_in_dex is "0". */
    dex?: Array<{ liquidity_type?: string; name?: string; liquidity?: string; pair?: string }>;
}

/** GoPlus's is_locked flag, read as the docs write it ("1") or as one example shows it (1). */
export function goplusFlagSet(v: unknown): boolean {
    return String(v) === '1';
}

async function fetchGoPlusTokenSecurity(chainId: number, tokenAddress: string): Promise<GoPlusTokenResult | null> {
    try {
        const { data } = await retry(() =>
            axios.get(`${GOPLUS_BASE_URL}/token_security/${chainId}`, {
                params: { contract_addresses: tokenAddress },
                timeout: 10000,
            })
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

export async function goplusHoneypotCheck(ctx: ChainContext, tokenAddress: string): Promise<boolean> {
    const result = await fetchGoPlusTokenSecurity(ctx.chain.chainId, tokenAddress);
    if (!result) return true; // default to blocking if API fails
    return result.is_honeypot === '1';
}

/**
 * The V2 liquidity-lock check through GoPlus token_security.
 *
 * Phase 24 plan 24-11 (AUD-BUY-016, OD-30, D-14): GoPlus is asked about the TOKEN being bought. Its
 * lp_holders describe the token's LP ("When is_in_dex: 0, there will be no return", so an LP pair
 * asked about as a token has none: the old pair query read every V2 launch as not locked). The
 * holders are read only when GoPlus lists the pair being bought among the token's DEX pools; a
 * token whose GoPlus answer does not name this pair has no lock data for it and reads not locked
 * (fail closed). is_locked is accepted as "1" or 1 (goplusFlagSet).
 */
export async function goplusLiquidityLockCheck(ctx: ChainContext, tokenAddress: string, pairAddress: string): Promise<boolean> {
    const result = await fetchGoPlusTokenSecurity(ctx.chain.chainId, tokenAddress);
    if (!result || !result.lp_holders) return false; // no lock info = not locked

    const pair = pairAddress.toLowerCase();
    const listsPair = (result.dex ?? []).some((d) => typeof d.pair === 'string' && d.pair.toLowerCase() === pair);
    if (!listsPair) {
        ctx.log.warn({ op: 'safety.lock.goplus-pair-not-listed', token: tokenAddress, pair: pairAddress, check: 'goplus' }, 'GoPlus lists no lock data for this pair, treating it as not locked');
        return false;
    }

    const now = Math.floor(Date.now() / 1000);
    return result.lp_holders.some(holder => {
        if (!goplusFlagSet(holder.is_locked)) return false;
        // Check if lock is still active
        if (holder.locked_detail && holder.locked_detail.length > 0) {
            return holder.locked_detail.some(detail => parseInt(detail.end_time) > now);
        }
        return true;
    });
}

export async function goplusTokenSecurity(ctx: ChainContext, tokenAddress: string): Promise<GoPlusTokenResult | null> {
    return fetchGoPlusTokenSecurity(ctx.chain.chainId, tokenAddress);
}
