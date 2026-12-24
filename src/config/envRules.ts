import { envRuleErrorMessage, envRuleRequiredMessage, refusalText } from './errors.ts';
import type { EnvRuleKey } from './schema/base.ts';
import { ruleField } from './schema/fields.ts';
import type { TelegramAllowMode } from './schema/telegram.ts';
import { SCHEMA_ENTRIES, settingField } from './schema.ts';

// ---------------------------------------------------------------------------
// Non-numeric rule keys (plan 24-11 Task 1, AUD-BUY-006, OD-16, D-10)
// ---------------------------------------------------------------------------

/** Every non-numeric key a rule reads: the zod schema's rule keys, in the schema's order (plan 27-15, D-05). */
export const ENV_RULE_KEYS: ReadonlyArray<EnvRuleKey> = Object.freeze(SCHEMA_ENTRIES.flatMap((e) => (e.meta.kind === 'rule' ? [e.meta.rule] : [])));

/** A non-numeric rule key the operator gave (or left out) that the bot refuses. */
export class EnvRuleError extends Error {
    readonly code = 'ENV_RULE_INVALID' as const;
    readonly key: string;
    readonly problems: ReadonlyArray<{ key: string; message: string }>;

    constructor(problems: ReadonlyArray<{ key: string; message: string }>) {
        super(envRuleErrorMessage(problems));
        this.name = 'EnvRuleError';
        this.key = problems[0]?.key ?? '';
        this.problems = problems;
    }
}

/**
 * The shared rule evaluator (24-02 Task 9's rule shape; 24-14's preflight reads the same rules): every
 * problem with the given env for the given rules. A required key (its requiredWhen is true) that is
 * unset or blank is a problem; a set value that is not one of the allowed values (trimmed, lowercase)
 * is a problem whether or not the key is required. Messages never start as a `KEY=` line (AC-26).
 * Plan 27-15 (D-05, D-06): a set value is judged by its zod field (the schema's own for a shipped rule
 * key, one built from the rule otherwise), and every message comes from the shared builders.
 */
export function envRuleProblems(
    env: NodeJS.ProcessEnv = process.env,
    rules: ReadonlyArray<EnvRuleKey> = ENV_RULE_KEYS,
): Array<{ key: string; message: string; label?: string }> {
    const out: Array<{ key: string; message: string; label?: string }> = [];
    for (const rule of rules) {
        const raw = env[rule.key];
        if (raw === undefined || raw.trim() === '') {
            if (rule.requiredWhen?.(env))
                out.push({
                    key: rule.key,
                    message: envRuleRequiredMessage(rule.key, rule.allowed),
                    ...(rule.requiredLabel ? { label: rule.requiredLabel } : {}),
                });
            continue;
        }
        const r = ((rules === ENV_RULE_KEYS ? settingField(rule.key) : undefined) ?? ruleField(rule)).safeParse(raw);
        if (!r.success) out.push({ key: rule.key, message: refusalText(r.error) });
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
    const rule = ENV_RULE_KEYS.find((r) => r.key === 'TELEGRAM_ALLOW_MODE');
    if (rule === undefined) throw new Error('TELEGRAM_ALLOW_MODE has no entry in ENV_RULE_KEYS');
    // Called only where the listener is starting, so the key is required here whatever the env says.
    const problems = envRuleProblems(env, [{ ...rule, requiredWhen: () => true }]);
    if (problems.length > 0) throw new EnvRuleError(problems);
    // The rule above refuses an unset mode, so it is set here.
    const mode = env.TELEGRAM_ALLOW_MODE;
    if (mode === undefined) throw new Error('TELEGRAM_ALLOW_MODE is unset');
    return mode.trim().toLowerCase() as TelegramAllowMode;
}
