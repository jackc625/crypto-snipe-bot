---
phase: 24
reviewers: [codex, antigravity]
reviewed_at: 2026-11-14T00:23:52Z
plans_reviewed: [24-01-PLAN.md, 24-02-PLAN.md, 24-03-PLAN.md, 24-04-PLAN.md, 24-05-PLAN.md, 24-06-PLAN.md, 24-07-PLAN.md, 24-08-PLAN.md, 24-09-PLAN.md, 24-10-PLAN.md, 24-11-PLAN.md, 24-12-PLAN.md, 24-13-PLAN.md, 24-14-PLAN.md, 24-15-PLAN.md, 24-16-PLAN.md, 24-17-PLAN.md, 24-18-PLAN.md, 24-19-PLAN.md, 24-20-PLAN.md, 24-21-PLAN.md]
reviewed_head: 173fe26
models:
  codex: "gpt-6.1-sol (reasoning=xhigh)"
  antigravity: "gemini-4-argon-high"
model_sources:
  codex: "pinned"
  antigravity: "pinned"
discarded_reviewers:      # ran and exited 0, but its output is not a review of these plans; excluded from the consensus
  antigravity:
    reason: "ungrounded: compressed its context 3 times and wrote the review after the last compression without re-reading; plan summaries and finding IDs do not match the repository"
    raw_output: ".planning/phases/24-capital-safety-fixes/.review-diagnostics/20261114T002423Z-gsd-review-px4r50/gsd-review-antigravity.md"
---

# Cross-AI Plan Review — Phase 24

<!-- gsd:plan-revision-conflicts:begin -->
## Plan-Revision Conflicts
<!-- gsd:plan-revision-conflicts:end -->

## Codex Review

Read-only review completed for **all 21 plans**, using the repository source, test harness, checker, and phase contract. No files were changed, and no test suites, fork runs, or live operations were executed.

## 24-01

**Summary:** The plan correctly puts recorded operator decisions before implementation and accounts for the existing checker restriction. Its main weakness is that the proposed validation establishes that a ruling has a reference, rather than establishing that the recorded text matches that reference.

**Strengths**

- The checker change is necessary: [check.ts:870](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/.planning/audit/tools/check.ts:870) currently rejects decided cards outside the Phase 22 allowlist. Updating this before recording Phase 24 decisions avoids an immediate gate failure.
- The plan preserves existing decision shapes and records newly required alternatives explicitly rather than forcing them into unsuitable old options.

**Concerns**

- **MEDIUM:** The proposed `ruling_ref` check accepts a file containing the card ID **or any D-ID**. The shared context contains many such IDs, so an incorrect ruling can satisfy this check. Current validation at [check.ts:872](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/.planning/audit/tools/check.ts:872) likewise checks only that ruling text exists.

**Suggestions**

- Store the specific D-ID and validate the ruling against that section’s exact text, or record and verify its content hash.
- Add a negative case using a valid card, valid option, and incorrect ruling copied from another decision.

**Risk Assessment: MEDIUM.** Ordering is sound; ruling provenance needs stronger validation.

## 24-02

**Summary:** This is the phase’s most consequential tooling plan. The proposed mechanisms are useful, but three concrete issues can either block execution or allow insufficient evidence to satisfy closure.

**Strengths**

- The proof design respects the existing labelled-failure mechanism. [knownBug.ts:111](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/test/realpath/harness/knownBug.ts:111) deliberately throws when observed behavior changes, making explicit conversion and attribution appropriate.
- Proving at each finding’s own fix commit avoids imposing unnecessary revertibility constraints on later implementation.

**Concerns**

- **HIGH:** The proof requires a labelled failure for **every claim**, but existing tests contain multiple claims in one `it`. For example, [AUD-BUY-001.test.ts:238](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/test/realpath/triage/AUD-BUY-001.test.ts:238) and `:251` share a test body. After conversion, the first strict assertion failure prevents the second claim from executing. The same pattern exists in BUY-002, EXIT-004, EXIT-013, and EXIT-015. The requirement at [24-02-PLAN.md:336](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/.planning/phases/24-capital-safety-fixes/24-02-PLAN.md:336) therefore cannot be met as written.
- **HIGH:** The closure checker requires only that the proof path exists—[24-02-PLAN.md:176](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/.planning/phases/24-capital-safety-fixes/24-02-PLAN.md:176). A failed, stale, or unrelated proof file could satisfy that condition.
- **MEDIUM:** `--out` writes a new repository file before the script checks that the main checkout’s status is unchanged (`:338` and `:339`). Expected proof output can therefore trigger the script’s own mutation detector.

**Suggestions**

- Isolate claims into independently runnable tests before requiring per-claim RED coverage.
- Validate proof contents: finding ID, passing result, fix commits, `provedAt`, complete claim coverage, and two RED/two GREEN runs.
- Perform the checkout-integrity comparison before publishing output, or explicitly account for the designated output file.

