# 24-21 slice 2 hand-off (Tasks 6-8; stopped inside Task 8 at an operator ruling)

Executor: a fresh agent that wrote no Phase 24 fix and changed no src/, scripts/, test/ or dashboard/ file.

## Result

- Task 6: done. The operator ran R10 once. Its verdict line reads `verdict: untouched | run vpu-20261120T153434-13504-790074 | child exit 0 | manifest: equal | ledger: not required`, and no DATA CHANGED or MANIFEST MISMATCH line was printed. `data_check.result` is `unchanged`. I also checked the pre-run backup myself, read-only: the sha256 of the 2026-11-20 MANIFEST.json and of the archive match the pasted values, and all 17 MANIFEST entries equal the 2026-11-14 baseline (sha256, size and mtime). The Task 6 verify passed, and no `r10-compare-*` folder exists.
- Task 7: skipped. data/ was unchanged, so no recovery decision was needed.
- Task 8, R10 record: done. `24-R10-PREFLIGHT.json` has status `pass`. It records the operator run (backup line, settings stage, per-chain lines, the pending-upgrade note, the wrapper verdict), the SETTING lines, the operator's answer for each of the 11 confirm keys, TELEGRAM_ALLOW_MODE=both, the removal of MEV_MAX_PRIORITY_FEE_GWEI, and the STOP_LOSS_PCT change from 0.3 to 25 made after the run. The R10 half of the Task 8 verify passes: status, data check, and no URL, bot token or 32-byte hex in the record.
- Task 8, seal: BLOCKED. `seal-verify.ts --phase-scan --sealed 007fc32f --start bd35d879` (SEAL-23b's sealed_sha) covered 650 commits. It found 7208 hits: 7176 public-address and **32 non-public**. It exited 1. SEAL-24 requires 0 non-public hits. A hit can be labelled reviewed-inert only by an escalation record that carries the operator's own answer and lists each exact location (the ESC-SECRET-03 precedent, Phase 23). So the seal needs an operator ruling. I did not commit the scan record. A copy is outside the repo at `C:/Users/jackc/AppData/Local/Temp/claude/6e5f7d5f059d8da4/5878b06e-31f5-47cf-a89e-af8247712e77/scratchpad/phase-scan-24-at-007fc32f.json`.
- `check.ts --stage phase24` at 007fc32f: `RESULT PASS stage=phase24 through=D fail=0 pending=0 warn=0` (exit 0, no other lines, about 15 min). I re-ran it because AUDIT-FINDINGS.md was re-rendered after slice 1's run.

## The 32 hits: my diagnosis (I read each line at its commit; values are masked here)

1. generic-api-key, 2 hits: `.planning/intel/.last-refresh.json:4:6` @3b7f30c1 and @4c487899. A sha256 file digest beside the key `"api-map.json"`.
2. generic-api-key, 6 hits: proof records `proofs/wave-A/AUD-API-008.json:17:31` @4d19de6d, `wave-B/AUD-API-001.json:26:31` @7ab569e2, `AUD-API-003.json:20:31` @8f701e21, `AUD-API-016.json:21:31` @23f6b797, `AUD-API-017.json:23:31` @6ced5d11, `pinned-1e786ef.json:12:29` @da43916b. Each is the sha256 of a test file, the value beside its file name.
3. generic-api-key, 4 hits: `proofs/wave-A/RERUN.md:30:32` @e8cc1a7e and `wave-B/RERUN.md:15:32, 17:32, 18:32` @94e7de2b. Each is `PROOF VALID AUD-API-0xx provedAt <40-hex commit sha>`.
4. generic-api-key, 2 hits: `test/realpath/triage/fixtures/hostHeaderCrash.ts:58:110` @dc5b264e and `:99:28` @4c487899. This is the RFC 6455 sample WebSocket nonce. ESC-SECRET-03 already ruled it inert, but only at 3a449f5 line 99, so the moved copies block again.
5. generic-api-key, 2 hits: `test/unit/forkResultsExtract.test.ts:24:7, 59:15` @63fdf84e. A made-up 21-character mixed-case test key (an alphabet run).
6. generic-credential-uri, 15 hits: placeholder URLs with the user name `user` and passwords SENTINELPASS, SENTINELKEY123, SELFTESTPASS or SENTPASS99, on the hosts `rpc.example.test`, `127.0.0.1:9` or `host`. They are in plan files `24-04-PLAN.md:173:45, 206:159, 209:324` @34dd5f86 and `:260:388` @2139b680, `24-11-PLAN.md:130:45, 163:203, 166:324` @e934146d, `24-14-PLAN.md:119:443` @34dd5f86, and `24-42-PLAN.md:85:367` @51f0dd17 and @e934146d. They are also in `scripts/fork-results-extract.ts:174:22` @a698d6c0, `test/unit/forkResultsExtract.test.ts:65:22` @63fdf84e, `test/unit/rails/fixtures/verifyProdRedactChild.ts:29:23`, `test/unit/rails/verifyProdRedact.test.ts:21:23` and `test/unit/redactForkUrl.test.ts:10:15` (the last three @c3c66e5b).
7. generic-credential-uri, 1 hit: `test/realpath/recordingsGuard.test.ts:212:80` @4c487899: a honeypot.is placeholder URL with the user name "user" and the password "pass". ESC-SECRET-03 already ruled this inert, but at babd7e4 line 421.

None of the 32 grants access to anything. No real key, password or token is among them. The full commit shas for each location are in the scratchpad scan copy.

## What the next slice needs (continuation after the operator rules)

If the operator rules "not secrets" (option 1):
1. Write `.planning/audit/escalations/ESC-SECRET-04.json` in the ESC-SECRET-03 shape. Put the operator's answer verbatim in `operator_response`, and list all 32 exact locations under `resolution.reviewed_hits` (rule_id, file, 40-hex commit, line, column, why).
2. Add the same 32 entries to `REVIEWED_HITS` in `.planning/audit/tools/seal-verify.ts`, each citing ESC-SECRET-04. Commit both as docs(24-21).
3. Re-run `check.ts --stage phase24` at that commit, then `--phase-scan --sealed <that HEAD> --start bd35d87909b942eb8bb015005ef59350d833ae50 --phase-name 24-capital-safety-fixes --plan-id 24-21 --requirement "D-19 successor seal at the Phase 24 close (CAP-17, R10); T-24-12105" --raw-dir <scratch> --out .planning/audit/inputs/phase-scan-24.json`. `--requirement` is required: the first attempt without it was refused with exit 2. Expect non-public 0 and reviewed-inert 32.
4. Write SEAL-24.json in the SEAL-23b shape. Use `previous_seal: .planning/audit/SEAL-23b.json`, `previous_sealed_sha` bd35d879..., and `scan_start_sha` = `phase_start_sha` = bd35d879.... Compute `changed_since_previous` the way `changedPaths` does: `git diff --no-renames --name-only P..S` plus `git log --format= --name-only --no-renames --diff-merges=combined P..S`, filtered to `.planning/audit/`, then sorted. At 007fc32f that gave 228 paths, and the ESC-SECRET-04 commit adds more. `render_sha256` is the sha256 of `git cat-file -p S:.planning/audit/AUDIT-FINDINGS.md` and of OPERATOR-DECISIONS.md. `exempt_paths` lists SEAL-24.json and inputs/phase-scan-24.json. Commit the seal and the scan record together (the record must be added once, after sealed_sha). Then run `seal-verify.ts --seal .planning/audit/SEAL-24.json`, which must print SEAL VALID.
5. Write the SUMMARY, update ROADMAP for 24-21 (`roadmap update-plan-progress 24`; do not mark the phase complete), and update the STATE.md position and session. The STATE Operating Notes are already updated: TELEGRAM_ALLOW_MODE=both, the ETH ceilings 20/50, STOP_LOSS_PCT 25, BSC/Base/Arb still to confirm, schema 7 with the db:upgrade line, and the bot stays OFF.

## Commits

- 007fc32f docs(24-21): R10 data check
- 5aa27754 docs(24-21): R10 operator preflight recorded (status pass)
- (this file and STATE.md) docs(24-21): slice 2 hand-off

## Findings fixed

None. This plan lands no fix (D-56). No new bug was found. The 32 scan hits are diagnosed inert and are not registered as findings: their ruling goes in an escalation record, as with ESC-SECRET-03.

## Tests run

None. This slice changed no code and ran no tests. It ran the register check (`check.ts --stage phase24`: PASS, fail 0, pending 0) and the seal scan (32 non-public hits, so it exited 1).

## New and converted test files

None.

## Decisions

- D-238: I recorded the operator's settings answers from the orchestrator's relay in the slice notes, with that relay named as the source. The operator's pasted lines did not reach me directly.
- D-239: I checked the pre-run backup's MANIFEST against the 2026-11-14 baseline myself (17/17 equal), reading only the two MANIFEST.json files. This adds independent evidence to the wrapper verdict. data/ was not opened.
- D-240: Task 8's single commit became two. The R10 record is committed now (5aa27754), and the seal follows after the ruling. The R10 record is outside `.planning/audit/`, so it does not affect the seal.
- D-241: I did not commit the 007fc32f scan record. Its sealed_sha will be superseded by the ruling commit, so a fresh scan is required anyway.
- D-242: The STATE.md Operating Notes were updated now with the final R10 facts. The position and status show the seal ruling as open. ROADMAP was not touched, and no SUMMARY was written, because the plan is not complete.
- D-243: I did not offer a scanner-config allowlist as a real option. Four of the hit classes are 64-hex values, and a rule that treats 64-hex strings as public would also hide a leaked private key.

## Deviations

- [Rule 3] The first `--phase-scan` attempt was refused with exit 2 because `--requirement` was missing. I re-ran it with the requirement, so the cause was known and fixed.
- [Rule 3] The record's backup_line was first written with its Windows backslashes stripped by shell quoting. I repaired it with a computed backslash before the commit, and the committed text matches the paste.
- Task 8 is incomplete: SEAL-24 is blocked on the operator ruling above.
