import type { JsonRpcProvider, Wallet } from 'ethers';
import { redactText } from '../infra/redact.ts';
// Type-only import: preflight needs only the ChainConfig type, not
// chainRegistry's runtime module body (which loads src/utils/provider.ts and
// src/config.ts with it). `getEnabledChains` is inlined below to keep
// preflight self-contained.
import type { ChainConfig } from '../chain/index.ts';

/**
 * Each preflight check needs both the per-chain config AND access to the
 * chain's live httpProvider + wallet. The bot orchestrator's `ChainContext`
 * already holds these (httpProvider + wallet alongside the chain config), but
 * `preflight(registry)` is called BEFORE chain-context creation per
 * OPS-LIVE-01 — the wiring in Plan 20-04 constructs preflight inputs on the
 * fly. PreflightChain captures the minimum shape every check needs.
 *
 * Exported as a type so Plan 20-04 mid-run wiring can build the same shape
 * when calling `checkWalletBalance` from inside the periodic interval.
 */
export type PreflightChain = ChainConfig & {
    httpProvider: JsonRpcProvider;
    wallet: Wallet | { address: string };
};

/**
 * The registry shape accepted by `preflight()` / `preflightDryRun()`. Plan
 * 20-04 wires the input by mapping the bot orchestrator's per-chain
 * ChainContext objects (which already hold httpProvider + wallet alongside
 * the chain config) into this shape.
 */
export type PreflightRegistry = Map<string, PreflightChain>;

/**
 * Phase 24 plan 24-14 (AUD-DB-010, OD-57, D-50, R13): the text of an error, safe for a log line and
 * a Telegram message. An HTTP-level RPC error from ethers ends with info={ "requestUrl": ... }, the
 * whole RPC URL with its API key, so every reason or detail built from an error goes through this:
 * URLs keep their scheme and host only (path segments, query values and userinfo masked), and
 * every configured secret value is removed in every encoding.
 */
export function errorText(err: unknown): string {
    return redactText(err instanceof Error ? err.message : String(err));
}

// ---------------------------------------------------------------------------
// Public PreflightResult shape
// ---------------------------------------------------------------------------

export interface PreflightResult {
    chain: string;
    check:
        | 'wallet-balance'
        | 'rpc-chainid'
        | 'rpc-block-age'
        | 'mev-health'
        | 'honeypot-checker-code'
        | 'cross-env-rule'
        | 'antirug-live-gate'
        | 'stale-data'
        // Plan 24-14 Task 4 (AUD-DB-026, D-54): the CLI's read-only database step (schema version and
        // pending legacy data, read through a probe copy).
        | 'db-schema'
        // Phase 21.2 / Plan 21.2-08 (Finding A): buy-time entry affordability gate
        // — REFUSE a snipe the wallet cannot guarantee an exit from.
        | 'entry-exit-affordability';
    passed: boolean;
    reason?: string;
    /** Plan 24-14 Task 4: something the operator must act on that is not a failure (a pending upgrade). */
    note?: string;
    details?: Record<string, unknown>;
}
