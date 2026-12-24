// src/config/errors.ts
//
// Phase 27 plan 27-15 (QUAL-04, D-06, NAC-8): the one place each settings refusal's text is built.
// The zod schema's field error functions (src/config/schema/fields.ts), its rule and cross-key checks,
// the error classes (EnvNumberError, EnvRuleError, EnvCrossKeyError) and the preflight settings stage
// all take their text from these builders, so a refusal keeps today's exact words wherever it is
// raised (the env recordings hold them).
//
// No message starts as a `.env`-style `KEY=` line, so a refusal can be recorded in the env snapshot
// without tripping its secret-line guard (plan 24-09 Task 1, AC-26). A secret-named key's value
// (isSecretSettingName) is never part of a message: the builders say only that it is set (NAC-8).
// No secret-named key is numeric or a rule key today, so every recorded text is unchanged.

import type { ZodError } from 'zod';
import { type EnvNumberSpec, isSecretSettingName, weiToGweiText } from './schema/base.ts';

/**
 * Plan 28-12 (QUAL-07): a field's refusal text, its first issue's message. A failed parse always carries at least one
 * issue; were none there, the error's own message is the text, so a refusal is never lost.
 */
export function refusalText(error: ZodError): string {
    return error.issues[0]?.message ?? error.message;
}

/** How a refusal shows the operator's value: the value, or for a secret-named key only that it is set (NAC-8). */
function setText(key: string, value: string): string {
    return isSecretSettingName(key) ? 'set, value not shown' : `set to ${value}`;
}

/** The value an error object keeps: the operator's text, or 'set' for a secret-named key (NAC-8). */
export function shownErrorValue(key: string, value: string): string {
    return isSecretSettingName(key) ? 'set' : value;
}

// ---------------------------------------------------------------------------
// Numeric settings (EnvNumberError)
// ---------------------------------------------------------------------------

/**
 * A numeric setting's refusal: the key, the value, the kind and range (with "not 0" and the decimals
 * limit where they apply), the unit, and the default an empty value falls back to.
 */
export function envNumberMessage(key: string, value: string, spec: EnvNumberSpec, defaultShown: number | null): string {
    const kind = spec.integer ? 'integer' : 'number';
    const zero = !spec.allowZero && spec.min <= 0 && spec.max >= 0 ? ', not 0' : '';
    const decimals = spec.maxDecimals !== undefined && !spec.integer ? `, at most ${spec.maxDecimals} decimals` : '';
    const def = defaultShown !== null ? String(defaultShown) : (spec.unsetText ?? 'none');
    return `${key} (${setText(key, value)}) is not valid: expected ${kind} from ${spec.min} to ${spec.max}${zero}${decimals} (${spec.unit}); leave it empty to use the default ${def}`;
}

// ---------------------------------------------------------------------------
// Text settings
// ---------------------------------------------------------------------------

/** Plan 27-17 (AC-28, AC-29): a required setting that is missing, as the preflight's settings stage names it (key and description, never a value). */
export function envRequiredMessage(key: string, description: string): string {
    return `${key} is required: ${description}`;
}

/**
 * Plan 27-17 (AC-29, NAC-8; OD-63, AUD-DB-016): a text setting whose value does not have its format:
 * the key, the value (for a secret-named key only that it is set) and what was expected.
 */
export function envTextFormatMessage(key: string, value: string, expected: string): string {
    return `${key} (${setText(key, value)}) is not valid: expected ${expected}`;
}

/**
 * A text setting given a value that is not text. .env only ever holds text, so only a caller passing
 * its own object can reach this; the text names the key and never the value (NAC-8).
 */
export function envTextMessage(key: string): string {
    return `${key} is not valid: expected text`;
}

/**
 * Plan 27-17 (AC-28, NAC-8; OD-63, AUD-DB-011): ETH_RPC_URL and its alias ALCHEMY_URL both set to
 * different values. Names the keys only: an RPC URL can carry an API key.
 */
export function ethRpcAliasConflictMessage(): string {
    return 'ETH_RPC_URL and its alias ALCHEMY_URL are both set, to different values; the bot and every script use ETH_RPC_URL. Remove ALCHEMY_URL from .env (or give it the same value)';
}

