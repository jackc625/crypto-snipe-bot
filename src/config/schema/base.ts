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
 * Plan 27-17 (AC-29, OD-63, AUD-DB-016): what a text setting's value must look like, judged as its
 * reader uses it (src/config/schema/fields.ts textProblem):
 *   httpUrl            an http: or https: URL (an HTTP RPC endpoint, the dashboard URL);
 *   wsUrl              a ws:, wss:, http: or https: URL (a WebSocket endpoint; the ws library turns http(s) into ws(s));
 *   privateKey         32 bytes of hex, 0x optional (ethers' Wallet adds the 0x);
 *   address            0x and 40 hex digits;
 *   addressList        comma-separated addresses, each 0x and 40 hex digits;
 *   chainList          comma-separated chain names, each eth, bsc, base or arb (the registry's parse);
 *   positiveInteger    a whole number above 0;
 *   partialSellTargets the partial-sell tiers parsePartialSellTargets accepts;
 *   choice             one of `allowed`, compared exactly, lowercased, or trimmed and lowercased, as the reader compares.
 * A text setting with no format is free text: any non-blank value is used as it is.
 */
type EnvTextFormat = 'httpUrl' | 'wsUrl' | 'privateKey' | 'address' | 'addressList' | 'chainList' | 'positiveInteger' | 'partialSellTargets' | 'choice';

/**
 * Plan 27-15 (D-05): a setting read as text (a secret, a URL, a list, a flag or a choice), as the
 * required-key list carried it: whether the boot refuses to start without it, and its description.
 * The type says what the text holds; plan 27-17 adds the format the value must have (AC-29).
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
    /** Plan 27-17 (AC-29): the format a set value must have; none means free text. */
    format?: EnvTextFormat;
    /** For a choice: the allowed values. */
    allowed?: string[];
    /** For a choice: how the value is compared, as its reader compares it. */
    match?: 'exact' | 'lowercase' | 'trimmedLowercase';
    description: string;
}

/**
 * The enabled chain names, as the chain registry reads ENABLED_CHAINS: unset, '' or only whitespace
 * means eth (D-19 / AC-29; OD-84, AUD-DB-048: the value is trimmed before the fallback); each
 * comma-separated name trimmed and lowercased; empty names dropped. Plan 27-17 (AC-28): the registry
 * and the eth RPC URL's required-when rule share it, so they cannot disagree on whether eth is enabled.
 * src/app/main.ts repeats this parse (its boot entry may load no config module before the lock).
 */
export function enabledChainNames(env: NodeJS.ProcessEnv = process.env): string[] {
    return ((env.ENABLED_CHAINS ?? '').trim() || 'eth')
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

/**
 * Plan 27-17 (AC-28, OD-63): the routine buy and exit slippage percent. It was the legacy CONFIG's
 * slippagePercent, a constant 5 and not a setting (no env key reads it); the readers that used it
 * (the V2 and V3 buys' minimum out, the routine sell floor and the routine public fallback) read it here.
 */
export const ROUTINE_SLIPPAGE_PERCENT = 5;

// ---------------------------------------------------------------------------
// Partial-sell targets (moved here from src/exit/config.ts in plan 27-17, so the schema checks the
// value with the same parser the exit engine uses; src/exit/config.ts re-exports both)
// ---------------------------------------------------------------------------

export interface PartialTier {
    multiple: number; // e.g., 2.0 for "2x"
    percent: number; // e.g., 50 for "50%"
}

/**
 * Parse PARTIAL_SELL_TARGETS env var string like "2x:50,5x:25" into PartialTier[].
 * Returns empty array if empty/undefined. Throws on invalid format or total >= 100%.
 * Per D-06: Parsed at startup.
 */
export function parsePartialSellTargets(envVal: string | undefined): PartialTier[] {
    if (!envVal || envVal.trim() === '') return [];

    // Phase 24 plan 24-09 Task 4 (AUD-EXIT-016, OD-46, D-22): each entry must be exactly
    // <multiple>x:<percent> (the whole entry, so `2abc:50` or `2x:50pct` is refused instead of read as
    // 2 and 50), the multiple above 1 (a tier at 1x or below sells at the first tick) and the percent
    // a whole number from 1 to 99.
    const tiers = envVal.split(',').map((entry) => {
        const m = /^(\d+(?:\.\d+)?)x?:(\d+)$/.exec(entry.trim());
        const multiple = m ? Number(m[1]) : NaN;
        const percent = m ? Number(m[2]) : NaN;
        if (!m || !Number.isFinite(multiple) || multiple <= 1 || !Number.isInteger(percent) || percent < 1 || percent > 99) {
            throw new Error(`Invalid PARTIAL_SELL_TARGETS entry: "${entry}" (expected <multiple above 1>x:<whole percent from 1 to 99>, for example 2x:50)`);
        }
        return { multiple, percent };
    });

    // Validate: total percentage < 100 (Pitfall 7 from research)
    const totalPct = tiers.reduce((sum, t) => sum + t.percent, 0);
    if (totalPct >= 100) {
        throw new Error(`PARTIAL_SELL_TARGETS total percentage (${totalPct}%) must be < 100%`);
    }

    // Sort by multiple ascending for deterministic evaluation (D-08: gap sell)
    return tiers.sort((a, b) => a.multiple - b.multiple);
}

// ---------------------------------------------------------------------------
// Gas-price ceilings in wei (plan 24-12 Task 5, AUD-TX-019, OD-55, D-17)
// ---------------------------------------------------------------------------

const GWEI_TEXT_RE = /^(\d+)(?:\.(\d{1,9}))?$/;

/** Exact gwei text (at most 9 decimals, no exponent) to wei. Throws on anything else. */
export function gweiTextToWei(text: string): bigint {
    const m = GWEI_TEXT_RE.exec(text.trim());
    const whole = m?.[1];
    if (!m || whole === undefined) throw new Error(`envNumber: ${JSON.stringify(text)} is not a gwei amount with at most 9 decimals`);
    return BigInt(whole) * 1_000_000_000n + BigInt((m[2] ?? '').padEnd(9, '0'));
}

/** Wei as gwei text, exact, trailing zeros trimmed (100000000000n -> "100", 1500000000n -> "1.5"). */
export function weiToGweiText(wei: bigint): string {
    const whole = wei / 1_000_000_000n;
    const frac = (wei % 1_000_000_000n).toString().padStart(9, '0').replace(/0+$/, '');
    return frac ? `${whole}.${frac}` : whole.toString();
}
