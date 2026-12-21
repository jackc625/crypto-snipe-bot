// src/preflight.ts
// Phase 20 / Plan 20-02 / OPS-LIVE-01..07 — startup-time fail-fast checks.
//
// Owns every startup-time check that must pass before chain-context creation
// in startMultiChainBot (Plan 20-04 wires the call). Two-shape API:
//
//   - preflight(registry)        FATAL exit on any failure (used by bot.ts boot)
//   - preflightDryRun(registry)  returns PreflightResult[] (used by Plan 20-05
//                                scripts/preflight.ts CLI so it can format
//                                output + decide its own exit code)
//
// Exports:
//   - PreflightResult              shape returned by every check
//   - preflight(registry)          collect-all-then-exit FATAL flow
//   - preflightDryRun(registry)    returns PreflightResult[] WITHOUT exit
//   - checkWalletBalance(chain)    per-chain D-BALANCE-FLOOR check
//                                  (EXPORTED so Plan 20-04 mid-run setInterval
//                                  can re-use it without code duplication —
//                                  W4 fix)
//   - checkRpcChainId(chain)       per-chain chainId match (replaces inline
//                                  check at bot.ts:887-895 — Plan 20-04 removes
//                                  the inline)
//   - checkRpcBlockAge(chain)      per-chain block-tip freshness
//   - checkMevHealth(chain)        per-chain MEV reachability
//   - checkHoneypotCheckerCode(chain) D-LIST-VERIFY-style getCode check on
//                                  honeypotChecker.deployedAddress
//   - checkAntiRugLiveGate(chain)  D-ANTIRUG-LIVE-GATE-CODE 7-day floor
//   - validateCrossEnvRules()      chain-agnostic cross-variable env rules
//   - checkStaleData()             one-shot stale-position scanner per D-STALE-
//                                  THRESHOLDS (does NOT block startup; log fires
//                                  ARE the observable)
//
// References:
//   .planning/phases/20-going-live-ops-hardening/20-RESEARCH.md §2 + §3 + §4
//     + §11 + §12 + §Observable Effects per Requirement
//   .planning/phases/20-going-live-ops-hardening/20-PATTERNS.md "NEW: src/preflight.ts"
//   .planning/phases/20-going-live-ops-hardening/20-CONTEXT.md D-PREFLIGHT-FLOW
//     + D-BALANCE-FLOOR + D-ROLLBACK + D-ANTIRUG-LIVE-GATE-CODE + D-STALE-THRESHOLDS
//
// D-ROLLBACK: no preflight-bypass escape hatch is recognised here. Preflight
// is always-on. The acceptance_criteria for this plan explicitly forbids any
// bypass env-var from appearing in this file.

export type { PreflightChain, PreflightRegistry, PreflightResult } from '../../risk/checkResult.ts';
export { checkWalletBalance } from '../../risk/walletFloor.ts';
export { computeWorstCasePublicExitGas, checkEntryExitAffordability } from '../../risk/affordability.ts';
export type { WorstCasePublicExitGasInputs } from '../../risk/affordability.ts';
export { checkRpcChainId, checkRpcBlockAge } from './checks/rpc.ts';
export { checkMevHealth } from './checks/mev.ts';
export { checkHoneypotCheckerCode } from './checks/checker.ts';
export { checkAntiRugLiveGate } from './checks/antiRugGate.ts';
export { validateCrossEnvRules } from './checks/crossEnv.ts';
export { checkStaleData } from './checks/staleData.ts';
export { preflightDryRun, preflight } from './runner.ts';
