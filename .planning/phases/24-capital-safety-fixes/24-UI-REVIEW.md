# Phase 24 — UI Review

**Audited:** 2026-11-20
**Baseline:** abstract 6-pillar standards (no UI-SPEC.md for this phase), plus the locked decisions D-21, D-23, D-44, D-45, D-46 and D-48 and the copy strings in the 24-18 and 24-20 SUMMARYs
**Screenshots:** not captured. The audit was code-only on purpose, for three reasons:
- The bot must stay off for all of v7.0.
- Without the bot's API the dashboard renders no data.
- dashboard/src holds 38 stale git-ignored `.js` build copies. Vite resolves them before the `.tsx` sources, so a live render would show the OLD components.

The visual checks stay with the operator's UAT checklist (24-20 "User Setup Required", items 1-4).
**Interaction captures:** off (workflow.ui_interaction_capture is false). Every interaction finding below comes from reading the code.

Scope: the 16 dashboard/src files changed since the parent of 34dd5f86 (the first 24-01 commit). Unchanged screens were not graded.

---

## Pillar Scores

| Pillar | Score | Key Finding |
|--------|-------|-------------|
| 1. Copywriting | 3/4 | The mandated strings are present and honest. "protects N held positions" is wrong for N=1 and misleading before positions load. |
| 2. Visuals | 2/4 | No ARIA anywhere in the new or changed UI. The job panel is a plain table with no live region. Safety state is conveyed by color. |
| 3. Color | 3/4 | The token palette is used consistently. Two hardcoded `text-red-400` uses and a success/fail state shown in the same red border. |
| 4. Typography | 3/4 | Sizes and weights are consistent with the dashboard idiom. The job panel heading is smaller than the banners it sits near. |
| 5. Spacing | 3/4 | Standard Tailwind scale, no arbitrary values except one `max-h-[400px]`. The seven-column table has no overflow handling at narrow widths. |
| 6. Experience Design | 3/4 | State coverage is good: loading, error, empty, polling retry, resume in-flight and a typed-confirm dialog. Gaps remain around job-panel accessibility, the job closing, and the daily-loss empty states. |

**Overall: 17/24**

No pillar scored 1, so there are no BLOCKERs. Every finding below is a WARNING.

---

## Top 3 Priority Fixes

1. **No accessibility semantics on the new safety UI.** `grep` for `aria-` and `role=` across EmergencyJobPanel, PauseBanner, CircuitBreakerBanner, RiskGauge, FrontrunDistributionPanel and Overview returns zero hits.
   - Impact: a screen reader gets no announcement when the job moves queued -> sold, when the breaker trips, or when the bot pauses. The gauges expose no value. The job panel is the operator's only feedback during an irreversible sell-all.
   - Fix:
     - Add `role="status" aria-live="polite"` to the job panel body. Use `role="alert"` on CircuitBreakerBanner and PauseBanner.
     - Add `role="progressbar" aria-valuenow/min/max aria-label` to RiskGauge and the Overview gauges.
     - Add `scope="col"` on the `<th>` cells.
     - Add `aria-label` on the chain-chip buttons ("Review and reset circuit breaker for BSC").
2. **The stopped-chain note can state a wrong number.** `ChainControls.tsx` `stoppedNote()` builds "Anti-rug still protects ${held} held positions." from `positions.filter(...)`.
   - It renders "1 held positions".
   - It renders "0 held positions" before the positions hydrate. This is a capital-safety statement, and it is false at that moment.
   - It also counts every open position as protected, including ones on a chain whose anti-rug state is `unprotected` or `disconnected`.
   - Fix: pluralize. Show no number until positions have loaded (null vs empty). Ideally derive "protected" from `chainWsHealth` rather than from the position count.
3. **Daily-loss gauges have weak empty and edge states, and duplicated logic.**
   - Overview shows only "Daily loss --" when `byChain` is empty.
   - RiskExposure renders nothing at all, with no empty message.
   - `d.pct` is printed raw (`${d.pct}%`) with no rounding.
   - The amber/red thresholds (75/100) are re-implemented in Overview (`dailyLossColor`) while RiskExposure passes `warnAt/alertAt` to RiskGauge. Overview should use RiskGauge too, so the two pages cannot drift.
   - Fix: round to 1 decimal place and add a "No enabled chains" line. Reuse RiskGauge in Overview.

Additional fixes (4-8):
4. The EmergencyJobPanel red left border is the same whether the job is running, finished clean or finished with failures. Use `border-warning` while running and `border-profit` when everything sold, and keep `border-loss` for failures. The summary line should be colored when `failed > 0`.
5. FrontrunDistributionPanel uses hardcoded `text-red-400` (lines 172, 186) where the rest of the dashboard uses the `text-loss` token.
6. FrontrunDistributionPanel `CopyAddress` sets "copied" even when the clipboard promise rejects. The `void navigator.clipboard.writeText(...)` result is never awaited, and the `try/catch` only catches synchronous throws. The check on the 127.0.0.1 UAT should confirm this works over plain http.
7. The Emergency job panel cannot be closed while running. If polling never reaches `finished` (job lost, repeated 404), "retrying" shows forever with no escape short of navigating away. Show Close after N failed polls or on persistent error.
8. The seven-column dry-run table sits in `overflow-auto` with `max-h-[400px]` but has no sticky header. Long lists lose their column labels on scroll. Add `sticky top-0 bg-surface-light` to `<thead>`.

