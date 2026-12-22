import axios from 'axios';
import { logger } from './logger.ts';
import { broadcast } from './broadcast.ts';
import type { ChainContext } from '../chain/index.ts';
import { redactText } from './redact.ts';
import { isVitest, readEnvNumber, readEnvText } from '../config/envNumber.ts';

/**
 * Plan 24-17 Task 4 (AUD-EXIT-021, OD-38, D-33): every Telegram request is bounded by RPC_TIMEOUT_MS
 * (axios's default is no timeout), so a hung Telegram endpoint can never hold an alert's caller.
 */
function telegramTimeoutMs(): number {
    return readEnvNumber('RPC_TIMEOUT_MS');
}

const log = logger.child({ module: 'notifier' });

/** OD-95 (AUD-DB-051, D-19): a notifier setting's text without the spaces around it; blank means unset. Never logged. */
const telegramSetting = (key: 'TELEGRAM_BOT_TOKEN' | 'TELEGRAM_CHAT_ID'): string | undefined => readEnvText(key)?.trim() || undefined;

const TELEGRAM_API = `https://api.telegram.org/bot${String(telegramSetting('TELEGRAM_BOT_TOKEN'))}/sendMessage`;

/**
 * Phase 24 plan 24-14 (AUD-DB-009, OD-57, D-50): what a failed Telegram send logs. The request URL
 * holds the bot token, and the HTTP error object carries that URL (err.config.url, and the
 * serialised request), so the error object is never logged. Only the HTTP status, the error code and
 * the message, redacted (URLs masked, every configured secret value removed in every encoding). The
 * `err` field is a plain two-field object built from those redacted values (the shape the Phase 22
 * refusal rail test reads: err.code and err.message), never the error object itself.
 */
function telegramFailureFields(error: unknown): {
    op: string;
    status: number | null;
    message: string;
    err: { code: string | null; message: string };
} {
    const e = (error ?? {}) as { message?: unknown; code?: unknown; response?: { status?: unknown } };
    const status = typeof e.response?.status === 'number' ? e.response.status : null;
    const code = typeof e.code === 'string' ? redactText(e.code) : null;
    const message = redactText(typeof e.message === 'string' ? e.message : String(error));
    return { op: 'notifier.telegram.failed', status, message, err: { code, message } };
}

/** Plan 28-11 (QUAL-01): the HTTP status axios puts on a failed request (err.response.status), or undefined. */
function httpStatusOf(error: unknown): unknown {
    if (typeof error !== 'object' || error === null || !('response' in error)) return undefined;
    const response = error.response;
    if (typeof response !== 'object' || response === null || !('status' in response)) return undefined;
    return response.status;
}

// ---------------------------------------------------------------------------
// Severity and category inference for dashboard notifications
// ---------------------------------------------------------------------------

function inferSeverity(message: string): 'error' | 'warning' | 'success' | 'info' {
    const lower = message.toLowerCase();
    if (lower.includes('error') || lower.includes('fail') || lower.includes('reject')) return 'error';
    if (lower.includes('warn') || lower.includes('risk') || lower.includes('limit') || lower.includes('unreachable')) return 'warning';
    if (lower.includes('sold') || lower.includes('profit') || lower.includes('sniped') || lower.includes('bought')) return 'success';
    return 'info';
}

function inferCategory(message: string): 'trade' | 'risk' | 'system' | 'error' {
    const lower = message.toLowerCase();
    if (lower.includes('snipe') || lower.includes('buy') || lower.includes('sell') || lower.includes('trade')) return 'trade';
    if (lower.includes('risk') || lower.includes('limit') || lower.includes('exposure') || lower.includes('reject')) return 'risk';
    if (lower.includes('connect') || lower.includes('disconnect') || lower.includes('start') || lower.includes('stop') || lower.includes('mev'))
        return 'system';
    if (lower.includes('error') || lower.includes('fail')) return 'error';
    return 'system';
}

// ---------------------------------------------------------------------------
// Test-isolation rail (SAFE-02 src layer, D-01; D-04 amended 2026-11-06)
// ---------------------------------------------------------------------------

/**
 * Under Vitest a Telegram send is refused before axios.post. It is called first inside the
 * existing try blocks, so the existing catch logs it, the caller never sees a throw and the
 * dashboard broadcast still runs. A no-op outside Vitest. The rail ledger global exists only
 * in railed test processes; the message never carries the bot token.
 */
