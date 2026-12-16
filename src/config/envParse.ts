import { type EnvNumberSpec, type ChainEnvNumberSpec, CHAIN_PREFIXES, type ChainPrefix, ENV_NUMBER_SPECS } from './envSpecs.ts';
import { CHAIN_ENV_NUMBER_SPECS } from './chainEnvSpecs.ts';

/** A numeric setting the operator gave that the bot refuses. */
export class EnvNumberError extends Error {
    readonly code = 'ENV_NUMBER_INVALID' as const;
    readonly key: string;
    readonly value: string;

    constructor(key: string, value: string, spec: EnvNumberSpec, defaultShown: number | null) {
        const kind = spec.integer ? 'integer' : 'number';
        const zero = !spec.allowZero && spec.min <= 0 && spec.max >= 0 ? ', not 0' : '';
        const decimals = spec.maxDecimals !== undefined && !spec.integer ? `, at most ${spec.maxDecimals} decimals` : '';
        const def = defaultShown !== null ? String(defaultShown) : (spec.unsetText ?? 'none');
        // Plan 24-09 Task 1: the message never starts as a `.env`-style `KEY=` line, so a refusal can
        // be recorded in the env snapshot without tripping its secret-line guard (AC-26).
        super(
            `${key} (set to ${value}) is not valid: expected ${kind} from ${spec.min} to ${spec.max}${zero}${decimals} (${spec.unit}); leave it empty to use the default ${def}`,
        );
        this.name = 'EnvNumberError';
        this.key = key;
        this.value = value;
    }
}

const INTEGER_RE = /^-?\d+$/;
const DECIMAL_RE = /^-?\d+(\.\d+)?$/;

/** Parses one present value against its spec, or throws EnvNumberError. `raw` is never empty here. */
function parseValue(key: string, raw: string, spec: EnvNumberSpec, defaultShown: number | null): number {
    const t = raw.trim();
    const fail = () => new EnvNumberError(key, raw, spec, defaultShown);
    if (!(spec.integer ? INTEGER_RE : DECIMAL_RE).test(t)) throw fail();
    if (spec.maxDecimals !== undefined && (t.split('.')[1] ?? '').length > spec.maxDecimals) throw fail();
    const n = Number(t);
    if (!Number.isFinite(n)) throw fail();
    if (spec.integer && !Number.isSafeInteger(n)) throw fail();
    if (!spec.allowZero && n === 0) throw fail();
    if (n < spec.min || n > spec.max) throw fail();
    return n;
}

export const isUnset = (raw: string | undefined): raw is undefined => raw === undefined || raw.trim() === '';

function specFor<T extends EnvNumberSpec>(key: string, specs: Readonly<Record<string, T>>): T {
    const spec = Object.prototype.hasOwnProperty.call(specs, key) ? specs[key] : undefined;
    if (!spec) throw new Error(`envNumber: ${key} is not a registered numeric setting (add it to the spec table with its .env.example line)`);
    return spec;
}

/** Reads a numeric key that has a documented default. Unset, '' or whitespace -> the default (D-19). */
export function readEnvNumber(key: string, env: NodeJS.ProcessEnv = process.env, specs: Readonly<Record<string, EnvNumberSpec>> = ENV_NUMBER_SPECS): number {
    const spec = specFor(key, specs);
    if (spec.default === null) throw new Error(`envNumber: ${key} has no numeric default; read it with readOptionalEnvNumber`);
    const raw = env[key];
    if (isUnset(raw)) return spec.default;
    return parseValue(key, raw, spec, spec.default);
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
    if (isUnset(raw)) return null;
    return parseValue(key, raw, spec, null);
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
    if (isUnset(raw)) return { value: def, text: null };
    return { value: parseValue(key, raw, spec, def), text: raw.trim() };
}

// ---------------------------------------------------------------------------
// Gas-price ceilings in wei, and the cross-key rules (plan 24-12 Task 5, AUD-TX-019, OD-55, D-17)
// ---------------------------------------------------------------------------

const GWEI_TEXT_RE = /^(\d+)(?:\.(\d{1,9}))?$/;

/** Exact gwei text (at most 9 decimals, no exponent) to wei. Throws on anything else. */
function gweiTextToWei(text: string): bigint {
    const m = GWEI_TEXT_RE.exec(text.trim());
    if (!m) throw new Error(`envNumber: ${JSON.stringify(text)} is not a gwei amount with at most 9 decimals`);
    return BigInt(m[1]) * 1_000_000_000n + BigInt((m[2] ?? '').padEnd(9, '0'));
}

/** Wei as gwei text, exact, trailing zeros trimmed (100000000000n -> "100", 1500000000n -> "1.5"). */
export function weiToGweiText(wei: bigint): string {
    const whole = wei / 1_000_000_000n;
    const frac = (wei % 1_000_000_000n).toString().padStart(9, '0').replace(/0+$/, '');
    return frac ? `${whole}.${frac}` : whole.toString();
}

/**
 * `<PREFIX>_<SUFFIX>` of a gwei setting, in wei: the operator's accepted text, else the chain default,
 * converted exactly. Throws EnvNumberError for a bad value, as readChainEnvNumber does.
 */
export function readChainGweiWei(prefix: ChainPrefix, suffix: string, env: NodeJS.ProcessEnv = process.env): bigint {
    const r = readChainEnvSetting(prefix, suffix, env);
    return gweiTextToWei(r.text ?? String(r.value));
}
