# Phase 19 — Anti-Rug Fork Test Fixtures

Pinned-block real-mainnet rug-pull fixtures consumed by
`test/fork/antiRugDetector.fork.test.ts` (created in plan 19-07, Phase 19
Wave 6). Each JSON file pins one historical rug-pull to a specific
mainnet block at which the LP-removal event was emitted. The fork-test
suite spins up a Hardhat mainnet fork at `forkBlockNumber` (one block
before `lpRemovalBlock`), injects a synthetic bot position on the
pair/pool via a faked `lp_baseline` snapshot, advances the chain to
replay `lpRemovalBlock`, and asserts `evaluateRugSignals` returns the
expected `RugEvaluation` verdict + the three expected signal trips.

This directory parallels `test/fork/fixtures/honeypots/` (Phase 18,
D-FIXTURE). The contrived `test/fixtures/contracts/RugPull.sol`
5-mode fixture is the controlled-repeatable half — together they catch
both real-world idiosyncrasies AND every deterministic verdict branch.

---

## JSON Schema

The rug fixture schema **extends** the Phase 18 honeypots schema with
rug-specific fields (`pairAddress`, `lpAddBlock`, `lpRemovalBlock`,
`lpRemovalTxHash`, `destinationOnBurn`, `expectedSignals`). V3-only
fields (`poolAddress`, `quoterAddress`, `nonfungiblePositionManager`,
`destinationOnCollect`) are populated when `dexType === "v3"` and
null/omitted for V2.

```json
{
  "slug": "eth-v2-horse",
  "chain": "eth",
  "dexType": "v2" | "v3",
  "tokenAddress": "0x...",
  "tokenSymbol": "HORSE",
  "pairAddress": "0x...",           // V2 only
  "poolAddress": "0x...",           // V3 only
  "routerAddress": "0x...",         // V2 only
  "swapRouterAddress": "0x...",     // V3 only
  "quoterAddress": "0x...",         // V3 only
  "nonfungiblePositionManager": "0x...",  // V3 only
  "feeTier": 3000,                  // V3 only
  "lpAddBlock": 18401564,
  "lpRemovalBlock": 18401609,
  "lpRemovalTxHash": "0xed945fa...",
  "removalTxHash": "0x...",         // V3 alias of lpRemovalTxHash
  "forkBlockNumber": 18401608,
  "destinationOnBurn": "0x...",
  "destinationOnCollect": "0x...",  // V3 only
  "expectedVerdict": "unsafe",
  "expectedSignals": {
    "lpRemovedPct": ">99",
    "allowlistHit": "unsafe",
    "v2ReservePctBelow": ">99",     // V2 only
    "sellSimSlippagePct": ">50"     // V3 only
  },
  "bugPattern": "lp-removal-no-allowlist",
  "discoveredVia": "medium-article" | "honeypot.is" | "dex-screener" | "etherscan",
  "discoveredOn": "2026-05-23",
  "notes": "..."
}
```

