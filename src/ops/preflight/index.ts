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

import { logger } from '../../infra/logger.ts';
import { sendTelegramAlert } from '../../infra/notifier.ts';
import { createMevStrategy } from '../../submission/txManager.ts';
// Plan 24-14 Task 4 (AUD-DB-026, OD-74, D-54): no static import of ./utils/db. Loading that module
// opens the database read-write, sets the WAL pragmas and (before AUD-DB-006's fix) rewrote
// user_version and migrated, so the operator's read-only `npm run preflight` wrote the live
// database. The CLI's database step reads through a probe copy beside the database
// (readPreflightDbFacts, D-51); the boot's own preflight() call, where the bot already holds its
// connection, still reads the bot's prepared statements, loaded lazily inside the two checks.
import { assertDbOpenable, readPreflightDbFacts, type PreflightDbFacts, type PreflightStaleTrade } from '../../infra/db/dbPath.ts';
import { CURRENT_SCHEMA_VERSION } from '../../infra/db/dbSchema.ts';
import { readEnvNumber } from '../../config/envNumber.ts';
import { type PreflightChain, type PreflightRegistry, errorText, type PreflightResult } from '../../risk/checkResult.ts';
import { checkWalletBalance } from '../../risk/walletFloor.ts';
export type { PreflightChain, PreflightRegistry, PreflightResult } from '../../risk/checkResult.ts';
export { checkWalletBalance } from '../../risk/walletFloor.ts';
export { computeWorstCasePublicExitGas, checkEntryExitAffordability } from '../../risk/affordability.ts';
export type { WorstCasePublicExitGasInputs } from '../../risk/affordability.ts';

// Inlined from src/chainRegistry.ts to avoid the runtime module load. Same
// shape; same behavior. Generic over the chain element type so the helper
// works for any Map whose values carry the `enabled` flag.
function getEnabledChains<T extends { enabled: boolean }>(registry: Map<string, T>): T[] {
    return [...registry.values()].filter((c) => c.enabled);
}

const log = logger.child({ module: 'preflight' });

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const SEVEN_DAYS_SEC = 7 * 86400;
const REMEDIATION_DOC = 'docs/operations/going-live.md';
const ANTIRUG_DOC = 'docs/operations/anti-rug-rollout.md';

// The literal DASHBOARD_API_KEY value shipped in .env.example:73. Must match
// byte-for-byte so the cross-env rule below FATAL-rejects a bot that boots on
// the known-default admin credential (Phase 20 live UAT gap). For a phase whose
// goal is "refuses to start in any unsafe state," a default admin key IS an
// unsafe startup state.
const DASHBOARD_API_KEY_PLACEHOLDER = 'your-secret-dashboard-api-key-here';

// ---------------------------------------------------------------------------
// RPC chainId — replaces inline check at bot.ts:887-895 (Plan 20-04 removes)
// ---------------------------------------------------------------------------

export async function checkRpcChainId(chain: PreflightChain): Promise<PreflightResult> {
    try {
        // Phase 24 plan 24-06 (AUD-TX-028): the bot's HTTP providers have a static network, so
        // getNetwork() returns the configured chain without asking the RPC. Ask the RPC itself,
        // so a wrong-chain RPC URL still fails here by name.
        const got = Number(BigInt(await chain.httpProvider.send('eth_chainId', [])));
        const passed = got === chain.chainId;
        return {
            chain: chain.name,
            check: 'rpc-chainid',
            passed,
            reason: passed ? undefined : `chainId mismatch: expected ${chain.chainId}, got ${got}`,
            details: { expected: chain.chainId, got },
        };
    } catch (err) {
        return {
            chain: chain.name,
            check: 'rpc-chainid',
            passed: false,
            reason: `RPC unreachable: ${errorText(err)}`,
            details: { err: errorText(err), expected: chain.chainId },
        };
    }
}

// ---------------------------------------------------------------------------
// RPC block age — per-chain blockAgeToleranceSec ceiling
// ---------------------------------------------------------------------------