---

## Detailed Findings

### Pillar 1: Copywriting (3/4)
- **Pass:** the strings the operator checklist names are present verbatim or functionally equivalent.
  - ChainControls.tsx:155 gives "Stopped: no new buys. Anti-rug still protects N held positions."
  - PauseBanner.tsx gives "Paused by Emergency Sell All at <time>; press Resume to buy again".
  - EmergencyJobPanel rows use the labels "waiting for wallet", "blocked (wallet stuck)", "settling" and "sold (late)" (emergencyJob.ts `LABELS`).
  - PositionTable shows "value unavailable (quote failed / amount unknown)" instead of a made-up number (D-21).
  - The stop dialog body now states the full scope ("from any source ... Telegram drops").
  - EmergencyConfirmDialog states the irreversible, sequential nature and requires typing CONFIRM.
- **Pass:** the dry-run panel drops the old "switch to live" advice. Its header states "nothing was sold".
- **WARNING:** the plural bug and the pre-hydration "0" in `stoppedNote` (Top Fix 2).
- **WARNING:** CircuitBreakerBanner headline "N triggers in last hour" is paired with a trip that can predate this run ("stays tripped across restarts"). The two lines can contradict each other. The headline should say "N triggers when it tripped" for a persisted trip.
- **WARNING:** the banner's body text says "Anti-rug monitoring is paused on this chain" while the headline says "HALTED". Pick one word.
- **Minor:** the job panel's "Starting…" and "(HTTP 404); retrying" are developer-flavored. The panel title "Emergency Sell All — running" is fine.
- **Minor:** the chain name in the panel is lowercase and raw ("bsc daily loss: 12% of breaker"), while other places use `displayName` or `toUpperCase`.

### Pillar 2: Visuals (2/4)
- **Pass:** a clear focal hierarchy. Banners use the `text-xl font-bold text-loss` heading with an icon and a left-border accent. The Resume button is the single accent CTA.
- **Pass:** the held-exit-failed badge in PositionTable is distinct (warning pill with a tooltip), and the AntiRugMonitorTile has a distinct "Armed, no positions" state.
- **WARNING (accessibility):** zero ARIA attributes in all of the new UI (Top Fix 1). Specific gaps:
  - The job table has no caption and no `scope`.
  - The gauges are bare divs.
  - The tripped-chain chips are buttons whose accessible name is "BSC Click to review and reset".
  - The icons (`PauseCircle`, `AlertOctagon`) are decorative and lack `aria-hidden`.
- **WARNING:** the safety-critical truth (a sale is "late", a position is "failed (still held)") is carried by text only in a dense table. There is no visual differentiation between rows. A failed-held row looks identical to a sold row.
- **WARNING:** the tooltip-only explanations (`title=`) on PositionTable "value unavailable" and the exit-failed badge are not reachable by keyboard or touch.
- **Minor:** the `EmergencyJobPanel` Token column uses `title` for the full address, with no copy affordance. The dry-run panel has one, so the two are inconsistent.
- This pillar was scored from code, not from a render. The visual hierarchy is unverified until UAT item 2-4.

### Pillar 3: Color (3/4)
- **Pass:** the semantic tokens are used consistently. `loss` marks alerts and the breaker, `warning` marks stale, held and amber gauges, and `accent` marks CTAs. The new gauges follow the accent -> warning -> loss ramp (RiskGauge 70/90 default, 75/100 for daily loss).
- **WARNING:** hardcoded `text-red-400` appears twice in FrontrunDistributionPanel (lines 172 and 186). It is not a design token, and it differs from `text-loss`.
- **WARNING:** the job panel uses `border-loss` for every state, including a fully successful finish. Red then reads as "failure" for the operator in all cases, which dilutes the alert meaning that the pause banner and breaker banner rely on.
- **Minor:** PauseBanner, CircuitBreakerBanner and the job panel all use the same red left border. When all three show at once (pause + tripped breaker + running job) the page is three identical red cards. Differentiating them by icon or heading weight is advisable.
- **Minor:** `text-accent` is used for the "Click to review and reset" chip label, the Resume button background and the gauge's normal fill. The meaning of accent is therefore "primary action" and also "healthy". It is acceptable here but worth watching.
- 60/30/10 distribution was not measured, since this is a code-only audit and no UI-SPEC exists.