| Field                          | Type             | Required          | Description                                                                                                                                       |
| ------------------------------ | ---------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `slug`                         | string           | yes               | Filename-safe slug, e.g. `eth-v2-horse`. Matches filename minus `.json`.                                                                          |
| `chain`                        | string           | yes               | Chain slug — `eth`, `bsc`, `base`, `arb`. Matches `chainRegistry.ts` keys.                                                                        |
| `dexType`                      | string           | yes               | `v2` or `v3`. Discriminator that selects the detector path under test.                                                                            |
| `tokenAddress`                 | string \| null   | yes (may be null) | Rug-pull ERC20 token address. `null` ⇒ Wave-1 follow-up task open.                                                                                |
| `tokenSymbol`                  | string           | optional          | Human-readable symbol for log narration.                                                                                                          |
| `pairAddress`                  | string           | V2 only           | V2 pair contract address. The detector subscribes by this address.                                                                                |
| `poolAddress`                  | string \| null   | V3 only           | V3 pool contract address. Null when token + feeTier is the discovery path.                                                                        |
| `routerAddress`                | string           | V2 only           | V2 router (Uniswap V2 mainnet: `0x7a25…488D`).                                                                                                    |
| `swapRouterAddress`            | string           | V3 only           | V3 SwapRouter02 (ETH: `0x68b3…Fc45`).                                                                                                             |
| `quoterAddress`                | string           | V3 only           | V3 QuoterV2 (ETH: `0x61fF…B21e`). Consumed by signal-3 sell-sim.                                                                                  |
| `nonfungiblePositionManager`   | string           | V3 only           | V3 NPM contract (ETH: `0xC364…FE88`). Informational; not consumed by detector.                                                                    |
| `feeTier`                      | number           | V3 only           | 500 / 3000 / 10000.                                                                                                                               |
| `lpAddBlock`                   | number \| null   | optional          | Block at which liquidity was added (pre-rug baseline anchor).                                                                                     |
| `lpRemovalBlock`               | number \| null   | yes (may be null) | The fixture target — block at which the LP-removal event fires. `null` ⇒ Wave-1 backfill.                                                         |
| `lpRemovalTxHash`              | string \| null   | optional          | Etherscan-linkable tx hash. V3 fixtures may alias this as `removalTxHash`.                                                                        |
| `forkBlockNumber`              | number \| null   | yes (may be null) | Pre-rug fork pin (typically `lpRemovalBlock - 1`). `null` ⇒ block-pin pending.                                                                    |
| `destinationOnBurn`            | string \| null   | optional          | Address that received the burn (V2 Burn `to` / V3 Burn `owner`).                                                                                  |
| `destinationOnCollect`         | string \| null   | V3 only           | V3 Pool.Collect `recipient` field (owner-only check per D-V3-ALLOWLIST).                                                                          |
| `expectedVerdict`              | string           | yes               | Always `"unsafe"` for fixtures in this directory.                                                                                                 |
| `expectedSignals.lpRemovedPct` | string \| number | yes               | Expected signal-1 trip magnitude. String like `">99"` allows tolerance; number is exact.                                                          |
| `expectedSignals.allowlistHit` | string           | yes               | Expected signal-2 verdict (`"unsafe"` = NOT allowlisted; `"safe"` = allowlisted; `"unknown"` = no destination resolvable).                        |
| `expectedSignals.v2ReservePctBelow` | string \| number | V2 only      | Expected signal-3 trip (reserves below threshold %).                                                                                              |
| `expectedSignals.sellSimSlippagePct` | string \| number | V3 only    | Expected signal-3 trip (QuoterV2 sell-sim slippage %).                                                                                            |
| `bugPattern`                   | string           | yes               | `lp-removal-no-allowlist` (V2) \| `v2-transfer-to-dead` \| `v3-decrease-liquidity-then-collect` \| `v3-decrease-liquidity-no-collect`.            |
| `discoveredVia`                | string \| null   | yes (may be null) | `medium-article` \| `honeypot.is` \| `dex-screener` \| `etherscan` \| `tg-research`. Provenance source.                                            |
| `discoveredOn`                 | string \| null   | optional          | ISO date the fixture was added.                                                                                                                   |
| `notes`                        | string           | optional          | Free-form context: original source link, observed behavior, block-pin caveats, operator-backfill instructions.                                    |

---

## V2 Fixtures

### `eth-v2-horse.json` — HORSE token V2 rug (PRIMARY V2 fixture)

| Property | Value |
|----------|-------|
| Token | HORSE `0x88ee6CEBfeFe54A33504e7256aDFa5846aD22405` (resolved on-chain, Phase 24) |
| Pair address | `0x77A838d43Aa717b5C0eEd82E3A3078560e9429b3` |
| LP-add block | 18401564 |
| **LP-removal block** | **18401609** |
| LP-removal tx | `0xed945fa47225956c7dfdd7ec29fb4201f7a914bbdad2f81a7903f4726ebf3952` |
| Fork pin | 18401608 (one block before removal) |
| Pool lifespan | <10 minutes (100% rug shortly after LP add) |
| Source | [19-RESEARCH.md §4.1 candidate A](../../../.planning/phases/19-anti-rug-runtime-monitoring/19-RESEARCH.md) — Medium article citation |

**Use:** the fork test loads this JSON, fork-pins to `forkBlockNumber`,
injects a synthetic bot position via a faked `lp_baseline` snapshot on
the pair, advances the chain to replay `lpRemovalBlock`, asserts
`evaluateRugSignals` returns
`verdict='unsafe'` + `signals: { lpRemovedPct: >99, allowlistHit: 'unsafe', v2ReservePctBelow: >99 }`.

**Phase 24 (plan 24-04):** `tokenAddress` (`0x88ee6CEBfeFe54A33504e7256aDFa5846aD22405`) and
`destinationOnBurn` (`0xDE18179809dfe4FD50Bc550daF125296dB33b03A`) are now filled, resolved
on-chain by `scripts/fork-capture.ts v2-fixture` at block 18401608 from the operator's read-only
capture, so no replay resolves a pin at run time (the Phase 24 fork checks validate them with
`validateForkFixture` first). They were originally shipped `null` and resolved from
`provider.getTransactionReceipt(lpRemovalTxHash)`, the same values the capture read:
- The Burn event payload's `to` topic (topic[2]) decodes to the scammer
  destination (expected suffix `…33b03A`).
