---
phase: 28
review: 28-REVIEW.md
titles: json
findings:
  - id: CR-01
    severity: critical
    disposition: fixed
    title: "slot0's feeProtocol is a uint32 on PancakeSwap V3, so the raw-answer check refused the anti-rug baseline there"
  - id: WR-01
    severity: warning
    disposition: fixed
    title: "CI ran the dashboard render tests before the dashboard packages were installed"
  - id: WR-02
    severity: warning
    disposition: fixed
    title: "The stand-in cast rule skipped test files outside the root tsconfig"
  - id: IN-01
    severity: info
    disposition: fixed
    title: "A cut-short honeypot-checker answer was not logged or alerted"
  - id: IN-02
    severity: info
    disposition: accepted
    title: "The dashboard shows an empty list when a stored number list holds anything else"
  - id: IN-03
    severity: info
    disposition: fixed
    title: "Doc comments sat above the wrong functions"
  - id: IN-04
    severity: info
    disposition: fixed
    title: "The ESLint config header said lint does not block"
open: 0
total: 7
recorded: 2026-12-22T23:03:12.060Z
---

# Phase 28: Code Review Disposition

The review ran before the operator's fork run (28-56), so its fixes are part of the final code. Fixed inline by the orchestrator.

| Finding | Severity | Disposition | Source |
|---------|----------|-------------|--------|
| CR-01 | critical | fixed | 4a3f851a (test 0a3a7b4d, ddbaebaa) |
| WR-01 | warning | fixed | 659f1f5d |
| WR-02 | warning | fixed | f4b42a7d |
| IN-01 | info | fixed | f1618f53 |
| IN-02 | info | accepted | no change: display only; plan 28-11 chose it and the bot writes only numbers there |
| IN-03 | info | fixed | bfa128b0 |
| IN-04 | info | fixed | b4fedd92 |
| Question 1 | - | registered | AUD-BUY-075 (candidate, owner Phase 29): the configured PancakeSwap V3 router needs a deadline field the bot does not send |
