# Phase 24 — UI Review

**Audited:** 2026-12-05 (re-audit after 24-28)
**Baseline:** abstract 6-pillar standards (no UI-SPEC.md for this phase), plus the locked decisions D-21, D-23, D-39, D-43..D-48 and D-259 and the copy strings in the 24-18, 24-20 and 24-28 SUMMARYs
**Screenshots:** not captured. The audit was code-only on purpose: the bot, the API, Vite and any browser must stay off for all of v7.0. The operator checked the seeded dashboard by hand on 2026-12-05 (24-28 Task 10, approved), so the rendered behavior has the operator's word, not mine.
**Interaction captures:** off (workflow.ui_interaction_capture is false). Every interaction finding below comes from reading the code.

Scope: the dashboard/src files changed since the parent of 34dd5f86 (31 files now, up from 16: 24-28 added ErrorBoundary, ConfirmDialog changes, ExposureDonut, PnLChart, App.tsx and 11 `lib/` modules). The `.js` shadow copies are gone (no `.js` file under dashboard/src), so the stale-render risk from the first review no longer applies.

---

## Pillar Scores

| Pillar | Score | Key Finding |
|--------|-------|-------------|
| 1. Copywriting | 4/4 | Plural, pre-load count, "halted" wording and the breaker headline are all fixed and now live in pure lib modules. Only minor wording left. |
| 2. Visuals | 2/4 | Still no ARIA on the safety UI (job panel, pause banner, breaker banner, gauges, chips). Color-only state carriers and `title=`-only explanations remain. |
| 3. Color | 3/4 | `text-red-400` remains in FrontrunDistributionPanel (2 uses) plus a new hardcoded `bg-[#1f2937]` badge; the job panel border is still one red for every state. |
| 4. Typography | 3/4 | Unchanged: the job panel heading is `text-sm` next to `text-xl` banners; table columns carry no mono or tabular numerals. |
| 5. Spacing | 3/4 | Unchanged: no sticky header, no narrow-width handling, `pr-4` table rhythm, `max-h-[400px]`. |
| 6. Experience Design | 3/4 | Large gains (closable and re-attachable job, visible Resume errors, shared socket, copy result, ErrorBoundary). Daily-loss gauges still unguarded and duplicated; no live region. |

**Overall: 18/24** (was 17/24)

No pillar scored 1, so there are no BLOCKERs. Every finding below is a WARNING.

---

## Changes since the 2026-11-20 review

Status of each previous finding, checked against the source at HEAD:

