| Plan ID | Objective | Wave | Depends On | Requirements |
|---------|-----------|------|------------|--------------|
| 24-22 | Register every review finding the gap plans fix (113 pre-assigned IDs, so `check.ts --stage phase24` fails until each is fixed), then fix the gate and R9 tooling (G7: CR-18, WR-54..WR-57, plus IN-54, IN-55, IN-57, IN-58) | 1 | — | CAP-17 |
| 24-23 | Settings, database and risk (G5: CR-17, WR-30..WR-35, plus IN-26..IN-31). WR-31 and WR-32 land before the operator's live `npm run db:upgrade` | 2 | 24-22 | CAP-06, CAP-10, CAP-14, CAP-17 |
| 24-24 | Anti-rug detector and WebSocket owner (G1: CR-10..CR-13, WR-18..WR-23, WR-52, plus IN-15, IN-17, IN-18) | 3 | 24-22, 24-23 | CAP-05, CAP-12, CAP-13, CAP-17 |
| 24-25 | Buy path, boot and alerts (G4: CR-01..CR-04, WR-01..WR-04, WR-06, WR-07, plus WR-05, WR-08, IN-04, IN-06, IN-07, IN-08), the T-24-11016 SIGKILL kill-point test, and the WR-01 upgradeable-proxy decision | 4 | 24-24 | CAP-01, CAP-05, CAP-14, CAP-16, CAP-17 |
| 24-26 | Wallet lock, settle and relays (G3: CR-14..CR-16, WR-24..WR-28, plus IN-12, IN-20..IN-25) and the CR-15 lock-identity decision | 5 | 24-23, 24-25 | CAP-10, CAP-11, CAP-17 |
| 24-27 | Exits (G2: CR-05..CR-09, WR-10..WR-14, WR-16, plus WR-15, WR-17, IN-09, IN-10, IN-11, IN-13, IN-14), the IN-11 decision, then the operator's mainnet-fork replay of the real sell code | 6 | 24-26 | CAP-03, CAP-05, CAP-07, CAP-15, CAP-17 |
| 24-28 | API and dashboard (G6: WR-36..WR-40, WR-42, WR-45..WR-51, WR-53, plus WR-41, WR-43, WR-44, IN-36, IN-38..IN-44, IN-48..IN-51), the IN-39 decision, the dashboard rebuild, then the operator's dashboard checks | 7 | 24-26, 24-27 | CAP-05, CAP-12, CAP-17 |
| 24-29 | Close-out: final R9, one full railed suite, `check.ts --stage triage` and `--stage phase24` PASS, the R10 preflight re-run (SPEC AC-60), D-255 ROADMAP wording, the 24-SECURITY.md rows, the disposition file, REQUIREMENTS/STATE/ROADMAP once, and successor seal SEAL-24b | 8 | 24-22, 24-23, 24-24, 24-25, 24-26, 24-27, 24-28 | CAP-01, CAP-02, CAP-03, CAP-04, CAP-05, CAP-06, CAP-07, CAP-08, CAP-09, CAP-10, CAP-11, CAP-12, CAP-13, CAP-14, CAP-15, CAP-16, CAP-17, CAP-18 |

(24-29 depends on all seven earlier gap plans: 24-22, 24-23, 24-24, 24-25, 24-26, 24-27, 24-28.)

Every plan has frontmatter `gap_closure: true`. Executors run one at a time on the main tree (operator rule), so the waves are a strict chain. Each wave exists because of a real file or design dependency (see section 4), not for parallel runs. The shape is the brief's: one plan per group G1..G7 plus a close-out. Registration is folded into the G7 tooling plan, because both concern the same thing: the register and the gates must tell the truth. Threat IDs per plan: 24-22 uses T-24-122NN, 24-23 T-24-123NN, and so on up to 24-29 T-24-129NN. Keep each `<threat_model>` short and specific (ASVS L1, block on high). Keep each plan under about 60 KB: one finding, or a few tightly related findings, per task.

## Shared rules for every gap plan (per-plan planners put these in each plan's `<objective>`)

1. **The planned findings are not "new" bugs under the card's stop rule.** They are registered up front by 24-22 under ruling D-254, with the IDs in the map below. Only a bug found during execution that is missing from this map is new. Register it with the next free ID of its area and your own grade. If it is S0/S1, STOP; otherwise keep going.
2. **Per finding (card `<per_bug>`, D-120), using the register ID, never the review ID.**
   - (a) The RED commit `test(24-NN): <ID> RED ...` adds `test/realpath/triage/<ID>.test.ts` with `knownBug('<ID>', ...)` claims. This folder is the only place a knownBug may live (check.ts:448, 614-670). In the same commit it records `set-triage.ts --id <ID> --phase 24 --outcome confirmed --test-id <ID>`, because check.ts:854-866 fails `--stage triage` when a knownBug cites a finding with no triage record. Precedent: b4b816d8 (AUD-TX-032). 24-22's tracer proves this exact sequence on AUD-SCRIPTS-011.
   - (b) The `behavior(24-NN)` fix, with one `Fixes: <ID>` line per finding.
   - (c) Convert the claim to fixedBug with a `// closes-finding: <ID>` comment and add the edge-case tests the task names. Run that finding's files plus `vitest run --project unit --project integration`.
   - (d) Run `set-triage.ts --outcome fixed --fix-commit <sha>`. Then `check.ts --stage triage` must print RESULT PASS.
   - `check.ts --stage phase24` is expected to FAIL from 24-22 until 24-29. It is not run per finding.
3. **Test the failure the reviewer named, on the genuine mechanism.** Use the real `withNonceLock` and mock only the IO edge. The canonical patterns are `test/unit/bot/buyNonceLock.test.ts` and `test/unit/exitEngine/sellNonceLock.test.ts`. Telegram is stubbed at axios, because the rail refuses `axios.post` under Vitest. Each task names its edge case (listed per plan below).
4. **Verify-command form (proven):** `export PATH="/c/Users/jackc/AppData/Local/nvm/v22.16.0:$PATH"; node node_modules/vitest/vitest.mjs run --project realpath test/realpath/triage/<ID>.test.ts && node node_modules/vitest/vitest.mjs run --project unit --project integration`, and `node node_modules/ts-node/dist/bin.js .planning/audit/tools/check.ts --stage triage`. Every `<automated>` command needs a `<fails_when>`.
5. **Not done (D-120):** revert proofs, proof records, mutation runs, the flip gate, a per-plan full or realpath suite, AC-10 repeats, review records, STATE/ROADMAP edits per plan. 24-29 is the only plan that edits STATE.md, ROADMAP.md, REQUIREMENTS.md, 24-SECURITY.md and 24-REVIEW-DISPOSITION.md.
6. **Schema changes** go through hand-written steps in `src/utils/dbSchema.ts`, followed by an R9 run on a copy of the baseline backup, never under `data/`. No ORM schema-push gate applies (no Prisma/Drizzle/Payload/Supabase/TypeORM paths). A new step takes the next version after HEAD's; never hard-code 18 or 19 across plans.
7. **Probes:** COVERAGE.md's "no external API integration" declaration still holds. WR-07 bounds the existing GoPlus/Mudra calls and CR-02 changes the existing Telegram send; no new integration. The assumption-delta candidate is CR-15 in 24-26 (record `assumption_delta_decision` after its checkpoint).

## 1. Assignment

### 24-22: Registration and tooling (G7), wave 1

