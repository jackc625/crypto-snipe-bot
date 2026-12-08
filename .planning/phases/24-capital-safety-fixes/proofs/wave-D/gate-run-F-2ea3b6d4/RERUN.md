# Gate run F (24-31 close-out): result and re-run of the three failing files

Gate run F ran `gate/wave-gate.sh D` at 2ea3b6d4, after the last 24-31 behaviour commit (7730c155), by the orchestrator. GATE-RESULT.json records verdict fail, for one reason only: the full railed suite had 2582 of 2585 tests passing in 466 files. Every other step exited 0:

- tsc on the three tsconfigs
- check-recordings-compared, both mock gates and the signing census (0 problems)
- red-proof-conversions --check-manifest
- check-commit-taxonomy
- check.ts --stage triage and --stage phase24 --through-wave D (both RESULT PASS fail=0)
- src, scripts and dashboard clean

verify-prod-untouched reported data/ untouched, manifest equal and the ledger ok.

The three failures were tests, not code:

| File | Failure | Cause | Fix (1d89ecfb) |
|---|---|---|---|
| test/realpath/triage/AUD-API-004.test.ts, "budget covers the miss confirmation" | expected 100 >= 45000 | it asserted the no-double-sell guard's 45 s second confirm window, which D-625 removed (AUD-EXIT-050, 1d8fa40d, plan 24-31 slice 3) | assert the fallback goes out within one confirm window of the miss and inside the job budget |
| test/realpath/triage/AUD-ANTIRUG-038.test.ts | expected 217000 > 300000 (the premise: the long attempt outlasts the 25-block retry window) | the long attempt was two 200 s confirm windows, one of them the guard's that D-625 removed | one 320 s confirm window; fixedBug claim and correct values unchanged |
| test/realpath/triage/AUD-EXIT-051.test.ts | 300 s real-time test timeout | about 170 s alone, over 300 s under the full suite's load; it passed alone at 2ea3b6d4 | 600 s timeout, as the other long real-path cases; no assertion changed |

Re-run after 1d89ecfb, on Node 22.16.0: `vitest run --project realpath` over the three files gave 3 files, 22 tests, 22 passed, 0 failed, 0 unhandled (174 s), and `tsc --noEmit -p tsconfig.json` exited 0. check-commit-taxonomy gave RESULT PASS and check-realpath-mocks 0 violations.

1d89ecfb changes only these three test files. Nothing under src/, scripts/ or dashboard/ changed after 2ea3b6d4, so the other 463 files' results at 2ea3b6d4 stand (vitest-per-file.json).
