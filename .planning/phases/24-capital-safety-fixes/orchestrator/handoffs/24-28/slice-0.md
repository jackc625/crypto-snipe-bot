# 24-28 slice 0 hand-off (operator ruling D-499: the commit checker change, before Task 1)

Executor: sequential, main working tree, Node 22.16.0. Base 4444567d. Not the plan's last slice: no SUMMARY.

## Commits (4444567d..)

- 8e985e05 test(24-28): self-test cases for ratifying a behavior commit that cites no ID
- 17527775 chore(24-28): the commit taxonomy check accepts a ratified behavior commit that cites no ID
- 5d8be6e9 behavior(24-28): ratify 53de0b6b's poll re-arm hardening for AUD-EXIT-033 (empty commit; `Ratifies: 53de0b6b965bc736dbb75b5df3c6546529ee643e`, `Pinned-by: test/unit/exitEngineSell.test.ts`, no `Fixes:`)
- 16d98ba5 docs(24-28): register AUD-TESTI-039 (S4, see below)
- this hand-off, docs(24-28)

## What changed (scripts/check-commit-taxonomy.ts)

- An exact `Ratifies: <40 lower-case hex>` line on a later non-merge behavior: commit now also withdraws a judged ancestor's `behavior-without-id` violation, when the ratifier cites at least one ID whose register record is in both commits' own trees. The ratifier's IDs are looked up in the ratified commit's tree through the existing `git cat-file --batch-check` call (no new spawn site).
- Unchanged: protected-change-not-behavior keeps the shared-ID rule; behavior-unknown-id and ratification-invalid cannot be ratified; unknown, later, non-ancestor, repeat, misplaced and malformed lines stay ratification-invalid; a rejected ratification keeps the original; accepted ones print RATIFIED with the IDs. Withdrawal is now keyed by (sha, code) of the violation the ratification accepted.
- The nothing-to-ratify reason now reads "has no protected-change-not-behavior or behavior-without-id violation to ratify". Header comment, the Ratification interface docs and the ratification block comment cite plan 24-28 / D-499.
- Five new self-test cases (listed in test/unit/commitTaxonomyGate.test.ts): D-499-ratify-a-behavior-commit-citing-no-id-passes; D-499-ratify-a-behavior-commit-citing-no-id-by-an-id-registered-after-it-fails; D-499-a-ratifier-citing-no-id-or-an-unregistered-id-is-invalid; D-499-an-unknown-id-or-an-invalid-ratification-cannot-be-ratified; D-499-one-ratifier-clears-both-kinds-and-a-repeat-is-invalid. RED before the change: SELF-TEST FAIL 4 of 44 (the no-ID/unregistered-ID case already failed closed, as it must). After: SELF-TEST PASS 44 of 44.

## Results

- `scripts/check-commit-taxonomy.ts` on the real history: exit 0, 0 violations, RESULT PASS; prints `RATIFIED c2e0e19aaeb6 by behavior: commit 4fd260b8a5ec (AUD-ANTIRUG-003)` and `RATIFIED 53de0b6b965b by behavior: commit 5d8be6e97dbd (AUD-EXIT-033)`; 1171 commits judged.
- test/unit/commitTaxonomyGate.test.ts: 1 file, 1 test, 0 failed, 0 unhandled. test/realpath/triage/AUD-SCRIPTS-015.test.ts: 1 file, 1 test, 0 failed, 0 unhandled. Nothing else greps the checker's messages (git grep).
- check.ts --stage triage: RESULT PASS fail=0 pending=0 warn=0 (before and after the registration).
- tsc --noEmit on tsconfig.json, tsconfig.bot.json, dashboard/tsconfig.json: all exit 0.
- unit+integration once (D-260): 165 files, 1515 tests, 1513 passed, **2 failed**, 0 unhandled. Both failures are test/integration/pauseCli.test.ts "scripts/pause.ts|resume.ts no longer hardcodes the 'http://localhost:3000' default". Cause found: Docker Desktop (com.docker.backend.exe, PID 9744) listens on 127.0.0.1:8080 on this machine; the test needs that port free and does not reserve it, so the CLIs reached Docker, got HTTP 400 on login and exited 1 instead of 2. Reproduced with the file alone (15/17). This slice changed no file the test uses. Registered as AUD-TESTI-039.

## For the next slice (24-28 slice 1, Tasks 1-2)

- Every unit+integration run on this machine will show these same 2 pauseCli failures while Docker Desktop holds 127.0.0.1:8080. Either the operator quits Docker Desktop before the run, or AUD-TESTI-039 is fixed first (a small test-only change, recommendation in its file). The orchestrator decides; until then count exactly these 2 as the known cause and nothing else.
- Operator note (not a separate finding, in AUD-TESTI-039's rationale): with Docker holding 127.0.0.1:8080, the bot's API server cannot bind its default port and the pause/resume CLIs would send their login, with DASHBOARD_API_KEY, to Docker. Setting DASHBOARD_PORT (or DASHBOARD_URL) to a free port avoids both. I did not read .env, so I do not know whether it already does.
- check:commits is green again; run it after every behavior commit as before.

## Findings

- Fixed: none (D-499 is a gate change; AUD-EXIT-033's triage untouched, it was already fixed).
- New: AUD-TESTI-039, S4, capital none, status confirmed, owner Phase 29, C19 x test sweep row added (sweep/contrib-PHASE24.json). AUDIT-FINDINGS.md not re-rendered (card: one finding JSON; the sweep row was added because AC-34 wants every finding in its sweep cell, as in the 191c3b03 precedent).

## Decisions and deviations

- D-500: 53de0b6b's src/exitEngine.ts change belongs to AUD-EXIT-033: its new rearmPollOrAlert JSDoc names "Plan 24-27 Task 3 (AUD-EXIT-033, CR-08)" and it rewires exactly the two re-arm sites the finding names (the lock-refused full sell, the partial sell's finally); AUD-EXIT-033.json is in 53de0b6b's tree. Ratified under AUD-EXIT-033.
- D-501: the withdrawal of a ratified violation is keyed by (sha, violation code) instead of "protected-change-not-behavior on a ratified sha", so a ratification withdraws only the one violation kind it accepted. Same outcome on every history (the two ratifiable kinds cannot both sit on one commit), stated precisely.
- D-502: the Ratification record keeps its shape {sha, by, ids}; for a behavior-without-id ratification `ids` are the ratifier's IDs that are in both trees. RATIFIED line format unchanged.
- D-503: self-test case (c) already passed before the change (it fails closed today); kept as a guard that the extension does not open it. RED evidence is the other four.
- D-504: AUD-TESTI-039 registered (S4, owner 29) instead of fixing it in this slice: out of the slice's scope, test-only, no money path. Flagged above because it affects every later D-260 run on this machine.
- D-505: the root-pin guard was saved as a scratch script (same checks, comments trimmed, plus a protected-branch check) and run before the first edit and before every commit.

## New and converted test files

- New self-test cases in scripts/check-commit-taxonomy.ts (5), listed in test/unit/commitTaxonomyGate.test.ts. No knownBug/fixedBug conversions.
