import { escapeTelegramMarkdown } from './telegramMarkdown.ts';
import { redactText } from './redact.ts';
import { sendCtxAlert } from './notifier.ts';
import type { ChainContext } from '../chain/index.ts';

export function errText(err: unknown): string {
    return (err instanceof Error ? err.message : String(err)).slice(0, 300);
}

/** The most characters of an error message an alert carries (plan 24-31, AUD-DB-042). */
const ALERT_ERROR_TEXT_MAX = 300;

/**
 * Error text for an alert. Plan 24-25 Task 4 (AUD-DB-027, CR-02): escaped for the alert's legacy
 * Markdown (escapeTelegramMarkdown), so a raw ethers message (`code=CALL_EXCEPTION`) never opens an
 * entity; the notifier also resends a refused alert as plain text.
 * Plan 24-31 Task 10 (AUD-DB-042, CR-20; D-01, D-63, D-50): redacted first (redactText: every URL's
 * path, query and userinfo masked, every configured secret value removed), then bounded to
 * ALERT_ERROR_TEXT_MAX characters, then escaped. An ethers SERVER_ERROR's message carries the RPC URL
 * with its key and the whole response body; before, the escalation and BOT STOPPED alerts sent it
 * whole, over Telegram's 4096-character limit (lost) and with the key (to Telegram and every dashboard
 * session). Every alert that embeds an error message's text goes through here.
 */
export function alertErrorText(err: unknown): string {
    return escapeTelegramMarkdown(redactText(err instanceof Error ? err.message : String(err)).slice(0, ALERT_ERROR_TEXT_MAX));
}

// ---------------------------------------------------------------------------
// Resume monitoring for pending trades across all chains
// ---------------------------------------------------------------------------

/**
 * Phase 24 plan 24-06 (D-01, D-ALERTS): escalate a failure of a boot step or of an un-awaited
 * entry point. Logs `{ op, err, ...fields }` at error level with a dotted op and sends one operator
 * alert naming the chain (sendCtxAlert prefixes it) and what stopped. The alert is not awaited
 * (D-33: never await an alert before a money action); a failed send is logged.
 */
export function escalate(ctx: ChainContext, op: string, err: unknown, what: string, fields: Record<string, unknown> = {}): void {
    // Plan 24-25 Task 4 (AUD-DB-027, CR-02): the error text is escaped for the alert's legacy Markdown;
    // plan 24-31 (AUD-DB-042, CR-20): redacted and bounded first (alertErrorText).
    const reason = alertErrorText(err);
    ctx.log.error({ ...fields, err, op }, what);
    sendCtxAlert(ctx, `*${what}* -- ${reason} (log op ${op})`).catch((e: unknown) => {
        ctx.log.warn({ err: e, op: `${op}.alert-failed` }, 'The alert for an escalated failure could not be sent');
    });
}

/**
 * Phase 24 plan 24-06 (AUD-BUY-005, OD-6, D-01): contain an un-awaited promise at its own call site.
 * A rejection is escalated (escalate: error log with the dotted op, one alert) and never reaches the
 * process: one failed handler, poller, reconnect loop or timer callback no longer ends the bot and
 * every exit monitor and anti-rug subscription with it. Every un-awaited async entry point in this
 * file goes through here (WS and HTTP listener dispatches, the HTTP poller start, the WebSocket
 * close handlers); the timer callbacks that loop over chains contain each chain's step instead.
 */
export function contain(p: Promise<unknown>, ctx: ChainContext, op: string, what: string, fields: Record<string, unknown> = {}): void {
    p.catch((err: unknown) => {
        try {
            escalate(ctx, op, err, what, fields);
        } catch (e) {
            // The logger itself failed: say so where it cannot fail again, and keep the process up.
            process.stderr.write(
                `[${op}] ${what}: ${err instanceof Error ? err.message : String(err)} (escalation failed: ${e instanceof Error ? e.message : String(e)})\n`,
            );
        }
    });
}
