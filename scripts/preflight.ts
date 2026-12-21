// scripts/preflight.ts
//
// Phase 20 / Plan 20-05 / OPS-LIVE-10 — operator CLI wrapping preflightDryRun().
// Runs every OPS-LIVE-02..07 check the bot would run at startup, prints a
// per-chain pass/fail summary (or --json for machine output), and exits:
//   0 on all-pass
//   1 on ≥1 FATAL preflight failure (a settings problem included)
//   2 on uncaught throw (defensive)
//
// CRITICAL: this script does NOT start the bot. OPS-LIVE-10 hard requirement.
// scripts/preflight.ts loads preflightDryRun directly from src/preflight.ts;
// it does NOT import bot.ts startMultiChainBot. The preflightCli.test.ts
// integration test verifies the subprocess never prints the bot-startup
// markers.
//
// Phase 24 plan 24-14 Task 3 (AC-61, R10; D-10, D-17, D-19; review L335@0b6e6a0): two stages.
//   Stage 1, settings: only the env loader (src/env/load.ts) and src/utils/envNumber.ts are imported
//     statically. It loads .env (outside Vitest, as before), collects EVERY settings problem at once
//     (collectEnvProblems: each numeric key through the bot's own parser, the required rule keys
//     such as TELEGRAM_ALLOW_MODE, the cross-key rules such as the anti-rug gas ceiling of at least
//     1.125 x the routine one, and the deleted keys still set), writes every error and warning
//     with plain process.stdout.write (no logger yet), and exits 1 BEFORE stage 2 when any error
//     exists. Modules that parse settings at load or construction (the chain registry, the
//     provider and config, the Telegram listener and client) would otherwise throw on the first
//     bad key before the rest are named.
//   Stage 2, checks: the chain registry, the preflight checks, the logger and the provider are
//     loaded with await import() inside main(), and today's checks run (plan 24-14 Task 4, AUD-DB-026,
//     D-54: the database only through a probe copy, a pending upgrade printed as a NOTE, never
//     applied; src/utils/db.ts is never loaded); the summary also prints every
//     registered key's effective value (a secret-named key only as set or unset; the gas
//     ceilings marked "(confirm this value)").
//
// Usage:
//   npm run preflight              # human-readable per-chain summary
//   npm run preflight -- --json    # machine-readable JSON output

import { initConfig } from '../src/config/loadEnv.ts';
// Phase 25 plan 25-16 (CLEAN-04, D-03, D-11) and Phase 27 plan 27-19 (D-08, AC-30): runCli() calls the
// config init first (src/config/loadEnv.ts initConfig), which loads .env once, before anything reads a
// setting; every module imported here is inert when it loads. Under Vitest the file is skipped (the
// loader's VITEST gate). It honors a LOG_LEVEL set only in .env, as it did before (no logger loads until
// stage 2, after .env). One output change: dotenv 17's default
// "[dotenv@17.2.0] injecting env (N) from .env" stdout line is gone (the loader passes quiet: true),
// so --json output now starts with JSON. The loader writes its own one line to stderr instead: the
// count of keys .env supplied, or why .env could not be read (25-REVIEW WR-01/WR-30, OD-77, D-13).
import { collectEnvProblems, type EnvProblems, isVitest, readEnvText } from '../src/config/envNumber.ts';

type PreflightResult = import('../src/ops/preflight/index.ts').PreflightResult;
type PreflightRegistry = import('../src/ops/preflight/index.ts').PreflightRegistry;
type CliLogger = ReturnType<typeof import('../src/infra/logger.ts').logger.child>;

/** Set once stage 2 has loaded the logger; the crash handler falls back to stderr before that. */
let log: CliLogger | null = null;

/** Stage 1 output: plain text lines, written before any runtime module (and so any logger) loads. */
function writeSettingsStage(settings: EnvProblems): void {
    if (settings.errors.length === 0 && settings.warnings.length === 0) {
        process.stdout.write('--- SETTINGS --- every setting is valid\n');
        return;
    }
    process.stdout.write(`--- SETTINGS --- ${settings.errors.length} problem(s), ${settings.warnings.length} warning(s)\n`);
    for (const e of settings.errors) process.stdout.write(`  FAIL setting ${e.key}: ${e.message}\n`);
    for (const w of settings.warnings) process.stdout.write(`  WARN setting ${w.key}: ${w.message}\n`);
}

/**
 * Build the per-chain PreflightRegistry from buildChainRegistry's output by
 * attaching the per-chain httpProvider + wallet (matches the wiring pattern
 * Plan 20-04 uses in bot.ts startMultiChainBot — same getProvider / getWallet
 * helpers; singleton-cached so calling them here is idempotent with the bot's
 * own future calls).
 */
async function buildPreflightRegistry(): Promise<PreflightRegistry> {
    const { buildChainRegistry } = await import('../src/chain/index.ts');
    const { getProvider, getWallet } = await import('../src/infra/providers/index.ts');
    const registry = buildChainRegistry();
    const preflightRegistry: PreflightRegistry = new Map();
    for (const [name, chain] of registry) {
        if (!chain.enabled) continue;
        const httpProvider = getProvider(chain.name, chain.httpRpcUrl, chain.chainId);
        const wallet = getWallet(chain.name, chain.httpRpcUrl, chain.chainId);
        // PreflightChain = ChainConfig & { httpProvider; wallet }
        preflightRegistry.set(name, { ...chain, httpProvider, wallet } as any);
    }
    return preflightRegistry;
}