- The pair contract's `token0()` / `token1()` view functions identify
  the HORSE token (whichever side is not WETH
  `0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2`).

This run-time-resolution pattern is the most reproducible path
(no external API key or browser session required) and matches the Phase
18 D-FIXTURE null-block-pin precedent. See the fixture's `notes` field
for the alternative resolution paths (Etherscan-via-browser, Etherscan
API) per Plan 19-07 PLAN Step 2.

---

## V3 Fixtures

### `eth-v3-CANDIDATE.json` — V3 rug fixture SKELETON (Wave-1 backfill)

V3 rug fixtures are **significantly harder to source** than V2 — V3 rugs
are less common in the wild, V3 "rug" patterns are slow-rug (multi-tx
`decreaseLiquidity` + `collect`), and public databases focus on V2.

This file ships as a **schema skeleton** with the canonical V3
contracts pre-populated (SwapRouter02, QuoterV2, NonfungiblePositionManager)
but `tokenAddress: null`, `poolAddress: null`, `lpRemovalBlock: null`,
`forkBlockNumber: null` — pending Wave-1 follow-up during the 7-day
dry-run window.

The contrived `RugPull.sol` V3 modes (3 = v3-burn-collect; 4 = v3-burn-only)
cover the V3 detector branches in `test/fork/antiRugDetector.fork.test.ts`
while the real fixture is being resolved — same fallback pattern as
Phase 18.

### Captured V3 rugs (Phase 24, plan 24-04, D-55)

Three real Uniswap V3 liquidity-removal rugs on Ethereum mainnet, found by the read-only
`scripts/fork-capture.ts` V3 Burn scan of blocks 25900000..25950400 and each verified with
`v3-rug --tx` (100 % of the pool's in-range liquidity removed within 35 blocks of the first Mint,
position owner not in the ETH V3 locker allowlist). `destinationOnBurn` and `destinationOnCollect`
are the NonfungiblePositionManager in all three: a manager-held position burns with the manager
as owner, and the pool Collect paid the manager. The OD-14 replay and the D-42 count in
`test/fork/phase24/` read every `eth-v3-*.json` here except this template.

| Fixture | Token | Pool | Fee | Removal block | Fork pin |
|---------|-------|------|-----|---------------|----------|
| `eth-v3-kek.json` | KEK `0x7777717b75815Db52cd382A3cb46D8af0930f0CD` | `0xD2667B9eDd196D58c9B0CCF3C612ae82c292b4b9` | 10000 | 25902450 | 25902449 |
| `eth-v3-agi.json` | AGI `0x5b3eBe84f52Ac0D2Cc531246F09cd156560115b5` | `0x90eCC41CA6e4e1c6B2863968295cD800BD62d729` | 10000 | 25905049 | 25905048 |
| `eth-v3-decist.json` | DECIST `0x69Ad632AB1C81E1563e9Fe1Ada2Dabf971aa54B8` | `0x2a62F1dBaf6D841320458e3e069c0ee4eF1C7958` | 10000 | 25905451 | 25905450 |

### Wave-1 V3 Backfill Tracker

| Slug | `tokenAddress` resolved | `poolAddress` resolved | `forkBlockNumber` pinned | Owner | Status |
|------|-------------------------|-------------------------|---------------------------|--------|--------|
| `eth-v3-CANDIDATE` | n/a | n/a | n/a | @jackcutrara | Kept as the null template; superseded by the three captured fixtures above (Phase 24) |
| `eth-v3-kek` | ✅ | ✅ | ✅ 25902449 | @jackcutrara | Captured (Phase 24, 24-04) |
| `eth-v3-agi` | ✅ | ✅ | ✅ 25905048 | @jackcutrara | Captured (Phase 24, 24-04) |
| `eth-v3-decist` | ✅ | ✅ | ✅ 25905450 | @jackcutrara | Captured (Phase 24, 24-04) |

Once a fixture's data is resolved live, edit the JSON file in-place — set
`tokenAddress`, `poolAddress`, `lpAddBlock`, `lpRemovalBlock`,
`removalTxHash`, `forkBlockNumber`, `destinationOnBurn`,
`destinationOnCollect`, `discoveredVia`, `discoveredOn` to the resolved
values, and update the row above to `✅` per field with the resolved
value or commit hash. Commit message convention:
`chore(19-07): resolve V3 rug fixture block-pin for {fixture-filename}`.

---

## How to Add a New Fixture