export async function checkRpcBlockAge(chain: PreflightChain): Promise<PreflightResult> {
    try {
        const block = await chain.httpProvider.getBlock('latest');
        if (!block) {
            return {
                chain: chain.name,
                check: 'rpc-block-age',
                passed: false,
                reason: 'getBlock("latest") returned null',
                details: { toleranceSec: chain.blockAgeToleranceSec },
            };
        }
        const nowSec = Math.floor(Date.now() / 1000);
        const blockAgeSec = nowSec - Number(block.timestamp);
        const passed = blockAgeSec <= chain.blockAgeToleranceSec;
        return {
            chain: chain.name,
            check: 'rpc-block-age',
            passed,
            reason: passed ? undefined : `RPC block tip stale: ${blockAgeSec}s > ${chain.blockAgeToleranceSec}s tolerance`,
            details: { blockAgeSec, toleranceSec: chain.blockAgeToleranceSec },
        };
    } catch (err) {
        return {
            chain: chain.name,
            check: 'rpc-block-age',
            passed: false,
            reason: `block-age check threw: ${errorText(err)}`,
            details: { err: errorText(err), toleranceSec: chain.blockAgeToleranceSec },
        };
    }
}

// ---------------------------------------------------------------------------
// MEV health — short-circuit passthrough; otherwise delegate to strategy
// ---------------------------------------------------------------------------

export async function checkMevHealth(chain: PreflightChain): Promise<PreflightResult> {
    if (chain.mevStrategy === 'passthrough') {
        return {
            chain: chain.name,
            check: 'mev-health',
            passed: true,
            reason: 'passthrough',
            details: { strategy: 'passthrough' },
        };
    }
    try {
        const strategy = createMevStrategy(chain);
        const healthy = await strategy.healthCheck();
        return {
            chain: chain.name,
            check: 'mev-health',
            passed: healthy,
            reason: healthy ? undefined : `MEV health check failed for strategy ${chain.mevStrategy}`,
            details: { strategy: chain.mevStrategy },
        };
    } catch (err) {
        return {
            chain: chain.name,
            check: 'mev-health',
            passed: false,
            reason: `MEV health check threw: ${errorText(err)}`,
            details: { strategy: chain.mevStrategy, err: errorText(err) },
        };
    }
}

// ---------------------------------------------------------------------------
// HoneypotChecker code-at-address — D-LIST-VERIFY pattern
// ---------------------------------------------------------------------------

export async function checkHoneypotCheckerCode(chain: PreflightChain): Promise<PreflightResult> {
    const address = chain.honeypotChecker.deployedAddress;
    if (!address) {
        return {
            chain: chain.name,
            check: 'honeypot-checker-code',
            passed: false,
            reason: `HoneypotChecker not deployed for ${chain.name} — see ${REMEDIATION_DOC} — run cd contracts && npx ts-node scripts/deploy-honeypot-checker.ts ${chain.name} (contract deploys wait for Phase 30: do not run it before then)`,
            details: { address: null },
        };
    }
    try {
        const code = await chain.httpProvider.getCode(address);
        const passed = code !== '0x';
        return {
            chain: chain.name,
            check: 'honeypot-checker-code',
            passed,
            reason: passed
                ? undefined
                : `HoneypotChecker has no code at ${address} (EOA / undeployed) — see ${REMEDIATION_DOC} — run cd contracts && npx ts-node scripts/deploy-honeypot-checker.ts ${chain.name} (contract deploys wait for Phase 30: do not run it before then)`,
            details: { address, code },
        };
    } catch (err) {
        return {
            chain: chain.name,
            check: 'honeypot-checker-code',
            passed: false,
            reason: `getCode check threw: ${errorText(err)} — see ${REMEDIATION_DOC}`,
            details: { address, err: errorText(err) },
        };
    }
}

// ---------------------------------------------------------------------------
// Anti-rug 7-day live-gate — D-ANTIRUG-LIVE-GATE-CODE
// ---------------------------------------------------------------------------