| # | Previous finding | Status | Evidence |
|---|------------------|--------|----------|
| 1 | No ARIA on the new safety UI | STILL OPEN (partly: new ErrorBoundary has `role="alert"`; ConfirmDialog error has `role="alert"`) | grep of `aria-`/`role=` across dashboard/src: no hits in EmergencyJobPanel, PauseBanner, CircuitBreakerBanner, RiskGauge, FrontrunDistributionPanel, PositionTable, Overview |
| 2 | "1 held positions" / "0" before load / counts unprotected chains | FIXED | lib/stopNote.ts: no count until `positionsLoaded`; singular "1 held position"; "protects" only when `chainWsHealth[chain].state === 'connected'`, otherwise names the state and points to the Anti-Rug Monitor |
| 3 | Daily-loss gauges: weak empty state, raw `d.pct`, duplicated thresholds, no guard on `byChain` | STILL OPEN | Overview.tsx:122-231 still has its own `dailyLossColor` and hand-built bar; "Daily loss --" empty state; `${d.pct}%` unrounded in both pages; RiskExposure renders nothing when `byChain` is empty; `limits.dailyLoss.byChain` dereferenced with no guard (Overview:122, RiskExposure:56). Now wrapped by the page-level ErrorBoundary, so a bad shape shows a card instead of a blank page |
| 4 | Job panel border same red for running, clean and failed | STILL OPEN | EmergencyJobPanel.tsx:20 `border-loss` for all states; summary line uncolored when `failed > 0` |
| 5 | Hardcoded `text-red-400` in FrontrunDistributionPanel | STILL OPEN | FrontrunDistributionPanel.tsx:121 and :135. New: AntiRugStateBadge.tsx:58 `bg-[#1f2937]` (this file was not in the phase diff, noted for completeness) |
| 6 | CopyAddress says "copied" when the clipboard write rejects | FIXED | lib/copyText.ts awaited; the button shows "copied" or "copy failed" |
| 7 | Job panel cannot be closed while running; lost on reload | FIXED | Close is always shown ("Hide (the job keeps running)" while running); ChainControls re-attaches via `GET /api/controls/jobs/current` on mount; 5 consecutive 404s end polling with "no longer known to the bot" (D-538) |
| 8 | Dry-run table has no sticky header | STILL OPEN | `<thead className="text-xs text-text-muted text-left">` still has no `sticky top-0 bg-surface-light` |
| 9 | Breaker headline "N triggers in last hour" contradicts a persisted trip | FIXED | antiRugSurfaces.ts `breakerHeadline`: "N triggers within W h when it tripped" |
| 10 | Banner says "halted" in the headline, "paused" in the body | FIXED | `breakerBody` says "halted"; `haltedBadgeTooltip` (AUD-DASH-028) uses the same words in the position table |
| 11 | PauseBanner Resume failure only in console | FIXED | lib/pauseState.ts `resumeAnswered`; `button.error` renders in `text-loss`; a 503 shows "Pause state unknown (DB read failed)" |
| 12 | ChainControls opened a second socket via `useWebSocket()` | FIXED | ChainControls.tsx:25 uses `useWs()` (single shared source, `positionsLoaded` and `chainWsHealth` from context) |
| 13 | `PositionRow` / `priceStale` field | CHANGED | `currentPrice === null` now carries the "No live value" warning style and tooltip; the null state is explicit in the type |
| 14 | Job panel chain name lowercase and raw | STILL OPEN (minor) | EmergencyJobPanel.tsx prints `r.chain` as is |
| 15 | Job panel "Starting…" / developer-flavored retry text | CHANGED | The "(HTTP 404); retrying" text is replaced by `view.error` and the "no longer known to the bot" state; "Starting…" remains |
| 16 | Typography: job panel heading `text-sm`; no mono numerals | STILL OPEN | EmergencyJobPanel.tsx:19, `<td>` cells plain |
| 17 | Spacing: `pr-4` columns, `max-h-[400px]`, `mb-3` gauges | STILL OPEN (minor) | Same classes at HEAD |
| 18 | Tooltip-only explanations are not keyboard or touch reachable | STILL OPEN | PositionTable.tsx:170, 179, 189, 200 still `title=` only |
| 19 | Job-table row differentiation (failed-held looks like sold) | STILL OPEN | Rows have no per-state styling beyond the text label |

Also new and good: 11 `lib/` modules put decisions (stop note, pause variants, currency figures, dry-run cells, job state, socket loop) in pure, tested code; Overview and Risk pages show each native currency on its own (D-21, no ETH + BNB sums); ErrorBoundary at the app root, per page and around each anti-rug panel.

---

## Top 3 Priority Fixes

1. **Still no accessibility semantics on the safety UI (previous Top Fix 1, unchanged).** The Emergency job panel is the operator's only feedback during an irreversible sell-all, and it is a plain table with no live region.
   - Impact: no announcement when a row goes queued -> sold, when the breaker trips, or when the bot pauses. Gauges expose no value. Chain chips are named "BSC Click to review and reset".
   - Fix: `role="status" aria-live="polite"` on the job panel body; `role="alert"` on PauseBanner and CircuitBreakerBanner; `role="progressbar"` with `aria-valuenow/min/max` and `aria-label` on RiskGauge and the Overview bars; `scope="col"` on every new `<th>`; `aria-label="Review and reset circuit breaker for BSC"` on the chips; `aria-hidden` on the decorative `PauseCircle` and `AlertOctagon`. Replace the `title=`-only explanations in PositionTable with visible text or a focusable element.
2. **Daily-loss gauges (previous Top Fix 3, unchanged).** Overview re-implements RiskGauge with its own 75/100 thresholds, prints `d.pct` unrounded, shows only "Daily loss --" with no chains, and RiskExposure renders nothing with no chains. Neither guards `byChain`.
   - Fix: use `RiskGauge` in Overview, round `pct` to 1 decimal, add "No enabled chains" to both, and default `limitsData.dailyLoss?.byChain ?? {}`.