**Risk Assessment: HIGH.** Fix these tooling contracts before implementation starts.

## 24-03

**Summary:** Triage-before-fix is correctly enforced, and the plan distinguishes unreproduced candidates from evidence-backed closure. The main execution risk is discovering too late that the frozen harness cannot express a required scenario.

**Strengths**

- Deterministic fault injection fits the available harness: [chain.ts:909](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/test/realpath/harness/chain.ts:909) provides `failNext`, and `:921` provides `hold`.
- The plan correctly allows an unreproduced result without inventing a NOT-A-BUG conclusion.
- The fourteen listed candidates are currently S2/S3, consistent with the stated ruling requirements.

**Concerns**

- **MEDIUM:** The plan prohibits harness changes while permitting missing reorg capability to produce an unreproduced result. The harness stores receipts at [chain.ts:1265](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/test/realpath/harness/chain.ts:1265), but the plan does not first establish a complete reorg-driving fixture. This could leave a key teardown claim unresolved until phase close.
- **MEDIUM:** The multi-claim test structure can reproduce the proof-runner problem identified in 24-02.

**Suggestions**

- Establish the required receipt, reorg, and restart-driving capabilities before triaging their dependent findings.
- Make each labelled claim independently runnable from the outset.
- Require token-contract semantics to be confirmed by the fork fixture where encoded RPC responses alone cannot establish reachability.

**Risk Assessment: MEDIUM.** Good triage discipline, with harness capability uncertainty.

## 24-04

**Summary:** The fork plan appropriately makes missing fixtures and contradicted premises blocking. However, its required ledger verification is not supported by the current fork project configuration.

**Strengths**

- Sequential fork execution matches the actual shared-node constraint documented at [vitest.config.ts:72](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/vitest.config.ts:72).
- The plan’s refusal to silently skip dependent replays addresses a real weakness in the existing fork tests.

**Concerns**

- **HIGH:** [vitest.config.ts:70](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/vitest.config.ts:70) loads only `test/fork/setup.ts` as fork global setup. The ledger summary is written by [ledgerRun.ts:284](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/test/rails/ledgerRun.ts:284), which this project does not load. The wrapper requires that summary at [verify-prod-untouched.ts:279](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/scripts/verify-prod-untouched.ts:279). The proposed ledger-required fork command will fail without explicit integration.
- **MEDIUM:** HORSE still has a null token address at [eth-v2-horse.json:5](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/test/fork/fixtures/rugs/eth-v2-horse.json:5). Runtime resolution needs to be an explicit validated fixture step.
- **MEDIUM:** Redacting the spawned node’s stderr does not cover every failure source; compilation is separately executed at [setup.ts:15](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/test/fork/setup.ts:15).

**Suggestions**

- Add and verify fork ledger lifecycle integration before presenting operator commands.
- Separate fixture-resolution failures from substantive replay results.
- Exercise redaction through compile, startup, reset, and test-failure output paths.

**Risk Assessment: HIGH.** The first required fork run currently has a mechanical blocker.

## 24-05

**Summary:** Centralizing ownership, priority, and cancellation inside nonce authority is the right design. The proposed background reorg check needs a defined connection to durable trading state.

**Strengths**

- The existing lock is a promise chain without ownership or queue bounds—[nonceAuthority.ts:63](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/utils/nonceAuthority.ts:63). Rebuilding its internals preserves a useful central enforcement point.
- The plan correctly distinguishes private-attempt expiry from public-transaction settlement before yielding nonce authority.

**Concerns**

- **HIGH:** The background reorg mechanism at [24-05-PLAN.md:213](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/.planning/phases/24-capital-safety-fixes/24-05-PLAN.md:213) can detect changed inclusion after success has already returned, but does not specify how it repairs the trade, intent, or monitor state. Current reconciliation returns success directly at [reconciliation.ts:569](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/utils/mevStrategies/reconciliation.ts:569).
- **MEDIUM:** Queue and ownership correctness must cover cancellation racing with grant, not only timeout while definitely waiting.

**Suggestions**

- Define provisional inclusion and finality separately, with an explicit state-reconciliation callback or durable reconciliation job.
- Test a reorg after the caller records success and another wallet operation has begun.
- Test timeout/cancellation at the exact grant boundary and ensure the operation cannot subsequently run.

**Risk Assessment: HIGH.** Nonce safety is well targeted, but finality detection alone does not repair state.

## 24-06

**Summary:** The plan addresses real startup and containment defects. Its machine-wide exclusion claim needs stronger operational evidence, and startup rejection handling should cover the reusable entry point consistently.

**Strengths**

- Moving the lock is justified: [processLock.ts:81](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/utils/processLock.ts:81) currently derives its directory from `os.homedir()`.
- Retaining lock acquisition before stateful bot loading follows the ordering at [main.ts:69](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/main.ts:69).

**Concerns**

