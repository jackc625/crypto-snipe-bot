---
phase: 26
review: 26-REVIEW.md
titles: json
findings:
  - id: WR-01
    severity: warning
    disposition: fixed
    title: "The action-pin gate passes unpinned actions written in YAML flow-mapping or quoted-key form"
  - id: WR-02
    severity: warning
    disposition: fixed
    title: "The realpath config gate refuses any `resolve` key on the project, but only `alias` at the root"
  - id: WR-03
    severity: warning
    disposition: fixed
    title: "Refusal messages, usage text and the \"UNMONITORED\" alerts still tell the operator to start with `npm start`, which the 26-13 proof ruled out"
  - id: IN-01
    severity: info
    disposition: fixed
    title: "The D-12 type corrections add casts and cast-equivalents in tests (NAC-06)"
  - id: IN-02
    severity: info
    disposition: fixed
    title: "harnessCapture changes a test input value, not just its type"
open: 0
total: 5
recorded: 2026-12-15T03:59:33.056Z
---

# Phase 26: Code Review Disposition

| Finding | Severity | Disposition | Source |
|---------|----------|-------------|--------|
| WR-01 | warning | fixed | 26-REVIEW-FIX.md |
| WR-02 | warning | fixed | 26-REVIEW-FIX.md |
| WR-03 | warning | fixed | 26-REVIEW-FIX.md |
| IN-01 | info | fixed | 26-REVIEW-FIX.md |
| IN-02 | info | fixed | 26-REVIEW-FIX.md |

Dispositions: `open` (recorded, not yet triaged), `fixed`, `skipped`, `deferred`.
Set `deferred` by hand and put the reason in the Source cell; both are preserved. A `|` in the reason is kept as prose and escaped on the next run.
Re-running the gate keeps every row it can. A row the current review no longer reports is kept and its Source cell flagged, so a finding does not leave this record silently. ONE exception: when a finding id is REUSED by a different finding, the earlier decision cannot keep a row — the id is taken — and it is dropped. A RECORDED decision (anything but `open`) is named on the console when that happens; a row still at `open` is replaced silently, because `open` records no decision to lose.
