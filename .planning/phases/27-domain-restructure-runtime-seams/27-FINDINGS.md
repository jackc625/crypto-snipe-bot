# Phase 27 findings batch (D-13), for the operator's ruling at 27-34

Compiled by the 27-34 executor on 2026-12-18 after the final wave gate (W4 passed at `3454b919`, `W4-GATE-RESULT.json`). Nothing here is fixed; the operator rules each item, then 27-34 Task 3 records the rulings and lands any fix test first, followed by one W4R gate run if anything changed.

## Read this first: what the read-only traces found

- **H4 (Group 3) is a real gap in today's code, by reading, and it is reachable on the operator's ETH setup.** The buy gate (`src/safety/honeypot/bytecodeScan.ts` `isMutableTokenForChain`) refuses an EIP-1967 proxy token only when its admin slot is set, it is a beacon proxy, its implementation has the two standard upgrade selectors, or a listed setter selector or an unproven DELEGATECALL appears. A proxy whose own code, or whose implementation, can rewrite the implementation slot through a function whose name is not on those lists passes. Such a token could be bought and later switched to code that blocks selling. Not reproduced (D-02: reading only). No live exposure today: the bot is off for v7.0. This is the item NAC-2 / D-STOP-THE-LINE asks to put at the top. See H4 below.
- **The other four hypotheses are not capital bugs reachable on ETH by this trace.** H1 needs two blocks within 250 ms, and its traced worst case moves no money. H2 is practically not reachable with ETH's 12 s blocks, and its worst case is a delayed exit. H3 is safe at the default settings, and Phase 29 already owns the rule that closes it (D-626). H5 is "no": the sell's public fallback is not pinned to the cancelled nonce.
- **Correction to a premise:** BSC is **not** refused at boot. The boot refuses only chains whose MEV strategy is passthrough, which are Base and Arbitrum (`src/app/orchestrator.ts:81-95`, called at `:131`; `src/chain/templates.ts:107` bsc = bloxroute, `:166` base and `:225` arb = passthrough). This matches Phase 24 D-258's clarification. BSC can be enabled today, so AUD-BUY-069 and H5 would apply as soon as it is.

## How this batch was compiled

- Findings added to the register in the phase: `git log --diff-filter=A --name-only --format= 0f0a808e~1..HEAD -- .planning/audit/findings` lists `AUD-API-041`, `AUD-BUY-069`, `AUD-TX-068` (27-33, D-43) and `AUD-DB-048` (registered here, below). Cards added in the phase before this one are OD-80 and OD-12, which are not findings batches.
- Each 27-NN-SUMMARY.md findings or issues section was read. Its other items are fixed in-phase (F-27-16-01, F-27-19-01), quality refactors that are not bugs (27-14 F1-F6), or Group 2 below (27-13 F-27-13-1, 27-17 observations, 27-20 notes).
- **F-27-17-01 registered as AUD-DB-048 (D-43, as 27-33 did for the other three):** `f7cca484` registers it (S4, capital none, slice DB, owner Phase 27). `937c6746` adds its knownBug proof `test/realpath/triage/AUD-DB-048.test.ts`; the 27-17 unit case in `test/unit/config/od63Rules.test.ts` keeps its plain assertions and now names the AUD ID. `6db89bda` records it confirmed with `set-triage.ts --phase 24`, the form 27-33 used. One run of each file: realpath 1/1, unit 14/14. `typecheck` exit 0. `check.ts --stage triage` RESULT PASS fail=0.
- Effort figures are rough, for one executor agent. A fix-now costs its own time, and every fix-now shares **one** W4R gate re-run, about 25-30 min.

## Group 1: registered findings (one card each, status open)

