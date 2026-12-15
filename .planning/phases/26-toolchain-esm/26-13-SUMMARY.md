---
phase: 26-toolchain-esm
plan: 13
subsystem: operator-runbook
tags: [ctrl-c, sigint, two-stage-shutdown, npm, windows, git-bash, powershell, docs]

requires:
  - phase: 26-toolchain-esm
    provides: "src/twoStageShutdown.ts (the two-stage handler moved out of src/bot.ts), the import smoke (26-11), and the npm start text written by 26-09"
  - phase: 26-toolchain-esm
    provides: "26-14's conditional D-06/D-07 notes in 26-SPEC (R9, R10, AC-45, AC-46, AC-48, AC-51)"
provides:
  - "test/realpath/operator/ctrlCEntry.ts and npm script ctrlc:proof: the real two-stage handler with no bot or trading import"
  - "The operator's Ctrl+C proof (2026-12-15): npm fails D-06 in Git Bash; direct node passes in Git Bash and PowerShell; D-07 applies"
  - "Start, deliberate-buy and stop commands in README, DEVELOPMENT, GETTING-STARTED, going-live, anti-rug-rollout and STATE: Node 26 node.exe by full path, one line per shell; stop = one Ctrl+C, wait for the prompt"
  - "One outcome line under each D-07 note in 26-SPEC"
affects: [26-verification, 32, phase-32-live-proof, operator-runbook]

actuals:
  tokens: 12700
  tasks: 3
  commits: 7
plan_head_before: 072c9ccac8c46f2e3f88ee9e8277ab8ac1a3a9d1
plan_head_after: 8d9237a534cf7c91691f3e599dbdf27d1b8dd895

tech-stack:
  added: []
  patterns:
    - "Operator start command is node.exe by full path with a cd to the repo root, one line per shell; npm stays only for npm run tools"
    - "A stop instruction states what a returned prompt means (the bot has exited) and warns that a second Ctrl+C skips the graceful stage"

key-files:
  created:
    - test/realpath/operator/ctrlCEntry.ts
  modified:
    - package.json
    - README.md
    - docs/DEVELOPMENT.md
    - docs/GETTING-STARTED.md
    - docs/operations/going-live.md
    - docs/operations/anti-rug-rollout.md
    - .planning/STATE.md
    - .planning/phases/26-toolchain-esm/26-SPEC.md

key-decisions:
  - "D-07 applies (Ctrl+C proof, 2026-12-15): under npm in Git Bash the prompt returned before the bot exited (D-06 fail); direct node passed in Git Bash and PowerShell; the documented start and deliberate-buy command in both shells is Node 26's node.exe by full path on src/main.ts, and npm start is not used for real runs (package.json keeps start)"
  - "D-08 (winpty) not needed: direct node passed in Git Bash"
  - "Stop instruction everywhere: press Ctrl+C once and wait for the prompt; a returned prompt means the bot has exited; STATE's interim force-kill note is gone"
  - "scripts/deliberate-buy.ts is no longer presented as an equivalent command: its own single-Ctrl+C stop was not part of the proof, so the docs name the direct-node line and describe the launcher as unproven for stop"

patterns-established:
  - "Runbook start lines: Git Bash `cd /c/Users/jackc/WebstormProjects/crypto-snipe-bot && C:/Users/jackc/AppData/Local/nvm/v26.15.0/node.exe src/main.ts`; PowerShell `cd C:\\Users\\jackc\\WebstormProjects\\crypto-snipe-bot; & \"C:\\Users\\jackc\\AppData\\Local\\nvm\\v26.15.0\\node.exe\" src/main.ts`"

requirements-completed: [TOOL-06, TOOL-07]

