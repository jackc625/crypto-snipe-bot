// test/rails/probes/duplicateLoadProbe.ts
// Phase 22 plan 22-12 Task 1 — SAFE-03 AC-20 probe. Loads a guarded module a second time in a
// plain Node process and reports what happened. Run ONLY as a railed child through
// test/rails/spawnRailedChild.ts. Phase 26 plan 26-10 (R7): the modules are ES modules, so every load
// here is a dynamic import() of a file URL.
//
// argv: <mode> <module path> [more module paths, mode single only]
//   casing    import the module, then a casing alias of the same path (win32 only; elsewhere
//             prints NOALIAS after confirming the alias path does not exist)
//   junction  import the module, then import it through a temp directory junction (win32) or
//             symlink (others) to the module's folder. Run with --preserve-symlinks, otherwise
//             Node resolves the link back to the real path and there is no second identity.
//   query     import the module, then import the same file with a ?query. Node keeps ES modules by
//             URL and has no way to drop one, so this is how one path is evaluated a second time (it
//             replaces the `cache` mode, which deleted a require.cache entry).
//   single    import each listed module once, the normal load, and print LOADED_ONCE, then the names
//             the modules registered
//
// One result line on stdout, whatever else the loaded modules log:
//   THREW SINGLETON_DUPLICATE <secondIdentity>
//                     only when the first load succeeded, the second threw, err.code is exactly
//                     SINGLETON_DUPLICATE AND err.secondIdentity equals the alias path just loaded
//                     (the alias reached registration)
//   OTHER_ERROR <code> <message first line>
//                     anything else, so an unrelated failure can never pass as a proof; code
//                     SAME_INSTANCE when the second load gave back the first copy, so the mode made no
//                     second load at all
//   LOADED_TWICE | LOADED_ONCE | NOALIAS <path>
// Mode single prints one more line after LOADED_ONCE:
//   REGISTERED <JSON array of names>
//                     every entry of the registry src/guards/singleton.ts keeps on globalThis, sorted
//
// Junction mode rewrites how the ALIASED module's OWN imports resolve, mapping them to the real
// folder. Without that, `../guards/epoch.ts` under a temp junction points at a folder that does not
// exist (review concern L283@e2e59f6), and a module that imports another guarded module would
// trip on that import first, naming the wrong file. The module under test still loads through
// the junction, with the junction path as its `import.meta.filename`.
//
// The junction points into src/. It is removed with unlinkSync (removes the link only) and its
// parent with a non-recursive rmdirSync. NEVER use a recursive delete here: it could walk
// through the link and delete the real source files.

import * as fs from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const core = createRequire(import.meta.filename)('../core.cjs') as { railsStatus(): { dbWrapperInstalled: boolean } };

const MODES = ['casing', 'junction', 'query', 'single'];

function emit(line: string): void {
    fs.writeSync(1, `${line}\n`);
}

function refuse(why: string): never {
    process.stderr.write(`duplicateLoadProbe: ${why}\n`);
    process.exit(3);
}

// Fail-safe order (P3): the modules below import src/utils/db. Under the rails and VITEST=true
// that resolves to a per-worker temp file; refuse to load anything without both.
if (!core.railsStatus().dbWrapperInstalled) refuse('rails DB tripwire not installed; refusing to load src modules');
if (process.env.VITEST !== 'true') refuse('VITEST is not set; refusing to load src modules');

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const args = process.argv.slice(2);
const modeArg = args.at(0);
const modulePaths = args.slice(1);
const firstPath = modulePaths.at(0);
if (modeArg === undefined || !MODES.includes(modeArg) || firstPath === undefined) {
    refuse(`usage: <${MODES.join('|')}> <module path>, got ${JSON.stringify(process.argv.slice(2))}`);
}
const mode: string = modeArg;

const realPaths = modulePaths.map((p) => path.resolve(REPO_ROOT, p));
const realPath = path.resolve(REPO_ROOT, firstPath);

/** Import one file, by its path as given; `query` makes it a URL of its own. */
function load(file: string, query = ''): Promise<unknown> {
    const url = pathToFileURL(file).href + query;
    return import(url);
}

