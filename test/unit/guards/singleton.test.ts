// test/unit/guards/singleton.test.ts
//
// Phase 22 plan 22-12 — SAFE-03 AC-20 / D-05: a second load of a lock or registry module in one
// process throws SINGLETON_DUPLICATE, and a normal load or a whole-graph reset does not.
// Runs against the real modules and the real guard; nothing here mocks the mechanism.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as path from 'path';

import { REPO_ROOT, spawnRailedChild } from '../../rails/spawnRailedChild.ts';

const PROBE = 'test/rails/probes/duplicateLoadProbe.ts';
const IS_WIN = process.platform === 'win32';
const RESULT_LINE = /^(THREW|OTHER_ERROR|LOADED_TWICE|LOADED_ONCE|NOALIAS)\b.*$/m;
const TEST_TIMEOUT_MS = 180_000;
const CHILD_TIMEOUT_MS = 170_000;

interface GuardedModule {
    name: string;
    relPath: string;
    aliasBase: string;
    load: () => Promise<unknown>;
    /** Imports the module under its casing alias (through importAlias, see there). */
    loadAlias: () => Promise<unknown>;
}

/**
 * Imports a module by a relative specifier held in a parameter. The compiler resolves only literal
 * specifiers, so it never reads one file under two casings (TS1149); Vitest resolves the specifier
 * against this file at run time exactly as it does a literal one. The module's exports are not read
 * (the test checks only that the load is refused), so the result stays unknown.
 */
function importAlias(specifier: string): Promise<unknown> {
    return import(specifier);
}

const GUARDED_MODULES: GuardedModule[] = [
    {
        name: 'nonceAuthority',
        relPath: 'src/infra/concurrency/nonceAuthority.ts',
        aliasBase: 'NonceAuthority.ts',
        load: () => import('../../../src/infra/concurrency/nonceAuthority.ts'),
        loadAlias: () => importAlias('../../../src/infra/concurrency/NonceAuthority.ts'),
    },
    {
        name: 'exitManager',
        relPath: 'src/infra/concurrency/exitManager.ts',
        aliasBase: 'ExitManager.ts',
        load: () => import('../../../src/infra/concurrency/exitManager.ts'),
        loadAlias: () => importAlias('../../../src/infra/concurrency/ExitManager.ts'),
    },
    {
        name: 'exitEngine',
        relPath: 'src/exit/exitEngine.ts',
        aliasBase: 'ExitEngine.ts',
        load: () => import('../../../src/exit/exitEngine.ts'),
        loadAlias: () => importAlias('../../../src/exit/ExitEngine.ts'),
    },
    {
        name: 'antiRugDetector',
        relPath: 'src/anti-rug/detector.ts',
        aliasBase: 'Detector.ts',
        load: () => import('../../../src/anti-rug/detector.ts'),
        loadAlias: () => importAlias('../../../src/anti-rug/Detector.ts'),
    },
    // 25-REVIEW IN-52: the position-registry leaf the exit engine and the detector share since 25-17
    // (a duplicate would split position state), and chainStop (guarded since 24-18).
    {
        name: 'antiRugRegistry',
        relPath: 'src/anti-rug/registry.ts',
        aliasBase: 'Registry.ts',
        load: () => import('../../../src/anti-rug/registry.ts'),
        loadAlias: () => importAlias('../../../src/anti-rug/Registry.ts'),
    },
    {
        name: 'chainStop',
        relPath: 'src/chain/chainStop.ts',
        aliasBase: 'ChainStop.ts',
        load: () => import('../../../src/chain/chainStop.ts'),
        loadAlias: () => importAlias('../../../src/chain/ChainStop.ts'),
    },
];

interface DuplicateError {
    code?: string;
    canonicalPath?: string;
    firstIdentity?: string;
    secondIdentity?: string;
}

/** A rejection's duplicate-load fields, read without assuming the rejection's shape (a field that is not a string reads as undefined). */
function duplicateError(err: unknown): DuplicateError {
    const read = (key: keyof DuplicateError): string | undefined => {
        if (typeof err !== 'object' || err === null) return undefined;
        const value: unknown = Reflect.get(err, key);
        return typeof value === 'string' ? value : undefined;
    };
    return { code: read('code'), canonicalPath: read('canonicalPath'), firstIdentity: read('firstIdentity'), secondIdentity: read('secondIdentity') };
}

/** The probe's result line and, from mode single, the names the loaded modules registered (null when not printed). */
function runProbe(mode: string, relPaths: string[], nodeOptions: string[] = []): { line: string; registered: string[] | null; detail: string } {
    const result = spawnRailedChild(process.execPath, [PROBE, mode, ...relPaths], { nodeOptions, timeoutMs: CHILD_TIMEOUT_MS });
    const line = result.stdout.match(RESULT_LINE)?.[0]?.trim() ?? '';
    const names = result.stdout.match(/^REGISTERED (.*)$/m)?.[1];
    const registered = names === undefined ? null : (JSON.parse(names) as string[]);
    return { line, registered, detail: `probe line: ${JSON.stringify(line)}; exit ${String(result.status)}; stderr: ${result.stderr.slice(0, 2000)}` };
}

