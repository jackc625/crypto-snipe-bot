import { CHAIN_PREFIXES, type ChainPrefix } from './schema/base.ts';
import { EnvNumberError, readEnvNumber, readChainGweiWei } from './envParse.ts';
import { gasCeilingProblem, staleThresholdProblem, watchdogBudgetProblem } from './schema/rules.ts';

/** A rule over several keys of one chain prefix: a message naming the keys and values, or null. */
export interface CrossKeyRule {
    /** The suffixes the rule reads, as `<PREFIX>_<SUFFIX>`. */
    keys: string[];
    check(env: NodeJS.ProcessEnv, prefix: ChainPrefix): string | null;
}

/**
 * Plan 24-12 Task 5 (AUD-TX-019, OD-55, D-17; the 1.125 factor also D-57, OD-17, OD-54): rules over
 * several keys of one chain, each evaluated per prefix on the effective values (empty means the
 * default). The boot (src/chainRegistry.ts buildChainRegistry, for every chain it builds) refuses on
 * any message; 24-14's preflight lists them with every other bad setting. A key whose own value is
 * malformed is not judged here (its own parse error reports it).
 */
export const CROSS_KEY_RULES: ReadonlyArray<CrossKeyRule> = Object.freeze([
    {
        // The anti-rug ceiling at least 1.125 x the routine one, compared exactly in wei (the rule and its
        // reasons: src/config/schema/rules.ts gasCeilingProblem, which the whole-schema parse also runs).
        keys: ['MAX_GAS_PRICE_GWEI', 'ANTIRUG_MAX_GAS_PRICE_GWEI'],
        check(env: NodeJS.ProcessEnv, prefix: ChainPrefix): string | null {
            let routineWei: bigint;
            let antiRugWei: bigint;
            try {
                routineWei = readChainGweiWei(prefix, 'MAX_GAS_PRICE_GWEI', env);
                antiRugWei = readChainGweiWei(prefix, 'ANTIRUG_MAX_GAS_PRICE_GWEI', env);
            } catch (err) {
                if (err instanceof EnvNumberError) return null;
                throw err;
            }
            return gasCeilingProblem(prefix, routineWei, antiRugWei);
        },
    },
]);

/** Every CROSS_KEY_RULES message for the given prefixes (all four by default), in order. */
export function crossKeyProblems(env: NodeJS.ProcessEnv = process.env, prefixes: ReadonlyArray<ChainPrefix> = CHAIN_PREFIXES): string[] {
    const out: string[] = [];
    for (const prefix of prefixes) {
        for (const rule of CROSS_KEY_RULES) {
            const message = rule.check(env, prefix);
            if (message !== null) out.push(message);
        }
    }
    return out;
}

/** A rule over several ENV_NUMBER_SPECS keys (not per chain): a message naming the keys and values, or null. */
export interface GlobalCrossKeyRule {
    /** The full keys the rule reads. */
    keys: string[];
    check(env: NodeJS.ProcessEnv): string | null;
}

/** Thrown by assertEnvNumbers when a GLOBAL_CROSS_KEY_RULES entry fails; the message names the keys. */
export class EnvCrossKeyError extends Error {
    readonly code = 'ENV_CROSS_KEY_INVALID' as const;
    readonly keys: string[];

    constructor(keys: string[], message: string) {
        super(message);
        this.name = 'EnvCrossKeyError';
        this.keys = keys;
    }
}

/** Each key's effective value, or null when one of them has its own parse error (reported by that error). */
function effectiveValues(env: NodeJS.ProcessEnv, keys: string[]): number[] | null {
    try {
        return keys.map((k) => readEnvNumber(k, env));
    } catch (err) {
        if (err instanceof EnvNumberError) return null;
        throw err;
    }
}

/**
 * Plan 24-23 Task 4 (AUD-DB-028 / 24-REVIEW.md CR-17; D-22): rules over several keys of
 * ENV_NUMBER_SPECS, on the effective values (empty means the default). The boot (assertEnvNumbers,
 * src/bot.ts) refuses on any message and the preflight's settings stage (collectEnvProblems) lists
 * them with every other bad setting. A key whose own value is malformed is not judged here (its own
 * parse error reports it).
 */
export const GLOBAL_CROSS_KEY_RULES: ReadonlyArray<GlobalCrossKeyRule> = Object.freeze([
    {
        // 1. The exit watchdog covers one confirm window plus one RPC bound (CR-17; the rule and its
        // reasons: src/config/schema/rules.ts watchdogBudgetProblem).
        keys: ['WATCHDOG_BUDGET_MS', 'MEV_CONFIRM_WINDOW_MS', 'RPC_TIMEOUT_MS'],
        check(env: NodeJS.ProcessEnv): string | null {
            const v = effectiveValues(env, ['WATCHDOG_BUDGET_MS', 'MEV_CONFIRM_WINDOW_MS', 'RPC_TIMEOUT_MS']);
            if (v === null) return null;
            const [watchdog, window, rpc] = v;
            if (watchdog === undefined || window === undefined || rpc === undefined) return null;
            return watchdogBudgetProblem(watchdog, window, rpc);
        },
    },
    {
        // 2. Plan 24-23 Task 4 (AUD-DB-037 / 24-REVIEW.md IN-29): the stale-position warn threshold is
        // at most the error threshold (the rule and its reasons: src/config/schema/rules.ts staleThresholdProblem).
        keys: ['STALE_WARN_SEC', 'STALE_ERROR_SEC'],
        check(env: NodeJS.ProcessEnv): string | null {
            const v = effectiveValues(env, ['STALE_WARN_SEC', 'STALE_ERROR_SEC']);
            if (v === null) return null;
            const [warn, error] = v;
            if (warn === undefined || error === undefined) return null;
            return staleThresholdProblem(warn, error);
        },
    },
]);

/** Every GLOBAL_CROSS_KEY_RULES message, in order, as { keys, message }. */
export function globalCrossKeyProblems(env: NodeJS.ProcessEnv, rules: ReadonlyArray<GlobalCrossKeyRule>): Array<{ keys: string[]; message: string }> {
    const out: Array<{ keys: string[]; message: string }> = [];
    for (const rule of rules) {
        const message = rule.check(env);
        if (message !== null) out.push({ keys: rule.keys, message });
    }
    return out;
}
