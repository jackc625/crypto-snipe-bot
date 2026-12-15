# Phase 26 — UI Review

**Audited:** 2026-12-14
**Baseline:** abstract 6-pillar standards (no UI-SPEC.md for this phase, operator ruling D-13), plus a behavior-neutrality check of the 6-file dashboard diff `git diff 9bc382f3 HEAD -- dashboard` (+7 / -5)
**Screenshots:** not captured, on purpose. This is a code-only audit, as in Phase 25: no dev server, browser or Playwright run.
**Interaction captures:** off (workflow.ui_interaction_capture is false). Every interaction finding comes from reading the code.

Scope: Phase 26 touched `dashboard/` in two plans only. 26-07 added `.ts` to five relative import specifiers. 26-11 added `dashboard/src/vite-env.d.ts` and `allowImportingTsExtensions` in `dashboard/tsconfig.json`. Phase 26 added no UI, copy, state or behavior. All pillar findings below predate this phase and are carried over from 25-UI-REVIEW.md and 24-UI-REVIEW.md. None is a Phase 26 defect.

---

## Behavior-neutrality of the dashboard diff (the key question)

**Verdict: nothing the dashboard renders or does has changed.**

1. **Five import specifiers, four files.** The files are antiRugSurfaces.ts, dryRunRows.ts, pauseState.ts (two lines) and positionRows.ts. Each line differs from before only by the added `.ts` in the quotes. The diff shows no other character change.
   - antiRugSurfaces.ts and both pauseState.ts imports are `import type`. They are erased at compile time and leave no run-time import.
   - dryRunRows.ts and positionRows.ts import `formatAddress`, `formatDuration` and `formatPnL` from `utils/formatters.ts`. This is the same file as before. Vite resolves the extension to the same module, so no formatter output can change.
2. **tsconfig.** `allowImportingTsExtensions: true` is a type-check-only switch, and it is legal here because `noEmit: true` is already set (confirmed in the file). `moduleResolution: bundler` is unchanged. The setting does not reach the Vite bundle, so it has no run-time effect.
3. **vite-env.d.ts.** One line, `/// <reference types="vite/client" />`. It is a declaration file and emits nothing. It types the `import './index.css'` side-effect import in main.tsx:3, which the TypeScript 7 check had rejected. The import itself is unchanged, so the stylesheet loads exactly as before.
4. **Evidence outside this audit.** `npm run typecheck` passed with TypeScript 7 on the dashboard in the W2 gate (26-12) and again in 26-16. 26-07 compared the old and new text of every edited file, and all of them were equal once the specifiers were normalized.

Not verified: rendered pixels, and whether Vite's production bundle changes. I did not run a browser or a build. I see no mechanism for a difference. The operator's last visual check was 24-28 Task 10, before the Phase 25 format commit, and the Phase 25 recommendation to look at the dashboard once before Phase 29 still stands.

Minor note: a repo-wide count of `.ts'` specifiers in `dashboard/src` found only 5, which matches the diff. Other relative imports in `dashboard/src` (component and page imports) are still extensionless. Both forms resolve under `bundler`, so this is a consistency matter and not a defect. 26-07 only changed the `lib/` files because root tests import them under ES modules.

---

## Pillar Scores

Scored on the dashboard at HEAD. The rendered output is semantically identical to the Phase 25 state (18/24), so the scores carry over unchanged.

| Pillar | Score | Key Finding |
|--------|-------|-------------|
| 1. Copywriting | 4/4 | No string touched; the Phase 24 copy contracts are intact (carried over). |
| 2. Visuals | 2/4 | Only 8 `aria-`/`role=` hits in dashboard/src; no live region on the job panel or banners (carried). |
| 3. Color | 3/4 | `text-red-400` x2 and `bg-[#1f2937]` remain in anti-rug components (carried). |
| 4. Typography | 3/4 | Same size and weight set; job panel heading still `text-sm` (carried). |
| 5. Spacing | 3/4 | Arbitrary `max-h-[400px]`, no sticky dry-run header, 375/768 px unverified (carried). |
| 6. Experience Design | 3/4 | State coverage unchanged; daily-loss gauges unguarded, no live region (carried). |

**Overall: 18/24** (unchanged from Phase 24 and Phase 25). No pillar is 1, so there are no BLOCKERs. Every finding is a WARNING and none is new in Phase 26.

