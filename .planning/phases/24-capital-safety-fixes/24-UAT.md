---
status: testing
phase: 24-capital-safety-fixes
source: [24-VERIFICATION.md]
started: 2026-12-08T20:30:00Z
updated: 2026-12-08T20:30:00Z
---

## Current Test

number: 1
name: IN-67 ruling: accept the per-attempt map pruning as manual-only, or ask for a test
expected: |
  IN-67 (plan 24-31, commit 5648934d) deletes an exit attempt's three in-memory map entries (unresolved-since head, alert keys, per-nonce scan cursors) when the attempt resolves or its watch ends. It is a memory-growth hygiene fix with no capital effect. The code is in place and wired (forgetExitAttemptState at src/exitEngine.ts:4034-4039, called at 4208, 4337 and 4342), the round-3 code reviewer confirmed it by reading it, and the Nyquist step recorded it manual-only because no real path re-decides a resolved attempt (24-VALIDATION.md). Pass = the operator accepts it as manual-only; issue = the operator wants a test first.
awaiting: user response

## Tests

### 1. IN-67 ruling: accept the per-attempt map pruning as manual-only, or ask for a test
expected: The operator accepts IN-67 as manual-only (verified by code reading), or asks for a test first.
result: [pending]

## Summary

total: 1
passed: 0
issues: 0
pending: 1
skipped: 0
blocked: 0

## Gaps
