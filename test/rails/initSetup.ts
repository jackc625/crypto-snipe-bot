// test/rails/initSetup.ts
//
// Phase 27 plan 27-18 (STRUCT-04; CONTEXT D-09, D-14; RESEARCH "D-09: The Four Confirmations"): tests get
// initialized modules from this shared setup. Each explicit-init module (D-08) keeps its state unset
// until its init() runs; the entries call the inits, and a test file gets them here.
//
//   - The setup entry of the unit, integration and fork projects, listed after the rails
//     (test/rails/setup.cjs, test/rails/setup-fork.cjs) in vitest.config.ts. It registers one
//     beforeAll per test file, which runs after the file's hoisted vi.mock calls and its static
//     imports, so what each test sees is what it saw when the modules opened at import.
//   - Only a module the test file's own graph loaded is initialized: a module this setup loaded itself
//     would add what the test never saw (a fresh test database and its migration log lines, a module a
//     file's logger mock cannot serve). Loaded means evaluated in the worker's module registry
//     (Vitest's evaluatedModules; the setup fails loudly if that internal moves). The module is then
//     imported dynamically inside the hook, never at the top of this file: a static import would load
//     the real module before the test file's mocks are registered.
//   - A module is initialized only when it is real and its state is unset, read through the module's
//     own exported state query, never by catching AlreadyInitializedError (no lazy auto-init,
//     D-ROLLBACK). A factory mock without the init function, or an automock (whose init is a mock
//     function), is left alone; a partial mock that spreads the real module is initialized.
//   - Each init gets today's inputs: the settings the module read when it loaded, from process.env
//     at the time of the hook (the rails scrubbed it and loaded test/.env.test; a test file's own
//     top-level or hoisted assignment is already made).
//   - OPT_OUT: test files that drive init() themselves (the AC-23 and AC-24 checks), keyed by the
//     file path from the hook's suite argument. The real-path project does not list this setup
//     (test/realpath/harness/world.ts loadGraph owns init there, D-14), and a real-path file that
//     imports initForTest from here is skipped by its path too.
//   - initForTest(): the same inits for the current module registry. A file that calls
//     vi.resetModules() and imports the graph again gets a fresh, uninitialized module, so it calls
//     `await initForTest()` after each re-import (D-14, RESEARCH Pitfall 2).

import { fileURLToPath } from 'node:url';
import { beforeAll, vi } from 'vitest';

/**
 * One explicit-init module: the file that holds its state (loaded or not), how to load its surface, its init
 * function's name, its state query's name, and its init call.
 */
interface InitModule {
    readonly name: string;
    readonly stateFile: string;
    readonly load: () => Promise<Record<string, unknown>>;
    readonly init: string;
    readonly initialized: string;
    readonly run: (mod: Record<string, unknown>) => void;
}