| Card | Finding | Sev | What happens today | Fix changes | Recording change | Fix effort | Recommended | Ruling (2026-12-18) |
|------|---------|-----|--------------------|-------------|------------------|------------|-------------|---------------------|
| OD-81 | AUD-API-041 (F27-API-001) | S3 | A pause request sent with no body gets a 500 and buying is **not** paused | A bodyless pause pauses with the defaults | none (no recording holds the pause route) | ~20 min, ~40k tokens | **fix-now** | **fix-now** (D-44) |
| OD-82 | AUD-BUY-069 (F27-BUY-001) | S2 | On BSC, after the private deliberate buy misses and its nonce is cancelled, the public buy is signed on that used nonce and refused; nothing is bought | The public buy takes the next nonce after a mined cancel | none expected | ~60 min, ~100k tokens | **later-phase 29** | **later-phase, Phase 29** (D-45; owner_phase 29) |
| OD-83 | AUD-TX-068 (F27-TX-001) | S3 | When the anti-rug taker's transaction can't be read, a sell's settle ends "nonce consumed": no TAKEN OVER alert, and it counts as a failed exit | It waits one more check and reports the takeover | none expected | ~30 min, ~60k tokens | **fix-now** | **fix-now** (D-46) |
| OD-84 | AUD-DB-048 (F-27-17-01) | S4 | `ENABLED_CHAINS` set to only spaces turns on no chain (the bot trades nothing), while the rules say blank means eth | Only-spaces means eth, as unset or empty already does | none (the env recording has no only-spaces case) | ~20 min, ~40k tokens | **fix-now** | **fix-now** (D-47) |

### OD-81: AUD-API-041, a pause request with no body (S3, capital none)

- **Today:** `POST /api/controls/pause` with no JSON body answers 500 (`Pause failed: Cannot read properties of undefined (reading 'pausedBy')`) and `pause_state` stays unpaused. The cause is `src/api/routes/controls.steps.ts` handlePause, which reads `body.pausedBy` from `req.body`; Express 5 leaves that undefined when no JSON parser matched. Any chain. The dashboard and `npm run pause` always send a body, so only a hand-made request (curl, a script) hits it.
- **Fix:** `const body = (req.body ?? {})`. A bodyless pause then pauses with pausedBy `manual` and reason `manual operator pause`, as a body with missing fields does today. No recording changes.
- **Proof test:** `test/realpath/triage/AUD-API-041.test.ts`, whose knownBug becomes a fixedBug. The pin case in `test/realpath/characterization/controlRoutes.test.ts` changes its plain assertion with it.
- **Owner if later:** Phase 29 (remaining S2-S4 findings).

### OD-82: AUD-BUY-069, BSC deliberate buy public leg on a cancelled nonce (S2, capital none)

- **Today:** on BSC (bloXroute), the deliberate buy's private attempt misses and the bot cancels its nonce with a 0-value self-transfer that mines. The public leg then signs at the intent's pinned nonce, which the cancel already used (`src/execution/deliberateBuy.steps.publicleg.ts:94-97`, `:258-263` at `b63ad09f`). The node refuses it with "nonce has already been used", right after the "buying publicly" alert. Nothing is bought and nothing is double-spent; the cancel's gas is spent. ETH (Flashbots) never cancels a nonce, so it is not affected. The operator's setup is ETH only, but BSC is not refused at boot (see the correction at the top).
- **Fix:** after a mined cancel recorded in the intent, the public leg takes the wallet's next nonce. An uncancelled nonce keeps the D-57/D-58 pin, the rule that stops a late private landing and the public buy from both mining. No recording change is expected; the W4R recording step would show one.
- **Proof test:** `test/realpath/triage/AUD-BUY-069.test.ts`, whose knownBug becomes a fixedBug. The pin case in `deliberateBuyBody.test.ts` (119:20) changes with it.
- **Why later-phase 29:** it changes the double-buy nonce pin, a money-path rule, on a chain the operator does not run, and the ETH fork run would not exercise it. Phase 29 also holds the relay client work.

### OD-83: AUD-TX-068, an undecided anti-rug takeover in the settle's consumed-nonce scan (S3, capital none)

- **Today:** in the settle's consumed-nonce scan (`src/submission/txSettle.steps.ts` consumerOutcome, `:360-391`), takenOverOutcome (`:204-211`) answers "decide at the next check" when the taker's transaction read fails. The scan reads that answer as "not taken over" and ends `nonce-consumed` by the taker's hash. There is no TAKEN OVER BY ANTI-RUG alert, and a routine sell that lent the nonce counts a failed exit instead of a preemption. The anti-rug transaction is unaffected; nothing of the lender executes either way. Any chain; it needs one failed RPC read at that moment.
- **Fix:** that branch returns undefined, so the settle decides at the next check with the lock held, as receiptOutcome already does for `undecided` (`:242-263`). No recording change is expected.
- **Proof test:** `test/realpath/triage/AUD-TX-068.test.ts`. The pin case in `settleUnderLock.test.ts` (682:24) changes with it.
- **Owner if later:** Phase 29.

