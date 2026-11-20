# 24-19 slice 4 hand-off: Task 7 (AUD-ANTIRUG-006) fixed as option A under D-42; Task 9 (AUD-ANTIRUG-010) fixed

## Commits
- 64aeddac behavior(24-19): V3 anti-rug signal 3 is a sell-impact quote in WETH against the held amount's value at the pool price; V3 signal 2 is no longer evaluated (Fixes: AUD-ANTIRUG-006)
- 36e6a964 docs(24-19): record AUD-ANTIRUG-006 fixed
- 38ada29b test(24-19): AUD-ANTIRUG-010 RED a tripped anti-rug circuit breaker is not tripped after a restart and no boot alert names it
- 67a5b066 behavior(24-19): an anti-rug circuit breaker trip is persisted, survives a restart with one boot alert, and only the dashboard reset clears it (Fixes: AUD-ANTIRUG-010)
- 86652d5e docs(24-19): R9 schema v16 (breaker state)
- 04b58d5a docs(24-19): record AUD-ANTIRUG-010 fixed
- (this file) docs(24-19)

## Findings fixed
- AUD-ANTIRUG-006 (fix 64aeddac). The plan's stored-baseline design (option B: four new lp_baseline columns and a schema step) was replaced under D-42 by option A, as the orchestrator ruled from the operator's D-42 wording. V3 signal 3 now quotes the WETH out for the whole held amount and for a reference amount (held / 1000, at least 1 raw unit). It scales the reference quote up to the held amount, which gives the held amount's value at the pool's current price, and trips below 50 percent of that value. There is no stored baseline and no schema step. V3 signal 2 is dropped ("V3 has no lock suppression"): it counts as tripped and the pool logs `antirug.v3.no-lock-suppression` once. docs/operations/anti-rug-tuning.md says so.
- AUD-ANTIRUG-010 (fix 67a5b066). Schema 16 adds `antirug_breaker(chain PK, tripped_at, reset_at, events_json NOT NULL DEFAULT '[]')`. A trip writes its time and events. The module reads the standing trips on first use after a start. The boot step (top of resumeAntiRugMonitoring) restores them and sends one alert per tripped chain. Only the dashboard reset clears a trip, and the reset is recorded with its time. A new GET /api/anti-rug/circuit-breaker endpoint feeds the dashboard banner, which shows since when the chain is tripped. R9 v16 report: pass.
- `check.ts --stage triage`: RESULT PASS fail=0 pending=0 warn=0 after each record.