coverage:
  - id: D1
    description: "Ctrl+C entry installs the real two-stage handler with only src/twoStageShutdown.ts and node:fs imported, inert on import, started by npm run ctrlc:proof (AC-45)"
    requirement: TOOL-06
    verification:
      - kind: integration
        ref: "npm run check:smoke (PASS test/realpath/operator/ctrlCEntry.ts, 37 of 37)"
        status: pass
    human_judgment: false
  - id: D2
    description: "One Ctrl+C gives exactly one stage-1 line, no force-exit, the prompt after exit and no leftover process, in Git Bash and PowerShell under the documented command (AC-46 with D-06)"
    requirement: TOOL-06
    verification:
      - kind: manual_procedural
        ref: "Operator proof 2026-12-15: Git Bash direct node PID 20192 PASS; PowerShell direct node PID 24796 PASS; Git Bash npm PID 2180 FAIL (D-06)"
        status: pass
    human_judgment: true
    rationale: "A real console Ctrl+C cannot be produced by a test; the operator ran it and the orchestrator judged each run against D-06"
  - id: D3
    description: "Start, deliberate-buy and stop commands in the six files name one proven form per shell; npm start is marked not for real runs; STATE's stop note names the single Ctrl+C (AC-48, AC-50, AC-51)"
    requirement: TOOL-07
    verification:
      - kind: other
        ref: "git grep -nE \"npm start|ts-node src/main|node src/main|Ctrl\\+C|ctrl-c|force-kill|taskkill\" -- README.md docs .planning/STATE.md (every npm start left is a do-not-use line or a dated decision entry)"
        status: pass
    human_judgment: true
    rationale: "Whether each rewritten passage reads correctly to the operator is a reading judgment"

duration: 22min
completed: 2026-12-15
status: complete
---

# Phase 26 Plan 13: Ctrl+C Proof and Start Command Summary

**One Ctrl+C is proven to stop the bot cleanly when Node runs it directly, in both Git Bash and PowerShell. Under npm in Git Bash the prompt came back before the bot had exited, so D-07 applies. Every runbook now starts the bot with Node 26's `node.exe` by full path and stops it with one Ctrl+C followed by waiting for the prompt.**

## Performance

- **Duration:** 22 min of wall time (2026-12-15T01:01:30Z to 01:23:02Z). This includes the operator's proof and plan 26-14, which ran in between.
- **Started:** 2026-12-15T01:01:30Z
- **Completed:** 2026-12-15T01:23:02Z
- **Tasks:** 3 (Task 1 tracer, Task 2 operator checkpoint, Task 3 docs)
- **Files modified:** 9 (1 created)

## Accomplishments

- `test/realpath/operator/ctrlCEntry.ts` installs the real two-stage handler (graceMs 8000, logger writing to fd 1, a cleanup that waits 5 s, prints `EXITING` and exits 0). Its only repo import is `src/twoStageShutdown.ts`, it is inert on import, and `npm run ctrlc:proof` starts it the same way `npm start` starts the bot.
- The operator ran the proof (results below). D-07 applies. D-08 is not needed.
- All six files now give the start, deliberate-buy and stop commands as one proven form per shell. Each one also says, in one sentence, why `npm start` is not used for real runs.
- 26-SPEC has one outcome line under each conditional D-07 note: R9, R10, AC-45, AC-46, AC-48 and AC-51.

## Ctrl+C proof results (Task 2, operator, 2026-12-15)

Pass rule (D-06): exactly one "Graceful shutdown begun (two-stage SIGINT)" line, no "Second signal" line, `EXITING` printed before the prompt returns, and no process left afterwards.

