// src/utils/envNumber.ts
//
// Phase 24 plan 24-02 Task 9 (CAP-06 groundwork; rulings D-19, D-20, D-22): the ONE strict parser for
// numeric settings, and the one spec table it reads. No consumer yet: the fixing plans move each key
// to it in the behavior commit of the finding it fixes (24-09 moves the risk, config, exit and
// anti-rug keys, and SIGINT_GRACE_MS in src/bot.ts), so this module changes no bot behavior.
//
// Why a separate module (not src/config.ts): config.ts reads the environment at import and is
// imported by modules the dashboard routes and preflight already load; this module has no
// import-time side effects and no imports at all, so any consumer can import it without changing
// load order.
//
// Rules (24-FIX-PROTOCOL.md section 6):
//   - undefined, '' and whitespace-only mean the documented default (D-19: empty = unset).
//   - anything else must match the WHOLE trimmed string as a decimal number (integer-only for an
//     integer spec): `abc`, `ten`, `10abc`, `NaN`, `Infinity`, `60s`, `1e3`, `0x10` are refused,
//     never read as a prefix and never replaced by the default (the fail-open shape of
//     parseInt(raw || 'default') this replaces).
//   - a value outside [min, max], or 0 where allowZero is false, is refused.
//   - a refusal throws EnvNumberError (code ENV_NUMBER_INVALID) naming the key, the value and the
//     allowed range, so boot can refuse with a message the operator can act on.
//   - an optional key with no numeric default (default: null, for example MAX_POSITION_SIZE: unset
//     means "no extra cap") is read with readOptionalEnvNumber, which returns null when unset; it
//     never invents a default (D-20), and a malformed value still throws.
// There is no lenient mode and no switch that restores the old parsing (AC-69).
//
// Every key in these tables must appear in .env.example with its default and a one-line
// description (AC-62; test/unit/envExampleSpecs.test.ts enforces it), and in test/.env.test
// (test/unit/rails/envExampleSync.test.ts keeps the two key sets equal).

/** One numeric setting: its documented default and the range the bot enforces. */
export interface EnvNumberSpec {
    /** The documented default, or null for an optional key that has no numeric default. */
    default: number | null;
    /** Required when default is null: what unset means, in plain words (for example "uses per-chain snipeAmount"). */
    unsetText?: string;
    min: number;
    max: number;
    integer: boolean;
    allowZero: boolean;
    /** The unit shown in the error, for example "ms" or "ETH". */
    unit: string;
    /** The one-line description, as .env.example carries it. */
    description: string;
}

/** A per-chain setting `<PREFIX>_<SUFFIX>`: the spec, with per-chain defaults where they differ. */
export interface ChainEnvNumberSpec extends EnvNumberSpec {
    defaults?: { eth: number | null; bsc: number | null; base: number | null; arb: number | null };
}

/** A non-numeric key a new rule reads (for example 24-11's TELEGRAM_ALLOW_MODE). */
export interface EnvRuleKey {
    key: string;
    /** When the key is required (for example: the Telegram listener is configured). */
    requiredWhen?: (env: NodeJS.ProcessEnv) => boolean;
    /** The bracketed label .env.example shows for a required key, for example "REQUIRED when the Telegram listener is configured". */
    requiredLabel?: string;
    /** The allowed values, each of which .env.example must name. */
    allowed?: string[];
    description: string;
}

/** The chain prefixes of `<PREFIX>_<SUFFIX>` keys (src/chainRegistry.ts templates). */
export const CHAIN_PREFIXES = ['ETH', 'BSC', 'BASE', 'ARB'] as const;
export type ChainPrefix = (typeof CHAIN_PREFIXES)[number];

/**
 * Every numeric key read through the parser, by full key. Each fix that moves a consumer adds its
 * keys in its own behavior commit.
 */
