---
status: complete
phase: 25-behavior-neutral-cleanup-dependencies
source: [25-VERIFICATION.md]
started: 2026-12-10T16:46:46Z
updated: 2026-12-10T17:05:13.662Z
---

## Current Test

[testing complete]

## Tests

### 1. Goal-wording deviation: accept or reject the 7 extra behavior commits (OD-77, OD-78)
expected: The operator states that the phase goal and ROADMAP success criterion 1 ('Every step is provably behavior-neutral except one cited fix') are satisfied with the 7 card-cited behavior(25-review) commits listed under Truth 4, and the ROADMAP and SPEC wording is amended to say so (or an overrides entry is added)
result: pass

### 2. Linux CI on Node 26 after the push (AC-40 CI half, AC-47 CI half)
expected: All jobs in .github/workflows/test.yml are green: setup-node reads .nvmrc (26.15.0), `npm ci` exits 0 with no legacy-peer flag in root, contracts/ and dashboard/, and the full suite passes
result: skipped
reason: "Deferred follow-up: skip for ship time ci. Confirm Linux CI is green on the ship pull request before merging: .github/workflows/test.yml runs only on a pull request into main or a push to main, and the branch has never been pushed. Re-recorded from a plain skip at the operator's choice (2026-12-10) because the UAT pass check blocks a plain skip and /gsd-ship needs verification passed first."

### 3. Re-run the two network-dependent dependency checks once
expected: `npm audit --omit=dev` at the repo root prints 0 vulnerabilities (no audit-level setting, no ignore list), and `npm outdated --omit=dev` lists only @flashbots/ethers-provider-bundle's known OD-2 exception (nothing else)
result: pass
evidence: "Operator ran both with the Node 26.15.0 npm by absolute path on 2026-12-10: npm audit --omit=dev printed 'found 0 vulnerabilities'; npm outdated --omit=dev printed nothing, exit 0 (no outdated package, so no exception needed either)."

### 4. Judgment-tier prohibitions P4, P8, P10, P11 (unverified-prohibition, human review recommended)
expected: P4: no Hardhat or Ignition command ran against a real network; P8: alert wording claims no more than the gate verdict; P10: Node was never switched machine-wide; P11: no real .env value is in .env.example
result: pass
evidence: "Operator confirmed all four. P4: no Hardhat or Ignition command run against mainnet or Sepolia (operator); no npm script targets a real network; fork runs use the local fork with the chainId tripwire and a keyless child env. P8: alert line is Honeypot check: passed|failed|unknown (<method>), tax lines only on passed (src/newTokenAlert.ts). P10: machine default Node is 24.18.0 (nvm current), not 26.15.0; operator confirmed that is the expected default. P11: .env.example read (real .env not read): every secret key holds a placeholder or is empty; other values are documented defaults or public RPC endpoints."

## Summary

total: 4
passed: 3
issues: 0
pending: 0
skipped: 1
blocked: 0

## Gaps

## Deferred Follow-Ups

- test: 2
  idea: "skip for ship time ci"
  deferred_at: 2026-12-10
