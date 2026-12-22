// src/main.ts
//
// Phase 22 plan 22-13: SAFE-04 / D-07. The bot's only entry point: load env, derive the wallet
// address, take the single-instance lock synchronously, and only then load src/bot.ts and start
// it. A static import here would run before the lock, so this file imports nothing stateful
// (no config, DB, notifier, logger or bot); a source test enforces that. Early refusals write
// to stderr directly because the logger must not load before the lock.
//
// Run with Node 26's node.exe on src/app/main.ts (docs/operations/going-live.md section 8; not npm start,
// whose prompt can return while the bot is still stopping). preflight, pause and resume do not take the
// lock and work while it is held.
//
// Phase 24 plan 24-13 (AUD-BUY-001, OD-26, D-24): a deliberate buy is a one-shot instruction on the
// command line, `node.exe src/app/main.ts --deliberate-buy --chain eth --token <0x…> --amount <eth>`, parsed here
// with node:util parseArgs (strict: an unknown flag or a stray argument refuses), checked (the chain
// enabled, the token a valid address, the amount a positive decimal), and handed to startMultiChainBot
// after the lock. It is never written to .env, config or the database, so a later plain start can never
// buy. scripts/deliberate-buy.ts is a thin launcher of this command.
//
// Phase 24 plan 24-31 Task 2 (AUD-SCRIPTS-020, 24-REVIEW.md CR-27; operator ruling D-636): after the
// machine-wide lock, and before the bot loads, the boot refuses while a bot of an older build holds its
// per-user lock in either home folder the code can work out (refuseIfLegacyPerUserLockHeld) and while
// any other process has the database open (refuseIfDatabaseOpenElsewhere, an exclusive-mode probe that
// closes before the bot opens its own connection). The probe is here and not in src/utils/db.ts's open
// because test/integration/dbGuards.test.ts holds a connection while that module opens the database and
// expects it to open (D-54). The database path is bootDbPath(env): resolveDbPath's non-Vitest rule,
// copied with Node built-ins only, because this file may load no repo module but the process lock.
// Accepted side effect (D-636): the bot refuses to start while any other program, a database viewer
// included, has the database open.

// Phase 26 plan 26-03 (R13, AC-28): the Node floor runs first, so a Node below 26.15.0 is refused before
// anything else loads; the config init runs second.
import './nodeFloor.ts';
// Phase 25 plan 25-15 (CLEAN-04, SPEC R5; D-03) and Phase 27 plan 27-19 (AC-22, AC-30; D-08): the config
// init (src/config/loadEnv.ts initConfig), the first statement of the program block below, loads .env into
// process.env once, before the command line is read; the start decision reads process.env. It holds
// LOG_LEVEL back: before the loader the bot's logger read LOG_LEVEL before .env was loaded, so a LOG_LEVEL
// set only in .env was ignored, and it stays ignored until Phase 29 (OD-10). Every other key reaches the
// bot's modules with the same value as before (a shell value always wins over the file). Besides the Node
// floor and the process lock, the config module (with its named init errors) is the only repo module this
// file loads before the lock; none of them opens a database, logger or network.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseArgs } from 'node:util';
import { computeAddress, getAddress, parseEther } from 'ethers';
import { initConfig, loadedEnv } from '../config/loadEnv.ts';
import {
    acquireProcessLock,
    defaultLockDir,
    legacyPerUserLockDirs,
    refuseIfDatabaseOpenElsewhere,
    refuseIfLegacyPerUserLockHeld,
} from '../infra/processLock.ts';

/** The deliberate-buy instruction parsed from the command line (the shape src/bot.ts DeliberateBuyInstruction takes). */
export interface DeliberateBuyArgs {
    chain: string;
    token: string;
    amountWei: bigint;
    amountText: string;
}

function badArgs(message: string): Error & { code: string } {
    const err = new Error(
        `${message}. Usage: node.exe src/app/main.ts --deliberate-buy --chain <enabled chain> --token <0x token address> --amount <native amount, e.g. 0.01> (Node 26's node.exe by its full path, docs/operations/going-live.md section 10; not npm start)`,
    ) as Error & { code: string };
    err.code = 'MAIN_BAD_ARGS';
    return err;
}

/**
 * Plan 24-13 (D-24): the bot's command line. No argument: a plain start ({}). `--deliberate-buy` with
 * `--chain`, `--token` and `--amount`: one deliberate buy after the boot. Anything else refuses
 * (MAIN_BAD_ARGS): an unknown flag, a positional argument, a missing or repeated value, `--chain`,
 * `--token` or `--amount` without `--deliberate-buy`, a chain that is not enabled (ENABLED_CHAINS, as
 * src/chainRegistry.ts reads it: default eth), an invalid address (a mixed-case address must carry a
 * valid checksum), or an amount that is not a positive decimal (at most 18 decimals).
 */