3. **Alert color carries no state (previous fixes 4 and 5).** The job panel uses `border-loss` while running, finished clean and finished with failures; the summary line is uncolored when `failed > 0`; FrontrunDistributionPanel still uses `text-red-400` instead of `text-loss`.
   - Fix: `border-warning` while running, `border-profit` when everything sold, `border-loss` only when `failed > 0` (and color the summary the same); swap the two `text-red-400` for `text-loss`; give failed-held rows a `text-warning` or `text-loss` state cell.

Additional fixes (4-6):
4. Add `sticky top-0 bg-surface-light` to the dry-run `<thead>` and make the seven-column table survive 375 and 768 px (hide Pool and Block below `md`, or stack rows).
5. Raise the job panel heading to `text-xl font-bold leading-[1.2]` like its sibling banners and use `font-mono tabular-nums` for Trade and Token cells; use `px-2 py-1` cell padding like the dry-run table.
6. Print chain names with `displayName` or `toUpperCase` in EmergencyJobPanel.

---

## Detailed Findings

### Pillar 1: Copywriting (4/4)
- **Pass:** the mandated strings are present and now correct in every state. `stopNote` returns "Stopped: no new buys." before positions load, "No positions held on this chain." for zero, "1 held position" for one, and states the actual anti-rug state when it is not `connected`.
- **Pass:** PauseBanner: "Paused by Emergency Sell All at <time>; press Resume to buy again"; an unknown pause reads "Pause state unknown (DB read failed): treat as paused; see the logs." with a visible failure reason under the button.
- **Pass:** breaker copy is one vocabulary: "ANTI-RUG HALTED ON BSC — N triggers within W h when it tripped", "Tripped since ... It stays tripped across restarts until you reset it.", body "Anti-rug exits are halted ... a confirmed rug signal will not sell a position until you review the triggers and reset the breaker." The position-table tooltip repeats it.
- **Pass:** job panel labels (waiting for wallet, blocked, settling, sold (late)), summary "Finished: X of Y sold (N late), F still held ... Check the positions still held and the bot logs." and the "no longer known to the bot" state are honest. PositionTable shows "No live value" instead of invented numbers (D-21).
- **Minor:** chain names in the job panel are raw lowercase; "Starting…" is terse; Overview prints `${chain} daily loss` with a lowercase raw chain key.
- **Minor:** `FrontrunDistributionPanel` error text is the raw API error string.

### Pillar 2: Visuals (2/4)
- **Pass:** clear focal hierarchy: icon + `text-xl font-bold text-loss` heading + left-border accent; one accent CTA (Resume). The held-exit-failed badge and the armed/halted anti-rug states are distinct.
- **WARNING (accessibility, unchanged):** zero ARIA on the new UI (Top Fix 1). The only additions since the first review are the ErrorBoundary `role="alert"` and the ConfirmDialog error `role="alert"`.
- **WARNING:** the job table has no caption, no `scope`, and no per-row state styling, so "failed (still held)" looks like "sold".
- **WARNING:** `title=` carries the explanation for "No live value", the held-exit-failed badge and the anti-rug tooltips (PositionTable.tsx:170, 179, 189, 200): unreachable by keyboard and touch.
- **Minor:** the job panel Token column has a `title` full address with no copy; the dry-run panel has a copy button.
- Scored from code. The operator's seeded-dashboard check approved the hierarchy; ARIA cannot be seen in that check.

### Pillar 3: Color (3/4)
- **Pass:** semantic tokens used consistently (`loss`, `warning`, `accent`, `profit`); gauges ramp accent -> warning -> loss; antiRugView maps `unprotected` and `disconnected` to red.
- **WARNING:** `text-red-400` x2 (FrontrunDistributionPanel.tsx:121, 135); a hardcoded hex `bg-[#1f2937]` badge in AntiRugStateBadge.tsx:58; ExposureDonut hexes (chain brand colors and canvas label colors, a reasonable use for canvas, but not tokens).
- **WARNING:** one red border for every job state (Top Fix 3); PauseBanner, CircuitBreakerBanner and the job panel are three identical red cards when all show at once.
- **Minor:** `text-accent` means both "action" and "healthy".
- 60/30/10 was not measured (code-only, no UI-SPEC).

