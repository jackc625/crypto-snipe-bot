# Phase 28: Lint-Zero & Real-Path Test Quality - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-21
**Phase:** 28-lint-zero-real-path-test-quality
**Mode:** `--analyze` (a trade-off table before each question)
**Areas discussed:** Contract-result check, Home of rewritten tests, Guards lint calls useless, Commit hook and new tools, Hand-built stand-ins, Generated test inputs, How strict the floors are, CI waiting time

The first four areas were offered at the start and all were selected. The last four came from "Explore more gray areas" and all were selected.

---

## Contract-result check

### What the check looks at

| Option | Description | Selected |
|--------|-------------|----------|
| The raw answer (Recommended) | Compares the contract's raw bytes with what ethers made of them | ✓ |
| The decoded value only | An oversized number has already been cut to fit and passes unnoticed; AC-9 would be loosened | |

**User's choice:** The raw answer
**Notes:** Asked because ethers cuts an over-range number to fit with no error (274 for a `uint8` reads as 18).

### How reads are typed

| Option | Description | Selected |
|--------|-------------|----------|
| abitype 1.3.0 exact (Recommended) | Types worked out from the ABI text; nothing added at run time | ✓ |
| Hand-written types | No package, but only review catches a mismatch | |
| TypeChain | Generated files and a build step; last release October 2023 | |

**User's choice:** abitype 1.3.0 exact

### Repeat alerts

| Option | Description | Selected |
|--------|-------------|----------|
| After it recovers and fails again (Recommended) | One alert per failure streak | ✓ |
| Once per bot run | Silent until a restart | |
| Reminder every hour | New alert behavior | |

**User's choice:** After it recovers and fails again

### Which bad answers alert

| Option | Description | Selected |
|--------|-------------|----------|
| Held, buying or shared (Recommended) | Junk candidates are refused and logged, not alerted | ✓ |
| Every bad answer | All except the optional-function probes | |

**User's choice:** Held, buying or shared
**Notes:** Narrows AC-11.

---

## Home of rewritten tests

### Folder

| Option | Description | Selected |
|--------|-------------|----------|
| Sort by what they need (Recommended) | Chain tests go to `test/realpath/`; pure logic and database-only tests stay | ✓ |
| Leave them in place | The unit and integration suites would load the fake chain too | |
| Move all to real-path | One home, slower simple tests | |

**User's choice:** Sort by what they need

### Depth

| Option | Description | Selected |
|--------|-------------|----------|
| The named module (Recommended) | Everything below it is real; only wiring tests run the whole bot | ✓ |
| The whole bot, always | Closest to production, slower, rare branches hard to reach | |

**User's choice:** The named module

### Cases already covered

| Option | Description | Selected |
|--------|-------------|----------|
| Look first, strict match (Recommended) | Delete only on the same result under the same condition; review checks the list | ✓ |
| Look first, I approve the list | Same rule plus an operator stop | |
| Rewrite everything | Rewrite first, remove duplicates afterwards | |

**User's choice:** Look first, strict match

---

## Guards lint calls useless

### Real safety checks

| Option | Description | Selected |
|--------|-------------|----------|
| Keep check, fix types (Recommended) | Same check; the code tells TypeScript the truth | ✓ |
| Exception per file | Rule switched off in up to about 55 files | |

**User's choice:** Keep check, fix types

### Fallbacks for values that are always set

| Option | Description | Selected |
|--------|-------------|----------|
| Remove when proven dead (Recommended) | Each removal names the place that always sets the value | ✓ |
| Remove, but I approve money ones | Same rule plus an operator stop | |
| Keep them all | Types would claim the values might be missing | |

**User's choice:** Remove when proven dead

---

## Commit hook and new tools

### Versions

| Option | Description | Selected |
|--------|-------------|----------|
| Proven set (Recommended) | lefthook 2.3.3, type-coverage 2.31.3, fast-check 4.11.1, Stryker 10.1.1, cross-spawn 7.1.2 | |
| Newest set | Same, but fast-check 5.0.1 and Stryker 10.2.0 | ✓ |

**User's choice:** Newest set
**Notes:** Chosen over the recommendation. The option stated that both releases were less than five days old and that fast-check 5 changed much of its interface.

### Stryker's home

| Option | Description | Selected |
|--------|-------------|----------|
| In a temporary copy (Recommended) | Built from tracked files only; `package.json` unchanged | ✓ |
| In the project | Permanent dev dependency with moderate advisories | |

**User's choice:** In a temporary copy

### Half-staged files

| Option | Description | Selected |
|--------|-------------|----------|
| Yes, accept it (Recommended) | lefthook sets unstaged edits aside for about 5 seconds, then restores them | ✓ |
| No, never touch files | Own hook script instead of lefthook; changes R6 and TOOL-08 | |

**User's choice:** Yes, accept it

### Operator stops

| Option | Description | Selected |
|--------|-------------|----------|
| Scripts first, rest at end (Recommended) | Three stops; only S0 or S1 interrupts in between | ✓ |
| Each list when ready | Earlier answers, more interruptions | |

**User's choice:** Scripts first, rest at end

---

## Hand-built stand-ins

| Option | Description | Selected |
|--------|-------------|----------|
| CI gate plus review (Recommended) | The mock gate also refuses made-up objects cast to bot, ethers or Flashbots types | ✓ |
| Review only | As AC-22 says today | |

**User's choice:** CI gate plus review

---

## Generated test inputs

| Option | Description | Selected |
|--------|-------------|----------|
| Fresh inputs locally (Recommended) | CI keeps a fixed seed; a failing input becomes a permanent test | ✓ |
| Same inputs everywhere | Fully repeatable, never tries anything new | |

**User's choice:** Fresh inputs locally

---

## How strict the floors are

| Option | Description | Selected |
|--------|-------------|----------|
| Rounded down (Recommended) | Branches to a whole percent, type coverage to a tenth; never below 90 and 99 | ✓ |
| Exactly as measured | AC-36 as written | |

**User's choice:** Rounded down
**Notes:** Claude first named Windows-only code as a cause of drift, then corrected that before asking: it sits outside the five measured areas.

---

## CI waiting time

| Option | Description | Selected |
|--------|-------------|----------|
| One job (Recommended) | About 27 minutes (estimate); splitting comes back past 35 | ✓ |
| Split into parallel jobs | Roughly 10 to 12 minutes (estimate); results merged across machines | |

**User's choice:** One job

---

## Claude's Discretion

No question was answered with "you decide". The open implementation points are listed in CONTEXT.md. Two of them carry a default the operator did not rule on: strict mode for type coverage (not mentioned in the discussion), and agents never using `--no-verify` (stated, not asked).

## Deferred Ideas

- Splitting the real-path tests over parallel CI jobs, if a run passes 35 minutes.
