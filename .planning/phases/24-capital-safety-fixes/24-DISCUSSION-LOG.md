# Phase 24: Capital-Safety Fixes - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-11-13
**Phase:** 24-capital-safety-fixes
**Mode:** `--analyze` (trade-off table before each question); research-before-questions on
**Areas discussed:** Nonce lock & crashes, Buy path, Risk limits & settings, Deliberate buy script, Exit path, Anti-rug & WebSocket, Dashboard controls, Process & leftovers (the operator selected all eight)

SPEC.md was loaded (13 requirements locked), so only implementation decisions and card rulings were discussed. The operator was told at the start that OD-6, OD-11, OD-51 and OD-18 each have only one option that meets the locked REQUIREMENTS.md outcomes (CAP-05, CAP-13, CAP-12, CAP-14). They were shown as confirmations.

Selected options are marked ✓. "(Rec)" marks the option recommended at the time.

---

## Nonce lock & crashes

| Question | Options presented | Selected |
|---|---|---|
| OD-17: a buy escalation when an anti-rug sell is waiting | Stop and drop the buy (Rec) ✓ · Pause, then resume the buy | Stop and drop |
| OD-54: the lock while a receipt is late | Keep the lock until the nonce settles (Rec) ✓ · Release, reconcile in background | Keep lock |
| CAP-18 / AUD-TX-026: lock location | Machine-wide, keyed by wallet (Rec) ✓ · Next to the database · Keep per-user, record why | Machine-wide |
| OD-59 / AUD-DB-015: one DB per wallet | Owner check (Rec) ✓ · Wallet column on trades · Database path lock | Owner check |
| OD-45: a routine sell escalation when an anti-rug sell waits | Step aside, then resume (Rec) ✓ · Stop; next monitor tick retries | Step aside, then resume |
| A stuck public tx after the wait bound | Replace automatically, alert (Rec) ✓ · Alert and wait for you | Replace automatically |
| OD-6 confirm | Confirm, note auto-restart idea ✓ · Confirm only | Confirm + deferred idea |

**Notes:** Research cited Node `AsyncLocalStorage` (lock ownership) and Flashbots bundle target-block validity (why stepping aside between attempts is nonce-safe).

---

## Buy path

| Question | Options presented | Selected |
|---|---|---|
| OD-15: a snipe whose quote fails | Skip at once, alert (Rec) ✓ · Retry 1–2 times, then skip | Skip at once |
| OD-16: Telegram allowlist | Explicit mode setting (Rec) ✓ · Fixed rule: AND when both set · Sender only | Explicit mode |
| OD-28: buy exclusivity | Claim + reserve up front (Rec) ✓ · One token at a time per chain · Re-check inside the lock only | Claim + reserve |
| OD-27 (with OD-18 fixed by CAP-14) | Intent row + chain-truth check (Rec) ✓ · Split submit from bookkeeping | Intent row + chain truth |
| OD-30: safety gates | Fix what works, remove the rest (Rec) ✓ · Fix every gate, including anti-bot | Fix/remove mix |
| AUD-BUY-028: LP lock share | 80% (Rec) ✓ · 95% · 50% | 80% |
| OD-31: Telegram alpha intake | Fix all four (Rec) ✓ · Fix the V3 part only | Fix all four |
| OD-32 / OD-33 | Both as recommended (Rec) ✓ · OD-32 one budget-sized deadline · OD-33 wait for confirmations | Both as recommended |
| OD-55: fee model | Leg-aware, delete the dead knob (Rec) ✓ · Leg-aware, redefine the knob · One hard cap only | Leg-aware, delete |
| AUD-TX-019: total gas ceiling | Separate, anti-rug higher (Rec) ✓ · One ceiling for everything · Cap buys only | Separate ceilings |
| AUD-TX-027: gas basis (new card) | One basis: maxGasLimit (Rec) ✓ · Estimate buy, maxGasLimit reserve · Estimate + buffer everywhere | One basis |

**Notes:** Research cited GoPlus `lp_holders` (`percent`, `is_locked` as the string `"1"`) and the common ≥80% locked heuristic.

---

## Risk limits & settings

