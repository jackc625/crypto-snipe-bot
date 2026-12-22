// test/unit/mainEntry.test.ts
//
// Phase 22 plan 22-13 (SAFE-04, D-07, NAC-07): the boot entry. runMain is called with a fake
// startBot; src/main.ts and src/bot.ts are never run as programs and bot.ts is never imported.
// Case order matters: a successful acquire pins the lock for the rest of this worker's life,
// so the success case runs last among the lock cases.

import { must } from '../helpers/must.ts';
import { afterAll, describe, expect, it } from 'vitest';
import { computeAddress } from 'ethers';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { isBuiltin } from 'node:module';
import * as ts from 'typescript';
import { killProcessTree, readSentinels, spawnRailedChild, spawnRailedChildAsync } from '../rails/spawnRailedChild.ts';
import { consoleCallCount, loadRepoModules, moduleExporting, resolveSpecifier, type RepoModule } from '../helpers/sourceGraph.ts';
import { runMain } from '../../src/app/main.ts';
import { acquireProcessLock, tryAcquireThenRelease } from '../../src/infra/processLock.ts';
import { readNow } from '../../src/infra/guardReads.ts';

const CHILD_TEST_TIMEOUT_MS = 120_000;
const FIXTURE = 'test/integration/fixtures/lockHolder.ts';
const CHILD_ARGS = [FIXTURE];
const PIN = Symbol.for('crypto-snipe-bot.processLock');

const KEY = must(readSentinels().PRIVATE_KEY, 'the sentinel PRIVATE_KEY');
const ADDRESS = computeAddress(KEY).toLowerCase();

const tempDirs: string[] = [];

function tempDir(): string {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-main-entry-'));
    tempDirs.push(d);
    return d;
}