export function parseMainArgs(argv: readonly string[], env: NodeJS.ProcessEnv): { deliberateBuy?: DeliberateBuyArgs } {
    let parsed: ReturnType<typeof parseDeliberateFlags>;
    try {
        parsed = parseDeliberateFlags(argv);
    } catch (e) {
        throw badArgs(`Refusing the command line: ${e instanceof Error ? e.message : String(e)}`);
    }
    const v = parsed.values;
    const any = v.chain !== undefined || v.token !== undefined || v.amount !== undefined;
    if (v['deliberate-buy'] !== true) {
        if (any) throw badArgs('--chain, --token and --amount are only accepted with --deliberate-buy');
        return {};
    }
    if (v.chain === undefined || v.token === undefined || v.amount === undefined) throw badArgs('--deliberate-buy needs --chain, --token and --amount');
    const chain = v.chain.trim().toLowerCase();
    // The chain registry's parse (src/config/schema/base.ts enabledChainNames), repeated: this entry may load
    // no config module before the lock. Only whitespace means eth, as unset or '' does (OD-84, AUD-DB-048).
    const enabled = ((env.ENABLED_CHAINS ?? '').trim() || 'eth')
        .split(',')
        .map((c) => c.trim().toLowerCase())
        .filter(Boolean);
    if (!enabled.includes(chain)) throw badArgs(`--chain ${JSON.stringify(v.chain)} is not an enabled chain (ENABLED_CHAINS: ${enabled.join(', ')})`);
    let token: string;
    try {
        token = getAddress(v.token.trim());
    } catch {
        throw badArgs(`--token ${JSON.stringify(v.token)} is not a valid address`);
    }
    const amountText = v.amount.trim();
    if (!/^\d+(?:\.\d+)?$/.test(amountText)) throw badArgs(`--amount ${JSON.stringify(v.amount)} is not a positive decimal number`);
    let amountWei: bigint;
    try {
        amountWei = parseEther(amountText);
    } catch {
        throw badArgs(`--amount ${JSON.stringify(v.amount)} has more than 18 decimals`);
    }
    if (amountWei <= 0n) throw badArgs(`--amount ${JSON.stringify(v.amount)} must be above 0`);
    return { deliberateBuy: { chain, token, amountWei, amountText } };
}

function parseDeliberateFlags(argv: readonly string[]) {
    return parseArgs({
        args: [...argv],
        options: {
            'deliberate-buy': { type: 'boolean' },
            chain: { type: 'string' },
            token: { type: 'string' },
            amount: { type: 'string' },
        },
        strict: true,
        allowPositionals: false,
    });
}

/**
 * Plan 28-11 (QUAL-01): the `name` of a parsed package.json, or undefined when it is not an object with one (as
 * src/infra/repoRoot.ts packageName; the entry imports nothing stateful, SAFE-04, so it keeps its own copy).
 */
function packageName(parsed: unknown): unknown {
    return typeof parsed === 'object' && parsed !== null && 'name' in parsed ? parsed.name : undefined;
}

/** The repository root as src/utils/repoRoot.ts findRepoRoot finds it: the nearest package.json named crypto-snipe-bot above this file, real path. */
function bootRepoRoot(): string {
    let dir = path.dirname(path.resolve(import.meta.filename));
    for (;;) {
        const pkg = path.join(dir, 'package.json');
        if (fs.existsSync(pkg)) {
            let name: unknown;
            try {
                name = packageName(JSON.parse(fs.readFileSync(pkg, 'utf8')));
            } catch {
                name = undefined;
            }
            if (name === 'crypto-snipe-bot') return fs.realpathSync.native(dir);
        }
        const parent = path.dirname(dir);
        if (parent === dir) throw new Error(`no package.json named crypto-snipe-bot above ${import.meta.filename}`);
        dir = parent;
    }
}

/**
 * Plan 24-31 (D-636): the database the bot will open, by src/utils/dbPath.ts resolveDbPath's non-Vitest
 * rule (DB_PATH unset or empty: <repo root>/data/bot.db; ':memory:' stays; anything else resolved
 * against the repo root), with Node built-ins only (this file may load no repo module but the process
 * lock). test/unit/mainArgs.test.ts pins it equal to resolveDbPath.
 */
