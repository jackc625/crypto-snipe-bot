// test/realpath/ordering/identity.test.ts
// Phase 23 plan 23-24 Task 2 (CHAR-04, AC-30 identity, Flag 5): the duplicate-load guard's
// behavior, through the real src/guards/singleton.ts registerSingleton in a real scenario graph.
//
// The six guarded modules (src/utils/nonceAuthority.ts, src/utils/exitManager.ts,
// src/exitEngine.ts, src/anti-rug/detector.ts, src/chainStop.ts since plan 24-18 and, since plan
// 25-17, src/anti-rug/registry.ts) each
// call registerSingleton(name, __filename, EPOCH) once at load. A scenario graph (world.ts
// loadGraph: vi.resetModules, then the real imports) registers each of them in the graph's epoch (src/guards/epoch.ts EPOCH, one object per graph).
//
//   - Same epoch: a second evaluation of a guarded module in the same graph is refused with
//     SINGLETON_DUPLICATE. The second copy is a `?query` re-import, the true-duplicate case the
//     guard names in its own header: the module runner treats the query as a new module and
//     evaluates the file again, with the same __filename, against the same cached EPOCH. Each
//     guarded module's top level before its registerSingleton call only creates a logger child,
//     so the refused copy leaves nothing behind.
//   - Whole-graph reset (Flag 5): restartGraph stops the graph and loads every module again on
//     the same file (vi.resetModules, then the real imports), a new epoch, and is allowed: every
//     guarded module registers again and the restarted graph works. The guard stays armed in the
//     new epoch: a `?query` copy there is refused too.
//
// test/unit/guards/singleton.test.ts covers the casing and junction aliases and plain-Node
// require.cache reloads in railed children; this file pins the guard where the scenarios run.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything. Every import
// specifier is a literal (the spawn-site gate, test/unit/rails/spawnSites.test.ts, refuses a
// computed one); each `?query` copy is a template literal with no substitution, which the module
// runner resolves against this file (TypeScript has no declaration for it: @ts-expect-error). One fixed query per
// module is enough: each scenario graph (and restartGraph) starts with vi.resetModules, so the
// copy is evaluated afresh in every epoch.

import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createScenario, createTempDbFile, restartGraph } from '../harness/world.ts';
import { must } from '../../helpers/must.ts';

interface GuardedModule {
    name: string;
    fileName: string;
    /** The graph's own copy of the module (the cached first load). */
    load: () => Promise<unknown>;
    /** A second copy: the same file under a `?query` module id, evaluated again. */
    loadSecond: () => Promise<unknown>;
}

const GUARDED: GuardedModule[] = [
    {
        name: 'nonceAuthority',
        fileName: 'nonceAuthority.ts',
        load: () => import('../../../src/infra/concurrency/nonceAuthority.ts'),
        // @ts-expect-error TS2307: a `?query` module id has no type declaration; it exists only at run time
        loadSecond: () => import(`../../../src/infra/concurrency/nonceAuthority.ts?realpath-second-copy`),
    },
    {
        name: 'exitManager',
        fileName: 'exitManager.ts',
        load: () => import('../../../src/infra/concurrency/exitManager.ts'),
        // @ts-expect-error TS2307: a `?query` module id has no type declaration; it exists only at run time
        loadSecond: () => import(`../../../src/infra/concurrency/exitManager.ts?realpath-second-copy`),
    },
    {
        name: 'exitEngine',
        fileName: 'exitEngine.ts',
        load: () => import('../../../src/exit/exitEngine.ts'),
        // @ts-expect-error TS2307: a `?query` module id has no type declaration; it exists only at run time
        loadSecond: () => import(`../../../src/exit/exitEngine.ts?realpath-second-copy`),
    },
    {
        name: 'antiRugDetector',
        fileName: 'detector.ts',
        load: () => import('../../../src/anti-rug/detector.ts'),
        // @ts-expect-error TS2307: a `?query` module id has no type declaration; it exists only at run time
        loadSecond: () => import(`../../../src/anti-rug/detector.ts?realpath-second-copy`),
    },
    {
        // Plan 25-17 (CLEAN-03, T-25-40): the anti-rug position registry state leaf, split out of the detector.
        name: 'antiRugRegistry',
        fileName: 'registry.ts',
        load: () => import('../../../src/anti-rug/registry.ts'),
        // @ts-expect-error TS2307: a `?query` module id has no type declaration; it exists only at run time
        loadSecond: () => import(`../../../src/anti-rug/registry.ts?realpath-second-copy`),
    },
    {
        // 25-REVIEW IN-91: guarded since plan 24-18 (loaded by bot.ts in every scenario graph).
        name: 'chainStop',
        fileName: 'chainStop.ts',
        load: () => import('../../../src/chain/chainStop.ts'),
        // @ts-expect-error TS2307: a `?query` module id has no type declaration; it exists only at run time
        loadSecond: () => import(`../../../src/chain/chainStop.ts?realpath-second-copy`),
    },
];