### OD-84: AUD-DB-048, ENABLED_CHAINS with only spaces (S4, capital none)

- **Today:** `enabledChainNames` (`src/config/schema/base.ts:94-99`) reads `(ENABLED_CHAINS || 'eth')`. Only-spaces text counts as set, so it is split and filtered to no chain: the registry (`src/chain/registry.ts:188`) builds none and the bot trades nothing. The eth RPC required-when rule shares this parse, so the two agree. The schema field itself reads only-spaces as unset (the default), as AC-29 says (27-SPEC.md:250). The deliberate-buy `--chain` check (`src/app/main.ts:94-97`) repeats the same parse. Fail-closed today.
- **Fix:** trim before the fallback, so only-spaces means eth, and have main.ts use the shared parse. Eth then needs its keys (ETH_RPC_URL or ALCHEMY_URL), as an unset value does. No recording changes: `test/realpath/recordings/env/ENABLED_CHAINS.json` has only the cases 0, abc, empty, unset and valid.
- **Proof test:** `test/realpath/triage/AUD-DB-048.test.ts`, plus the case in `test/unit/config/od63Rules.test.ts`.
- **Owner if later:** Phase 29.

## Group 2: other non-capital items (no card; the register does not require one)

| Item | Owned today by | Recommendation | Ruling (D-49, 2026-12-18) |
|------|----------------|----------------|---------------------------|
| **Shutdown drains only buys, not sells** (27-20). The only registered shutdown drain is `in-flight-buys` (`src/app/orchestrator.ts`, registerShutdownDrain). A sell in flight at shutdown ends with the process exit; its exit attempt was written before broadcast, and the restart resumes it (D-PERSIST-FAILED-HELD). 27-20 traced that disposeAll, closeDb and exit run in one synchronous run, so the sell's own timeout can neither fire nor be starved. | Nobody (a 27-20 note for 27-22's review) | **Later-phase 29, as a review item only.** No bug was traced; Phase 29 should confirm the restart's resume of a broadcast-but-unsettled sell against one real-path case. | Phase 29, review item only |
| **npm audit: 1 critical, cross-spawn 7.0.6** (GHSA-ghv9-86vm-4v8m, -m6qr-m48x-3xhh, -w3gc-668g-rf8f), under `eslint@10.17.0`. Dev tooling only, not on the bot's runtime path (deferred-items "From 27-15"). | Phase 28 dependency work, or a quick task | **Later-phase 28.** Phase 28 is the lint phase and moves eslint anyway. `npm audit fix` here would move dev dependencies outside the D-07 approval. | Phase 28 |
| **Red-proof manifest rows:** `partial-unsubscribes` (missing registry import in partialSell.ts), plus `antirug-entries-dropped`, `antirug-entry-required` and `antirug-entry-empty-description`, whose find text the schema split removed. Also F-27-13-1: `red-proof-conversions.ts --self-proof` targets the deleted direct-entry guard and can no longer run. Test tooling only. | Phase 29 HYG-03 (deferred-items.md; 27-13 SUMMARY) | **Keep with Phase 29 HYG-03.** Each needs one mutation run, which D-02 rules out in Phase 27. | Phase 29 HYG-03 (unchanged) |
| **docs naming deleted files:** `docs/ARCHITECTURE.md:76-77` names `src/chainRegistry.ts`; `docs/CONFIGURATION.md:7` names `validateEnvVars()` in `src/config.ts`, and `:29`, `:49-50` name `src/chainRegistry.ts` and the legacy `REQUIRED_ENV_VARS` (27-19 SUMMARY). | Phase 31 (DOCS-01) | **Keep with Phase 31**, which rewrites ARCHITECTURE.md. | Phase 31 DOCS-01 (unchanged) |
| **Register tool limit** (27-33): `check.ts` accepts a `confirmed` triage record only with phase 23 or 24; a phase-27 record can only be a closure (outcome fixed). So AUD-API-041, AUD-BUY-069, AUD-TX-068 and now AUD-DB-048 carry a phase-24 label with a note saying why. | Nobody | **Later-phase 29: teach the register a Phase 27+ confirmed record.** Phase 29 registers and closes the most findings. NAC-4 means a checker change needs the operator's approval, which ruling this item gives. Until then the labelled notes are accurate and the checks pass. | Phase 29; D-49 is the NAC-4 approval for that checker change (checker not changed in Phase 27) |
| **New, found while registering AUD-DB-048:** the preflight cross-key rules (`src/ops/preflight/checks/crossEnv.ts:20-23`) read an unset `ENABLED_CHAINS` as no chain, while the boot reads it as eth, so the eth cross-key rules (Flashbots key, eth RPC URL) do not run there. No wrong PASS was found: `scripts/preflight.ts:74-76` builds the chain registry, which refuses a missing eth key with the boot's own message. | Nobody (same class as AUD-DB-041, Phase 29) | **Later-phase 29 with AUD-DB-041** (preflight and boot agree on the chain list). Not registered: no wrong outcome was found. | Phase 29, with AUD-DB-041 |
| **Observation for whoever enables BSC:** `src/chain/templates.ts:137` sets BSC's block time to 3000 ms. From general knowledge, not checked here, BSC's 2025 hard forks shortened block time below 1 s, which bears on H2, H3 and the D-626 target-span rule. | Nobody | **Later-phase 29**: check it when BSC is revisited. ETH (12 000 ms, `:71`) is unaffected. | Phase 29, when BSC is revisited |

