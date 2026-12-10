---
status: testing
phase: 25-behavior-neutral-cleanup-dependencies
source: [25-VERIFICATION.md]
started: 2026-12-10T16:46:46Z
updated: 2026-12-10T16:46:46Z
---

## Current Test

number: 1
name: Goal-wording deviation: accept or reject the 7 extra behavior commits (OD-77, OD-78)
expected: |
  The operator states that the phase goal and ROADMAP success criterion 1 ('Every step is provably behavior-neutral except one cited fix') are satisfied with the 7 card-cited behavior(25-review) commits listed under Truth 4, and the ROADMAP and SPEC wording is amended to say so (or an overrides entry is added)
awaiting: user response

## Tests

### 1. Goal-wording deviation: accept or reject the 7 extra behavior commits (OD-77, OD-78)
expected: The operator states that the phase goal and ROADMAP success criterion 1 ('Every step is provably behavior-neutral except one cited fix') are satisfied with the 7 card-cited behavior(25-review) commits listed under Truth 4, and the ROADMAP and SPEC wording is amended to say so (or an overrides entry is added)
result: [pending]

### 2. Linux CI on Node 26 after the push (AC-40 CI half, AC-47 CI half)
expected: All jobs in .github/workflows/test.yml are green: setup-node reads .nvmrc (26.15.0), `npm ci` exits 0 with no legacy-peer flag in root, contracts/ and dashboard/, and the full suite passes
result: [pending]

### 3. Re-run the two network-dependent dependency checks once
expected: `npm audit --omit=dev` at the repo root prints 0 vulnerabilities (no audit-level setting, no ignore list), and `npm outdated --omit=dev` lists only @flashbots/ethers-provider-bundle's known OD-2 exception (nothing else)
result: [pending]

### 4. Judgment-tier prohibitions P4, P8, P10, P11 (unverified-prohibition, human review recommended)
expected: P4: no Hardhat or Ignition command ran against a real network; P8: alert wording claims no more than the gate verdict; P10: Node was never switched machine-wide; P11: no real .env value is in .env.example
result: [pending]

## Summary

total: 4
passed: 0
issues: 0
pending: 4
skipped: 0
blocked: 0

## Gaps