export async function checkAntiRugLiveGate(
    chain: PreflightChain,
    // Plan 24-14 Task 4 (AUD-DB-026): the CLI passes the dry-run start it read through the probe copy;
    // the boot passes nothing and the bot's own statement is read.
    dryRunStarted?: { antirug_dry_run_started: number | null },
): Promise<PreflightResult> {
    const envKey = `${chain.name.toUpperCase()}_ANTIRUG_LIVE_EXECUTE`;
    const liveExecute = process.env[envKey] === 'true';
    if (!liveExecute) {
        return {
            chain: chain.name,
            check: 'antirug-live-gate',
            passed: true,
            details: { liveExecute: false },
        };
    }

    let row: { antirug_dry_run_started?: number | null } | undefined;
    try {
        row =
            dryRunStarted ??
            ((await import('../../infra/db/index.ts')).getAntirugDryRunStarted.get(chain.name) as { antirug_dry_run_started?: number | null } | undefined);
    } catch (err) {
        return {
            chain: chain.name,
            check: 'antirug-live-gate',
            passed: false,
            reason: `antirug-live-gate DB read threw: ${errorText(err)} — see ${ANTIRUG_DOC}`,
            details: { err: errorText(err) },
        };
    }

    const ts = row?.antirug_dry_run_started ?? null;
    if (ts === null || ts === undefined) {
        return {
            chain: chain.name,
            check: 'antirug-live-gate',
            passed: false,
            reason: `${envKey}=true but no dry-run timestamp recorded for ${chain.name} (dry-run never started) — see ${ANTIRUG_DOC}`,
            details: { liveExecute: true, antirug_dry_run_started: null, requiredDays: 7 },
        };
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const ageSec = nowSec - Number(ts);
    const ageDays = ageSec / 86400;
    if (ageSec < SEVEN_DAYS_SEC) {
        const daysRemaining = Math.ceil((SEVEN_DAYS_SEC - ageSec) / 86400);
        return {
            chain: chain.name,
            check: 'antirug-live-gate',
            passed: false,
            reason: `${envKey}=true but 7-day dry-run floor not met: ${daysRemaining} days remaining (current age ${ageDays.toFixed(2)} days) — see ${ANTIRUG_DOC}`,
            details: {
                liveExecute: true,
                antirug_dry_run_started: ts,
                ageSec,
                ageDays,
                requiredDays: 7,
                daysRemaining,
            },
        };
    }

    return {
        chain: chain.name,
        check: 'antirug-live-gate',
        passed: true,
        details: {
            liveExecute: true,
            antirug_dry_run_started: ts,
            ageSec,
            ageDays,
            requiredDays: 7,
        },
    };
}

// ---------------------------------------------------------------------------
// Cross-variable env rules — chain-agnostic (D-VALIDATION-HOME)
// ---------------------------------------------------------------------------

export function validateCrossEnvRules(): PreflightResult[] {
    const results: PreflightResult[] = [];

    // ENABLED_CHAINS is consulted by Rule 1, Rule 2, and Rule 4 — parse once.
    const enabledChains = (process.env.ENABLED_CHAINS || '')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);

    // Rule 1: ENABLED_CHAINS includes eth ⇔ FLASHBOTS_AUTH_KEY non-empty
    // WR-08 fix: the previous predicate gated on `process.env.MEV_STRATEGY === 'flashbots'`,
    // but MEV_STRATEGY is NOT consulted anywhere in the env contract —
    // chainRegistry.ts hardcodes mev strategy per chain template (eth always
    // uses flashbots). So the prior rule was dead code; the per-chain FATAL
    // at chainRegistry.ts:948 caught it. This rewrite matches the actual
    // contract: if ENABLED_CHAINS contains eth, FLASHBOTS_AUTH_KEY must be set.
    if (enabledChains.includes('eth') && !process.env.FLASHBOTS_AUTH_KEY) {
        results.push({
            chain: 'global',
            check: 'cross-env-rule',
            passed: false,
            reason: 'ENABLED_CHAINS includes eth (Flashbots) but FLASHBOTS_AUTH_KEY is not set',
            details: { rule: 'eth-flashbots-auth-key' },
        });
    }

    // Rule 2: ENABLED_CHAINS includes bsc ⇔ BLOXROUTE_AUTH_HEADER non-empty
    if (enabledChains.includes('bsc') && !process.env.BLOXROUTE_AUTH_HEADER) {
        results.push({
            chain: 'global',
            check: 'cross-env-rule',
            passed: false,
            reason: 'ENABLED_CHAINS includes bsc but BLOXROUTE_AUTH_HEADER is not set',
            details: { rule: 'bsc-bloxroute-auth-header' },
        });
    }

    // Rule 3: TELEGRAM_API_ID set ⇒ full 5-tuple complete
    if (process.env.TELEGRAM_API_ID) {
        const tuple = ['TELEGRAM_API_HASH', 'TELEGRAM_SESSION', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'];
        const missing = tuple.filter((k) => !process.env[k]);
        if (missing.length > 0) {
            results.push({
                chain: 'global',
                check: 'cross-env-rule',
                passed: false,
                reason: `TELEGRAM_API_ID is set but the 5-tuple is incomplete: missing ${missing.join(', ')}`,
                details: { rule: 'telegram-5-tuple', missing },
            });
        }
    }

    // Rule 4: per-chain RPC URLs for enabled chains
    const rpcEnvMap: Record<string, string> = {
        eth: 'ETH_RPC_URL',
        bsc: 'BSC_RPC_URL',
        base: 'BASE_RPC_URL',
        arb: 'ARB_RPC_URL',
    };
    for (const chainName of enabledChains) {
        const envKey = rpcEnvMap[chainName];
        if (envKey && !process.env[envKey]) {
            results.push({
                chain: 'global',
                check: 'cross-env-rule',
                passed: false,
                reason: `${chainName} is in ENABLED_CHAINS but ${envKey} is not set`,
                details: { rule: 'per-chain-rpc-url', chainName, envKey },
            });
        }
    }

    // Rule 5: DASHBOARD_API_KEY must not be the shipped placeholder, empty, or
    // weak (<16 chars). Phase 20 live UAT gap — config.ts already requires the
    // key be SET (presence check), but a bot that boots on the documented
    // default 'your-secret-dashboard-api-key-here' is in an unsafe startup
    // state: anyone aware of the default can pause/resume/emergency-sell a
    // live-funds bot. This is the unsafe-STATE guard (NOT a presence check),
    // homed in validateCrossEnvRules per the UAT diagnosis. Placeholder /
    // empty / too-short are mutually exclusive (if/else-if) — exactly one
    // pushed result per invocation. The failure flows through preflight()'s
    // collect-all FATAL + Telegram + remediation-pointer path (D-ALERTS).
    const dashboardApiKey = process.env.DASHBOARD_API_KEY;
    if (dashboardApiKey === DASHBOARD_API_KEY_PLACEHOLDER) {
        results.push({
            chain: 'global',
            check: 'cross-env-rule',
            passed: false,
            reason: `DASHBOARD_API_KEY is the shipped placeholder '${DASHBOARD_API_KEY_PLACEHOLDER}' — set a strong random key; see ${REMEDIATION_DOC} §5`,
            details: { rule: 'dashboard-api-key', cause: 'placeholder' },
        });
    } else if (!dashboardApiKey || dashboardApiKey.trim() === '') {
        results.push({
            chain: 'global',
            check: 'cross-env-rule',
            passed: false,
            reason: `DASHBOARD_API_KEY is empty — set a strong random key; see ${REMEDIATION_DOC} §5`,
            details: { rule: 'dashboard-api-key', cause: 'empty' },
        });
    } else if (dashboardApiKey.trim().length < 16) {
        results.push({
            chain: 'global',
            check: 'cross-env-rule',
            passed: false,
            reason: `DASHBOARD_API_KEY too short (<16 chars) — use a strong random key; see ${REMEDIATION_DOC} §5`,
            details: { rule: 'dashboard-api-key', cause: 'too-short' },
        });
    }

    return results;
}

// ---------------------------------------------------------------------------
// Stale-data warnings — D-STALE-THRESHOLDS
// ---------------------------------------------------------------------------

/**
 * One-shot scan at startup for pending-buy trades whose timestamp exceeds the
 * STALE_WARN_SEC threshold. Per D-STALE-THRESHOLDS defaults are 120s warn /
 * 600s error. The SQL filter only returns rows older than the warn threshold;
 * the in-memory split between warn / error happens by recomputing age per row.
 *
 * Does NOT block startup. Return shape is PreflightResult[] for API symmetry
 * but passed:true on every row — log fires (`{ op: 'stale-position', ... }`)
 * ARE the observable per the test contract.
 */
export async function checkStaleData(
    // Plan 24-14 Task 4 (AUD-DB-026): the CLI passes the rows read through the probe copy (with the
    // cutoff staleCutoffSec() gives); the boot passes nothing and the bot's statement runs.
    staleRows?: PreflightStaleTrade[],
): Promise<PreflightResult[]> {
    // Plan 24-09 Task 1 (AUD-DB-001, D-19): through the one strict parser; unset or empty means
    // the defaults 120 / 600 s, a malformed value refuses (the boot read it first).
    const warnSec = readEnvNumber('STALE_WARN_SEC');
    const errorSec = readEnvNumber('STALE_ERROR_SEC');
    const nowSec = Math.floor(Date.now() / 1000);

    // WR-06: use the cached prepared statement from db.ts (module-load) instead
    // of re-preparing on every call. Any SQL syntax error now surfaces at
    // require-time rather than first invocation, matching the pattern used by
    // every other prepared statement in the codebase.
    const rows = (staleRows ?? (await import('../../infra/db/index.ts')).getStaleTradesQuery.all(nowSec - warnSec)) as Array<{
        id: number;
        token: string;
        chain: string;
        timestamp: number;
    }>;

    const results: PreflightResult[] = [];
    for (const row of rows) {
        const ageSec = nowSec - Number(row.timestamp);
        const payload = {
            op: 'stale-position',
            tradeId: row.id,
            ageSec,
            token: row.token,
            chain: row.chain,
        };
        if (ageSec > errorSec) {
            log.error(payload, 'Stale pending position exceeds STALE_ERROR_SEC threshold');
        } else {
            log.warn(payload, 'Stale pending position exceeds STALE_WARN_SEC threshold');
        }
        results.push({
            chain: row.chain,
            check: 'stale-data',
            passed: true,
            details: { tradeId: row.id, ageSec, token: row.token },
        });
    }
    return results;
}

// ---------------------------------------------------------------------------
// printPreflightSummary — Plan 20-05 CLI consumes the same grouping
// ---------------------------------------------------------------------------

function printPreflightSummary(results: PreflightResult[]): void {
    // Group per-chain. Cross-env rules are bucketed under chain='global'.
    const byChain = new Map<string, PreflightResult[]>();
    for (const r of results) {
        const bucket = byChain.get(r.chain) ?? [];
        bucket.push(r);
        byChain.set(r.chain, bucket);
    }
    for (const [chain, list] of byChain) {
        const passed = list.filter((r) => r.passed).length;
        const failed = list.length - passed;
        log.info({ chain, passed, failed, checks: list.map((r) => ({ check: r.check, passed: r.passed })) }, `Preflight summary for ${chain}`);
    }
}

// ---------------------------------------------------------------------------
// The CLI's read-only database step (plan 24-14 Task 4: AUD-DB-026, OD-74, D-54, D-51)
// ---------------------------------------------------------------------------

/** The pending-upgrade note: the operator runs npm run db:upgrade (it backs up first), never preflight. */
function pendingUpgradeNote(items: string[]): string {
    return `${items.join('; ')}; run npm run db:upgrade (it takes a fresh backup first) before starting the bot`;
}

/** now - STALE_WARN_SEC: pending buys older than this are stale (checkStaleData's own cutoff). */
function staleCutoffSec(): number {
    return Math.floor(Date.now() / 1000) - readEnvNumber('STALE_WARN_SEC');
}

/**
 * Read the database through a probe copy beside it and judge what the bot would do with it at start:
 *   - newer than this build, missing, empty or uninitialised: FAIL with the bot's own refusal text
 *     (DB_REFUSED_NEWER_SCHEMA and the others, src/utils/dbPath.ts assertDbOpenable);
 *   - older than this build, or holding legacy data the deliberate upgrade converts (trades rows
 *     stamped 'mainnet', a .bot-state.json not yet imported): a NOTE naming each item and
 *     npm run db:upgrade, not a failure (the operator upgrades after a backup; preflight changes
 *     nothing);
 *   - otherwise PASS.
 * Under Vitest a missing, empty or version-0 file is the fresh test database the bot would create:
 * PASS. A read that throws fails closed, with the redacted error.
 */
function preflightDbStep(dbPath: string, chains: string[]): { result: PreflightResult; facts: PreflightDbFacts | null } {
    const base = { chain: 'global', check: 'db-schema' as const };
    let facts: PreflightDbFacts;
    try {
        facts = readPreflightDbFacts(dbPath, { staleCutoffSec: staleCutoffSec(), chains });
    } catch (err) {
        return {
            result: { ...base, passed: false, reason: `database read (through a probe copy) threw: ${errorText(err)}`, details: { err: errorText(err) } },
            facts: null,
        };
    }
    const vitest = !!process.env.VITEST;
    if (vitest && (!facts.exists || facts.userVersion === null || facts.userVersion === 0)) {
        return { result: { ...base, passed: true, details: { userVersion: facts.userVersion, fresh: true } }, facts };
    }
    try {
        assertDbOpenable(
            dbPath,
            {
                exists: facts.exists,
                size: facts.exists && facts.userVersion === null ? 0 : 1,
                userVersion: facts.userVersion,
                schemaObjectCount: facts.schemaObjectCount,
                identity: null,
                pendingLegacy: null,
            },
            { vitest, current: CURRENT_SCHEMA_VERSION },
        );
    } catch (err) {
        return {
            result: { ...base, passed: false, reason: errorText(err), details: { userVersion: facts.userVersion, current: CURRENT_SCHEMA_VERSION } },
            facts,
        };
    }
    const items: string[] = [];
    if (facts.userVersion !== null && facts.userVersion < CURRENT_SCHEMA_VERSION)
        items.push(`schema upgrade pending: ${facts.userVersion} → ${CURRENT_SCHEMA_VERSION}`);
    if (facts.legacyMainnetRows > 0) items.push(`legacy data pending: ${facts.legacyMainnetRows} trades row(s) stamped chain 'mainnet' to rewrite to 'eth'`);
    if (facts.legacyJsonPending) items.push('legacy data pending: .bot-state.json to import into the empty trades table');
    const details = {
        userVersion: facts.userVersion,
        current: CURRENT_SCHEMA_VERSION,
        legacyMainnetRows: facts.legacyMainnetRows,
        legacyJsonPending: facts.legacyJsonPending,
    };
    if (items.length === 0) return { result: { ...base, passed: true, details }, facts };
    return { result: { ...base, passed: true, note: pendingUpgradeNote(items), details }, facts };
}

// ---------------------------------------------------------------------------
// preflightDryRun — D-PREFLIGHT-FLOW collect-all (no exit)
// ---------------------------------------------------------------------------

/**
 * Run every preflight check and return the flat result array. Does NOT call
 * process.exit. Used by Plan 20-05's scripts/preflight.ts so the standalone
 * CLI can format human / --json output and decide its own exit code.
 *
 * Per D-PREFLIGHT-FLOW: chain-agnostic cross-env rules run FIRST (fail-loud
 * earliest), then per-chain checks in parallel via Promise.all, then the
 * one-shot stale-data scan. Returns the flattened array.
 */
export async function preflightDryRun(
    registry: PreflightRegistry,
    // Plan 24-14 Task 4 (AUD-DB-026, OD-74, D-54): the operator CLI passes the database path; the
    // database is then read only through a probe copy (readPreflightDbFacts), and a pending schema
    // upgrade or legacy data is reported, never applied. Without it (the boot) the bot's own
    // connection is read, as before.
    opts: { dbPath?: string } = {},
): Promise<PreflightResult[]> {
    const results: PreflightResult[] = [];

    // Phase 1: cross-env rules (chain-agnostic).
    results.push(...validateCrossEnvRules());

    // Phase 1b (CLI only): the read-only database step.
    let facts: PreflightDbFacts | null = null;
    if (opts.dbPath !== undefined) {
        const step = preflightDbStep(
            opts.dbPath,
            getEnabledChains(registry).map((c) => c.name),
        );
        results.push(step.result);
        facts = step.facts;
    }

    // Phase 2: per-chain checks in parallel per chain.
    for (const chain of getEnabledChains(registry)) {
        const chainResults = await Promise.all([
            checkRpcChainId(chain),
            checkRpcBlockAge(chain),
            checkWalletBalance(chain),
            checkMevHealth(chain),
            checkHoneypotCheckerCode(chain),
            opts.dbPath === undefined
                ? checkAntiRugLiveGate(chain)
                : checkAntiRugLiveGate(chain, { antirug_dry_run_started: facts?.antirugDryRunStartedAt[chain.name] ?? null }),
        ]);
        results.push(...chainResults);
    }

    // Phase 3: stale-data one-shot.
    try {
        const staleResults = opts.dbPath === undefined ? await checkStaleData() : await checkStaleData(facts?.staleTrades ?? []);
        results.push(...staleResults);
    } catch (err) {
        // Stale-data scanner errors are non-blocking by design; surface as
        // a passed:false result so the operator sees the issue without
        // halting preflight. T-20-W2-02 fail-closed analog.
        results.push({
            chain: 'global',
            check: 'stale-data',
            passed: false,
            reason: `stale-data scan threw: ${errorText(err)}`,
            details: { err: errorText(err) },
        });
    }

    return results;
}

// ---------------------------------------------------------------------------
// preflight — D-PREFLIGHT-FLOW collect-all-then-FATAL
// ---------------------------------------------------------------------------

/**
 * Boot-time preflight entry. Collects all results via preflightDryRun, prints
 * a per-chain pass/fail summary, and on ANY FATAL emits structured pino +
 * Telegram alerts for every failure (D-ALERTS) and then process.exit(1).
 *
 * On all-pass: one info log and returns void.
 *
 * D-ROLLBACK: no bypass escape hatch — preflight is always-on.
 */
export async function preflight(registry: PreflightRegistry): Promise<void> {
    const results = await preflightDryRun(registry);
    printPreflightSummary(results);

    const failed = results.filter((r) => !r.passed);
    if (failed.length > 0) {
        // CR-03 fix: previously `await sendTelegramAlert(...)` ran inside the for-loop,
        // so a hung Telegram (the exact condition where you most need fast preflight)
        // could stall the FATAL exit indefinitely. `sendTelegramAlert` has no built-in
        // timeout. Now fire alerts in parallel, each wrapped in a 5s Promise.race so
        // the entire alert phase is bounded to ≤5s regardless of failure count.
        for (const r of failed) {
            log.fatal(
                {
                    chain: r.chain,
                    check: r.check,
                    reason: r.reason,
                    details: r.details,
                    remediation: REMEDIATION_DOC,
                },
                `Preflight failed: ${r.check} on ${r.chain}`,
            );
        }
        const alertPromises = failed.map((r) =>
            Promise.race<void>([
                sendTelegramAlert(`*PREFLIGHT FATAL* [${r.chain}] ${r.check}: ${r.reason ?? 'no reason'} — see ${REMEDIATION_DOC}`),
                new Promise<void>((_, reject) => setTimeout(() => reject(new Error('Telegram alert timed out')), 5000)),
            ]).catch((err) =>
                // Telegram failure (or timeout) must not mask the FATAL exit path.
                log.warn({ err: errorText(err), chain: r.chain, check: r.check }, 'Telegram alert during preflight FATAL failed'),
            ),
        );
        // allSettled bounds the wait to ≤5s total (every race resolves or rejects within 5s).
        await Promise.allSettled(alertPromises);
        process.exit(1);
    }

    log.info({ chainCount: getEnabledChains(registry).length, checkCount: results.length }, 'Preflight passed');
}