## Group 3: POSSIBLE CAPITAL hypotheses, read-only traces at HEAD `6db89bda`

The operator's setup: ETH only, ETH_WS_URL set, 12 s blocks. Base and Arbitrum are refused at boot; BSC is not (see the top). The bot is off for v7.0. Nothing below was run, reproduced or fixed (D-02).

Shared fact for H1 and H2: the HTTP provider is built as `new JsonRpcProvider(req, Network.from(chainId), { staticNetwork: true })` (`src/infra/providers/index.ts:103`), with no `cacheTimeout`, so ethers 6.17.0's default applies: `cacheTimeout: 250` (`node_modules/ethers/lib.commonjs/providers/abstract-provider.js:159`). `#perform` (`:287-314`) shares the answer of any identical request (same method and params) started within 250 ms of the first. `getTransactionReceipt`, `getTransactionCount` and `getBlockNumber` go through it. `provider.send(...)` does not, so `freshNonce` (`src/submission/mev/bids.ts:218-222`) is uncached. `Wallet.populateTransaction` fills a missing nonce with `getNonce("pending")` (`abstract-signer.js:69`), which goes through the cache.

### H1: cached answers around a sell's step-aside for an anti-rug exit

- **Code path:** a private SELL escalation (`submitPrivateSell` sets `sellEscalation: true`, `src/submission/txManager.ts:248`; `src/submission/mev/reconciliation.ts:176`) whose attempt was stopped for a queued priority waiter goes to `sellBoundaryStep` (`src/submission/mev/reconciliation.steps.ts:131-157`). That step waits until the head is past the attempt's last target block (`waitPastTargetBlock`, `flashbotsBundle.ts:48-55`, cached `getBlockNumber`), then decides "cannot land" with `reconcileInclusion(..., window 0)` (`:148`). Those are cached reads: receipt `inclusion.ts:188`, nonce `:201`, final receipt `:235`. It then steps aside (`:188`), and the anti-rug waiter runs. On resume, `resumeAt` (`:197-214`) reads the nonce uncached (`:204`). If the nonce advanced, it reconciles again (`:206`, a cached receipt read). With no receipt it returns `{ nonce: latest }` (`:213`), and the next attempt signs there (`reconciliation.ts:239`).
- **Precondition for a wrong decision:** (a) the receipt and nonce reads at `:148` are answered from a request started under 250 ms earlier, before the block holding our attempt arrived, while the head check already saw the next block. So two blocks arrive within 250 ms, which on ETH means only node catch-up or a reorg. **And** (b) the resume's receipt read at `:206` is answered from that same cache entry, so the waiter finished within the same 250 ms. Any waiter that signs waits at least one block (12 s) for its receipt, so (b) needs a waiter that signs nothing. That is likely when our sale already landed and the anti-rug exit sees a zero balance.
- **What follows, traced:** for a full sell (the only user of the step-aside; partial sells use `sendTxWithRetry`, `src/exit/partialSell.steps.sell.ts:7`), the resumed attempt tries to sell tokens already sold, so it cannot land. Flashbots does not include a reverting bundle. When the escalation ends, the no-double-sell guard reads `balanceOf` (`src/exit/fullSell.steps.private.ts:155`), finds 0, aborts the public fallback and closes the position (`fullSell.steps.fallback.ts`, `exit.fallback.aborted.zero-held`). Money effect: none found. Record effect: the sale is recorded through the zero-balance path, without the landed attempt's hash. Not traced: tokens whose balance can come back by itself (rebasing).
- **Reachable on the operator's setup:** in principle yes (ETH private sells). In practice it needs an ETH node catch-up at exactly the attempt's last target block, plus a waiter that ends in under 250 ms.
- **Reproduction test:** the 27-24 slice-2 harness (`settleUnderLock`/`submitWithReconciliation` pins) with two blocks mined inside one cache window and a waiter that returns at once. About 90 min, ~150k tokens.
- **Assessment:** not a capital bug by this trace (no second sale is possible for a full sell), but a real correctness risk with the same root cause as H2. The cheap structural fix for both is to read the decision points past the cache: the receipt via `send('eth_getTransactionReceipt')` as `freshNonce` already does for the nonce, or `cacheTimeout: -1` on the money-path provider. Either needs a recording check. **Recommend later-phase 29**, together with H2.
- **Ruling (D-49, 2026-12-18):** later-phase, Phase 29, with H2.

