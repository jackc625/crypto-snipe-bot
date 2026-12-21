---
phase: "27"
slug: "domain-restructure-runtime-seams"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
# audit-milestone §5.5 distinguishes NOT-VALIDATED (draft) from PARTIAL (validated + nyquist_compliant: false) (#2117)
status: validated
nyquist_compliant: true
wave_0_complete: true
created: "2026-12-15"
---

# Phase 27 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.
> Source: `27-RESEARCH.md` § Validation Architecture. The process follows CONTEXT D-02:
> - Each change runs its own tests, and the full gate runs once per wave, using the workflow's one agent.
> - There are no per-commit full runs, test matrices, revert or redo proofs, or mutation checks.
> - One-time measurements (AC-16 branch coverage, AC-45 failing fixtures) run once, and their results go in the plan SUMMARY.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | Vitest 5.1.2. Projects: unit, integration, realpath, fork. Node 26.15.0 by absolute path; never `nvm use` |
| **Config file** | `vitest.config.ts`. Each project's `setupFiles` runs `test/rails/setup.cjs` first. The realpath project then runs `test/realpath/harness/setup.ts`, and the new shared init setup comes last (D-09; for realpath, `world.ts` `loadGraph` owns init) |
| **Quick run command** | `export PATH="/c/Users/jackc/AppData/Local/nvm/v26.15.0:$PATH"; node node_modules/vitest/vitest.mjs run --project <unit\|integration\|realpath> <files>` |
| **Full suite command** | `export PATH="/c/Users/jackc/AppData/Local/nvm/v26.15.0:$PATH"; npm run test:unit && npm run test:integration && npm run test:realpath && npm run check:recordings-compared && npm run check:commits && npm run check:smoke && npm run check:census` (the wave gate, run once per wave by one agent) |
| **Estimated runtime** | Full suite: about 10–13 minutes (Phase 26 measurement). Quick run: seconds per file |

---

## Sampling Rate

- **After every task commit:**
  - the move/split check (`scripts/check-restructure-commit.ts`, once it exists), `npm run typecheck` and `npm run check:vi-mock`
  - the changed code's own tests; for a money-path break-up, the function's 27-24 pins (the `pins=` list of its AC16 line in 27-MONEY-PATH.md) and its own direct tests (CONTEXT D-02 'Spelled out')
  - when a gate script names a moved module, the gate that names it: `check:census`, `check:realpath-mocks` or `check:smoke` (RESEARCH Pitfall 5)
  - never a whole real-path family (`AUD-BUY-*`, `AUD-EXIT-*`, `AUD-TX-*` and the like): those run only in the wave gate's full suite
- **After every plan wave:** the full suite command above, with the recordings compared (one agent).
- **Before `/gsd-verify-work`:**
  - the full gate is green, and the size and dependency-cruiser checks are blocking in CI
  - the D-13 findings batch has been ruled, and the gate has re-run after any fix
  - the operator fork run passes (AC-50)
- **Max feedback latency:** one task's own tests.

---

## Per-Task Verification Map

Task-level map (filled at planning, 2026-12-15; gate plans 27-09, 27-22 and 27-33 update the Status column from each SUMMARY):

