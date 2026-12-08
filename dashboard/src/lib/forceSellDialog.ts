// dashboard/src/lib/forceSellDialog.ts
// Plan 24-28 Task 8 (AUD-DASH-027, 24-REVIEW.md IN-51): the Overview's Force Sell dialog. A force sell has no job
// budget and can take long; while its request runs, a second press sends nothing (the server's sell lock would refuse
// it and the page would show that refusal while the first sale may succeed), Confirm reads "Selling…" and is
// disabled, and a failure is shown in the dialog itself. Pure, so a test drives it without a renderer.

export interface ForceSellState {
  /** A force-sell request is running. */
  inFlight: boolean;
  /** The last failure, shown in the dialog; null when none. */
  error: string | null;
}

export const FORCE_SELL_IDLE: ForceSellState = { inFlight: false, error: null };

export const FORCE_SELL_LABEL = 'Force Sell';
export const FORCE_SELL_BUSY_LABEL = 'Selling…';

/** A press of Confirm: sends only when no request is running; the state while it runs. */
export function forceSellPressed(state: ForceSellState): { state: ForceSellState; send: boolean } {
  if (state.inFlight) return { state, send: false };
  return { state: { inFlight: true, error: null }, send: true };
}

/** The request answered: ok closes the dialog (the caller clears its target); a failure stays in it. */
export function forceSellAnswered(_state: ForceSellState, answer: { ok: true } | { ok: false; error: string }): ForceSellState {
  return answer.ok ? FORCE_SELL_IDLE : { inFlight: false, error: answer.error };
}

/** The text of a failed answer, from the server's reason when it gave one. */
export function forceSellFailureText(reason: string | null): string {
  return reason === null
    ? 'Force sell failed: Network error. The position may still be open. Check the bot logs.'
    : `Force sell failed: ${reason || 'Unknown error'}. The position may still be open. Check the bot logs.`;
}
