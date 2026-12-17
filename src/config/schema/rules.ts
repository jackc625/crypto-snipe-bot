// src/config/schema/rules.ts
//
// Phase 27 plan 27-15 (QUAL-04; D-05, D-06): the settings rules that read more than one key, as the
// config schema's own checks. Each rule is one predicate with its message builder (src/config/errors.ts);
// the per-call readers (CROSS_KEY_RULES, GLOBAL_CROSS_KEY_RULES, the boot's trailing and backfill
// checks, collectEnvProblems) and the whole-schema parse (src/config/schema.ts) both call it, so a rule
// and its text are defined once.
//
// A schema-level check runs on the parsed values (blank already the default) and only when none of
// the keys it reads has its own refusal: one bad value is reported once, by its own field (the
// preflight's rule, plan 24-14 Task 3).

import { CHAIN_PREFIXES, type EnvRuleKey, gweiTextToWei } from './base.ts';
import {
    backfillCeilingMessage,
    envRuleRequiredMessage,
    gasCeilingMessage,
    staleThresholdMessage,
    trailingRangeMessage,
    watchdogBudgetMessage,
} from '../errors.ts';

/**
 * Plan 24-12 Task 5 (AUD-TX-019, OD-55, D-17; the 1.125 factor also D-57, OD-17, OD-54): a chain's
 * anti-rug gas ceiling must be at least 1.125 x its routine ceiling. D-17 makes the anti-rug ceiling
 * the higher one, and D-57's takeover bids 12.5% above a transaction that may sit at the routine
 * ceiling; with a smaller margin the takeover could never fit and an anti-rug sell would wait behind a
 * ceiling-stuck buy. Compared exactly in wei.
 */
export function gasCeilingProblem(prefix: string, routineWei: bigint, antiRugWei: bigint): string | null {
    return 8n * antiRugWei >= 9n * routineWei ? null : gasCeilingMessage(prefix, antiRugWei, routineWei);
}

/**
 * Plan 24-23 Task 4 (AUD-DB-028 / 24-REVIEW.md CR-17; D-22): the exit watchdog covers one confirm
 * window plus one RPC bound: an exit abandoned at a shorter budget can never land. `>=` because the
 * defaults are exactly 60000 = 45000 + 15000. Plan 24-27 (CR-07) sizes each exit's own budget from its
 * ladder and keeps WATCHDOG_BUDGET_MS as the floor under it; this rule keeps that floor valid.
 */
export function watchdogBudgetProblem(watchdog: number, window: number, rpc: number): string | null {
    return watchdog >= window + rpc ? null : watchdogBudgetMessage(watchdog, window, rpc);
}

/**
 * Plan 24-23 Task 4 (AUD-DB-037 / 24-REVIEW.md IN-29): the stale-position warn threshold is at most
 * the error threshold; reversed, checkStaleData reports a stale row only at the error level and only
 * after the warn threshold, so the warn tier is silently lost. Equal is allowed.
 */
export function staleThresholdProblem(warn: number, error: number): string | null {
    return warn <= error ? null : staleThresholdMessage(warn, error);
}

/** Plan 24-09 Task 4 (AUD-EXIT-016, OD-46, D-22): the trailing minimum may not exceed the maximum (the effective percentage is clamped into [min, max]). */
export function trailingRangeProblem(min: number, max: number): string | null {
    return min > max ? trailingRangeMessage(min, max) : null;
}

/** The chain registry's boot check: a chain's backfill ceiling holds at least one getLogs chunk. */
export function backfillCeilingProblem(prefix: string, cap: number, ceiling: number): string | null {
    return ceiling < cap ? backfillCeilingMessage(prefix, cap, ceiling) : null;
}

/** One schema-level check: the keys it reads (it is skipped when one of them has its own refusal) and its problem, or null. */
interface SchemaCheck {
    keys: string[];
    problem(values: Readonly<Record<string, unknown>>): string | null;
}

/**
 * The wei of a gwei setting the schema accepted. Its text had at most 9 decimals and at most 6 whole
 * digits (the ceilings are at most 100000 gwei), at most 15 significant digits, which a double holds
 * exactly, so toFixed(9) gives back that text's exact digits and the wei equals the text's wei.
 */
function gweiWei(value: unknown): bigint {
    return gweiTextToWei((value as number).toFixed(9));
}

/** A rule key's requiredWhen as a schema-level check: required and blank is a problem. */
export function ruleChecks(rules: ReadonlyArray<EnvRuleKey>): SchemaCheck[] {
    return rules.map((rule) => ({
        keys: [rule.key],
        problem: (v) => (v[rule.key] === undefined && rule.requiredWhen?.(v as NodeJS.ProcessEnv) ? envRuleRequiredMessage(rule.key, rule.allowed) : null),
    }));
}

/** The cross-key rules as schema-level checks, in the preflight's order. */
export const CROSS_KEY_CHECKS: ReadonlyArray<SchemaCheck> = Object.freeze([
    ...CHAIN_PREFIXES.map((prefix): SchemaCheck => ({
        keys: [`${prefix}_MAX_GAS_PRICE_GWEI`, `${prefix}_ANTIRUG_MAX_GAS_PRICE_GWEI`],
        problem: (v) => gasCeilingProblem(prefix, gweiWei(v[`${prefix}_MAX_GAS_PRICE_GWEI`]), gweiWei(v[`${prefix}_ANTIRUG_MAX_GAS_PRICE_GWEI`])),
    })),
    {
        keys: ['WATCHDOG_BUDGET_MS', 'MEV_CONFIRM_WINDOW_MS', 'RPC_TIMEOUT_MS'],
        problem: (v) => watchdogBudgetProblem(v.WATCHDOG_BUDGET_MS as number, v.MEV_CONFIRM_WINDOW_MS as number, v.RPC_TIMEOUT_MS as number),
    },
    { keys: ['STALE_WARN_SEC', 'STALE_ERROR_SEC'], problem: (v) => staleThresholdProblem(v.STALE_WARN_SEC as number, v.STALE_ERROR_SEC as number) },
    { keys: ['TRAILING_MIN_PCT', 'TRAILING_MAX_PCT'], problem: (v) => trailingRangeProblem(v.TRAILING_MIN_PCT as number, v.TRAILING_MAX_PCT as number) },
    ...CHAIN_PREFIXES.map((prefix): SchemaCheck => ({
        keys: [`${prefix}_ANTIRUG_BACKFILL_CAP_BLOCKS`, `${prefix}_ANTIRUG_MAX_BACKFILL_BLOCKS`],
        problem: (v) =>
            backfillCeilingProblem(prefix, v[`${prefix}_ANTIRUG_BACKFILL_CAP_BLOCKS`] as number, v[`${prefix}_ANTIRUG_MAX_BACKFILL_BLOCKS`] as number),
    })),
]);
