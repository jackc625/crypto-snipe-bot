// test/helpers/recordLoads.ts
//
// Phase 26 plan 26-10 (R5): what a railed child loaded, recorded by Node itself. The fixtures that
// report it used to read require.cache, which ES modules never enter.
//
// recordLoads() registers a module.registerHooks load hook and returns the record it fills: one entry
// per file, in load order, with the source Node read. It sees every file loaded after the call, by
// import or by require, so a fixture calls it first and then loads the code under test with a dynamic
// import(); the fixture itself, its static imports and the rails preload are not in the record. The
// hook hands Node's own result on unchanged: it records a load and changes nothing about it.
//
// A load is not yet a run. Node loads an ES module's whole static import graph before it runs the first
// module of it, so a file that a refusal kept from running is still in the load record.
// recordEvaluations(loads) answers the other question: which of the recorded files had started to run
// when it was asked. It reads V8's precise coverage, where the top-level function of an ES module is
// entered once when the module is linked and a second time when it runs.

import { Session } from 'node:inspector';
import { registerHooks } from 'node:module';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { must } from './must.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

/** Absolute file path -> the source Node loaded for it, in load order. */
export type LoadRecord = ReadonlyMap<string, string>;

export function recordLoads(): LoadRecord {
    const loads = new Map<string, string>();
    registerHooks({
        load(url, context, nextLoad) {
            const result = nextLoad(url, context);
            if (url.startsWith('file:')) {
                const { source } = result;
                loads.set(fileURLToPath(url), typeof source === 'string' || source == null ? (source ?? '') : new TextDecoder().decode(source));
            }
            return result;
        },
    });
    return loads;
}

/** The path inside the repo with forward slashes, or null for a file outside it. */
export function repoRelative(file: string): string | null {
    const rel = path.relative(REPO_ROOT, file);
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    return rel.split(path.sep).join('/');
}

/** The recorded files inside the repo, repo-relative, in load order; node_modules left out unless asked for. */
export function repoLoads(loads: LoadRecord, opts: { nodeModules?: boolean } = {}): string[] {
    const files: string[] = [];
    for (const file of loads.keys()) {
        const rel = repoRelative(file);
        if (rel !== null && (opts.nodeModules || !rel.split('/').includes('node_modules'))) files.push(rel);
    }
    return files;
}

/** Call before the dynamic import(); the returned function lists the recorded repo ES modules that have started to run. */
export function recordEvaluations(loads: LoadRecord): () => string[] {
    const session = new Session();
    session.connect();
    session.post('Profiler.enable');
    session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: false });
    return () => {
        const ran: string[] = [];
        session.post('Profiler.takePreciseCoverage', (err, coverage) => {
            if (err) throw err;
            for (const script of coverage.result) {
                if (!script.url.startsWith('file:')) continue;
                const file = fileURLToPath(script.url);
                const rel = repoRelative(file);
                if (rel === null || !loads.has(file)) continue;
                const topLevel = script.functions.find((f) => f.functionName === '' && must(f.ranges[0], 'a function coverage range').startOffset === 0);
                if (topLevel !== undefined && must(topLevel.ranges[0], 'the module body coverage range').count >= 2) ran.push(rel);
            }
        });
        return ran;
    };
}