---

## Top 3 Priority Fixes

All three are carried over unchanged and belong to Phase 29 (the dashboard phase). Phase 26 did not make them worse or better.

1. **No accessibility semantics on the safety UI (WARNING, carried since Phase 24).** The Emergency job panel is the only feedback during an irreversible sell-all and has no live region. PauseBanner and CircuitBreakerBanner are not announced.
   - Fix: `role="status" aria-live="polite"` on the job panel, `role="alert"` on both banners, `role="progressbar"` with `aria-valuenow/min/max` on the gauges, `scope="col"` on table headers, and visible or focusable text in place of `title=`-only explanations in PositionTable.
2. **Daily-loss gauges duplicated and unguarded (WARNING, carried).** Overview re-implements RiskGauge with its own thresholds and prints `d.pct` unrounded, and neither page guards a missing `limits.dailyLoss.byChain`.
   - Fix: reuse RiskGauge, round to one decimal, add a "No enabled chains" empty state, default `byChain ?? {}`.
3. **Alert color carries no state (WARNING, carried).** The job panel border is `border-loss` whether it is running, clean or failed. FrontrunDistributionPanel uses raw `text-red-400`, and AntiRugStateBadge hardcodes `bg-[#1f2937]`.
   - Fix: `border-warning` while running, `border-profit` when all sold, `border-loss` only on failures; swap the raw colors for tokens.

Additional (Phase 29, carried from 25-UI-REVIEW.md): sticky dry-run table header and 375/768 px handling, job panel heading to `text-xl`, uppercase or `displayName` chain names, `font-mono tabular-nums` on numeric columns.

---

## Detailed Findings

Each pillar below restates its carried-over finding with a pointer. Nothing was re-derived. The Phase 26 diff contains no string, class name, JSX, state or handler change.

### Pillar 1: Copywriting (4/4)
- Pass: no user-visible string is in the diff. The only text edits are inside import specifier quotes. Copy contracts are as in 25-UI-REVIEW.md.
- Minor (carried): raw lowercase chain names in EmergencyJobPanel.tsx:52 and a terse "Starting…".

### Pillar 2: Visuals (2/4)
- WARNING (carried, 25-UI-REVIEW.md): 8 `aria-`/`role=` hits in the whole dashboard, none on the safety panels.
- WARNING (carried): `title=`-only explanations in PositionTable are unreachable by keyboard or touch.
- WARNING (carried): the job table has no caption, no `scope` and no per-row state styling.

### Pillar 3: Color (3/4)
- WARNING (carried): `text-red-400` x2 (FrontrunDistributionPanel.tsx) and `bg-[#1f2937]` (AntiRugStateBadge.tsx). Semantic tokens are used elsewhere.
- The `index.css` import is untouched, so the theme tokens load as before.

### Pillar 4: Typography (3/4)
- WARNING (carried): job panel heading is `text-sm font-bold`, smaller than its sibling banners.
- Sizes and weights are unchanged: `text-xl`, `text-sm`, `text-xs`, `font-bold`, `font-medium`.

### Pillar 5: Spacing (3/4)
- WARNING (carried): no sticky dry-run header and no narrow-width handling.
- Minor (carried): arbitrary values `max-h-[400px]`, `w-[400px]`, `min-h-[44px]`, `pl-[13px]`.

### Pillar 6: Experience Design (3/4)
- Pass (unchanged): ErrorBoundary at root, per page and per anti-rug panel; closable job panel; visible Resume failures; dry-run loading, error and empty states.
- WARNING (carried): daily-loss states unguarded, and no live region on feedback of an irreversible action.
- The `pauseState.ts` change is type-only imports, so pause and resume banner behavior is unchanged.

---

## Registry Safety
Skipped. No UI-SPEC exists, so no third-party registries are listed.

## Files Audited
- Diff scope: all 6 files in `git diff 9bc382f3 HEAD -- dashboard`: antiRugSurfaces.ts, dryRunRows.ts, pauseState.ts, positionRows.ts, vite-env.d.ts, tsconfig.json.
- Read: dashboard/tsconfig.json at HEAD; grep of main.tsx for the css import and of dashboard/src for `.ts'` specifiers.
- Context read: 26-07-SUMMARY.md, 26-11-SUMMARY.md, 25-UI-REVIEW.md.
