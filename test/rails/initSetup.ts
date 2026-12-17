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
//   - The modules are imported dynamically inside the hook, never at the top of this file: a static
//     import would load the real module before the test file's mocks are registered.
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

import { beforeAll, vi } from 'vitest';

/** One explicit-init module: how to load it, its init function's name, its state query's name, and its init call. */
interface InitModule {
    readonly name: string;
    readonly load: () => Promise<Record<string, unknown>>;
    readonly init: string;
    readonly initialized: string;
    readonly run: (mod: Record<string, unknown>) => void;
}

/** The explicit-init modules, in the entries' init order. */
const INIT_MODULES: readonly InitModule[] = [];

/** Test files (repository-relative, forward slashes) that drive init() themselves. */
const OPT_OUT: ReadonlySet<string> = new Set<string>([]);

function isRealModule(mod: Record<string, unknown>, fn: string): boolean {
    // `in` is safe on a factory mock (reading a missing export from one throws); an automock's
    // function is a mock function.
    return fn in mod && typeof mod[fn] === 'function' && !vi.isMockFunction(mod[fn]);
}

async function initIfUnset(m: InitModule): Promise<void> {
    const mod = await m.load();
    if (!isRealModule(mod, m.init) || !isRealModule(mod, m.initialized)) return;
    if ((mod[m.initialized] as () => boolean)()) return;
    m.run(mod);
}

/** Initialize every explicit-init module of the current module registry that is real and not yet initialized. */
export async function initForTest(): Promise<void> {
    for (const m of INIT_MODULES) await initIfUnset(m);
}

function forwardSlashes(file: string): string {
    return file.replaceAll('\\', '/');
}

// Vitest 5 reads a hook's first parameter as its fixtures and needs an object pattern there; the file task is the second.
beforeAll(async ({}, suite) => {
    const file = forwardSlashes((suite as { filepath?: string }).filepath ?? '');
    if (file.includes('/test/realpath/')) return;
    for (const p of OPT_OUT) if (file.endsWith(`/${p}`)) return;
    await initForTest();
});
