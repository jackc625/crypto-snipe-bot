# Phase 26: Toolchain & ESM - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-10
**Phase:** 26-toolchain-esm
**Mode:** default + `--analyze` (a trade-off table before each question; research-before-questions on)
**Areas discussed:** Unconfirmed defaults, Ctrl+C fallback, Lint rules beyond src/, Bugs found mid-phase

---

## Unconfirmed defaults

**Q1: OD-23 (lint strictness target): which typescript-eslint preset should `npm run lint` use?**

| Option | Description | Selected |
|--------|-------------|----------|
| strictTypeChecked (Recommended) | What TOOL-02 says. Catches the most bug classes. Fail-closed guards it flags get config-level exceptions with a reason (OD-4). typescript-eslint pinned exactly. | ✓ |
| strict + stylistic | strictTypeChecked plus stylisticTypeChecked; more burn-down, no safety gain, overlaps Prettier | |
| recommendedTypeChecked | Keep today's preset; least burn-down; contradicts TOOL-02 | |

**User's choice:** strictTypeChecked (Recommended)
**Notes:** Research (typescript-eslint docs via Context7): `strictTypeChecked` adds about 28 rules, including `no-unnecessary-condition`, `no-deprecated` and `return-await`, and tightens `restrict-template-expressions`. The strict configs are not semver-stable, hence the exact pin.

**Q2: Confirm the four other SPEC defaults?** (dashboard/src in lint scope; dashboard keeps bundler; dashboard type-checked by root TS 7 with its own TypeScript dependency waiting for Phase 29; Vitest 4 baseline at the phase-start commit)

| Option | Description | Selected |
|--------|-------------|----------|
| Confirm all four (Recommended) | Recorded as operator rulings | ✓ |
| Change one or more | — | |

**User's choice:** Confirm all four (Recommended)
**Notes:** Fact given, with no question: the existing `no-unsafe-argument: 'warn'` downgrade returns to `error` under NAC-05.

---

## Ctrl+C fallback

**Q1: If the prompt comes back while the bot is still in graceful shutdown, does that count as a pass?**

| Option | Description | Selected |
|--------|-------------|----------|
| No: exit first (Recommended) | Pass only if the prompt comes back after the bot has exited | ✓ |
| Yes, with a doc note | An early prompt passes; the docs say to wait for the shutdown-complete line | |

**User's choice:** No: exit first (Recommended)
**Notes:** Research from the local npm 11.21.3: `signal-manager.js` forwards SIGINT/SIGTERM with `proc.kill(signal)`; npm's child is the `cmd.exe` running the script; on Windows `kill()` ends the target abruptly. So npm can return the prompt while the bot is still in stage 1.

**Q2: If `npm start` fails the single-Ctrl+C proof in Git Bash or PowerShell, what's the fallback?**

| Option | Description | Selected |
|--------|-------------|----------|
| Direct node, both shells (Recommended) | Node 26 `node.exe` by full path on `src/main.ts` in both shells; deliberate-buy changes the same way; proof re-run; `npm start` stays but not for real runs | ✓ |
| Direct node, failed shell only | Switch only the shell that failed | |
| Stop and escalate | No pre-ruling; executor stops with the evidence | |

**User's choice:** Direct node, both shells (Recommended)

**Q3: If even direct node fails in Git Bash (PowerShell passes), what then?**

| Option | Description | Selected |
|--------|-------------|----------|
| Escalate with evidence (Recommended) | Stop and bring the Git Bash result plus the same proof run with `winpty` in front | ✓ |
| PowerShell-only for bot | Docs say to start and stop the bot only from PowerShell | |
| winpty in Git Bash | Pre-rule a `winpty` prefix; stop only if that also fails | |

**User's choice:** Escalate with evidence (Recommended)

---

## Lint rules beyond src/

**Q1: OD-4 bans inline disables in src/. What's the rule for test/, scripts/ and dashboard/src (79 comments today, none with a reason)?**

| Option | Description | Selected |
|--------|-------------|----------|
| Allowed with a reason (Recommended) | `-- <reason>` required outside src/, unused ones reported; enforced by eslint-comments `require-description` if it supports ESLint 10, else an in-repo check | ✓ |
| Banned everywhere | Same as src/; exceptions only in the config by file pattern | |
| Allowed as today | No reason required; only unused ones reported | |

**User's choice:** Allowed with a reason (Recommended)
**Notes:** Research (ESLint docs via Context7): `noInlineConfig` can be scoped by `files`. A required description is not an ESLint core option.

**Q2: How should lint treat the 10 plain-JS files under test/ (9 are the SAFE-02 rails)?**

| Option | Description | Selected |
|--------|-------------|----------|
| Untyped rules, recorded (Recommended) | `disableTypeChecked` for `.cjs/.mjs/.js` as a third written exception beside OD-4/OD-5 | ✓ |
| Leave out until Phase 28 | JS files ignored by lint; the rails get no lint | |

**User's choice:** Untyped rules, recorded (Recommended)

---

## Bugs found mid-phase

**Q1: A non-capital bug in src/ is found during Phase 26. What happens to it?**

| Option | Description | Selected |
|--------|-------------|----------|
| Batch at phase end (Recommended) | Record it with a test and keep going. At phase end the operator rules each card: fix it in its own `behavior(26-findings)` commit after the final toolchain gate, or assign it to a later phase | ✓ |
| Route to owning phase | Record it and route it to Phase 27/28/29; no behavior commit in Phase 26 | |
| Stop each time | Executor stops on each one for a ruling | |

**User's choice:** Batch at phase end (Recommended)

**Q2: When a type fix shows a test wasn't checking what its name says, what does the executor do?**

| Option | Description | Selected |
|--------|-------------|----------|
| Fix to intent (Recommended) | Correct the test to its stated intent in its own commit. A newly failing test becomes a mid-phase bug. If the intent is unclear, keep today's behavior and record it for Phase 28 | ✓ |
| Keep behavior identical | Type-only fix; each one recorded for Phase 28; money-path ones brought to the operator at phase end | |

**User's choice:** Fix to intent (Recommended)

---

## Claude's Discretion

- Where the two-stage SIGINT handler moves out of `src/bot.ts` (verbatim, AC-47).
- How `src/main.ts` loads the bot after the lock under ESM.
- The direct-entry guard mechanism under ESM.
- Script main-guards for the import smoke.
- The gramjs subpath fix form.
- The count-diff tooling and the lint-baseline format.
- The SHA-pin check (an in-repo script is suggested).
- The `.planning` `.js` helpers: renamed `.cjs` or shown ESM-safe.
- Where the R13 Node floor runs.
- Exact version pins, re-checked at plan time.

## Deferred Ideas

None. The discussion stayed within phase scope.