- **MEDIUM:** Changing `HOME`, `USERPROFILE`, and working directory under one account does not prove cross-account ACL behavior. CAP-18 explicitly includes different OS users.
- **MEDIUM:** [main.ts:70](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/main.ts:70) calls `opts.startBot()` without returning or observing its promise. Fixing only the executable callback leaves the reusable `runMain` contract capable of discarding a rejection.
- **MEDIUM:** Sweeping probe directories needs protection against deleting another active probe, especially because preflight is a separate process.

**Suggestions**

- Add an explicit cross-account acceptance check or a documented fail-closed directory provisioning test.
- Make asynchronous startup ownership explicit in `runMain` and test it without global rejection handlers.
- Give probe cleanup a per-database ownership/liveness rule.

**Risk Assessment: MEDIUM.** The fixes are feasible, but the strongest claims exceed the proposed evidence.

## 24-07

**Summary:** A single WebSocket owner directly addresses the current competing lifecycle paths. The missing details are connection deadlines and serialization across reconnect, registration, and detachment.

**Strengths**

- Provider creation is currently spread across [provider.ts:37](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/utils/provider.ts:37), `bot.ts`, and the detector. Consolidating ownership removes a concrete source of replacement and listener races.
- Reusing a shared chunked-log helper is appropriate for both reconnect backfill and HTTP polling.

**Concerns**

- **HIGH:** Reattaching subscribers “in registration order” does not define what happens when Stop, unregister, or new-position registration occurs during reconnect. A stale attachment can restore a subscriber that was deliberately detached.
- **MEDIUM:** The reconnect attempt fails on `error` or `close` before `open`, but lacks an explicit opening deadline—[24-07-PLAN.md:198](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/.planning/phases/24-capital-safety-fixes/24-07-PLAN.md:198). A socket that never completes the handshake can stall recovery.

**Suggestions**

- Serialize lifecycle changes and associate attachment work with a connection generation.
- Add a bounded connection-opening timeout and invalidate all work from replaced generations.
- Test Stop/register/unregister during reconnect and shutdown during attachment.

**Risk Assessment: HIGH.** The owner is necessary, but its concurrency contract needs to be explicit.

## 24-08

**Summary:** Independent Wave A verification is well placed. The gate needs stronger evidence validation and a durable record of the exact head that passed the full suite.

**Strengths**

- Independent reruns address the self-certification problem.
- The full-suite ledger requirement uses an existing mechanism: [ledgerRun.ts:284](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/test/rails/ledgerRun.ts:284) produces run evidence rather than relying only on printed test counts.

**Concerns**

- **HIGH:** Promotion depends on the proof-validation weaknesses in 24-02. Current register handling at [check.ts:770](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/.planning/audit/tools/check.ts:770) does not establish the contents and provenance of a successful independent proof.
- **MEDIUM:** The gate writes detailed outputs to scratch storage while committing summary counts—[24-08-PLAN.md:127](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/.planning/phases/24-capital-safety-fixes/24-08-PLAN.md:127). Historical per-fix proofs do not themselves identify the later head that passed the full suite.

**Suggestions**

- Consume validated proof documents, not merely existing paths.
- Commit a compact gate result containing HEAD, command, report hash, ledger identity, counters, and verdict.
- Include explicit independent review of containment changes that have no finding-specific `Fixes:` proof.

**Risk Assessment: HIGH until 24-02 is corrected; otherwise MEDIUM.**

## 24-09

**Summary:** This plan covers important enforcement and accounting inconsistencies, but the proposed amount migration contains a concrete interpretation error, and the parser change conflicts with existing real-boot tests.

**Strengths**

- Central parsing addresses actual permissive parsing at [riskManager.ts:28](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/riskManager.ts:28).
- A unified held-position lifecycle appropriately replaces inconsistent query-specific treatment.

**Concerns**

- **HIGH:** The rule “decimal string → native units; integer string → wei” is unsafe—[24-09-PLAN.md:153](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/.planning/phases/24-capital-safety-fixes/24-09-PLAN.md:153). Buy writers store the configured native amount at [bot.ts:1140](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/bot.ts:1140). Thus `"1"` can mean one ETH, while the migration interprets it as one wei.
- **HIGH:** Sell `amount_in` is raw token quantity at [exitEngine.ts:1086](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/exitEngine.ts:1086). “Every amount in wei” must distinguish native wei from token base units.
- **HIGH:** Restricting `DASHBOARD_PORT` to a minimum of one breaks real-boot fixtures using port zero, including [boot.test.ts:71](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/test/realpath/ordering/boot.test.ts:71).
- **MEDIUM:** `MAX_POSITION_SIZE` currently has an unset/null meaning at `riskManager.ts:32`; a numeric-only parser must preserve it without inventing a new default.

**Suggestions**

- Define migration rules by schema version, action, and column—not lexical appearance.
- Add fixtures for integer native amounts and tokens with different decimals.
- Preserve ephemeral test ports through an explicit server dependency, and support optional numeric settings.

