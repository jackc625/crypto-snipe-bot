// test/realpath/triage/AUD-DASH-018.test.ts
// Phase 24 plan 24-28 Task 9 (D-44): AUD-DASH-018 (24-REVIEW.md WR-53), the dashboard build writes .js copies beside
// its sources, and those copies shadow the reviewed .tsx.
//
// The site: dashboard/tsconfig.json. dashboard/package.json's build script is `tsc -b && vite build`. With no
// `noEmit` and no `outDir` in the tsconfig, `tsc -b` writes each compiled file next to its source (App.tsx gives
// App.js beside it), and Vite's default resolve.extensions list .js before .ts and .tsx, so an import such as
// './App' loads the stale .js copy instead of the reviewed source. The dashboard the bot serves then predates
// every dashboard fix.
//
// Proof: the tsconfig as TypeScript itself reads it (ts.getParsedCommandLineOfConfigFile, the parser tsc -b uses),
// and the build script as package.json states it. Measured: whether the build's tsc step emits JavaScript, and
// whether that output lands beside the sources (no outDir). The file is the finding (the one allowed source check:
// nothing here can run a build without writing into dashboard/).
//   Correct:  the build's tsc step emits nothing (noEmit), so nothing lands beside the sources.
//   Observed: it emits, beside the sources.
// Fixed by plan 24-28 Task 9: dashboard/tsconfig.json sets "noEmit": true, so `tsc -b` only type-checks and Vite alone
// writes dashboard/dist; the 38 git-ignored shadow copies were deleted and dist rebuilt. A fixedBug (the observed value
// was the one above).
//
// Nothing here touches data/, .env or the network. Only the harness mocks are in use (harness/setup.ts); nothing here
// mocks anything.

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { must } from '../../helpers/must.ts';

const DASHBOARD = path.resolve(import.meta.dirname, '../../../dashboard');

/** What the dashboard build's tsc step does with the dashboard tsconfig, as TypeScript parses it. */
function buildEmit(): { buildRunsTsc: boolean; tscEmitsJs: boolean; emitsBesideSources: boolean } {
    const pkg = JSON.parse(fs.readFileSync(path.join(DASHBOARD, 'package.json'), 'utf8')) as { scripts?: Record<string, string> };
    const build = pkg.scripts?.build ?? '';
    const host: ts.ParseConfigFileHost = {
        ...ts.sys,
        onUnRecoverableConfigFileDiagnostic: (d) => {
            throw new Error(`dashboard/tsconfig.json: ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`);
        },
    };
    const parsed = ts.getParsedCommandLineOfConfigFile(path.join(DASHBOARD, 'tsconfig.json'), {}, host);
    expect(parsed, 'the dashboard tsconfig parses').toBeDefined();
    expect(
        must(parsed, 'parsed').errors.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')),
        'the dashboard tsconfig parse errors',
    ).toEqual([]);
    expect(
        must(parsed, 'parsed').fileNames.some((f) => f.endsWith('/App.tsx')),
        'the tsconfig covers dashboard/src/App.tsx',
    ).toBe(true);
    const o = must(parsed, 'parsed').options;
    const tscEmitsJs = o.noEmit !== true && o.emitDeclarationOnly !== true;
    return { buildRunsTsc: /\btsc\b/.test(build), tscEmitsJs, emitsBesideSources: tscEmitsJs && o.outDir === undefined };
}

describe('AUD-DASH-018: the dashboard build writes .js copies beside the sources', () => {
    it('tsc-emits-shadow-js: the build script runs tsc on a tsconfig with no noEmit and no outDir, so every source gets a .js copy beside it', (ctx) => {
        const actual = buildEmit();

        // closes-finding: AUD-DASH-018
        fixedBug(ctx, 'AUD-DASH-018', {
            claim: 'tsc-emits-shadow-js',
            correct: { buildRunsTsc: true, tscEmitsJs: false, emitsBesideSources: false },
            actual,
        });
    });
});
