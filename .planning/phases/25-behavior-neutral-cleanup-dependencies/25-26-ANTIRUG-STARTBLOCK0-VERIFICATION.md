# Anti-rug HTTP poller `startBlock: 0`: verification report

Read-only check at HEAD `3f3391dcf147520507b9b3c1c8c96a166aa607fa` (branch phase-25-behavior-neutral-cleanup-dependencies), 2026-12-10. Code and git history only: no tests run, no network, no `.env` or `data/` read, nothing in the repo changed.

**Summary**

1. **Verdict:** every link in the chain is real at HEAD. On a chain's very first anti-rug start, the dry-run stamp creates `chain_state` with `last_seen_block = 0`. The HTTP poller then starts at block 0. If a position is registered before the poller's first successful head read, it scans from block 1 to the head.
2. **Production reachability:** possible only under narrow conditions. The chain must run without a WebSocket URL (today only eth or bsc qualify). It must be that chain's first anti-rug start on this database. A position must register before the first poll tick has read the head. The boot arms every chain before any buy path starts, so with a healthy RPC that window is about 2 s plus one `eth_blockNumber` round trip. It only grows while every poll tick's head read keeps failing. Fork tests reach it every time because they register positions directly on a fresh database and never run the boot arm.
3. **Money impact:** on the start where this can happen, anti-rug cannot run in live mode, because preflight refuses live mode until 7 days after the first dry-run start. So no anti-rug sell can be lost or delayed. The exit monitor (5 s) keeps running. What remains:
   - a days-long scan on ETH (about 2.7M sequential `eth_getLogs`), with the dashboard showing 'connected' the whole time;
   - dry-run detection is blind for that time;
   - possible exhaustion of the RPC endpoint that the bot's buys and exits also use **(inference)**.

   A related exposure (section 3c) **is** reachable in live mode: after a restart with open positions, the HTTP poller's catch-up has no ceiling and no live-head coverage while it runs.

---

## Q1. Is each link real at HEAD?

All links confirmed.

| # | Link | Code at HEAD |
|---|---|---|
| 1 | The stamp runs on every `startChainAntiRugListener` call, with no mode check, before the WS/HTTP split | `src/anti-rug/detector.ts:1092-1093`: `const nowSec = Math.floor(Date.now() / 1000); setAntirugDryRunStarted.run(chainName, nowSec, nowSec);`. The split comes after it, at `:1095` `if (!ctx.wsProvider) {` → `await startHttpPollingAntiRug(ctx)` (`:1107`). |
| 2 | The stamp creates the row with block 0 when none exists. On conflict it only COALESCEs the stamp column. | `src/utils/db.ts:1090-1095`: `INSERT INTO chain_state (chain, last_seen_block, last_updated_ts, antirug_dry_run_started) VALUES (?, 0, ?, ?) ON CONFLICT(chain) DO UPDATE SET antirug_dry_run_started = COALESCE(...)`. The comment at `:1088-1089` ("the anti-rug detector will overwrite via upsertChainState on first event") is wrong for both readers. The column is `last_seen_block INTEGER NOT NULL` (`src/utils/dbSchema.ts:155-159`), so the stamp cannot write NULL. |
| 3 | The poller seeds `lastBlock` from the row, so its own "seed with current block" branch is unreachable on a first start | `detector.ts:2164-2167`: `const chainStateRow = getChainState.get(chainName) ...; noteBootCheckpoint(chainName, chainStateRow ? chainStateRow.last_seen_block : null); if (chainStateRow) { lastBlock = chainStateRow.last_seen_block;`. The branch `:2173-2175` (`lastBlock = await ctx.httpProvider.getBlockNumber(); upsertChainState.run(...)`) needs no row. Inside one call the stamp has always run first (`:1093` before `:1107`), and the stamp is the only other writer of the table in `src/` (`grep chain_state src/`). |
| 4 | A tick with no registered positions re-seeds to the head | `detector.ts:2212-2216`: `if (addresses.length === 0) { lastBlock = currentBlock; upsertChainState.run(chainName, currentBlock, ...); return; }`. The first tick runs `HTTP_POLL_INTERVAL_MS` = 2 000 ms after start (`:148`, `:2191`, `:2256`). |
| 5 | With a position registered, the tick scans from `lastBlock + 1` | `detector.ts:2219-2222`: `for (const [from, to] of chunkRanges(lastBlock + 1, currentBlock, cap)) { const events = await getLogsChunked(ctx.httpProvider, filter, from, to, cap);` with `cap = ctx.chain.antiRug.backfillCapBlocks` (`:2220`). The positions are read **after** the head read returns (`:2201` then `:2212`), so a registration that lands while `getBlockNumber` is in flight also triggers the scan. |
| 6 | The `startBlock: 0` log line | `detector.ts:2259-2267`: `log.info({ chain, startBlock: lastBlock, pollIntervalMs, op: 'antirug.http-polling.started' }, ...)`. It logs 0 on **every** first start, with or without positions. The line alone does not prove a scan from block 1. |

