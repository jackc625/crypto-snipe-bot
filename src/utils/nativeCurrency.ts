// src/utils/nativeCurrency.ts
// Phase 24 plan 24-09 Task 9 (AUD-DB-013, OD-58, D-21): each supported chain's native currency, the
// one source for src/chainRegistry.ts CHAIN_TEMPLATES (nativeCurrency) and for the risk gate's
// per-currency exposure (src/riskManager.ts: ETH and BNB are never summed). A leaf module with no
// imports, so the risk gate reads it without loading the chain registry (whose import of the config
// module exits the process on a missing required setting).

export const NATIVE_CURRENCY_BY_CHAIN = {
    eth: 'ETH',
    bsc: 'BNB',
    base: 'ETH',
    arb: 'ETH',
} as const satisfies Record<string, string>;

/** A chain's native currency ('ETH', 'BNB'), or null for a chain this table does not know. */
export function knownCurrencyOf(chainName: string): string | null {
    return (NATIVE_CURRENCY_BY_CHAIN as Record<string, string>)[chainName] ?? null;
}

/** A chain's native currency ('ETH', 'BNB'); a chain this table does not know is named by itself. */
export function nativeCurrencyOf(chainName: string): string {
    return knownCurrencyOf(chainName) ?? chainName;
}