| Question | Options presented | Selected |
|---|---|---|
| Empty-value (`KEY=`) rule | Empty = default (Rec) ✓ · Empty = boot error | Empty = default |
| OD-25: default values | Keep the values (Rec) ✓ · Change specific defaults | Keep |
| OD-58: accounting | Wei + lifecycle + chain cap (Rec) ✓ · Wei + lifecycle only | With chain cap |
| OD-64: meaning of "open" | Fix the status (Rec) ✓ · Keep status, union every query | Fix the status |
| OD-46 + OD-53: bad values | Refuse to start (Rec) ✓ · Warn and use the default | Refuse to start |

**Notes:** OD-64 was moved into this area from Dashboard controls because it defines what the risk limits count as open.

---

## Deliberate buy script

| Question | Options presented | Selected |
|---|---|---|
| OD-26 (S0): protection after the script exits | Buy runs inside the main bot (Rec) ✓ · Script stays alive to monitor · Script buys, then launches bot | Inside the main bot |
| OD-34: public fallback nonce | Pin to the private nonce (Rec) ✓ · Wait until private can't land | Pin |
| OD-69: guards and confirmation | Guards + confirm + override (Rec) ✓ · Guards + confirm, no override · Typed confirmation only | Guards + confirm + override |
| Deliberate private leg on quote failure | Refuse, like snipes (Rec) ✓ · Keep the 0 floor (edit requirements) | Refuse |

**Notes:** "Refuse while the bot runs and prompt" was not offered for OD-26, because AC-27 requires protection armed after the script exits.

---

## Exit path

| Question | Options presented | Selected |
|---|---|---|
| OD-14: private sell floor (provisional, fork replay) | Routine floor, anti-rug 0 (Rec) ✓ · Floor on every private sell | Routine floor, anti-rug 0 |
| OD-36: price measurement (provisional, UFV-09) | Decimals-aware probe (Rec) ✓ · Spot price from the pool | Decimals-aware probe |
| OD-37: approvals | Approve at buy time (Rec) · Bundle approve with the sell · Keep at exit, add ceiling | Free text "what", then "Don't we have tools/tech to help us with that?", then **"a"** = approve at buy time ✓ |
| OD-35: no initial price | Arm without a baseline (Rec) ✓ · Retry in a window, then alert | Arm without baseline |
| OD-39: taxed tokens | Safe V2 call + no taxed V3 buys (Rec) ✓ · Safe V2 call only | Both |
| OD-40: no route left | Failed-held + V3 public fallback (Rec) ✓ · Failed-held handling only | Both |
| OD-38 / OD-42 / OD-43 / OD-44 batch | Accept all four (Rec) ✓ · Review individually | Accept all four |

**Notes:** On OD-37 the operator first asked for clarification. Approvals were re-explained in plain words. The operator then asked whether existing technology could avoid them. Research (Uniswap Permit2 FAQ: "Yes, but only once per token"; EIP-2612 needs token support, and the V2 router has no swap-with-permit) showed none removes the per-token approval with the routers in use. The private relay the bot already uses fixes the leak in every option. The operator chose A. Research also cited Uniswap's v3 docs that fee-on-transfer tokens don't work with its routers (OD-39).

---

## Anti-rug & WebSocket

| Question | Options presented | Selected |
|---|---|---|
| OD-47 (provisional, UFV-06) | Dedupe, retry, count once (Rec) ✓ · Dedupe + retry, count per dispatch | Count once |
| OD-48 | Exit if held, after live re-read (Rec) ✓ · Log and alert only | Exit if held |
| OD-49 | Drop the lock signal on V3 (Rec) ✓ · Track V3 NFT locks | Drop on V3 |
| OD-52 | Monitor all, alert, retry (Rec) ✓ · Block buys until it passes | Monitor all |
| OD-67 | Record it on the server (Rec) ✓ · Report script from logs | Server record |
| OD-11 / OD-51 / OD-50 | Accept all three (Rec) ✓ · Review individually | Accept all three |

**Notes:** For OD-52 the code showed that a genuinely bad allowlist entry already stops boot (`allowlist.ts:135-148`), which supported the card's monitor-all recommendation.

---

## Dashboard controls

| Question | Options presented | Selected |
|---|---|---|
| OD-29: Stop chain | Stop = no new buys (Rec) ✓ · Remove per-chain Stop | No new buys |
| OD-41: manual sells vs the retry pause | Operator sells bypass the pause (Rec) ✓ · Keep pause, add Resume button | Bypass |
| OD-65: Emergency Sell All | Pause first, background job (Rec) ✓ · Background job, keep buying · Pause first, keep loop | Pause + job |
| Manual sell settings | Sell All fast, 15% floor (Rec) ✓ · All routine settings · Full anti-rug including 0 floor | Sell All fast, 15% floor |