/** The explicit-init modules, in the entries' init order. */
const INIT_MODULES: readonly InitModule[] = [
    {
        // Plan 27-19 (D-08, AC-30): the config init, first as in every entry. Under Vitest the loader skips the
        // .env file (its VITEST gate), so this loads nothing; the rails gave process.env the inert test env.
        name: 'config',
        stateFile: srcFile('config/loadEnv.ts'),
        load: () => import('../../src/config/loadEnv.ts'),
        init: 'initConfig',
        initialized: 'isConfigInitialized',
        run: (mod) => {
            (mod.initConfig as (o: Record<string, never>) => void)({});
        },
    },
    {
        // D-15: the level the logger read from LOG_LEVEL when it loaded. First: the database's init can log.
        name: 'logger',
        stateFile: srcFile('infra/logger.ts'),
        load: () => import('../../src/infra/logger.ts'),
        init: 'initLogger',
        initialized: 'isLoggerInitialized',
        run: (mod) => {
            (mod.initLogger as (o: { level: string | undefined }) => void)({ level: process.env.LOG_LEVEL });
        },
    },
    {
        // D-08, D-16: the path the database module computed when it loaded: DB_PATH, or under Vitest a fresh temp
        // test database (resolveDbPath's Vitest branch), created and migrated by initDb as it was at import.
        name: 'database',
        stateFile: srcFile('infra/db/connection.ts'),
        load: () => import('../../src/infra/db/index.ts'),
        init: 'initDb',
        initialized: 'isDbInitialized',
        run: (mod) => {
            (mod.initDb as (o: { path: string | undefined; vitest: boolean }) => void)({ path: process.env.DB_PATH, vitest: !!process.env.VITEST });
        },
    },
    {
        // Plan 27-19 (D-08): the risk limits the risk gate read from process.env when it loaded.
        name: 'risk config',
        stateFile: srcFile('risk/riskConfig.ts'),
        load: () => import('../../src/risk/riskConfig.ts'),
        init: 'initRiskConfig',
        initialized: 'isRiskConfigInitialized',
        run: (mod) => {
            (mod.initRiskConfig as () => void)();
        },
    },
    {
        // Plan 27-19 (D-08, D-16): the exit config the exit module built from process.env when it loaded.
        name: 'exit config',
        stateFile: srcFile('exit/config.ts'),
        load: () => import('../../src/exit/config.ts'),
        init: 'initExitConfig',
        initialized: 'isExitConfigInitialized',
        run: (mod) => {
            (mod.initExitConfig as () => void)();
        },
    },
    {
        // Plan 27-19 (D-08): the API's package version and session sweep, which its modules set up when they loaded.
        name: 'api',
        stateFile: srcFile('api/init.ts'),
        load: () => import('../../src/api/init.ts'),
        init: 'initApi',
        initialized: 'isApiInitialized',
        run: (mod) => {
            (mod.initApi as () => void)();
        },
    },
];

/** Test files (repository-relative, forward slashes) that drive init() themselves. */
const OPT_OUT: ReadonlySet<string> = new Set<string>(['test/unit/initGuards.test.ts']);

function isRealModule(mod: Record<string, unknown>, fn: string): boolean {
    // `in` is safe on a factory mock (reading a missing export from one throws); an automock's
    // function is a mock function.
    return fn in mod && typeof mod[fn] === 'function' && !vi.isMockFunction(mod[fn]);
}

function forwardSlashes(file: string): string {
    return file.replaceAll('\\', '/');
}

function comparable(file: string): string {
    const f = forwardSlashes(file);
    return process.platform === 'win32' ? f.toLowerCase() : f;
}

function srcFile(rel: string): string {
    return comparable(fileURLToPath(new URL(`../../src/${rel}`, import.meta.url)));
}

interface ModuleRegistry {
    idToModuleMap: Map<string, { file?: string; evaluated?: boolean }>;
}

/** Whether the current module registry has evaluated `file` (the test's graph loaded it). */
function isLoaded(file: string): boolean {
    const registry = (globalThis as { __vitest_worker__?: { evaluatedModules?: ModuleRegistry } }).__vitest_worker__?.evaluatedModules;
    if (!registry || !(registry.idToModuleMap instanceof Map)) {
        throw new Error('test/rails/initSetup.ts: the Vitest worker state has no evaluatedModules registry; update isLoaded for this Vitest version');
    }
    for (const node of registry.idToModuleMap.values())
        if (node.evaluated === true && typeof node.file === 'string' && comparable(node.file) === file) return true;
    return false;
}

async function initIfUnset(m: InitModule): Promise<void> {
    if (!isLoaded(m.stateFile)) return;
    const mod = await m.load();
    if (!isRealModule(mod, m.init) || !isRealModule(mod, m.initialized)) return;
    if ((mod[m.initialized] as () => boolean)()) return;
    m.run(mod);
}

/** Initialize every explicit-init module the current module registry loaded that is real and not yet initialized. */
export async function initForTest(): Promise<void> {
    for (const m of INIT_MODULES) await initIfUnset(m);
}

// Vitest 5 reads a hook's first parameter as its fixtures and needs an object pattern there; the file task is the second.
beforeAll(async ({}, suite) => {
    const file = forwardSlashes((suite as { filepath?: string }).filepath ?? '');
    if (file.includes('/test/realpath/')) return;
    for (const p of OPT_OUT) if (file.endsWith(`/${p}`)) return;
    await initForTest();
});