### H2: the public fallback sell's swap nonce from the cache after a very fast approval

- **Code path:** `executePublicFallbackSell` (`src/exit/publicFallbackV2.ts`) runs the approval under one nonce lock (`:63-70`) only when the allowance is short, then the swap under another (`:91-99`). The approval is `token.approve(router, held, fees)` (`publicFallbackV2.steps.ts:180`); ethers fills its nonce with a cached `getTransactionCount(wallet, 'pending')`. The swap is populated by `ctx.wallet.populateTransaction(swapReq)` (`:265`), the same cached request. V3 is the same: `publicFallbackV3.steps.ts:155` approves, `:216` populates.
- **Precondition:** the approval is broadcast, mined, imported and its receipt seen within 250 ms of the approval's own nonce read, so the swap's identical `pending` read gets the approval's nonce. The node then refuses the swap ("nonce too low").
- **Reachable on the operator's setup:** practically no. ETH produces a block every 12 s, and the whole round trip (fee read, sign, broadcast, inclusion, block import, receipt poll) would have to fit in 250 ms. The approval branch also runs only when the allowance is short. 27-24 saw it only with the harness mining in 50 ms.
- **What follows if it happens:** the fallback fails and counts as a failed exit; the position stays held and armed, and the next poll retries with a fresh read. That is a delayed protective sell, not a lost one. It matters on sub-second chains (Arbitrum is refused at boot; BSC see Group 2).
- **Reproduction test:** the 27-24 slice-4 harness with the approval mined within 50 ms. About 45 min, ~80k tokens.
- **Assessment:** not reachable on ETH in practice; a real defect on fast chains. **Recommend later-phase 29**, with the H1 fix (same cause).
- **Ruling (D-49, 2026-12-18):** later-phase, Phase 29, with H1.

### H3: MEV_CONFIRM_WINDOW_MS shorter than the buy's target span

- **Code path:** a buy that a queued anti-rug exit waits behind yields only once its attempt cannot land: `yieldIfCannotLand` (`src/submission/mev/reconciliation.steps.ts:97-125`) waits with `waitPastTargetBlock(provider, lastTargetBlock, cfg.confirmWindowMs, pollMs)` (`src/submission/mev/flashbots.ts:170`). If the window ends first (`'bound'`), it logs `mev.escalation.yield-deferred` and does not yield (`:107-112`). The buy then signs its next attempt and can go on to its public leg before the exit gets the wallet. 27-24 slice 5 measured this once with a 5 s window.
- **Does D-626's rule exist in code? No.** `MEV_CONFIRM_WINDOW_MS` keeps `min: 1` (`src/config/schema/mev.ts:17-25`). `MEV_BUY_TARGET_BLOCKS` is 1..8 (`:55-62`). The only related cross-key rule is the watchdog floor (`src/config/schema/rules.ts:92-95`); no rule ties the window to target blocks × block time. D-626 (24-CONTEXT.md:264: 12 000 ms floor, window ≥ MEV_BUY_TARGET_BLOCKS × the shortest enabled chain's block time, poll ≤ window) was carried to Phase 29 by D-669 (24-CONTEXT.md:279; ROADMAP.md:736 lists WR-89 and D-626).
- **Reachable on the operator's setup:** only with non-default settings. The defaults are window 45 000 ms and 3 target blocks, about 36 s on ETH, so the buy yields as designed (the committed test). A window under about 36 s at 3 blocks, or 4 or more target blocks with the default window, would delay the emergency sell during a rug. The operator can check the two values in their own `.env`; this agent does not read it.
- **Reproduction test:** already measured by 27-24 slice 5. D-626 as ruled is the fix; the 24-31 plan sized it with its test seam at about 2-3 h.
- **Assessment:** a real, settings-dependent capital risk. It is safe at the defaults and already owned, with the exact rule that closes it. **Recommend later-phase 29 (already owned; no change of owner).**
- **Ruling (D-49, 2026-12-18):** Phase 29, already owned (D-626, carried by D-669); no change of owner.