function refuseUnderVitest(): void {
    if (!isVitest()) return;
    const ledger = (globalThis as Record<symbol, unknown>)[Symbol.for('crypto-snipe-bot.railLedger')] as
        { append(entry: { kind: string; target: string }): void } | undefined;
    ledger?.append({ kind: 'notifier-refused', target: 'telegram' });
    throw Object.assign(new Error('RAIL_NOTIFIER_REFUSED: Telegram send refused under Vitest (SAFE-02 src layer)'), {
        code: 'RAIL_NOTIFIER_REFUSED',
    });
}

// ---------------------------------------------------------------------------
// Telegram + WebSocket broadcast alert functions
// ---------------------------------------------------------------------------

/**
 * Plan 24-31 Task 10 (AUD-DB-042, CR-20): the most characters of an alert sent. Telegram refuses a
 * sendMessage text over 4096 characters (HTTP 400 "message is too long"), as Markdown and again as plain
 * text, so an over-long alert was lost; this leaves room for the ellipsis and the chain prefix.
 */
const MAX_ALERT_TEXT = 4000;

/**
 * Plan 24-31 Task 10 (AUD-DB-042, CR-20): `text` cut to MAX_ALERT_TEXT characters with an ellipsis, the
 * notifier's last line of defence after the bot's own bound on error text (alertErrorText). The
 * dashboard broadcast carries the same bounded text as Telegram.
 */
function boundAlertText(text: string): string {
    return text.length > MAX_ALERT_TEXT ? `${text.slice(0, MAX_ALERT_TEXT)}…` : text;
}

/**
 * One Telegram sendMessage of `text` as legacy Markdown. Plan 24-25 Task 4 (AUD-DB-027, CR-02): Telegram
 * answers a text it cannot parse as Markdown (an unclosed `_`, `*`, backtick or `[`) with HTTP 400 "can't
 * parse entities", so that answer is followed by one resend of the same text with no parse_mode (plain
 * text): the alert always arrives, its formatting marks shown as written (was: only a warning logged and
 * the alert lost). Any other failure is logged as before; nothing throws.
 */
async function postTelegram(message: string): Promise<void> {
    const text = boundAlertText(message);
    try {
        refuseUnderVitest();
        await axios.post(
            TELEGRAM_API,
            {
                chat_id: telegramSetting('TELEGRAM_CHAT_ID'),
                text,
                parse_mode: 'Markdown',
            },
            { timeout: telegramTimeoutMs() },
        );
    } catch (error: unknown) {
        if (httpStatusOf(error) !== 400) {
            log.warn(telegramFailureFields(error), 'Telegram alert error');
            return;
        }
        log.warn(
            { ...telegramFailureFields(error), op: 'notifier.telegram.markdown-refused' },
            'Telegram refused the alert as Markdown (HTTP 400); resending it as plain text',
        );
        try {
            await axios.post(
                TELEGRAM_API,
                {
                    chat_id: telegramSetting('TELEGRAM_CHAT_ID'),
                    text,
                },
                { timeout: telegramTimeoutMs() },
            );
        } catch (plainError: unknown) {
            log.warn(telegramFailureFields(plainError), 'Telegram alert error');
        }
    }
}

export async function sendTelegramAlert(message: string) {
    if (!telegramSetting('TELEGRAM_CHAT_ID') || !telegramSetting('TELEGRAM_BOT_TOKEN')) {
        log.warn('Telegram alert skipped: missing chat ID or bot token');
        return;
    }

    await postTelegram(message);

    // Broadcast to dashboard WebSocket clients (plan 24-31, AUD-DB-042: the same bounded text).
    broadcast('notification', {
        severity: 'info',
        message: boundAlertText(message),
        category: 'system',
        timestamp: Date.now(),
    });
}

/**
 * Send a chain-prefixed Telegram alert.
 * Prepends the chain's displayName (e.g. '[ETH]', '[BSC]') to the message.
 */
export async function sendChainAlert(chainDisplayName: string, message: string) {
    return sendTelegramAlert(`${chainDisplayName} ${message}`);
}

/**
 * Convenience: send a chain-prefixed alert using ChainContext directly.
 * Extracts displayName from ctx.chain.displayName.
 * Broadcasts to WebSocket with chain name and inferred severity/category.
 */
export async function sendCtxAlert(ctx: ChainContext, message: string) {
    if (!telegramSetting('TELEGRAM_CHAT_ID') || !telegramSetting('TELEGRAM_BOT_TOKEN')) {
        log.warn('Telegram alert skipped: missing chat ID or bot token');
    } else {
        await postTelegram(`${ctx.chain.displayName} ${message}`);
    }

    // Broadcast to dashboard WebSocket clients (plan 24-31, AUD-DB-042: the same bounded text).
    broadcast('notification', {
        severity: inferSeverity(message),
        message: boundAlertText(message),
        chain: ctx.chain.name,
        category: inferCategory(message),
        timestamp: Date.now(),
    });
}
