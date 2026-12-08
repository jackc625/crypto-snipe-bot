# 24-29 slice 2 hand-off (register placement done; gate run D PASSED; final R9 and R10 rehearsal pass; Task 2 checkpoint returned)

Executor: sequential, main working tree, Node 22.16.0. Base 0e956fe4 (the orchestrator's slice 2 notes). The bot was never started; no .env read; data/ never opened (every verify-prod-untouched verdict: untouched).

## Commits (0e956fe4..)

- 34705826 docs(24-29): place 24-28's eight findings in the Phase 24 register: od_ref, wave D additions row and card findings entry for each
- 5a5ab2dd docs(24-29): AUD-TESTI-044 fixed by 34705826 (the eight 24-28 findings placed; check.ts --stage phase24 through D now passes, fail=0)
- b50f98af docs(24-29): final R9, schema 7 -> 18 on a copy of the baseline backup: result pass, pre_user_version 7, verify-prod-untouched verdict untouched
- de8db5e3 docs(24-29): R10 rehearsal on a schema-7 copy at the final code: result pass, ... data/ untouched
- 9a083b83 docs(24-29): register AUD-DB-041 (S4, capital none): npm run preflight passes a Base or Arbitrum configuration that the boot refuses (D-258) ...; owner Phase 29
- this hand-off: docs(24-29)

## Placements (register data only; the 3898f760 pattern: od_ref, wave D additions row, card findings entry)

| ID | Card | Ruling | Severity |
|----|------|--------|----------|
| AUD-API-032 | OD-65 | D-48 | S3 |
| AUD-API-033 | OD-58 | D-21 | S3 |
| AUD-DASH-028 | OD-50 | D-43 | S4 |
| AUD-TESTI-039 | OD-75 | D-120 | S4 |
| AUD-TESTI-040 | OD-75 | D-120 | S4 |
| AUD-TESTI-041 | OD-75 | D-120 | S4 |
| AUD-TESTI-042 | OD-75 | D-120 | S4 |
| AUD-TESTI-043 | OD-75 | D-120 | S4 |

AUD-TESTI-044: status fixed, `fixed_by` 3470582652e3aebffb3f3f2620d0eef5d27f28af, `red_proof` (phase24 fail=12 at 121303cb, then fail=0 after the placement), plus one evidence entry and a "Done" recommendation. No additions row: no fixedBug call cites it, so phase24 does not need one (phase24 passed with it in this form before the gate, and again in the gate).

Before the gate: `check.ts --stage triage` RESULT PASS stage=triage fail=0 pending=0 warn=0; `check.ts --stage phase24 --through-wave D` RESULT PASS stage=phase24 through=D fail=0 pending=0 warn=0 (run after the placement, and again with AUD-TESTI-044 recorded).

## Findings

- Fixed: AUD-TESTI-044 (by the placement 34705826). No code, test or gate tool changed.
- New: AUD-DB-041 (S4, capital none, owner Phase 29, my grade): `npm run preflight` reports pass with base or arbitrum in ENABLED_CHAINS (checkMevHealth passes passthrough, src/preflight.ts:569-578), while src/bot.ts:3697 assertNoPassthroughChains refuses that boot (24-27, D-258); the preflight never calls it. Fail-safe (nothing trades), but the no-trade check misleads. The operator's R10 config enables eth only. Triage RESULT PASS after it.

## Gate run D (HEAD 5a5ab2dd; out $TEMP/gate-24-29, log $TEMP/gate-24-29.log; nothing else of mine running; slice 1's out folder and log moved to $TEMP/gate-24-29-s1*)

```
node v22.16.0  HEAD 5a5ab2dd  wave D  out /tmp/gate-24-29
  ok   tsc tsconfig.json
  ok   tsc tsconfig.bot.json
  ok   tsc dashboard/tsconfig.json
  ok   full railed suite
  wall 553s
 Test Files  441 passed (441)
      Tests  2526 passed (2526)
verify-prod-untouched: verdict: untouched | run vpu-20261205T072927-17256-31870a | child exit 0 | manifest: equal | ledger: ok | report: ok (2526 passed, 0 failed, 0 skipped, 0 todo)
  ok   check-recordings-compared --run-log          (RESULT PASS (tracked 158, compared 158))
  ok   check-realpath-mocks                         (87 vi uses checked in 383 files, 0 violations)
  ok   check-vi-mock-paths                          (662 mock calls in 573 files, 0 violations)
  ok   check-signing-census                         (27 signing sites, 0 problems)
  ok   red-proof-conversions --check-manifest       (MANIFEST-OK rows 36 files 11 guards 1)
  ok   check-commit-taxonomy                        (RESULT PASS)
  ok   check.ts --stage triage                      (RESULT PASS stage=triage fail=0 pending=0 warn=0)
  ok   check.ts --stage phase24 --through-wave D    (RESULT PASS stage=phase24 through=D fail=0 pending=0 warn=0)
  ok   clean
write-gate-result: wrote ...\gate-24-29\GATE-RESULT.json wave D head 5a5ab2d verdict pass tests 2526/2526 ledger vpu-20261205T072927-17256-31870a
GATE_FAIL=0
```

Per project (vitest.json): unit 129 files 1231 tests, integration 36 files 284 tests, realpath 276 files 1011 tests; 0 failed; unhandledErrors 0, success true. The 14 log lines with "unhandled" are test names (same count as slice 1's run).

## Final R9 (b50f98af; Task 1's second automated line exactly; log $TEMP/r9-24-29.log)

```
R9 PASS schema 7 -> 18 (expect 18); tables 12, rows equal true, risk facts equal false, kill switch unchanged true, second migration unchanged true, older build refused; trades rows with no dex_name 0 (0 still held); open positions 0; work folder removed true
verify-prod-untouched: verdict: untouched | run vpu-20261205T074753-3552-48599a | child exit 0 | manifest: equal | ledger: not required
```
Record check: result "pass", pre_user_version 7 (exit 0). "risk facts equal false" is by design: `changed_on_purpose_by` [9,10,11] (steps 9-11 move failed buys to pending, convert to wei, link sells to buys); the pre/post hashes equal r9/schema-v18.json and 24-21's r9/final-7-to-current.json.

## R10 rehearsal (de8db5e3; r9/24-29-preflight-rehearsal.json; the 24-21 Task 4 command; log $TEMP/r10reh-24-29.log)

```
REHEARSAL PASS copy at schema 7 (this build 18); 'mainnet' rows 0; preflight exit 1; pending notes 1; copy unchanged true; secret values seen 0; work folder removed true
  NOTE schema upgrade pending: 7 → 18; run npm run db:upgrade (it takes a fresh backup first) before starting the bot
verify-prod-untouched: verdict: untouched | run vpu-20261205T074815-12400-0d05e2 | child exit 0 | manifest: equal | ledger: not required
```
For the R10 record's `rehearsal` block: report r9/24-29-preflight-rehearsal.json, result pass, userVersion 7, legacy_mainnet_rows 0, copyUnchanged true, secretValuesSeen 0, preflightExit 1, pending_notes ["schema upgrade pending: 7 → 18; run npm run db:upgrade (it takes a fresh backup first) before starting the bot"]. preflightExit 1 has the same cause as 24-21 (24-R10-PREFLIGHT.json rehearsal.preflightExit_cause): the railed child has no network, so the chain checks cannot pass. The tool itself fails the run on a settings-stage stop ("Preflight stopped before the checks") and on a missing db-schema NOTE, which preflight prints after the settings stage; neither happened.

## Task 2 checkpoint (as returned)

See the "CHECKPOINT REACHED" block in the executor's return; it is copied here verbatim:

---
**Type:** human-action. **Gate:** blocking. **Plan:** 24-29. **Progress:** Task 1 done; Task 2 waiting for your run.

**Before you run it, check your .env for these settings** (each one now stops the bot from starting if it is wrong):
1. WATCHDOG_BUDGET_MS: at least 50000, and at least MEV_CONFIRM_WINDOW_MS + RPC_TIMEOUT_MS (default 60000 = 45000 + 15000). Preflight checks this.
2. NONCE_LOCK_PRIORITY_WAIT_MS: at least 120000 (default 150000). Preflight checks this.
3. NONCE_LOCK_WAIT_MS: at least 400000 (default 450000). Preflight checks this.
4. MEV_BUY_TARGET_BLOCKS: 1 to 8. A value outside that range is refused now; it used to be quietly clamped. Preflight checks this.
5. STALE_WARN_SEC must not be larger than STALE_ERROR_SEC (defaults 120 and 600). Preflight checks this.
6. ETH_ANTIRUG_LP_REMOVAL_PCT (and the BSC_ form if set): at most 99. Preflight checks this.
7. MEV_SELL_ANTIRUG_SLIPPAGE_PCT: at least 0.01 (default 15). Preflight checks this.
8. ENABLED_CHAINS must not include base or arbitrum: the bot refuses to start on them (D-258). Preflight does NOT check this: it would say pass and the bot would still refuse. I registered that gap as AUD-DB-041 (Phase 29). Your last run had eth only, which is fine.
9. DASHBOARD_PORT: Docker Desktop holds 127.0.0.1:8080, which is the dashboard's default port. Set DASHBOARD_PORT to a free port, or quit Docker Desktop before a live start. Otherwise the dashboard cannot open its port, and the pause and resume tools would send their login, API key included, to Docker. Preflight checks only that the number is a valid port, not that it is free.

**The line** (one line, Git Bash):
```
export PATH="/c/Users/jackc/AppData/Local/nvm/v22.16.0:$PATH" && cd /c/Users/jackc/WebstormProjects/crypto-snipe-bot && node node_modules/ts-node/dist/bin.js scripts/backup-state.ts --source . --dest /c/Users/jackc/crypto-snipe-bot-backups && node node_modules/ts-node/dist/bin.js scripts/verify-prod-untouched.ts --manifest "C:/Users/jackc/crypto-snipe-bot-backups/2026-11-14/MANIFEST.json" -- npm run preflight
```

**What it does:** it first makes a fresh, verified backup of data/ and your settings into C:\Users\jackc\crypto-snipe-bot-backups\<today>. Then it runs `npm run preflight`, the no-trade check. Preflight reads your real .env, checks every setting, then checks each enabled chain (RPC, wallet balance, relay health, honeypot checker, anti-rug gate). It reads the database only through a copy. It sends no transaction and does not start the bot. The wrapper then checks that every data/ file still matches the 2026-11-14 baseline. No secret value is printed: secret settings show only "set" or "unset".

**What pass looks like:** a "BACKUP OK" line; "--- SETTINGS ---" with no FAIL setting line; every enabled chain's checks PASS; "Preflight passed: N checks across ..."; and a final line "verify-prod-untouched: verdict: untouched | ... | child exit 0 | manifest: equal". You will also see "NOTE db-schema: schema upgrade pending: 7 -> 18; run npm run db:upgrade ...". That is expected, not a failure: the live database is still at schema 7, and the upgrade is a separate step after Phase 24 closes.

**Paste back:** the BACKUP OK line and the last lines from "--- SETTINGS ---" down to the verdict line (they hold no secrets). If something fails, paste the FAIL line, which names the setting or check.

**For your information, no answer needed (D-385):** one kill test in 24-25 checks a slightly different situation than its plan described. The plan expected the bot, after being killed mid-trade and restarted, to find one position still open and watched. At that kill point the position had in fact already been sold before the kill. So the test checks the right outcome for that moment: one buy row and its linked sell row, nothing left open, the loss counted, and no second buy of the same token. That is how 24-10 designed it. Nothing is wrong with the code; only the plan's wording was off.

**Already answered, not asked again:** D-569 (UUPS refusal kept), D-570 (deliberate buy may still go public after a BSC cancel), D-571 (API-SURFACE.md may be regenerated).

**Resume signal:** type "preflight passed" with the last lines, or paste the failing key.
---

## Decisions

- D-576: AUD-API-032 is placed under OD-65 with ruling D-48, not "D-06" as the notes named. AUD-API-022's own additions row cites D-48, and OD-65's ruling_ids are D-48 and D-58. Check.ts rule 8 would refuse D-06 on that card.
- D-577: AUD-TESTI-039 to -043 are placed under OD-75 / D-120, not OD-14 / D-59. AUD-TESTI-038 fit OD-14 because it concerned the post-fix fork replay that D-59 rests on. 039 to 043 are gate reliability (host port 8080, scan time, test limits, a log-order race) and have nothing to do with private-sell floors. OD-75 is the decided card for the Phase 24 gate and proof tools (D-120).
- D-578: AUD-TESTI-044 is recorded in the `fixed_by` / `red_proof` form (precedent AUD-TESTI-030), not as a set-triage fixed record. The D-120 fixed form needs a test( commit citing the ID and a "Fixes:" behavior commit, and this fix is register data with no test (the notes forbid a test here). It gets no additions row: phase24 passes without one.
- D-579: one placement commit for all eight IDs (one bookkeeping step, the same shape for each), then a separate commit for AUD-TESTI-044 so its `fixed_by` can name the placement commit.
- D-580: slice 1's gate output folder and log were moved aside ($TEMP/gate-24-29-s1, $TEMP/gate-24-29-s1.log) before Task 1's unchanged command, so no stale step file could be read.
- D-581: AUD-DB-041 registered S4, capital none, owner Phase 29. It is a fail-safe mismatch, so no stop.
- D-582: "risk facts equal false" in the R9 was diagnosed as by design (changed_on_purpose_by [9,10,11]; hashes equal the earlier R9 records) before I called the R9 passed.
- D-583: rehearsal preflightExit 1 was accepted after checking. The tool's own checks rule out a settings-stage stop, and the cause is the same as 24-21's recorded one (no network in the railed child).
- D-584: the rehearsal report is committed as r9/24-29-preflight-rehearsal.json (24-21 precedent: r9/final-preflight-rehearsal.json, be06234b).

## Deviations

- None from the slice notes except D-576 (the ruling ID the notes named does not exist on that card) and D-577 (the TESTI card choice the notes allowed, with its reason).

## Test files

- New: none. Converted: none. Tests run: only the gate's full railed suite (441 files, 2526 tests, 0 failed, 0 unhandled).

## For slice 3 (record the operator's R10 run, Task 3, the SUMMARY)

- Write 24-R10-PREFLIGHT-GAPS.json in 24-R10-PREFLIGHT.json's shape. Use the rehearsal block above, the line above as `command`, prepared_at_head 9a083b83 (or this hand-off's commit), and the operator's pasted lines for `operator_run` / `data_check`. Status "pass" only if preflight exits 0, every enabled chain passes, and the verdict is untouched. Then commit it as docs(24-29) (Task 2's verify: status === 'pass').
- Task 3 documents: count AUD-TESTI-044 (S4, fixed by 34705826, register data) and AUD-DB-041 (S4, new, owner Phase 29, open) among this round's register changes, with slice 1's AUD-ANTIRUG-007 (duplicate of 035) and AUD-BUY-037 (note). AUD-DB-041 belongs in the ROADMAP Phase 29 carried items.
- Gate evidence for the SUMMARY and SEAL-24b is the passing run above (HEAD 5a5ab2dd, ledger vpu-20261205T072927-17256-31870a, GATE-RESULT.json at $TEMP/gate-24-29/GATE-RESULT.json, not committed, as in slice 1). R9: b50f98af. Rehearsal: de8db5e3.
- STATE.md note for Task 3: the live `npm run db:upgrade` would take schema 7 to 18 (the final R9 proves it on a baseline copy).
- No background run of mine is left going. Nothing is staged. The operator's uncommitted .planning/config.json, .planning/state.json and .planning/intel/API-SURFACE.md are untouched (D-571 allows Task 3 to regenerate API-SURFACE.md).