export const ENV_NUMBER_SPECS: Readonly<Record<string, EnvNumberSpec>> = Object.freeze({
    // The range is the one src/bot.ts enforces today (it accepts any positive whole number of ms),
    // and nothing narrower: min 1, no zero, and at most 2147483647, the largest delay Node's
    // setTimeout honours (a larger value is reset by Node to 1 ms). D-19's strictness (`10abc`,
    // `abc` refused instead of falling back) is the only change, and it lands with the consumer in
    // plan 24-09 Task 1.
    SIGINT_GRACE_MS: {
        default: 8000,
        min: 1,
        max: 2147483647,
        integer: true,
        allowZero: false,
        unit: 'ms',
        description: 'two-stage SIGINT grace period (ms) before force-exit',
    },
    // Plan 24-05 (AUD-TX-008, OD-54, D-04): read by src/utils/provider.ts for every HTTP provider
    // request and every relay request on the signing path. The default is the documented 15000;
    // 1 s to 2 min keeps a value that is neither instant nor longer than any confirm window.
    RPC_TIMEOUT_MS: {
        default: 15000,
        min: 1000,
        max: 120000,
        integer: true,
        allowZero: false,
        unit: 'ms',
        description: 'wall-clock bound on every RPC and relay call; a timed-out call is reconciled from chain truth, it never releases the nonce lock early',
    },
    // Plan 24-05 (AUD-TX-003, OD-17, D-06): read by src/utils/nonceAuthority.ts at every queued
    // acquire (and once at boot, so a bad value refuses to start). Sized in 24-FIX-PROTOCOL.md
    // section 11: the longest legitimate routine hold is about 384 s (4 buy attempts), so 450 s fails
    // no waiter behind a legitimate hold; 1 s to 1 h keeps a value that is neither instant nor endless.
    NONCE_LOCK_WAIT_MS: {
        default: 450000,
        min: 1000,
        max: 3600000,
        integer: true,
        allowZero: false,
        unit: 'ms',
        description: 'longest a routine signing op waits for the wallet nonce lock; at the bound it is dropped (never runs later) and alerted',
    },
    // The anti-rug (priority) lane's bound: one anti-rug sell behind another (about 120 s) plus margin.
    NONCE_LOCK_PRIORITY_WAIT_MS: {
        default: 150000,
        min: 1000,
        max: 3600000,
        integer: true,
        allowZero: false,
        unit: 'ms',
        description: 'longest an anti-rug signing op waits for the wallet nonce lock; at the bound it is dropped (never runs later) and alerted',
    },
});

/** Every per-chain numeric key, by suffix (empty until a fix registers one). */
export const CHAIN_ENV_NUMBER_SPECS: Readonly<Record<string, ChainEnvNumberSpec>> = Object.freeze({
    // Plan 24-05 (AUD-TX-012, OD-54, D-04): read by src/chainRegistry.ts for every chain. Today's
    // public route already waits tx.wait(3), so 3 is the default on every chain; 64 blocks is ETH
    // finality (two epochs), the most any chain here needs.
    CONFIRM_DEPTH: {
        default: 3,
        min: 1,
        max: 64,
        integer: true,
        allowZero: false,
        unit: 'blocks',
        description: 'confirmation depth: a reported inclusion is re-checked once the head reaches inclusion + depth - 1; a reorged-out buy or sell is repaired and alerted',
    },
});

/** Every non-numeric key a new rule reads (empty until 24-11 adds TELEGRAM_ALLOW_MODE). */
export const ENV_RULE_KEYS: ReadonlyArray<EnvRuleKey> = Object.freeze([]);

/** A numeric setting the operator gave that the bot refuses. */
export class EnvNumberError extends Error {
    readonly code = 'ENV_NUMBER_INVALID' as const;
    readonly key: string;
    readonly value: string;

    constructor(key: string, value: string, spec: EnvNumberSpec, defaultShown: number | null) {
        const kind = spec.integer ? 'integer' : 'number';
        const zero = !spec.allowZero && spec.min <= 0 && spec.max >= 0 ? ', not 0' : '';
        const def = defaultShown !== null ? String(defaultShown) : (spec.unsetText ?? 'none');
        super(`${key}=${value} is not valid: expected ${kind} from ${spec.min} to ${spec.max}${zero} (${spec.unit}); leave it empty to use the default ${def}`);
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
    const n = Number(t);
    if (!Number.isFinite(n)) throw fail();
    if (spec.integer && !Number.isSafeInteger(n)) throw fail();
    if (!spec.allowZero && n === 0) throw fail();
    if (n < spec.min || n > spec.max) throw fail();
    return n;
}

const isUnset = (raw: string | undefined): raw is undefined => raw === undefined || raw.trim() === '';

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
export function readOptionalEnvNumber(key: string, env: NodeJS.ProcessEnv = process.env, specs: Readonly<Record<string, EnvNumberSpec>> = ENV_NUMBER_SPECS): number | null {
    const spec = specFor(key, specs);
    if (spec.default !== null) throw new Error(`envNumber: ${key} has a numeric default (${spec.default}); read it with readEnvNumber`);
    const raw = env[key];
    if (isUnset(raw)) return null;
    return parseValue(key, raw, spec, null);
}

/** Reads `<PREFIX>_<SUFFIX>` with the chain's default (spec.defaults[chain], else spec.default). */
export function readChainEnvNumber(prefix: ChainPrefix, suffix: string, env: NodeJS.ProcessEnv = process.env, specs: Readonly<Record<string, ChainEnvNumberSpec>> = CHAIN_ENV_NUMBER_SPECS): number {
    if (!(CHAIN_PREFIXES as readonly string[]).includes(prefix)) throw new Error(`envNumber: ${String(prefix)} is not a chain prefix (${CHAIN_PREFIXES.join(', ')})`);
    const spec = specFor(suffix, specs);
    const chainKey = prefix.toLowerCase() as 'eth' | 'bsc' | 'base' | 'arb';
    const def = spec.defaults ? spec.defaults[chainKey] : spec.default;
    const key = `${prefix}_${suffix}`;
    if (def === null) throw new Error(`envNumber: ${key} has no numeric default for ${chainKey}`);
    const raw = env[key];
    if (isUnset(raw)) return def;
    return parseValue(key, raw, spec, def);
}