### H4: an EIP-1967 proxy that can rewrite its own implementation slot through an unlisted function

- **Code path:** `isMutableTokenForChain` (`src/safety/honeypot/bytecodeScan.ts:229`) refuses an EIP-1967 proxy when one of these holds:
  - its own code has a listed setter selector (`:235`, MUTABLE_SELECTORS, 19 entries);
  - its admin slot is non-zero (`:246-247`, `proxy-upgrade-admin`);
  - it is a beacon proxy (`:253`);
  - its implementation has a listed setter (`:270`) or `upgradeTo`/`upgradeToAndCall` (`:273`; UUPS_UPGRADE_SELECTORS holds only `3659cfe6` and `4f1ef286`, `:93`);
  - its implementation has DELEGATECALL;
  - its own DELEGATECALLs are not proven to target the slot (`:283`, `delegatesOnlyToImplementationSlot`).

  That proof treats SSTORE (`0x55`) as a plain effect (`src/safety/honeypot/proxyProof.ts:65`): it checks where the code delegates, not whether it can write the slot.
- **Precondition:** an EIP-1967 token with the admin slot zero and no beacon, whose proxy code or implementation has an owner-only function with a selector not on either list that stores a new address in the implementation slot. Example: a proxy with `setImpl(address)`, or a UUPS implementation whose upgrade function has a custom name.
- **Reachable on the operator's setup:** yes. This gate runs on every ETH snipe; nothing chain-specific is involved. After the buy, an upgrade to code that blocks selling is not watched: no `Upgraded` event handling was found under `src/anti-rug` or `src/safety`.
- **What D-256 enforces:** D-256 (24-CONTEXT.md:237) says a token "behind a proxy whose owner can still upgrade it ... is treated as mutable and the buy is refused", naming the admin-slot and beacon forms. The code enforces those named forms, plus the standard UUPS names (WR-01, AUD-BUY-046), not the intent for upgrade paths with other names.
- **Reproduction test:** the AUD-BUY-059 / AUD-BUY-046 fake-node pattern (`test/realpath/triage/AUD-BUY-059.test.ts` serves eth_getCode and eth_getStorageAt) with a crafted proxy runtime. About 45 min, ~70k tokens. A fix, if confirmed, would refuse an EIP-1967 proxy:
  - whose implementation code holds the implementation-slot constant (a non-upgradeable implementation has no reason to name it), or
  - whose own runtime code can SSTORE to that constant slot (the abstract walk already tracks constant words).

  About 2 h, ~150k tokens, including the false-refusal check against the existing proxy tests. Limits: no static scan can be complete. A slot computed at run time would still pass, the same class as a plain token with an unlisted setter name.
- **Assessment:** **real by reading, reachable on ETH snipes, capital-relevant** (a bought token can become unsellable). The bot being off is the only reason there is no exposure today. **Recommend reproduce-before-fork, and fix it if confirmed (D-STOP-THE-LINE).** The alternative is to register it as a capital finding owned by Phase 29, before any live run (Phase 32).
- **Ruling (D-48, 2026-12-18):** "Reproduce + fix now (Recommended)". Outcome: see "27-34 Task 3 outcome" at the end of this file.

### H5: does a cancelled bloXroute SELL attempt make the sell's public fallback sign on the used nonce, as AUD-BUY-069 does for the buy?

