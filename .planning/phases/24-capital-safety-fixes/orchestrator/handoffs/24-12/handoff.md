# 24-12 running hand-off (executor 1)

Plan head before: 4634e75fd08a6731db882b47b4f14f4e28b91e73 (ledger: .git/gsd-plan-head-before-24-12)
Start: 2026-11-17T12:13:42Z

## Done
- Task 1 AUD-TX-007: fix a57e082 (behavior; NOTE: commit lacks the Co-Authored-By/Claude-Session
  lines; amending is not sanctioned, record in SUMMARY Issues), proof 5e0ad34 (PROOF VALID
  provedAt a57e082). Flip gate --since 4634e75: FLIPS OK named=AUD-TX-007 (run vpu-20261117T124901-8936-603dc7).
  Full realpath before commit: 120 files 618/618. Unit+integration 158 files 1434/1434.
  Mutation REDs (mut-t1.log): T1-M1 failed-read-falls-back, T1-M2 ignores-legacy-type,
  T1-M3 no-basefee-falls-back-to-gasPrice: each RED on its own case, file restored sha-equal.

- Task 2 AUD-TX-027: RED 7f30bae (test), confirmed d3c7f30 (docs), fix c48b7aa, proof 6efa64c
  (PROOF VALID provedAt c48b7aa, 3 claims). Flip gate --since 5e0ad34: FLIPS OK named=AUD-TX-027
  (vpu-20261117T131917-8624-11fe22). Mutation T2-M1 public-leg-not-capped RED (mut-t2.log).
  Reserve trio in riskAndFees now drives a base-fee RISE (gate 10 gwei, hold builder's
  eth_estimateGas for router swap, mine 40 gwei, release) with estimate 250k; AUD-TX-007 claim 2
  uses the same rise (gate 10, strategy 20, estimate 250k).

- Task 3 AUD-TX-021: RED c64087a, confirmed bb8aa41, harness capability a8fa33f (test: Base node
  answers GasPriceOracle getL1Fee with BASE_SCENARIO_L1_FEE 1e12; world.ts exports BASE_L1_FEE_ORACLE,
  BASE_SCENARIO_L1_FEE), fix 09b8f9f, proof df614e2 (PROOF VALID provedAt 09b8f9f).
  Flip gate --since 6efa64c: FLIPS OK named=AUD-TX-021 (vpu-20261117T232235-7240-8859ad).
  Mutation T3-M1 failed-L1-read-counts-0 RED (mut-t3.log). DECISION: reserve counts the sell tip
  ceiling (plan Task 3), reversing 21.2 Finding A; L1 fee buffered x1.5. Base magnitude note for
  operator: 500k x 25 gwei = 0.0125 ETH reserve on Base (Base snipe 0.005).

- Task 4 AUD-TX-010: RED 5f9e28a, confirmed f9e8723, fix 52241b8, proof a893add (PROOF VALID
  provedAt 52241b8). Flip gate --since df614e2: FLIPS OK named=AUD-TX-010 (vpu-20261117T234710-13068-f8dfa6).
  Full realpath before commit: 123 files 629/629; unit+integration 158 files 1435/1435 (after Test 3b fix).
  Mutation T4-M1 antirug-sell-treated-as-buy RED (mut-t4.log). red-proof-conversions --group reason
  all RED-OK after the PRIV_LINE find update (MANIFEST-OK rows 36).
  Design: BroadcastHandle.leg 'buy'|'sell'|'antirug-sell' is the FEE leg; new
  BroadcastHandle.sellEscalation (set only by escalatePrivateSell) carries the AUD-EXIT-014 rules
  that used to key on leg==='sell'. escalatePrivateSell(..., upgradeRequested, leg='sell');
  submitPrivateSell(..., upgrade, leg='sell'); caller passes reason==='anti-rug'?'antirug-sell':'sell';
  upgraded routine exit -> 'antirug-sell'. Partial sell handle {onFinality, leg:'sell'}.
  buildReconcileConfig: isSellLeg => sell ceiling + reserveSellGas false. Ceiling-hit text names
  MEV_BUY_/MEV_SELL_MAX_PRIORITY_FEE_GWEI, or the affordability bound; log fields leg, boundBy.
  Dead shared key deleted everywhere (grep prints nothing; do NOT reintroduce its name under test/).

