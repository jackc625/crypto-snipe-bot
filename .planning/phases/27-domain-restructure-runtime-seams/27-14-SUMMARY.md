---
phase: 27-domain-restructure-runtime-seams
plan: 14
subsystem: architecture-gates
tags: [dependency-cruiser, signing-census, layout, ci, wave-gate, typescript-compiler-api]
status: complete

requires:
  - phase: 27-domain-restructure-runtime-seams
    provides: "27-04 D-10 approved matrix and signer set (27-PLACEMENT.md section 6); 27-02 scripts/check-deps.ts; 27-05..27-13 the finished 13-domain layout"
provides:
  - "test/unit/domainLayout.test.ts: AC-1, AC-2, AC-3 checks with a non-empty-scan guard"
  - ".dependency-cruiser.cjs: 39 rules at severity error (matrix rows, types-only cells, R-FRAGMENT, steps fence, R-SIGN import half, R-PRIVATE-SNIPE, R-API-LEAF, R-MAIN, no-circular)"
  - "scripts/signing-census-signers.json: the D-23 signer set (9 files, 15 locked sites), read by the census and the dependency rules"
  - "check-signing-census.ts: outside-signer-set / stale-signer / bad-signers-file problems"
  - "CI step 'Dependency rules gate (STRUCT-05)' running npm run check:deps, blocking"
  - "src/infra/withTimeout.ts unrefDelay; src/submission/mev/takeoverBid.ts takeoverBidOrThrow (the AC-3 single copies)"
  - "W2-GATE-RESULT.json: GATE_FAIL=0, 2712/2712"
affects: [27-15, 27-16, 27-20, 27-23, 27-32, 27-33]

actuals:
  tokens: 13064
  tasks: 3
  commits: 9
plan_head_before: 6dc9a3a7a3de0fcf4628522013cd6c393acf83e0
plan_head_after: f8561dc3e691d19165134e5a2be0726d62461130

tech-stack:
  added: []
  patterns:
    - "Dependency rules are data-driven: one matrix rule per row, R-FRAGMENT from a surface->pieces table, R-SIGN from the same signer JSON the census reads"
    - "dependency-cruiser refuses regexes with a quantified group that holds a quantifier (safe-regex, ? counts): .steps patterns are flat alternations"
    - "Census fixture builder writes the fixture's own signer list unless a case supplies one, so existing cases keep their expected codes"

key-files:
  created:
    - test/unit/domainLayout.test.ts
    - scripts/signing-census-signers.json
    - src/submission/mev/takeoverBid.ts
    - .planning/phases/27-domain-restructure-runtime-seams/W2-GATE-RESULT.json
  modified:
    - .dependency-cruiser.cjs
    - scripts/check-signing-census.ts
    - .github/workflows/test.yml
    - src/infra/withTimeout.ts
    - src/exit/fullSell.ts
    - src/exit/partialSell.ts
    - src/submission/mev/bloxroute.ts
    - src/submission/mev/flashbots.ts
    - src/submission/mev/passthrough.ts
    - src/submission/txSettle.ts
    - src/infra/db/dbPath.ts
    - src/infra/db/connection.ts
    - src/safety/providers/lockShare.ts
    - src/safety/providers/mudra.ts
    - src/safety/providers/unicrypt.ts