function reportOther(code: unknown, message: unknown): void {
    emit(`OTHER_ERROR ${String(code)} ${String(String(message).split(/\r?\n/)[0])}`);
}

function reportError(err: unknown): void {
    const e = err as { code?: unknown; message?: unknown } | null | undefined;
    reportOther(e?.code, e?.message);
}

async function loadSecond(aliasPath: string, loadAlias: () => Promise<unknown>): Promise<void> {
    let first: unknown;
    try {
        first = await load(realPath);
    } catch (err) {
        reportError(err);
        return;
    }
    let second: unknown;
    try {
        second = await loadAlias();
    } catch (err) {
        const e = err as { code?: unknown; secondIdentity?: unknown } | null | undefined;
        if (e?.code === 'SINGLETON_DUPLICATE' && e.secondIdentity === aliasPath) emit(`THREW SINGLETON_DUPLICATE ${aliasPath}`);
        else reportError(err);
        return;
    }
    if (second === first) reportOther('SAME_INSTANCE', 'the second load gave back the first copy; nothing was loaded twice');
    else emit('LOADED_TWICE');
}

function swapFirstLetterCase(name: string): string {
    const first = name.at(0);
    if (first === undefined) throw new Error('duplicateLoadProbe: the module file name is empty');
    const swapped = first === first.toUpperCase() ? first.toLowerCase() : first.toUpperCase();
    return swapped + name.slice(1);
}

async function runCasing(): Promise<void> {
    const aliasPath = path.join(path.dirname(realPath), swapFirstLetterCase(path.basename(realPath)));
    if (process.platform !== 'win32') {
        if (fs.existsSync(aliasPath)) refuse(`casing alias exists on this filesystem: ${aliasPath}`);
        emit(`NOALIAS ${aliasPath}`);
        return;
    }
    await loadSecond(aliasPath, () => load(aliasPath));
}

async function runQuery(): Promise<void> {
    await loadSecond(realPath, () => load(realPath, '?again=1'));
}

async function runJunction(): Promise<void> {
    const realDir = path.dirname(realPath);
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-dup-probe-'));
    const linkDir = path.join(tempDir, 'alias');
    fs.symlinkSync(realDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir');

    const hook = registerHooks({
        resolve(specifier, context, nextResolve) {
            if (context.parentURL?.startsWith('file:')) {
                const parent = fileURLToPath(context.parentURL);
                if (parent.startsWith(linkDir + path.sep)) {
                    const realParent = path.join(realDir, path.relative(linkDir, parent));
                    return nextResolve(specifier, { ...context, parentURL: pathToFileURL(realParent).href });
                }
            }
            return nextResolve(specifier, context);
        },
    });

    // Also on 'exit': a module that ends the process, or a load that never settles, skips the finally.
    let removed = false;
    const removeLink = (): void => {
        if (removed) return;
        removed = true;
        fs.unlinkSync(linkDir);
        fs.rmdirSync(tempDir);
    };
    process.on('exit', removeLink);

    try {
        const aliasPath = path.join(linkDir, path.basename(realPath));
        await loadSecond(aliasPath, () => load(aliasPath));
    } finally {
        hook.deregister();
        removeLink();
    }
}

async function runSingle(): Promise<void> {
    try {
        for (const p of realPaths) await load(p);
    } catch (err) {
        reportError(err);
        return;
    }
    emit('LOADED_ONCE');
    const holder = globalThis as Record<symbol, unknown>;
    const registry = holder[Symbol.for('crypto-snipe-bot.singletonRegistry')] as Map<string, { name: string }> | undefined;
    emit(`REGISTERED ${JSON.stringify([...(registry?.values() ?? [])].map((entry) => entry.name).sort())}`);
}

async function run(): Promise<void> {
    if (mode === 'casing') await runCasing();
    else if (mode === 'junction') await runJunction();
    else if (mode === 'query') await runQuery();
    else await runSingle();
    // Loaded modules may hold timers or sockets; this probe has already reported.
    process.exit(0);
}

void run().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
});