- Task 5 AUD-TX-019: RED 01029e6, confirmed 9d040a3, fix 5eb04cf, proof c762571 (PROOF VALID
  provedAt 5eb04cf). Flip gate --since a893add: FLIPS OK named=AUD-TX-019 (vpu-20261118T001524-17808-09b9b4).
  Before commit: unit+integration 159 files 1440/1440 after fixture updates; realpath full run had only
  env-matrix failures (baseline missing the 8 new keys), re-recorded (2 passes of update-recordings on
  test/realpath/env/envMatrix.test.ts: 1st writes _baseline.json, 2nd writes per-key files) -> 125/125;
  AUD-TX-019 + envMatrix 129/129. Mutations (mut-t5.log, mut-t5-m1b.log) all RED, restored sha-equal:
  T5-M1 rule never refuses, T5-M2 rule strict (>), T5-M3 maxFee not clamped, T5-M4 public sends skip
  refusal, T5-M5 shipped default pair below 1.125x. The boot cases' RED run for the SUMMARY = T5-M1/M2.
  DECISION D-67 (record in SUMMARY + STATE): the ceiling CLAMPS every fee field (maxFeePerGas, tip <= it,
  legacy gasPrice) and REFUSES only when the base fee (legacy gas price) alone is above the ceiling. The
  literal "refuse when 2 x base + tip > ceiling" would refuse sends far below the ceiling and makes the
  plan's own claim 2 (anti-rug sent at base 200 under 300) impossible.
  DECISION (SUMMARY deviation, Rule 2): the two wallet-signed public sends (exitEngine public fallback
  sell, bot.ts deliberate public buy) also get the ceiling via publicFeeOverrides, outside the task's
  file list; approvals left for 24-16 (D-31). Flashbots legacy gasPrice clamped and falls back to the
  market gas price (AUD-TX-030 / Task 8 replaces that price).
  Defaults (operator note for SUMMARY): ETH 100/300, BSC 20/60, BASE 5/15, ARB 5/15 gwei (3x ratio; confirm
  non-ETH before enabling). Design: ChainConfig.gas.maxGasPriceWei / antiRugMaxGasPriceWei (registry,
  GasTemplate = Omit for templates); StrategyChainConfig.gas carries both; FeeLeg type in types.ts;
  reconciliation.ts: GasPriceCeilingError, gasPriceCeiling(chain, leg) (throws if unset: fail closed),
  enforceGasPriceCeiling (op mev.fee.total-ceiling, alert), capFeeToCeiling, publicFeeOverrides;
  envNumber.ts: gweiTextToWei, weiToGweiText, readChainGweiWei, CROSS_KEY_RULES (check(env, prefix);
  NOTE deviation: plan wrote check(env), prefix is needed to evaluate per prefix), crossKeyProblems
  (for 24-14 collectEnvProblems). Test helper: STRATEGY_CHAIN has shipped ceilings;
  NON_BINDING_GAS_CEILINGS / nonBinding(chain) for fixtures whose mock fees are ETH-sized on base/bsc/arb.
  New unit file test/unit/mevStrategies/gasPriceCeiling.test.ts.

## Design facts later tasks rely on
- latestFeeMarket(ctx,{alert,logSink}) in reconciliation.ts; FeeMarket union; feeMarketBaseWei;
  FeeMarketUnavailableError(op). Strategies take StrategyChainConfig {name, gas:{type,maxGasLimit}}
  (types.ts) via constructor; createMevStrategy passes chain. Test helper test/helpers/strategyChain.ts.
- Submitted maxFeePerGas = 2 x real base + clamped priority (unchanged numbers).
- Entry gate readEntryFees: base real; maxBuyFee = 2 x base + market priority (legacy gasPrice).
- Every buy-path recording shifts `at` by +10..20 ms per extra RPC read: re-record in the fix commit;
  recdiff.cjs classifies time-only vs other lines.
- Edit scripts: write with Write tool into scratchpad, run with node; lib.cjs edit() is CRLF-safe.
  Never bash heredoc with backticks.

## Next
- Task 6 AUD-TX-016 (task base T6 c762571 in bases.txt). Then Tasks 7-12, the end gate wave-gate.sh A,
  SUMMARY, STATE/ROADMAP commit (see prompt-24-12.md). Every new per-chain env key needs the 2-pass env
  matrix re-record (see Task 5). Tests that build a ChainConfig/strategy chain by hand need the ceilings.
- SUMMARY Issues list so far: a57e082 lacks the Co-Authored-By/Claude-Session lines (not amendable).
- Decision numbers used: D-67 (Task 5 clamp). Next free: D-68.