key-decisions:
  - "27-14: R-FRAGMENT is a dependency-cruiser rule (27-PLACEMENT.md 6.4 assigns it there), one fragment-<file> rule per section 2 split; the only cross-domain piece import it admits is risk -> submission/mev/gasMath.ts, which the approved 6.1 risk row and 5.1 ('two narrow exceptions') name; matrix-risk still admits nothing else of submission"
  - "27-14: R-SIGN's import half (r-sign-signer-internals) = only the signer set imports the signer modules' private pieces (their section 2 fragments flashbotsBundle, bloxrouteCancel, settleTakeover, and their .steps modules); M5/6.4 put the signing-call half in the census, and the matrix names no other signer-only module"
  - "27-14: the signer set is one file, scripts/signing-census-signers.json, read by both the census and .dependency-cruiser.cjs, so the two checks cannot drift"
  - "27-14: the steps fence is two rules (steps-fence, steps-fence-other-importers) because dependency-cruiser's safe-regex check refuses the one-regex form; together they keep D-36's meaning (only <name>.ts and <name>.steps* siblings, lower-case part) with no gap for dotted or other-extension importers"
  - "27-14: snipe-no-public-buy-leg covers snipe*.ts and submitBuy.ts (6.3's snipe code) and targets deliberateBuy.ts plus any deliberateBuy.steps* module, so the 27-32 break-up stays covered until the rule is re-pointed"
  - "27-14: AC-3 found 6 duplicate function bodies on the tree; each is recorded as 27-14-F1..F6 and removed in its own refactor commit before the layout test landed, into the lowest domain its callers share (infra for the delays, error factory; safety/providers for the lock parsers; submission/mev for the takeover bid)"
  - "27-14: the AC-45 fixture runs pass --min-modules 1 (check-deps' default floor of 100 would refuse a 2-module fixture before printing its violation); the zero-module run uses the real floor"

patterns-established:
  - "One violating fixture per rule, generated against the real config, as a one-time demonstration (no permanent test of the tool)"

requirements-completed: [STRUCT-01, STRUCT-05]

coverage:
  - id: D1
    description: "Layout test for AC-1 (13 domains, nothing direct in src/, utils/env/guards gone), AC-2 (each domain has a real module, no other folder), AC-3 (no duplicate function body of 2+ statements), and a 100-file non-empty guard"
    requirement: STRUCT-01
    verification:
      - kind: unit
        ref: "test/unit/domainLayout.test.ts (4 tests)"
        status: pass
    human_judgment: false
  - id: D2
    description: "39 dependency rules at severity error over src/ and scripts/; live tree 0 violations; each rule shown failing on a fixture; zero-module run refused"
    requirement: STRUCT-05
    verification:
      - kind: other
        ref: "npm run check:deps (243 modules, 1195 dependencies, 0 violations)"
        status: pass
      - kind: other
        ref: "node scratchpad ac45.mjs: 39/39 rules exit 1 with their own line; zero modules exit 2 'checked zero modules'"
        status: pass
    human_judgment: false
  - id: D3
    description: "Census signer-set check (D-23) with the existing self-test unchanged"
    requirement: STRUCT-05
    verification:
      - kind: other
        ref: "npm run check:census (17/15/floor 17, 0 problems); --self-test 102 of 102; signer list edited -> outside-signer-set, exit 1"
        status: pass
      - kind: integration
        ref: "test/realpath/triage/AUD-SCRIPTS-021.test.ts, test/unit/signingCensusGate.test.ts"
        status: pass
    human_judgment: false
  - id: D4
    description: "Blocking CI step 'Dependency rules gate (STRUCT-05)'"
    requirement: STRUCT-05
    verification:
      - kind: other
        ref: "test.yml parsed: step 11 after 'Signing census gate (CHAR-04)', run: npm run check:deps, no continue-on-error (count 0)"
        status: pass
    human_judgment: false
  - id: D5
    description: "W2 wave gate"
    verification:
      - kind: other
        ref: ".planning/phases/27-domain-restructure-runtime-seams/W2-GATE-RESULT.json (gate_fail 0)"
        status: pass
    human_judgment: false

duration: 49min
completed: 2026-12-17
---

# Phase 27 Plan 14: Layout, dependency rules, signer set and W2 gate Summary

**The 13-domain layout is locked by a TS-compiler-API unit test. The D-10 matrix is enforced as 39 dependency-cruiser rules at severity error, now a blocking CI step: the matrix rows, the types-only cells, R-FRAGMENT, the D-03 steps fence, R-SIGN, the snipe bans, api as a leaf and nobody importing main. The census refuses a signing call outside the 9-file D-23 signer set. The W2 gate passed on its first run (2712/2712, 158 recordings equal).**

## Performance

- **Duration:** 49 min
- **Started:** 2026-12-17T05:31:30Z
- **Completed:** 2026-12-17T06:21:03Z
- **Tasks:** 3 of 3
- **Files modified:** 19 (4 created)

## Accomplishments

