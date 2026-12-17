// src/config/schema/base.ts
//
// Phase 27 plan 27-15 (QUAL-04, D-05): the import-free base the config schema (src/config/schema.ts)
// and its message builders (src/config/errors.ts) share: the setting spec types, the chain prefixes,
// the secret-name rule and the exact gwei conversions. Moved here unchanged from the env-number
// modules so the schema parts and the builders need nothing from those modules (which read the
// schema), and so nothing here can form an import cycle.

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
    /**
     * Most digits allowed after the decimal point (plan 24-09 Task 1): native-currency amounts the
     * bot passes to ethers parseEther as text carry 18, the most parseEther accepts, so a value that
     * would throw inside a buy is refused at boot instead.
     */
    maxDecimals?: number;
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

/**
 * Plan 27-15 (D-05): a setting read as text (a secret, a URL, a list, a flag or a choice), as the
 * required-key list carried it: whether the boot refuses to start without it, and its description.
 * The type says what the text holds; the schema accepts any text for it today (27-17 adds the checks).
 */
export interface EnvStringSpec {
    /** The boot's presence check refuses a missing or empty value (validateEnvVars). */
    required: boolean;
    /**
     * Plan 27-17 (AC-27, AC-28, OD-63): when a key that is not always required is required (for example
     * ETH_RPC_URL: eth is enabled). The boot's presence check refuses it then, unless its alias is set.
     */
    requiredWhen?: (env: NodeJS.ProcessEnv) => boolean;
    /** Plan 27-17 (AC-28, OD-63): the older key read as this one when this one is unset or blank (ETH_RPC_URL: ALCHEMY_URL). */
    alias?: string;
    type: 'text' | 'url' | 'list' | 'flag' | 'choice';
    description: string;
}

/**
 * The enabled chain names, as the chain registry reads ENABLED_CHAINS: unset or '' means eth; each
 * comma-separated name trimmed and lowercased; empty names dropped. Plan 27-17 (AC-28): the registry
 * and the eth RPC URL's required-when rule share it, so they cannot disagree on whether eth is enabled.
 */
export function enabledChainNames(env: NodeJS.ProcessEnv = process.env): string[] {
    return (env.ENABLED_CHAINS || 'eth')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
}

/** The chain prefixes of `<PREFIX>_<SUFFIX>` keys (src/chainRegistry.ts templates). */
export const CHAIN_PREFIXES = ['ETH', 'BSC', 'BASE', 'ARB'] as const;
export type ChainPrefix = (typeof CHAIN_PREFIXES)[number];

/**
 * Whether a key's value must never be printed (shown only as set or unset). The same rule as
 * src/utils/redact.ts isSecretEnvName, kept here so this module stays import-free; a unit case
 * checks the two agree on every key of .env.example.
 */
export function isSecretSettingName(name: string): boolean {
    return /(?:^|_)(?:KEY|TOKEN|SECRET|PASSWORD|PASSPHRASE|SESSION|HASH|AUTH|MNEMONIC)(?:_|$)/.test(name) || /_URL$/.test(name);
}

// ---------------------------------------------------------------------------
// Gas-price ceilings in wei (plan 24-12 Task 5, AUD-TX-019, OD-55, D-17)
// ---------------------------------------------------------------------------

const GWEI_TEXT_RE = /^(\d+)(?:\.(\d{1,9}))?$/;

/** Exact gwei text (at most 9 decimals, no exponent) to wei. Throws on anything else. */
export function gweiTextToWei(text: string): bigint {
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