**Risk Assessment: HIGH.** Resolve the unit contract before any migration lands.

## 24-10

**Summary:** Write-ahead buy intents are appropriate and the kill-point coverage is strong. Two recovery branches still permit a landed position to escape the promised durable, armed outcome.

**Strengths**

- The plan closes the actual ordering window: submission precedes the buy-row insertion at [bot.ts:1129](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/bot.ts:1129).
- Recording signed hashes before sending, including later attempts, is materially stronger than recording a returned transaction hash afterward.

**Concerns**

- **HIGH:** Boot reconciliation classifies a consumed nonce with no matching receipt as `landed-not-ours`—[24-10-PLAN.md:182](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/.planning/phases/24-capital-safety-fixes/24-10-PLAN.md:182). Receipt propagation can lag nonce visibility. Missing receipts do not establish that the transaction was someone else’s.
- **HIGH:** “Arm in memory” after a persistent trade-row write failure lacks a defined identity path. Exit state references a trade row at [dbSchema.ts:60](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/utils/dbSchema.ts:60), and current arming uses a trade ID at `bot.ts:1164`. The trigger test removes its fault after the first failure, proving transient recovery only.
- **MEDIUM:** Reservations, unresolved intents, and pending trade rows need an explicit transfer-of-ownership rule to avoid double-counting the same exposure.

**Suggestions**

- Keep consumed-nonce/missing-receipt outcomes unresolved until transaction identity is established.
- Add delayed-receipt-after-restart and persistent-SQLite-failure cases.
- Define an intent-backed monitoring identity or another durable recovery path.
- Test capacity while reservations transition into intents and trades.

**Risk Assessment: HIGH.** Recovery must remain conservative when chain or database evidence is incomplete.

## 24-11

**Summary:** The intake and floor changes are broadly aligned with the rulings. The locked-share implementation, however, measures locker custody rather than necessarily measuring active locked liquidity.

**Strengths**

- Fixing GoPlus field handling targets the actual numeric-only comparison at [goplus.ts:64](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/utils/safetyProviders/goplus.ts:64).
- Deleting the dead approval paths is preferable to retaining a disabled signing route.

**Concerns**

- **HIGH:** The proposed gate counts a locker contract’s entire on-chain LP balance once it reports a lock. Existing providers answer whether **any** lock remains active—[unicrypt.ts:29](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/utils/safetyProviders/unicrypt.ts:29), [mudra.ts:27](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/utils/safetyProviders/mudra.ts:27). That does not establish that the entire custody balance remains locked.
- **MEDIUM:** “Mark processed only after routing succeeds” needs a routing result. [alphaDrop.ts:23](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/alphaDrop.ts:23) returns `Promise<void>`, and `:55` catches routing failures internally. Awaiting it cannot distinguish success from handled failure.

**Suggestions**

- Sum active lock amounts by verifiable lock identity; deduplicate custody and burn balances separately.
- Test a locker containing both expired and active allocations.
- Return an explicit routing outcome and maintain an in-flight address claim until it resolves.

**Risk Assessment: HIGH.** Custody-based lock accounting can incorrectly pass the safety gate.

## 24-12

**Summary:** Leg-aware fees and centralized settlement address genuine defects. The plan needs to distinguish legacy fee markets from failed EIP-1559 reads and accurately describe its stuck-wallet behavior.

**Strengths**

- The current affordability estimate is explicitly derived from `maxFeePerGas − maxPriorityFeePerGas` at [passthrough.ts:63](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/utils/mevStrategies/passthrough.ts:63); replacing that estimate is justified.
- Applying replacement rules and ceilings through one settlement helper reduces inconsistent nonce handling.

**Concerns**

- **HIGH:** The new helper refuses a missing `baseFeePerGas`, while the same plan retains and fixes legacy transactions. Current legacy handling uses `gasPrice` at `passthrough.ts:66`. A legitimate legacy block must not be treated as an unavailable EIP-1559 fee read.
- **MEDIUM:** [24-12-PLAN.md:345](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/.planning/phases/24-capital-safety-fixes/24-12-PLAN.md:345) keeps the lock indefinitely once replacement is ceiling-blocked. That follows D-05’s safety choice, but contradicts later completion language saying the operation never holds the lock forever.
- **MEDIUM:** The new replacement helper’s interface does not explicitly carry the buy-intent `onSigned` hook, although every replacement hash must be durable before broadcast.

**Suggestions**

- Model legacy and EIP-1559 fee inputs explicitly.
- Describe ceiling-blocked wallets as quarantined/stuck and specify observable recovery behavior.
- Make replacement-hash persistence part of the settlement interface and tests.

**Risk Assessment: HIGH.** Fee-market compatibility and durable replacement tracking need resolution.

## 24-13

**Summary:** Moving deliberate buys into the long-running bot removes the dangerous second lifecycle. Guard validation must remain authoritative after the operator has spent time at the confirmation prompt.

**Strengths**