1. **Source discovery.** Use one of:
   - **V2:** browse rug-tracking medium posts / honeypot.is rug feed /
     DEX Screener "graveyard" filter (pools with `liquidity < $1000` created
     from a one-time Mint and now-zeroed liquidity).
   - **V3:** honeypot.is V3 API (`/api/v2/ethereum?filter=v3` per
     19-RESEARCH.md §4.2) / DEX Screener V3 graveyard / TG research channels.
2. **Block-pin selection.** Find the LP-removal block (`lpRemovalBlock`).
   The `forkBlockNumber` MUST be `lpRemovalBlock - 1` so the fork
   replays the removal txn as the next block. Caveat: a pre-rug pool
   with extremely low liquidity at the pin block will produce
   `INSUFFICIENT_LIQUIDITY`-style noise instead of cleanly exercising
   the multi-signal AND chain — verify the pool has meaningful reserves
   at `forkBlockNumber` before pinning.
3. **Destination identification.** At `lpRemovalBlock`, the LP-removal
   tx's `Burn` event payload's `to` topic (V2) or `owner` topic (V3)
   reveals the destination. Use `cast logs --rpc-url <alchemy>` or
   spin up a local fork via `hardhat node --fork` and call
   `provider.getTransactionReceipt(lpRemovalTxHash)` to extract.
4. **expectedSignals pre-population.** Run the detector against the
   fork once to capture the actual `lpRemovedPct`, `v2ReservePctBelow`,
   and `sellSimSlippagePct` numbers, then encode them as `">N"` strings
   (preserving tolerance) or exact numbers in the fixture.
5. **Schema.** Create a new JSON file in this directory matching the
   schema above. Run the JSON parse check
   (`node -e "JSON.parse(require('fs').readFileSync('PATH','utf8'))"`).
6. **Test wiring.** After plan 19-07 lands, add a matching `it(...)`
   block (or extend the existing `describe.each(...)` table) in
   `test/fork/antiRugDetector.fork.test.ts`. **Removal note:** deleting
   a fixture JSON file MUST be paired with removing its test entry,
   otherwise the test suite will fail to start.

---

## Outstanding Block-Pin Verification

Per Phase 18 precedent (D-FIXTURE null-block-pin tracking), every
fixture with a `null` block-pin or address field has a Wave-1
follow-up entry below. Fork-test wiring in plan 19-07 skips
null-block fixtures gracefully via the contrived `RugPull.sol` V3
mode fallback (`describe.each([0, 1, 2, 3, 4])`) so the suite is not
blocked on these resolutions.

| Fixture | Field(s) Pending | Wave-1 Follow-up Task | Owner | Next Step |
|---------|------------------|------------------------|--------|-----------|
| `eth-v2-horse.json` | none | Resolved in Phase 24 (plan 24-04): `tokenAddress` and `destinationOnBurn` filled from the operator's read-only capture (`scripts/fork-capture.ts v2-fixture`, block 18401608) | @jackcutrara | Done |
| `eth-v3-CANDIDATE.json` | none (template) | Superseded in Phase 24 (plan 24-04, D-55) by `eth-v3-kek.json`, `eth-v3-agi.json`, `eth-v3-decist.json`; the template stays null on purpose | @jackcutrara | Done |

---

## Taxed-token fixtures (Phase 24, D-34)

`test/fork/fixtures/taxed/eth-v2-taxed-candidates.json` (`[{ token, pair, block }]`, four
fee-on-transfer tokens with a WETH V2 pair holding at least 2 WETH at the block) and
`test/fork/fixtures/taxed/eth-v3-taxed-candidates.json` (`[{ token, pool, fee, block }]`, one WETH
V3 pool) come from the same capture (`taxed-v2` and its V3 lookup); `test/fork/phase24/d34-taxed-token.fork.test.ts`
reads both. Public source pages for the candidates stay only in `test/fork/fixtures/capture-candidates.json`.

---

## See Also

- `test/fixtures/contracts/RugPull.sol` — contrived 5-mode rug-pull
  fixture (D-LIST-FIXTURE controlled half).
- `test/fork/fixtures/honeypots/README.md` — Phase 18 sibling schema doc;
  the rugs schema extends it.
- `.planning/phases/19-anti-rug-runtime-monitoring/19-RESEARCH.md` §4
  "Real-Mainnet Historical Rug Fixtures" — candidate sources + V3
  discovery paths.
- `.planning/phases/19-anti-rug-runtime-monitoring/19-PATTERNS.md`
  §"test/fork/fixtures/rugs/README.md" — schema reference.
- `src/chainRegistry.ts` (ETH) — canonical router / quoter / NPM
  addresses used in fixtures.
- `src/anti-rug/detector.ts` — `evaluateRugSignals` evaluator the fork
  tests assert against.