- **Fixes:** CR-18 → AUD-SCRIPTS-011 · WR-54 → AUD-SCRIPTS-012 · WR-55 → AUD-SCRIPTS-013 · WR-56 → AUD-SCRIPTS-014 · WR-57 → AUD-SCRIPTS-015 · IN-54 → AUD-SCRIPTS-016 · IN-55 → AUD-SCRIPTS-017 · IN-57 → AUD-SCRIPTS-018 · IN-58 → AUD-SCRIPTS-019.
- **Registration (owned here only).** Write one finding JSON per ID in the map below (113 IDs), graded by the executor. Use `found_phase` "24" and `owner_phase` "24". `od_ref` points at the decided card of the mechanism the finding corrects. Name D-254 as the scope ruling in the record.
  - Add a `.planning/audit/inputs/phase24-population.json` `additions` row per ID: `{id, ruling, card, wave: "D", severity}`. Each row cites the card's own Phase 24 ruling, following the AUD-TX-032 precedent: ruling D-03 on card OD-45.
  - Where needed, append the IDs to those cards' `findings` lists in `.planning/audit/decisions/OD-*.json`. This satisfies rule 8 (check.ts:1589-1606) and keeps S0/S1 entries out of the triage population (`phase24Ruled`, check.ts:1870-1874).
  - Required end state: `check.ts --stage triage` prints RESULT PASS, and `check.ts --stage phase24` FAILs, naming every unfixed addition.
  - The planner verifies the mechanism against check.ts, set-triage.ts and lib.ts (including `inputs/phase24-ruling-map.json` consistency). Use the IDs verbatim. If one already exists, STOP.
- **Tracer (Task 1).** Register AUD-SCRIPTS-011 alone and take CR-18 end to end: register, RED with a confirmed triage record, fix, fixedBug, set-triage fixed, triage PASS, and phase24 showing that one addition closed. This proves the register-to-closure path before the other 112 rely on it. Task 2 registers the other 112.
- **Files:** the 113 new `.planning/audit/findings/*.json`; `.planning/audit/inputs/phase24-population.json`; `.planning/audit/decisions/OD-*.json` (only the cards that must list IDs); `scripts/revert-proof.ts`; `scripts/check-knownbug-flips.ts`; `scripts/check-real-db-migration.ts`; `scripts/db-upgrade.ts`; `scripts/check-commit-taxonomy.ts`; `scripts/fork-capture.ts`; `test/realpath/triage/AUD-SCRIPTS-011..019.test.ts`; the existing self-tests of these scripts.
- **Edge cases:**
  - CR-18: a `kind: finding` record with `fixCommits: []`, no `provedAt` and two clean GREEN runs is INVALID. Every committed proof record stays PROOF VALID, and `--stage phase24` reports no new problem on earlier entries.
  - WR-54: a run where every assertion passes but one unhandled rejection occurs is not FLIPS OK (exit status and `report.success` are read).
  - WR-55: on a 7→17 range, a changed `lp_baseline`/`db_meta` content or a zero-amount status flip fails R9. Entry 9's count checks run whenever 9 is in the range.
  - WR-56: R9 runs the real sequence through one function shared with db-upgrade.ts: `BEGIN EXCLUSIVE`, `migrateSchema`, `runLegacyDataUpgrade`, `COMMIT`. Risk facts are compared with `mainnet` folded into `eth`. It runs on a copy only.
  - WR-57: each of these is reported `ratification-invalid` with its reason: short SHA, upper-case hex, two spaces, lower-case key, trailing text, a non-descendant side-branch ratifier, a `behavior:` merge carrying `Ratifies:`.
  - IN-54: a rename that throws after COMMIT prints the upgraded line plus a WARNING, closes the connection and exits 0.
  - IN-55: with `GIT_DIR` set to another repo, `headBody` still reads this repo.
  - IN-57: a `poolHint` that is not among the receipt's Burn pools throws.
  - IN-58: a concurrent R9 run's live `r9-work-*` folder survives the other run's sweep.
- **Carried here:** IN-52, IN-53, IN-56, IN-59 (section 3).
- **Hand-off for 24-29:** WR-57's fix commit (evidence that closes T-24-12002).
- **Checkpoints:** none (`autonomous: true`).

### 24-23: Settings, database and risk (G5), wave 2

- **Fixes:** CR-17 → AUD-DB-028 · WR-30 → AUD-DB-029 · WR-31 → AUD-DB-030 · WR-32 → AUD-DB-031 · WR-33 → AUD-DB-032 · WR-34 → AUD-DB-033 · WR-35 → AUD-ROOT-012 · IN-26 → AUD-DB-034 · IN-27 → AUD-DB-035 · IN-28 → AUD-DB-036 · IN-29 → AUD-DB-037 · IN-30 → AUD-DB-038 · IN-31 → AUD-DB-039.
- **Tracer:** WR-32. `migrateSchema` becomes atomic, nesting as a SAVEPOINT under db:upgrade's BEGIN EXCLUSIVE, and each step stamps its own `user_version`. Proven with the fixed R9 on a copy of the baseline backup.
- **Required statement in the plan:** the operator's live `npm run db:upgrade -- --backup-root C:/Users/jackc/crypto-snipe-bot-backups` (schema 7 → final) must not run before WR-31 and WR-32 are committed, together with IN-26 and IN-27, which change the same upgrade. 24-29 records when it is safe.
- **Order inside the plan:** WR-34 comes before CR-17. WR-34 registers `MEV_CONFIRM_WINDOW_MS`, `MEV_CONFIRM_POLL_MS`, `MEV_SELL_MAX_PRIORITY_FEE_GWEI`, `MEV_BUY_MAX_PRIORITY_FEE_GWEI` and `MEV_BUY_TARGET_BLOCKS` in `ENV_NUMBER_SPECS`, reads them through `readEnvNumber`, and deletes `parsePositiveInt`/`parsePositiveNumber`/`parsePositiveIntClamped`. CR-17 then reads them through the parser.
- **CR-17:**
  - Raise the minimums of `WATCHDOG_BUDGET_MS`, `NONCE_LOCK_PRIORITY_WAIT_MS` and `NONCE_LOCK_WAIT_MS` to the invariants their own descriptions state. Any default change cites AUD-DB-028.
  - Add a cross-key rule that runs in both `assertEnvNumbers` and `collectEnvProblems`: `WATCHDOG_BUDGET_MS > MEV_CONFIRM_WINDOW_MS + RPC_TIMEOUT_MS`.
  - This is the one shared boot check. 24-27's CR-07 extends it to the exit-ladder bound.
- **IN-31:** the gas of reverted public transactions counts in daily loss. Record it on the intent or exit-attempt row (a schema step only if no column exists; then R9). Recording calls go at the sites: the `src/bot.ts` deliberate public leg, the `src/utils/privateApproval.ts` public fallback approval and the `src/exitEngine.ts` public fallback. Only those call sites change in those files.
- **Files:** `src/utils/envNumber.ts`; `src/utils/mevStrategies/reconciliation.ts` and `src/utils/mevStrategies/flashbots.ts` (WR-34 parsing only); `src/utils/db.ts`; `src/utils/dbPath.ts`; `src/utils/dbSchema.ts`; `src/riskManager.ts`; `src/utils/redact.ts`; `scripts/db-upgrade.ts` (IN-26); `.env.example`; `src/preflight.ts` (only if `collectEnvProblems` reporting lives there); the IN-31 call sites above; tests.
- **Edge cases:**
  - CR-17: `WATCHDOG_BUDGET_MS=60` and `NONCE_LOCK_PRIORITY_WAIT_MS=1000` are refused by name at boot and in preflight.
  - WR-30: `ANTIRUG_LP_REMOVAL_PCT=100` is refused (max 99, mirroring the exit-percent cap).
  - WR-31: the refuse-older-schema load of a WAL temp copy leaves the main file and the `-wal` bytes unchanged. The decision is made before the read-write open.
  - WR-32: a run that fails at step 13, then a re-run, leaves `amount_in` not multiplied.
  - WR-33: a pending position with NULL `position_token_units` after a partial sell counts its full cost as deployed.
  - WR-34: `45s`, `2.5.0` and `abc` are refused.
  - WR-35: the `.env.example` note says per currency (AC-62 sync test).
  - IN-26: db:upgrade claims `owner_wallet` inside its exclusive transaction (D-08).
  - IN-27: an orphan `exit_state` row gives a named refusal before the v13 rebuild.
  - IN-28: the key is masked with and without `0x`, and every `isSecretEnvName` value is masked inside text.
  - IN-29: `STALE_WARN_SEC > STALE_ERROR_SEC` is refused.
  - IN-30: a failed probe copy is retried once, then fails closed. The live file is never opened.
  - IN-31: one reverted public transaction's gas appears in the chain's daily loss.
