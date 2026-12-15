// dashboard/src/lib/pauseState.ts
// Phase 24 plan 24-28 Task 5 (AUD-DASH-014 and AUD-DASH-021, 24-REVIEW.md WR-45 and WR-44): the pause banner's
// decisions, as a pure module (no React, no DOM; type imports only) so their behavior has evidence without a renderer
// (test/realpath/triage/AUD-DASH-014.test.ts, AUD-DASH-021.test.ts):
//   - pauseStateFromRest: what GET /api/controls/pause's answer sets. Its fail-closed 503 (paused true, pausedBy
//     'unknown': the bot could not read its pause row) is applied like a 200, so the banner shows;
//   - pauseBannerVariant: which banner a pause state shows ('unknown' reads "Pause state unknown (DB read failed): treat
//     as paused; see the logs.");
//   - the Resume button: resumePressed / resumeAnswered / resumeButton. A press is tied to the pause it was made on
//     (pauseKey), so a new pause always shows an enabled button; a successful answer re-enables it (the server's
//     pause_state_change push hides the banner); a failed one shows its reason on the banner.

import type { HttpAnswer } from './emergencyJob.ts';
import type { PauseState } from '../types/api.ts';

/** The banner heading for a pause state the bot could not read (GET /pause's fail-closed 503). */
export const UNKNOWN_PAUSE_HEADING = 'Pause state unknown (DB read failed): treat as paused; see the logs.';

const PAUSED_BY = new Set(['dashboard', 'cli', 'preflight', 'manual', 'emergency-sell', 'unknown']);

/**
 * The pause state a GET /api/controls/pause answer gives. A 200 is applied as answered; a 503 is the route failing
 * closed and is applied as paused, by 'unknown', whatever its body holds. Any other answer (a 401, a 500, a request
 * that never answered: status 0) gives null: the state shown is kept.
 */
export function pauseStateFromRest(answer: HttpAnswer): PauseState | null {
  if (answer.status !== 200 && answer.status !== 503) return null;
  const b = (answer.body ?? {}) as { paused?: unknown; pausedAt?: unknown; pausedBy?: unknown; reason?: unknown };
  if (answer.status === 503) {
    return { paused: true, pausedAt: null, pausedBy: 'unknown', reason: typeof b.reason === 'string' ? b.reason : null };
  }
  return {
    paused: b.paused === true,
    pausedAt: typeof b.pausedAt === 'number' ? b.pausedAt : null,
    pausedBy: typeof b.pausedBy === 'string' && PAUSED_BY.has(b.pausedBy) ? (b.pausedBy as PauseState['pausedBy']) : null,
    reason: typeof b.reason === 'string' ? b.reason : null,
  };
}

/** Which banner a pause state shows. */
export function pauseBannerVariant(pause: PauseState): 'unknown' | 'emergency-sell' | 'paused' {
  if (pause.pausedBy === 'unknown') return 'unknown';
  if (pause.pausedBy === 'emergency-sell') return 'emergency-sell';
  return 'paused';
}

/** One pause, as the Resume button tells pauses apart (a new pause is a different key). */
export function pauseKey(pause: PauseState | null): string {
  if (!pause || !pause.paused) return 'not-paused';
  return JSON.stringify([pause.pausedAt, pause.pausedBy, pause.reason]);
}

export interface ResumeControl {
  phase: 'idle' | 'resuming' | 'failed';
  /** The pause (pauseKey) the last press was made on; a different pause shows the idle button. */
  forPause: string | null;
  /** The failed Resume's message (phase 'failed'). */
  error: string | null;
}

export const RESUME_IDLE: ResumeControl = { phase: 'idle', forPause: null, error: null };

/** A press of Resume on `pause`: the request is in flight. */
export function resumePressed(pause: PauseState | null): ResumeControl {
  return { phase: 'resuming', forPause: pauseKey(pause), error: null };
}

/**
 * The POST /api/controls/resume answer for the press `ctrl`. 200: the button is enabled again (the server's push
 * hides the banner; pressing again is harmless). Anything else: the failure is shown, with the reason the server gave.
 */
export function resumeAnswered(ctrl: ResumeControl, answer: HttpAnswer): ResumeControl {
  if (ctrl.phase !== 'resuming') return ctrl;
  if (answer.status === 200) return { phase: 'idle', forPause: ctrl.forPause, error: null };
  const said = (answer.body as { error?: unknown } | null | undefined)?.error;
  const why = typeof said === 'string' && said.length > 0 ? said.replace(/^Resume failed:\s*/, '') : null;
  const detail = answer.status === 0 ? 'network error' : `HTTP ${answer.status}${why ? `: ${why}` : ''}`;
  return { phase: 'failed', forPause: ctrl.forPause, error: `Resume failed (${detail}). Try again or run npm run resume on the host.` };
}

/** What the Resume button shows for `ctrl` while `pause` is shown. */
export function resumeButton(ctrl: ResumeControl, pause: PauseState | null): { disabled: boolean; label: string; error: string | null } {
  if (ctrl.forPause !== pauseKey(pause) || ctrl.phase === 'idle') return { disabled: false, label: 'Resume', error: null };
  if (ctrl.phase === 'resuming') return { disabled: true, label: 'Resuming...', error: null };
  return { disabled: false, label: 'Resume', error: ctrl.error };
}