Same root cause on the WebSocket path (already registered as AUD-ANTIRUG-024): `runBackfill` reads `stored = 0` (`detector.ts:1979`). Its no-row seed branch (`:2010-2017`) is skipped, and `gapBlocks = currentBlock - 0` exceeds `maxBackfillBlocks`, which sends a false `[GAP DETECTED]` and moves the checkpoint to the head (`:2028-2053`). On a first start, `noteBootCheckpoint` also records 0 as the boot checkpoint (HTTP `:2165`, WS `:1980`). That only matters if a later `startChainAntiRugListener(ctx, { resume: true })` runs in the same process (`:1072-1075`). That is the arm retry `alertAndRetryResumedChainArm` (`src/bot.ts:6425-6458`), and it runs only when the first arm threw. On the HTTP path the arm cannot throw at boot after the stamp: `broadcast` returns at once with no dashboard clients (`src/api/ws/broadcaster.ts:32-33`), and the API server starts later (`bot.ts:4660`). So this path is not reachable in practice.

## Q2. Is the trigger reachable in production?

**Every condition required (all must hold):**

1. **The chain runs the HTTP fallback, which happens only when no WebSocket URL is set.**
   - `ctx.wsProvider` is a getter, `wsOwner?.current ?? null` (`src/chainRegistry.ts:1023-1025`).
   - An owner is built only when `wsRpcUrl` is set (`:1014-1015`, `src/utils/provider.ts:1044-1048`).
   - `owner.current` is non-null from `create()` (`provider.ts:306-318`) through every reconnect attempt (`:600-605`, and a failed attempt leaves its provider as current). It becomes null only after `destroy()` at shutdown (`:410-421`).
   - **So a WebSocket that is set but failing never falls back to the HTTP poller.** It goes through the owner's reconnect loop instead (`provider.ts:533-581`).
2. **Which chains can run without a WebSocket URL at HEAD: eth and bsc.**
   - The WS URLs are optional (`src/config.ts:43,45,47,49` `required: false`; `.env.example:15,22,29,36` "default: unset = HTTP polling").
   - The registry requires only the HTTP URL, the MEV auth and the honeypot checker for an enabled chain (`chainRegistry.ts:886-921`).
   - bsc also needs `BSC_HONEYPOT_CHECKER_ADDRESS`, because its template default is null (`:327`, `:914-920`).
   - **Base and Arbitrum cannot run at all:** `assertNoPassthroughChains` throws for any enabled chain with `mevStrategy === 'passthrough'` (`src/bot.ts:4309-4321`, called at `:4367` before preflight). Base and arb are passthrough (`chainRegistry.ts:370`, `:429`). D-258 is confirmed in code. The `.env.example:29,36` default of HTTP polling for base and arb is therefore moot today.
3. **It is the chain's first anti-rug start on this database:** there is no `chain_state` row yet (a fresh `db:init`, a newly enabled chain, or a deleted row). No migration seeds rows (`dbSchema.ts:155-159`, `:194-197`). After any later start the row holds a real block.
4. **A position is registered before the poller's first successful head read.** The production order makes that hard:
   - `bootFromResume` runs `reconcileBuyIntents` (`bot.ts:4573`), the exit resume (`:4601`), then `resumeAntiRugMonitoring` (`:4619`).
   - That arms **every** enabled chain, with or without positions (`:6600-6617`; `verifiedChains.add` is unconditional at `:6507`, so the old CR-04 skip that AUD-ANTIRUG-024 cites no longer exists). The arm is `armResumedChain` → `startChainAntiRugListener(ctx, { resume: true })` (`:6314-6328`).
   - Only after that do any buy paths start: DEX listeners at `:4653-4659`, the Telegram listener at `:4766`, the deliberate buy at `:4790`. A new buy registers after it lands (`bot.ts:1385`).
   - So on a first start the poller begins with no positions, and its first tick at +2 s re-seeds to the head (`detector.ts:2212-2216`).
   - The window stays open only while every tick's head read fails: `getBlockNumber` throws (`:2201`), so the tick ends before the re-seed. Each such call can take up to `RPC_TIMEOUT_MS` (default 15 000, `src/utils/envNumber.ts:96-97`).
   - It closes for good at the first good head read with no positions.
   - Trigger: a buy completes and registers during a run of failing head reads, and a later head read succeeds. Buys use the same cached HTTP provider (`chainRegistry.ts:1011`), so this needs an intermittent or partial RPC failure, not a total outage. **Low likelihood (inference; not measured).**