### Pillar 4: Typography (3/4)
- **Pass:** the banners and panel headings reuse `text-xl font-bold leading-[1.2]`. Body text is `text-sm`, secondary text is `text-xs text-text-muted`. Only two weights are used (`font-bold`, `font-medium`).
- **WARNING:** EmergencyJobPanel's heading is `text-sm font-bold`, while the other Phase 24 panels' headings (FrontrunDistributionPanel, AntiRugMonitorTile) are `text-xl`. The operator-critical job panel is typographically smaller than a read-only review panel.
- **Minor:** the numeric columns (Trade, Block, token) in the job panel and the dry-run panel are not `font-mono` / `tabular-nums`, while PositionTable values are `font-mono`. The counts strip is `text-xs` with `<strong>`, which is low prominence for the evidence the operator is meant to read.

### Pillar 5: Spacing (3/4)
- **Pass:** `p-4`, `mb-4`, `mb-6`, `gap-2`, `gap-3`, `px-2 py-1` and `px-4 py-3` follow the existing card idiom. The new banner and panel padding matches the pre-existing ones.
- **WARNING:** the dry-run table's seven columns, with whitespace-nowrap on the date and signals, will overflow narrow viewports. `overflow-auto` contains it, but there is no responsive handling and no sticky header. The mobile and tablet viewports (375 and 768 px) are unverified.
- **Minor:** the only arbitrary value is `max-h-[400px]` (FrontrunDistributionPanel).
- **Minor:** the job panel's `<th className="pr-4">` columns use the raw `pr-4` while the other tables use `px-4 py-3`. The result is tighter, inconsistent table rhythm.
- **Minor:** the Overview daily-loss gauges use `mb-3`, while the sibling gauge uses a different wrapper spacing.

### Pillar 6: Experience Design (3/4)
- **Pass, state coverage:**
  - The dry-run panel covers loading, error with no data, error with stale data ("Refresh failed"), empty, and populated states. It refreshes on pushes, on reconnect and every 60 s.
  - The job view survives a network blink: a 404 or a status-0 answer keeps the last rows and keeps polling.
  - The summary appears only at `finished`.
  - A repeat press reuses the job (`startOrReuse`). Stale poll responses are discarded (`pollingJobId.current !== jobId`), and the timer is cleared on unmount.
  - Resume has an in-flight guard (`resuming`) and re-enables on failure.
  - The destructive dialog requires a typed CONFIRM.
  - The breaker state is rehydrated from the server on connect, and `trippedAt` handling tolerates null.
- **Pass:** `antiRugView` maps `unprotected` and `disconnected` to red, so the tile does not claim protection it lacks (D-44).
- **WARNING:** the PauseBanner Resume failure is only `console.error`. The operator gets a re-enabled button and no visible message (comment says "fall back to npm run resume", but nothing tells the user).
- **WARNING:** `ChainControls` calls `useWebSocket()` directly, which opens its own socket and state, instead of `useWs()` from the shared context. Two sources of truth for positions exist on one page, and `stoppedNote` reads the second one.
- **WARNING:** the job panel can only be closed after the job finishes, and a stuck 404 loop has no exit (Top fix 7). The job is not recoverable after a page reload: `jobView` is local state, so a reload mid-job loses the panel even though the server job continues. The pause banner will still show, but the progress is gone.
- **WARNING:** the daily-loss empty and error states (Top Fix 3). `limits.dailyLoss.byChain` is dereferenced with no guard. A response from an older API shape without `byChain` would throw in both Overview and RiskExposure.
- **Minor:** `CopyAddress` shows "copied" even if the clipboard write rejects.
- **Minor:** `PositionRow` computes the warning style only from `currentPrice === null`. The `priceStale` field is now documented as "no live value" but is still in the type.
- The interaction behavior is code-derived and unverified. The reset dialog flow, the job panel states and the dry-run panel are covered by UAT checklist items 2-4 only.

---

## Registry Safety
Skipped. No `components.json` check was needed because no UI-SPEC lists third-party registries.

## Operator reminders (not scored)
- Delete the 38 stale `.js` copies in dashboard/src before the visual check (24-20 checklist item 1), or the old components will render.
- Carried, not resolved: the gas ceilings, the tip floor and step defaults, and TELEGRAM_ALLOW_MODE (24-20 checklist item 5).

## Files Audited
dashboard/src/components/ChainStatusCard.tsx, EmergencyConfirmDialog.tsx, EmergencyJobPanel.tsx, PauseBanner.tsx, PositionTable.tsx, RiskGauge.tsx, anti-rug/AntiRugMonitorTile.tsx, anti-rug/CircuitBreakerBanner.tsx, anti-rug/FrontrunDistributionPanel.tsx; hooks/WebSocketContext.tsx, hooks/useWebSocket.ts; lib/emergencyJob.ts; pages/ChainControls.tsx, Overview.tsx, RiskExposure.tsx; types/api.ts.
Context read: 24-20-SUMMARY.md (checklist) and the diffs against the phase base. The 24-09/17/18/19 SUMMARY and PLAN files and 24-CONTEXT.md were not re-read in full. The scoring relies on the in-code plan references and the 24-20 checklist.