- The existing startup callback discards asynchronous startup work at [main.ts:94](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/main.ts:94); the planned integrated lifecycle provides a clear place to own startup and monitoring.
- Command-line-only instructions prevent a plain restart from repeating the deliberate buy.
- Holding a claim and reservation during confirmation addresses concurrent intake.

**Concerns**

- **HIGH:** The plan confines guard changes to startup helpers, while `executeDeliberateBuy` rechecks only token ownership/intents inside the nonce lock. Pause, breaker state, cooldown, and daily loss can change while confirmation is pending. Current enforcing conditions are evaluated dynamically in [riskManager.ts:95](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/riskManager.ts:95).
- **MEDIUM:** Taking a risk reservation before offering overrides needs a defined refusal path; otherwise a guard enforced by reservation itself may prevent the promised per-buy override.

**Suggestions**

- Revalidate all non-overridden guards immediately before signing.
- Bind overrides to named guards and the exact instruction, then carry that authorization into the final check.
- Test a pause or breaker trip while the confirmation prompt is open.

**Risk Assessment: HIGH.** Confirmation-time approval is not sufficient for signing-time safety.

## 24-14

**Summary:** Separating read-only preflight from deliberate upgrades is well justified. The proposed import-write cleanup omits other existing migration side effects.

**Strengths**

- [preflight.ts:49](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/preflight.ts:49) imports the database module, which opens the database and applies pragmas/migrations at [db.ts:30](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/utils/db.ts:30). Cutting the entire import path addresses the actual mechanism.
- Whole-import-graph checking is stronger than removing one direct import.

**Concerns**

- **HIGH:** Removing `migrateSchema` does not make database import write-free. [db.ts:122](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/utils/db.ts:122) also executes JSON migration, followed by legacy-chain normalization. The latter issues an UPDATE at `db.ts:112`; JSON migration can insert rows and rename a file.
- **MEDIUM:** Collecting all invalid settings requires validation before imports or construction that already parse them. [scripts/preflight.ts:21](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/scripts/preflight.ts:21) imports runtime modules, and `:87` builds the registry before the preflight call.

**Suggestions**

- Move every data-changing normalization/import into the explicit upgrade path.
- Test current-schema databases containing legacy rows and a legacy JSON file.
- Add an initial side-effect-free configuration validation stage before runtime module construction.
- Test several simultaneous invalid settings, not only one.

**Risk Assessment: HIGH.** The no-write promise currently exceeds the listed cleanup.

## 24-15

**Summary:** The Wave B gate correctly combines historical RED→GREEN proofs with a full run on the merged tree. It needs to establish that later test edits have not weakened the assertions those historical proofs certified.

**Strengths**

- Wave B touches both buy records and enforcing risk queries, so a complete suite is warranted.
- The deliberate-buy interim-rule update is correctly conditional on both relevant fixes and proofs.

**Concerns**

- **MEDIUM:** A proof at a finding’s own commit certifies that version of its assertion. A later weakened assertion can still pass the head suite. [knownBug.ts:106](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/test/realpath/harness/knownBug.ts:106) validates a claim’s supplied values, not their historical preservation.
- **HIGH:** The promotion gate inherits 24-02’s insufficient proof-content validation; current fixed-record checking at [check.ts:773](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/.planning/audit/tools/check.ts:773) is not evidence validation.

**Suggestions**

- Have the independent reviewer inspect every later edit to converted assertions, recording an unchanged hash or an explicit old-to-new mapping.
- Commit the full gate’s head identity and report/ledger hashes.
- Make proof-content validation a prerequisite for promotion.

**Risk Assessment: MEDIUM after 24-02 is fixed; otherwise HIGH.**

## 24-16

**Summary:** Routine sell floors and private, capped approvals are appropriate. The fork evidence must prove the production implementation, including the interaction between transfer taxes and bounded floors.

**Strengths**

- The plan separates sell quotes from the price probe and recognizes that approvals must share nonce authority.
- Existing sell execution and approval handling are concentrated in [exitEngine.ts:538](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/exitEngine.ts:538), making a shared approval mechanism practical.

**Concerns**

- **HIGH:** A supporting-fee-on-transfer swap does not by itself establish executability under the new floor. A reserve-based `getAmountsOut` quote can exceed actual proceeds after transfer tax. The switch can still revert against the routine floor.
- **HIGH:** The pre-fix fork replay in 24-04 validates manually constructed transactions. This plan does not explicitly repeat the replay through the completed production sell builder and accounting path.
- **MEDIUM:** Approve-at-buy must not postpone protection. Current buy handling already awaits an alert before arming at [bot.ts:1149](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/bot.ts:1149); another awaited transaction in that interval would extend the vulnerability.

**Suggestions**

- Replay the actual production V2/V3 sell paths after implementation.
- Include taxed-token cases using the real routine floor; surface any policy contradiction under D-49.
- Explicitly arm protection before awaiting approve-at-buy.

