import type { ZodType } from 'zod';
import { type EnvNumberSpec, type ChainEnvNumberSpec, CHAIN_PREFIXES, type ChainPrefix, gweiTextToWei } from './schema/base.ts';
import { numberField } from './schema/fields.ts';
import { settingField } from './schema.ts';
import { shownErrorValue } from './errors.ts';
import { ENV_NUMBER_SPECS } from './envSpecs.ts';
import { CHAIN_ENV_NUMBER_SPECS } from './chainEnvSpecs.ts';

/** A numeric setting the operator gave that the bot refuses. */
export class EnvNumberError extends Error {
    readonly code = 'ENV_NUMBER_INVALID' as const;
    readonly key: string;
    /** The operator's value, or 'set' for a secret-named key (NAC-8). */
    readonly value: string;

    /** `message` is the zod field's refusal, built by envNumberMessage (src/config/errors.ts, D-06). */
    constructor(key: string, value: string, message: string) {
        super(message);
        this.name = 'EnvNumberError';
        this.key = key;
        this.value = shownErrorValue(key, value);
    }
}

export const isUnset = (raw: string | undefined): raw is undefined => raw === undefined || raw.trim() === '';

function specFor<T extends EnvNumberSpec>(key: string, specs: Readonly<Record<string, T>>): T {
    const spec = Object.prototype.hasOwnProperty.call(specs, key) ? specs[key] : undefined;
    if (!spec) throw new Error(`envNumber: ${key} is not a registered numeric setting (add it to the spec table with its .env.example line)`);
    return spec;
}

/**
 * Plan 27-15 (D-05, D-06): one raw value through its zod field. A key of the shipped tables is read
 * through the merged schema's own field; a caller's own spec table gets a field built from its spec
 * by the same builder. Returns the parsed value (the default when blank), or throws EnvNumberError
 * carrying the field's refusal text.
 */
function parseSetting(key: string, raw: string | undefined, schemaField: ZodType | undefined, spec: EnvNumberSpec, defaultShown: number | null): number | null {
    const r = (schemaField ?? numberField(key, spec, defaultShown)).safeParse(raw);
    if (r.success) return r.data as number | null;
    throw new EnvNumberError(key, raw ?? '', r.error.issues[0].message);
}

/** Reads a numeric key that has a documented default. Unset, '' or whitespace -> the default (D-19). */
export function readEnvNumber(key: string, env: NodeJS.ProcessEnv = process.env, specs: Readonly<Record<string, EnvNumberSpec>> = ENV_NUMBER_SPECS): number {
    const spec = specFor(key, specs);
    if (spec.default === null) throw new Error(`envNumber: ${key} has no numeric default; read it with readOptionalEnvNumber`);
    const raw = env[key];
    return parseSetting(key, raw, specs === ENV_NUMBER_SPECS ? settingField(key) : undefined, spec, spec.default) as number;
}

/** Reads an optional numeric key with no numeric default (default: null). Unset, '' or whitespace -> null; a malformed value still throws. */
export function readOptionalEnvNumber(
    key: string,
    env: NodeJS.ProcessEnv = process.env,
    specs: Readonly<Record<string, EnvNumberSpec>> = ENV_NUMBER_SPECS,
): number | null {
    const spec = specFor(key, specs);
    if (spec.default !== null) throw new Error(`envNumber: ${key} has a numeric default (${spec.default}); read it with readEnvNumber`);
    const raw = env[key];
    return parseSetting(key, raw, specs === ENV_NUMBER_SPECS ? settingField(key) : undefined, spec, null);
}

/** Reads `<PREFIX>_<SUFFIX>` with the chain's default (spec.defaults[chain], else spec.default). */
export function readChainEnvNumber(
    prefix: ChainPrefix,
    suffix: string,
    env: NodeJS.ProcessEnv = process.env,
    specs: Readonly<Record<string, ChainEnvNumberSpec>> = CHAIN_ENV_NUMBER_SPECS,
): number {
    return readChainEnvSetting(prefix, suffix, env, specs).value;
}

/**
 * Plan 24-09 Task 1: reads `<PREFIX>_<SUFFIX>` exactly as readChainEnvNumber does (same default,
 * same strict parse, same refusal) and also returns the operator's text, trimmed, when the key is
 * set (null when unset or empty). The chain registry hands native amounts to ethers parseEther as
 * text, so it keeps the text the operator wrote (`1.0` stays `1.0`) once the parser accepted it.
 */
export function readChainEnvSetting(
    prefix: ChainPrefix,
    suffix: string,
    env: NodeJS.ProcessEnv = process.env,
    specs: Readonly<Record<string, ChainEnvNumberSpec>> = CHAIN_ENV_NUMBER_SPECS,
): { value: number; text: string | null } {
    if (!(CHAIN_PREFIXES as readonly string[]).includes(prefix))
        throw new Error(`envNumber: ${String(prefix)} is not a chain prefix (${CHAIN_PREFIXES.join(', ')})`);
    const spec = specFor(suffix, specs);
    const chainKey = prefix.toLowerCase() as 'eth' | 'bsc' | 'base' | 'arb';
    const def = spec.defaults ? spec.defaults[chainKey] : spec.default;
    const key = `${prefix}_${suffix}`;
    if (def === null) throw new Error(`envNumber: ${key} has no numeric default for ${chainKey}`);
    const raw = env[key];
    const value = parseSetting(key, raw, specs === CHAIN_ENV_NUMBER_SPECS ? settingField(key) : undefined, spec, def) as number;
    return { value, text: isUnset(raw) ? null : raw.trim() };
}

// ---------------------------------------------------------------------------
// Gas-price ceilings in wei (plan 24-12 Task 5, AUD-TX-019, OD-55, D-17)
// ---------------------------------------------------------------------------

/**
 * `<PREFIX>_<SUFFIX>` of a gwei setting, in wei: the operator's accepted text, else the chain default,
 * converted exactly. Throws EnvNumberError for a bad value, as readChainEnvNumber does.
 */
export function readChainGweiWei(prefix: ChainPrefix, suffix: string, env: NodeJS.ProcessEnv = process.env): bigint {
    const r = readChainEnvSetting(prefix, suffix, env);
    return gweiTextToWei(r.text ?? String(r.value));
}