5. **Dry-run vs live.** The "dry-run timestamp write" is the anti-rug live-gate stamp (D-ANTIRUG-LIVE-GATE-CODE). It also runs in live mode (`detector.ts:1092-1093` has no mode check), but on an existing row it changes nothing except a NULL stamp (`db.ts:1093-1094`). **On a first start, live anti-rug is impossible:**
   - `checkAntiRugLiveGate` fails when `<CHAIN>_ANTIRUG_LIVE_EXECUTE=true` and no stamp exists (`src/preflight.ts:657-666`), or the stamp is less than 7 days old (`:671-687`).
   - The boot runs preflight before any chain context (`bot.ts:4414`), and any failure calls `process.exit(1)` (`preflight.ts:1063-1093`).
   - In dry-run, a triggered exit only logs and alerts (`src/anti-rug/exitTrigger.ts:224-241`).

**Other ways to get a 0 or stale-low `last_seen_block`:**
- **0:** only the stamp's insert. The other writers write a head or a processed block (`detector.ts:1791-1793`, `:2013`, `:2023`, `:2050`, `:2058`, `:2080`, `:2175`, `:2215`, `:2240`). The only exception is a row stuck at 0 because every head read failed for a whole earlier run, which is implausible.
- **Stale-low:** any downtime. On restart the poller resumes from the stored block (`:2164-2172`, which also applies the boot checkpoint).
  - With **no** positions, the first tick jumps to the head.
  - With resumed positions (registered with `deferArm` before the arm, `bot.ts:6544-6573` → `detector.ts:1019-1021`), it scans the whole downtime.

**Is a large catch-up after a restart expected, and is it bounded?** It is expected and deliberate:
- AUD-ANTIRUG-018 fix `9bdfda16` and D-41: "a restart after a long gap catches up in provider-sized requests" (`detector.ts:2128-2135`). The AUD-ANTIRUG-018 test header treats skipping the gap as a regression (`test/realpath/triage/AUD-ANTIRUG-018.test.ts:43-45`).
- It is **not** bounded. The anti-rug HTTP poller has no `maxBackfillBlocks` check: in `src/anti-rug/` that limit appears only in the WS backfill (`detector.ts:2028`) and the event-retention bound (`:446`).
- By contrast, the WS backfill fails closed above `maxBackfillBlocks` (7200), and the DEX HTTP poller skips a gap above it with `[DEX GAP]` (`bot.ts:3837-3844`; D-179 in `.planning/phases/24-capital-safety-fixes/orchestrator/handoffs/24-19/slice-2.md:39`).
- The lack of a ceiling was noticed in passing in `.planning/phases/24-capital-safety-fixes/24-REVIEW.md:1138` (CR-26: "The HTTP poller's catch-up after a restart (no `maxBackfillBlocks` limit ...)") but never graded on its own.

## Q3. Consequences if triggered

**3a. Mechanics**
- **One tick covers the whole range.** It loops over `chunkRanges(lastBlock + 1, currentBlock, cap)` (`detector.ts:2221`), with one request per chunk, sent one after another (`src/utils/logRange.ts:51-76`).
- **There is no max-blocks-per-tick bound.** `tickRunning` blocks overlap (`detector.ts:2190-2194`), so blocks after the tick's head are read only by the next tick, after this one ends.
- `chunkRanges` first builds the whole array (`logRange.ts:40-44`). For ETH from block 1 that is about 2.7M tuples, likely 100-200 MB and a synchronous stall **(inference, not measured)**.
- **`lastBlock` advances per chunk:** `lastBlock = to` (`:2235`), plus a checkpoint write per chunk (`:2239-2240`, about 2.7M SQLite upserts on ETH).
- **On an RPC error or limit:**
  - `getLogsChunked` throws on the failed chunk (`logRange.ts:65-71`), and the tick's catch logs `antirug.http-polling.error` (`detector.ts:2242-2251`).
  - The next tick, at most 2 s later, resumes from the last finished chunk.
  - Errors never skip blocks and never advance past them, so it retries forever.
  - Three failed ticks in a row set health to 'unprotected' with one `[ANTI-RUG UNPROTECTED]` alert (`:154`, `:1222`, `:2277-2302`).
- **Health while it grinds without errors:** 'connected'.
  - `httpPollCompleted` is set at the first head read, before any scan (`:2203-2209`).
  - `antiRugHealth` then returns 'connected' while positions are registered and fewer than 3 polls failed (`:1219-1223`).
  - The only trace is the `startBlock: 0` info log (`:2259-2267`).