- **Carried here:** IN-32, IN-33, IN-34.
- **Checkpoints:** none (`autonomous: true`).

### 24-24: Anti-rug detector and WebSocket owner (G1), wave 3

- **Fixes:** CR-10 → AUD-ANTIRUG-028 · CR-11 → AUD-ANTIRUG-029 · CR-12 → AUD-ANTIRUG-030 · CR-13 → AUD-TX-033 · WR-18 → AUD-ANTIRUG-031 · WR-19 → AUD-ANTIRUG-032 · WR-20 → AUD-ANTIRUG-033 · WR-21 → AUD-ANTIRUG-034 · WR-22 → AUD-ANTIRUG-035 · WR-23 → AUD-TX-034 · WR-52 → AUD-BUY-042 · IN-15 → AUD-ANTIRUG-036 · IN-17 → AUD-TX-035 · IN-18 → AUD-ANTIRUG-037.
- **Tracer:** CR-10. Resume registers every position with a defer option, then runs one backfill per chain in Step 4 from the boot checkpoint. Test: two or more positions at restart, with the rug on the second (and a Step 3b re-baselined one).
- **Task groups:**
  - CR-11 + CR-12 + IN-18 (evaluation and confirm gate): `unknown` keeps the event open and holds the checkpoint; re-evaluation runs within `retryBlocks` and alerts once when exhausted; a V3 grace `unknown` is re-queued; the gate re-arms on a re-read error; the confirm block is computed inside the handler, or the claim is released on a throw; the contained `on('block')` pattern is used at detector.ts:~2476 and ~2789.
  - WR-18 + WR-21 + WR-20 (checkpoint advance): the checkpoint advances only with live coverage, otherwise a one-time `[ANTI-RUG UNPROTECTED]` alert; the gap starts open at boot; the checkpoint is held below any event with a pending gate or escape, or pending escapes are persisted and resumed.
  - CR-13 + WR-23 (WebSocket owner): `create()` gets the RPC_TIMEOUT_MS opening deadline; anti-rug reads `reconnecting`/`isUp` at registration; `#finishAttempt` checks `readyState`, and a drop during an attempt bumps the generation.
  - WR-19 + IN-17 (owner `lastLiveBlock`): `lastLiveBlock` holds only blocks seen on the socket; the reconnect backfill overlaps a few blocks; each subscriber keeps its own backfilled-through mark, with retry or an alert.
  - WR-22: one HTTP poller per chain with a stored handle; health drops to `unprotected` and alerts after 3 failed intervals.
  - WR-52: `onRestart` branches on `ctx.wsOwner` alone.
  - IN-15: `pair` is the registered pool, and `destination` gets its own field.
- **Edge cases:**
  - CR-11: one RPC error at evaluation (V2 and V3).
  - CR-12: one RPC error at the gate re-read, and a `getBlockNumber` failure after `claim()`.
  - CR-13: a first handshake that stalls after TCP accept (no open, no close).
  - WR-23: a socket that opens, then closes before `#finishAttempt`.
  - WR-18: a failed re-attach after a reconnect.
  - WR-21: a heartbeat before the first backfill.
  - WR-20: a restart while an escape is pending.
  - WR-22: N registrations leave one poller.
  - WR-52: Start pressed mid-reconnect.
- **Files:** `src/anti-rug/detector.ts`; `src/anti-rug/exitTrigger.ts` (IN-15 only); `src/utils/provider.ts`; `src/bot.ts` (resume Steps 3/3b/4 near 5040-5084, and `onRestart` near 3692-3701 only); tests.
- **Carried here:** IN-16, IN-19.
- **Checkpoints:** none (`autonomous: true`).

### 24-25: Buy path, boot and alerts (G4), wave 4

- **Fixes:** CR-01 → AUD-BUY-043 · CR-02 → AUD-DB-027 · CR-03 → AUD-BUY-044 · CR-04 → AUD-BUY-045 · WR-01 → AUD-BUY-046 · WR-02 → AUD-BUY-047 · WR-03 → AUD-BUY-048 · WR-04 → AUD-BUY-049 · WR-06 → AUD-BUY-050 · WR-07 → AUD-BUY-051 · WR-05 → AUD-BUY-052 · WR-08 → AUD-BUY-053 · IN-04 → AUD-BUY-054 · IN-06 → AUD-BUY-055 · IN-07 → AUD-BUY-056 · IN-08 → AUD-BUY-057.
- **Tracer:** CR-03. `refuseDeliberateAtSign` and `isChainStopped` run at the top of the public-leg lock body, with `excludeReservation` so the buy's own intent does not count. Test: Pause, or a breaker trip, during the private leg of a deliberate buy; nothing public is sent.
- **Task groups:**
  - CR-03 + WR-03 + the deliberate private attempt-2 part of WR-02 (guards at signing time): a null claim means refused as `chain-stopped`.
  - CR-04 + the snipe part of WR-02 (a new signature is refused at the claim, inside the lock and on every rebuild through `cappedBuyBuilder`):
    - refused when `isShuttingDown()`, paused or stopped;
    - `runShutdownCleanup` stops every registered HTTP poller before it waits on drains.
  - CR-01 + IN-04 + WR-06 (boot containment):
    - anti-rug resume is contained per position and per chain, with a per-block retry and an alert;
    - after step 4, a boot failure goes to the alert and `beginControlledShutdown`, not `escalateStartupFailure`;
    - `void wsPool.on(...).catch` is used;
    - signal handlers install at `createBootShutdown`;
    - DEX listeners start after the intent reconcile, or `claimBuy` is gated on boot complete. This wraps the resume structure 24-24 rebuilt.
  - CR-02 (alerts): on HTTP 400, both notifier send paths resend without `parse_mode`; error text goes through `sanitizeReason` in `escalate`, `onUnhandledRejection`, `onUncaughtException` and `alertAntiRugNotArmed`. Test: Telegram rejects legacy Markdown with a 400, stubbed at axios.
  - WR-04 (arming): the exit monitor starts whenever `dex` is known; anti-rug resolves the pool via `poolForTrade` and retries per block.
  - WR-01: EIP-1167 decode; beacon slot plus `implementation()`; a DELEGATECALL with no resolvable implementation fails closed (`delegatecall-proxy-unscanned`); the decision below comes first.
  - WR-07 + IN-06 (safety bank): GoPlus and Mudra go through `withTimeout(rpcTimeoutMs())`, with a single attempt considered for the lock read; `isKnownBadTokenForChain` fails closed.
  - WR-05 + IN-07 (alpha routing):
    - every fee tier and DEX is tried before `'no-pair'`;
    - handlers return `'evaluated' | 'skipped-transient'`;
    - an address is marked processed only on `'evaluated'`.
  - WR-08: delete the intent-less `submitBuyTx` branch and make `intent` required (D-ROLLBACK).
  - IN-08: the real attempt count is passed, or the field is dropped.