| Task ID | Plan | Wave | Requirements | Type | Automated Command (after the Node PATH export) | Status |
|---------|------|------|--------------|------|------------------------------------------------|--------|
| 27-01-T1 | 27-01 | 1 | STRUCT-06, QUAL-04, QUAL-05 | tracer | `node .planning/audit/tools/check.ts --stage triage && node -e "const c=require('./.planning/audit/decisions/OD-12.json'); if(c.status!=='decided'\|\|…` | ✅ green |
| 27-01-T2 | 27-01 | 1 | STRUCT-06, QUAL-04, QUAL-05 | auto | `node .planning/audit/tools/check.ts --stage triage && node -e "for (const [f,o] of [['OD-80','skip-in-flight'],['OD-63','typed-schema']]) { const c…` | ✅ green |
| 27-01-T3 | 27-01 | 1 | STRUCT-06, QUAL-04, QUAL-05 | auto | `node .planning/audit/tools/check.ts --self-test && node .planning/audit/tools/check.ts --stage triage` | ✅ green |
| 27-02-T1 | 27-02 | 1 | STRUCT-02, STRUCT-05, STRUCT-06 | tracer | `F="$TEMP/27-02-sizes"; { node scripts/check-sizes.ts --files --root "$F" > "$TEMP/27-02-edge-files.txt"; test $? -eq 1; } && grep -q "f401.ts" "$TE…` | ✅ green |
| 27-02-T2 | 27-02 | 1 | STRUCT-02, STRUCT-05, STRUCT-06 | auto | `out=$(npm run check:deps 2>&1) && grep -qE "check-deps: 1[0-9][0-9] modules, [0-9]+ dependencies cruised, 0 violations" <<<"$out"` | ✅ green |
| 27-02-T3 | 27-02 | 1 | STRUCT-02, STRUCT-05, STRUCT-06 | auto | `bash -n .planning/phases/27-domain-restructure-runtime-seams/gate/wave-gate.sh && node -e "const b=require('./.planning/phases/27-domain-restructur…` | ✅ green |
| 27-03-T1 | 27-03 | 2 | STRUCT-03, STRUCT-06 | tracer | `f="$TEMP/27-03-demo.txt"; for c in 1 2 3 8b; do grep -qE "^FAIL .*demo-$c[ \"]" "$f" \|\| { echo "demo-$c not rejected"; exit 1; }; done; grep -qE "^…` | ✅ green |
| 27-03-T2 | 27-03 | 2 | STRUCT-03, STRUCT-06 | auto | `f="$TEMP/27-03-demo.txt"; for c in 4 5 6 7a; do grep -qE "^FAIL .*demo-$c[ \"]" "$f" \|\| { echo "demo-$c not rejected"; exit 1; }; done; grep -qE "^…` | ✅ green |
| 27-03-T3 | 27-03 | 2 | STRUCT-03, STRUCT-06 | auto | `out=$(node scripts/move-module.ts src/utils/logger.ts src/infra/logger.ts --dry-run) && test -z "$(git status --porcelain -- src test scripts .plan…` | ✅ green |
| 27-04-T1 | 27-04 | 3 | STRUCT-01, STRUCT-05 | tracer | `P=.planning/phases/27-domain-restructure-runtime-seams/27-PLACEMENT.md; test -f "$P" && files=$(git ls-files 'src/*.ts') && missing=$(while read -r…` | ✅ green |
| 27-04-T2 | 27-04 | 3 | STRUCT-01, STRUCT-05 | checkpoint:decision | `operator checkpoint (manual)` | ✅ green |
| 27-04-T3 | 27-04 | 3 | STRUCT-01, STRUCT-05 | auto | `grep -q "Approved by the operator on" .planning/phases/27-domain-restructure-runtime-seams/27-PLACEMENT.md && grep -q "^- \*\*D-27 " .planning/phas…` | ✅ green |
| 27-05-T1 | 27-05 | 4 | STRUCT-01, STRUCT-03 | tracer | `test ! -e src/utils/logger.ts && test -f src/infra/logger.ts && node scripts/check-restructure-commit.ts --plan 27-05 && npm run typecheck && npm r…` | ✅ green |
| 27-05-T2 | 27-05 | 4 | STRUCT-01, STRUCT-03 | auto | `for f in src/utils/notifier.ts src/api/ws/broadcaster.ts src/utils/abis.ts src/utils/withTimeout.ts src/utils/boundedRequest.ts src/utils/amounts.t…` | ✅ green |
| 27-05-T3 | 27-05 | 4 | STRUCT-01, STRUCT-03 | auto | `for f in src/utils/nonceAuthority.ts src/utils/exitManager.ts src/utils/db.ts src/utils/dbPath.ts src/utils/dbSchema.ts src/utils/dbUpgrade.ts src/…` | ✅ green |
| 27-06-T1 | 27-06 | 5 | STRUCT-01, STRUCT-03 | tracer | `test ! -e src/env && test ! -e src/utils/envNumber.ts && test ! -e src/config.ts && node scripts/check-restructure-commit.ts --plan 27-06 && npm ru…` | ✅ green |
| 27-06-T2 | 27-06 | 5 | STRUCT-01, STRUCT-03 | auto | `for f in src/chainRegistry.ts src/chainStop.ts src/riskManager.ts src/utils/honeypot src/utils/safetyProviders src/utils/tokenSafety.ts src/utils/n…` | ✅ green |
| 27-06-T3 | 27-06 | 5 | STRUCT-01, STRUCT-03 | auto | `for f in src/utils/txManager.ts src/utils/txSettle.ts src/utils/privateApproval.ts src/utils/receiptDecoder.ts src/utils/walletNonceScan.ts src/uti…` | ✅ green |
| 27-07-T1 | 27-07 | 6 | STRUCT-02, STRUCT-03 | tracer | `node scripts/check-restructure-commit.ts --plan 27-07 && npm run typecheck && npm run check:vi-mock && node node_modules/vitest/vitest.mjs run --pr…` | ✅ green |
| 27-07-T2 | 27-07 | 6 | STRUCT-02, STRUCT-03 | auto | `node scripts/check-restructure-commit.ts --plan 27-07 && npm run typecheck && npm run check:vi-mock && node node_modules/vitest/vitest.mjs run --pr…` | ✅ green |
| 27-07-T3 | 27-07 | 6 | STRUCT-02, STRUCT-03 | auto | `node scripts/check-restructure-commit.ts --plan 27-07 && npm run typecheck && npm run check:vi-mock && node node_modules/vitest/vitest.mjs run --pr…` | ✅ green |
| 27-08-T1 | 27-08 | 7 | STRUCT-02, STRUCT-03 | tracer | `node scripts/check-restructure-commit.ts --plan 27-08 && npm run typecheck && npm run check:vi-mock && npm run check:census && node node_modules/vi…` | ✅ green |
| 27-08-T2 | 27-08 | 7 | STRUCT-02, STRUCT-03 | auto | `node scripts/check-restructure-commit.ts --plan 27-08 && npm run typecheck && npm run check:vi-mock && npm run check:census && node node_modules/vi…` | ✅ green |
| 27-08-T3 | 27-08 | 7 | STRUCT-02, STRUCT-03 | auto | `node scripts/check-restructure-commit.ts --plan 27-08 && npm run typecheck && npm run check:vi-mock && node node_modules/vitest/vitest.mjs run --pr…` | ✅ green |
| 27-09-T1 | 27-09 | 8 | STRUCT-01, STRUCT-03 | tracer | `grep -x 'GATE_FAIL=0' "$TEMP/27-W1.log" && node -e "const r=require('./.planning/phases/27-domain-restructure-runtime-seams/W1-GATE-RESULT.json'); …` | ✅ green |
| 27-09-T2 | 27-09 | 8 | STRUCT-01, STRUCT-03 | auto | `grep -q "wave_0_complete: true" .planning/phases/27-domain-restructure-runtime-seams/27-VALIDATION.md && grep -qE "^\\| 27-09-T1 .*✅ green" .plannin…` | ✅ green |
| 27-10-T1 | 27-10 | 9 | STRUCT-01, STRUCT-02, STRUCT-03 | tracer | `test ! -e src/exitEngine.ts && test -f src/exit/index.ts && node scripts/check-restructure-commit.ts --plan 27-10 && npm run typecheck && npm run c…` | ✅ green |
| 27-10-T2 | 27-10 | 9 | STRUCT-01, STRUCT-02, STRUCT-03 | auto | `node scripts/check-restructure-commit.ts --plan 27-10 && npm run typecheck && npm run check:vi-mock && npm run check:census && node node_modules/vi…` | ✅ green |
| 27-10-T3 | 27-10 | 9 | STRUCT-01, STRUCT-02, STRUCT-03 | auto | `node scripts/check-restructure-commit.ts --plan 27-10 && npm run typecheck && npm run check:vi-mock && npm run check:census && node node_modules/vi…` | ✅ green |
| 27-11-T1 | 27-11 | 10 | STRUCT-01, STRUCT-02, STRUCT-03 | tracer | `test -f src/anti-rug/index.ts && node scripts/check-restructure-commit.ts --plan 27-11 && npm run typecheck && npm run check:vi-mock && node node_m…` | ✅ green |
| 27-11-T2 | 27-11 | 10 | STRUCT-01, STRUCT-02, STRUCT-03 | auto | `node scripts/check-restructure-commit.ts --plan 27-11 && npm run typecheck && npm run check:vi-mock && node node_modules/vitest/vitest.mjs run --pr…` | ✅ green |
| 27-11-T3 | 27-11 | 10 | STRUCT-01, STRUCT-02, STRUCT-03 | auto | `test ! -e src/preflight.ts && test ! -e src/telegramListener.ts && test ! -e src/alphaDrop.ts && test ! -e src/newTokenAlert.ts && node scripts/che…` | ✅ green |
| 27-12-T1 | 27-12 | 11 | STRUCT-01, STRUCT-02, STRUCT-03 | tracer | `node scripts/check-restructure-commit.ts --plan 27-12 && npm run typecheck && npm run check:vi-mock && npm run check:census && node node_modules/vi…` | ✅ green |
| 27-12-T2 | 27-12 | 11 | STRUCT-01, STRUCT-02, STRUCT-03 | auto | `node scripts/check-restructure-commit.ts --plan 27-12 && npm run typecheck && npm run check:vi-mock && npm run check:census && node node_modules/vi…` | ✅ green |
| 27-12-T3 | 27-12 | 11 | STRUCT-01, STRUCT-02, STRUCT-03 | auto | `node scripts/check-restructure-commit.ts --plan 27-12 && npm run typecheck && npm run check:vi-mock && node node_modules/vitest/vitest.mjs run --pr…` | ✅ green |
| 27-13-T1 | 27-13 | 12 | STRUCT-01, STRUCT-02, STRUCT-03, STRUCT-04 | tracer | `test ! -e src/main.ts && test -f src/app/main.ts && grep -q '"start": "node src/app/main.ts"' package.json && node scripts/check-restructure-commit…` | ✅ green |
| 27-13-T2 | 27-13 | 12 | STRUCT-01, STRUCT-02, STRUCT-03, STRUCT-04 | auto | `test ! -e src/guards/directEntry.ts && test ! -e test/integration/directEntryGuard.test.ts && npm run typecheck && npm run check:vi-mock && node no…` | ✅ green |
| 27-13-T3 | 27-13 | 12 | STRUCT-01, STRUCT-02, STRUCT-03, STRUCT-04 | auto | `test ! -e src/bot.ts && test -z "$(git ls-files src/utils src/guards src/env)" && node scripts/check-restructure-commit.ts --plan 27-13 && npm run …` | ✅ green |
| 27-14-T1 | 27-14 | 13 | STRUCT-01, STRUCT-05 | tracer | `node node_modules/vitest/vitest.mjs run --project unit test/unit/domainLayout.test.ts` | ✅ green |
| 27-14-T2 | 27-14 | 13 | STRUCT-01, STRUCT-05 | auto | `test -z "$(git status --porcelain -- scripts/signing-census-signers.json)" && npm run check:deps && npm run check:census && node scripts/check-sign…` | ✅ green |
| 27-14-T3 | 27-14 | 13 | STRUCT-01, STRUCT-05 | auto | `grep -x 'GATE_FAIL=0' "$TEMP/27-W2.log" && node -e "const r=require('./.planning/phases/27-domain-restructure-runtime-seams/W2-GATE-RESULT.json'); …` | ✅ green |
| 27-15-T1 | 27-15 | 14 | QUAL-04, STRUCT-02 | tracer | `node -e "const p=require('./package.json'); if(p.dependencies.zod!=='4.6.7') process.exit(1)" && npm run typecheck && node node_modules/vitest/vite…` | ✅ green |
| 27-15-T2 | 27-15 | 14 | QUAL-04, STRUCT-02 | auto | `npm run typecheck && node node_modules/vitest/vitest.mjs run --project unit test/unit/config/schemaParity.test.ts test/unit/envNumber.test.ts test/…` | ✅ green |
| 27-15-T3 | 27-15 | 14 | QUAL-04, STRUCT-02 | auto | `npm run typecheck && node node_modules/vitest/vitest.mjs run --project unit test/unit/config test/unit/envExampleSpecs.test.ts test/unit/envExample…` | ✅ green |
| 27-16-T1 | 27-16 | 15 | QUAL-04 | tracer | `npm run typecheck && node node_modules/vitest/vitest.mjs run --project unit --project integration test/unit/config/readTiming.test.ts test/unit/db.…` | ✅ green |
| 27-16-T2 | 27-16 | 15 | QUAL-04 | auto | `npm run typecheck && node node_modules/vitest/vitest.mjs run --project unit test/unit/envBan.test.ts test/unit/config test/unit/telegramListener.te…` | ✅ green |
| 27-16-T3 | 27-16 | 15 | QUAL-04 | auto | `npm run typecheck && node node_modules/vitest/vitest.mjs run --project unit --project integration test/unit/envBan.test.ts test/unit/env/entryEnvFi…` | ✅ green |
| 27-17-T1 | 27-17 | 16 | QUAL-04 | tracer | `node node_modules/vitest/vitest.mjs run --project unit test/unit/config/od63Rules.test.ts && node node_modules/vitest/vitest.mjs run --project real…` | ✅ green |
| 27-17-T2 | 27-17 | 16 | QUAL-04 | auto | `node node_modules/vitest/vitest.mjs run --project unit test/unit/config test/unit/envBan.test.ts && node node_modules/vitest/vitest.mjs run --proje…` | ✅ green |
| 27-17-T3 | 27-17 | 16 | QUAL-04 | auto | `npm run typecheck && npm run check:vi-mock && node node_modules/vitest/vitest.mjs run --project unit --project integration test/unit/envExampleSpec…` | ✅ green |
| 27-18-T1 | 27-18 | 17 | STRUCT-04 | tracer | `node scripts/check-restructure-commit.ts --plan 27-18 && grep -q "test/integration/anti-rug/wsReconnectBackfill.test.ts" .planning/phases/27-domain…` | ✅ green |
| 27-18-T2 | 27-18 | 17 | STRUCT-04 | auto | `npm run typecheck && npm run check:vi-mock && node node_modules/vitest/vitest.mjs run --project unit --project integration test/unit/initGuards.tes…` | ✅ green |
| 27-19-T1 | 27-19 | 18 | STRUCT-04, QUAL-04 | tracer | `test ! -e src/config/load.ts && test ! -e src/config/loadLegacyLogOrder.ts && npm run typecheck && node node_modules/vitest/vitest.mjs run --projec…` | ✅ green |
| 27-19-T2 | 27-19 | 18 | STRUCT-04, QUAL-04 | auto | `npm run typecheck && npm run check:vi-mock && node node_modules/vitest/vitest.mjs run --project unit --project integration test/unit/initGuards.tes…` | ✅ green |
| 27-19-T3 | 27-19 | 18 | STRUCT-04, QUAL-04 | auto | `node node_modules/vitest/vitest.mjs run --project unit --project integration test/integration/importSideEffects.test.ts test/unit/initGuards.test.t…` | ✅ green |
| 27-20-T1 | 27-20 | 19 | QUAL-05 | tracer | `npm run typecheck && node node_modules/vitest/vitest.mjs run --project unit test/unit/infra/timers.test.ts test/unit/bot/twoStageSigint.test.ts && …` | ✅ green |
| 27-20-T2 | 27-20 | 19 | QUAL-05 | auto | `npm run typecheck && node node_modules/vitest/vitest.mjs run --project unit --project integration test/unit/exitEngine test/unit/anti-rug test/unit…` | ✅ green |
| 27-20-T3 | 27-20 | 19 | QUAL-05 | auto | `node node_modules/vitest/vitest.mjs run --project unit test/unit/timerBan.test.ts` | ✅ green |
| 27-21-T1 | 27-21 | 20 | QUAL-05 | tracer | `node node_modules/vitest/vitest.mjs run --project unit test/unit/app/periodicChecks.test.ts && node node_modules/vitest/vitest.mjs run --project re…` | ✅ green |
| 27-21-T2 | 27-21 | 20 | QUAL-05 | auto | `node node_modules/vitest/vitest.mjs run --project unit --project integration test/unit/app/periodicChecks.test.ts test/unit/timerBan.test.ts test/u…` | ✅ green |
| 27-21-T3 | 27-21 | 20 | QUAL-05 | auto | `node node_modules/vitest/vitest.mjs run --project unit --project integration test/unit/api/broadcastQuotes.test.ts test/unit/positionsHelper.test.t…` | ✅ green |
| 27-22-T1 | 27-22 | 21 | STRUCT-04, QUAL-04, QUAL-05 | tracer | `grep -x 'GATE_FAIL=0' "$TEMP/27-W3.log" && node -e "const r=require('./.planning/phases/27-domain-restructure-runtime-seams/W3-GATE-RESULT.json'); …` | ✅ green |
| 27-22-T2 | 27-22 | 21 | STRUCT-04, QUAL-04, QUAL-05 | auto | `grep -qE "^\\| 27-22-T1 .*✅ green" .planning/phases/27-domain-restructure-runtime-seams/27-VALIDATION.md && grep -qE "^\\| 27-21-T3 .*✅ green" .plann…` | ✅ green |
| 27-23-T1 | 27-23 | 22 | STRUCT-06 | tracer | `npm run typecheck && npm run check:census && node node_modules/vitest/vitest.mjs run --project unit test/unit/infra/lockTokens.test.ts test/unit/bo…` | ✅ green |
| 27-23-T2 | 27-23 | 22 | STRUCT-06 | auto | `P=.planning/phases/27-domain-restructure-runtime-seams/27-MONEY-PATH.md; test -f "$P" && for f in fullSellLocked settleUnderLock submitWithReconcil…` | ✅ green |
| 27-23-T3 | 27-23 | 22 | STRUCT-06 | checkpoint:decision | `operator checkpoint (manual)` | ✅ green |
| 27-24-T1 | 27-24 | 23 | STRUCT-06 | tracer | `P=.planning/phases/27-domain-restructure-runtime-seams/27-MONEY-PATH.md; A=$(git log -1 --format=%H --grep='record the AC-15 approval') && test -n …` | ✅ green |
| 27-24-T2 | 27-24 | 23 | STRUCT-06 | auto | `P=.planning/phases/27-domain-restructure-runtime-seams/27-MONEY-PATH.md; A=$(git log -1 --format=%H --grep='record the AC-15 approval') && test -n …` | ✅ green |
| 27-24-T3 | 27-24 | 23 | STRUCT-06 | auto | `P=.planning/phases/27-domain-restructure-runtime-seams/27-MONEY-PATH.md; A=$(git log -1 --format=%H --grep='record the AC-15 approval') && test -n …` | ✅ green |
| 27-25-T1 | 27-25 | 24 | STRUCT-06, STRUCT-02 | tracer | `node scripts/check-restructure-commit.ts --plan 27-25 && npm run typecheck && node node_modules/vitest/vitest.mjs run --project unit --project inte…` | ✅ green |
| 27-25-T2 | 27-25 | 24 | STRUCT-06, STRUCT-02 | auto | `node scripts/check-restructure-commit.ts --plan 27-25 && npm run typecheck && node node_modules/vitest/vitest.mjs run --project unit --project inte…` | ✅ green |
| 27-25-T3 | 27-25 | 24 | STRUCT-06, STRUCT-02 | auto | `node scripts/check-restructure-commit.ts --plan 27-25 && npm run typecheck && node node_modules/vitest/vitest.mjs run --project unit --project inte…` | ✅ green |
| 27-26-T1 | 27-26 | 25 | STRUCT-02, STRUCT-06 | tracer | `node scripts/check-restructure-commit.ts --plan 27-26 && npm run typecheck && npm run check:deps && node node_modules/vitest/vitest.mjs run --proje…` | ✅ green |
| 27-26-T2 | 27-26 | 25 | STRUCT-02, STRUCT-06 | auto | `node scripts/check-restructure-commit.ts --plan 27-26 && npm run typecheck && npm run check:deps && npm run check:census && node node_modules/vites…` | ✅ green |
| 27-26-T3 | 27-26 | 25 | STRUCT-02, STRUCT-06 | auto | `node scripts/check-restructure-commit.ts --plan 27-26 && npm run typecheck && npm run check:deps && npm run check:census && node node_modules/vites…` | ✅ green |
| 27-27-T1 | 27-27 | 26 | STRUCT-06, STRUCT-02 | tracer | `node scripts/check-restructure-commit.ts --plan 27-27 && npm run typecheck && npm run check:vi-mock && npm run check:deps && npm run check:census &…` | ✅ green |
| 27-27-T2 | 27-27 | 26 | STRUCT-06, STRUCT-02 | auto | `node scripts/check-restructure-commit.ts --plan 27-27 && npm run typecheck && npm run check:vi-mock && npm run check:deps && npm run check:census &…` | ✅ green |
| 27-27-T3 | 27-27 | 26 | STRUCT-06, STRUCT-02 | auto | `node scripts/check-restructure-commit.ts --plan 27-27 && npm run typecheck && npm run check:vi-mock && npm run check:deps && { node scripts/check-s…` | ✅ green |
| 27-28-T1 | 27-28 | 27 | STRUCT-06, STRUCT-02 | tracer | `node scripts/check-restructure-commit.ts --plan 27-28 && npm run typecheck && npm run check:vi-mock && npm run check:deps && npm run check:census &…` | ✅ green |
| 27-28-T2 | 27-28 | 27 | STRUCT-06, STRUCT-02 | auto | `node scripts/check-restructure-commit.ts --plan 27-28 && npm run typecheck && npm run check:vi-mock && npm run check:deps && npm run check:census &…` | ✅ green |
| 27-28-T3 | 27-28 | 27 | STRUCT-06, STRUCT-02 | auto | `node scripts/check-restructure-commit.ts --plan 27-28 && npm run typecheck && npm run check:vi-mock && npm run check:deps && npm run check:census &…` | ✅ green |
| 27-29-T1 | 27-29 | 28 | STRUCT-06, STRUCT-02 | tracer | `node scripts/check-restructure-commit.ts --plan 27-29 && npm run typecheck && npm run check:vi-mock && npm run check:deps && npm run check:census &…` | ✅ green |
| 27-29-T2 | 27-29 | 28 | STRUCT-06, STRUCT-02 | auto | `node scripts/check-restructure-commit.ts --plan 27-29 && npm run typecheck && npm run check:vi-mock && npm run check:deps && npm run check:census &…` | ✅ green |
| 27-29-T3 | 27-29 | 28 | STRUCT-06, STRUCT-02 | auto | `node scripts/check-restructure-commit.ts --plan 27-29 && npm run typecheck && npm run check:vi-mock && npm run check:deps && { node scripts/check-s…` | ✅ green |
| 27-30-T1 | 27-30 | 29 | STRUCT-06, STRUCT-02 | tracer | `node scripts/check-restructure-commit.ts --plan 27-30 && npm run typecheck && npm run check:vi-mock && npm run check:deps && npm run check:census &…` | ✅ green |
| 27-30-T2 | 27-30 | 29 | STRUCT-06, STRUCT-02 | auto | `node scripts/check-restructure-commit.ts --plan 27-30 && npm run typecheck && npm run check:vi-mock && npm run check:deps && npm run check:census &…` | ✅ green |
| 27-30-T3 | 27-30 | 29 | STRUCT-06, STRUCT-02 | auto | `node scripts/check-restructure-commit.ts --plan 27-30 && npm run typecheck && npm run check:vi-mock && npm run check:deps && { node scripts/check-s…` | ✅ green |
| 27-31-T1 | 27-31 | 30 | STRUCT-06 | tracer | `node scripts/check-restructure-commit.ts --plan 27-31 && npm run typecheck && npm run check:vi-mock && npm run check:deps && node node_modules/vite…` | ✅ green |
| 27-31-T2 | 27-31 | 30 | STRUCT-06 | auto | `node scripts/check-restructure-commit.ts --plan 27-31 && npm run typecheck && npm run check:vi-mock && npm run check:deps && npm run check:census &…` | ✅ green |
| 27-31-T3 | 27-31 | 30 | STRUCT-06 | auto | `node scripts/check-restructure-commit.ts --plan 27-31 && npm run typecheck && npm run check:vi-mock && npm run check:deps && npm run check:census &…` | ✅ green |
| 27-32-T1 | 27-32 | 31 | STRUCT-06, STRUCT-05, STRUCT-02 | tracer | `node scripts/check-restructure-commit.ts --plan 27-32 && npm run typecheck && npm run check:vi-mock && npm run check:deps && npm run check:census &…` | ✅ green |
| 27-32-T2 | 27-32 | 31 | STRUCT-06, STRUCT-05, STRUCT-02 | auto | `node scripts/check-restructure-commit.ts --plan 27-32 && npm run typecheck && npm run check:vi-mock && npm run check:deps && npm run check:census &…` | ✅ green |
| 27-32-T3 | 27-32 | 31 | STRUCT-06, STRUCT-05, STRUCT-02 | auto | `node scripts/check-restructure-commit.ts --plan 27-32 && npm run typecheck && npm run check:vi-mock && npm run check:deps && npm run check:census &…` | ✅ green |
| 27-33-T1 | 27-33 | 32 | STRUCT-02, STRUCT-06 | tracer | `npm run check:sizes -- --files && npm run check:sizes -- --functions && npm run format:check && grep -q "check:sizes -- --files" .github/workflows/…` | ✅ green |
| 27-33-T2 | 27-33 | 32 | STRUCT-02, STRUCT-06 | auto | `grep -x 'GATE_FAIL=0' "$TEMP/27-W4.log" && node -e "const r=require('./.planning/phases/27-domain-restructure-runtime-seams/W4-GATE-RESULT.json'); …` | ✅ green |
| 27-33-T3 | 27-33 | 32 | STRUCT-02, STRUCT-06 | auto | `grep -qE "^\\| 27-33-T2 .*✅ green" .planning/phases/27-domain-restructure-runtime-seams/27-VALIDATION.md` | ✅ green |
| 27-34-T1 | 27-34 | 33 | STRUCT-03, STRUCT-06 | tracer | `test -f .planning/phases/27-domain-restructure-runtime-seams/27-FINDINGS.md && node .planning/audit/tools/check.ts --stage triage` | ✅ green |
| 27-34-T2 | 27-34 | 33 | STRUCT-03, STRUCT-06 | checkpoint:decision | `operator checkpoint (manual)` | ✅ green |
| 27-34-T3 | 27-34 | 33 | STRUCT-03, STRUCT-06 | auto | `node .planning/audit/tools/check.ts --stage triage && npm run check:commits && { test ! -f "$TEMP/27-W4R.log" \|\| grep -x 'GATE_FAIL=0' "$TEMP/27-W4…` | ✅ green |
| 27-35-T1 | 27-35 | 34 | STRUCT-01, STRUCT-02, STRUCT-03, STRUCT-04, STRUCT-05, STRUCT-06, QUAL-04, QUAL-05 | tracer | `npm run typecheck && npm run check:vi-mock && grep -q "initSetup" vitest.config.ts && node -e "const r=require('./.planning/phases/27-domain-restru…` | ✅ green |
| 27-35-T2 | 27-35 | 34 | STRUCT-01, STRUCT-02, STRUCT-03, STRUCT-04, STRUCT-05, STRUCT-06, QUAL-04, QUAL-05 | checkpoint:human-action | `operator checkpoint (manual)` | ✅ green |
| 27-35-T3 | 27-35 | 34 | STRUCT-01, STRUCT-02, STRUCT-03, STRUCT-04, STRUCT-05, STRUCT-06, QUAL-04, QUAL-05 | auto | `node -e "const r=require('./.planning/phases/27-domain-restructure-runtime-seams/27-FORK-RESULTS.json'); if(r.failed!==0\|\|!(r.passed>0)\|\|r.data_unt…` | ✅ green |