**3b. Time to reach the head from block 1 at the configured caps**

Caps: ETH 10 (`chainRegistry.ts:269`), others 500 (`:335`, `:394`, `:453`). Head heights and latencies are **(inference)**.

| Chain | Cap | Head, Dec 2026 (est.) | Requests | Time at 100 ms/req | Time at 200 ms/req | Reachable at HEAD? |
|---|---|---|---|---|---|---|
| eth | 10 | about 26.6M | about 2.66M | about 3.1 days | about 6.2 days | yes (no WS URL) |
| bsc | 500 | about 1e8 (uncertain; block time cut below 1 s in 2025) | about 2e5 | about 6 h | about 12 h | yes (no WS URL + checker address) |
| base | 500 | about 5.5e7 | about 1.1e5 | about 3 h | about 6 h | no (D-258 boot refusal) |
| arb | 500 | about 5e8 (uncertain) | about 1e6 | about 30 h | about 60 h | no (D-258 boot refusal) |

- **For that whole time, the newly bought position has no HTTP anti-rug coverage at the head.** A rug log at the head is read only when the scan reaches it.
- **What still covers the position:** the exit monitor, a 5 s `setInterval` for stop-loss, take-profit and timed sells (`src/exitEngine.ts:6403-6406`, `:6418`). It reacts to price, so it sells into a pool that has already been drained.
- **Money relevance in the scenario that can actually happen (the first start):** none through anti-rug, because anti-rug is forced into dry-run (Q2 item 5).
- **Indirect effects:**
  - the scan's millions of `eth_getLogs` calls share the chain's single HTTP provider with buys, exits and exit-monitor reads, and could hit provider throughput or quota limits **(inference)**;
  - dry-run detections, the evidence for the 7-day go-live decision, are blind for days.
- Pre-buy history of the pair is dispatched as live logs (`dispatchEvent` has no snapshot-block filter, `detector.ts:2351-2445`). The evaluator judges current reserves against the baseline (`:3156-3213`), so a false exit is unlikely **(inference; the signal functions were not fully read)**.

**3c. Related exposure, reachable in live mode (not the suspected issue; flagged so it is not lost)**

- **Condition:** a restart with open positions on an HTTP-only chain with live anti-rug, after a downtime.
- **What happens:** the poller reads the whole downtime with no ceiling. During that catch-up nothing reads the head, and health reads 'connected' (same code as 3a).
- **WS path, for contrast:** live logs are still evaluated during a backfill (`detector.ts:1702-1709`).
- **ETH duration:** about 720 requests per day of downtime, so roughly 1.2-2.4 min per downtime day at 100-200 ms/request. That is about 8-17 min after a week and about 36-72 min after a month **(inference on latency)**.
- **Consequence:** a rug at the head in that window waits for the catch-up to finish. A live anti-rug exit is delayed by minutes to an hour, with only the price-based exit monitor in the meantime.
- **Suggested grading:** its own finding, S2 STRAND. S1 is arguable if eth runs without a WebSocket URL.

## Q4. Is it already covered?

- **AUD-ANTIRUG-024 (S3, capital none, status confirmed, fix owner Phase 29) owns the root cause.** The stamp creates the 0 row before the first reader. Its graded effect is the WS-path false `[GAP DETECTED]`. Its RED test `test/realpath/triage/AUD-ANTIRUG-024.test.ts:40-89` covers only a chain with a WS URL (`:46` `expect(sc.ctx.wsProvider).not.toBeNull()`).
  - Its `sibling_sites_checked` names the HTTP case: "if a position is registered before that first tick (a chain skipped at boot by CR-04, or a registration within 2 s), the first poll asks getLogs from block 1 to the head, which is the unchunked-range mechanism of AUD-ANTIRUG-018. That HTTP case is from code reading only, not reproduced."
  - **That HTTP text is now stale in two ways:**
    - the CR-04 boot skip is gone (`bot.ts:6507`);
    - AUD-ANTIRUG-018 was fixed by chunking (`9bdfda16`). The block-1 case no longer fails every poll; it succeeds slowly for days while reading 'connected'.
  - The HTTP consequence was never graded, and no test covers it.