## Decisions and deviations (D-190 onward)
- D-190: Task 7 = option A (orchestrator, from D-42). The plan's stored-baseline design and its two cases (resume uses the stored quote; unbaselined alert) are not built. The current schema version rose only through Task 9 (15 -> 16).
- D-191: the reference amount is held / 1000 with a floor of 1 raw unit. This is the exit engine's probe size, taken from the current balance. It is a local helper (`v3Signal3ReferenceAmount`), not an import of exitEngine.probeAmountFor, which would make the detector depend on exitEngine.
- D-192: when the reference quote returns 0, signal 3 trips (the pool cannot price the token: fail-closed, as a quoter revert does). A zero balance does not trip it.
- D-193: on V3, `signals.allowlistHit` reports 'unsafe' (signal 2 counts as tripped) and lockerName is undefined. The allowlisted branch is removed from evaluateV3MultiSignal. The V3 allowlist is still code-checked at startup. ALLOWLIST_EXTRA_V3 is documented as having no effect on detection.
- D-194: no concentrated-range case. Task 7 names none, and the harness models V3 as constant product, so it cannot model a range.
- D-195: AUD-EXIT-007's V3 anti-rug claim pulled 95 percent of the liquidity. That tripped signal 3 only through 006's unit bug, because the held tokens still sell for about 96 percent of their value. It now pulls 99.9 percent. The claim and its `correct` are unchanged.
- D-196: flashbots-v3-anti-rug.jsonl was re-recorded. Diagnosed diff: the new log line, plus the gate scheduled 10 ms later by the second quote. That moves the confirm-block sighting one 4 s block poll later. The sell's deadline, and so its hash, change; it lands in the same block for the same amountOut.
- D-197: unit detectorEvaluator: the QuoterV2 mock now depends on the amount (mockHeldSellKeeps). Tests 8 and 16 now expect a V3 allowlisted owner not to suppress the verdict.
- D-198: the breaker trips are read in two places: lazily on the module's first use, so the exit gate never runs ahead of them, and in an explicit boot step that sends the alerts. If the read fails, only the trips in memory apply and the boot alerts that the state could not be read. If a trip write fails, it is logged and the trip alert says a restart would clear it.
- D-199: a reset keeps the row: tripped_at stays and reset_at is set. A chain is tripped while tripped_at is set and reset_at is NULL. The reset is written before memory is cleared. If that write fails, the route answers 500 and the trip stands.
- D-200: the banner needed a source that survives a restart: GET /api/anti-rug/circuit-breaker, read in dashboard/src/hooks/useWebSocket.ts on connect. useWebSocket.ts is not in the plan's file list. CbTrippedPayload gains an optional trippedAt.
- D-201: the circuitBreaker header's "or CLI" reset claim is removed (the finding's recommendation: build it or remove the claim).
- D-202: `_resetForTesting` marks the trips as read, so a test's reset never re-reads the persisted rows in that module instance.
- D-203: 34 unit and integration db mocks gained the five breaker functions. The exitFailedHeldMigration version test now expects 16.
- D-204: AUD-ANTIRUG-010 had no Phase 23 claim. Its RED was committed alone. The finding was already status confirmed, so only `fixed` was recorded.
- D-205: the R9 v16 report has `risk_facts.equal` false. Diffed against the v15 report: only expect_version, user_version, the new empty table and versions_asserted (8..16) differ. The risk facts are identical (the version 9-11 steps' intended changes).
- Root-pin guard: the card's script, run before the first edit and before every commit: PIN-OK each time.

## Tests run
- AUD-ANTIRUG-006.test.ts: 3/3. Then, with AUD-ANTIRUG-019, AUD-EXIT-007, AUD-EXIT-001 and AUD-ANTIRUG-004: 1 failure (EXIT-007, D-195). After the fix EXIT-007 passed 9/9.
- After the Task 7 fix: unit + integration 166 files, 1524 tests, 0 failed, 0 unhandled.
- flashbots-v3 + recordingsGuard (run alone): 19/19. flashbots-v2 + v3 + recordingsGuard after Task 9: 24/24.
- After the Task 9 fix: unit + integration 166 files, 1524 tests, 0 failed, 0 unhandled, no restore-failed log lines.
- Realpath AUD-ANTIRUG-010, migrations, AUD-ANTIRUG-003, -004, -008, -025, -027, AUD-SCRIPTS-004, AUD-EXIT-014, AUD-TX-002 and ordering/boot: 11 files, 89 tests, 0 failed. AUD-BUY-011: 5/5. Migrations alone: 26/26.
- tsc --noEmit (root and dashboard): 0 errors. check-real-db-migration --self-test: 20/20. R9 under verify-prod-untouched: pass, verdict untouched.
- Not run (D-120): flip gate, full realpath suite, fork tests.

## New and converted test files
- Converted: test/realpath/triage/AUD-ANTIRUG-006.test.ts (`v3-signal3-compares-raw-units`, now fixedBug; correct and actual unchanged). New cases: the threshold at half the held value (60 percent kept: no trip; 44 percent: trip; full drain: trip), and V3 has no lock suppression.
- New: test/realpath/triage/AUD-ANTIRUG-010.test.ts (`breaker-trip-cleared-by-restart`, RED then fixedBug), plus a dashboard cycle case: the persisted trip shown after a restart, the reset recorded, the next restart untripped with no alert.
- New: test/realpath/migrations/fixtures/schema-v16.json. migrations.golden.test.ts gains a version 16 block (3 cases).
- Changed: test/realpath/triage/AUD-EXIT-007.test.ts (99.9 percent pull) and test/unit/anti-rug/detectorEvaluator.test.ts. Re-recorded: test/realpath/recordings/flashbots-v3-anti-rug.jsonl.

## What the next slice needs
- Task 10 and the plan SUMMARY. The current schema version is 16 (r9/schema-v16.json committed).
- The SUMMARY must state Task 7's outcome: option A under D-42, with the plan's stored-baseline design replaced. It must also cover D-182..D-205, the new test cases above, and AUD-EXIT-007's deeper pull.
- Fork tests (not run here) with V3 constant-quote mocks still pass by construction: the ratio is reference / held. test/fork/antiRugDetector.fork.test.ts V3 modes expect 'unsafe' with a non-allowlisted owner, which is unchanged.