| # | Shell | Command | Stage-1 lines | Second-signal line | Prompt returned after EXITING? | Leftover check and output | Result |
|---|-------|---------|---------------|--------------------|-------------------------------|---------------------------|--------|
| 1 | Git Bash | `npm run ctrlc:proof` (PID 2180) | 1 | none | **No**: the prompt returned first, and `EXITING` printed after it | `tasklist //FI "PID eq 2180"` → `INFO: No tasks are running which match the specified criteria.` | **FAIL** (D-06: the prompt returned while the process was still in stage 1) |
| 2 | Git Bash | `C:/Users/jackc/AppData/Local/nvm/v26.15.0/node.exe test/realpath/operator/ctrlCEntry.ts` (PID 20192) | 1 | none | Yes | `tasklist //FI "PID eq 20192"` → no task found | **PASS** |
| 3 | PowerShell | `& "C:\Users\jackc\AppData\Local\nvm\v26.15.0\node.exe" test/realpath/operator/ctrlCEntry.ts` (PID 24796) | 1 | none | Yes (the `PS C:\Users\jackc\WebstormProjects\crypto-snipe-bot>` prompt came back after `EXITING`) | `Get-Process -Id 24796 -ErrorAction SilentlyContinue` → printed nothing | **PASS**. No "Terminate batch job (Y/N)?" question appeared |
| — | PowerShell | `npm run ctrlc:proof` | — | — | — | — | **Not run.** D-07 applies as soon as either shell fails under npm, and it changes the command in both shells, so this run could not change the outcome |

Each run also printed the cleanup line "cleanup started (signal SIGINT); waiting 5 s before exit".

**Outcome:** D-07 applies. Both shells pass under direct node, so D-08 (`winpty`) is not needed.

**Observation (not a finding):** in every run, the dash in the log line showed as `ΓÇö`. That is the UTF-8 em dash (bytes E2 80 94) shown by a console on code page 437. Node wrote the correct bytes, so this affects display only, and this phase did not cause it.

## Task Commits

1. **Task 1 (tracer): the Ctrl+C entry** - `2658dd6d` (test). Checks at the time: `npm run check:smoke` 37 of 37 PASS, `npm run typecheck` exit 0, `npm run check:commits` PASS.
2. **Task 2: operator Ctrl+C proof** - no commit (the results are recorded in this SUMMARY).
3. **Task 3: make the documents match the proof** - `8c150b63` (docs), plus `8d9237a5` (docs) for the SPEC outcome lines.

**Plan metadata:** the SUMMARY commit and the STATE/ROADMAP commit that follow.