- **T-24-11016 (behaviour-unverified item, own task, test only).** Build the railed child-process SIGKILL kill point: AC-33, KP closed-before-row. Then restart on the same temp database. Expect exactly one tracked position, armed, and no duplicate buy, via `selectClosedBeforeRowIntents`. A missing harness capability goes under `test/realpath/harness/**` as an additive, self-tested commit of its own. If the test fails, that is a new finding: register it; if S0/S1, STOP. It sits here because WR-06 changes the boot reconcile order this test restarts through.
- **Files:** `src/bot.ts`; `src/main.ts`; `src/utils/notifier.ts`; `src/utils/honeypot/bytecodeScan.ts`; `src/utils/honeypot/sanitize.ts` (if extended); `src/utils/safetyProviders/goplus.ts`; `src/utils/safetyProviders/mudra.ts`; `src/utils/tokenSafety.ts`; `src/alphaDrop.ts`; `src/telegramListener.ts`; `src/chainStop.ts` (only if a stop-all-pollers export is needed); the realpath kill-point test and any harness addition; tests.
- **Checkpoint:decision (before the WR-01 task), on the upgradeable-proxy residual (D-STOP-THE-LINE, raised by the review):**
  - (A) Treat an upgradeable proxy (EIP-1967 with an upgrade admin, or a beacon) as mutable and refuse the buy. Recommended: the owner can swap in a sell-blocking implementation after the buy, the HONEY-12 attack.
  - (B) Keep the D-14 ruling as built: scan the current implementation only, with the mechanical WR-01 fixes either way.
  - Money: A skips more launches; B keeps buying proxies whose owner can later block sells.
  - `autonomous: false`.
- **Carried here:** WR-09, IN-01, IN-02, IN-03, IN-05.

### 24-26: Wallet lock, settle and relays (G3), wave 5

- **Fixes:** CR-14 → AUD-TX-036 · CR-15 → AUD-TX-037 · CR-16 → AUD-TX-038 · WR-24 → AUD-TX-039 · WR-25 → AUD-TX-040 · WR-26 → AUD-TX-041 · WR-27 → AUD-TX-042 · WR-28 → AUD-TX-043 · IN-20 → AUD-TX-044 · IN-21 → AUD-TX-045 · IN-22 → AUD-TX-046 · IN-23 → AUD-TX-047 · IN-24 → AUD-TX-048 · IN-25 → AUD-TX-049 · IN-12 → AUD-EXIT-029.
- **Tracer:** CR-14. The Flashbots taker keeps checking `priorHashMined` until `waitUntilCannotLand` passes, then re-signs on a fresh nonce, or `submitWithReconciliation` gets `priorHashes`. Test: a Flashbots taker where the lender mines at the first target block +1 and +2; the anti-rug sell is still made.
- **Task groups:**
  - CR-14 + CR-16 + IN-24 (lost race read from chain truth):
    - `freshNonce` is exported from reconciliation.ts and used at passthrough.ts:~268, flashbots.ts:~347 and bloxroute.ts:~197;
    - `payload.hashes` becomes a getter over the lender's live hashes plus `takeoverHashes`;
    - edge case: a cached nonce read.
  - CR-15: the decision below comes first. Edge case: a chain-B anti-rug op taking a chain-A settle.
  - WR-24: the lock is held until the nonce is decided (D-04). For passthrough, a broadcast TIMEOUT is settled from the signed raw; for bloXroute, the final attempt is settled before the helper throws.
  - WR-25 + WR-26 (lender ladder):
    - a takeover hash records its last valid block, and a dead Flashbots hash no longer closes the lender's ladder;
    - hashes are deduplicated and `onSigned` runs only for new ones;
    - a failed replacement broadcast raises `lastBid`, sets `blocked`, marks stuck and alerts under `tx.replace.broadcast-failed`.
  - WR-27: `findConsumer` returns an `incomplete` state; a null `startBlock` scans `MAX_SCAN_BLOCKS`.
  - WR-28: settle alerts are not awaited inside the lock (`void alert().catch`). The fix stays in txSettle.ts; notifier.ts belongs to 24-25.
  - IN-12 + IN-21 (waiter lifecycle): `whenAntiRugUpgradeRequested` returns a disposer; one yield promise and one upgrade promise per settle are raced on every poll.
  - IN-20: `release()` clears the holder before any fallible read.
  - IN-22: the strategies pass `broadcast?.finality?.alert` to the helper.
  - IN-23: a taker transaction with the same target, data and value reports `mined` with `replaced: true`.
  - IN-25: chainId comes from `provider.getNetwork()`; the public tip is clamped to the leg's tip ceiling.
- **Prohibition focus:** every new or re-sign path stays inside `withNonceLock` (census).
- **Files:**
  - `src/utils/txSettle.ts`; `src/utils/nonceAuthority.ts`;
  - `src/utils/mevStrategies/flashbots.ts`, `passthrough.ts`, `bloxroute.ts`, `reconciliation.ts`;
  - `src/utils/txManager.ts` (only if CR-14 needs it); `src/utils/exitManager.ts` (IN-12);
  - `src/exitEngine.ts` (CR-15: `takeoverInput` / `nonceLockOptsForExit`);
  - under option B only, every `withNonceLock` call site: `src/bot.ts` (5), `src/exitEngine.ts` (12), `src/utils/privateApproval.ts` (2), `src/anti-rug/detector.ts` (1), `src/utils/txSettle.ts` (1);
  - `src/api/routes/health.ts` (only if the stuck-mark shape changes);
  - tests.
