// src/main.ts
//
// Phase 22 plan 22-13: SAFE-04 / D-07. The bot's only entry point: load env, derive the wallet
// address, take the single-instance lock synchronously, and only then load src/bot.ts and start
// it. A static import here would run before the lock, so this file imports nothing stateful
// (no config, DB, notifier, logger or bot); a source test enforces that. Early refusals write
// to stderr directly because the logger must not load before the lock.
//
// Run with `npx ts-node src/main.ts` or `npm start`. preflight, pause and resume do not take the
// lock and work while it is held.
//
// Phase 24 plan 24-13 (AUD-BUY-001, OD-26, D-24): a deliberate buy is a one-shot instruction on the
// command line, `npm start -- --deliberate-buy --chain eth --token <0x…> --amount <eth>`, parsed here
// with node:util parseArgs (strict: an unknown flag or a stray argument refuses), checked (the chain
// enabled, the token a valid address, the amount a positive decimal), and handed to startMultiChainBot
// after the lock. It is never written to .env, config or the database, so a later plain start can never
// buy. scripts/deliberate-buy.ts is a thin launcher of this command.

import * as dotenv from 'dotenv';
import { parseArgs } from 'node:util';
import { computeAddress, getAddress, parseEther } from 'ethers';
import { acquireProcessLock, defaultLockDir } from './utils/processLock';

/** The deliberate-buy instruction parsed from the command line (the shape src/bot.ts DeliberateBuyInstruction takes). */
export interface DeliberateBuyArgs {
    chain: string;
    token: string;
    amountWei: bigint;
    amountText: string;
}

function badArgs(message: string): Error & { code: string } {
    const err = new Error(
        `${message}. Usage: npm start -- --deliberate-buy --chain <enabled chain> --token <0x token address> --amount <native amount, e.g. 0.01>`,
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
    const enabled = (env.ENABLED_CHAINS || 'eth').split(',').map((c) => c.trim().toLowerCase()).filter(Boolean);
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

export interface RunMainOptions {
    env: NodeJS.ProcessEnv;
    lockDir: string;
    /**
     * Starts the bot. Called synchronously, right after the lock is taken, before runMain returns.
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
    let result: Promise<unknown>;
    try {
        result = Promise.resolve(start());
    } catch (err) {
        result = Promise.reject(err);
    }
    return result.then(
        () => undefined,
        (err: unknown) => {
            try {
                onFailure(err);
            } catch (e) {
                // The failure handler itself failed: report both where nothing else can fail.
                process.stderr.write(`The bot could not start: ${err instanceof Error ? err.message : String(err)} (and its escalation failed: ${e instanceof Error ? e.message : String(e)})\n`);
            }
        },
    );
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

/**
 * The environment the start decision uses: the .env values under whatever the shell set, the
 * same result as dotenv's own merge. They go into a private object so process.env stays exactly
 * as it was: every module the bot loads afterwards sees the boot order it always did, including
 * logger.ts reading LOG_LEVEL before config.ts loads .env. The path is a test seam only.
 */
export function readStartEnv(envPath?: string): NodeJS.ProcessEnv {
    const fromFile: Record<string, string> = {};
    if (envPath !== undefined || !process.env.VITEST) {
        dotenv.config({ path: envPath, processEnv: fromFile, quiet: true });
    }
    return { ...fromFile, ...process.env };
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
 * Takes the lock for this wallet, then starts the bot. Any lock error propagates (NAC-07).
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
    const started = observeStart(() => opts.startBot(), opts.onStartupFailure ?? escalateStartupFailure);
    return { lockFile, address, started };
}

function refusalText(err: unknown): string {
    const code = (err as { code?: unknown } | null | undefined)?.code;
    const message = err instanceof Error ? err.message : String(err);
    if (code === 'PROCESS_LOCK_HELD' || code === 'PROCESS_LOCK_MECHANISM' || code === 'MAIN_NO_WALLET' || code === 'MAIN_VITEST_SET' || code === 'MAIN_BAD_ARGS') {
        return `Refusing to start [${code}]: ${message}\n`;
    }
    // Anything else is a failure while loading the bot, where the stack is what diagnoses it.
    const detail = err instanceof Error && err.stack ? err.stack : message;
    return `The bot could not start: ${detail}\n`;
}

if (require.main === module) {
    try {
        const env = readStartEnv();
        // Plan 24-13 (D-24): the command line is checked before the lock is taken (a refused command
        // starts nothing); the deliberate-buy instruction goes to the bot after the lock.
        const { deliberateBuy } = parseMainArgs(process.argv.slice(2), env);
        runMain({
            env,
            lockDir: defaultLockDir(),
            startBot: () => {
                // Loaded here, after the lock, so nothing stateful runs before it. Its promise is
                // returned to runMain, which escalates a failed start (Phase 24 plan 24-06, D-01).
                const bot = require('./bot') as { startMultiChainBot: (opts?: { deliberateBuy?: DeliberateBuyArgs }) => unknown };
                return bot.startMultiChainBot(deliberateBuy ? { deliberateBuy } : {});
            },
        });
    } catch (err) {
        process.stderr.write(refusalText(err));
        process.exit(1);
    }
}
