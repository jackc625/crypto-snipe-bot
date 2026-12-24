# Project instructions (operator rulings on process)

These bind every agent working in this repository: orchestrators, planners, plan checkers, executors, reviewers and verifiers. The operator has objected ten times (Phases 24 to 28) to the same thing. In the operator's words: "UNNECESSARY SCOPE CREEP OR UNNECESSARY OVERENGINEERING/TESTING MATRICES/CATHEDRAL/PROCESSES", and "ALL THE EXTRA MACHINERY ... MULTIPLE TEST RUNS, TEST MATRICES, UNDOS, REDOS, ETC FOR EACH BUG". Also: "THAT ALSO DOESN'T MEAN TO AUTOMATICALLY CUT THE SCOPE EITHER."

## Forbidden in plans and in execution (machinery)

A plan or task that adds any of these violates this file. A plan checker reports it as a BLOCKER under its CLAUDE.md compliance dimension.

- A permanent self-test, test file or test mode for a test tool, gate script or checker. A check that a tool works is a one-time command whose output goes in the plan SUMMARY.
- Revert proofs, undo/redo proofs, "show it fails on the old code" re-runs, flip gates, deliberate-break or mutation checks, unless a SPEC acceptance criterion names that exact check.
- Proof ceremonies for a mechanical change: character-by-character equivalence proofs, before/after matrices or extra tables in SUMMARY, unless a SPEC acceptance criterion names them.
- Test matrices, repeated runs of the same tests, and full-suite or full real-path runs outside the wave gates.
- Extra edge-case tests, refusal paths, tables or gates beyond what the SPEC, the CONTEXT decisions or the finding asks for. For a known, diagnosed bug the work is short: ID, file:line, the reviewer's test case, the fix.
- A checkpoint for a decision the operator has already ruled (CONTEXT.md decisions, answered checkpoints).

## Required

- Per task commit: the changed code's own test files, `npm run typecheck`, and ESLint on the changed files. Nothing more.
- Per wave gate: one full run with recordings compared, plus the phase's named checks and the checks CI blocks on (so a push does not fail late). Once. Nothing else.
- When a SPEC forces something heavy (a long run, a demonstration, a mutation run), do exactly that and nothing around it, and name it in the planner's return so the operator hears of it before execution.
- Plan count and wave layout are the planner's call; a large count is fine when the work justifies it. Never cut scope to look lean.
- Every gate step (plan check, code review, security audit, verifier, validation) is one agent. A split needs the operator's approval after hearing the tokens and minutes.
- Orchestrators state tokens and minutes before each agent spawn, and check every agent's output against this file before reporting it as done.

## Safety rails

- Never start the bot (`src/app/main.ts`), never read the real `.env`, never open `data/bot.db`, no network or Telegram from tests. Read-only checks: the test suites, `npm run check:smoke`, `npm run preflight`.
- Node 26.15.0 by absolute path (Git Bash: `export PATH="/c/Users/jackc/AppData/Local/nvm/v26.15.0:$PATH"`). Never `nvm use`.
- Commands the operator runs are one line each.