/** The database path the bot would open (src/utils/db.ts's rule), refused under Vitest inside data/. */
async function preflightDbPath(): Promise<string> {
    const { assertNotProdDbUnderVitest, resolveDbPath } = await import('../src/infra/db/dbPath.ts');
    const { findRepoRoot } = await import('../src/infra/repoRoot.ts');
    const repoRoot = findRepoRoot(import.meta.filename);
    const underTestRunner = isVitest();
    const dbPath = resolveDbPath(readEnvText('DB_PATH'), repoRoot, { vitest: underTestRunner });
    if (underTestRunner) assertNotProdDbUnderVitest(dbPath, repoRoot);
    return dbPath;
}

/** Every registered key's effective value, one line each (D-19: the default applies and is shown). */
function printEffectiveSettings(logger: CliLogger, settings: EnvProblems): void {
    for (const s of settings.effective) {
        const confirm = s.confirm ? ' (confirm this value)' : '';
        logger.info({ setting: s.key, value: s.value, source: s.source }, `  SETTING ${s.key} = ${s.value} (${s.source})${confirm}`);
    }
}

/**
 * Human-readable per-chain summary. Groups results by chain, prints check
 * pass/fail one row at a time as structured pino info lines.
 */
function printHumanSummary(logger: CliLogger, results: PreflightResult[]): void {
    const byChain = new Map<string, PreflightResult[]>();
    for (const r of results) {
        const bucket = byChain.get(r.chain) ?? [];
        bucket.push(r);
        byChain.set(r.chain, bucket);
    }
    for (const [chain, list] of byChain) {
        const passed = list.filter((r) => r.passed).length;
        const failed = list.length - passed;
        logger.info({ chain, passed, failed }, `--- ${chain.toUpperCase()} ---`);
        for (const r of list) {
            if (r.passed && r.note) {
                // Plan 24-14 Task 4 (D-54): something to act on that is not a failure (a pending upgrade).
                logger.warn({ chain: r.chain, check: r.check, note: r.note }, `  NOTE ${r.check}: ${r.note}`);
            } else if (r.passed) {
                logger.info({ chain: r.chain, check: r.check }, `  PASS ${r.check}`);
            } else {
                logger.fatal(
                    {
                        chain: r.chain,
                        check: r.check,
                        reason: r.reason,
                        details: r.details,
                    },
                    `  FAIL ${r.check}: ${r.reason ?? 'no reason'}`,
                );
            }
        }
    }
}

async function main(): Promise<void> {
    const useJson = process.argv.includes('--json');

    // ---- Stage 1: settings (no runtime module loaded yet) ----
    const settings = collectEnvProblems();
    writeSettingsStage(settings);
    if (settings.errors.length > 0) {
        process.stdout.write(
            `Preflight stopped before the checks: ${settings.errors.length} setting problems; fix every FAIL setting line in .env, then run npm run preflight again\n`,
        );
        if (useJson) process.stdout.write(`${JSON.stringify({ settings, results: [], failedCount: settings.errors.length, totalChecks: 0 }, null, 2)}\n`);
        process.exit(1);
    }

    // ---- Stage 2: checks ----
    // Plan 27-18 (D-15): the logger is initialized as it loads, before the checks' modules load, at the level
    // it read from LOG_LEVEL then (.env's LOG_LEVEL honored here, D-03).
    const { initLogger } = await import('../src/infra/logger.ts');
    initLogger({ level: readEnvText('LOG_LEVEL') });
    const { logger } = await import('../src/infra/logger.ts');
    log = logger.child({ module: 'preflight-cli' });
    const { preflightDryRun } = await import('../src/ops/preflight/index.ts');
    // Plan 27-19 (D-08, AC-21): the boot's settings validation, which ran as the checks' modules loaded (they
    // reach its module), now right after they load, on the root logger as before.
    const { validateEnvVars } = await import('../src/config/requiredEnv.ts');
    validateEnvVars(logger);

    const preflightRegistry = await buildPreflightRegistry();
    // Plan 24-14 Task 4 (AUD-DB-026, OD-74, D-54, D-51): the database is read only through a probe
    // copy beside it (src/preflight.ts preflightDbStep); this process never loads src/utils/db.ts, so
    // no pragma, version write or migration can reach the live file. Same path rule as db.ts.
    const results = await preflightDryRun(preflightRegistry, { dbPath: await preflightDbPath() });
    const failed = results.filter((r) => !r.passed);

    if (useJson) {
        // Machine-readable output: print to stdout as a single JSON line so
        // downstream tooling can pipe + parse cleanly.
        // eslint-disable-next-line no-console
        console.log(JSON.stringify({ settings, results, failedCount: failed.length, totalChecks: results.length }, null, 2));
    } else {
        printEffectiveSettings(log, settings);
        printHumanSummary(log, results);
        if (failed.length > 0) {
            log.fatal({ failedCount: failed.length, totalChecks: results.length }, `Preflight failed: ${failed.length} of ${results.length} checks failed`);
        } else {
            const chainCount = new Set(results.map((r) => r.chain)).size;
            log.info({ totalChecks: results.length, chainCount }, `Preflight passed: ${results.length} checks across ${chainCount} chains`);
        }
    }

    process.exit(failed.length > 0 ? 1 : 0);
}

/** Runs this command. Importing the file runs nothing. */
export function runCli(): void {
    // Plan 27-19 (D-08, AC-30): the config init first: .env into process.env once, before anything reads a setting.
    initConfig();
    main().catch(async (err) => {
        // AUD-DB-010 (D-50): a crash message can quote an RPC URL with its key.
        const { redactText } = await import('../src/infra/redact.ts');
        const text = redactText(err instanceof Error ? err.message : String(err));
        if (log) {
            log.fatal({ err: text }, 'Preflight CLI crashed');
        } else {
            process.stderr.write(`Preflight CLI crashed: ${text}\n`);
        }
        process.exit(2);
    });
}

if (import.meta.main) runCli();