afterAll(() => {
    // The pin would otherwise outlive this file in a reused worker and keep the temp file open.
    const pinned = globalThis as unknown as Record<symbol, { db: { close(): void } } | undefined>;
    pinned[PIN]?.db.close();
    Reflect.deleteProperty(pinned, PIN);
    for (const d of tempDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/**
 * Plan 24-31 (D-636): runMain's older-build lock folders (a temp folder) and the database it probes (a
 * path in a temp folder where no file exists, so the probe has nothing to open).
 */
function bootChecks(): { legacyLockDirs: string[]; dbPath: string } {
    return { legacyLockDirs: [tempDir()], dbPath: path.join(tempDir(), 'absent.db') };
}

function failure(fn: () => unknown): Error & { code?: string } {
    try {
        fn();
    } catch (err) {
        return err as Error & { code?: string };
    }
    throw new Error('expected the call to throw');
}

// Plan 23-31 (CHAR-06): tests (4), (5) and (6) used to parse src/main.ts, src/bot.ts and
// src/guards/directEntry.ts by name. They now find each module by the symbol it exports, in a
// directory walk of src/ (test/helpers/sourceGraph.ts), and check what a real load does where a
// load can show it: a railed child loads the module and test/integration/fixtures/
// loadedModulesProbe.ts records which repo modules came with it. What only a start of the program
// could show (which modules read import.meta.main or start the bot at load, and that the boot files
// write no console output) stays a check of the parsed modules, still found by symbol (27-13, D-20).
const PROBE = 'test/integration/fixtures/loadedModulesProbe.ts';

interface LoadRecord {
    loaded: { file: string; exports: string[] }[];
}

/** The repo modules a railed child loads with `file`, besides the probe and the rails themselves. */
function loadedWith(file: string): { status: number | null; output: string; loaded: LoadRecord['loaded'] } {
    const out = path.join(tempDir(), 'loaded.json');
    const r = spawnRailedChild(process.execPath, [PROBE, out, file], { timeoutMs: 110_000 });
    const output = r.stdout + r.stderr;
    const loaded = fs.existsSync(out) ? (JSON.parse(fs.readFileSync(out, 'utf8')) as LoadRecord).loaded : [];
    return { status: r.status, output, loaded: loaded.filter((m) => m.file !== PROBE && !m.file.startsWith('test/rails/')) };
}

function walk(node: ts.Node, visit: (n: ts.Node) => void): void {
    visit(node);
    ts.forEachChild(node, (c) => {
        walk(c, visit);
    });
}

function isIdentifierCall(node: ts.Node, name: string): node is ts.CallExpression {
    return ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name;
}

/**
 * Plan 27-19 (D-08, D-03, AC-30): whether `call` is the config init with LOG_LEVEL held back, the variant
 * the boot entry uses: `initConfig({ holdBack: ['LOG_LEVEL'] })`.
 */
function isHoldBackLogLevelInit(call: ts.CallExpression): boolean {
    if (!isIdentifierCall(call, 'initConfig') || call.arguments.length !== 1) return false;
    const arg = must(call.arguments[0], 'the config init argument');
    return (
        ts.isObjectLiteralExpression(arg) &&
        arg.properties.some(
            (p) =>
                ts.isPropertyAssignment(p) &&
                ts.isIdentifier(p.name) &&
                p.name.text === 'holdBack' &&
                ts.isArrayLiteralExpression(p.initializer) &&
                p.initializer.elements.some((e) => ts.isStringLiteralLike(e) && e.text === 'LOG_LEVEL'),
        )
    );
}

let srcModules: Map<string, RepoModule> | undefined;
function src(): Map<string, RepoModule> {
    srcModules ??= loadRepoModules(['src']);
    return srcModules;
}

describe('SAFE-04 boot entry', () => {
    it(
        '(2) a held lock throws PROCESS_LOCK_HELD and never starts the bot, with or without the 0x prefix',
        async () => {
            const lockDir = tempDir();
            const holder = spawnRailedChildAsync(process.execPath, [...CHILD_ARGS, lockDir, ADDRESS], { timeoutMs: 110_000 });
            const pid = holder.pid as number;
            try {
                await new Promise<void>((resolve, reject) => {
                    let out = '';
                    holder.stdout?.on('data', (c: Buffer) => {
                        out += c.toString('utf8');
                        if (out.includes('ACQUIRED')) resolve();
                    });
                    holder.once('close', () => {
                        reject(new Error(`holder exited early: ${out}`));
                    });
                });
                let started = 0;
                const startBot = (): void => {
                    started += 1;
                };
                expect(failure(() => runMain({ env: { PRIVATE_KEY: KEY }, lockDir, ...bootChecks(), startBot })).code).toBe('PROCESS_LOCK_HELD');
                // new ethers.Wallet accepts a key without 0x; the lock must key the same wallet.
                expect(failure(() => runMain({ env: { PRIVATE_KEY: KEY.slice(2) }, lockDir, ...bootChecks(), startBot })).code).toBe('PROCESS_LOCK_HELD');
                expect(started).toBe(0);
            } finally {
                killProcessTree(pid);
                await new Promise<void>((resolve) => {
                    if (holder.exitCode !== null) resolve();
                    else
                        holder.once('close', () => {
                            resolve();
                        });
                });
            }
        },
        CHILD_TEST_TIMEOUT_MS,
    );

    it('(3) a lock-mechanism error throws PROCESS_LOCK_MECHANISM and never starts the bot (NAC-07)', () => {
        const dir = tempDir();
        const notAFolder = path.join(dir, 'regular-file');
        fs.writeFileSync(notAFolder, 'x');
        let started = 0;
        const err = failure(() =>
            runMain({
                env: { PRIVATE_KEY: KEY },
                lockDir: notAFolder,
                ...bootChecks(),
                startBot: () => {
                    started += 1;
                },
            }),
        );
        expect(err.code).toBe('PROCESS_LOCK_MECHANISM');
        expect(started).toBe(0);
    });

    it('a set VITEST refuses the start before the lock is touched and never starts the bot (review WR-01)', () => {
        const lockDir = path.join(tempDir(), 'locks');
        let started = 0;
        const err = failure(() =>
            runMain({
                env: { PRIVATE_KEY: KEY, VITEST: 'true' },
                lockDir,
                ...bootChecks(),
                startBot: () => {
                    started += 1;
                },
            }),
        );
        expect(err.code).toBe('MAIN_VITEST_SET');
        expect(started).toBe(0);
        expect(fs.existsSync(lockDir)).toBe(false);
    });

    // Plan 25-15 (CLEAN-04): the private .env reader of review WR-03 is gone; the boot entry's first
    // import loads .env through the shared loader. Its rules (the shell wins, a second load does
    // nothing, LOG_LEVEL held back) are covered by test/unit/env/loadEnv.test.ts.

    it('a missing or invalid PRIVATE_KEY throws MAIN_NO_WALLET, never quotes the value, and never starts the bot', () => {
        const dir = tempDir();
        const cases: Record<string, string | undefined>[] = [
            {},
            { PRIVATE_KEY: '' },
            { PRIVATE_KEY: 'zz-not-a-key-value' },
            { PRIVATE_KEY: `0x${'ab'.repeat(33)}` },
        ];
        let started = 0;
        for (const env of cases) {
            const err = failure(() =>
                runMain({
                    env,
                    lockDir: dir,
                    ...bootChecks(),
                    startBot: () => {
                        started += 1;
                    },
                }),
            );
            expect(err.code).toBe('MAIN_NO_WALLET');
            expect(err.message).not.toContain('zz-not-a-key-value');
            expect(err.message).not.toContain('abab');
            expect((err as { cause?: unknown }).cause).toBeUndefined();
        }
        expect(started).toBe(0);
        expect(fs.readdirSync(dir)).toEqual([]);
    });

    // Plan 23-31: was "(4) src/main.ts imports nothing stateful and loads the bot only inside
    // startBot, after the lock", a parse of src/main.ts by name. "After the lock" is now carried by
    // test (1), which watches a real second process being refused while the bot starts (shown RED in
    // plan 23-31 by the in-memory mutant main-starts-before-lock; that runner was deleted in 28-03).
    it(
        '(4) the boot entry imports nothing stateful and loads the bot only inside startBot',
        () => {
            const mods = src();
            const entry = moduleExporting(mods, 'runMain');
            const lock = moduleExporting(mods, 'acquireProcessLock');
            const bot = moduleExporting(mods, 'startMultiChainBot');
            // Plan 27-19 (D-08, AC-30; was plan 25-15's legacy-log-order env entry module, deleted): the env
            // loader, which exports the config init, and its named init errors.
            const envLoader = moduleExporting(mods, 'initConfig');
            const initErrors = moduleExporting(mods, 'NotInitializedError');
            // Plan 26-03 (R13, AC-28 with D-17 item 4): the bot's Node floor, checked when it loads.
            const nodeFloor = moduleExporting(mods, 'BOT_NODE_FLOOR');

            // The first statement is a side-effect-only import: the Node floor.
            const first = must(entry.sf.statements[0], 'the first statement of the entry');
            expect(ts.isImportDeclaration(first), first.getText(entry.sf)).toBe(true);
            expect((first as ts.ImportDeclaration).importClause, first.getText(entry.sf)).toBeUndefined();
            expect(resolveSpecifier(entry.file, ((first as ts.ImportDeclaration).moduleSpecifier as ts.StringLiteral).text)).toBe(nodeFloor.file);

            // Then the config init, with LOG_LEVEL held back (D-03), as the first statement of the program
            // block (inside its try), before the command line is parsed.
            const program = entry.sf.statements.find(
                (s): s is ts.IfStatement =>
                    ts.isIfStatement(s) &&
                    ts.isPropertyAccessExpression(s.expression) &&
                    s.expression.name.text === 'main' &&
                    ts.isMetaProperty(s.expression.expression),
            );
            expect(program, 'the entry has an import.meta.main program block').toBeDefined();
            const tryBlock = must((must(program, 'the program block').thenStatement as ts.Block).statements[0], 'the first statement of the program block');
            expect(ts.isTryStatement(tryBlock), 'the program block opens with a try').toBe(true);
            const body = (tryBlock as ts.TryStatement).tryBlock.statements;
            const initAt = body.findIndex((s) => ts.isExpressionStatement(s) && ts.isCallExpression(s.expression) && isHoldBackLogLevelInit(s.expression));
            expect(initAt, "the program block's first statement is initConfig({ holdBack: ['LOG_LEVEL'] })").toBe(0);
            let parsedAt = -1;
            body.forEach((s, i) => {
                walk(s, (n) => {
                    if (parsedAt === -1 && isIdentifierCall(n, 'parseMainArgs')) parsedAt = i;
                });
            });
            expect(parsedAt, 'the command line is parsed after the config init').toBeGreaterThan(initAt);

            // A real load of the boot entry brings in exactly the Node floor, the env loader (with its named
            // init errors) and the lock: no database, notifier or logger, and not the bot. The record is in
            // load order: the floor first, then the env loader, then the lock.
            const run = loadedWith(entry.file);
            expect(run.status, run.output).toBe(0);
            expect(run.loaded.map((m) => m.file)).toEqual([entry.file, nodeFloor.file, envLoader.file, initErrors.file, lock.file]);

            // Only a start of the program reaches startBot, so where the bot is loaded is checked
            // on the parsed entry: its import() calls are inside the function given as startBot; the
            // last names the module that exports startMultiChainBot, and the one before it the logger,
            // initialized there before the bot's modules load (plan 27-18, D-15). It has no require() to load with.
            const dynamicImports: ts.CallExpression[] = [];
            const requires: string[] = [];
            walk(entry.sf, (n) => {
                if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) dynamicImports.push(n);
                if (ts.isIdentifier(n) && (n.text === 'require' || n.text === 'createRequire')) requires.push(n.getText(entry.sf));
            });
            expect(requires).toEqual([]);
            const logger = moduleExporting(mods, 'initLogger');
            expect(dynamicImports.map((c) => resolveSpecifier(entry.file, (c.arguments[0] as ts.StringLiteral).text))).toEqual([logger.file, bot.file]);
            for (const call of dynamicImports) {
                let scope: ts.Node = call;
                while (!ts.isArrowFunction(scope) && !ts.isFunctionExpression(scope)) scope = scope.parent;
                const property = scope.parent;
                expect(ts.isPropertyAssignment(property) && property.name.getText(entry.sf)).toBe('startBot');
            }
        },
        CHILD_TEST_TIMEOUT_MS,
    );

    // Phase 27 plan 27-13 (D-20, STRUCT-04, NAC-6): the direct-entry guard is deleted, because the bot
    // module is no longer a program and the boot entry is the only one. (5) was "src/bot.ts: the first
    // statement is the direct-entry guard and import.meta.main refuses" and (6) was "directEntry.ts
    // imports only fs and path; neither boot file calls console". Starting a program is the one thing
    // this cannot run, so (5) checks every src module as parsed, each found by what it does.
    it(
        '(5) importing any module but the boot entry starts nothing: only the entry reads import.meta.main, and no module calls the start at load',
        () => {
            const mods = src();
            const entry = moduleExporting(mods, 'runMain');
            const bot = moduleExporting(mods, 'startMultiChainBot');

            // import.meta.main is true only for the file the process was started from. The boot entry
            // is the only module that reads it, so starting any other module runs its module scope only.
            const readers = [...mods.values()]
                .filter((m) => {
                    let reads = false;
                    walk(m.sf, (n) => {
                        if (ts.isPropertyAccessExpression(n) && n.name.text === 'main' && ts.isMetaProperty(n.expression) && n.expression.name.text === 'meta')
                            reads = true;
                    });
                    return readNow(() => reads);
                })
                .map((m) => m.file);
            expect(readers).toEqual([entry.file]);

            // No module's own top level (outside its functions and classes) calls the bot's start or the
            // boot entry's runMain, so an import alone never starts the bot. The entry's call is under
            // its import.meta.main block, read above.
            const startNames = new Set(['startMultiChainBot', 'runMain']);
            const loadTimeStarts: string[] = [];
            for (const m of mods.values()) {
                if (m.file === entry.file) continue;
                const visit = (n: ts.Node): void => {
                    if (ts.isFunctionLike(n) || ts.isClassLike(n)) return;
                    if (ts.isCallExpression(n)) {
                        const callee = n.expression;
                        const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : '';
                        if (startNames.has(name)) loadTimeStarts.push(`${m.file}: ${n.getText(m.sf)}`);
                    }
                    ts.forEachChild(n, visit);
                };
                for (const s of m.sf.statements) visit(s);
            }
            expect(loadTimeStarts).toEqual([]);
            // The bot's start is a function of the bot module, never of the entry: the entry only loads it.
            expect(bot.file).not.toBe(entry.file);
        },
        // The walk builds one program over src/ once per file run (whichever of (4)-(6) runs first):
        // 0.5 to 0.6 s alone; an explicit limit because the unit default is 5 s.
        60_000,
    );

    it(
        '(6) the Node floor, the boot entry first import, loads only Node built-ins; neither boot file calls console',
        () => {
            const mods = src();
            const entry = moduleExporting(mods, 'runMain');
            const nodeFloor = moduleExporting(mods, 'BOT_NODE_FLOOR');

            // The floor runs before the env loader and the lock (test (4)), so it must not bring in
            // anything stateful: a real load of it brings in no other repo module ...
            const run = loadedWith(nodeFloor.file);
            expect(run.status, run.output).toBe(0);
            expect(run.loaded.map((m) => m.file)).toEqual([nodeFloor.file]);
            // ... and it names only Node built-ins, which a record of repo modules cannot show.
            expect(nodeFloor.specifiers.filter((s) => !isBuiltin(s))).toEqual([]);

            // Writing to the console would need the program to run its refusal paths, so the two boot
            // files, found by symbol, are checked as parsed.
            expect(consoleCallCount(nodeFloor.sf)).toBe(0);
            expect(consoleCallCount(entry.sf)).toBe(0);
        },
        CHILD_TEST_TIMEOUT_MS,
    );

    it(
        '(1) starts the bot exactly once, only after the lock is held',
        () => {
            const lockDir = tempDir();
            let calls = 0;
            let contenderOut = '';
            const result = runMain({
                env: { PRIVATE_KEY: KEY },
                lockDir,
                ...bootChecks(),
                startBot: () => {
                    calls += 1;
                    // A real second process proves the lock is already held at this moment.
                    contenderOut = spawnRailedChild(process.execPath, [...CHILD_ARGS, lockDir, ADDRESS, '--hold-ms', '0'], { timeoutMs: 110_000 }).stdout;
                },
            });
            expect(calls).toBe(1);
            expect(contenderOut).toContain('REFUSED PROCESS_LOCK_HELD');
            expect(result.address).toBe(ADDRESS);
            expect(result.lockFile).toBe(path.join(lockDir, `${ADDRESS}.lock`));

            // The one handle stays the one handle: Linux drops the lock if a second opens and closes.
            expect(failure(() => acquireProcessLock(lockDir, ADDRESS))).toMatchObject({ code: 'PROCESS_LOCK_MECHANISM' });
            expect(failure(() => tryAcquireThenRelease(lockDir, ADDRESS))).toMatchObject({ code: 'PROCESS_LOCK_MECHANISM' });
        },
        CHILD_TEST_TIMEOUT_MS,
    );
});
