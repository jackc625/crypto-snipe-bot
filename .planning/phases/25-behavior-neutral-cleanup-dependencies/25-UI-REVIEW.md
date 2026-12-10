# Phase 25 — UI Review

**Audited:** 2026-12-10
**Baseline:** abstract 6-pillar standards (no UI-SPEC.md for this phase), plus a behavior-neutrality check of the Prettier format commit 20a90da8 against the merge base c479c493
**Screenshots:** not captured, on purpose. The orchestrator ruled out a dev server, browser or Playwright run because the machine is low on memory and port 8080 is held by Docker Desktop. The audit is code-only.
**Interaction captures:** off (workflow.ui_interaction_capture is false). Every interaction finding comes from reading the code.

Scope: Phase 25 changed `dashboard/` in one way only, the format commit 20a90da8. `git diff --stat c479c493 HEAD -- dashboard/` shows 42 files, +682 / -955 lines. 41 are .ts/.tsx and one is index.css. Phase 25 added no UI, copy, state or behavior. All pillar findings below are pre-existing and carried over from 24-UI-REVIEW.md. They are not Phase 25 defects.

---

## Behavior-neutrality of the format commit (the key question)

**Verdict: no user-visible change found.** I checked it three ways:

1. **Token-level AST comparison, old vs new, all 41 .ts/.tsx files.** I parsed both versions with the TypeScript compiler and compared the leaf-token sequence. Parentheses, commas and semicolons were dropped. String literals were compared by their sorted whitespace-separated tokens, so Tailwind reordering does not register. JSX text was compared under React's whitespace rules. 36 files were identical. The 5 that differ are all cosmetic:
   - PositionTable.tsx, AntiRugStateBadge.tsx and types/api.ts: object key `'live'` became bare `live`, and a leading `|` was dropped from a union type.
   - ChainControls.tsx: a leading `|` was dropped from a union type.
   - AntiRugExitDetailModal.tsx:127-128: Prettier split a long JSX line and inserted `{' '}` before `blocks of confirmation delay.`. The `{' '}` keeps the space that the newline would otherwise remove, so the rendered text is identical ("... after N blocks of confirmation delay.").
2. **Whitespace-sensitive hotspots read by hand.** In EmergencyJobPanel.tsx the summary line was re-wrapped around `{s.skipped...}.{s.failed...}`. Before and after, the text is "Finished: X of Y sold (N late), F still held, S skipped. Check the positions still held and the bot logs.", with the same spacing. ConfirmDialog, LoginForm and EventFeed only got `cond && (<p/>)` collapsed to `cond && <p/>`, with the same conditions.
3. **Class strings.** The Tailwind plugin only reordered tokens within each string, for example `px-4 py-2 rounded text-sm bg-loss` became `rounded bg-loss px-4 py-2 text-sm`. No token was added or removed (set-equal in every string). Tailwind resolves precedence by CSS source order, not class-attribute order, so reordering cannot change the cascade. Dynamic fragments (`${bg}`, `${confirmBg}`, `severityColor(...)`) stay in place. One thing to remember is that the 25-12 SUMMARY records two dashboard source-text test pins that broke because of the reorder (`bg-accent text-white` adjacency, quoted `'live'` keys). Both were rewritten to be order-independent, so they no longer detect a class change that way.

Not verified: rendered pixels. A reordered-but-equal class set cannot differ in rendering, but I did not run a browser. The operator's last visual check was 24-28 Task 10, before the format commit. A quick eyeball of the dashboard before Phase 29 would close that gap.

Side effect worth noting: the `pl-[13px]` / `min-h-[44px]` Sidebar template string was reordered inside a ternary, and the checks above show its token set is unchanged.

---

## Pillar Scores

Scored on the dashboard as it stands at HEAD. The dashboard code is semantically identical to Phase 24's re-audited state (18/24), so the scores carry over.

| Pillar | Score | Key Finding |
|--------|-------|-------------|
| 1. Copywriting | 4/4 | Every user-visible string is byte-identical after formatting; minor raw chain names remain. |
| 2. Visuals | 2/4 | Only 8 `aria-`/`role=` hits in all of dashboard/src; no live region on the job panel or banners (unchanged). |
| 3. Color | 3/4 | `text-red-400` x2 (FrontrunDistributionPanel.tsx:123, :147) and `bg-[#1f2937]` (AntiRugStateBadge.tsx:58) remain; semantic tokens otherwise. |
| 4. Typography | 3/4 | Same size/weight set (`text-xl`, `text-sm`, `text-xs`; `font-bold`, `font-medium`); job panel heading still `text-sm`. |
| 5. Spacing | 3/4 | Standard scale; class order is now canonical, but `max-h-[400px]`, `pr-4` table rhythm and the missing sticky header remain. |
| 6. Experience Design | 3/4 | State coverage unchanged (ErrorBoundary, closable job panel, Resume errors); daily-loss gauges unguarded, no live region. |

**Overall: 18/24** (unchanged from Phase 24). No pillar is 1, so there are no BLOCKERs. Every finding is a WARNING.

---

## Top 3 Priority Fixes

All three need dashboard changes, so they belong to Phase 29 (the dashboard phase), not Phase 25.

1. **No accessibility semantics on the safety UI (WARNING, carried since Phase 24).** The Emergency job panel is the only feedback during an irreversible sell-all and has no live region. PauseBanner and CircuitBreakerBanner are not announced.
   - Fix (Phase 29): `role="status" aria-live="polite"` on the job panel; `role="alert"` on both banners; `role="progressbar"` with `aria-valuenow/min/max` on RiskGauge and the Overview bars; `scope="col"` on table headers; replace `title=`-only explanations in PositionTable with visible or focusable text.
