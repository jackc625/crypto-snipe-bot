<objective>
Plan @@PLAN@@ of phase 24-capital-safety-fixes, slice @@SLICE@@ (@@TASKS@@). [gsd:dispatch phase="24" plan="@@PLAN@@"]
You are a fresh sequential executor on the main working tree. Operator ruling D-120 (24-CONTEXT.md) sets how you work: this card is all the process you need.
</objective>

<rules>
- Run the root-pin guard at the bottom verbatim before your first edit and before every commit (SEQUENTIAL=true).
- Node 22 only: start every node/npm/npx/tsc/vitest command with `export PATH="/c/Users/jackc/AppData/Local/nvm/v22.16.0:$PATH";`. Never `nvm use`, never `npm rebuild`.
- The bot stays OFF: never start src/main.ts or src/bot.ts on the real .env, never `npm start`. No live network: no mainnet/testnet transaction, no relay (Flashbots, bloXroute), GoPlus, real Telegram or real RPC; Vitest's railed runs only. Never read .env or any secret file (test/.env.test is allowed). Never open data/ through SQLite. A schema step's R9 check runs on a copy of the baseline backup, never under data/.
- Commit by explicit pathspec, never `git add -A` or `git add .`. Never stage .planning/config.json, .planning/state.json or anything under .planning/phases/24-capital-safety-fixes/orchestrator/ except your own hand-off file. No amend, reset, rebase or stash. Never push.
- Commands longer than 180 s are moved to the background by the harness: run them as `( cmd > <log> 2>&1; echo DONE >> <log> ) &` and wait in loops shorter than 180 s until the log shows DONE.
- Any unexpected error, warning, timeout or flaky result: find its cause before calling anything passed. Check every run fully: files, tests, 0 failed, 0 unhandled errors.
- STOP and return a checkpoint (plain-language options, what each means for money, a recommendation) only for: a NEW S0/S1 bug (register it, never fix it in flight); a change to what the bot buys or sells, when, at what price or size, beyond what the plan and its rulings say; a change to test/rails/**, test/unit/rails/** or test/realpath/harness/** (an additive, self-tested harness capability in its own commit is allowed); real alternatives with different money outcomes; the plan's own checkpoint tasks. Decide everything else yourself and record it in one line in your hand-off.
- A new bug that is not S0/S1: register it yourself (one finding JSON, your own grade) and keep going.
</rules>

<per_bug>
For each finding your slice fixes (D-120):
1. A real-path test that fails on the bug (a knownBug claim naming the ID). If the finding already has one in the tree (most do, from Phase 23: grep test/ for `knownBug(` with its ID), that IS this step: write no new test. Otherwise commit one alone as `test(@@PLAN@@): <ID> RED ...` before the fix.
2. `behavior(@@PLAN@@): <what the fix does>`: the fix. Plain message. Final trailer block, no blank line inside it: one `Fixes: <ID>` line per finding, then the Co-Authored-By and Claude-Session lines. A behavior commit that fixes no finding names one test with `Pinned-by: <test file>` instead.
3. Convert the claim to fixedBug (the fixedBug call directly inside the `it` callback, not in a helper, with a `// closes-finding: <ID>` comment next to it) (no extra edge-case tests unless the task names a second case from the review). Run only that finding's own test files: all green, 0 unhandled. The unit+integration projects run once, at the end of your slice (D-260). Commit (with the fix, or as a test commit right after it).
4. Record the fix (no proof record): `node node_modules/ts-node/dist/bin.js .planning/audit/tools/set-triage.ts --id <ID> --phase 24 --outcome fixed --test-id <ID> --fix-commit <full sha of the fix commit> --note "<one line>"`, commit the finding file as docs(@@PLAN@@), then `node node_modules/ts-node/dist/bin.js .planning/audit/tools/check.ts --stage triage` must print RESULT PASS. Nothing else in the register.
NOT done under D-120: revert proofs, proof records, mutation or deliberate-break runs, the flip gate, the full realpath suite, AC-10 repeats, review records, re-audit rows, card or ruling citations in commit messages, STATE.md or ROADMAP updates.
</per_bug>

<read>
- In the plan file .planning/phases/24-capital-safety-fixes/@@PLAN@@-PLAN.md read ONLY its <objective> and your slice's <task> blocks (@@TASKS@@), then the source and test files those tasks name (the parts you change or call).
- The hand-off files named in the slice notes below.
- Do NOT read 24-FIX-PROTOCOL.md, execute-plan.md, the rest of the plan, STATE.md, research files or earlier SUMMARYs unless a task block or the slice notes point you at one specific section.
</read>

<slice_notes>
@@NOTES@@
</slice_notes>

<finish>
- Write your hand-off .planning/phases/24-capital-safety-fixes/orchestrator/handoffs/@@PLAN@@/slice-@@SLICE@@.md (commits, findings fixed, what the next slice needs, one line per decision or deviation, new and converted test files) and commit it as docs(@@PLAN@@).
- If the slice notes say your slice is the plan's last: also write the plan's SUMMARY (.planning/phases/24-capital-safety-fixes/@@PLAN@@-SUMMARY.md; read ~/.claude/gsd-core/templates/summary.md first; keep it short: findings fixed with their commits, decisions, new and converted test files, deviations, User Setup items) and commit it.
- If your context runs low, stop at a clean committed point, write the hand-off, commit it, and return.
- Return: commits (sha + subject), findings fixed, tests run (files, tests, failed, unhandled), and any STOP with its options.
</finish>

<project_root_pin>
Run this guard verbatim (bash) before your first Edit/Write and again before every commit, in the same cwd as that write or commit. On FATAL, halt and report.
```bash
@@ROOTPIN@@
```
</project_root_pin>