**Risk Assessment: HIGH.** Calldata support, price protection, and executable net proceeds must be proven together.

## 24-17

**Summary:** Monitor recovery, decimals handling, and durable tier identities are well targeted. Crash-safe exits need more than moving writes earlier, and the new price definition must not silently change dashboard valuation units.

**Strengths**

- The initial-price failure is real: `startExitMonitor` returns without a monitor when the initial quote fails at [exitEngine.ts:1873](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/exitEngine.ts:1873).
- Persisting probe metadata and rejecting invalid baselines directly support repeatable resume behavior.

**Concerns**

- **HIGH:** Writing sell rows immediately after receiving a receipt still leaves a crash window between mining and the first durable write. Current partial sells submit at [exitEngine.ts:1534](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/exitEngine.ts:1534), then write records later. Reordering alone cannot guarantee crash-safe tier completion.
- **HIGH:** `queryPrice` currently returns total output for the requested quantity—[exitEngine.ts:335](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/exitEngine.ts:335). Dashboard valuation treats it as total liquidation value at [positions.ts:144](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/api/helpers/positions.ts:144). Changing it to price per whole token without adapting callers corrupts dashboard value and P&L.

**Suggestions**

- Add durable exit-attempt identity and boot reconciliation, with idempotent sell/tier writes.
- Kill the process after mining but before receipt handling or record insertion.
- Separate amount-out quoting from normalized price APIs, and verify all callers’ units.

**Risk Assessment: HIGH.** Durability and price API contracts remain incomplete.

## 24-18

**Summary:** The emergency job and chain controls address important operator needs. The plan must distinguish a timed-out caller from a transaction that is still settling, and must close the stop-versus-queued-buy race.

**Strengths**

- The existing emergency endpoint performs sequential sells inside the HTTP request at [controls.ts:122](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/api/routes/controls.ts:122). Returning a job ID is a justified behavioral improvement.
- Separating operator emergency reasons from anti-rug reasons correctly preserves the bounded emergency floor.

**Concerns**

- **HIGH:** Budget expiry can mark a position failed-held while an already-submitted sell continues settling. The existing watchdog explicitly demonstrates this distinction: [exitWatchdog.ts:60](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/utils/exitWatchdog.ts:60) races a timer against an operation that continues running. Final job state cannot be determined from timer expiry alone.
- **HIGH:** Checking stopped state at intake/claim time does not stop a handler that passed the check and is waiting for nonce authority. Stop needs a final pre-sign check.
- **MEDIUM:** Advancing to another position on the same stuck wallet can consume its entire budget waiting behind the unsettled nonce.

**Suggestions**

- Add an explicit `settling` state and reconcile late outcomes into the job.
- Cancel unstarted work and recheck stop/budget state after lock acquisition.
- Test Stop while a buy is queued and budget expiry immediately before and after broadcast.

**Risk Assessment: HIGH.** Timeout, cancellation, and chain settlement need distinct states.

## 24-19

**Summary:** The plan covers the right anti-rug mechanisms, but it introduces two insufficiently specified data dependencies: the baseline sell quote and a safe reconnect checkpoint.

**Strengths**

- Chunking is justified by the existing broad HTTP log requests at [detector.ts:631](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/anti-rug/detector.ts:631).
- Persisted breaker state and durable dry-run evidence directly improve restart behavior and operator evidence.

**Concerns**

- **HIGH:** V3 signal 3 needs a baseline quote for the same token amount, but the current baseline stores liquidity, tick, and fee—not that quote or reference amount. See [dbSchema.ts:121](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/utils/dbSchema.ts:121) and [lpBaseline.ts:148](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/anti-rug/lpBaseline.ts:148). The plan specifies comparison but not durable capture/recovery of its denominator.
- **HIGH:** Advancing `last_seen_block` from the live block stream can overtake unfinished backfill or failed subscriber processing. Existing backfill deliberately avoids advancing on log-read failure at [detector.ts:1122](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/src/anti-rug/detector.ts:1122).
- **MEDIUM:** Transaction-hash deduplication must not mark a transaction handled before all relevant logs have been evaluated.

**Suggestions**

- Persist the baseline quote, amount, route, and snapshot block with a defined missing-baseline policy.
- Separate observed head from successfully processed subscriber checkpoints.
- Test backfill failure while new live blocks arrive.
- Aggregate transaction evidence before applying terminal deduplication.

**Risk Assessment: HIGH.** Incorrect baselines or checkpoints can silently disable protection.

## 24-20

**Summary:** The independent Wave C gate is appropriate, but its acceptance evidence should include the dashboard behavior introduced by the wave and validated proof documents for every promoted finding.

**Strengths**

- Separate review is particularly valuable after changes to pricing, teardown, approvals, and emergency execution.
- Repeating the census and requiring deterministic counts is a useful defense against signing-path omissions.

**Concerns**