The ledger range `072c9cca..8d9237a5` holds 7 commits. Three are this plan's (`2658dd6d`, `8c150b63`, `8d9237a5`). The other four are plan 26-14's, which ran between Task 1 and Task 3 (`59a8c180`, `c8e35b77`, `e972fee0`, and the orchestrator's `4e40cb4e`). The `commits: 7` in the frontmatter is the measured count over that range.

## Files Created/Modified

- `test/realpath/operator/ctrlCEntry.ts`: the operator's Ctrl+C entry (Task 1)
- `package.json`: script `ctrlc:proof` added; `start` unchanged (`node src/main.ts`)
- `README.md`, `docs/DEVELOPMENT.md`, `docs/GETTING-STARTED.md`, `docs/operations/going-live.md`, `docs/operations/anti-rug-rollout.md`, `.planning/STATE.md`: start, deliberate-buy and stop text (listed below)
- `.planning/phases/26-toolchain-esm/26-SPEC.md`: 6 outcome lines added, no other line changed

## Every place changed (Task 3)

The direct-node start lines are:
- Git Bash: `cd /c/Users/jackc/WebstormProjects/crypto-snipe-bot && C:/Users/jackc/AppData/Local/nvm/v26.15.0/node.exe src/main.ts`
- PowerShell: `cd C:\Users\jackc\WebstormProjects\crypto-snipe-bot; & "C:\Users\jackc\AppData\Local\nvm\v26.15.0\node.exe" src/main.ts`

"+ flags" below means the same line with ` --deliberate-buy --chain <chain> --token <0x…> --amount <eth>` added after `src/main.ts`.

| File (section) | Old | New |
|---|---|---|
| README.md, Detection feature list | "Entry point is `npm start` (`node src/main.ts`)" | "Entry point is `src/main.ts`, run directly by Node 26's `node.exe` (see Running the Bot)" |
| README.md, Runtime | "Entry point: `npm start` (`node src/main.ts`)." | "Entry point: `src/main.ts`, run directly by Node 26's `node.exe` …; `npm start` runs the same file but is not used for real runs." |
| README.md, Running the Bot | PATH step per shell, then `npm start` | Both direct-node start lines |
| README.md, Running the Bot | `npm start -- --deliberate-buy …` | Both direct-node lines + flags |
| README.md, Running the Bot | (no stop text) | Stop: one Ctrl+C, wait for the prompt, returned prompt = exited, do not press it again. Then: do not use `npm start` for real runs, with the reason; `package.json` keeps `start`. The PATH step stays, now for `npm run …` commands |
| docs/DEVELOPMENT.md, setup step 5 | `npm start` | Both direct-node start lines, plus the one-Ctrl+C stop |
| docs/DEVELOPMENT.md, Build commands | "`npm start` runs `node src/main.ts`: it takes the lock …" | "`src/main.ts` takes the lock …; `npm start` runs the same `node src/main.ts`, but do not use it for real runs: …reason" |
| docs/GETTING-STARTED.md, First run | `npm start` + "`npm start` runs `node src/main.ts`, the canonical entry point" | Both direct-node start lines, the one-Ctrl+C stop, the do-not-use-npm-start sentence, and "`src/main.ts` is the canonical entry point" |
| docs/operations/going-live.md §8 Go live | "In a terminal where Node 26.15.0 is on the path (§7): `npm start`" | Both direct-node start lines, plus the do-not-use-npm-start sentence (`package.json` keeps `start`) |
| docs/operations/going-live.md §9 Kill switch | "Or `Ctrl+C` the process — the first one starts a graceful shutdown …" | "Or stop the bot: press `Ctrl+C` once in its terminal and wait for the prompt; a returned prompt means the bot has exited. …(8 s, second Ctrl+C exits at once) so do not press it again." |
| docs/operations/going-live.md, Deliberate (manual) buy step 2 | `npm start -- --deliberate-buy …` + "`node scripts/deliberate-buy.ts …` is the same command" | Both direct-node lines + flags; "Do not use `npm start` for it (§8). `scripts/deliberate-buy.ts` is a thin launcher …; its single-Ctrl+C stop was not part of the Phase 26 proof, so use the line above." |
| docs/operations/going-live.md, after the deliberate buy | "a later plain `npm start` can never buy again" | "a later plain start can never buy again" |
| docs/operations/going-live.md, anti-rug live flip, Action 2 | "Restart the bot: `Ctrl+C`, then `npm start`." | "press `Ctrl+C` once and wait for the prompt (the bot has then exited), then start it with the §8 command for your shell." |
| docs/operations/anti-rug-rollout.md §2, step 1 | "Ctrl+C in the bot terminal. … force-exited." | "Press Ctrl+C once … wait for the prompt; a returned prompt means the bot has exited. … Do not press Ctrl+C again: a second one force-exits at once." |
| docs/operations/anti-rug-rollout.md §2, step 3 | `npm start` | The Git Bash line, with the PowerShell line as a comment, and a "Not npm start: …" reason comment |
| docs/operations/anti-rug-rollout.md §3 | "After `npm start` finishes startup" | "After the bot (started as in §2) finishes startup" |
| docs/operations/anti-rug-rollout.md, live flip, step 1 | "Ctrl+C — same as §2." | "Ctrl+C once, then wait for the prompt — same as §2." |
| docs/operations/anti-rug-rollout.md, live flip, step 4 | `npm start` | The Git Bash line, with the PowerShell line as a comment |
| docs/operations/anti-rug-rollout.md, last-resort removal | "# 1. Stop the bot (Ctrl+C)" / "# 3. Restart: npm start" | "(Ctrl+C once, then wait for the prompt)" / "Restart with the §2 start line for your shell (not npm start)" |
| docs/operations/anti-rug-rollout.md, TeamFinance V3 row | "Re-run `npm start` and confirm …" | "Restart the bot with the §2 start line and confirm …" |
| .planning/STATE.md, AUD-BUY-001 bullet | "start it with `npm start -- --deliberate-buy …`" | Both direct-node lines + flags (plan 26-13, D-07; not `npm start`), plus a note that the launcher's stop was not proven |
| .planning/STATE.md, Bot start note (start) | "put Node 26 on the path …, then `npm start`" | Both direct-node start lines, plus the do-not-use-npm-start sentence with its reason (`package.json` keeps `start`) |
| .planning/STATE.md, Bot start note (deliberate buy) | `npm start -- --deliberate-buy …` (or `node scripts/deliberate-buy.ts …`) | "the same line for your shell with ` --deliberate-buy …` after `src/main.ts`", with the launcher described as unproven for stop |
| .planning/STATE.md, Bot start note (stop) | "Stop the bot by force-killing the PID of the `node` process … until the Ctrl+C proof in plan 26-13 passes." | "**Stop:** press Ctrl+C once in the bot's terminal and wait for the prompt; a returned prompt means the bot has exited (proven 2026-12-15 by plan 26-13 …). Do not press it again …" |

## What was left, and why

- `package.json` `start` (`node src/main.ts`): the operator rule and D-07 say to keep it (R5 and AC-26 are unchanged).
- `scripts/deliberate-buy.ts`: no edit (operator rule; no code changes). Its comments and usage text still say "the same as `npm start -- --deliberate-buy …`". It spawns `process.execPath` on `src/main.ts` and ignores SIGINT/SIGTERM while it waits for the child, so its stop behaviour is plausible, but this proof did not test it.
- The contracts deploy command `cd contracts && npx ts-node scripts/deploy-honeypot-checker.ts <chain>` in README.md (D-14): it is not a bot start, and it stays as it is.
- `.planning/STATE.md:106`, the AUD-DB-047 interim rule ("after force-killing the bot, wait a few seconds before starting it again"): this is a finding's rule for a scenario, not a stop instruction, and it still holds whenever the bot is force-killed.
- `.planning/STATE.md` decision-log entries at lines 294, 363, 426 and 434, which mention `npm start` or force-kill: these are dated historical records, so they were not rewritten.
- README.md "Only one bot can run per wallet … after a crash or a force-kill": this describes how the lock behaves, not how to stop the bot.
- `docs/operations/going-live.md` §7 Node PATH step: it is still needed for `npm ci`, `npm run …` and the wallet-balance snippet.
- `npm run …` tool commands (preflight, db:init, db:upgrade, tests) throughout: these are not bot starts.

## SPEC outcome line (added under R9, R10, AC-45, AC-46, AC-48, AC-51)

> *Outcome, plan 26-13 (2026-12-15):* D-07 applied. Git Bash under `npm run ctrlc:proof` failed D-06 (one stage-1 line, no second-signal line, but the prompt returned before `EXITING`; no process left afterwards). Git Bash and PowerShell under direct node (`node.exe` by full path) both passed (one stage-1 line, no second-signal line, `EXITING` before the prompt, no process left). PowerShell under npm was not run: D-07 applies once either shell fails under npm and changes the command in both, so that run could not change the outcome. D-08 (`winpty`) not needed.

For AC-46, the line sits under its D-07 note, which itself follows the D-06 pass-rule note. None of the notes was rewritten.

## Verification

- Task 3 verify: `git grep -n "npm start" -- README.md docs .planning/STATE.md`. Every remaining hit is either a "do not use it for real runs" line or a dated decision-log entry. STATE no longer says to force-kill (`grep -c "force-killing the PID"` = 0).
- End of plan, Node 26.15.0 by absolute path:
  - `npm run check:smoke`: exit 0, `PASS 37 of 37 entries passed`, including `PASS test/realpath/operator/ctrlCEntry.ts 136 ms listen=0 connect=0 databases=0 rails=full`. The `src/bot.ts` line reads `databases=2 (bot.db, bot.db in its temp folder)`. I checked this: the smoke points `DB_PATH` at a seeded copy in each entry's temp folder (`scripts/import-smoke.ts` runSmoke), and since 26-11 it counts `src/utils/db.ts`'s module-scope opens of that copy. It is not the live database, and this plan did not change it.
  - `npm run check:commits`: exit 0, `RESULT PASS`, 0 violations.
- `package.json` `start` is still `node src/main.ts`, and `ctrlc:proof` is `node test/realpath/operator/ctrlCEntry.ts`.

## Decisions Made

- D-07 applies and D-08 is not needed (see the proof results).
- `scripts/deliberate-buy.ts` is no longer offered as an equivalent command. The acceptance criterion asks for one proven command form per shell, and the launcher puts a second process between the console and the bot, which this proof did not cover. The docs now describe it and point to the direct-node line.
- In the anti-rug-rollout bash blocks, the Git Bash line is the runnable command and the PowerShell line is a comment beside it, so each block still pastes as bash.

## Deviations from Plan

### Additions within the plan's scope

**1. [Operator rule] SPEC outcome lines in 26-SPEC.md**
- **Found during:** Task 3
- **Issue:** the plan's Task 3 files do not include 26-SPEC.md. The operator rules for this continuation ask for one outcome line under each conditional D-07 note that 26-14 wrote.
- **Fix:** 6 lines added by a script that checks each anchor matches exactly once. No note was rewritten.
- **Files modified:** `.planning/phases/26-toolchain-esm/26-SPEC.md`
- **Committed in:** `8d9237a5` (a separate commit from the docs change)

**2. [Rule 2 - Consistency] Stop text beyond STATE**
- **Found during:** Task 3
- **Issue:** the plan's action names the stop note only for STATE. The operator rule says to update every stop instruction in the six files. Five places in going-live and anti-rug-rollout (named in 26-09-SUMMARY) still said just "Ctrl+C".
- **Fix:** each one now says to press Ctrl+C once and wait for the prompt. README, DEVELOPMENT and GETTING-STARTED gained the same stop line next to their start command.
- **Committed in:** `8c150b63`

**3. [Rule 2 - Correctness] The deliberate-buy launcher is no longer called "the same command"**
- **Found during:** Task 3
- **Issue:** going-live and STATE offered `node scripts/deliberate-buy.ts …` as equivalent to the start. Under D-07 that would be a second, unproven command form.
- **Fix:** the docs describe it as a thin launcher whose single-Ctrl+C stop was not proven, and name the direct-node line. The script itself was not touched.
- **Committed in:** `8c150b63`

---

**Total deviations:** 3 (1 operator-directed addition, 2 consistency/correctness additions within Task 3's files)
**Impact on plan:** no scope beyond the files and rules given; no code changed.

## Issues Encountered

- The npm process chain fails D-06 in Git Bash, as D-06's basis predicted: npm's signal manager ends its shell child and returns the prompt while the bot is still in stage 1. D-07 handles this. It is recorded here and is not a code finding.

## User Setup Required

None. The operator now starts the bot with the new line for their shell.

## Next Phase Readiness

- TOOL-06 and TOOL-07 are met under D-07. All of Phase 26's plans now have SUMMARYs, so phase verification can run.
- Ctrl+C at the deliberate-buy confirmation prompt is still Phase 32's (SPEC out of scope).

---
*Phase: 26-toolchain-esm*
*Completed: 2026-12-15*

## Self-Check: PASSED

- FOUND: test/realpath/operator/ctrlCEntry.ts
- FOUND: 2658dd6d, 8c150b63, 8d9237a5 (each an ancestor of HEAD)
- FOUND: 6 "Outcome, plan 26-13" lines in 26-SPEC.md; 0 "force-killing the PID" in STATE.md
