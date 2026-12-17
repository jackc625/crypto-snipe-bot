// src/utils/exitWatchdog.ts
//
// Phase 21.2 Plan 09 (STOP-THE-LINE-04-B, Finding B layer 1): the EXIT-WORKER
// WATCHDOG (D-WATCHDOG-ABORT). A small helper that bot.ts owns and wires into the
// serial ExitWorker (exitEngine.ts) via `setExitWorkerWatchdog`.
//
// WHY a dedicated module (D-QUALITY-FIRST): the watchdog is a self-contained
// liveness primitive. Keeping it out of the heavy bot.ts import graph makes it
// independently unit-testable with fake timers (test/unit/bot/watchdog.test.ts)
// and reusable, without pulling the entire bot/riskManager/api/telegram tree into
// a focused unit test. bot.ts re-exports `makeExitWatchdog` and owns the budget
// knob (WATCHDOG_BUDGET_MS) + the install call.
//
// WHY Promise.race (NOT a relied-upon AbortSignal): ethers v6 has NO reliable
// per-call abort (#4122/#4765 — confirmed in 21.2-02's withTimeout.ts). An
// AbortController passed to a hung ethers call does nothing (threat
// T-21.2-ABORT-NOOP / RESEARCH Pitfall 6). The lever that actually works is
// racing the submit against a wall-clock rejection: it frees the AWAITING code
// path (the drain loop) deterministically — it does NOT cancel the underlying
// socket (nothing in ethers v6 can), but freeing the loop is what we need so the
// bot can move to the next queued exit.
//
// On overrun the watchdog logs a dotted `op:'watchdog.abort'` (D-ALERTS) + sends
// a per-chain Telegram alert with a remediation pointer, then resolves to `false`
// so the drain loop KEEPS the bot alive. The stuck position stays held +
// monitored (21.2-07 D-FAILED-EXIT-KEEP-MONITORING) and is retried on a later
// poll tick. The race timer is `.unref()`'d and cleared in `finally` so it never
// leaks / keeps the process alive (mirrors withTimeout.ts, T-21.2-TIMER-LEAK).

import { sendCtxAlert } from '../infra/notifier.ts';
import type { ExitWatchdog, ExitWorkItem } from '../exit/exitEngine.ts';
import { positionLogFields } from '../chain/positionRef.ts';
import { clear, once, type TimerHandle } from '../infra/timers.ts';

export interface ExitWatchdogOptions {
    /**
     * Wall-clock budget per submit (ms), WATCHDOG_BUDGET_MS. Plan 24-27 (AUD-EXIT-032, CR-07): with `budgetFor` it
     * is the floor under each item's own bound, not the budget.
     */
    budgetMs: number;
    /**
     * Plan 24-27 Task 1 (AUD-EXIT-032, 24-REVIEW.md CR-07): the item's own ladder bound (src/exitEngine.ts
     * exitGiveUpMs). The item's budget is the larger of this and `budgetMs`, so a missed private attempt still
     * reaches the public fallback before the watchdog gives the exit up.
     */
    budgetFor?: (item: ExitWorkItem) => number;
}

/**
 * Build the exit-worker watchdog wrapper (D-WATCHDOG-ABORT). It races the
 * (nonce-locked) submit against a `budgetMs` rejection timer; on overrun it frees
 * the awaiting drain loop (the bot stays alive), logs `op:'watchdog.abort'`, and
 * Telegram-alerts with a remediation pointer. A submit that settles under budget
 * passes its value straight through.
 */
export function makeExitWatchdog(opts: ExitWatchdogOptions): ExitWatchdog {
    return async (item: ExitWorkItem, op: (signal: AbortSignal) => Promise<boolean>): Promise<boolean> => {
        const budgetMs = opts.budgetFor === undefined ? opts.budgetMs : Math.max(opts.budgetMs, opts.budgetFor(item));
        let timer: TimerHandle | undefined;
        // A unique sentinel so a budget-overrun is distinguishable from a normal
        // false/true result WITHOUT throwing across the race. We RESOLVE the race
        // to the sentinel rather than rejecting it: a thrown timeout would surface
        // as a worker submit-failed log and muddy the survive-and-continue path.
        const WATCHDOG_ABORTED = Symbol('watchdog-aborted');
        // Phase 24 plan 24-05 (AUD-TX-003, OD-17, D-06): the submit gets this signal and passes it
        // to every wallet nonce-lock acquire it makes. The budget timer aborts it at the instant it
        // fires, so an exit this watchdog abandons is removed from the lock queue at once and never
        // signs later (an AbortSignal cannot stop a hung ethers call, but it does stop a queued wait).
        const abort = new AbortController();
        const budget = new Promise<typeof WATCHDOG_ABORTED>((resolve) => {
            // Never let the race timer keep the process alive (T-21.2-TIMER-LEAK): the registry unrefs it.
            timer = once(
                'exit.watchdog-budget',
                budgetMs,
                () => {
                    abort.abort(new Error(`exit watchdog: ${item.reason} submit for ${item.tokenAddress} exceeded ${budgetMs}ms`));
                    resolve(WATCHDOG_ABORTED);
                },
                { unref: true },
            );
        });
        try {
            const result = await Promise.race([op(abort.signal), budget]);
            if (result === WATCHDOG_ABORTED) {
                // Budget overrun: the submit is still running on the (un-killable)
                // socket, but we FREE the drain loop. Position stays held+monitored.
                item.ctx.log.error(
                    {
                        op: 'watchdog.abort',
                        token: item.tokenAddress,
                        reason: item.reason,
                        ...positionLogFields(item.ref),
                        budgetMs,
                    },
                    'Exit submit exceeded the watchdog wall-clock budget — freeing the worker; ' +
                        'position stays held + monitored and will retry on a later poll tick',
                );
                // Plan 24-17 Task 4 (AUD-EXIT-021, OD-38, D-33): the overrun alert is not awaited, so the freed
                // worker never waits on Telegram; a failure is contained.
                const alertFailed = (err: unknown): void => {
                    item.ctx.log.warn({ err, op: 'watchdog.abort.alert-failed' }, 'Watchdog abort alert failed');
                };
                try {
                    void Promise.resolve(
                        sendCtxAlert(
                            item.ctx,
                            `*Watchdog abort:* ${item.reason} submit for ${item.tokenAddress} exceeded ${budgetMs}ms. ` +
                                'Bot stays alive; the position is still held + monitored and will retry. ' +
                                'Check RPC/relay health; if it persists, exit manually via the public-mempool path.',
                        ),
                    ).catch(alertFailed);
                } catch (err) {
                    alertFailed(err);
                }
                return false;
            }
            return result;
        } finally {
            // Clear whichever branch won so the budget timer never leaks.
            if (timer) clear(timer);
        }
    };
}