interface DuplicateError extends Error {
    code?: string;
    canonicalPath?: string;
    firstIdentity?: string;
    secondIdentity?: string;
}

/** Evaluate a second copy of the module in the current graph; resolves to what it threw, or null. */
async function loadSecondCopy(mod: GuardedModule): Promise<DuplicateError | null> {
    return mod.loadSecond().then(
        () => null,
        (e: unknown) => e as DuplicateError,
    );
}

/** The graph's epoch object (src/guards/epoch.ts), as the guarded modules of this graph imported it. */
async function graphEpoch(): Promise<object> {
    return (await import('../../../src/infra/epoch.ts')).EPOCH;
}

function expectDuplicate(err: DuplicateError | null, mod: GuardedModule): void {
    expect(err, `a second copy of ${mod.name} in one epoch must be refused`).not.toBeNull();
    expect(must(err, 'err').code).toBe('SINGLETON_DUPLICATE');
    expect(must(err, 'err').message).toMatch(
        new RegExp(`^SINGLETON_DUPLICATE: module '${mod.name}' was loaded a second time in this process and the load was refused\\.`),
    );
    // The same raw identity both times (the same file, not an alias), and the canonical path is
    // the on-disk real path of that file.
    expect(must(err, 'err').secondIdentity).toBe(must(err, 'err').firstIdentity);
    expect(path.basename(String(must(err, 'err').firstIdentity))).toBe(mod.fileName);
    expect(must(err, 'err').canonicalPath).toBe(fs.realpathSync.native(String(must(err, 'err').secondIdentity)));
}

// Each test loads a whole scenario graph inside its body; the file's first one pays the cold import
// of the bot graph. Measured (plan 23-24, Node 22.16.0): first test 1.1 s alone, 0.98 s and 5.19 s
// in two full railed runs (35 percent of the 15 s default); cold imports in a test body are known
// to slow 6 to 9x at the full run's peak (deferred-items.md), so every test here gets 60 s.
const IDENTITY_TEST_TIMEOUT_MS = 60_000;

describe('duplicate-load guard (the real registerSingleton) in a scenario graph', () => {
    it.each(GUARDED)(
        '$name: a second copy in the same epoch is refused with SINGLETON_DUPLICATE',
        async (mod) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const epoch = await graphEpoch();
            expectDuplicate(await loadSecondCopy(mod), mod);
            // The refused copy changed nothing: the graph's own module and epoch are the ones it loaded.
            expect(await graphEpoch()).toBe(epoch);
            const graphCopy: Record<string, unknown> = {
                exitManager: sc.graph.exitManager,
                exitEngine: sc.graph.exitEngine,
                antiRugDetector: sc.graph.detector,
                antiRugRegistry: sc.graph.registry,
            };
            const first = await mod.load();
            if (mod.name in graphCopy) expect(first).toBe(graphCopy[mod.name]);
            expect(await mod.load()).toBe(first);
        },
        IDENTITY_TEST_TIMEOUT_MS,
    );

    it(
        'a whole-graph reset (restartGraph, a new epoch) is allowed, every guarded module loads again, and the guard stays armed in the new epoch',
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
            const before = {
                epoch: await graphEpoch(),
                exitManager: sc.graph.exitManager,
                exitEngine: sc.graph.exitEngine,
                detector: sc.graph.detector,
                registry: sc.graph.registry,
                nonceAuthority: await import('../../../src/infra/concurrency/nonceAuthority.ts'),
            };

            // The reset loads all six guarded modules again; none is refused.
            await restartGraph(sc);
            const after = {
                epoch: await graphEpoch(),
                exitManager: sc.graph.exitManager,
                exitEngine: sc.graph.exitEngine,
                detector: sc.graph.detector,
                registry: sc.graph.registry,
                nonceAuthority: await import('../../../src/infra/concurrency/nonceAuthority.ts'),
            };
            expect(after.epoch).not.toBe(before.epoch);
            expect(after.exitManager).not.toBe(before.exitManager);
            expect(after.exitEngine).not.toBe(before.exitEngine);
            expect(after.detector).not.toBe(before.detector);
            expect(after.registry).not.toBe(before.registry);
            expect(after.nonceAuthority).not.toBe(before.nonceAuthority);
            // The restarted graph works: its registries answer and its database is the same file.
            expect(sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token)).toBe(false);
            expect(sc.graph.registry.getRegisteredPositions('eth')).toEqual([]);
            expect(sc.graph.db.open).toBe(true);

            // In the new epoch a second copy is still refused, for every guarded module.
            for (const mod of GUARDED) expectDuplicate(await loadSecondCopy(mod), mod);
            expect(await graphEpoch()).toBe(after.epoch);
        },
        IDENTITY_TEST_TIMEOUT_MS,
    );
});
