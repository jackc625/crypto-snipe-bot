// src/utils/telegramMarkdown.ts
// Phase 24 plan 24-25 Task 4 (AUD-DB-027, CR-02): Telegram legacy-Markdown text helpers for alerts.

/**
 * Plan 24-25 Task 4 (AUD-DB-027, CR-02): text for an alert's legacy-Markdown body (parse_mode "Markdown",
 * src/utils/notifier.ts), with the four characters that open an entity in Telegram's legacy Markdown
 * (`_`, `*`, backtick, `[`) escaped by a backslash, so a raw error message (an ethers
 * `code=CALL_EXCEPTION`) never leaves an entity open and Telegram never refuses the alert for it.
 * Unlike sanitizeReason, nothing is removed or shortened.
 */
export function escapeTelegramMarkdown(text: string): string {
    return text.replace(/([_*`[])/g, '\\$1');
}