describe('duplicate-load guard: normal boot shape', () => {
    it(
        'plain Node: src/main.ts, then src/bot.ts, registers each of the six guarded modules exactly once',
        () => {
            // The boot order. The six modules follow by name, so a load of each after its dependents is
            // shown to give back the copy the bot already has.
            const paths = ['src/app/main.ts', 'src/app/orchestrator.ts', ...GUARDED_MODULES.map((m) => m.relPath)];
            const { line, registered, detail } = runProbe('single', paths);
            expect(line, detail).toBe('LOADED_ONCE');
            expect(registered, detail).toEqual(['antiRugDetector', 'antiRugRegistry', 'chainStop', 'exitEngine', 'exitManager', 'nonceAuthority']);
        },
        TEST_TIMEOUT_MS,
    );
});

describe.each(GUARDED_MODULES)('duplicate-load guard: $name', (mod) => {
    const realAbs = path.join(REPO_ROOT, ...mod.relPath.split('/'));

    beforeEach(() => {
        vi.resetModules();
    });

    it(
        'a casing alias in the same module graph is refused with the alias named',
        async () => {
            await mod.load();
            const outcome = await mod.loadAlias().then(
                () => ({ resolved: true, err: undefined }),
                (err: unknown) => ({ resolved: false, err: duplicateError(err) }),
            );
            expect(outcome.resolved).toBe(false);
            if (IS_WIN) {
                expect(outcome.err?.code).toBe('SINGLETON_DUPLICATE');
                expect(path.basename(String(outcome.err?.secondIdentity))).toBe(mod.aliasBase);
                expect(path.basename(String(outcome.err?.firstIdentity))).toBe(path.basename(realAbs));
                expect(path.basename(String(outcome.err?.canonicalPath))).toBe(path.basename(realAbs));
            } else {
                expect(outcome.err?.code).not.toBe('SINGLETON_DUPLICATE');
            }
        },
        TEST_TIMEOUT_MS,
    );

    it(
        'a vi.resetModules re-import is allowed, and really evaluates the module again in a new epoch',
        async () => {
            const firstEpoch = (await import('../../../src/infra/epoch.ts')).EPOCH;
            const first = await mod.load();
            vi.resetModules();
            const secondEpoch = (await import('../../../src/infra/epoch.ts')).EPOCH;
            const second = await mod.load();
            expect(second).not.toBe(first);
            expect(secondEpoch).not.toBe(firstEpoch);
        },
        TEST_TIMEOUT_MS,
    );

    it(
        'a vi.doMock plus vi.resetModules re-import is allowed',
        async () => {
            await mod.load();
            vi.resetModules();
            // src/utils/logger: a module every guarded module imports (src/utils/retry until plan 25-20 deleted it).
            vi.doMock('../../../src/infra/logger.ts', async (importOriginal) => await importOriginal());
            try {
                await expect(mod.load()).resolves.toBeDefined();
            } finally {
                vi.doUnmock('../../../src/infra/logger.ts');
            }
        },
        TEST_TIMEOUT_MS,
    );

    it(
        'plain Node: one normal load is not refused',
        () => {
            const { line, registered, detail } = runProbe('single', [mod.relPath]);
            expect(line, detail).toBe('LOADED_ONCE');
            expect(
                registered?.filter((name) => name === mod.name),
                detail,
            ).toEqual([mod.name]);
        },
        TEST_TIMEOUT_MS,
    );

    it(
        'plain Node: a casing alias is refused and names the alias',
        () => {
            const { line, detail } = runProbe('casing', [mod.relPath]);
            if (IS_WIN) {
                expect(line, detail).toBe(`THREW SINGLETON_DUPLICATE ${path.join(path.dirname(realAbs), mod.aliasBase)}`);
            } else {
                expect(line, detail).toMatch(/^NOALIAS /);
            }
        },
        TEST_TIMEOUT_MS,
    );

    it(
        'plain Node: a directory junction or symlink alias under --preserve-symlinks is refused and names the alias',
        () => {
            const { line, detail } = runProbe('junction', [mod.relPath], ['--preserve-symlinks']);
            expect(line, detail).toMatch(/^THREW SINGLETON_DUPLICATE /);
            const identity = line.slice('THREW SINGLETON_DUPLICATE '.length);
            expect(identity, detail).toContain('csb-dup-probe-');
            expect(path.basename(identity), detail).toBe(path.basename(realAbs));
        },
        TEST_TIMEOUT_MS,
    );

    // closes-finding: AUD-TX-004 (rail test, RED proof row 22 of red-proofs/INDEX.md; re-run by 23-14 as 23-14-1-singleton-guard.txt)
    it(
        'plain Node: a ?query re-import of the same file is refused',
        () => {
            const { line, detail } = runProbe('query', [mod.relPath]);
            expect(line, detail).toBe(`THREW SINGLETON_DUPLICATE ${realAbs}`);
        },
        TEST_TIMEOUT_MS,
    );
});