- **Answer: no**, by this trace.
- **Code path:** after the escalation throws with a relayed sell still open, `settleOpenNonce` (`src/submission/mev/bloxroute.ts:198-240`) cancels the nonce under the wallet lock. When the cancel mines, `cancelOutcome` clears the handle (`src/submission/mev/bloxroute.steps.ts:395`): `signedTxHash` and `submittedNonce` become undefined, as the comment at `bloxroute.ts:189-191` says ("a sell's public fallback goes on, on the next nonce"). The no-double-sell guard then skips its reconcile, since `missed.lastSignedHash` is unset (`src/exit/fullSell.steps.private.ts:110`), and reads `balanceOf` (`:155`). The public fallback (`fullSell.steps.fallback.ts` sellHeldBalance, then `swapFallbackV2`) does **not** pin a nonce: it populates the swap with `ctx.wallet.populateTransaction` (`publicFallbackV2.steps.ts:265`; V3 `:216`), which reads the wallet's `pending` nonce. After a mined cancel that is the next nonce, so the protective sell is signed on a free nonce. The buy differs because its public leg pins the intent's nonce (`deliberateBuy.steps.publicleg.ts:94-97`).
- **Residual:** the H2 cache class. A `pending` read in the 250 ms before the cancel mined would be reused. The cancel is signed with explicit fields (`bloxroute.ts:222-232`), and no such read was found on this path.
- **Reachable on the operator's setup:** no (BSC not enabled). It would be reachable if BSC were enabled, but the trace says the protective sell is not blocked.
- **Reproduction test:** not needed for the question as asked. A confirming real-path case (a BSC full sell whose cancel mines, then a fallback that lands) would take about 45 min, ~70k tokens.
- **Assessment:** not a bug. **Recommend no action**, or a confirming case in Phase 29 when BSC is revisited.
- **Ruling (D-49, 2026-12-18):** no action (no bug by the trace).

## Totals if every recommendation is chosen

- Fix now: OD-81 (~20 min), OD-83 (~30 min), OD-84 (~20 min).
- Reproduce H4 before the fork run (~45 min).
- One W4R gate re-run (~25-30 min).
- **About 2 h 20 min and ~210k tokens.**
- If H4 is confirmed and fixed now: **add about 2 h and ~150k tokens, about 4 h 20 min in all.**
- OD-82, H1, H2 and H3 go to Phase 29; H5 needs no action; the Group 2 items keep or take the owners above.

## 27-34 Task 3 outcome (2026-12-18)

Rulings: 27-CONTEXT.md D-44 to D-49 (`51940e36`). Each fix landed test first: a `test(27-findings):` commit that fails on the old code, then one `behavior(27-findings):` commit with a `Fixes:` line, then the Phase 27 closure record (`set-triage.ts --phase 27`).

| Item | Card | Proof → fix → closure | What changed |
|------|------|------------------------|--------------|
| H4 → **AUD-BUY-070** (S2, capital LOSS; registered `7bc4b171`, reproduced `bf349a6c`: both crafted proxies were bought, confirmed `81cffbb6`) | OD-85 (D-48) | `5e7e5ec5` → `2c28d474` → `1fa194f8` | An EIP-1967 proxy that nothing else refused is refused with `proxy-upgradeable-slot-write` when its own code is not proven never to SSTORE at the implementation slot, or when its implementation pushes the slot constant. Every existing refusal keeps its hits. A control case (a proxy that writes only slot 0) is still bought. A slot computed at run time is still not seen. |
| AUD-API-041 | OD-81 (D-44) | `89e6ff60` → `b9eaa0a4` → `9d09393e` | A bodyless pause pauses with the defaults (`req.body ?? {}`) |
| AUD-TX-068 | OD-83 (D-46) | `732c9f1d` → `3c2623c3` → `8a29c504` | The scan leaves an undecided takeover to the next check, which reports preempted-by-antirug |
| AUD-DB-048 | OD-84 (D-47) | `c78d5216` → `6fd2a1f6` → `d7335773` | Whitespace-only ENABLED_CHAINS means eth, in the shared parse and in main.ts's copy |
| AUD-BUY-069 | OD-82 (D-45) | none | Owner Phase 29 (`owner_phase` 29) |

Pin files flipped with their fixes, each in its `test(27-findings):` commit: `controlRoutes.test.ts` (it now also resumes after the bodyless pause, so the next steps start from the same state), `settleUnderLock.test.ts` (682:24) and `od63Rules.test.ts` (F-27-17-01). No invariant file and no recording changed.
