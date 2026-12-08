# 24-31 slice 5 hand-off (D-669 lean run: CR-19 as AUD-BUY-059 and CR-21 as AUD-BUY-061 from Task 9, CR-20 as AUD-DB-042 from Task 10)

Executor: sequential, main working tree, Node 22.16.0. Base 17df6064 (slice 4's hand-off). No STOP. No new finding beyond the three the tasks name. What the bot sells is unchanged; what it buys changes only as CR-19's text says (more refusals, below). No change under test/rails/** or test/unit/rails/**; one additive, self-tested harness capability in its own commit (7a6bbfda).

## Commits (17df6064..)

- 75f725de test(24-31): AUD-BUY-059 RED (registered: S2, OD-30 / D-14, phase24 addition wave D; triage confirmed)
- d607dade behavior(24-31): the bytecode gate refuses an EIP-1967 token whose own code delegates anywhere but its implementation slot, and counts CALLCODE (Fixes: AUD-BUY-059; carries the fixedBug conversion)
- 103c831d docs(24-31): record AUD-BUY-059 fixed
- 9835ade1 test(24-31): AUD-BUY-061 RED (registered: S1, OD-6 / D-01, phase24 addition wave D, ESC-BUY-07; triage confirmed)
- 97ed73a4 behavior(24-31): a retried resume registration waits for the running arm, then refreshes the live rug-log subscription (Fixes: AUD-BUY-061; carries the fixedBug conversion)
- 8963fa01 docs(24-31): record AUD-BUY-061 fixed
- 7a6bbfda test(24-31): harness failNext http answer (additive, self-tested)
- 0912b050 test(24-31): AUD-DB-042 RED (registered: S1, OD-6 / D-01, phase24 addition wave D, ESC-DB-03; triage confirmed)
- a3bb16f6 behavior(24-31): escalation and BOT STOPPED alerts carry the error text redacted and bounded; the notifier bounds every alert (Fixes: AUD-DB-042; carries the fixedBug conversion)
- f327179e docs(24-31): record AUD-DB-042 fixed
- this hand-off: docs(24-31)

## Findings fixed

- AUD-BUY-059 (CR-19; S2 LOSS; OD-30 / D-14), fixed in d607dade94cfe0fe123a2979967500c820765657. hasDelegatecall counts a reachable CALLCODE (0xf2) like DELEGATECALL. New delegatesOnlyToImplementationSlot(code): an abstract run of the code over every path; it passes only when every DELEGATECALL's address is sload(EIP1967_IMPLEMENTATION_SLOT) (kept through an address mask) and no CALLCODE runs. An EIP-1967 token whose own code has a reachable delegation the proof does not pass gets `delegatecall-proxy-unscanned`, only when no other hit or marker refused it. The null-implementation rule is unchanged. test/unit/bytecodeScan.test.ts, AUD-BUY-014.test.ts and AUD-BUY-046.test.ts unchanged (`git diff ccac2712..HEAD` on them is empty) and green.
- AUD-BUY-061 (CR-21; S1 LOSS; OD-6 / D-01), fixed in 97ed73a4ed2460bdf565cfdd76e8cbbe5fc4c03f. armResumedChain keeps the chain's arm in progress (resumeArming, cleared with resumeArmedChains at each resume). A retry that registers deferred waits for that arm; if the chain is armed then, it calls startChainAntiRugListener(ctx), logs register-retried with armedLate true and sends [ANTI-RUG ARMED LATE].
- AUD-DB-042 (CR-20 only; S1 STRAND; OD-6 / D-01, D-63, D-50), fixed in a3bb16f6b7e83f7136e90fce624ae63a8d9bafe9. alertErrorText = escape(redactText(message).slice(0, 300)). escalate, onUnhandledRejection, onUncaughtException and alertAntiRugNotArmed use it (the Task 10 grep for `escapeTelegramMarkdown((err|reason) instanceof Error ...` prints 0). notifier.ts: boundAlertText (MAX_ALERT_TEXT 4000 plus an ellipsis) in postTelegram, and the same bounded text in both broadcasts. No extra work needed for this: the three alerts that already used alertErrorText (BOT STOPPED during start, the pool-record and chain-arm ANTI-RUG NOT ARMED) are now redacted too. Not done (IN-60, IN-61, deferred by D-669): the errText alert sites, the allowlist-check alert's raw err.message, stripTelegramMarkdownEscapes and the de-escaped broadcast.
- Register: three finding files; ESC-BUY-07 (AUD-BUY-061) and ESC-DB-03 (AUD-DB-042), new; OD-30 findings +059; OD-6 findings +061 +042; three phase24 additions rows (wave D); their triage records. Not created (deferred, D-669): AUD-BUY-060 (WR-58), AUD-BUY-067 (WR-65).

## Decisions and deviations (one line each)

- D-677: grades: AUD-BUY-059 S2 LOSS, the same as AUD-BUY-046 (the same gate), so it needs no escalation record; AUD-BUY-061 S1 LOSS, as AUD-BUY-043; AUD-DB-042 S1 STRAND, as AUD-DB-027. Each S1 has an escalation record carrying D-669's words, as in D-670.
- D-678: CR-19's "recognised as an EIP-1967 proxy" is the abstract-run proof rather than byte matching, so the same proxy built with a different compiler is not refused. A scratch probe (not committed) showed the minimal stub and OpenZeppelin 5.4.0's ERC1967Proxy deployed bytecode pass, and a decoy and a CALLCODE stub fail. TransparentUpgradeableProxy's runtime fails (its admin path delegates to a calldata address), but every TUP sets its admin slot in its constructor, so proxy-upgrade-admin already refuses it and the new marker never applies: no change to what is bought. The proof fails closed (refuse) on a computed jump, an opcode it does not model, or more than 200,000 steps.
- D-679: CALLCODE counts in both places hasDelegatecall is used (the token's own code with no implementation, and the implementation's code), as the task's fix says. This only adds refusals.
- D-680: a retry refreshed after waiting for the arm is reported armed late, with the alert. The arm's backfill takes its address list when it starts, so that pair's downtime was not read. Alert only, no money effect. A failed refresh is retried each block (refreshOwed). A failed arm is left to alertAndRetryResumedChainArm, which subscribes every registered position.
- D-681: the AUD-BUY-061 test uses two positions (P1 retried, P2 registered). With one position the arm has no address, finishes at once and the retry registers without deferral, so the reviewer's window never opens. The arm's backfill for P2 is held at eth_getLogs until P1's retry registers it.
- D-682: CR-20's real SERVER_ERROR needs an HTTP-level RPC answer, which the fake node could not give, so I added FaultOptions.http (7a6bbfda) with its self-test test/realpath/harnessHttpFault.test.ts (3 cases). Inside a JSON-RPC batch, the fault's response answers the whole batch. Relay HTTP answers are unchanged.
- D-683: the BOT STOPPED claim hands the real SERVER_ERROR to the bot's installed unhandledRejection listener directly, because in a Vitest worker Vitest would also take a real unhandled rejection. The in-process controlled shutdown's database stage then logs "Cannot find module './utils/db'" (the require at bot.ts:6079 under Vitest's module loader). That is a test-environment limit that was already there. Production is unaffected: the railed children of globalRejection.test.ts run that stage. The test reads the alert and does not wait for the shutdown to end. Not registered.
- D-684: the notifier backstop only bounds the text. It does not apply redactText to the whole message: redactUrl would mask explorer links in other alerts, and the remaining unredacted alert sites are IN-60 (deferred).
- At conversion, AUD-BUY-059's detail pin changed from "no refusal logged" to `mutableHits: ['delegatecall-proxy-unscanned']`. AUD-DB-042's setup check changed from 'SERVER' to 'server response 502 Bad Gateway': the same fact, because the 300-character bound now cuts the trailing code=SERVER_ERROR.

## Tests run (0 unhandled errors in every run)

- AUD-BUY-059 RED 1/1 knownBug; fixed: AUD-BUY-059 + AUD-BUY-046 + AUD-BUY-014, 3 files 10/10; unit bytecodeScan 13/13.
- AUD-BUY-061 RED 1/1 knownBug; fixed: AUD-BUY-061 + AUD-BUY-043 + AUD-ANTIRUG-028, 3 files 5/5.
- Harness: harnessHttpFault + harnessBlockTag + harness.test.ts, 3 files 59/59.
- AUD-DB-042 RED 2/2 knownBug; fixed: AUD-DB-042 + AUD-DB-027 + secretRedaction, 3 files 9/9.
- check.ts --stage triage: RESULT PASS fail=0 pending=0 after each registration and fix.
- tsc: tsconfig.json, tsconfig.bot.json, dashboard/tsconfig.json clean.
- check-commit-taxonomy: 0 violations, RESULT PASS. check-realpath-mocks: 0 violations (411 files, the 4 new included).
- unit + integration, run once: 165 files, 1521/1521 passed, 0 failed, 0 unhandled. The rails deny counts (udp 2, dns 2, net 16) match slice 4's full runs: they are the rails self-tests.

## For slice 6

- Final HEAD: this hand-off's docs(24-31) commit.
- Next: CR-25 (AUD-ANTIRUG-039), CR-26 (AUD-ANTIRUG-040) from Task 13; CR-28 (AUD-SCRIPTS-021) from Task 21.
- New test files: test/realpath/triage/AUD-BUY-059.test.ts (1 claim), AUD-BUY-061.test.ts (1 claim), AUD-DB-042.test.ts (2 claims), all fixedBug; harness self-test test/realpath/harnessHttpFault.test.ts. Changed harness: test/realpath/harness/chain.ts (FaultOptions.http).
- Gate run F: 4 more realpath files (the three above plus harnessHttpFault).
- Sell-path note for Task 22's C-3: no change to sell calldata, floor, slippage, quote or size. Buy side: the bytecode gate refuses more tokens (CR-19, D-256/D-569). Anti-rug: a retried resume registration joins the live subscription (CR-21). Alerts: error text is redacted and bounded (CR-20).
- New log fields and lines: antirug.resume.register-retried armedLate true after a refresh; bytecodeScan warn 'EIP-1967 slot set, but the token code delegates to an address other than the slot'.
- Disposition ledger not edited (close-out): CR-19 fixed | AUD-BUY-059 (fix d607dade); CR-21 fixed | AUD-BUY-061 (fix 97ed73a4); CR-20 fixed | AUD-DB-042 (fix a3bb16f6); WR-58, WR-65, IN-60, IN-61 deferred | Phase 29 (D-669).