Requirement-level map, from RESEARCH:

| Requirement | Behavior | Test Type | Automated Command | File Exists | Status |
|-------------|----------|-----------|-------------------|-------------|--------|
| STRUCT-01 | 13 domains only, no `utils/` (AC-1/2) | unit (AST/dir walk) | `… --project unit test/unit/domainLayout.test.ts` | ✅ `test/unit/domainLayout.test.ts` | ✅ green |
| STRUCT-02 | ≤400 code lines per file (AC-11/12) | gate script | `node scripts/check-sizes.ts --files` | ✅ | ✅ green |
| STRUCT-03 | pure move / split, D-04 await count (AC-5–8) | gate script per commit | `node scripts/check-restructure-commit.ts --rev HEAD` | ✅ | ✅ green |
| STRUCT-03 | mock specifiers resolve (AC-4) | gate | `npm run check:vi-mock` | ✅ | ✅ green |
| STRUCT-04 | no import side effects (AC-21; D-15, D-21 exceptions) | integration (railed child per module) | `… --project integration test/integration/importSideEffects.test.ts` | ✅ `test/integration/importSideEffects.test.ts` | ✅ green |
| STRUCT-04 | named errors before init and on a second init (AC-23/24; incl. `initLogger`) | unit | `… --project unit test/unit/initGuards.test.ts` | ✅ `test/unit/initGuards.test.ts` | ✅ green |
| STRUCT-04 | NAC-6 lock first, `app/main.ts` entry (D-20) | unit (child) | `… --project unit test/unit/mainEntry.test.ts` | ✅ `test/unit/mainEntry.test.ts` (tests 4–6 rewritten) | ✅ green |
| STRUCT-05 | dependency-cruiser rules + zero-module refusal (AC-44/45; D-19, D-23) | gate script | `node scripts/check-deps.ts` | ✅ | ✅ green |
| STRUCT-06 | ≤120 code lines per function (AC-13) | gate script | `node scripts/check-sizes.ts --functions` | ✅ | ✅ green |
| STRUCT-06 | AC-16 branch coverage per money-path function: uncovered ids in its span ⊆ the approved unreachable list (27-23 AC16 lines) | one-time measurement per function, the 27-24 verify (exits 1 otherwise) | `… --project realpath <pins> --coverage --coverage.include=<file> --coverage.reporter=json …` plus the AC16 comparison | ✅ tool | ✅ green |
| QUAL-04 | env ban (AC-26), schema sync (AC-27), alias (AC-28), blanks (AC-29) | unit | `… --project unit test/unit/envBan.test.ts test/unit/envExampleSpecs.test.ts test/unit/envExampleReadSync.test.ts` | ✅ `test/unit/envBan.test.ts`, `test/unit/envExampleSpecs.test.ts`, `test/unit/envExampleReadSync.test.ts` | ✅ green |
| QUAL-04 | env recordings equal (AC-32) | realpath | `… --project realpath test/realpath/env/envMatrix.test.ts` | ✅ `test/realpath/env/envMatrix.test.ts` (harness change first, Pitfall 9) | ✅ green |
| QUAL-05 | timer ban + async-interval ban, incl. `() => void fn()` (AC-40/36; D-18) | unit (AST) | `… --project unit test/unit/timerBan.test.ts` | ✅ `test/unit/timerBan.test.ts` | ✅ green |
| QUAL-05 | skip / finally / drop for the four loops (AC-33–35; D-18), NAC-9 hung RPC | unit (fake timers) | `… --project unit test/unit/app/periodicChecks.test.ts` | ✅ `test/unit/app/periodicChecks.test.ts` | ✅ green |
| QUAL-05 | zero live timers after shutdown, registry live count, backstop excluded by name (AC-41/42; D-17) | realpath (harness boot) | `… --project realpath test/realpath/shutdownTimers.test.ts` | ✅ `test/realpath/shutdownTimers.test.ts` | ✅ green |
| AC-47–49 | invariant tests unchanged (only move commits, plus D-14's init line in a test-harness commit, may touch them); census ≥17 | existing + commit checker invariant rule + gate `invariant-tests` step | `npm run check:census` + the ordering and identity tests + `node scripts/check-restructure-commit.ts --phase 27` | ✅ | ✅ green |

`…` = `export PATH="/c/Users/jackc/AppData/Local/nvm/v26.15.0:$PATH"; node node_modules/vitest/vitest.mjs run`

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

**Evidence for the rows set green at the 27-35 sign-off (2026-12-20; from records, nothing re-run, D-02):**
- **Requirement rows:** the W4R gate (`W4R-GATE-RESULT.json`, GATE_FAIL=0 at `abf54431`; 517 files, 3267/3267, 0 skipped). Its Vitest report lists each test file these rows name as passed, and its check-restructure-commit, check-vi-mock-paths, check:deps, check-signing-census and invariant-tests steps exited 0. `src/`, `test/` and `scripts/` have not changed since `6fd2a1f6`, which that gate ran on.
- **STRUCT-05 refusal of a zero-module run and AC-45's fixtures:** shown once in 27-14-SUMMARY.md (39 of 39 rules failed on their fixture).
- **27-34 rows:** 27-34-SUMMARY.md and the W4R gate. **27-35-T1:** commit `69bd22e9`. **27-35-T2 and T3:** `27-FORK-RESULTS.json`.

---

## Wave 0 Requirements

- [x] `scripts/move-module.ts` (codemod, handles `?query` specifiers) and `scripts/check-restructure-commit.ts` (pure move + split + await count). These tools get no permanent tests of their own (SPEC Constraints: a one-time demonstration is a command whose output goes in the plan SUMMARY). — shown in 27-03-SUMMARY.md (demo commits 1 to 8b judged; codemod dry run on the logger)
- [x] `scripts/check-sizes.ts`. Its counting of the edge cases (400/401, 120/121, a blank line inside a template, a trailing comment, JSDoc, an IIFE, nesting) is shown once, with the output in the SUMMARY; it is not a permanent test. — shown in 27-02-SUMMARY.md
- [x] `scripts/check-deps.ts` wrapper (refuses a zero-module run). AC-45's violating fixtures are used once, with the output recorded in the SUMMARY. — wrapper 27-02; fixtures and the zero-module refusal in 27-14-SUMMARY.md
- [x] D-12 AST ban tests (env, timers, async intervals), each with a non-empty-scan guard, finding the registry and config by exported symbol or directory, never by a named `src/` file (AC-37) — `envBan.test.ts` (27-16), `timerBan.test.ts` (27-20, AC-36 rule 27-21)
- [x] The shared init setup file, the init call in realpath `world.ts`, and the D-14 one-line inits in the 37 `resetModules` files (own test-harness commit) — 27-18. Its own D-14 commit `e2b0e6f2` covers 34 files, not 37; 27-18-SUMMARY.md names the files left out and why, and the later commits that added the same line elsewhere
- [x] CI steps in `.github/workflows/test.yml` for the size and dependency-cruiser checks (blocking; the function-size step blocks only from the end of the decomposition wave) — dependency step 27-14 (`1c5801e8`), both size steps 27-33 (`b5296a87`), none with continue-on-error. No CI run of them is recorded; each was run locally in the W4R gate

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions | Result |
|----------|-------------|------------|-------------------|--------|
| D-10 matrix and placement approval (AC-43) | STRUCT-01, STRUCT-05 | operator ruling | Operator reviews the full placement table, matrix differences M1–M8, the signer set (D-23) and the named import-time exceptions (D-15, D-21) before the first move | ✅ Approved 2026-12-16, no changes: "Approve all (Recommended)" (D-27; 27-PLACEMENT.md as committed in `8a562631`) |
| AC-15 money-path list and OD-12 sign-off | STRUCT-06 | operator ruling | Operator approves the money-path list with lock attribution and unreachable branches before any money-path break-up | ✅ Approved 2026-12-17 (D-39; 27-MONEY-PATH.md as committed in `451051af`), then the unreachable list amended the same day (D-40) |
| D-13 findings batch | — | operator ruling | After the final wave gate, operator rules each finding card: fix now (`behavior(27-findings)`) or assign to a later phase | ✅ Ruled 2026-12-18 (D-44 to D-49): AUD-BUY-070, AUD-API-041, AUD-TX-068 and AUD-DB-048 fixed, the rest assigned in deferred-items.md; W4R gate GATE_FAIL=0 at `abf54431` |
| Operator fork run on the final layout (AC-50) | all | needs the operator's fork environment | Operator runs the fork suite on the final code commit and records the result | ✅ Passed 2026-12-21 on final code commit `171b3966`, after the review and security fixes: 65 passed, 1 skipped, 0 failed (66 = the static count), verdict untouched (27-FORK-RESULTS.json). It replaces the 2026-12-20 run on `6fd2a1f6` |

---

## Validation Sign-Off

- [x] All tasks have `<automated>` verify or Wave 0 dependencies — 98 of 102 tasks; the other four are the operator checkpoints 27-04-T2, 27-23-T3, 27-34-T2 and 27-35-T2
- [x] Sampling continuity: no 3 consecutive tasks without automated verify — the longest run without one is 1 task
- [x] Wave 0 covers all MISSING references — see Wave 0 Requirements above
- [x] No watch-mode flags — none in the 35 plans
- [x] Feedback latency: one task's own tests — no task's `<automated>` command runs a whole suite or a Vitest project without naming files or pins; the full suite belongs to the wave gates
- [x] `nyquist_compliant: true` set in frontmatter

**Approval:** validated 2026-12-20 (27-35 sign-off, from the plan SUMMARYs, the gate records and the operator's fork run; no test was run for it)

## Validation Audit 2026-12-20

| Metric | Count |
|---|---|
| Gaps found | 0 |
| Resolved | 0 |
| Escalated | 0 |

**After the sign-off (2026-12-21):** the code review and security audit led to fixes in `src/`, `test/` and `scripts/` (27-REVIEW-FIX.md, 27-SECURITY.md). The full gate ran again on the final code `171b3966` (`W4R2-GATE-RESULT.json`, GATE_FAIL=0; 528 files, 3332/3332, 0 skipped) and the operator repeated the fork run. The rows above keep their status; their evidence is now that gate.
