import { CHAIN_PREFIXES, type ChainPrefix } from './envSpecs.ts';
import { EnvNumberError, readEnvNumber, weiToGweiText, readChainGweiWei } from './envParse.ts';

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
        // D-17 makes the anti-rug ceiling the higher one, and D-57's takeover bids 12.5% above a
        // transaction that may sit at the routine ceiling; with a smaller margin the takeover could never
        // fit and an anti-rug sell would wait behind a ceiling-stuck buy. Compared exactly in wei.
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
            if (8n * antiRugWei >= 9n * routineWei) return null;
            const leastWei = (9n * routineWei + 7n) / 8n;
            return (
                `${prefix}_ANTIRUG_MAX_GAS_PRICE_GWEI (${weiToGweiText(antiRugWei)} gwei) must be at least 1.125 x ${prefix}_MAX_GAS_PRICE_GWEI ` +
                `(${weiToGweiText(routineWei)} gwei), that is at least ${weiToGweiText(leastWei)} gwei: an anti-rug takeover bids 12.5% above a ` +
                `transaction that may sit at the routine ceiling, so with a smaller margin it could never be sent`
            );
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
        // 1. The exit watchdog covers one confirm window plus one RPC bound: an exit abandoned at a
        // shorter budget can never land (CR-17). `>=` because the defaults are exactly
        // 60000 = 45000 + 15000. Plan 24-27 (CR-07) sizes each exit's own budget from its ladder and
        // keeps WATCHDOG_BUDGET_MS as the floor under it; this rule keeps that floor valid.
        keys: ['WATCHDOG_BUDGET_MS', 'MEV_CONFIRM_WINDOW_MS', 'RPC_TIMEOUT_MS'],
        check(env: NodeJS.ProcessEnv): string | null {
            const v = effectiveValues(env, ['WATCHDOG_BUDGET_MS', 'MEV_CONFIRM_WINDOW_MS', 'RPC_TIMEOUT_MS']);
            if (v === null) return null;
            const [watchdog, window, rpc] = v;
            if (watchdog >= window + rpc) return null;
            return (
                `WATCHDOG_BUDGET_MS (${watchdog} ms) must be at least MEV_CONFIRM_WINDOW_MS (${window} ms) + RPC_TIMEOUT_MS (${rpc} ms) = ${window + rpc} ms: ` +
                `an exit is abandoned at its watchdog budget, so a budget shorter than one confirm window plus one RPC bound can never sell`
            );
        },
    },
    {
        // 2. Plan 24-23 Task 4 (AUD-DB-037 / 24-REVIEW.md IN-29): the stale-position warn threshold is
        // at most the error threshold; reversed, checkStaleData reports a stale row only at the error
        // level and only after the warn threshold, so the warn tier is silently lost. Equal is allowed.
        keys: ['STALE_WARN_SEC', 'STALE_ERROR_SEC'],
        check(env: NodeJS.ProcessEnv): string | null {
            const v = effectiveValues(env, ['STALE_WARN_SEC', 'STALE_ERROR_SEC']);
            if (v === null) return null;
            const [warn, error] = v;
            if (warn <= error) return null;
            return `STALE_WARN_SEC (${warn} s) must not exceed STALE_ERROR_SEC (${error} s): with the warn threshold above the error threshold a stale position is never reported at the warn level`;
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