- `test/unit/domainLayout.test.ts`: AC-1, AC-2 and AC-3 checks plus a guard that fails on fewer than 100 .ts files. It finds src/ by directory listing (no named src read: `grep -c "readFileSync(.*src/"` is 0) and parses with the TS 6 alias.
- AC-3 found **6 duplicate function bodies** on the tree. Each is recorded as a finding and removed in its own `refactor(27-14)` commit before the test landed (table below).
- `.dependency-cruiser.cjs` has 39 rules, all `severity: 'error'`, each with a `comment` citing its AC or rule ID. The live tree has **0 violations** (243 modules, 1195 dependencies), so no D-10 stop was needed: every live edge already fits an approved cell.
- `scripts/signing-census-signers.json` lists the D-23 signer set. The census gains `outside-signer-set`, `stale-signer` and `bad-signers-file`. The existing `--self-test` passes 102 of 102 with no case added.
- CI step `Dependency rules gate (STRUCT-05)` runs `npm run check:deps` right after "Signing census gate (CHAR-04)", with no continue-on-error.
- W2 gate: `GATE_FAIL=0` on the first run.

## Task Commits

1. **AC-3 findings F1-F6** (before Task 1's test):
   - `773ec636` F1 (refactor)
   - `8ec93891` F2 (refactor)
   - `f56a9416` F3 (refactor)
   - `24fe1cc9` F4 (refactor)
   - `19cc80f4` F5 (refactor)
   - `203e9725` F6 (refactor)
2. **Task 1 (tracer): domain layout test**: `293e928f` (test). The tracer's verify re-ran green, so the plan expanded to Task 2.
3. **Task 2: dependency rules, signer set, CI step**: `1c5801e8` (feat). The AC-45 demonstration ran after this commit and was not committed (D-02).
4. **Task 3: W2 gate record**: `f8561dc3` (docs)

`check-restructure-commit --plan 27-14`: 8 judged, 0 failed. `--phase 27` inside the gate: exit 0.

## AC-3 findings (D-13 record; removed per the plan's Task 1 instruction)

| ID | Duplicate body | Removed into (lowest shared domain) | Commit | Tests run |
|----|----------------|-------------------------------------|--------|-----------|
| 27-14-F1 | unref'd 120 s timer executor in `exit/fullSell.ts:414` and `exit/partialSell.ts:106` (finality handlers) | `infra/withTimeout.ts` `unrefDelay(ms)` | `773ec636` | typecheck; AUD-EXIT-020, exitEngine/antiRugReason (11 pass) |
| 27-14-F2 | unref'd `cfg.pollMs` timer executor in `submission/mev/bloxroute.ts:188` and `flashbots.ts:214` (takeover receipt polls) | `unrefDelay` | `8ec93891` | AUD-TX-036, exitTakeoverBackstop, unit/mevStrategies (88 pass); AUD-TX-002 bloXroute takeover (24 pass); census |
| 27-14-F3 | coded-refusal factory `connection.ts:130 ownerRefusal` = `dbPath.ts:87 refusal` | `infra/db/dbPath.ts` `refusal` (exported, typed `Error & { code: string }`) | `f56a9416` | AUD-DB-015, AUD-DB-007, dbGuards (29 pass) |
| 27-14-F4 | `baseUnits` and `unixSeconds` in `safety/providers/mudra.ts` and `unicrypt.ts` | `safety/providers/lockShare.ts` (pure; defines the LockRecord both fill) | `24fe1cc9` | AUD-BUY-051, AUD-BUY-028, AUD-BUY-016, lockShare, isLiquidityLockedForChain, otherRoutes and 3 more (114 pass) |
| 27-14-F5 | D-57 `takeoverBid` closure in `flashbots.ts:160` and `passthrough.ts:379` | new `submission/mev/takeoverBid.ts` `takeoverBidOrThrow(log, ...)` | `19cc80f4` | AUD-TX-018, replacementBid, AUD-TX-036, AUD-TX-002 (34 pass); census; check:deps |
| 27-14-F6 | `submission/txSettle.ts:121` private `sleep(ms)` had the same body as `unrefDelay` | `unrefDelay` | `203e9725` | 8 settle/takeover realpath files (11 pass); census |

Grading (rule 4, own evidence): none of these is a bug. They are AC-3 quality findings with no capital effect.
- Every replacement keeps the same timer, the same `unref`, no added await or microtask, and the same thrown code and message.
- F5 passes each strategy's own `log`, so `tx.takeover.below-bump` keeps its module label (`mev-flashbots` / `mev-passthrough`).
- F5 imports `replacementBid` from the same `./reconciliation.ts` surface both strategies used, so every existing `vi.mock` of reconciliation still reaches it.
- No signing call moved. The census stayed at 17 sites, 15 locked, floor 17 after each commit.

F6 is a duplicate I created: F1's helper named its parameter `ms`, which made it token-identical to txSettle's existing private sleep. The rescan after F5 caught it, and F6 folds txSettle onto the single copy.

## The rules (`.dependency-cruiser.cjs`)

- **Matrix rows (13).** `matrix-infra`, `-config`, `-chain`, `-safety`, `-risk`, `-submission`, `-exit`, `-anti-rug`, `-execution`, `-detection`, `-ops` and `-api` each forbid every `src/` target outside the row's allowed cells, and module-named cells allow only those modules. `matrix-scripts` forbids detection and api. app has no row rule: it may import everything, and only main is closed.
- **Types-only and caller rules.** `matrix-infra-chain-types-only` and `matrix-chain-types-only` use `dependencyTypesNot: ['type-only']`. `matrix-anti-rug-exit-callers` (M2) allows only exitTrigger.ts and dryRunOutcomes.ts to import exit.
- **R-FRAGMENT (15).** One `fragment-<file>` rule per section 2 split: exit-engine, detector, reconciliation, db, env-number, tx-settle, provider, chain-registry, preflight, nonce-authority, db-schema, config-legacy, bloxroute, flashbots, bytecode-scan.
- **Steps fence (D-03, D-36).** `steps-fence` and `steps-fence-other-importers`.
- **R-SIGN import half.** `r-sign-signer-internals` (D-23), built from the signer JSON.
- **R-PRIVATE-SNIPE.** `snipe-no-public-buy-leg` is a `reachable` rule that targets `deliberateBuy.ts` and its `.steps*` modules until 27-32. `snipe-no-passthrough` bans the direct import.
- **R-API-LEAF, R-MAIN and cycles.** `api-only-from-app`, `nobody-imports-main` (src and scripts), and `no-circular` (kept).
- **R-ENV** is left to the 27-16 AST ban, as planned.

No path exception exists beyond the matrix's own named cells (NAC-4). The risk -> `gasMath.ts` crossing in `fragment-reconciliation` is the approved 6.1 risk-row cell and 5.1's declared exception, and `matrix-risk` still holds risk to `gasMath.ts` and `types.ts`.

## Signer set: approved list against where the 15 sites are now

The census (`--print`) finds the 15 locked src/ sites in exactly the 9 post-move files of 27-PLACEMENT.md 6.3. Every one is `locked`, and the count is unchanged (17 sites, 15 locked, 2 unlocked in `scripts/recover-sell-ladys.ts`, floor 17).

| Approved row (27-PLACEMENT) | Now | File (listed) |
|---|---|---|
| SIG-013 deliberateBuyBody public leg | SIG-014 `src/execution/deliberateBuy.ts:527` signTransaction | `src/execution/deliberateBuy.ts` |
| SIG-022/024/027 executePublicFallbackSell | SIG-042/044/047 `src/exit/publicFallbackV2.ts:165,182,287` | `src/exit/publicFallbackV2.ts` |
| SIG-032/034/037 executePublicFallbackSellV3 | SIG-052/054/057 `src/exit/publicFallbackV3.ts:133,150,238` | `src/exit/publicFallbackV3.ts` |
| SIG-062 signAndRelay | SIG-062 `src/submission/mev/bloxroute.ts:274` | `src/submission/mev/bloxroute.ts` |
| SIG-064/065/066 signAndSubmit | SIG-063/064/065 `src/submission/mev/flashbots.ts:352,422,500` | `src/submission/mev/flashbots.ts` |
| SIG-067 signAndSettle | SIG-067 `src/submission/mev/passthrough.ts:244` | `src/submission/mev/passthrough.ts` |
| SIG-069 sendOneApproval | SIG-069 `src/submission/privateApproval.ts:215` | `src/submission/privateApproval.ts` |
| SIG-070 sendTxWithRetry | SIG-070 `src/submission/txManager.ts:132` | `src/submission/txManager.ts` |
| SIG-071 sendReplacement | SIG-071 `src/submission/txSettle.ts:383` | `src/submission/txSettle.ts` |

Every site's home matches 27-PLACEMENT.md. Only the census row numbers differ: they are positional and shifted as files moved. The message-signing site, `flashbotsBundle.ts:124` `rawSendBundle` `signMessage` (now SIG-066), stays outside the set, as 6.3 says.

## AC-45 demonstration (one-time; output appended to `$TEMP/27-14-ac45.txt`)

Each rule ran once, on its own temp tree under the OS temp folder. Each tree held the real `.dependency-cruiser.cjs`, the signer JSON it reads, a minimal tsconfig.json and the violating modules. The command was `node scripts/check-deps.ts --root <tmp> --min-modules 1`. **Every run exited 1** with the summary line `check-deps: 2 modules, 1 dependencies cruised, N violations`; the snipe fixture had 3 modules and 2 dependencies. The violation lines follow, one block per rule:

```
no-circular: src/infra/a.ts -> src/infra/b.ts (cycle: src/infra/a.ts -> src/infra/b.ts -> src/infra/a.ts)
matrix-infra: src/infra/a.ts -> src/safety/b.ts
matrix-config: src/config/a.ts -> src/infra/db/index.ts
matrix-chain: src/chain/a.ts -> src/risk/b.ts
matrix-safety: src/safety/a.ts -> src/risk/b.ts
matrix-risk: src/risk/a.ts -> src/submission/minOut.ts
matrix-submission: src/submission/a.ts -> src/exit/b.ts
matrix-exit: src/exit/a.ts -> src/anti-rug/detector.ts
matrix-anti-rug: src/anti-rug/a.ts -> src/execution/b.ts
matrix-execution: src/execution/a.ts -> src/detection/b.ts
matrix-detection: src/detection/a.ts -> src/execution/intents.ts
matrix-ops: src/ops/a.ts -> src/exit/b.ts
matrix-api: src/api/a.ts -> src/execution/b.ts
matrix-scripts: scripts/a.ts -> src/detection/b.ts
matrix-infra-chain-types-only: src/infra/a.ts -> src/chain/b.ts            (a runtime import)
matrix-chain-types-only: src/chain/a.ts -> src/safety/b.ts                 (a runtime import)
matrix-anti-rug-exit-callers: src/anti-rug/a.ts -> src/exit/exitEngine.ts
fragment-exit-engine: src/exit/exitBudget.ts -> src/exit/log.ts
fragment-detector: src/anti-rug/registry.ts -> src/anti-rug/chainState.ts
fragment-reconciliation: src/submission/mev/types.ts -> src/submission/mev/bids.ts
fragment-db: src/infra/db/dbPath.ts -> src/infra/db/trades.ts
fragment-env-number: src/config/load.ts -> src/config/envSpecs.ts
fragment-tx-settle: src/submission/minOut.ts -> src/submission/settleTakeover.ts
  (also r-sign-signer-internals: src/submission/minOut.ts -> src/submission/settleTakeover.ts)
fragment-provider: src/infra/providers/socketTypes.ts -> src/infra/providers/wsOwner.ts
fragment-chain-registry: src/chain/chainStop.ts -> src/chain/registry.ts
fragment-preflight: src/ops/other.ts -> src/ops/preflight/common.ts
fragment-nonce-authority: src/infra/concurrency/exitManager.ts -> src/infra/concurrency/nonceLockQueue.ts
fragment-db-schema: src/infra/db/dbUpgrade.ts -> src/infra/db/legacyDataUpgrade.ts
fragment-config-legacy: src/config/load.ts -> src/config/requiredEnv.ts
fragment-bloxroute: src/submission/mev/types.ts -> src/submission/mev/bloxrouteCancel.ts
  (also r-sign-signer-internals on the same edge)
fragment-flashbots: src/submission/mev/types.ts -> src/submission/mev/flashbotsBundle.ts
  (also r-sign-signer-internals on the same edge)
fragment-bytecode-scan: src/safety/honeypot/index.ts -> src/safety/honeypot/proxyProof.ts
steps-fence: src/exit/monitor.ts -> src/exit/fullSell.steps.ts
steps-fence-other-importers: src/exit/monitor.extra.ts -> src/exit/fullSell.steps.ts
r-sign-signer-internals: src/submission/minOut.ts -> src/submission/mev/flashbotsBundle.ts
  (also fragment-flashbots on the same edge)
snipe-no-public-buy-leg: src/execution/snipeV2.ts -> src/execution/deliberateBuy.ts
  (fixture: snipeV2.ts -> helper.ts -> deliberateBuy.ts; the reachable rule caught the transitive path)
snipe-no-passthrough: src/execution/snipeV3.ts -> src/submission/mev/passthrough.ts
api-only-from-app: src/ops/a.ts -> src/api/server.ts
  (also matrix-ops on the same edge: every non-app row already forbids api)
nobody-imports-main: src/app/boot.ts -> src/app/main.ts
```

**Zero-module refusal.** The tree held the config, its signer list, tsconfig.json and only `src/empty.d.ts`, which the config's `exclude` drops:

```
$ node scripts/check-deps.ts --root <tmp>   (exit 2)
check-deps: checked zero modules
```

The first attempt at this run used a tree with no TypeScript input. It also exited 2, but for a different reason: dependency-cruiser stopped on TS18003 ("No inputs were found in config file") and never reached the wrapper's own refusal. I diagnosed this rather than count it, gave TypeScript an excluded `.d.ts` input, and re-ran the whole demonstration from an empty record.

**Census signer-set failure.** `src/submission/privateApproval.ts` was removed from the list in the working tree, then restored with `git checkout -- scripts/signing-census-signers.json` (porcelain empty afterwards):

```
$ npm run check:census
PROBLEM [outside-signer-set] src/submission/privateApproval.ts:215 contract.approve in sendOneApproval is a transaction-signing site outside the signer set (scripts/signing-census-signers.json, D-23); signing stays in the approved signer files
check-signing-census: 17 transaction-signing sites (locked 15, unlocked 2, unknown 0, dead 0), floor 17; excluded 0 by auditor and 53 by census; message-signing 1; files src 200, scripts 43; 1 problem(s)
(exit 1)
```

Task 2's automated verify passed on this record: every rule name has a failing line, and both 'checked zero modules' and 'outside the signer set' are present.

## W2 gate

The gate ran once, at `1c5801e8`, from 2026-12-17T05:59:56Z to 06:19:43Z. It printed `GATE_FAIL=0`. Every step exited 0, except `check:sizes`, which is W4 only and was recorded as `-`.

- **Suite:** 480 files, **2712 tests, 2712 passed, 0 failed, 0 skipped**, with data/ untouched (verify-prod-untouched: untouched).
  - Against W1 (479 / 2709) the difference is fully accounted for: 27-13 deleted directEntryGuard.test.ts (-1 file, -4 tests, D-20), 27-10 added exitEngine/monitorArm.test.ts (+1, +3), and this plan added domainLayout.test.ts (+1, +4).
- **Recordings (AC-9):** 158 of 158 compared equal (`match 158, written 0, differs 0`).
- **Invariant tests (AC-47, AC-48):** 7 baseline files, 37 tests, at their phase-start counts; 0 with a problem.
- **Census (AC-49):** `17 transaction-signing sites (locked 15, unlocked 2, unknown 0, dead 0), floor 17; ... 0 problem(s)`. Floor history: exit 0.
- **Commit checks:** `check-restructure-commit --phase 27` exit 0, `check:commits` exit 0, `check:smoke` exit 0.
- **Static checks:** `check:deps` (0 violations), `format:check`, `knip` and `check:cycles` exit 0. src, scripts, test, dashboard and contracts are clean.
- **Expected figures:** the schema migrations end at version 18 ("Created chain_stop table (schema version 18)"). `red-proof-conversions.ts --check-manifest` shows **16** failing rows, the same 16 that 27-13 left. None of them targets text this plan changed; the one fullSell row looks for a `submitPrivateSell` line that was not touched.
- Before the gate, the quick checks (typecheck, format:check, knip, check:vi-mock, check:cycles, check:deps) and the restructure judge on this plan's commits all passed, so the gate needed only one run.

## Decisions Made

See key-decisions in the frontmatter. In short:
- R-FRAGMENT is enforced by dependency-cruiser, as 6.4 says. The one crossing it admits is risk -> gasMath, which the matrix itself names.
- R-SIGN's import half is defined as "only the signer set imports its private pieces", and both checks read one signer list.
- The steps fence is split into two rules to satisfy dependency-cruiser's safe-regex check without loosening it.
- The snipe reachable ban also covers the future `deliberateBuy.steps*` modules.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The fence and steps patterns could not be written as one regex**
- **Found during:** Task 2
- **Issue:** dependency-cruiser bailed: "has an unsafe regular expression". Its safe-regex check counts `?` as a repetition, so `(\.steps(\.[^/.]+)?)?` is refused.
- **Fix:** the patterns became flat alternations. The fence became `steps-fence` plus `steps-fence-other-importers`, with the same meaning and no gap. Both are shown failing above.
- **Commit:** `1c5801e8`

**2. [Rule 3 - Blocking] The fixture runs needed `--min-modules 1`**
- **Found during:** Task 2
- **Issue:** the plan's `node scripts/check-deps.ts --root <tmp>` would hit the default floor of 100 and exit 2 before printing the violation.
- **Fix:** fixture runs pass `--min-modules 1`. The zero-module run uses the real floor.

**3. [Rule 1 - Bug, my own] F1 created a new duplicate body**
- **Found during:** the rescan after F5
- **Issue:** `unrefDelay(ms)` came out token-identical to txSettle's private `sleep(ms)`.
- **Fix:** F6 (`203e9725`) folds txSettle onto `unrefDelay`.

**4. [Plan detail] The census self-test fixture builder writes a signer list**
- **Change:** `writeFixture` now writes a signer list naming each fixture's own src/ files unless a case supplies one, exactly as the plan allows.
- **Result:** no case was added and no expectation changed. 102 of 102 still pass, and so do AUD-SCRIPTS-021 and signingCensusGate.

**Total deviations:** 3 auto-fixed (2 blocking, 1 self-introduced duplicate) plus 1 planned builder change. **Impact:** none on scope; every approved rule is present and proven able to fail.

## Issues Encountered

- The zero-module demonstration first stopped on TS18003 inside dependency-cruiser, not on the wrapper's refusal. It was diagnosed and re-run as described above; I did not accept an exit 2 for the wrong reason.
- ESLint (report-only until Phase 31) flagged one new `restrict-template-expressions` hit on my census message. It is fixed with `String(s.line)`. The hits in `takeoverBid.ts` are on the moved lines, unchanged, and the repo total drops because two copies became one.

## Stop-the-line review

There was no capital-safety issue, no falsified premise, no forbidden live edge, no census change, no recording difference and no behavior difference.

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

- Wave 2 is closed. The layout, the dependency rules and the signer set block CI.
- **27-32:** re-point `snipe-no-public-buy-leg` at `src/execution/deliberateBuy.steps.publicLeg.ts`. When that module carries SIG-014, add it to `scripts/signing-census-signers.json` (D-36).
- **27-19:** when the config -> `infra/logger.ts` edge is removed, drop that allowance from `matrix-config` (M1).
- **27-20:** its timer count shrinks by the call sites folded into `unrefDelay`; the registry replaces that one helper.

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-17*

## Self-Check: PASSED

All 4 created files exist; all 9 plan commits (773ec636 8ec93891 f56a9416 24fe1cc9 19cc80f4 203e9725 293e928f 1c5801e8 f8561dc3) are ancestors of HEAD.
