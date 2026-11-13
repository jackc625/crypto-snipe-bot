# Phase 24 — Execution Protocol (shared by every 24-NN-PLAN.md)

**Written by:** the Phase 24 planner, 2026-11-13. **Read by:** every Phase 24 executor before its first task, and by the plan checker.
**Binding inputs:** `24-SPEC.md` (R1..R13, AC-01..AC-75), `24-CONTEXT.md` (D-01..D-55), `24-RESEARCH.md` (C1..C11, Patterns 1..13, Pitfalls 1..12), `24-PATTERNS.md`.
A plan's own text wins over this file only where the plan says so explicitly.

---

## 1. Safety and runtime (every task)

1. Node 22.16.0 by absolute path, every command: `export PATH="/c/Users/jackc/AppData/Local/nvm/v22.16.0:$PATH";` then `node node_modules/vitest/vitest.mjs ...` or `node node_modules/ts-node/dist/bin.js ...`. Never `nvm use` (STATE D-21). Never `npm test` without the path export.
2. The bot stays OFF. Never start `src/main.ts` or `src/bot.ts` on the real `.env`. In-process boots and railed child boots on temp databases inside Vitest are allowed (Phase 23 `withRealBoot`, `spawnRailedChild`).
3. Never read the real `.env`. Never open `data/bot.db` (or `-wal`, `-shm`) through SQLite. Raw-byte reads happen only inside `scripts/verify-prod-untouched.ts` and `scripts/backup-state.ts`. R9 works on copies of the Phase 24 baseline backup (section 7), never under `data/` (AC-58).
4. No live-network write (AC-73): no mainnet or testnet transaction, no relay call, no real Telegram send. Every railed run must report `nonLoopbackAllowed 0` and `telegramAllowed 0`.
5. Anything that needs `ETH_FORK_RPC_URL` (an archive RPC URL holding an API key) is run by the operator in the operator's own shell. An agent never sets, prints, echoes or commits it (Pitfall 9).
6. Every command the operator must run is ONE line (chain with `&&`). Explain each operator step in plain words: what it does, what it touches, what the operator should see.
7. Run full-suite and wave-gate commands in the FOREGROUND (the machine runs low on memory; background shells get stopped).
8. Layout freeze: no file moves, renames, reformatting or dependency changes. New files are allowed. Fixes land where the bug is today.
9. `.planning/codebase/*.md` is stale. Read the code. Line numbers in findings, research and plans are hints; re-read before editing.
10. Commit by explicit pathspec (`git add <paths>`), never `git add -A` or `.`. "Commit X" means the whole file X as it is.

## 2. Commit conventions

