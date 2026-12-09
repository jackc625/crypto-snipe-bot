# Phase 25: Behavior-Neutral Cleanup & Dependencies - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-08
**Phase:** 25-behavior-neutral-cleanup-dependencies
**Mode:** `--analyze` (trade-off table before each question)
**Areas discussed:** Waves, plans & proof runs; Env-first vs LOG_LEVEL; CLEAN-05 alert wording; Contracts package & legacy scripts; Prod-DB copy for sqlite 13; Cycle & unused-code tools; Node 26 switch-over

---

## Waves, plans & proof runs

| Option | Description | Selected |
|--------|-------------|----------|
| 4 waves, 1 plan each (Recommended) | Format → Cleanup → Contracts → Deps & runtime; 4 gates | |
| Roadmap's 6 waves + Node 26 | About 7 gates and 7 plans | |
| 3 waves | Format → Cleanup + Contracts → Deps & runtime | |

**User's choice:** "Why is this a question? Isn't this the planner's job? Why "1 plan"?? Explain yourself".
**Notes:** The orchestrator had asked because the SPEC footer listed "wave and plan layout" as a discuss topic, and had justified "1 plan" with a "few, large plans" rule from its own memory. The operator asked where that rule came from. The record (24-DISCUSSION-LOG.md, Plan-phase follow-up 2) says "The planner decides the plan count"; the "few large plans" rule was the orchestrator's paraphrase, not the operator's. The operator then stated the actual objection: extra machinery per bug (multiple test runs, test matrices, undos, redos), not plan count; "if a lot is justified, then a lot is justified"; and that this does not mean cutting scope. Result: D-01 (structure is the planner's), D-02 (D-120 process as is, no extra runs). The planned follow-up question on extra test runs after the ethers/ws/axios bumps was dropped as exactly that kind of machinery.

## Env-first vs LOG_LEVEL

No question asked. Phase 24's D-53 already rules that `LOG_LEVEL` from `.env` is honored only in Phase 29, so env-first loading must keep the logger ignoring it (D-03). A key-only check of the real `.env` was refused by the secret guard and was not needed.

## CLEAN-05 alert wording

| Option | Description | Selected |
|--------|-------------|----------|
| Honeypot check: passed (method) (Recommended) | Says what was checked and how; "failed"/"unknown" for the other verdicts | ✓ |
| Honeypot: No (unchanged text) | Same text, derived from the real verdict | |
| Honeypot: safe (method) | Uses the code's verdict word | |

**User's choice:** Honeypot check: passed (method).
**Notes:** Only a `safe` result reaches the alert today; the decision-log shape was left to the planner (D-05).

## Contracts package & legacy scripts

| Option | Description | Selected |
|--------|-------------|----------|
| Delete both in Phase 25 (Recommended) | Rules card SCRIPTS-03 now; SPEC and Phase 29 HYG-03 updated; census drops their 10 sites | ✓ |
| Leave them for Phase 29 | No SPEC change; unloadable in scripts/ until Phase 29 | |

**User's choice:** Delete both in Phase 25.
**Notes:** The card (OD-70 / SCRIPTS-03) also covers `recover-sell-ladys.ts`; this ruling covers only the two scripts. Package layout and which Hardhat scripts move were settled by the SPEC, not asked.

## Prod-DB copy for sqlite 13

| Option | Description | Selected |
|--------|-------------|----------|
| Fresh copy, I run backup:state (Recommended) | Operator runs one command (bot off); the agent opens only that copy | ✓ |
| Existing 12-08 backup | No operator step; schema-7 state, upgraded on a copy | |

**User's choice:** Fresh copy, operator runs `backup:state`.

## Cycle & unused-code tools

| Option | Description | Selected |
|--------|-------------|----------|
| dependency-cruiser (Recommended) | Same tool Phase 27 uses; Phase 25 starts the config with one no-circular rule | ✓ |
| madge | Simplest command for this one check | |

**User's choice:** dependency-cruiser.
**Notes:** Whether checks run in CI was not asked: the SPEC limits Phase 25's CI changes to the Node version and install flag.

## Node 26 switch-over

| Option | Description | Selected |
|--------|-------------|----------|
| Agent installs, checks default (Recommended) | Agent runs nvm install, confirms the default node is unchanged | |
| I run it myself | Operator runs the one-line command; agent verifies afterward | ✓ |

**User's choice:** The operator installs Node 26.

## Claude's Discretion

Wave and plan breakdown; env loader mechanism and how `LOG_LEVEL` stays ignored; how each cycle is broken; knip config (entry points only); the decision-log field shape; Prettier options within R2; internal file names inside `contracts/`.

## Deferred Ideas

None.
