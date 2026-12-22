---
phase: 28-lint-zero-real-path-test-quality
plan: 12
subsystem: typing, dashboard
tags: [noUncheckedIndexedAccess, typescript, eslint, dashboard, money-path]

requires:
  - phase: 28-11
    provides: src/ at lint zero apart from no-unnecessary-condition
provides:
  - src/ free of noUncheckedIndexedAccess errors (root program, flag on the command line)
  - dashboard project with noUncheckedIndexedAccess on (own commit)
  - dashboard/src at zero ESLint problems, no-unnecessary-condition included
affects: [28-13, 28-42]

actuals:
  tokens: 24400
  tasks: 3
  commits: 10
plan_head_before: 68c56eabca2df7f48eca292def3eba12f6a41139
plan_head_after: 56b9f7c3f68bc1c1c7a30689029adf0b02fad7be

tech-stack:
  added: []
  patterns:
    - "A list element is read once and checked where the index check stood; a missing one takes the function's existing refusal, failed-read or return path"
    - "Wire data in the dashboard: keep the check, make the type say the value can be missing (cast as possibly missing, or a lookup typed by any string)"

key-files:
  created:
    - dashboard/src/lib/withoutKey.ts
  modified:
    - src/submission/minOut.ts
    - src/submission/mev/flashbots.steps.ts
    - src/submission/mev/bloxroute.ts
    - src/infra/concurrency/nonceAuthority.ts
    - src/exit/attempts.ts
    - src/risk/affordability.ts
    - src/config/errors.ts
    - dashboard/tsconfig.json
    - dashboard/src/utils/formatters.ts
    - dashboard/src/hooks/useWebSocket.ts

key-decisions:
  - "A missing V2 buy-quote element refuses through v2QuoteOut with FloorRefused('quote-zero'), the same refusal and text floorFromQuote gave it"
  - "The exit attempt's empty decided list (unreachable) takes the inconclusive path (left open), not a not-landed without a reason"
  - "The stuck-wallet mark's hash falls back to sent.hash (the list's first element, never empty) so the wallet is always marked"

requirements-completed: [QUAL-07, QUAL-01]

duration: 18min
completed: 2026-12-21
status: complete
---

# Phase 28 Plan 12: src/ and dashboard index access, dashboard flag on, dashboard lint zero

**Every src/ noUncheckedIndexedAccess error fixed. A missing money value now refuses or fails the read; none becomes a default. The dashboard has the flag on in its own commit, and dashboard/src has 0 ESLint problems.**

## Accomplishments

- With `--noUncheckedIndexedAccess` set, the root program reports 0 errors in src/ and in the dashboard files it imports. The count before this plan was 112 src + 3 dashboard (28-05..28-11 had already cut the 247 measured at a745c2bf).
- The dashboard project has `"noUncheckedIndexedAccess": true` (2f5cb8f9; `git show --stat` lists dashboard/tsconfig.json only; `grep -c` = 1).
- dashboard/src has 0 ESLint problems (106 before), no-unnecessary-condition included.
- `git diff --stat a745c2bf..HEAD -- test/realpath/recordings` prints nothing.

## AC-13 money-path guards