export function bootDbPath(env: NodeJS.ProcessEnv): string {
    const raw = env.DB_PATH;
    const root = bootRepoRoot();
    if (raw === undefined || raw === '') return path.join(root, 'data', 'bot.db');
    if (raw === ':memory:') return raw;
    return path.resolve(root, raw);
}

export interface RunMainOptions {
    env: NodeJS.ProcessEnv;
    lockDir: string;
    /**
     * Plan 24-31 (D-636): the older build's per-user lock folders to read (the entry passes
     * legacyPerUserLockDirs()). A parameter set only by tests, as lockDir is.
     */
    legacyLockDirs: readonly string[];
    /** Plan 24-31 (D-636): the database to probe before the bot loads (the entry passes bootDbPath(env)). Set only by tests otherwise. */
    dbPath: string;
    /**
     * Starts the bot. Called synchronously, right after the lock is taken and the D-636 checks passed, before runMain returns.
     * It may return the start's promise (startMultiChainBot does); runMain observes it.
     */
    startBot: () => unknown;
    /**
     * Phase 24 plan 24-06 (D-01): how a failed start is escalated, a synchronous throw or an
     * asynchronous rejection of startBot alike. Default escalateStartupFailure. A test seam through a
     * function parameter only (no env, flag or config reaches it).
     */
    onStartupFailure?: (err: unknown) => void;
}

/** Where escalateStartupFailure writes and how it exits (a test seam; the defaults are the process's). */
export interface StartupFailureIo {
    stderr: { write: (text: string) => unknown };
    exit: (code: number) => void;
}

/**
 * Phase 24 plan 24-06 (D-01, OD-6): a start that failed after the lock was taken. Writes
 * "The bot could not start: <stack or message>" to stderr (the logger may not be loaded) and exits 1,
 * so a failed start is never a silent unhandled rejection.
 * Plan 24-25 Task 3 (AUD-BUY-043, CR-01): it covers a start that failed before the bot began its resume
 * (preflight, the chain contexts). From the reconciliation on, the bot itself contains a failed step
 * (startMultiChainBot: the UNMONITORED alert and the controlled shutdown, which drains and closes the
 * database before it exits 1) and its start resolves, so this never exits under armed exit monitors.
 */
export function escalateStartupFailure(err: unknown, io: StartupFailureIo = { stderr: process.stderr, exit: (code) => process.exit(code) }): void {
    const detail = err instanceof Error && err.stack ? err.stack : err instanceof Error ? err.message : String(err);
    io.stderr.write(`The bot could not start: ${detail}\n`);
    io.exit(1);
}

/**
 * Phase 24 plan 24-06 (D-01): run `start` now (synchronously) and observe how it ends. A
 * synchronous throw becomes a rejection; the value it returns becomes a promise; the failure handler
 * is attached before this returns, so the start can never end as an unhandled rejection. The
 * returned promise resolves once the start finished or its failure was handled.
 */
export function observeStart(start: () => unknown, onFailure: (err: unknown) => void): Promise<void> {
    const failed = (err: unknown): void => {
        try {
            onFailure(err);
        } catch (e) {
            // The failure handler itself failed: report both where nothing else can fail.
            process.stderr.write(
                `The bot could not start: ${err instanceof Error ? err.message : String(err)} (and its escalation failed: ${e instanceof Error ? e.message : String(e)})\n`,
            );
        }
    };
    let result: Promise<unknown>;
    try {
        result = Promise.resolve(start());
    } catch (err) {
        // Plan 28-11 (QUAL-01): a synchronous throw is handled one microtask later, as the rejection was.
        return Promise.resolve().then(() => {
            failed(err);
        });
    }
    return result.then(() => undefined, failed);
}

function noWalletError(): Error & { code: string } {
    // Fixed text on purpose: ethers errors can quote the rejected value, which is the key.
    const err = new Error('PRIVATE_KEY is missing or is not a valid private key. Set it in .env, then start again.') as Error & { code: string };
    err.code = 'MAIN_NO_WALLET';
    return err;
}

function vitestSetError(): Error & { code: string } {
    const err = new Error(
        'VITEST is set in the environment or in .env. It switches the bot to a temporary test database and mutes ' +
            'Telegram alerts, so it must never be set on a real start. Remove it, then start again.',
    ) as Error & { code: string };
    err.code = 'MAIN_VITEST_SET';
    return err;
}

/** Accepts exactly what `new ethers.Wallet(key)` accepts, so the lock key is the bot's wallet. */
function walletAddress(env: NodeJS.ProcessEnv): string {
    const raw = env.PRIVATE_KEY;
    if (typeof raw !== 'string') throw noWalletError();
    const key = raw.startsWith('0x') ? raw : `0x${raw}`;
    if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw noWalletError();
    try {
        return computeAddress(key).toLowerCase();
    } catch {
        throw noWalletError();
    }
}