// ---------------------------------------------------------------------------
// Non-numeric rule keys (EnvRuleError, envRuleProblems)
// ---------------------------------------------------------------------------

/** "sender, channel, both or either". */
function listAllowed(values: ReadonlyArray<string>): string {
    return values.length <= 1 ? values.join('') : `${values.slice(0, -1).join(', ')} or ${String(values[values.length - 1])}`;
}

/** What the operator should set: the allowed values when the rule lists them. */
function allowedText(allowed: ReadonlyArray<string> | undefined): string {
    return allowed ? `set it to ${listAllowed(allowed)} (see .env.example)` : 'see .env.example';
}

/** A required rule key that is unset or blank. */
export function envRuleRequiredMessage(key: string, allowed: ReadonlyArray<string> | undefined): string {
    return `${key} is required: ${allowedText(allowed)}`;
}

/** A rule key set to a value that is not one of its allowed values. */
export function envRuleInvalidMessage(key: string, value: string, allowed: ReadonlyArray<string> | undefined): string {
    return `${key} (${setText(key, value)}) is not valid: ${allowedText(allowed)}`;
}

/** EnvRuleError's text: every problem's message, in order, joined with '; '. */
export function envRuleErrorMessage(problems: ReadonlyArray<{ message: string }>): string {
    return problems.map((p) => p.message).join('; ');
}

// ---------------------------------------------------------------------------
// Cross-key rules (CROSS_KEY_RULES, GLOBAL_CROSS_KEY_RULES and the boot's two pair checks)
// ---------------------------------------------------------------------------

/** The least anti-rug ceiling in wei: 1.125 x the routine ceiling, rounded up. */
function leastAntiRugWei(routineWei: bigint): bigint {
    return (9n * routineWei + 7n) / 8n;
}

/** A chain's anti-rug gas ceiling under 1.125 x its routine ceiling (D-17, D-57). */
export function gasCeilingMessage(prefix: string, antiRugWei: bigint, routineWei: bigint): string {
    return (
        `${prefix}_ANTIRUG_MAX_GAS_PRICE_GWEI (${weiToGweiText(antiRugWei)} gwei) must be at least 1.125 x ${prefix}_MAX_GAS_PRICE_GWEI ` +
        `(${weiToGweiText(routineWei)} gwei), that is at least ${weiToGweiText(leastAntiRugWei(routineWei))} gwei: an anti-rug takeover bids 12.5% above a ` +
        `transaction that may sit at the routine ceiling, so with a smaller margin it could never be sent`
    );
}

/** The exit watchdog budget under one confirm window plus one RPC bound (CR-17). */
export function watchdogBudgetMessage(watchdog: number, window: number, rpc: number): string {
    return (
        `WATCHDOG_BUDGET_MS (${watchdog} ms) must be at least MEV_CONFIRM_WINDOW_MS (${window} ms) + RPC_TIMEOUT_MS (${rpc} ms) = ${window + rpc} ms: ` +
        `an exit is abandoned at its watchdog budget, so a budget shorter than one confirm window plus one RPC bound can never sell`
    );
}

/** The stale-position warn threshold above the error threshold (IN-29). */
export function staleThresholdMessage(warn: number, error: number): string {
    return `STALE_WARN_SEC (${warn} s) must not exceed STALE_ERROR_SEC (${error} s): with the warn threshold above the error threshold a stale position is never reported at the warn level`;
}

/** The trailing stop's minimum above its maximum (the boot's trailing check, plan 24-09 Task 4). */
export function trailingRangeMessage(min: number, max: number): string {
    return `TRAILING_MIN_PCT (${min}) must not exceed TRAILING_MAX_PCT (${max}): the effective trailing stop is clamped into [min, max]`;
}

/** A chain's anti-rug backfill ceiling under one getLogs chunk (the chain registry's boot check). */
export function backfillCeilingMessage(prefix: string, cap: number, ceiling: number): string {
    return `${prefix}_ANTIRUG_MAX_BACKFILL_BLOCKS (${ceiling}) must be at least ${prefix}_ANTIRUG_BACKFILL_CAP_BLOCKS (${cap}): the backfill ceiling must hold one getLogs chunk`;
}
