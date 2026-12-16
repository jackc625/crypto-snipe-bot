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

// ---------------------------------------------------------------------------
// Non-numeric rule keys (plan 24-11 Task 1, AUD-BUY-006, OD-16, D-10)
// ---------------------------------------------------------------------------

/**
 * True exactly when the Telegram alpha listener is configured: TELEGRAM_API_ID, TELEGRAM_API_HASH
 * and TELEGRAM_SESSION all set and not blank. src/telegramListener.ts startTelegramListener uses
 * this same function for its own skip check, so the TELEGRAM_ALLOW_MODE rule and the listener can
 * never disagree. TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID belong to the alert notifier and say
 * nothing about the listener. Pure and dependency-free (preflight stage 1 loads this module with no
 * Telegram client, logger or notifier).
 */
export function telegramListenerConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
    return [env.TELEGRAM_API_ID, env.TELEGRAM_API_HASH, env.TELEGRAM_SESSION].every((v) => typeof v === 'string' && v.trim() !== '');
}

/** The Telegram allow modes (D-10): nothing is inferred from which allowlists are set. */
const TELEGRAM_ALLOW_MODES = Object.freeze(['sender', 'channel', 'both', 'either'] as const);
export type TelegramAllowMode = (typeof TELEGRAM_ALLOW_MODES)[number];

/** Every non-numeric key a rule reads. */
export const ENV_RULE_KEYS: ReadonlyArray<EnvRuleKey> = Object.freeze([
    Object.freeze({
        key: 'TELEGRAM_ALLOW_MODE',
        requiredWhen: telegramListenerConfigured,
        requiredLabel: 'REQUIRED when the Telegram listener is configured',
        allowed: [...TELEGRAM_ALLOW_MODES],
        description:
            'how the Telegram listener matches message sources against its allowlists: sender (the sender list must contain the sender), channel (the channel list must contain the chat), both (both lists must match) or either (one list matches); a list the mode uses that is empty allows no one',
    }),
]);

/** A non-numeric rule key the operator gave (or left out) that the bot refuses. */
export class EnvRuleError extends Error {
    readonly code = 'ENV_RULE_INVALID' as const;
    readonly key: string;
    readonly problems: ReadonlyArray<{ key: string; message: string }>;

    constructor(problems: ReadonlyArray<{ key: string; message: string }>) {
        super(problems.map((p) => p.message).join('; '));
        this.name = 'EnvRuleError';
        this.key = problems[0]?.key ?? '';
        this.problems = problems;
    }
}

/** "sender, channel, both or either". */
function listAllowed(values: ReadonlyArray<string>): string {
    return values.length <= 1 ? values.join('') : `${values.slice(0, -1).join(', ')} or ${values[values.length - 1]}`;
}

/**
 * The shared rule evaluator (24-02 Task 9's rule shape; 24-14's preflight reads the same rules): every
 * problem with the given env for the given rules. A required key (its requiredWhen is true) that is
 * unset or blank is a problem; a set value that is not one of the allowed values (trimmed, lowercase)
 * is a problem whether or not the key is required. Messages never start as a `KEY=` line (AC-26).
 */
export function envRuleProblems(
    env: NodeJS.ProcessEnv = process.env,
    rules: ReadonlyArray<EnvRuleKey> = ENV_RULE_KEYS,
): Array<{ key: string; message: string; label?: string }> {
    const out: Array<{ key: string; message: string; label?: string }> = [];
    for (const rule of rules) {
        const raw = env[rule.key];
        const allowedText = rule.allowed ? `set it to ${listAllowed(rule.allowed)} (see .env.example)` : 'see .env.example';
        if (raw === undefined || raw.trim() === '') {
            if (rule.requiredWhen?.(env))
                out.push({ key: rule.key, message: `${rule.key} is required: ${allowedText}`, ...(rule.requiredLabel ? { label: rule.requiredLabel } : {}) });
            continue;
        }
        if (rule.allowed && !rule.allowed.includes(raw.trim().toLowerCase())) {
            out.push({ key: rule.key, message: `${rule.key} (set to ${raw}) is not valid: ${allowedText}` });
        }
    }
    return out;
}

/** Refuses (EnvRuleError naming every problem) unless every rule key is valid. Boot calls it once. */
export function assertEnvRules(env: NodeJS.ProcessEnv = process.env, rules: ReadonlyArray<EnvRuleKey> = ENV_RULE_KEYS): void {
    const problems = envRuleProblems(env, rules);
    if (problems.length > 0) throw new EnvRuleError(problems);
}

/**
 * The configured Telegram allow mode (trimmed, lowercase). Throws EnvRuleError when it is missing,
 * blank or not one of sender, channel, both, either: the listener never starts without an explicit
 * mode (D-10).
 */
export function readTelegramAllowMode(env: NodeJS.ProcessEnv = process.env): TelegramAllowMode {
    const rule = ENV_RULE_KEYS.find((r) => r.key === 'TELEGRAM_ALLOW_MODE')!;
    // Called only where the listener is starting, so the key is required here whatever the env says.
    const problems = envRuleProblems(env, [{ ...rule, requiredWhen: () => true }]);
    if (problems.length > 0) throw new EnvRuleError(problems);
    return env.TELEGRAM_ALLOW_MODE!.trim().toLowerCase() as TelegramAllowMode;
}