| Type | Use | Gate |
|------|-----|------|
| `behavior(24-NN): <what changed>` | Any change to trading, risk, exit, anti-rug, lock, boot, preflight or dashboard behavior; every recording or env-snapshot change | `npm run check:commits` (every cited `AUD-…`/`OD-…` must exist in that commit's own tree) |
| `refactor(24-NN): …` | Behavior-neutral infrastructure the next fix builds on (new types, new modules with no consumer, data structures with today's semantics) | must change no recording, no env snapshot, flip no `knownBug` |
| `test(24-NN): …` | A new RED test (a `knownBug` claim) or a new correct-behavior test written before its fix | the suite stays green (a `knownBug` passes while the bug reproduces) |
| `docs(24-NN): …` / `chore(24-NN): …` | Register records, renders, rulings, proofs, census floor ratchets, traceability edits | `check.ts` |

**Every fix commit body** (AC-48) names, in prose, every finding it closes, each finding's card (`OD-n`) and the ruling (`D-xx`), and ends with one trailer line per finding it fixes:

`Fixes: AUD-TX-001`

`scripts/revert-proof.ts` finds a finding's fix commits ONLY through these `Fixes:` trailers (AC-14), so: never put `Fixes:` on a commit that does not change that finding's behavior, and put it on every commit that does (a finding fixed by two commits carries the trailer on both; they are reverted together). A behavior commit that only re-records or edits a test for a finding fixed elsewhere cites the ID in prose with no trailer.

## 3. The fix protocol (every finding a plan closes)

Order inside a task. Do not reorder.

1. **Read** the finding JSON (`.planning/audit/findings/<ID>.json`: `title`, `files`, `evidence`, `sibling_sites_checked`, `triage`), its card (`.planning/audit/decisions/OD-n.json`, now `decided`), the ruling `D-xx` in `24-CONTEXT.md`, and the finding's test.
2. **RED first.** If the finding already has a `knownBug` claim (section 12 lists where), run that test file and confirm it passes (the bug still reproduces exactly as recorded). If it has none, write one now in `test/realpath/triage/<ID>.test.ts` (or the lead finding's file for a shared root cause, D-10), Phase 23 form (`knownBug(ctx, '<ID>', { claim, correct, observed, actual, expectedPlain, actualPlain })`, one call per claim), commit it as `test(24-NN):`, then record it with `set-triage.ts --id <ID> --phase 24 --outcome confirmed --test-id <ID> --note "<one line>"`. A setup error, type error, timeout or changed value is not a RED proof (AC-09).
3. **Infrastructure first** when the fix needs new types, modules, tables or data structures: land them in a `refactor(24-NN):` commit that keeps today's behavior. The full realpath suite must still pass with every `knownBug` still reproducing. This keeps each later `behavior:` commit small and separately revertible (Pitfall 1).
4. **The fix** is one `behavior(24-NN):` commit per finding (one commit may fix several findings only when one change fixes them all; it then carries one `Fixes:` trailer per finding). In the SAME commit:
   - convert the finding's `knownBug` calls to `fixedBug(ctx, '<ID>', { claim, correct, actual })` (`test/realpath/harness/fixedBug.ts`, plan 24-03). `correct` stays byte-for-byte or becomes STRICTER, never looser (AC-68). Every later assertion in that test that pinned the buggy shape is replaced by its correct-behavior counterpart, and the commit body lists each old→new mapping. Nothing is deleted without a counterpart.
   - add the marker line `// closes-finding: <ID>` next to the converted assertion.
   - the converted test may import ONLY symbols that exist before the fix commit (introduce new exports in step 3), and must reach the correct-behavior assertion through an entry point that exists both before and after the fix (Pitfall 6), so a revert fails on the labelled assertion and not on an import or argument error.
   - re-record every golden master whose trace the fix changes (`npm run recordings:update -- <filter>`), and delete this finding's ID from every `SUSPECT(...)` tag it appears in (section 8). Re-record the env snapshot when parsing changes (section 6).
5. **Register:** `set-triage.ts --id <ID> --phase 24 --outcome fixed --test-id <ID> --proof .planning/phases/24-capital-safety-fixes/proofs/wave-<W>/<ID>.json --note "<one line>"`. The proof file is written later by the wave gate; until then `check.ts --stage phase24` reports it PENDING, not FAIL.
6. **Gates after the commit** (all must exit 0):
   - the finding's own test file (quick command, section 9);
   - the AC-06 flip gate `scripts/check-knownbug-flips.ts --head`: any `knownBug` that now reads "looks fixed" must belong to a finding the HEAD commit's `Fixes:` trailers name. An unnamed flip means this fix also fixed another finding: amend nothing; make a follow-up `behavior:` commit that names it, converts its test and records it, if (and only if) it is in the population or sits on the same card; otherwise stop and report under section 5;
   - `scripts/revert-proof.ts <ID> --check`, and `--check` for every finding this wave already fixed (a later commit must never make an earlier fix unrevertible, AC-11);
   - `npm run check:census` after any change near a signing call.
7. **At the end of the plan**, run the full proof once for each finding the plan fixed: `scripts/revert-proof.ts <ID>` (RED twice on the labelled assertion, GREEN twice, tree restored). The independent re-run that counts for AC-15 is done by the wave gate, not by the author.

A finding closed WITHOUT a fix commit (NOT-A-BUG, `duplicate_of`, escalation) is recorded with `set-triage.ts`, and `revert-proof.ts` must report it as "no fix commit" (AC-13).

## 4. Candidates, NOT-A-BUG, unreproduced

- The 14 group-C candidates are triaged in plans 24-07..24-10, before any fix commit touches them (AC-16). Each ends `confirmed` (a `knownBug` RED test), `NOT-A-BUG` (written evidence; all 14 are S2/S3, so no operator ruling is needed, AC-72 binds only S0/S1), `duplicate_of` an entry that closes with it (AC-18), or `unreproduced`.
- An `unreproduced` candidate gets NO fix commit, stays open, and is listed for the operator review in plan 24-58 (AC-17). It never defaults to NOT-A-BUG.
- A plan that lists a candidate as "fix if confirmed" skips that task when the candidate is NOT-A-BUG, duplicate or unreproduced, and says so in its SUMMARY.
- No S0/S1 entry closes NOT-A-BUG without a recorded operator ruling (AC-72).

## 5. What goes back to the operator (and what never does)

Standing instruction (2026-11-11): executors grade, register and continue. **No task ever stops to ask about grading, upgrading or downgrading a finding.** What DOES go back, always as a plain-language notice with the facts (what was seen, what it means for money, what the options are), never as a grading question:

| Trigger | Rule | Where |
|---------|------|-------|
| A new S0/S1 found mid-phase | D-STOP-THE-LINE, AC-08: register it, then notify at once; it is owned by a decimal phase 24.x unless the operator rules otherwise. Do not fix it in flight. A new S2–S4 is registered with your grade; it joins the population only if it sits on a Phase 24 card, else its owner is Phase 29. | any task |
| An executor finds real alternatives on a fix recorded "one obvious fix" (D-52 list) | AC-47: that fix pauses for an operator ruling; the executor does not pick | the fix task |
| A fork result contradicts a D-49 premise, or D-55 finds no usable V3 rug | D-49 / AC-54 / D-55: notice before the dependent fix lands | 24-13 |
| R9 finds a `trades` row with no `dex_name` | D-37: notice before the D-37 fix | 24-49 |
| A candidate stays `unreproduced` | AC-17: operator review | 24-58 |
| A key in the real `.env` fails the new rules | R10 / AC-60 | 24-59 |

## 6. Settings (D-19, D-20, D-22, D-ENV-EXAMPLE [USER-BINDING])

- Every numeric risk, config, dashboard, exit and anti-rug key is read through ONE parser, `readEnvNumber(key)` in `src/utils/envNumber.ts` (plan 24-05), from ONE spec table `ENV_NUMBER_SPECS` (key → default, min, max, integer, allowZero, one-line description). `undefined` and `''` (and whitespace) mean the documented default (D-19). Anything else must match the whole string as a decimal number (integer-only where `integer`), so `abc`, `ten`, `10abc`, `NaN`, `Infinity`, `60s` fail; out-of-range fails; the error names the key, the value and the allowed range; boot refuses (AC-31).
- A consumer moves to the parser in the `behavior:` commit of the finding it fixes. Defaults do not change (D-20).
- Every new or changed key goes into `.env.example` AND `test/.env.test` in the same commit (`test/unit/rails/envExampleSync.test.ts` requires identical key sets), with the default value and a one-line description on the line(s) directly above it (AC-62, enforced by the test plan 24-05 adds). A key the bot requires with no default (`TELEGRAM_ALLOW_MODE`) is documented as REQUIRED with its allowed values.
- A parsing change re-records the env snapshot (`test/realpath/recordings/env/*.json`) in the same `behavior:` commit: `npm run recordings:update -- test/realpath/env/envMatrix.test.ts`.
- No env flag or runtime switch may restore old behavior (AC-69, D-ROLLBACK). Test seams are function parameters or harness hooks that no env var, CLI flag or config file can reach.

## 7. Schema steps and R9 (D-08, D-12, D-21, D-23, D-29/D-30, D-36, D-43, D-45)

- Plan 24-20 converts `migrateSchema` (`src/utils/dbSchema.ts`) into an ordered step list (each step: `version`, `up(db)`, its own transaction, sets `user_version` to its own number), `CURRENT_SCHEMA_VERSION` derived from the last step. The conversion keeps the final unconditional `user_version` write so it is behavior-neutral (AUD-DB-006's `knownBug` must still reproduce until plan 24-43).
- Each later stored-data change is its OWN step (own version number, assigned in landing order; do not hard-code numbers in advance), so each finding's fix stays separately revertible. Expected order: owner (24-20, only if AUD-DB-015 is confirmed) → status lifecycle (24-26) → wei units (24-27) → buy intents (24-29) → exit_state rebuild (24-47) → tier storage (24-50, only if needed) → breaker state and dry-run evidence (24-56).
- Each step adds a golden fixture `test/realpath/migrations/fixtures/schema-v<N>.json` in its `behavior:` commit and is proven by R9 in the same plan: `scripts/check-real-db-migration.ts --expect-version <N>` (plan 24-06) under `scripts/verify-prod-untouched.ts`, extended with that version's assertions in `R9_ASSERTIONS`. R9 proves: backup hash manifest re-verified; copy (with its WAL) built outside `data/`; migrated; same row count per table; the expected risk-query values for existing rows; kill-switch state unchanged; second migration changes nothing; a build at version N−1 refuses the migrated copy (`DB_REFUSED_NEWER_SCHEMA`); copy deleted on every exit path; live `data/` byte-identical (AC-56..AC-59).
- Every schema step is one-way (CONTEXT rates D-08, D-12, D-21, D-23, D-43, D-45 one-way; already settled by the operator, so no new checkpoint).
- The live database stays at schema 7 for the whole phase (AC-74). After plan 24-43 the bot refuses to start on an older schema and names `npm run db:upgrade` (D-54); the operator does not run it in Phase 24.

## 8. Recordings (golden masters)

- A recording or env-snapshot change happens ONLY inside the `behavior:` commit of the fix that changed the trace (AC-50, `check:commits`).
- Remove the fixed finding's ID from each `SUSPECT(...)` tag in the same commit. Out-of-scope IDs (AUD-ANTIRUG-015, AUD-ANTIRUG-024, AUD-BUY-037, AUD-EXIT-027) stay.
- A deliberately renamed scenario removes its old recording in the same `behavior:` commit (23-33 contract).
- After any re-record, `npm run check:recordings-compared` must pass on the next full run (the wave gate runs it with `--run-log`).

## 9. Command reference (copy these; they ran in Phase 23)

Every line starts with `export PATH="/c/Users/jackc/AppData/Local/nvm/v22.16.0:$PATH";`.

| Purpose | Command |
|---------|---------|
| One finding's test | `node node_modules/vitest/vitest.mjs run --project realpath test/realpath/triage/<ID>.test.ts` |
| Flip gate (AC-06) | `node node_modules/ts-node/dist/bin.js scripts/check-knownbug-flips.ts --head` |
| Revert check | `node node_modules/ts-node/dist/bin.js scripts/revert-proof.ts <ID> --check` |
| Full proof | `node node_modules/ts-node/dist/bin.js scripts/revert-proof.ts <ID>` |
| Register | `node node_modules/ts-node/dist/bin.js .planning/audit/tools/check.ts --stage phase24 --through-wave <0|A|B|C|D>` and `--stage triage` |
| Record outcome | `node node_modules/ts-node/dist/bin.js .planning/audit/tools/set-triage.ts --id <ID> --phase 24 --outcome <o> ...` |
| Census | `node node_modules/ts-node/dist/bin.js scripts/check-signing-census.ts` |
| Commits | `node node_modules/ts-node/dist/bin.js scripts/check-commit-taxonomy.ts` |
| Mock gates | `node node_modules/ts-node/dist/bin.js scripts/check-realpath-mocks.ts && node node_modules/ts-node/dist/bin.js scripts/check-vi-mock-paths.ts` |
| Types | `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json && node node_modules/typescript/bin/tsc --noEmit -p tsconfig.bot.json && node node_modules/typescript/bin/tsc --noEmit -p dashboard/tsconfig.json` |
| Unit tests | `node node_modules/vitest/vitest.mjs run --project unit <files>` |
| Re-record | `node node_modules/ts-node/dist/bin.js scripts/update-recordings.ts <vitest filters>` |
| R9 | `node node_modules/ts-node/dist/bin.js scripts/verify-prod-untouched.ts -- node node_modules/ts-node/dist/bin.js scripts/check-real-db-migration.ts --expect-version <N>` |
| Wave gate | `bash .planning/phases/24-capital-safety-fixes/gate/wave-gate.sh <W> <outdir>` |

## 10. Wave gate procedure (plans 24-23, 24-44, 24-57, and the final check in 24-58)

1. The gate plan is executed by a FRESH executor agent that executed no plan of that wave (AC-15; gsd-verifier alone is not sufficient). Its SUMMARY states this.
2. `wave-gate.sh <W>`: three `tsc` runs; the full railed suite (unit, integration, realpath) under `verify-prod-untouched --manifest <baseline manifest> --require-ledger --expect-projects unit,integration,realpath`; `check-recordings-compared --run-log`; both mock gates; census; `check:commits`; `check.ts --stage phase24 --through-wave <W>`; `src`/`scripts`/`dashboard` clean. Any non-zero step fails the gate.
3. Independent R2 re-run, in a clean checkout: `scripts/revert-proof.ts <ID> --worktree --out .planning/phases/24-capital-safety-fixes/proofs/wave-<W>/<ID>.json` for EVERY entry closed in the wave (the population map, section 12), including entries closed with no fix commit (reported "no fix commit", AC-13). Commit every output file plus `proofs/wave-<W>/RERUN.md` (one line per ID: result, HEAD SHA, run times).
4. On a passing proof, promote the finding: `set-triage.ts --id <ID> --phase 24 --outcome fixed --status verified --proof <that file>`.
5. Census floor ratchet (AC-64): set `floor` in `scripts/signing-census-exceptions.json` to the measured site count in a `chore(24-NN): ratchet census floor to <n>` commit (a raise needs no finding ID; a drop always cites one, AC-63).
6. Render `AUDIT-FINDINGS.md` and `OPERATOR-DECISIONS.md` with `.planning/audit/tools/render.ts` and commit.
7. A failing proof or gate step is diagnosed, never waived (no "non-blocking"). The gate agent does not fix code (it must stay independent of the wave's fixes): it records the diagnosis and returns; the fix lands in a gap-closure plan executed by another agent, and the gate (with the R2 re-run of every affected entry) runs again.

## 11. Bounds and defaults (Claude's discretion, sized from research; every key goes to `.env.example` with its description)

| Key | Default | Why | Plan |
|-----|---------|-----|------|
| `NONCE_LOCK_WAIT_MS` | 300000 | Longest legitimate routine hold ≈ 4 buy attempts × (3 target blocks × 12 s + 45 s confirm + 15 s RPC) ≈ 384 s worst, 240 s typical | 24-14 |
| `NONCE_LOCK_PRIORITY_WAIT_MS` | 150000 | Anti-rug waiter: one "can no longer land" window (≈ 51 s) behind a routine holder, or one private attempt + public fallback (≈ 120 s) behind another anti-rug sell | 24-14 |
| `PUBLIC_TX_WAIT_MS` | 60000 | ≈ 5 ETH blocks before the D-05 same-nonce replacement | 24-40 |
| replacement bump (code constant, not a key) | +12.5% on both `maxFeePerGas` and `maxPriorityFeePerGas` | geth refuses a replacement under +10% on both fields | 24-39, 24-40 |
| `<PREFIX>_CONFIRM_DEPTH` | 3 (every chain) | today's public route waits `tx.wait(3)` | 24-16 |
| `RPC_TIMEOUT_MS` | 15000 (existing key, now wired; its `.env.example` text "Promise.race frees a hung call" is corrected) | `.env.example:237` | 24-16 |
| `EXIT_NULL_QUOTE_ALERT_COUNT` | 6 | 6 × 5 s poll = 30 s | 24-47 |
| `<PREFIX>_ANTIRUG_RETRY_BLOCKS` | ETH 25; other chains sized to 300 s at the template block time | several full escape attempts | 24-53 |
| `eth_getLogs` chunk | existing `<PREFIX>_ANTIRUG_BACKFILL_CAP_BLOCKS` (ETH 10, others 500) | C11, no new key | 24-54 |
| `<PREFIX>_FACTORY_RESCAN_BLOCKS` | ETH 3; others sized to ≈ 36 s | D-16 | 24-34 |
| `<PREFIX>_PRIORITY_FEE_STEP_GWEI` / `<PREFIX>_PRIORITY_FEE_FLOOR_GWEI` | ETH 1 / 1 (unchanged); other chains lower, marked "confirm before enabling this chain" | D-17, AUD-TX-016 | 24-38 |
| `<PREFIX>_MAX_GAS_PRICE_GWEI` (base + tip; buys and routine sells) | ETH 100 | money setting: shown to the operator at R10 for confirmation | 24-38 |
| `<PREFIX>_ANTIRUG_MAX_GAS_PRICE_GWEI` (base + tip; anti-rug and Emergency Sell All) | ETH 300 | must exceed the routine ceiling so an emergency sell lands in a spike; shown at R10 | 24-38 |
| `LP_LOCK_MIN_PCT` | 80 | ruled (D-15) | 24-35 |
| `TELEGRAM_ALLOW_MODE` | REQUIRED when the Telegram listener is configured; `sender` \| `channel` \| `both` \| `either` | ruled (D-10), no inferred default | 24-32 |
| Deliberate-buy command | `npm start -- --deliberate-buy --chain eth --token <0x…> --amount <eth>` | D-24; `node:util` `parseArgs` strict | 24-41 |
| Deliberate-buy confirmation | the operator types `BUY <amount> <chain> <token>` exactly; any other line or end of input refuses | D-26; read through `readline` from stdin, TTY not required so the real-path test can drive it through the launcher | 24-41 |
| Machine-wide lock folder | Windows `C:\ProgramData\crypto-snipe-bot\locks`; Linux `/run/lock/crypto-snipe-bot`; macOS `/Users/Shared/crypto-snipe-bot/locks` | D-07; constants only, no env, no home folder | 24-20 |

## 12. Coverage map (population entry → plan), with the existing RED test

Group letters are the SPEC's. "test" names the file that holds the entry's `knownBug` today; "new" means the fixing plan writes the RED test first (section 3 step 2); "triage" means plans 24-07..24-10 write it.

| Entry | Grp | Sev | Card / ruling | Plan | RED test today |
|-------|-----|-----|---------------|------|----------------|
| AUD-TX-001 | A | S1 | OD-17 / D-02, D-06 | 24-14 | triage/AUD-TX-001 |
| AUD-TX-003 | A | S1 | OD-17 / D-02, D-06 | 24-14 (wait part), 24-19 | triage/AUD-TX-003 |
| AUD-EXIT-014 | A | S1 | OD-45 / D-03 | 24-19 | triage/AUD-EXIT-014 |
| AUD-BUY-038 | D | S3 | — / D-52 | 24-15 | ordering/boot.test.ts pin |
| AUD-EXIT-019 | B | S3 | OD-38 / D-33 | 24-15 | ordering/boot.test.ts pin |
| AUD-TX-028 | D | S2 | — / D-52 | 24-15 | triage/AUD-TX-028 |
| AUD-TX-008 | B | S2 | OD-54 / D-04 | 24-16 | new |
| AUD-TX-011 | B | S3 | OD-54 / D-04 | 24-16 | new |
| AUD-TX-012 | B | S3 | OD-54 / D-04 | 24-16 | new |
| AUD-TX-029 | D | S3 | — / D-52 | 24-16 | triage/AUD-TX-029 |
| AUD-TX-020 | C | S3 | OD-54 / D-04 | 24-16 (if confirmed) | triage (24-10) |
| AUD-TX-009 | A | S1 | OD-6 / D-01 | 24-17 | triage/AUD-TX-009 |
| AUD-BUY-005 | A | S1 | OD-6 / D-01 | 24-17 | triage/AUD-BUY-005 |
| AUD-API-008 | A | S1 | — / D-52 | 24-17 | triage/AUD-API-008 |
| AUD-TX-026 | E | S3 | OD-71 (new) / D-07 | 24-20 | new |
| AUD-DB-025 (group H, new) | H | executor grades | OD-73 (new) / D-51 | 24-20 | new |
| AUD-DB-015 | C | S2 | OD-59 / D-08 | 24-20 (if confirmed) | triage (24-10) |
| AUD-ANTIRUG-002 | A | S1 | OD-11 / D-38 | 24-21 | triage/AUD-ANTIRUG-002 |
| AUD-ANTIRUG-001 | A | S1 | OD-11, OD-51 / D-38 | 24-21 | triage/AUD-ANTIRUG-001 |
| AUD-BUY-008 | A | S1 | OD-11 / D-38 | 24-21 | triage/AUD-BUY-008 |
| AUD-ANTIRUG-025 | A | S1 | — / D-52, D-38 | 24-22 | triage/AUD-ANTIRUG-025 |
| AUD-DB-001 | A | S1 | OD-25 / D-19, D-20 | 24-24 | triage/AUD-DB-001 |
| AUD-API-003 | B | S3 | OD-25 / D-20 | 24-24 | new |
| AUD-ANTIRUG-017 | B | S2 | OD-53 / D-19, D-22 | 24-25 | new |
| AUD-EXIT-016 | B | S2 | OD-46 / D-22 | 24-25 | new |
| AUD-EXIT-022 | B | S3 | OD-46 / D-22 | 24-25 | new |
| AUD-DB-003 | A | S1 | OD-58, OD-64 / D-21, D-23 | 24-26 | triage/AUD-DB-003 |
| AUD-API-001 | A | S1 | OD-64 / D-23 | 24-26 | triage/AUD-API-001 |
| AUD-DB-002 | A | S1 | OD-58 / D-21 | 24-27 | triage/AUD-DB-002 |
| AUD-DB-013 | B | S2 | OD-58 / D-21 | 24-27 | new |
| AUD-DB-014 | B | S2 | OD-58 / D-21 | 24-28 | new |
| AUD-API-016 | B | S3 | OD-58 / D-21 | 24-28 | new |
| AUD-API-017 | B | S3 | OD-58 / D-21 | 24-28 | new |
| AUD-DB-021 | B | S2 | OD-18 / D-12 | 24-29 | triage/AUD-DB-004 (claim) |
| AUD-DB-004 | A | S1 | OD-18 / D-12 | 24-29 | triage/AUD-DB-004 |
| AUD-BUY-002 | A | S1 | OD-27 / D-12 | 24-30 | triage/AUD-BUY-002 |
| AUD-BUY-004 | A | S1 | OD-28 / D-13 | 24-31 | triage/AUD-BUY-004 |
| AUD-BUY-010 | A | S1 | OD-28 / D-13 | 24-31 | triage/AUD-BUY-010 |
| AUD-EXIT-018 | C | S2 | OD-28 / D-13 | 24-31 (if confirmed) | triage (24-08) |
| AUD-BUY-006 | A | S1 | OD-16 / D-10 | 24-32 | triage/AUD-BUY-006 |
| AUD-BUY-021 | F | S3 | OD-31 / D-11 | 24-32 | new |
| AUD-BUY-017 | F | S3 | OD-31 / D-11 | 24-32 | new |
| AUD-BUY-003 | A | S1 | OD-15 / D-09, D-27 | 24-33 | triage/AUD-BUY-003 |
| AUD-BUY-033 | A | S1 | — / D-52 (UFV-08) | 24-33 | triage/AUD-BUY-033 |
| AUD-BUY-015 | A | S1 | OD-30 / D-14 (UFV-07) | 24-34 | triage/AUD-BUY-015 |
| AUD-BUY-027 | A | S1 | OD-30 / D-14 | 24-34 | triage/AUD-BUY-027 |
| AUD-BUY-019 | F | S3 | OD-33 / D-16 | 24-34 | new |
| AUD-BUY-016 | B | S3 | OD-30 / D-14 | 24-35 | harness.test.ts + scenarios/otherRoutes pins |
| AUD-BUY-028 | A | S1 | OD-30 / D-14, D-15 | 24-35 | triage/AUD-BUY-028 |
| AUD-BUY-007 | A | S1 | — / D-52 | 24-36 | triage/AUD-BUY-007 |
| AUD-BUY-013 | B | S2 | OD-30 / D-14 | 24-36 | new |
| AUD-BUY-032 | B | S4 | OD-30 / D-14 | 24-36 | new |
| AUD-BUY-014 | C | S2 | OD-30 / D-14 | 24-36 (if confirmed) | triage (24-10) |
| AUD-TX-007 | B | S2 | OD-55 / D-17 | 24-37 | triage/AUD-TX-007 |
| AUD-TX-027 | D | S3 | OD-72 (new) / D-18 | 24-37 | new |
| AUD-TX-021 | B | S3 | OD-55 / D-17 | 24-37 | new |
| AUD-TX-010 | B | S2 | OD-55 / D-17 | 24-38 | new |
| AUD-TX-019 | B | S2 | OD-55 / D-17 | 24-38 | new |
| AUD-TX-016 | B | S3 | OD-55 / D-17 | 24-38 | new |
| AUD-TX-018 | C | S2 | OD-55 / D-17 | 24-39 (if confirmed) | triage (24-10) |
| AUD-TX-030 | D | S4 | — / D-52 | 24-39 | scenarios/riskAndFees pin |
| AUD-BUY-018 | F | S3 | OD-32 / D-16 | 24-39 | new |
| AUD-TX-002 | A | S1 | OD-54 / D-04, D-05 | 24-40 | triage/AUD-TX-002 |
| AUD-BUY-025 | A | S1 | — (cites OD-54) / D-52, D-04 | 24-40 | triage/AUD-TX-002 (claim) |
| AUD-EXIT-009 | A | S1 | — (cites OD-54) / D-52, D-04 | 24-40 | triage/AUD-TX-002 (claim) |
| AUD-BUY-001 | A | S0 | OD-26 / D-24 | 24-41 | triage/AUD-BUY-001 |
| AUD-SCRIPTS-004 | F | S2 | OD-69 / D-26 | 24-41 | new |
| AUD-BUY-030 | A | S1 | OD-34 / D-25 | 24-41 | triage/AUD-BUY-030 |
| AUD-DB-009 | G | S2 | OD-57 / D-50 | 24-42 | new |
| AUD-DB-010 | G | S2 | OD-57 / D-50 | 24-42 | new |
| AUD-DB-026 (D-54 finding, new) | addition | executor grades | OD-74 (new) / D-54 | 24-43 | new |
| AUD-DB-006 | addition | S2 | OD-74 (new) / D-54 | 24-43 | triage/AUD-DB-006 |
| AUD-BUY-020 | addition (on OD-27, named by D-12; od_ref null so absent from the SPEC table) | S2 | OD-27 / D-12 | 24-30 | new |
| AUD-EXIT-001 | A | S1 | OD-14 / D-28 | 24-45 | triage/AUD-EXIT-001 |
| AUD-EXIT-026 | B | S4 | OD-43 / D-09 bps, D-32 | 24-45 | new |
| AUD-EXIT-006 | C | S2 | OD-39 / D-34 | 24-45 (if confirmed) | triage (24-08) |
| AUD-EXIT-004 | B | S2 | OD-37 / D-31 | 24-46 | triage/AUD-EXIT-004 |
| AUD-BUY-029 | B | S2 | OD-37 / D-31, D-17 | 24-46 | new |
| AUD-EXIT-024 | B | S3 | OD-37 / D-31 | 24-46 | new |
| AUD-EXIT-011 | C | S2 | OD-43 / D-32 | 24-46 (if confirmed) | triage (24-08) |
| AUD-EXIT-002 | A | S1 | OD-35 / D-29 | 24-47 | triage/AUD-EXIT-002 |
| AUD-EXIT-003 | A | S1 | OD-36 / D-30 (UFV-09) | 24-47 | triage/AUD-EXIT-003 |
| AUD-EXIT-015 | A | S1 | OD-36 / D-30 | 24-47 | triage/AUD-EXIT-015 |
| AUD-EXIT-005 | B | S2 | OD-38 / D-33 | 24-48 | triage/AUD-EXIT-005 |
| AUD-EXIT-021 | B | S2 | OD-38 / D-33 | 24-48 | new |
| AUD-EXIT-007 | A | S1 | OD-40 / D-35 | 24-49 | triage/AUD-EXIT-007 |
| AUD-EXIT-013 | A | S1 | OD-44 / D-37 | 24-49 | triage/AUD-EXIT-013 |
| AUD-EXIT-010 | B | S3 | OD-42 / D-36, D-04 | 24-40 (the shared settle helper classifies exit waits) | new |
| AUD-EXIT-025 | B | S2 | OD-42 / D-36 | 24-50 | new |
| AUD-EXIT-017 | C | S2 | OD-42 / D-36 | 24-50 (if confirmed) | triage (24-09) |
| AUD-EXIT-020 | C | S3 | OD-42 / D-36 | 24-50 (if confirmed) | triage (24-09) |
| AUD-EXIT-023 | C | S3 | OD-42 / D-36 | 24-50 (if confirmed) | triage (24-09) |
| AUD-API-002 | A | S1 | OD-11, OD-51 / D-39 | 24-51 | triage/AUD-API-002 |
| AUD-BUY-011 | A | S1 | OD-29 / D-46 | 24-51 | triage/AUD-BUY-011 |
| AUD-EXIT-008 | A | S1 | OD-41 / D-47 | 24-52 | triage/AUD-EXIT-008 |
| AUD-API-004 | B | S2 | OD-65 / D-48 | 24-52 | new |
| AUD-API-015 | B | S2 | OD-65 / D-48 | 24-52 | new |
| AUD-ANTIRUG-003 | A | S1 | OD-47 / D-40 (UFV-06) | 24-53 | triage/AUD-ANTIRUG-003 |
| AUD-ANTIRUG-004 | A | S1 | OD-45, OD-47 / D-03, D-40 | 24-53 | triage/AUD-ANTIRUG-004 |
| AUD-ANTIRUG-021 | C | S3 | OD-47 / D-40 | 24-53 (if confirmed) | triage (24-07) |
| AUD-ANTIRUG-005 | A | S1 | OD-48 / D-41 | 24-54 | triage/AUD-ANTIRUG-005 |
| AUD-ANTIRUG-018 | A | S1 | OD-48 / D-41 | 24-54 | triage/AUD-ANTIRUG-018 |
| AUD-BUY-036 | D | S3 | — / D-52, D-41 | 24-54 | triage/AUD-BUY-036 |
| AUD-ANTIRUG-006 | C | S2 | OD-49 / D-42 | 24-55 (if confirmed) | triage (24-07) |
| AUD-ANTIRUG-019 | C | S3 | OD-49 / D-42 | 24-55 (if confirmed) | triage (24-07) |
| AUD-ANTIRUG-020 | C | S3 | OD-49 / D-42 | 24-55 (if confirmed) | triage (24-07) |
| AUD-ANTIRUG-010 | B | S2 | OD-50 / D-43 | 24-56 | new |
| AUD-ANTIRUG-008 | B | S2 | OD-52 / D-44 | 24-56 | new |
| AUD-DASH-003 | B | S2 | OD-67 / D-45 | 24-56 | new |
| AUD-SCRIPTS-002 | A′ | S1 | OD-68 / ESC-SCRIPTS-01 (Phase 29) | 24-58 (verify the escalation; its `knownBug` stays, C9 test-row edit in 24-41) | triage/AUD-SCRIPTS-002 |

Waves for the register check (`--through-wave`): 0 = none closed; A = 24-14..24-22; B = 24-24..24-43; C = 24-45..24-56; D = AUD-SCRIPTS-002. Counts: A 21, B 53 (incl. the two D-54 additions, AUD-BUY-020, and AUD-EXIT-010 which closes with the settle helper in 24-40), C 35, D 1 → 107 frozen + 3 additions = 110.

## 13. Decision → plan map (every ruling is recorded in 24-01 before any fix commit, AC-45)

| Ruling | Plans | | Ruling | Plans |
|--------|-------|-|--------|-------|
| D-01 | 24-17, 24-18 | | D-29 | 24-47 |
| D-02 | 24-14, 24-19, 24-31 | | D-30 | 24-13, 24-47 |
| D-03 | 24-19, 24-53 | | D-31 | 24-46 |
| D-04 | 24-16, 24-17, 24-40 | | D-32 | 24-45, 24-46 |
| D-05 | 24-40 | | D-33 | 24-15, 24-48 |
| D-06 | 24-14 | | D-34 | 24-08, 24-11..13, 24-45 |
| D-07 | 24-01, 24-20 | | D-35 | 24-49 |
| D-08 | 24-10, 24-20 | | D-36 | 24-40, 24-49, 24-50 |
| D-09 | 24-33, 24-45 | | D-37 | 24-06, 24-49 |
| D-10 | 24-32, 24-42 | | D-38 | 24-21, 24-22 |
| D-11 | 24-32 | | D-39 | 24-51 |
| D-12 | 24-29, 24-30, 24-41 | | D-40 | 24-13, 24-53 |
| D-13 | 24-31 | | D-41 | 24-54 |
| D-14 | 24-13, 24-34, 24-35, 24-36 | | D-42 | 24-13, 24-55 |
| D-15 | 24-35 | | D-43 | 24-56 |
| D-16 | 24-34, 24-39 | | D-44 | 24-56 |
| D-17 | 24-37, 24-38, 24-46, 24-52 | | D-45 | 24-56 |
| D-18 | 24-01, 24-37 | | D-46 | 24-51 |
| D-19 | 24-05, 24-24, 24-25 | | D-47 | 24-52 |
| D-20 | 24-05, 24-24 | | D-48 | 24-52 |
| D-21 | 24-27, 24-28 | | D-49 | 24-11, 24-13 |
| D-22 | 24-25 | | D-50 | 24-42 |
| D-23 | 24-26 | | D-51 | 24-01, 24-20 |
| D-24 | 24-41, 24-44 | | D-52 | 24-15..24-17, 24-22, 24-33, 24-36, 24-39, 24-40, 24-54 |
| D-25 | 24-41 | | D-53 | 24-01 |
| D-26 | 24-41 | | D-54 | 24-01, 24-43, 24-59 |
| D-27 | 24-33 | | D-55 | 24-11, 24-12 |
| D-28 | 24-13, 24-45 | | | |