---

## Process & leftovers

| Question | Options presented | Selected |
|---|---|---|
| Fork-dependent rulings | Stand unless contradicted (Rec) ✓ · Re-confirm all after the fork | Stand unless contradicted |
| 11 card-less "one obvious fix" calls | Accept all 11 (Rec) ✓ · Review individually | Accept all 11 |
| Group H temp copy (new card) | Beside the DB, swept at start (Rec) ✓ · OS temp, swept at start/exit · No copy, parse in memory | Beside the DB |
| OD-57 scope | Logger-level now, rotate in P29 (Rec) · **Only the two sites now** ✓ · Logger-level + rotate keys now | Only the two sites |
| OD-9 | Delete in Phase 25 (Rec) ✓ · Keep as is · Rebuild for OD-19 | Delete |
| OD-10 | Honour after redaction (Rec) ✓ · Keep shell-only, document · Honour now, no redaction | Honour after redaction |
| OD-10 timing conflict (follow-up) | Move LOG_LEVEL to Phase 29 (Rec) ✓ · Redact in the logger now · Phase 25 adds redaction | Move to Phase 29 |

**Notes:** The OD-57 choice (not the recommended option) conflicted with OD-10's planned Phase 25 landing (Phase 25 criterion 1, CLEAN-04). The conflict was put to the operator, who moved the `LOG_LEVEL` work to Phase 29.

---

## Claude's Discretion

These were stated to the operator as the planner's judgment. They were not discussed as choices:
- Wave layout around ROADMAP Waves A–D (triage, fork run, population/register check, revert script placement)
- Splitting the schema changes across versions 8, 9 and so on, for separate revertibility
- Bounds and defaults (lock wait, retries, alert thresholds, confirmation depth, tip steps, total gas ceilings, chunk size)
- Revert-script mechanics, population file format, the re-run agent, the exact lock path, the argument syntax, key names

## Deferred Ideas

- Automatic restart supervisor after an OD-6 controlled shutdown (operator asked to note it)
- V2 liquidity gate uses a hard-coded 1 native coin, not the configured threshold (TH-BUY-09) — Phase 29 threshold review
- Minimum remaining LP-lock duration — Phase 29 threshold review
- Revisit the anti-rug 0 floor before enabling BSC, Base or Arbitrum
- OD-57 remainder (logger-level redaction, log audit, key rotation, AUD-TX-014) and then OD-10 `LOG_LEVEL` — Phase 29

## Plan-phase follow-up (2026-11-13)

Research found two premises that needed the operator. Both were asked in plain language during `/gsd-plan-phase 24`.

| Question | Options offered | Operator's choice |
|----------|-----------------|-------------------|
| `npm run preflight` upgrades the live database's schema as a side effect (research C3; Phase 23 UAT test 1 wrote a page-1 frame to `data/bot.db-wal` on 2026-11-13 00:10, data unchanged). How should Phase 24 handle it? | Make preflight not write (new finding + card, fixed before R10; upgrade only by a deliberate backed-up step) / Keep it, back up first (fresh SAFE-01 backup, R9 on it, then R10 upgrades the live DB) | Make preflight not write (D-54) |
| The OD-14 fork replay has only a V2 rug sample and the LADYS position (research C6). How should V3 coverage be handled? | Capture a V3 rug first (gap notice if none usable) / V2 + LADYS only, record the gap under D-49 | Capture a V3 rug first (D-55) |

Open Question 3 needed no ruling: a file copy of the live database holds 2 trades, both `sold`, and no `exit_state` rows.

## Plan-phase follow-up 2 (2026-11-13): plan shape and R2

The first plan set came back as 59 plans in 50 waves. One revision pass took it to 64 plans in 54 waves. The operator rejected this as far too much machinery for bugs already known to exist: 56 of the 110 entries already have a Phase 23 test that reproduces the bug.

| Question | Options offered | Operator's choice |
|----------|-----------------|-------------------|
| How to cut the overhead | 1. Group the plans by subsystem, same fixes and per-fix commits. 2. Change R2 to prove each fix at its own commit, not on the wave-gate tree (SPEC change). 3. Drop no-safety ceremony: per-plan threat models, API-coverage `COVERAGE.md`, author-side full proofs, VALIDATION.md | 1 and 2 (D-56 and "Plan shape"). Not 3. The planner decides the plan count. |