### Pillar 4: Typography (3/4)
- **Pass:** `text-xl font-bold leading-[1.2]` headings, `text-sm` body, `text-xs text-text-muted` secondary; only `font-bold` and `font-medium` weights.
- **WARNING:** the job panel heading is `text-sm font-bold`, smaller than every banner and panel around it.
- **Minor:** job-panel and dry-run numeric columns are not `font-mono` (PositionTable's are); the dry-run counts strip is `text-xs`.

### Pillar 5: Spacing (3/4)
- **Pass:** standard Tailwind scale, matching the card idiom (`p-4`, `mb-4`, `mb-6`, `gap-2`, `gap-3`).
- **WARNING:** the dry-run table has no sticky header and no narrow-width handling (375/768 px unverified; the operator check was desktop).
- **Minor:** `max-h-[400px]` is the only arbitrary value; the job table uses `pr-4` instead of `px-4 py-3`; Overview gauge spacing (`mb-3`) differs from RiskGauge (`mb-4`).

### Pillar 6: Experience Design (3/4)
- **Pass, new since the last review:**
  - The job panel is always closable and re-attaches after a reload via `GET /api/controls/jobs/current`; 5 consecutive 404s end polling in a labeled "gone" state.
  - Resume failures are visible; a press is tied to its pause so a later pause shows an enabled button.
  - Copy-to-clipboard reports failure; the stop note no longer asserts protection it cannot confirm.
  - ChainControls uses the shared `useWs()` socket.
  - ErrorBoundary at the app root, around each page and around each anti-rug panel, so one broken panel leaves positions and Force Sell usable.
  - Force Sell has an in-flight ref; the destructive dialogs keep the typed CONFIRM.
- **Pass (kept):** dry-run panel covers loading, error, stale-error, empty and populated states and refreshes on pushes, reconnect and every 60 s; the breaker state is rehydrated on connect.
- **WARNING:** daily-loss states (Top Fix 2): no empty message on RiskExposure, no `byChain` guard, duplicated threshold logic.
- **WARNING:** no live region on the job panel or either banner (Top Fix 1), so the feedback path of an irreversible action is visual only.
- **Minor:** the dry-run panel keeps its first-load error as bare red text with no retry button.
- Interaction behavior is code-derived; the operator approved the flows on the seeded dashboard (24-28 Task 10).

---

## Registry Safety
Skipped. No `components.json` check was needed because no UI-SPEC lists third-party registries.

## Operator reminders (not scored)
- The 38 stale `.js` copies are gone and dashboard/dist was rebuilt in 24-28; the old reminder to delete them is closed.
- Carried, not resolved: the gas ceilings, the tip floor and step defaults, and TELEGRAM_ALLOW_MODE (24-20 checklist item 5).

## Files Audited
dashboard/src/components/EmergencyJobPanel.tsx, PauseBanner.tsx, RiskGauge.tsx, PositionTable.tsx, ErrorBoundary.tsx, ConfirmDialog.tsx (headers and grep), anti-rug/CircuitBreakerBanner.tsx, anti-rug/FrontrunDistributionPanel.tsx, anti-rug/AntiRugStateBadge.tsx (grep); pages/ChainControls.tsx, Overview.tsx, RiskExposure.tsx; lib/stopNote.ts, antiRugSurfaces.ts, copyText.ts (grep); App.tsx (grep). Not opened line by line: ChainStatusCard, EmergencyConfirmDialog, ExposureDonut, PnLChart, AntiRugMonitorTile, WebSocketContext, useWebSocket, and lib/{currencyFigures, dryRunRows, emergencyJob, forceSellDialog, pauseState, positionRows, restHydration, socketLoop}.ts; their behavior is taken from the 24-28 SUMMARY and the grep evidence above.
Context read: 24-UI-REVIEW.md (previous), 24-28-SUMMARY.md, and the diff stat from 34dd5f86~1..HEAD.
