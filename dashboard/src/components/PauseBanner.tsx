// dashboard/src/components/PauseBanner.tsx
// Phase 20 / Plan 20-06 / OPS-LIVE-09 D-PAUSE-UI — Card-idiom red pause banner.
//
// Renders only when useWs().pauseState.paused === true. As of Phase 20 plan 20-10
// (live-UAT test-2 cosmetic gap) the banner uses the dashboard card idiom — a
// contained dark card (bg-surface-light + border + rounded-lg + p-4) with a red
// left-border accent (border-loss border-l-4) and text-loss icon + heading —
// rather than the original full-bleed bg-loss slab, which "didn't appear at all
// like the rest of the dashboard." It remains an UNMISTAKABLE red alert so the
// operator instantly recognises that "something blocking new trades is happening"
// regardless of which subsystem flipped the global stop flag. Visual parity with
// CircuitBreakerBanner.tsx is maintained — both banners moved to the card idiom
// together in 20-10.
//
// Banner copy per D-PAUSE-UI:
//   "BOT PAUSED — since {paused_at_formatted} by {pausedBy}. {reason}"  + Resume button
//
// Resume button POSTs /api/controls/resume (Plan 20-05). On success, the server
// broadcasts the `pause_state_change paused:false` WS event which drives the
// component to unmount via the useWebSocket dispatch — the component itself does
// NOT touch pauseState locally. This avoids the failure mode where the UI shows
// "resumed" while the server still believes it is paused (per T-20-W6-02
// reconciliation invariant).
//
// References:
//   - .planning/phases/20-going-live-ops-hardening/20-CONTEXT.md — D-PAUSE-UI
//   - .planning/phases/20-going-live-ops-hardening/20-RESEARCH.md §10 + Open Question 10
//   - dashboard/src/components/anti-rug/CircuitBreakerBanner.tsx — visual analog
//   - dashboard/src/hooks/WebSocketContext.tsx — useWs().pauseState source

//
// Plan 24-28 Task 5 (AUD-DASH-021 and AUD-DASH-014, 24-REVIEW.md WR-44 and WR-45): the Resume button's state and the
// banner's variant come from dashboard/src/lib/pauseState.ts. A press is tied to the pause it was made on, so a later
// pause always shows an enabled Resume (the banner stays mounted while not paused); a failed Resume shows its reason
// here, not only in the console. A pause state the bot could not read (GET /pause's 503) shows "Pause state unknown
// (DB read failed): treat as paused; see the logs."

import { useState } from 'react';
import { PauseCircle } from 'lucide-react';
import { useWs } from '../hooks/WebSocketContext';
import type { HttpAnswer } from '../lib/emergencyJob';
import { RESUME_IDLE, UNKNOWN_PAUSE_HEADING, pauseBannerVariant, resumeAnswered, resumeButton, resumePressed, type ResumeControl } from '../lib/pauseState';

export function PauseBanner() {
  const { pauseState } = useWs();
  // WR-04 fix: track in-flight resume so a double-click cannot fire a second
  // POST /api/controls/resume (the button is disabled while the request runs).
  const [resume, setResume] = useState<ResumeControl>(RESUME_IDLE);
  if (!pauseState || !pauseState.paused) return null;
  const button = resumeButton(resume, pauseState);
  const variant = pauseBannerVariant(pauseState);

  // Format unix seconds → operator-localised string. Null falls back to a
  // sentinel rather than rendering "Invalid Date" — the GET /api/controls/pause
  // hydration path returns pausedAt: null for not-yet-seeded rows.
  const formatTs = (ts: number | null) => (ts ? new Date(ts * 1000).toLocaleString() : 'unknown');

  async function handleResume() {
    if (button.disabled) return;
    const pressed = resumePressed(pauseState);
    setResume(pressed);
    let answer: HttpAnswer;
    try {
      // credentials: 'include' is required by the dashboard session-cookie auth
      // middleware (matches the same pattern as useApi.ts and the CB-reset POST).
      const res = await fetch('/api/controls/resume', { method: 'POST', credentials: 'include' });
      answer = { status: res.status, body: await res.json().catch(() => null) };
      // Deliberately do NOT set the pause state locally — the WS pause_state_change
      // event (broadcast by controls.ts POST /resume handler) hides the banner.
      // This keeps the server as the single source of truth for pause state.
    } catch {
      answer = { status: 0, body: null };
    }
    if (answer.status !== 200) console.error('Resume request failed', answer);
    // Only the press this request belongs to takes its answer.
    setResume((current) => (current === pressed ? resumeAnswered(current, answer) : current));
  }

  return (
    <div className="mb-6 rounded-lg border border-l-4 border-loss bg-surface-light p-4">
      <div className="flex items-start gap-3">
        <PauseCircle className="mt-0.5 h-5 w-5 shrink-0 text-loss" />
        <div className="flex-1">
          {variant === 'unknown' ? (
            <>
              <h2 className="text-xl leading-[1.2] font-bold text-loss">{UNKNOWN_PAUSE_HEADING}</h2>
              <p className="mt-1 text-sm text-text-muted">{pauseState.reason ?? 'The pause state could not be read.'}</p>
            </>
          ) : variant === 'emergency-sell' ? (
            <>
              {/* Plan 24-18 Task 5 (AUD-API-015, D-48): Emergency Sell All paused buying before it sold. */}
              <h2 className="text-xl leading-[1.2] font-bold text-loss">BOT PAUSED</h2>
              <p className="mt-1 text-sm text-text-muted">Paused by Emergency Sell All at {formatTs(pauseState.pausedAt)}; press Resume to buy again</p>
            </>
          ) : (
            <>
              <h2 className="text-xl leading-[1.2] font-bold text-loss">
                BOT PAUSED — since {formatTs(pauseState.pausedAt)} by {pauseState.pausedBy ?? 'unknown'}
              </h2>
              <p className="mt-1 text-sm text-text-muted">{pauseState.reason ?? 'No reason provided.'}</p>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              void handleResume();
            }}
            disabled={button.disabled}
            className={`mt-3 inline-flex items-center gap-2 rounded bg-accent px-4 py-2 text-sm text-white transition-colors hover:opacity-90 ${
              button.disabled ? 'cursor-not-allowed opacity-50' : ''
            }`}
          >
            {button.label}
          </button>
          {button.error && <p className="mt-2 text-sm text-loss">{button.error}</p>}
        </div>
      </div>
    </div>
  );
}