- **AUD-ANTIRUG-018 (S1, verified, fixed `9bdfda16`)** notes the same first-start 0 in its `sibling_sites_checked` ("harmless while no position is registered ... noted here, not graded separately"). Its recommendation "bound the catch-up" was implemented as chunking only, with no ceiling and no head coverage (section 3c).
- **AUD-ANTIRUG-005** is about the backfill contract, window measurement and replay; it does not cover this. **AUD-TX-011** is unrelated: it matched only on ethers' `#startBlock`.
- **AUD-ANTIRUG-009** (the 7-day floor is calendar time) and **AUD-ANTIRUG-035** (the 'unprotected' streak) are adjacent, not overlapping.
- **Tests:** no test in `test/` asserts the HTTP first-start start block, or a scan from block 1 (searched for `startBlock`, `http-polling.started` and `last_seen_block` 0). `test/realpath/triage/AUD-ANTIRUG-018.test.ts:131-133` waits for the first-boot re-seed, which hides the case. The fork tests that hit it:
  - `test/fork/exitStatePersistence.fork.test.ts:66,295,796`;
  - `test/fork/deliberateBuyReplay.fork.test.ts:72,233`.

  Both use a fresh temp database and `wsProvider: null`, and call `registerAntiRugPosition` directly with no boot arm. That fits the reported `startBlock: 0` with a position registered: the poller would scan the forked mainnet from block 1 if the test lives past 2 s **(inference; not run)**.
- **Coverage verdict:** partial overlap. AUD-ANTIRUG-024 owns the root cause and its fix fixes both paths. The HTTP consequence is not graded or tested, and its sibling note describes the pre-24-19 behaviour. **Suggested disposition:** either add a sub-claim to AUD-ANTIRUG-024 and re-grade it, or register the entry drafted in Q7, related to 024.

## Q5. History

- **Origin confirmed as two commits together:**
  - `103e9535` (2026-05-24, `feat(20-01)`) added the statement with `VALUES (?, 0, ?, ?)` (`git blame src/utils/db.ts:1085-1095`).
  - `3659a323` (2026-05-24, `feat(20-03)`) put `setAntirugDryRunStarted.run` at the top of `startChainAntiRugListener`, "before WS-fallback branch" (commit message and diff). `git blame detector.ts:1087-1093` points only to it.
  - Before `3659a323`, the HTTP poller's no-row branch (`5f11ca47`, 19-04c) seeded from the head.
- **The consequence changed in Phase 24, not the defect:**
  - `9bdfda16` (24-19) chunked the scan, which turned "fails every poll" into a slow scan;
  - `cc6c050d` and `0f8c7d91` (24-24) added the boot checkpoint, one poller per chain, and the 'unprotected' streak;
  - `a11daff4` (24-31) changed the chunk-close replay mode.

  These came from `git log -L` on `detector.ts:2161-2181` and `:2210-2241`.
- **Phase 25 did not change these lines' logic.**
  - `20a90da8` ("fmt: apply Prettier", on this branch, not on main) only re-wrapped `:2164`, `:2175`, `:2212` and `:2215` (checked with `git show`).
  - `081e7eb2` (25-17 registry leaf) does not touch them.
  - The stamp and the db statement have had no commits since Phase 20.

## Q6. Verdict and severity

**Verdict: reachable only under named conditions.**
- **Always happens:** the 0 row on every chain's first anti-rug start (both paths).
- **HTTP block-1 scan conditions:** an HTTP-only chain (eth or bsc today), its first start, and a position registered before the first successful poll head read. In production that needs a run of failing poll head reads at boot that outlasts a completed buy.
- **Mitigating:**
  - the boot arms every chain before any buy path starts (`bot.ts:4619` before `:4653`, `:4766`, `:4790`);
  - live anti-rug is impossible on that start (`preflight.ts:657-666`, `:1063-1093`).
- **Reached every time** by tests that register without the boot arm.

**Suggested severity (PROTOCOL.md section 2): S2, capital_impact none.**
- It is a correctness and robustness defect: the poller's documented seed path is dead code, and a triggered scan blinds the chain's HTTP anti-rug for days while it reads 'connected'.
- Any capital effect is indirect (load on the shared RPC endpoint) and bounded, because live anti-rug cannot be on during the only start that reaches it.
- S3 is defensible if the RPC-load effect is discounted. It is not S1: no plausible condition loses an anti-rug sell.
- The related live-mode exposure (3c) should be graded separately (suggested S2 STRAND, S1 arguable).

## Q7. RED test, fix sketch, register draft

**Minimal real-path failing test (description only):** `test/realpath/triage/AUD-ANTIRUG-NEXT.test.ts`, on the realpath harness.

1. **Setup:**
   - `createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() }, overrides: { ETH_WS_URL: '' } })`;
   - assert `sc.ctx.wsProvider` is null and `chain_state` has 0 rows;
   - `limitLogRange(sc.node)` from `fixtures/AUD-ANTIRUG-018-range-limit` so every request is 10 blocks.