2. **Daily-loss gauges duplicated and unguarded (WARNING, carried).** Overview re-implements RiskGauge with its own thresholds, prints `d.pct` unrounded, and neither page guards a missing `limits.dailyLoss.byChain`.
   - Fix (Phase 29): reuse RiskGauge in Overview, round to one decimal, add an explicit "No enabled chains" empty state, default `byChain ?? {}`.
3. **Alert color carries no state (WARNING, carried).** The job panel border is `border-loss` for running, clean and failed alike (EmergencyJobPanel.tsx:20); FrontrunDistributionPanel uses raw `text-red-400` instead of `text-loss`; AntiRugStateBadge hardcodes `bg-[#1f2937]`.
   - Fix (Phase 29): `border-warning` while running, `border-profit` when all sold, `border-loss` only on failures; swap the two `text-red-400` and the hex badge for tokens.

Additional (Phase 29): add `sticky top-0` to the dry-run table header and handle 375/768 px widths; raise the job panel heading to `text-xl`; print chain names in uppercase or `displayName`; add `font-mono tabular-nums` to numeric job and dry-run columns. Also for Phase 29 HYG-03: the stale `find:` strings in `scripts/red-proof-conversions.ts` noted in 25-12-SUMMARY (not a UI issue, but formatting caused 12 of them).

---

## Detailed Findings

### Pillar 1: Copywriting (4/4)
- Pass: every string literal and JSX text node is unchanged by 20a90da8 (check 1 and 2 above). The Phase 24 copy contracts (stop note, pause banner, breaker headline and body, job-panel labels and summary) are all intact.
- Minor: chain names in EmergencyJobPanel.tsx:52 print raw lowercase; "Starting…" is terse; FrontrunDistributionPanel shows the raw API error string.

### Pillar 2: Visuals (2/4)
- WARNING: `grep -rn "aria-\|role=" dashboard/src --include=*.tsx` gives 8 hits in the whole dashboard. None are on the job panel, PauseBanner, CircuitBreakerBanner, RiskGauge or the position chips.
- WARNING: PositionTable explanations (No live value, held-exit-failed, anti-rug tooltips) are `title=` only, unreachable by keyboard or touch.
- WARNING: job table has no caption, no `scope`, and no per-row state styling, so "failed (still held)" reads like "sold".
- Pass: clear hierarchy (icon + `text-xl font-bold text-loss` heading + left-border accent, one accent CTA).

### Pillar 3: Color (3/4)
- Pass: semantic tokens (`loss`, `warning`, `accent`, `profit`, `text-muted`) used throughout; gauges ramp accent -> warning -> loss.
- WARNING: `text-red-400` x2 and `bg-[#1f2937]` x1 in anti-rug components; ExposureDonut hexes (chain brand and canvas label colors, acceptable for canvas but not tokens).
- WARNING: three identical red-bordered cards (job panel, PauseBanner, CircuitBreakerBanner) when all show at once.
- 60/30/10 not measured (code-only, no UI-SPEC).

### Pillar 4: Typography (3/4)
- Pass: sizes limited to `text-xl`, `text-sm`, `text-xs` and `text-base`-free headings; weights `font-bold` and `font-medium` only. The plugin moved `leading-[1.2]` ahead of `font-bold`, which is cosmetic in the source only.
- WARNING: job panel heading is `text-sm font-bold`, smaller than its sibling banners (`text-xl`).
- Minor: numeric columns in job and dry-run tables lack `font-mono tabular-nums`.

### Pillar 5: Spacing (3/4)
- Pass: standard Tailwind scale (`p-4`, `mb-4`, `mb-6`, `gap-2/3`); class order is now uniformly sorted, which helps review diffs.
- WARNING: no sticky dry-run header and no narrow-width handling (375/768 px unverified, no screenshots).
- Minor: arbitrary values `max-h-[400px]`, `w-[400px]`, `min-h-[44px]`, `pl-[13px]`; `pr-4` job-table cells vs `px-2 py-1` dry-run cells.

### Pillar 6: Experience Design (3/4)
- Pass: loading, error, stale-error and empty states in the dry-run panel; ErrorBoundary at root, per page and per anti-rug panel; closable and re-attachable job panel; visible Resume failures; shared socket. The format commit changed none of this logic (check 1: token streams identical outside the cosmetic cases above).
- WARNING: daily-loss states are unguarded (Top Fix 2); no live region on feedback of an irreversible action (Top Fix 1).
- Minor: first-load dry-run error is bare red text with no retry.

---

## Registry Safety
Skipped. No UI-SPEC exists, so no third-party registries are listed.

## Files Audited
- Diff scope: all 42 files in `git diff --stat c479c493 HEAD -- dashboard/` (41 .ts/.tsx compared token-by-token old vs new via the TypeScript parser; `dashboard/src/index.css` is not .ts/.tsx and was checked by hand: the only change is `@import "tailwindcss"` to `@import 'tailwindcss'`).
- Read in diff form: ConfirmDialog.tsx, EmergencyJobPanel.tsx, AntiRugExitDetailModal.tsx.
- Grepped at HEAD: components/anti-rug/FrontrunDistributionPanel.tsx, AntiRugStateBadge.tsx, ExposureDonut.tsx; all dashboard/src .tsx for `aria-`/`role=`.
- Context read: 25-12-SUMMARY.md, 24-UI-REVIEW.md.
- The comparison scripts lived in the scratchpad temp directory; nothing else was written besides this file.