- **HIGH:** The register/proof validation gap from 24-02 remains a prerequisite. Existing marker-based checking at [check.ts:770](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/.planning/audit/tools/check.ts:770) cannot substitute for validating successful proof contents.
- **MEDIUM:** Backend proofs and dashboard type checking do not establish that the dialog correctly handles job IDs, polling, repeated requests, and late outcomes. [sourceTextGate.test.ts:105](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/test/unit/sourceTextGate.test.ts:105) explicitly retains dashboard source-text exceptions; those are not browser interaction evidence.

**Suggestions**

- Require validated proof documents before promotion.
- Record completion of the seeded-dashboard interaction checks, including an expired budget followed by a late settlement.
- Preserve the gate head, suite report hash, and ledger verdict alongside the rerun index.

**Risk Assessment: MEDIUM after the prerequisite tooling fixes; otherwise HIGH.**

## 24-21

**Summary:** The closer properly separates operator-only work from automated verification and keeps trading off. Its failure-recovery wording and phase-range selection should be tightened.

**Strengths**

- Fresh backup verification before the operator step is appropriate for the existing wrapper’s byte-comparison mechanism at [verify-prod-untouched.ts:759](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/scripts/verify-prod-untouched.ts:759).
- Explicit confirmation of newly introduced money settings avoids silently treating planner assumptions as operator-approved defaults.
- The plan preserves unreproduced findings for actual operator rulings.

**Concerns**

- **MEDIUM:** The plan says the backup “restores the pre-state,” but the wrapper reports differences and returns a verdict; it does not restore the backup. Its result construction at [verify-prod-untouched.ts:802](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/scripts/verify-prod-untouched.ts:802) contains no recovery action.
- **MEDIUM:** Deriving newly added settings from `merge-base main HEAD` at [24-21-PLAN.md:213](C:/Users/jackc/WebstormProjects/crypto-snipe-bot/.planning/phases/24-capital-safety-fixes/24-21-PLAN.md:213) makes the list dependent on branch topology. The phase already has a more reliable frozen starting SHA.
- **MEDIUM:** The final PASS is only as trustworthy as the proof-document validation specified in 24-02.

**Suggestions**

- Define the response to an unchanged-data failure: stop, preserve evidence, identify the difference, and use an explicit reviewed recovery procedure.
- Derive phase changes from `frozen_at_sha`.
- Rehearse final preflight against an unmigrated schema-7 copy with final code before presenting the real-environment command.

**Risk Assessment: MEDIUM.** The operator boundary is sensible once upstream correctness and recovery details are resolved.

## Cross-plan assessment

**Overall risk: HIGH.** The plans have strong traceability and generally sound subsystem ordering, but several central safety claims are not yet supported by complete mechanisms or executable proof procedures.

The highest-priority revisions are:

1. **Repair proof tooling:** independently runnable claims, validated proof contents, and output handling that does not violate checkout-integrity checks.
2. **Make the fork gate executable:** integrate ledger generation, then replay completed production sell paths.
3. **Define amount units precisely:** replace lexical migration heuristics with action/column/version rules.
4. **Complete durable recovery:** delayed receipts, persistent database failures, replacement hashes, and sell-side crash windows.
5. **Specify asynchronous state ownership:** WebSocket generations/checkpoints, signing-time guards, and emergency jobs that remain observable while transactions settle.

These revisions can stay within the existing subsystem plans. Additional plan splitting or another broad tooling layer is unnecessary.

---

## Antigravity Review

> **Discarded: not a valid review of these plans. Not counted in the consensus. Do not plan from it.**

The lane exited 0 and wrote a 105 KB report with a section for each of the 21 ids, so the plan-coverage check passed. That check only looks for headings. The content does not describe the Phase 24 plans:

- **It wrote from compressed memory.** Its transcript (`~/.gemini/antigravity-cli/brain/0865af4f-d9e7-458c-bac5-242e1c811d0d/`) shows three context compressions (`CHECKPOINT` at steps 33, 61 and 101; 00:08, 00:10 and 00:11 UTC). The whole review is step 102, written after the last compression with no further reads. Plans 24-01 to 24-11 (prompt lines 1398-5796) were last read before the first compression.
- **Its finding IDs do not exist.** It cites families that appear in no file under `.planning/audit/findings/` and in no plan: AUD-NONCE-\*, AUD-LOCK-\*, AUD-SIGN-\*, AUD-MEV-\*, AUD-TG-\*, AUD-HONEY-\*, AUD-OPS-\*, AUD-CONF-\*, AUD-SOL-\*, AUD-GAS-\*.
- **Its plan summaries describe other work.** 24-01 appears as a backup-and-baseline plan (actually: recording rulings D-01..D-55 in their cards). 24-07 appears as the SQLite layer (actually: the WebSocket owner). 24-14 appears as a v7→v8 schema consolidation (actually: the operator preflight path). 24-19 appears as the RED→GREEN proof conversion (actually: anti-rug detection, recovery and evidence).
- **It names the wrong HEAD.** It calls `bd35d87` (a Phase 23 commit) HEAD. The reviewed HEAD was `173fe26`.