2. **Production-faithful order:**
   - make the anti-rug poller's head reads fail at boot with `sc.node.failNext('eth_blockNumber', { times: N })` (or `hold`), covering 2-3 poll ticks;
   - run `resumeAntiRugMonitoring([sc.ctx])`, which arms with no positions and logs `antirug.http-polling.started`;
   - while the reads fail, register a position through the real path, as `ensureArmedWithRetry` or a landed buy does: store an `lp_baseline` row, then call the real `registerAntiRugPosition`;
   - let the faults run out.
3. **Measure within a bounded window** (for example 30 ticks / 60 s of fake time), with a 95% pull at the head mined right after registration (`fixtures/AUD-EXIT-014-rug.ts`):
   - the `startBlock` of `antirug.http-polling.started`;
   - the `fromBlock` of the first `eth_getLogs` for the pair (`logQueriesFor`);
   - whether `antirug.confirm-gate.scheduled` fired for the pull;
   - the last `chain_ws_health_change` state.
4. **`knownBug` call:**
   - claim `first-start-http-poller-scans-from-genesis`;
   - correct: first query from at least the head at arm + 1, pull evaluated, health 'connected';
   - observed: start 0, first query from 1, pull not evaluated, health 'connected'.
5. **Fix signal:** a reader that treats a never-written row as no prior state reads "looks fixed".

**Fix sketch** (no fix lands in Phase 25, which is behavior-neutral; AUD-ANTIRUG-024 is already owned by Phase 29). Options A and B are mutually exclusive; option C is optional hardening on top of either.
- **A. Reader side: a never-written checkpoint is no prior state.**
  - One helper treats `last_seen_block = 0` as null, used by `persistedCheckpoint` (`detector.ts:1780-1783`), the poller seed (`:2164-2167`) and `runBackfill`'s `stored` (`:1979`).
  - Then the HTTP seed branch reads the head, the WS backfill takes its seed branch, AUD-ANTIRUG-024 is fixed, and `noteBootCheckpoint` records null.
  - Pros: no migration (the column is `NOT NULL`); one rule; matches 024's fix signal.
  - Con: 0 becomes a magic value. That is acceptable: a processed checkpoint of genesis never happens on a real chain.
  - Also fix the comment at `db.ts:1088-1089`.
- **B. Writer side: the stamp never invents a checkpoint.**
  - Stamp only after the checkpoint exists: after the poller seed or the backfill seed, through the COALESCE upsert.
  - Or move `antirug_dry_run_started` to its own table or row.
  - Pro: no magic value.
  - Cons: a migration (the table route), or the 7-day floor starts only after a successful head read or WS connect. That is stricter, and it touches AUD-ANTIRUG-009's floor semantics.
- **C. Defense in depth, either option:**
  - floor the poller's catch-up start at the earliest registered position's `baseline.snapshotBlock` minus a small margin, since no log before every position's baseline can matter to them;
  - set health 'connected' only once the poller has reached the head it read.
  - The related 3c exposure (head coverage during catch-up, or a `maxBackfillBlocks`-style ceiling matching the WS backfill and D-179) is a separate decision.

**Next free ID:** the highest registered file is `AUD-ANTIRUG-040`, so the next free number is **041**. But `.planning/phases/24-capital-safety-fixes/24-31-PLAN.md:591-617` pre-assigned AUD-ANTIRUG-041 to 044 to WR-83, WR-84, WR-86 and WR-87. Those were deferred to Phase 29 unregistered (D-669, `24-REVIEW-DISPOSITION.md:1017`). To avoid a collision, use **045**, or confirm with the register owner that 041 is free.

**Draft register entry** (field set copied from AUD-ANTIRUG-024, minus `triage`, which is added at confirmation; `found_phase` is omitted because PROTOCOL.md section 3 allows it only for Phase 24 registrations):

