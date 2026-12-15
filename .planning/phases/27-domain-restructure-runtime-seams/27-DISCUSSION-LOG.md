# Phase 27: Domain Restructure & Runtime Seams - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-15
**Phase:** 27-domain-restructure-runtime-seams
**Mode:** discuss, `--analyze` (a trade-off table came before each question)
**Areas discussed:** Lock-safe helpers, Config module build, init() seam shape, Placement & matrix timing, Ban enforcement, Mid-phase bugs

The SPEC was loaded with 14 requirements locked, so only implementation choices were discussed.

---

## Lock-safe helpers

### How do helpers split out of money-path functions prove they run under the caller's sell lock or nonce lock?

| Option | Description | Selected |
|--------|-------------|----------|
| Token + fence (Recommended) | Helpers require a "lock held" value that only the lock hands out (type-checked), and live in a private module only the caller may import (dependency-cruiser rule). Closes NAC-5 fully; no run-time behavior change. | ✓ |
| Lock token only | A type-checked "lock held" parameter on every helper; no import-fence rule. | |
| Import fence only | A private sibling module plus a dependency-cruiser rule; the lock modules are untouched. Proves who imports, not that the lock is held at the call. | |

A run-time `sellLockHolder()` assertion was shown in the trade-off table and not offered: it adds a throw in the middle of a sell, and the lock hand-off could make it misfire.

**User's choice:** Token + fence (Recommended)

### How is AC-18's "no added or removed await" rule checked?

| Option | Description | Selected |
|--------|-------------|----------|
| Review + await count (Recommended) | The per-commit split check also counts awaits in the original function and in the caller plus its helpers, allowing one per awaited helper call. | ✓ |
| Review only | As the SPEC states: the phase code review reads every money-path break-up. | |

**User's choice:** Review + await count (Recommended)

---

## Config module build

### What is the one typed schema (OD-63) built on?

| Option | Description | Selected |
|--------|-------------|----------|
| Extend in-house (Recommended) | Grow envNumber.ts's typed specs into one schema covering every key type, moved to config/. Keeps the exact parsing the 136 env recordings pin; no new runtime dependency. | |
| zod 4 library | Add zod as a direct dependency and wrap each field to keep D-19's empty handling. Familiar API and inferred types; its error text differs and it needs a version approval. | ✓ |

**User's choice:** zod 4 library (against Claude's recommendation)
**Notes:** Context7 was checked before the follow-up questions. In zod 4.6.7 each schema can take an `error` function, and `reportInput` is off by default, so input values are left out of issues.

### What does a malformed env value's refusal say?

| Option | Description | Selected |
|--------|-------------|----------|
| Keep today's text (Recommended) | Each field's zod error function reproduces today's exact refusal. Malformed-value recordings stay equal. | ✓ |
| zod's own messages | Use zod's default wording and re-record every malformed-value recording in OD-63 commits. | |

**User's choice:** Keep today's text (Recommended)

### Approve zod's exact version now?

| Option | Description | Selected |
|--------|-------------|----------|
| Approve 4.6.7 exact (Recommended) | Pinned exactly as a direct dependency. Latest release (2026-10-12), no runtime dependencies, already in node_modules through knip. | ✓ |
| Re-check at plan time | The planner runs npm view and asks during planning. | |

**User's choice:** Approve 4.6.7 exact (Recommended)

---

## init() seam shape

### How is explicit init() shaped?

| Option | Description | Selected |
|--------|-------------|----------|
| Module state + guard (Recommended) | State stays unset until init(); exports read it through a guard that throws a named error before init and on a second init. Call sites and money-path signatures are unchanged. | ✓ |
| Context object passed down | app/main.ts builds a context and passes it through every function, which rewrites every money-path signature. | |

**User's choice:** Module state + guard (Recommended)

### How do the 211 test files that use the DB get an initialized one?

| Option | Description | Selected |
|--------|-------------|----------|
| Shared Vitest setup (Recommended) | Each project's setup registers a beforeAll that inits a fresh temp test DB per file; tests that drive init themselves opt out. No test-file edits, so AC-47 holds. | ✓ |
| Explicit line per test | A codemod adds initTestDb() to each test file. That breaks AC-47 for the invariant tests and churns 211 files. | |

A Vitest-only lazy auto-init was shown in the trade-off table and not offered: it is a D-ROLLBACK fallback, and AC-23 would go untested.

**User's choice:** Shared Vitest setup (Recommended)

---

## Placement & matrix timing

### When are the file-to-domain placement and the dependency matrix approved?

| Option | Description | Selected |
|--------|-------------|----------|
| Before first move (Recommended) | One checkpoint up front. A later split that needs a forbidden edge stops for a ruling. Nothing moves twice. | ✓ |
| After moves and splits | The matrix is drawn from the finished code, and placement is the planner's alone. | |
| Two checkpoints | Placement before the moves, the matrix after the splits: a third operator stop. | |

**User's choice:** Before first move (Recommended)

### Do the test files move to mirror the domains?

| Option | Description | Selected |
|--------|-------------|----------|
| Leave tests in place (Recommended) | Only specifiers change; reorganizing tests waits for Phase 28. | ✓ |
| Mirror the domains | Move test files in pure-move commits. | |

**User's choice:** Leave tests in place (Recommended)

---

## Ban enforcement

### How are the AC-40 timer ban, AC-26 process.env ban and AC-36 async-loop ban enforced?

| Option | Description | Selected |
|--------|-------------|----------|
| AST unit tests (Recommended) | Unit-project tests that parse src/ with the TypeScript compiler API. CI already blocks on them; no new CI step. | ✓ |
| Wave-gate scripts only | check:* scripts at wave gates; Phase 31 wires them into CI. | |
| New named CI steps | Separate CI steps; amends the SPEC's three-step CI scope. | |

**User's choice:** AST unit tests (Recommended)

---

## Mid-phase bugs

### How are non-capital bugs found during Phase 27 handled?

| Option | Description | Selected |
|--------|-------------|----------|
| Carry D-11, before fork (Recommended) | Record the finding and a test that proves it, then keep going. The operator rules on the batch after the final wave gate; the gate re-runs once. All of this comes before the fork run. Amends AC-10. | ✓ |
| Assign all to later phases | Record each one and route it later; no fixes in Phase 27. | |

**User's choice:** Carry D-11, before fork (Recommended)

---

## Claude's Discretion

- Config accessor style and the shape for chain-prefixed keys (bound by AC-30).
- Init order, and whether the bot and the scripts share one init sequence (bound by NAC-6 and AC-25).
- How the pure-move and split checks are built, including how a commit is classified.
- The size-check implementation and how a blank line inside a template is counted.
- How closures that share mutable state in money-path functions are split.
- The disposables registry API and location.
- How the dashboard broadcast reads the exit monitor's latest price.
- The order of moves inside each wave.

## Deferred Ideas

None.