The 60-minute limit (`review.timeouts.antigravity = 3600`, set for this run) was not the cause: agy finished in 16 minutes. The cause is that agy compresses at ~220-250K tokens and this prompt is ~262K. The raw report is kept at `.review-diagnostics/20261114T002423Z-gsd-review-px4r50/gsd-review-antigravity.md` for inspection only.

---

## Consensus Summary

**Only one reviewer was grounded this round (Codex), so there is no 2-reviewer consensus.** Codex read the repository source and cites `file:line` evidence throughout. The orchestrator spot-checked five of its HIGH claims against source in this session, and all five hold:

- `24-09-PLAN.md:153` says "an already-integer string is wei".
- `24-09-PLAN.md:171` registers `DASHBOARD_PORT` with min 1, while `test/realpath/ordering/boot.test.ts:71` boots with `DASHBOARD_PORT: '0'`.
- `src/utils/db.ts:122-123` runs `migrateJsonState()` and `normalizeLegacyMainnetRows()` (an `UPDATE` at `:112`) on module load.
- `src/exitEngine.ts:335` returns the total `amountOut` for the position's amount, and `src/api/helpers/positions.ts:144-147` treats it as the total value in wei.
- `24-10-PLAN.md:182` and `:327` contain the `landed-not-ours` classification.

Codex's other claims were not independently checked.

### Agreed Strengths

None computable (one grounded reviewer). Codex's main strengths: the plans have strong traceability and sound subsystem ordering. The proof design respects the labelled-failure harness. Proving each finding at its own fix commit removes revertibility constraints. Write-ahead intents with signed-hash-before-send close the real submit-before-row window (`src/bot.ts:1129`). Moving deliberate buys into the main bot removes the second lifecycle. Codex also says the fixes "can stay within the existing subsystem plans", with no further splitting and no new tooling layer.

### Agreed Concerns

None computable. **Single-reviewer priority concerns (Codex, all HIGH)**, grouped by theme:

1. **Proof tooling (24-02; inherited by the gates 24-08, 24-15, 24-20 and 24-21).**
   - Per-claim RED is impossible where several claims share one `it`: the first strict failure stops the rest (`AUD-BUY-001.test.ts:238`/`:251`; also BUY-002, EXIT-004, EXIT-013, EXIT-015).
   - Closure checks only that a proof path exists, not its contents (finding, pass result, fix commits, claim coverage, RED/GREEN runs).
   - `--out` writes into the checkout before the checkout-integrity check runs.
2. **Fork gate (24-04, 24-16).**
   - The fork Vitest project loads only `test/fork/setup.ts` (`vitest.config.ts:70`). It never loads the ledger-summary writer (`test/rails/ledgerRun.ts:284`) that `scripts/verify-prod-untouched.ts:279` requires, so the ledger-required fork run fails mechanically.
   - No post-fix replay goes through the production sell builder and accounting path.
   - Fee-on-transfer proceeds can fall below the routine floor.
3. **Amount and price units (24-09, 24-17).**
   - The "integer string = wei" rule misreads integer native amounts such as `"1"` (`src/bot.ts:1140` stores the configured native amount).
   - Sell `amount_in` is in token base units, not wei.
   - Changing `queryPrice` to a per-token price without adapting its callers corrupts dashboard value and P&L.
4. **Durable recovery (24-05, 24-10, 24-12, 24-17).**
   - A consumed nonce with a missing receipt is classified `landed-not-ours`, but receipts can lag nonce visibility.
   - "Arm in memory" after a persistent trades-row failure has no identity path.
   - Reorg detection does not repair trade, intent or monitor state.
   - The settle helper does not carry the `onSigned` hook for replacement hashes.
   - On the sell side, a crash between mining and the first durable write leaves a gap.
5. **Async state ownership (24-07, 24-13, 24-18, 24-19).**
   - Reconnect re-attach can race Stop or unregister: there is no connection generation and no deadline for the socket to open.
   - Deliberate-buy guards are not re-checked at signing time.
   - Stop is not re-checked after the nonce lock is acquired.
   - The emergency job's timeout is treated as a final state while a submitted sell is still settling.
   - The V3 signal-3 baseline quote is not persisted.
   - `last_seen_block` can move past a failed backfill.
6. **Other HIGH findings.**
   - 24-09: `DASHBOARD_PORT` min 1 breaks the real-boot fixtures that use port 0.
   - 24-11: the locker's whole custody balance is counted as locked, but providers only report whether any lock is active (`unicrypt.ts:29`, `mudra.ts:27`).
   - 24-12: a missing `baseFeePerGas` is refused, though legacy `gasPrice` chains are kept.
   - 24-14: importing the DB still writes (JSON migration and legacy-chain normalization), so preflight is not read-only.

### Divergent Views

None. The only other lane (Antigravity) was discarded, so there was nothing grounded to compare.
