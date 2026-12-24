---
schema_version: 1
open_count: 0
waived_count: 0
fixed_count: 3
total_count: 3
last_updated: 2026-12-23T17:52:26.589Z
---

# Broken Windows Ledger

> Cross-phase defect register. With `workflow.windows_enforce` enabled, `/gsd-ship` blocks while `open_count > 0`.
> Waive with `gsd-tools windows waive <id> "<reason>"` (reason required).
> Mark fixed with `gsd-tools windows fixed <id>`.

| id | phase | kind | file | line | description | status | reason | recorded_at | resolved_at |
|----|-------|------|------|------|-------------|--------|--------|-------------|-------------|
| 1 | 22 | unrun-verify | test/fork/honeypotDeploy.eth.fork.test.ts |  | UFV-05: moved test 'has bytecode at deployedAddress (not 0x)' has not run in the fork project; owner Phase 25 (ESC-RAILS-01) | fixed |  | 2026-11-09T04:56:40.632Z | 2026-12-23T17:52:26.589Z |
| 2 | 25 | skipped-test | test/fork/honeypotChecker.fork.test.ts |  | V3 real-fixture case is a reasoned Vitest skip while eth-v3-honeypot.json is unpinned (tokenAddress and forkBlockNumber null); Phase 28 owns pinning or deleting it (AUD-TESTI-021) | fixed |  | 2026-12-09T08:07:41.142Z | 2026-12-22T09:01:04.577Z |
| 3 | 26 | unmet-truth | test/unit/anti-rug/exitTrigger.test.ts | 207 | Test 10 still passes a bare number, so one type error remains outside test/realpath; the fix edits the assertion on line 223 and needs a ruling (26-05 SUMMARY, Open item) | fixed |  | 2026-12-14T22:16:04.340Z | 2026-12-14T22:17:54.057Z |

````json
[
  {
    "id": 1,
    "kind": "unrun-verify",
    "phase": "22",
    "file": "test/fork/honeypotDeploy.eth.fork.test.ts",
    "line": null,
    "description": "UFV-05: moved test 'has bytecode at deployedAddress (not 0x)' has not run in the fork project; owner Phase 25 (ESC-RAILS-01)",
    "status": "fixed",
    "reason": "",
    "recorded_at": "2026-11-09T04:56:40.632Z",
    "resolved_at": "2026-12-23T17:52:26.589Z",
    "milestone": "v7.0"
  },
  {
    "id": 2,
    "kind": "skipped-test",
    "phase": "25",
    "file": "test/fork/honeypotChecker.fork.test.ts",
    "line": null,
    "description": "V3 real-fixture case is a reasoned Vitest skip while eth-v3-honeypot.json is unpinned (tokenAddress and forkBlockNumber null); Phase 28 owns pinning or deleting it (AUD-TESTI-021)",
    "status": "fixed",
    "reason": "",
    "recorded_at": "2026-12-09T08:07:41.142Z",
    "resolved_at": "2026-12-22T09:01:04.577Z",
    "milestone": "v7.0"
  },
  {
    "id": 3,
    "kind": "unmet-truth",
    "phase": "26",
    "file": "test/unit/anti-rug/exitTrigger.test.ts",
    "line": 207,
    "description": "Test 10 still passes a bare number, so one type error remains outside test/realpath; the fix edits the assertion on line 223 and needs a ruling (26-05 SUMMARY, Open item)",
    "status": "fixed",
    "reason": "",
    "recorded_at": "2026-12-14T22:16:04.340Z",
    "resolved_at": "2026-12-14T22:17:54.057Z",
    "milestone": "v7.0"
  }
]
````
