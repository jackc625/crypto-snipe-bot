// src/config/schema/telegram.ts
//
// Phase 27 plan 27-15 (QUAL-04, D-05): the schema part for Telegram: the alert notifier's and the
// alpha listener's keys (required flags and descriptions carried unchanged from the required-key
// list) and the TELEGRAM_ALLOW_MODE rule key with its requiredWhen (carried unchanged from the rule
// table, NAC-7).

import { ruleFields, stringFields } from './fields.ts';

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

export const TELEGRAM_RULES = ruleFields({
    TELEGRAM_ALLOW_MODE: Object.freeze({
        key: 'TELEGRAM_ALLOW_MODE' as const,
        requiredWhen: telegramListenerConfigured,
        requiredLabel: 'REQUIRED when the Telegram listener is configured',
        allowed: [...TELEGRAM_ALLOW_MODES],
        description:
            'how the Telegram listener matches message sources against its allowlists: sender (the sender list must contain the sender), channel (the channel list must contain the chat), both (both lists must match) or either (one list matches); a list the mode uses that is empty allows no one',
    }),
});

export const TELEGRAM_STRINGS = stringFields({
    TELEGRAM_BOT_TOKEN: { required: true, type: 'text', description: 'Telegram bot token for alerts' },
    TELEGRAM_CHAT_ID: { required: true, type: 'text', description: 'Telegram chat ID for alerts' },
    TELEGRAM_API_ID: { required: true, format: 'positiveInteger', type: 'text', description: 'Telegram API ID for listener' },
    TELEGRAM_API_HASH: { required: true, type: 'text', description: 'Telegram API hash for listener' },
    TELEGRAM_SESSION: { required: true, type: 'text', description: 'Telegram session string' },
    TELEGRAM_ALLOWED_SENDERS: { required: false, type: 'list', description: 'Comma-separated allowed Telegram sender IDs' },
    TELEGRAM_ALLOWED_CHANNELS: { required: false, type: 'list', description: 'Comma-separated allowed Telegram channel/group IDs' },
});