```json
{
  "kind": "finding",
  "area": "src",
  "slice": "ANTIRUG",
  "duplicate_of": null,
  "related": [
    "AUD-ANTIRUG-024",
    "AUD-ANTIRUG-018",
    "AUD-ANTIRUG-035",
    "AUD-ANTIRUG-009"
  ],
  "tags": [
    "http-fallback",
    "phase-25"
  ],
  "escalation_ref": null,
  "od_ref": null,
  "reported_by": [
    "claude (read-only verification during the Phase 25 pause at 25-26)"
  ],
  "found_date": "2026-12-10",
  "audited_sha": "3f3391dcf147520507b9b3c1c8c96a166aa607fa",
  "rc": [],
  "research_suggested_severity": null,
  "origin": "independent",
  "id": "AUD-ANTIRUG-NEXT",
  "title": "On a chain's first anti-rug start without a WebSocket URL, the HTTP poller seeds its block from the dry-run stamp's last_seen_block 0, so a position registered before the first poll tick has read the head makes the poller read eth_getLogs from block 1 to the head in backfillCapBlocks chunks (about 2.7M requests over days on ETH) while the chain reads connected",
  "severity": "S2",
  "capital_impact": "none",
  "classes": [
    "C10"
  ],
  "files": [
    "src/anti-rug/detector.ts",
    "src/utils/db.ts",
    "src/utils/logRange.ts",
    "src/bot.ts"
  ],
  "evidence": [
    {
      "type": "code",
      "ref": "src/anti-rug/detector.ts:1092-1093@3f3391dcf147520507b9b3c1c8c96a166aa607fa",
      "note": "startChainAntiRugListener runs setAntirugDryRunStarted on every call, in every mode, before the WS/HTTP split (:1095-1108)"
    },
    {
      "type": "code",
      "ref": "src/utils/db.ts:1090-1095@3f3391dcf147520507b9b3c1c8c96a166aa607fa",
      "note": "INSERT INTO chain_state ... VALUES (?, 0, ?, ?): with no row it creates last_seen_block 0; the :1088-1089 comment assumes a later overwrite that the poller never makes first"
    },
    {
      "type": "code",
      "ref": "src/anti-rug/detector.ts:2164-2175@3f3391dcf147520507b9b3c1c8c96a166aa607fa",
      "note": "the poller seeds lastBlock from the row when one exists; its head-seed branch (:2173-2175) needs no row, which the stamp of the same call has already ruled out"
    },
    {
      "type": "code",
      "ref": "src/anti-rug/detector.ts:2201-2222@3f3391dcf147520507b9b3c1c8c96a166aa607fa",
      "note": "the positions are read after the head read; with none the tick re-seeds to the head (:2212-2216), with one the tick reads chunkRanges(lastBlock + 1, head, backfillCapBlocks) in one sequential loop with no per-tick bound"
    },
    {
      "type": "code",
      "ref": "src/anti-rug/detector.ts:2203-2209@3f3391dcf147520507b9b3c1c8c96a166aa607fa",
      "note": "httpPollCompleted is set at the first head read, before any scan, so antiRugHealth (:1219-1223) reads connected during the whole scan unless 3 polls in a row fail"
    },
    {
      "type": "code",
      "ref": "src/anti-rug/detector.ts:2259-2267@3f3391dcf147520507b9b3c1c8c96a166aa607fa",
      "note": "the only trace is the info log antirug.http-polling.started with startBlock 0"
    },
    {
      "type": "code",
      "ref": "src/utils/logRange.ts:31-45@3f3391dcf147520507b9b3c1c8c96a166aa607fa",
      "note": "chunkRanges builds the whole chunk array up front: about 2.7M tuples from block 1 on ETH at cap 10 (chainRegistry.ts:269)"
    },
    {
      "type": "code",
      "ref": "src/bot.ts:4619@3f3391dcf147520507b9b3c1c8c96a166aa607fa",
      "note": "boot arms every enabled chain (resumeAntiRugMonitoring, :6600-6617) before the DEX listeners (:4653-4659), the Telegram listener (:4766) and the deliberate buy (:4790), so in production the window is the first poll's head read (2 s, :148) extended only by failing head reads"
    },
    {
      "type": "code",
      "ref": "src/preflight.ts:657-666@3f3391dcf147520507b9b3c1c8c96a166aa607fa",
      "note": "live anti-rug is refused when no dry-run stamp exists (and below 7 days, :671-687); preflight exits on any failure (:1063-1093), so the only start that reaches this runs anti-rug in dry-run"
    }
  ],
  "sibling_sites_checked": "Every writer of chain_state in src: db.ts setAntirugDryRunStarted (:1090-1095) and upsertChainState (:1041-1047) via detector.ts writeCheckpoint (:1791-1793), the backfill seed, no-gap, gap, no-positions and chunk writes (:2013, :2023, :2050, :2058, :2080) and the poller writes (:2175, :2215, :2240); no migration seeds rows (dbSchema.ts:155-159, :194-197). Every reader of last_seen_block: persistedCheckpoint (:1780-1783), runBackfill (:1979, WS path: AUD-ANTIRUG-024's false GAP DETECTED), the poller seed (:2164-2167) and noteBootCheckpoint (:1786-1789; a first start records 0, used only by a later resume arm, bot.ts:6425-6458, which needs the first arm to throw). HTTP fallback occurs only without a WebSocket URL: ctx.wsProvider is owner.current (chainRegistry.ts:1023-1025), non-null from create to destroy (provider.ts:306-318, :600-605, :410-421). Chains: eth and bsc can run HTTP-only (config.ts:43,45; chainRegistry.ts:886-921); base and arb are refused at boot (bot.ts:4309-4321, :4367, D-258). Tests: AUD-ANTIRUG-024's test covers only a WS chain (test/realpath/triage/AUD-ANTIRUG-024.test.ts:46); AUD-ANTIRUG-018's test waits for the first-boot re-seed (:131-133); fork tests that register directly on a fresh temp database with wsProvider null reach the scan (test/fork/exitStatePersistence.fork.test.ts:295,796; test/fork/deliberateBuyReplay.fork.test.ts:233).",
  "status": "candidate",
  "severity_rationale": "S2, capital_impact none, suggested by the read-only verification. Effect when reached: the chain's HTTP anti-rug reads from block 1 for days on ETH (about 2.66M sequential 10-block eth_getLogs; hours on BSC) with no coverage of new blocks and the chain reading connected, dry-run detection blind for that time, and a request volume on the chain's one HTTP provider that the buy, exit and exit-monitor reads share (rate or quota exhaustion is an inference, not measured). Condition: a chain without a WebSocket URL (eth or bsc today), its first anti-rug start on this database, and a position registered before the poller's first successful head read; the boot arms every chain before any buy path, so this needs failing head reads at boot that outlast a completed buy. Bounded: live anti-rug cannot be on during that start (preflight 7-day gate), so no anti-rug sell is lost; the 5 s exit monitor runs. S3 would be defensible if the RPC-load effect is discounted. Same root cause as AUD-ANTIRUG-024 (S3, WS path); folding this in as a 024 sub-claim with a re-grade is an alternative.",
  "traces": [
    {
      "scenario": "Fresh database, ETH without ETH_WS_URL, boot-time head reads failing while a buy lands",
      "steps": [
        "resumeAntiRugMonitoring arms eth with no positions: startChainAntiRugListener stamps the row (eth, 0, now, now) (detector.ts:1093, db.ts:1090-1095), then startHttpPollingAntiRug seeds lastBlock 0 from it and logs startBlock 0 (:2164-2167, :2259-2267).",
        "Each poll tick's getBlockNumber fails (:2201), so the no-positions re-seed (:2212-2216) never runs; three failures read unprotected with one alert (:2277-2302).",
        "The DEX listeners start (bot.ts:4653-4659); a buy lands and registerAntiRugPosition registers it and refreshes the running poller (detector.ts:1027, :2147-2158).",
        "The next head read succeeds: addresses is non-empty, so the tick loops chunkRanges(1, head, 10) (:2221), advancing lastBlock and the checkpoint per chunk (:2235-2240); the first good poll ends the unprotected streak and health reads connected (:1219-1223)."
      ],
      "outcome": "About 2.66M sequential eth_getLogs over days before the poller reaches the head; a rug log at the head of the new position is read only then; anti-rug is in dry-run on this start, so nothing would have been sold; the exit monitor runs."
    }
  ],
  "recommendation": "Fix with AUD-ANTIRUG-024 (owner Phase 29): one helper treats a never-written checkpoint (last_seen_block 0) as no prior state for persistedCheckpoint, the poller seed and runBackfill (so the HTTP poller seeds from the head and the WS backfill takes its seed branch), or the stamp never creates a checkpoint (stamp after the seed, or a separate store for antirug_dry_run_started). Defense in depth: floor the poller's catch-up start at the earliest registered position's baseline snapshotBlock minus a small margin, and report the HTTP fallback connected only once a poll reached the head it read. Add a real-path RED test on an HTTP-only chain (failing boot head reads, a registration meanwhile, first query fromBlock and a pull at the head measured). Correct the db.ts:1088-1089 comment.",
  "owner_phase": "29"
}
```

## Not determined

- Whether the operator's real `.env` sets `ETH_WS_URL` or `BSC_WS_URL`. It was not read, by rule, and AUD-ANTIRUG-018 records that the operator does not know.
- Real per-request `eth_getLogs` latency and the provider's throughput and quota limits. Chain head heights are estimates. The section 3b timings are therefore orders of magnitude.
- How fast the earliest possible buy registers after boot, which bounds the race window in practice. Not measured.
- Whether `evaluateV2Signals`/`evaluateV3Signals` can return an unsafe verdict for pre-buy history replayed during a block-1 scan. The signal functions were not fully read. The normal path already replays a few pre-registration blocks.
- Whether the fork tests that register on a fresh database actually ran a block-1 scan against the fork node and its upstream RPC, and what it cost them. No tests were run.
- The memory and event-loop cost of `chunkRanges` building about 2.7M tuples. Estimated, not measured.
- Whether the AUD-ANTIRUG-041 to 044 pre-assignments in the 24-31 plan should be honoured. This decides the free ID.