/**
 * Takes the lock for this wallet, refuses while an older build's per-user lock is held or another
 * process has the database open (D-636), then starts the bot. Any lock or check error propagates (NAC-07).
 *
 * Phase 24 plan 24-06 (D-01, review L152@0b6e6a0): runMain owns the asynchronous start. startBot is
 * still called synchronously on the line after the lock (the lock-before-start order), through
 * observeStart, which attaches the startup-failure escalation (opts.onStartupFailure, default
 * escalateStartupFailure) before runMain returns; the observed promise is returned as `started`, so
 * no caller of runMain can discard a failed start.
 */
export function runMain(opts: RunMainOptions): { lockFile: string; address: string; started: Promise<void> } {
    if (opts.env.VITEST) throw vitestSetError();
    const address = walletAddress(opts.env);
    const { lockFile } = acquireProcessLock(opts.lockDir, address);
    refuseIfLegacyPerUserLockHeld(opts.legacyLockDirs, address);
    refuseIfDatabaseOpenElsewhere(opts.dbPath);
    const started = observeStart(() => opts.startBot(), opts.onStartupFailure ?? escalateStartupFailure);
    return { lockFile, address, started };
}

function refusalText(err: unknown): string {
    const code = (err as { code?: unknown } | null | undefined)?.code;
    const message = err instanceof Error ? err.message : String(err);
    if (
        code === 'PROCESS_LOCK_HELD' ||
        code === 'PROCESS_LOCK_MECHANISM' ||
        code === 'DB_OPEN_ELSEWHERE' ||
        code === 'MAIN_NO_WALLET' ||
        code === 'MAIN_VITEST_SET' ||
        code === 'MAIN_BAD_ARGS'
    ) {
        return `Refusing to start [${code}]: ${message}\n`;
    }
    // Anything else is a failure while loading the bot, where the stack is what diagnoses it.
    const detail = err instanceof Error && err.stack ? err.stack : message;
    return `The bot could not start: ${detail}\n`;
}

if (import.meta.main) {
    try {
        // Plan 27-19 (D-08, AC-30): the config init first, before the command line is read: .env into
        // process.env once, under whatever the shell set, with LOG_LEVEL held back (D-03). A refusal is
        // written to stderr by the catch below (the logger is not initialized before the lock).
        initConfig({ holdBack: ['LOG_LEVEL'] });
        const env = loadedEnv();
        // Plan 24-13 (D-24): the command line is checked before the lock is taken (a refused command
        // starts nothing); the deliberate-buy instruction goes to the bot after the lock.
        const { deliberateBuy } = parseMainArgs(process.argv.slice(2), env);
        runMain({
            env,
            lockDir: defaultLockDir(),
            legacyLockDirs: legacyPerUserLockDirs(),
            dbPath: bootDbPath(env),
            startBot: async () => {
                // Plan 27-18 (D-15): the logger first, right after the lock and before the bot's modules load
                // (one of them logs a missing setting as it loads), at today's level: LOG_LEVEL from the
                // shell, never from .env (the loader above held it back, D-03; OD-10 is Phase 29).
                const { initLogger, logger } = await import('../infra/logger.ts');
                initLogger({ level: env.LOG_LEVEL });
                // Loaded here, after the lock, so nothing stateful runs before it. Its promise is
                // returned to runMain, which escalates a failed load or start (Phase 24 plan 24-06, D-01).
                const bot = await import('./orchestrator.ts');
                // Plan 27-19 (D-08, AC-21): the settings validation, which ran as the bot's modules loaded (its module
                // first), now right after they load: one fatal line on the root logger and exit 1 on a refusal.
                bot.validateBootSettings(logger);
                // Plan 27-18 (D-08): the database opens here, after the bot's modules loaded (it opened as they
                // loaded before) and before the start, on the path bootDbPath probed: DB_PATH from the environment,
                // and never the Vitest branch (runMain refused a set VITEST).
                bot.initDb({ path: env.DB_PATH, vitest: !!env.VITEST });
                // Plan 27-19 (D-08, AC-22): the risk limits, the exit config and the API (the session sweep and the
                // package version), each read once here, where their modules read them as they loaded before (no
                // module logs or reads a setting in between); before the start, so before the API server starts.
                bot.initRiskConfig();
                bot.initExitConfig();
                bot.initApi();
                return bot.startMultiChainBot(deliberateBuy ? { deliberateBuy } : {});
            },
        });
    } catch (err) {
        process.stderr.write(refusalText(err));
        process.exit(1);
    }
}
