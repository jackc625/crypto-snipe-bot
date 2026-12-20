---
phase: 27
review: 27-REVIEW.md
titles: json
findings:
  - id: CR-01
    severity: critical
    disposition: fixed
    title: "The buy gate passes an EIP-7702 delegated account as an immutable token"
  - id: WR-01
    severity: warning
    disposition: fixed
    title: "The V2 snipe break-up lost `submittedHash = realHash`, so a retry no longer records the buy gas"
  - id: WR-02
    severity: warning
    disposition: fixed
    title: "An undecided anti-rug takeover keeps the wallet lock with no time limit and no alert"
  - id: WR-03
    severity: warning
    disposition: deferred
    title: "Three public sends release the nonce lock when their broadcast times out"
  - id: IN-01
    severity: info
    disposition: fixed
    title: "Two doc comments sit on the wrong function"
  - id: IN-02
    severity: info
    disposition: fixed
    title: "A whitespace-only `*_WS_URL` is \"unset\" to the schema but not to the registry"
open: 0
total: 6
recorded: 2026-12-20T18:30:00.000Z
---

# Phase 27: Code Review Disposition

| Finding | Severity | Disposition | Source |
|---------|----------|-------------|--------|
| CR-01 | critical | fixed | 27-REVIEW-FIX.md (AUD-BUY-071, OD-86, 83d42eaf) |
| WR-01 | warning | fixed | 27-REVIEW-FIX.md (AUD-BUY-072, OD-87, 035d242b) |
| WR-02 | warning | fixed | 27-REVIEW-FIX.md (AUD-TX-069, OD-88, 36e91c9c; AUD-TX-074, OD-94, cf0ab623) |
| WR-03 | warning | deferred | Phase 29, fix before any live start: operator ruling D-62 (2026-12-20); the fix was undone by 94d14300 after three reviews found more; AUD-TX-070 to AUD-TX-073 confirmed again |
| IN-01 | info | fixed | 27-REVIEW-FIX.md (b64934e4) |
| IN-02 | info | fixed | 27-REVIEW-FIX.md (AUD-DB-049, OD-90, b6e4ae26) |

Dispositions: `open` (recorded, not yet triaged), `fixed`, `skipped`, `deferred`.
Set `deferred` by hand and put the reason in the Source cell; both are preserved.
Written by hand by the execute-phase orchestrator on 2026-12-20 after the review fixes, because the fix report records WR-03 as undone. The security audit's open item T-27-34 is not a review finding; it is closed in 27-SECURITY.md.