| Site | Missing element: today | Missing element: now |
|---|---|---|
| exit/sellFloor.ts V2 sell-floor quote | `amountOutOf` throws a TypeError, caught, null (floor refused). Landed in 28-10, 523d1e1f | unchanged |
| exit/pricing.ts queryPrice (V2) | same `amountOutOf`, so null (no price this poll) | unchanged |
| exit/pricing.ts probePricePerToken (V2) | same `amountOutOf`, so null | unchanged |
| execution/snipeV2.steps.ts snipeFloorV2 | `floorFromQuote(undefined)` throws FloorRefused('quote-zero') through its typeof guard, then skipBuyNoFloor | `v2QuoteOut` throws the same FloorRefused('quote-zero') with the same text, then skipBuyNoFloor. The typeof guard stays (D-11) |
| execution/deliberateBuy.steps.ts private quote | same, so DeliberateBuyRefused('quote failed: quote-zero') | same through `v2QuoteOut` |
| safety/tokenSafety.ts LP custody read by index | undefined stored as a locker's custody | not counted, the same as a failed read (null). Unreachable: both lists come from one Promise.all |
| submission/mev/flashbots.steps.ts signed tx (onSigned, takeover record, two withdrawSigned calls, timeout hash) | keccak256(undefined) throws at that point | `signedTxOf` throws at the same point; nothing is reported, simulated or sent |
| flashbots.steps.ts acceptSentBundle first bundle tx | the missing-hash guard throws; nonce read after it | read once, same guard and throw. The existing `?? a.nonce` is unchanged |
| submission/mev/bloxroute.ts settleOpenNonce (nonce, last relayed) | empty list returns undefined | `.at(-1)` checked: returns undefined. `last` is that same element (atNonce keeps order and ends with it) |
| bloxroute.steps.ts refused-relay pop | pops only when the last hash matches | `.at(-1)?.hash ===`, same |
| submission/txSettle.steps.ts markStuck hash | hash undefined in the mark | `.at(-1) ?? st.sent.hash`. The list starts as `[sent.hash]` (src/submission/txSettle.ts settle state) and is only appended to. The value is display-only, and the wallet is marked either way |
| submission/txSettle.steps.replace.ts withdrawSigned | — (index checked) | spliced element checked; a missing one returns, as `i < 0` does |
| infra/concurrency/nonceAuthority.ts endRunHold, finishTakerTurn, lendToPriorityFor, stepAsideFor | index or length checked, then spliced or read | element read once and checked in place of the index check. lendToPriority reads the waiter before anything changes. Who holds the lock is unchanged (D-NONCE-AUTHORITY-ALL); no signing call moved |
| execution/intentCommon.ts receivedInReceipt / sentInReceipt topics | log skipped by the length check | topic read once; a missing one is skipped too (length check kept) |
| execution/intents.ts, deliberateExecute.ts last hash | `length ? last.hash : null` | `.at(-1)?.hash ?? null`, same |
| execution/deliberateConfirm.ts fourth word | `length === 4` guard | `parts[3]?.` under the same guard |
| exit/attempts.ts last decided nonce | unreachable: would resolve not-landed with no reason | throws into the existing inconclusive path (left open, re-checked). Never a not-landed without a reason |
| exit/worker.ts queue insert | rank compare | element read once, same order |
| anti-rug/registry.ts unregister | index checked | element read once, same |
| anti-rug/signals/rules.ts decodeDestination | length check, then null | topic read once; missing gives null |
| risk/affordability.ts EXIT_GATE_SELL_GAS_BUFFER default | `default as number` (undefined would flow into gas math) | checked spec lookup that throws at load. The value is set in src/config/schema/buy.ts |
| config/schema/base.ts gweiTextToWei | the regex guard throws | whole part checked with the match; same throw text |
| safety/providers/goplus.ts lpBaseUnits | whole part always set | missing gives null (the function's unreadable value) |
| safety/honeypot/proxyProof.ts stack words | depth checked first | `wordAt` throws on a missing word (a bug), like 28-11's popWord |

Other src/ sites (not money): chain/registry iterates `Object.entries(CHAIN_TEMPLATES)` (same order); nodeFloor compares destructured parts; the boot wallet is read before the one-wallet check, which also refuses a missing one; zod refusal text goes through `refusalText` (errors.ts; first issue, else the error's message); crossKeyRules leaves a rule unjudged on a missing value; logRange uses `entries()`; wsOwner and resumeAntiRug read the element once; redact's URL groups are checked (a missing one gives splitUrl's null, which masks the whole URL); server's forwarded proto uses `?.`; preflight crossEnv skips an unmapped chain's key read.

## D-12 removals (dashboard), with proof

- TradeTable `trade.sellCount ?? 0`: src/infra/db/pnl.ts:174 sets `sell_count: own.length` for every row, and src/api/routes/trades.ts:93 sends it. A missing count also gives the same `> 1` false.
- ExposureDonut `!meta`: chart.js 4.5.1 `getDatasetMeta` (dashboard/node_modules/chart.js/dist/chart.js:6160) always returns a meta and creates one when none exists.
- Overview `health?.positions?.`: useApi sets data only on a 2xx answer (dashboard/src/hooks/useApi.ts). GET /health has one answer (src/api/routes/health.ts:94), and it always carries `positions.dailyPnLByCurrency`.
- Overview `forceSellTarget?.chain?.`: a position's chain is `trades.chain` (TEXT NOT NULL, src/infra/db/dbSchema.steps.ts), sent by src/api/helpers/positions.ts:229 for both GET /api/positions and the positions_update push (src/api/server.ts:210-218).

Every other dashboard check flagged as unnecessary is a wire-data check. It stays, and its type now tells the truth (D-11): payload casts that allow a missing or null value, `isNullish`, and lookups typed by any string (LABEL_BY_STATE, STYLE_BY_STATE, the tooltip table). `mounted` is read through a call, and `navigator.clipboard` is read as possibly missing.

## Task Commits

1. Task 1 (tracer): no commit. 28-10 (523d1e1f) had already fixed all three sites with `amountOutOf`. Tracer check: the flagged tsc output has 0 errors in sellFloor.ts and pricing.ts.
2. Task 2: ba955a8b execution, f4255fd0 submission, c28b3c1b infra, 88c5634f exit/anti-rug/safety/risk, 49d52226 app/api/chain/config/ops
3. Task 3: 75128d43 dashboard index access, 2f5cb8f9 flag on (tsconfig only), 10233b78 / 2b42b851 / 56b9f7c3 dashboard lint

## Checks run

- `npm run typecheck`: pass. Flagged root tsc: 0 src/ or dashboard/ lines. Dashboard tsc with the flag: pass.
- ESLint on changed src/ files (no-unnecessary-condition off, per rules section 2): 0. ESLint `--max-warnings=0 dashboard/src`: 0.
- Real-path: the plan's 8 files plus delegatesOnlyToImplementationSlot, secretRedaction, wsOwner and triage AUD-DB-028/037, AUD-TX-052, AUD-EXIT-049, AUD-ANTIRUG-021, AUD-BUY-070: 17 files, 174 tests passed.
- Unit (own files of the changed src/ code): 16 files, 229 tests passed.
- Dashboard: triage AUD-API-033 plus AUD-DASH-012..028 (19 files) and 4 unit files (88 tests). One failure (AUD-DASH-023) was fixed, and that file plus AUD-DASH-022 and the 2 component files were re-run: all passed.
- Not run: the changed code's test files that W1-ALLOWED-FAILURES.txt lists (exitWorker, exitWorkerRealPath, deliberateBuyAffordability, safetyBank/isLiquidityLockedForChain, mevStrategies/*). They fail for the ethers-fake reason under the operator ruling. The real-path files above cover the same code.

## Deviations from Plan

1. **Task 1 had no code to change.** 28-10 (523d1e1f) had already fixed it with the same pattern the plan describes. Its tests were not re-run because no code changed (CLAUDE.md).
2. **[Rule 3] Tests that evaluate dashboard source in isolation.** AUD-DASH-028 evaluates the `antiRugTooltips` literal, and AUD-DASH-023 evaluates the copy handler with only `copyText` in scope. A first fix referenced names outside those snippets, and AUD-DASH-023 failed with "clipboardWrite is not defined". The fixes now stay inside the snippets: a typed table with `unmonitored` declared, and an inline `navigator.clipboard as Clipboard | undefined`.
3. **dashboard/tsconfig.json is not Prettier-formatted, and that predates this plan.** It was left as is so the flag commit changes only the flag.
4. **Plan-text judgment calls:** two unreachable cases now take the safer path. In exit/attempts.ts an empty list goes inconclusive, not a reasonless not-landed. In markStuck the hash falls back to sent.hash, so the wallet is still marked. In dashboard/src/main.tsx a missing `#root` throws with its own message (createRoot threw on null).

## Findings

No new S0 to S4 findings. No rail or trading-behavior change. No change to a gate or checker script.

## Self-Check: PASSED

- dashboard/src/lib/withoutKey.ts and this SUMMARY exist. All 10 commits are ancestors of HEAD (`git rev-list --count 68c56eab..HEAD` = 10).