- **Checkpoint:decision (before the CR-15 task), on the wallet lock's identity (the review asks for a ruling; none exists):**
  - (A) Keep one lock per wallet address across chains and make the takeover chain-aware: the waiter carries its chain, a settle lends only to a same-chain op, a taker refuses a grant whose `payload.chain` differs, and stuck marks are keyed `chain:wallet` (the review's fix).
  - (B) Key the lock and the stuck marks by `chain:wallet`, so each chain's nonce space has its own lock. Cross-chain lending becomes impossible by construction, and no chain waits behind another chain's op. Recommended.
  - Money: on ETH only, nothing changes. With a second chain, A still queues a chain-B anti-rug sell behind a chain-A buy escalation (bounded by the priority lane), while B removes that wait.
  - Record `assumption_delta_decision`: B = promote, A = add-alongside.
  - `autonomous: false`.
- **Carried here:** WR-29.

### 24-27: Exits (G2) and the fork replay, wave 6

- **Fixes:** CR-05 → AUD-EXIT-030 · CR-06 → AUD-EXIT-031 · CR-07 → AUD-EXIT-032 · CR-08 → AUD-EXIT-033 · CR-09 → AUD-EXIT-034 · WR-10 → AUD-EXIT-035 · WR-11 → AUD-EXIT-036 · WR-12 → AUD-EXIT-037 · WR-13 → AUD-EXIT-038 · WR-14 → AUD-EXIT-039 · WR-15 → AUD-EXIT-040 · WR-16 → AUD-EXIT-041 · IN-09 → AUD-EXIT-042 · IN-10 → AUD-EXIT-043 · IN-11 → AUD-EXIT-044 · IN-13 → AUD-EXIT-045 · IN-14 → AUD-EXIT-046. WR-17 has no register ID: CR-05's rewrite deletes its dead clamps.
- **Tracer: CR-07.** Each exit's give-up signal is sized from its own ladder: `dashboardSellBudgetMs(ctx, privateAttemptBudget(reason))` + margin, from exitBudget.ts, for the worker watchdog and for `antiRugBudgetMs()`.
  - The ladder is sized as it stands after 24-26 (CR-14 lengthens the taker's wait).
  - Extend 24-23's cross-key boot and preflight check so a `WATCHDOG_BUDGET_MS` below the bound is refused.
  - The D-93 run-hold stays bounded "by the exit's own watchdog" (D-93's text).
  - Correct the `.env.example` description.
  - Edge case: a missed private attempt under the default watchdog still signs the public fallback, for an anti-rug exit and for a routine exit.
- **CR-05 + CR-06 + WR-17 are one change (D-250, done as written).** Use `sellQuoteForFloor` with the position `ref` and `floorFromQuote` with refusal, returning `{sent:false, cause}`. Add `'v2-fallback-no-floor'` to `NonClosingReason` and `nonClosingAlertText`. Handle `!sent` at the caller (near 3157-3165) and in `rebuildAntiRug`. Delete `computePublicMinOut`'s `return 0n` branches. On refusal: nothing is sent, the position stays held and armed, and the refusal is logged and alerted. Edge cases:
  - a 0 quote and a floor that rounds to 0, for every exit reason: routine, `operator-sell`, `operator-emergency`, `anti-rug`;
  - a 7% taxed V2 token's fallback floor is executable.
- **Other task groups:**
  - CR-08: `rearmPollIfHeld` in the sell-lock refusal branch for non-anti-rug reasons, plus a backstop in `executePartialSell`'s finally. Edge case: a partial sell holds the sell lock when a force-sell or Emergency press arrives.
  - CR-09 + IN-09 (no-double-sell guard): the guard runs inside the lock, or the nonce is reserved. `decideExitAttempt` reads `latest > nonce`, with every own hash past its last target block and no own receipt, as not-landed. `lock-wait-ended` after a signature routes to a counted `nonClosing`. Edge case: a buy or approval takes the freed nonce in the guard window.
  - WR-10: sell escalations get a `rebuild`, so attempt 2 has a fresh deadline.
  - WR-11: a landed sell resets `exit_failure_count` and the in-memory counter. `still-held-after-sell` is a landed sale: it resets and does not count. The code's own "consecutive" wording and the pause alert decide this.
  - WR-12 + WR-13 (upgrades): `adoptUpgrade()` runs right before the fallback, which is priced with `exitSettleLeg`. A pending upgrade with an aborted signal takes the new requester's handoff and signal.
  - WR-14 + WR-16 (approvals): `preempted-by-antirug` in `ensureApproval` throws `ExitPreemptedByAntiRug`. The takeover approval does reset-first on the lent nonce for a short non-zero allowance.
  - WR-15 + IN-10 (closing): a partial sell that empties the balance tears down the position. The close-pending branch frees in-memory state. Boot removes orphan `exit_state` rows once their attempt has resolved landed.
  - IN-13: one slippage function for both Emergency legs (D-48); boot refuses `MEV_SELL_ANTIRUG_SLIPPAGE_PCT` below 0.01.
  - IN-14: `alertNoWait` at the five `void sendCtxAlert` sites.
- **Checkpoint:decision (before the IN-11 task), because D-28 reserved the passthrough anti-rug 0 floor for an operator revisit:**
  - (A) Refuse the 0 floor on passthrough chains now and use the anti-rug slippage floor (the review's fix).
  - (B) Boot refuses an enabled passthrough chain until D-28 is revisited, lifted by the code change that implements that ruling and not by a flag. Recommended: it enforces D-28 as written and changes nothing on ETH.
  - (C) Leave it to the D-28 revisit.
  - Money: A can leave a rugged position unsold when a sandwich exceeds 15%; B blocks BSC/Base/Arbitrum until the ruling; C keeps a sandwichable public sell at amountOutMin 0 on those chains.
- **Checkpoint:human-action (last task): the fork replay.**
  - The operator runs the mainnet-fork replay of the bot's real sell code: calldata and accounting only (D-EVIDENCE-BAR), the LADYS and rug fixtures, at a pinned block, under the rails.
  - It runs after CR-05/06/07 and after 24-26's takeover changes.
  - It writes a fresh fork record beside 24-FORK-POSTFIX.json, which is now stale. Agents never run it.
  - `autonomous: false`.
- **Files:** `src/exitEngine.ts`; `src/utils/exitManager.ts`; `src/utils/privateApproval.ts`; `src/anti-rug/exitTrigger.ts`; `src/utils/exitWatchdog.ts`; `src/utils/exitBudget.ts`; `src/utils/txManager.ts` (WR-10); `src/utils/envNumber.ts` and `.env.example` (CR-07 bound and IN-13); `src/preflight.ts` (if the bound is reported there); `src/bot.ts` (IN-10 boot cleanup only, if it lives in resume); tests; the new fork record file.

### 24-28: API and dashboard (G6) and the dashboard checks, wave 7

- **Fixes:** WR-36 → AUD-API-019 · WR-37 → AUD-API-020 · WR-38 → AUD-API-021 · WR-39 → AUD-API-022 · WR-46 → AUD-API-023 · WR-47 → AUD-API-024 · WR-51 → AUD-API-025 · IN-36 → AUD-API-026 · IN-38 → AUD-API-027 · IN-39 → AUD-API-028 · IN-40 → AUD-API-029 · IN-41 → AUD-API-030 · IN-42 → AUD-API-031 · WR-40 → AUD-DASH-012 · WR-42 → AUD-DASH-013 · WR-45 → AUD-DASH-014 · WR-48 → AUD-DASH-015 · WR-49 → AUD-DASH-016 · WR-50 → AUD-DASH-017 · WR-53 → AUD-DASH-018 · WR-41 → AUD-DASH-019 · WR-43 → AUD-DASH-020 · WR-44 → AUD-DASH-021 · IN-43 → AUD-DASH-022 · IN-44 → AUD-DASH-023 · IN-48 → AUD-DASH-024 · IN-49 → AUD-DASH-025 · IN-50 → AUD-DASH-026 · IN-51 → AUD-DASH-027.
- **Tracer:** WR-36. Each position is contained, and the job-level catch finalizes every non-final state. Test: one position throws; every later position is still attempted; the job finishes; a later press gets a working job.
- **Task groups:**
  - WR-37 + WR-38 + IN-41 (emergency job):
    - a reused press merges newly selected pending trades as `queued` and returns `addedCount`;
    - `blockingMark(chain, wallet)` reads 24-26's chain-keyed stuck marks;
    - a "waiting for the lock" state comes from the ticket or the nonce authority.
  - WR-39 (budget window): the budget is re-checked immediately before signing, per D-06 (an abandoned exit never signs later). This is a small `src/exitEngine.ts` edit near 3027-3046, and the late writer always records the final outcome.
  - WR-40 + IN-42 + WR-44 + WR-45 (pause truth):
    - `paused: false` and `pauseError` are shown to the operator;
    - a second press keeps the first `pausedAt`;
    - Resume resets on a pause change and shows an error line;
    - a 503 from GET /pause is applied as "pause state unknown: treat as paused".
  - WR-41 + WR-43 + IN-50 (job panel and socket lifecycle):
    - polling stops after 5 consecutive 404s; Close is always rendered;
    - nothing is polled after unmount;
    - `GET /api/controls/jobs/current` is read on mount;
    - ChainControls uses `useWs()`; there is no reconnect after unmount;
    - a REST result older than the last push is ignored.
  - WR-42 + WR-49 + WR-50 + IN-48 (protection truth): the Stop note, the monitor tile empty state, the breaker headline and banner wording are derived from the real state; there is one anti-rug tile per enabled chain.
  - WR-47 + IN-40 + IN-49 (position identity): `tradeId = trade.buy_id`; `storedPositionDex`; a bigint `valueWei`; `rowKey` by `tradeId`; no "(0 attempts)" badge; `tradeId` typed `number | null`.
  - WR-48 + WR-51 + IN-38 (figures): "P&L unavailable" when the value is null; 24h P&L from sell-side events in the window; exposure published per currency.
  - WR-46: a socket `'error'` listener is attached first in the upgrade handler.
  - IN-36: `/health` keeps liveness and counts only; `stuckWallets` and `antiRug` move behind an authenticated detail route, which the dashboard reads.
  - IN-43: `Array.isArray` guards, an `outcome.position` guard and a top-level ErrorBoundary.
  - IN-44 (copy-state part only): "copied" shows only after a successful clipboard write.
  - IN-51: an in-flight flag disables Confirm; the error shows in the dialog.
  - WR-53 (dashboard build):
    - add `"noEmit": true` to `dashboard/tsconfig.json`;
    - delete the 38 git-ignored shadow `.js` copies (`git ls-files --others --ignored --exclude-standard dashboard/src`; they are untracked, never in `files_modified`);
    - rebuild the git-ignored `dashboard/dist` locally (`tsc -b && vite build`);
    - optionally add a stale-dist warning.
- **Checkpoint:decision (before the IN-39 task), on a chain Stop that does not survive a restart. The pause-error part is fixed either way: catch it, still broadcast, answer `{ok:true, warning}`.**
  - (A) Persist each chain's Stop, so it survives a restart until Start. Recommended. It may need a schema step plus an R9 run on a backup copy.
  - (B) Keep the Stop in memory and alert at boot that the stops were cleared.
  - Money: A never buys on a chain the operator stopped; B resumes buying after a crash or restart, with an alert.
- **Checkpoint:human-verify (last task, after the rebuild): the four `human_verification` checks of 24-VERIFICATION.md (24-20 SUMMARY checklist).**
  1. The rebuilt served UI is the Phase 24 UI.
  2. The 24-18 Stop/Start note and Emergency Sell All pressed twice: banner, job panel states, one job.
  3. The 24-19 breaker banner and reset dialog on a seeded test database.
  4. The 24-19 dry-run panel on a seeded test database at 127.0.0.1.
  - The checklist names the fixed WR-40/41/42/44/45/50 and IN-43/44 behaviours to look at.
  - `autonomous: false`.
- **Files:**
  - `src/api/emergencyJob.ts`; `src/api/routes/controls.ts`; `src/api/ws/handler.ts`;
  - `src/api/server.ts` (only to mount the detail route); `src/api/helpers/positions.ts`;
  - `src/api/routes/health.ts`, `risk.ts`, `chains.ts`, `antiRug.ts`; `src/chainStop.ts`;
  - `src/exitEngine.ts` (WR-39 only); `src/utils/db.ts` and `src/utils/dbSchema.ts` (IN-39 option A only);
  - `dashboard/tsconfig.json`; `dashboard/src/pages/ChainControls.tsx`, `Overview.tsx`, `RiskExposure.tsx` (only if IN-38's per-currency figure is shown there);
  - `dashboard/src/components/EmergencyJobPanel.tsx`, `PauseBanner.tsx`, `PositionTable.tsx`;
  - `dashboard/src/components/anti-rug/AntiRugMonitorTile.tsx`, `CircuitBreakerBanner.tsx`, `FrontrunDistributionPanel.tsx`;
  - `dashboard/src/lib/emergencyJob.ts`; `dashboard/src/hooks/useWebSocket.ts`; `dashboard/src/types/api.ts`;
  - `test/unit/dashboard/**`; the triage tests.
- **Carried here:** IN-35, IN-37, IN-45, IN-46, IN-47, plus the polish parts of IN-44 and IN-49 (section 3).

### 24-29: Close-out, wave 8

- **Tracer:** register truth end to end. `check.ts --stage phase24` (through wave D) prints PASS, with every one of the 113 additions closed by its D-120 fix and failing-test commits. `check.ts --stage triage` prints RESULT PASS. AUD-SCRIPTS-002 is still closed by escalation ESC-SCRIPTS-01 to Phase 29.
- **Tasks:**
  - Final R9 on the final schema (7 → final) on a copy of the baseline backup, using 24-22's real `db:upgrade` sequence.
  - One full railed suite run, in the 24-20/24-21 form. This is the only full run of the round.
  - The R10 operator preflight re-run on the real `.env`, as a checkpoint:human-action. SPEC AC-60 requires a PASS after the last behaviour commit, and this round adds behaviour commits and stricter settings (CR-17, WR-30, WR-34, IN-13, IN-29, CR-07). Rehearse first on a schema-7 copy, as 24-21 did. `data/` must be proven untouched. Record the run in a fresh R10 record beside `24-R10-PREFLIGHT.json`.
  - D-255: rewrite ROADMAP Phase 24 success criterion 1 to the D-61/D-120/D-252 rule: a failing real-path test commit before each fix commit, one full suite run at the end, no independent re-run of each proof. REQUIREMENTS.md line 40 states the same rule; align it in the same commit and note that it is D-255's rule.
  - 24-SECURITY.md: close T-24-11805 with CR-05's fix (AUD-EXIT-030, from 24-27) and T-24-12002 with WR-57's fix (AUD-SCRIPTS-015, from 24-22).
  - 24-REVIEW-DISPOSITION.md: set every row to `fixed`, naming the register ID, or `deferred`, giving "Phase 29: <reason>" in the Source cell, using the plans' disposition tables. WR-17 is fixed with CR-05.
  - Add one line to ROADMAP Phase 29 naming the 20 carried review IDs.
  - REQUIREMENTS.md: set a CAP row Complete only if all of its gaps are closed. CAP-05, CAP-11 and CAP-18 currently read "Gaps Found"; CAP-18 has no gap in this round.
  - Update STATE.md and ROADMAP.md once: the Phase 24 plan list gets 24-22..24-29, and STATE notes that the live `db:upgrade` is now safe to run.
  - Write the successor seal SEAL-24b chained to SEAL-24 (the SEAL-23 → SEAL-23b pattern) and verify it with `seal-verify.ts`.
- **Files:** `.planning/ROADMAP.md`; `.planning/REQUIREMENTS.md`; `.planning/STATE.md`; `.planning/phases/24-capital-safety-fixes/24-SECURITY.md`; `.planning/phases/24-capital-safety-fixes/24-REVIEW-DISPOSITION.md`; `.planning/audit/SEAL-24b.json`; the R9 and R10 records; the register files, only if a verified promotion is needed.
- **Checkpoints:** R10 (checkpoint:human-action). `autonomous: false`.

## 2. Coverage check

**Criticals (18):** CR-01 → 24-25 · CR-02 → 24-25 · CR-03 → 24-25 · CR-04 → 24-25 · CR-05 → 24-27 · CR-06 → 24-27 · CR-07 → 24-27 · CR-08 → 24-27 · CR-09 → 24-27 · CR-10 → 24-24 · CR-11 → 24-24 · CR-12 → 24-24 · CR-13 → 24-24 · CR-14 → 24-26 · CR-15 → 24-26 · CR-16 → 24-26 · CR-17 → 24-23 · CR-18 → 24-22.

**Gap warnings (48):**

| Group | Plan | Warnings |
|-------|------|----------|
| G1 | 24-24 | WR-18, WR-19, WR-20, WR-21, WR-22, WR-23, WR-52 |
| G2 | 24-27 | WR-10, WR-11, WR-12, WR-13, WR-14, WR-16 |
| G3 | 24-26 | WR-24, WR-25, WR-26, WR-27, WR-28 |
| G4 | 24-25 | WR-01, WR-02, WR-03, WR-04, WR-06, WR-07 |
| G5 | 24-23 | WR-30, WR-31, WR-32, WR-33, WR-34, WR-35 |
| G6 | 24-28 | WR-36, WR-37, WR-38, WR-39, WR-40, WR-42, WR-45, WR-46, WR-47, WR-48, WR-49, WR-50, WR-51, WR-53 |
| G7 | 24-22 | WR-54, WR-55, WR-56, WR-57 |

Counts: 7 + 6 + 5 + 6 + 6 + 14 + 4 = 48. Gaps in total: 18 + 48 = 66.

**Other assigned items:**

| Item | Plan |
|------|------|
| Register half of the register/REQUIREMENTS truth gap | 24-22 (all 113 registered before any other RED commit) |
| REQUIREMENTS half of the truth gap, and the closure | 24-29 |
| D-255 | 24-29 |
| T-24-11016 SIGKILL kill point | 24-25 |
| T-24-11805 row | fixed in 24-27, recorded in 24-29 |
| T-24-12002 row | fixed in 24-22, recorded in 24-29 |
| Fork replay | 24-27, last task, after 24-26 and the CR-05/06/07 fixes |
| Dashboard build (WR-53) and operator checks | 24-28 |
| The one full suite run | 24-29 |
| Final R9 | 24-29 (per-step R9 runs: 24-23, and 24-28 if IN-39 option A adds a step) |
| R10 re-run (SPEC AC-60) | 24-29 |
| Successor seal SEAL-24b | 24-29 |
| 24-REVIEW-DISPOSITION.md rows | 24-29 |
| WR-31/WR-32 before the live db:upgrade | stated in 24-23, recorded in 24-29 |

**SPEC edges (lift into each plan's `must_haves`):**

| Plan | Edges |
|------|-------|
| 24-22 | R1 empty AC-04; R1 ordering AC-06 (WR-54); R1 concurrency AC-08 (findings added mid-phase); R2 ordering AC-11 and R2 empty AC-13, both as amended by D-120 (CR-18); R7 adjacency/ordering AC-45/AC-48 (WR-57); R9 adjacency AC-56 (WR-56) |
| 24-23 | R5 precision and R5 empty AC-31 (CR-17, WR-34); R9 ordering AC-57 (WR-32); R10 adjacency AC-62 (WR-34, WR-35); R12 AC-65 (IN-30); R13 encoding AC-66 and R13 empty AC-67 (IN-28) |
| 24-24 | R6 ordering AC-43 (rug log during a disconnect: CR-13, WR-18, WR-19, WR-21); R6 empty AC-42 (Stop/Start and N reconnects: WR-22, WR-52) |
| 24-25 | R4 idempotency AC-20 (second rejection in shutdown: CR-01, CR-04); R5 boundary AC-28 (the public leg keeps its floor: CR-03); R5 adjacency AC-29 (WR-02, IN-07); R5 ordering AC-33 (T-24-11016, WR-06) |
| 24-26 | R4 concurrency AC-21/23/24 (CR-15, WR-24); R4 boundary AC-22 (WR-28); R11 boundary/adjacency AC-63/AC-64 (census: new re-sign sites stay locked) |
| 24-27 | R6 precision AC-37 (CR-05, CR-06 round down); R6 adjacency AC-40 (WR-12, WR-13); R8 ordering AC-51/AC-54, empty AC-52, idempotency AC-53 (fork replay) |
| 24-28 | R6 empty AC-42, the Stop-truth side (IN-39, WR-42) |
| 24-29 | R10 ordering AC-60 (R10 re-run); R1 closure AC-02 |

Dismissed edges stay dismissed. No edge is unresolved.

**SPEC prohibitions (`must_haves.prohibitions`):**

| Prohibition | Plans that lift it |
|-------------|--------------------|
| "weaken or delete a triage test" | every fix plan, 24-22..24-28 |
| "flag that restores old behaviour" | every fix plan, 24-22..24-28; stressed in 24-27 for CR-05 and IN-11 |
| "sign outside withNonceLock" | 24-25, 24-26, 24-27 |
| "change risk defaults or trading behaviour without cited IDs" | 24-23, 24-25, 24-27 |
| "S0/S1 NOT-A-BUG without a ruling" | 24-22, 24-29 |
| "write to a live network" | every plan; 24-27's fork replay is operator-run on a fork |
| "open live data/bot.db for writing" | 24-22, 24-23, 24-28 (IN-39 A), 24-29 |
| "expose a key or token" | 24-23 (IN-28), 24-27 (fork URL redaction), 24-29 (R10) |

**Register ID map (113 IDs, fixed at planning time).**

| Plan | IDs | Count |
|------|-----|-------|
| 24-22 | AUD-SCRIPTS-011..019 | 9 |
| 24-23 | AUD-DB-028..039, AUD-ROOT-012 | 13 |
| 24-24 | AUD-ANTIRUG-028..037, AUD-TX-033..035, AUD-BUY-042 | 14 |
| 24-25 | AUD-BUY-043..057, AUD-DB-027 | 16 |
| 24-26 | AUD-TX-036..049, AUD-EXIT-029 | 15 |
| 24-27 | AUD-EXIT-030..046 | 17 |
| 24-28 | AUD-API-019..031, AUD-DASH-012..027 | 29 |

The per-finding pairs are in section 1. Prefixes follow `slices.json` by the finding's primary file: `provider.ts` → TX, `notifier.ts` → DB, `.env.example` → ROOT. The highest IDs at HEAD were ANTIRUG-027, EXIT-028, TX-032, BUY-041, DB-026, API-018, DASH-011, SCRIPTS-010, ROOT-011.

## 3. Carried-item dispositions (68)

| ID | Disposition |
|----|-------------|
| WR-05 | fix in 24-25: a dust fee tier blocks a token's alpha drop (an action refused that should be allowed) |
| WR-08 | fix in 24-25: delete the intent-less signing branch (D-ROLLBACK; brief) |
| WR-09 | carry to Phase 29: impossible-state guards (a constant false and an unreachable `??`); no behaviour change |
| WR-15 | fix in 24-27: an emptied position stays open and is counted in exposure (brief) |
| WR-17 | fix in 24-27 with CR-05: the rewrite deletes the dead clamps; no register entry, no own test (brief) |
| WR-29 | carry to Phase 29: an `enqueue` branch that can never run (necessity) |
| WR-41 | fix in 24-28: the panel cannot be closed, polls after unmount (a leak) and is lost on reload |
| WR-43 | fix in 24-28: a socket leaked per visit |
| WR-44 | fix in 24-28: Resume refused after first use; its failure is hidden |
| IN-01 | carry to Phase 29: dead legacy imports and functions; no production caller |
| IN-02 | carry to Phase 29: unreachable branches since D-44 |
| IN-03 | carry to Phase 29: orphaned doc comments |
| IN-04 | fix in 24-25: un-contained promise (CAP-05; brief, with CR-01) |
| IN-05 | carry to Phase 29: test-suite mock hygiene; no production behaviour |
| IN-06 | fix in 24-25: fail-open safety gate becomes fail-closed (brief) |
| IN-07 | fix in 24-25: a transient refusal drops the signal for good |
| IN-08 | fix in 24-25: a wrong attempt-count figure in the log |
| IN-09 | fix in 24-27: the real non-closing cause is hidden (wrong reason and alert) |
| IN-10 | fix in 24-27: leaked state and orphan `exit_state` rows |
| IN-11 | fix in 24-27 after the checkpoint:decision: a public 0-floor anti-rug sell on passthrough chains |
| IN-12 | fix in 24-26 with IN-21: stale waiters fire on an unrelated later upgrade |
| IN-13 | fix in 24-27: Emergency legs use different slippage; a tiny value refuses every Emergency sell |
| IN-14 | fix in 24-27: un-caught alert becomes a shutdown (CAP-05). Placed by code ownership: exitEngine.ts is 24-27's file (D-254), which overrides the brief's "with CR-01" |
| IN-15 | fix in 24-24: the operator is shown the destination as the pair (wrong value) |
| IN-16 | carry to Phase 29: dead production code; reachable only through `release()`/`removeWsProvider`, which nothing calls |
| IN-17 | fix in 24-24 with WR-19: a failed DEX backfill window is skipped with no alert |
| IN-18 | fix in 24-24 with CR-12: same lines as the confirm gate. Placed by code ownership (D-254), which overrides the brief's "with CR-01" |
| IN-19 | carry to Phase 29: stale comment |
| IN-20 | fix in 24-26: a throwing read would leave the wallet locked for good (unsure, so fix) |
| IN-21 | fix in 24-26: listener leak for the length of a settle |
| IN-22 | fix in 24-26: lost D-ALERTS alerts |
| IN-23 | fix in 24-26: wrong outcome and alert for an approval that executed |
| IN-24 | fix in 24-26: second taker misreads landed-not-ours (anti-rug sell skipped) |
| IN-25 | fix in 24-26: wrong chainId; uncapped tip stalls the replacement ladder |
| IN-26 | fix in 24-23: owner claimed at upgrade, as D-08 says |
| IN-27 | fix in 24-23: opaque failure of the operator's coming live upgrade; refuse by name |
| IN-28 | fix in 24-23: secret leak in text |
| IN-29 | fix in 24-23: a bad pair is accepted and the warn tier is silently dropped |
| IN-30 | fix in 24-23: the live DB is touched (D-51) |
| IN-31 | fix in 24-23: daily loss figure misses reverted gas (brief) |
| IN-32 | carry to Phase 29: dead code (an unused constant and a test-only wrapper) |
| IN-33 | carry to Phase 29: stale `.env.example` wording; the bribe flag is read nowhere |
| IN-34 | carry to Phase 29: a misleading refusal message only; fails closed, and the operator's system drive is C: |
| IN-35 | carry to Phase 29: unused import and parameter |
| IN-36 | fix in 24-28: an unauthenticated information leak |
| IN-37 | carry to Phase 29: a necessity call on a local `asyncHandler`; no behaviour change |
| IN-38 | fix in 24-28: wrong exposure figure (ETH plus BNB; brief) |
| IN-39 | fix in 24-28 after the checkpoint:decision: Stop is lost on restart and buying silently resumes (brief) |
| IN-40 | fix in 24-28: value shown from a DEX the position cannot sell on, and a float labelled as exact wei |
| IN-41 | fix in 24-28: wrong job state shown |
| IN-42 | fix in 24-28: wrong pause time shown |
| IN-43 | fix in 24-28: one corrupt row crashes the page |
| IN-44 | fix in 24-28 (the false "copied" state, so a stale clipboard address could be pasted); the `text-loss` token and sticky header are carried to Phase 29 as polish |
| IN-45 | carry to Phase 29: accessibility semantics; no behaviour change |
| IN-46 | carry to Phase 29: presentation only (colours, heading size); rows already state their outcome in text |
| IN-47 | carry to Phase 29: empty state and duplicated thresholds with equal values; no wrong figure |
| IN-48 | fix in 24-28: contradictory safety-banner statements, and a second chain's anti-rug state never on the Overview |
| IN-49 | fix in 24-28 (row key collision merges two positions, a "(0 attempts)" badge, the `tradeId` type); the dead `priceStale` declaration is carried to Phase 29 |
| IN-50 | fix in 24-28: an older REST snapshot hides a fresh trip or pause |
| IN-51 | fix in 24-28: a double force-sell submit |
| IN-52 | carry to Phase 29: optional reporting; not a bypass, and no gate passes wrongly |
| IN-53 | carry to Phase 29: stale comment |
| IN-54 | fix in 24-22: a committed upgrade is reported as failed, so the operator may restore the backup |
| IN-55 | fix in 24-22: run from a hook, the gate reads another repo's HEAD |
| IN-56 | carry to Phase 29: fails closed either way; only the reason text differs |
| IN-57 | fix in 24-22: a typo silently captures the wrong pool's fixture |
| IN-58 | fix in 24-22: a concurrent R9 run's work folder is deleted |
| IN-59 | carry to Phase 29: necessity and scope call; the mode is never invoked since D-120 |

Totals: 48 fixed (7 WR + 41 IN) and 20 carried (WR-09, WR-29, plus 18 IN). 48 + 20 = 68. Each ID's disposition is written in exactly one plan's table: the plan that owns its code, per section 1's "Carried here" lines and the fix assignments above.

## 4. Wave rationale

| Wave | Plan | Why it sits here |
|------|------|------------------|
| 1 | 24-22 | Every RED commit needs its pre-registered ID. The gates (CR-18, WR-54, WR-57) and the R9 tool (WR-55, WR-56, IN-58) must be truthful before any later plan relies on them; 24-23's schema-step changes are proven by the fixed R9. |
| 2 | 24-23 | Uses 24-22's IDs and R9 tool. It is first to own `envNumber.ts` (CR-17's cross-key check, which 24-27's CR-07 extends) and the WR-34 parsing edits to `reconciliation.ts`/`flashbots.ts` that 24-26 then changes. WR-31/WR-32 must land as early as possible, before the live `db:upgrade`. Its IN-31 recording calls touch `bot.ts`, `privateApproval.ts` and `exitEngine.ts` ahead of their owners. |
| 3 | 24-24 | Owns `detector.ts`, `provider.ts` and the `bot.ts` resume loop. It must precede 24-25, because CR-01 contains the resume structure that CR-10 rebuilds (`bot.ts` ~5040-5084). It follows 24-23's `bot.ts`/`envNumber.ts` edits (WR-30). |
| 4 | 24-25 | `bot.ts` after 24-24; `notifier.ts`, `main.ts` and the safety bank. WR-06's boot reorder lands before the T-24-11016 restart test that exercises it. |
| 5 | 24-26 | The mevStrategies files after 24-23's WR-34. `exitEngine.ts` takeover input and `exitManager.ts` before 24-27. Under CR-15 option B it edits `bot.ts` call sites after 24-25. CR-14 changes the taker's attempt length, which CR-07 sizes the watchdog from. |
| 6 | 24-27 | `exitEngine.ts`, `exitManager.ts`, `privateApproval.ts` and `exitTrigger.ts` after 24-24/24-26; `envNumber.ts` after 24-23. The fork replay runs last, once the V2 fallback (CR-05/06/07) and the takeover changes (24-26) are both in. |
| 7 | 24-28 | WR-38 reads the chain-keyed stuck marks from 24-26. WR-39 edits the `exitEngine.ts` sign window after 24-27. The operator's dashboard checks come after the last code that feeds the dashboard. |
| 8 | 24-29 | After every fix: the final R9, the one full suite, phase24 PASS, R10, REQUIREMENTS/STATE/ROADMAP once, and the seal last, because registration changed `.planning/audit/`, which SEAL-24 covers. |

## OUTLINE COMPLETE
