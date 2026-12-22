// test/unit/rails/envSentinel.test.ts
// Phase 22 plan 22-08 Task 2 — SAFE-02 setup-layer rail tests: env scrub + sentinels (D-02,
// AC-13 / E11), the .env read block (D-04), and scrub coverage of every key src/ and scripts/
// read. Imports only test infrastructure and node/npm modules — nothing from src/.
//
// D-64 (operator ruling 2026-11-16, .planning/audit/reviews/ENVSENTINEL-REVIEW-01.json): plan 24-09
// moves the numeric settings into the one shared parser, so they are no longer literal process.env
// reads. The scrub-coverage key set is therefore the union of the literal-read scan and every
// setting name in the parser's tables (ENV_NUMBER_SPECS keys, and each CHAIN_ENV_NUMBER_SPECS suffix
// under every CHAIN_PREFIXES prefix), read from the parser module's own source text. The parser
// module is found by the directory walk (the one src/ file that exports ENV_NUMBER_SPECS), never by
// name (AC-37), and is parsed with the TypeScript compiler API, never imported.
//
// AC-13: the first statement after the imports captures TELEGRAM_BOT_TOKEN at MODULE SCOPE.
// It equals the test/.env.test sentinel, which proves the rails (Vitest setupFiles) ran
// before this file's first module-scope code.

import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import * as dotenv from 'dotenv';
import * as ts from 'typescript';
import { loadRepoModules, moduleGroupExporting } from '../../helpers/sourceGraph.ts';
import { must } from '../../helpers/must.ts';

const tokenAtImport = process.env.TELEGRAM_BOT_TOKEN;

const req = createRequire(import.meta.url);
const CORE_PATH = req.resolve('../../rails/core.cjs');
// The setupFiles entry loaded core.cjs through Node's native require: it is already in the
// native require cache, so this file talks to the SAME module instance (22-05 open risk a).
const coreLoadedBySetup = Boolean(req.cache[CORE_PATH]);
const core = req('../../rails/core.cjs') as {
    railsStatus(): Record<string, unknown> & { installed: boolean; mode: string; repoRoot: string; protectedRoots: string[]; installCount: number };
    addProtectedRoot(dir: string): string;
    installRails(o: { mode: 'full' | 'fork' }): unknown;
    readLedger(): Array<{ kind: string; target: unknown }>;
};

const REPO = core.railsStatus().repoRoot;
const sentinels = dotenv.parse(fs.readFileSync(path.join(REPO, 'test', '.env.test')));
const exampleKeys = Object.keys(dotenv.parse(fs.readFileSync(path.join(REPO, '.env.example'))));

function canon(p: string): string {
    const r = fs.realpathSync.native(p);
    return process.platform === 'win32' ? r.toLowerCase() : r;
}

describe('rails installed before the test file (setupFiles)', () => {
    it('core.cjs was loaded by setup.cjs through the native require (same instance)', () => {
        expect(coreLoadedBySetup).toBe(true);
    });

    it('rails are installed in mode full', () => {
        const st = core.railsStatus();
        expect(st.installed).toBe(true);
        expect(st.mode).toBe('full');
        expect(st.installCount).toBeGreaterThanOrEqual(1);
        expect(st.envInstalled).toBe(true);
    });
});

describe('sentinel env (D-02, AC-13)', () => {
    it('module-scope TELEGRAM_BOT_TOKEN equals the test/.env.test sentinel', () => {
        expect(sentinels.TELEGRAM_BOT_TOKEN).toMatch(/TEST-SENTINEL/);
        expect(tokenAtImport).toBe(sentinels.TELEGRAM_BOT_TOKEN);
    });

    // closes-finding: AUD-TESTU-001 (rail test, RED proof row 1 of red-proofs/INDEX.md; re-run by 23-14 as 23-14-4-sentinel-env-unit.txt)
    // closes-finding: AUD-RAIL-002 (rail test for its real-.env reach, RED proof row 1 of red-proofs/INDEX.md; re-run by 23-14 as 23-14-4-sentinel-env-unit.txt)
    it('every .env.example key in process.env equals its test/.env.test value', () => {
        expect(exampleKeys.length).toBeGreaterThan(100);
        const wrong: string[] = [];
        for (const k of exampleKeys) {
            // Plan 25-11: NODE_ENV is documented in .env.example but is a rails essential key (never
            // deleted, never set from test/.env.test); under test it comes from the OS or Vitest.
            if (ESSENTIAL.includes(k.toUpperCase())) continue;
            if (process.env[k] !== sentinels[k]) wrong.push(k);
        }
        expect(wrong).toEqual([]);
    });
});

describe('env block (D-04)', () => {
    it('a protected root .env is invisible to fs.readFileSync, fs.promises.readFile and dotenv, and is ledgered', async () => {
        const fake = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-envblock-'));
        const marker = `planted-marker-${process.pid}-${Date.now()}`;
        fs.writeFileSync(path.join(fake, 'package.json'), JSON.stringify({ name: 'crypto-snipe-bot' }));
        fs.writeFileSync(path.join(fake, '.env'), `RAIL_ENV_MARKER=${marker}\n`);
        core.addProtectedRoot(fake);
        const envFile = path.join(fake, '.env');

        let syncErr: NodeJS.ErrnoException | undefined;
        let syncText: string | undefined;
        try {
            syncText = fs.readFileSync(envFile, 'utf8');
        } catch (e) {
            syncErr = e as NodeJS.ErrnoException;
        }
        expect(syncText).toBeUndefined();
        expect(syncErr?.code).toBe('ENOENT');
        expect((syncErr as { railCode?: string } | undefined)?.railCode).toBe('RAIL_ENV_BLOCKED');

        await expect(fs.promises.readFile(envFile, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });

        delete process.env.RAIL_ENV_MARKER;
        const res = dotenv.config({ path: envFile, quiet: true });
        expect(process.env.RAIL_ENV_MARKER).toBeUndefined();
        expect(JSON.stringify(res.parsed ?? {})).not.toContain(marker);

        const blocked = core.readLedger().filter((e) => e.kind === 'env-read-blocked');
        expect(blocked.some((e) => typeof e.target === 'string' && canon(path.dirname(e.target)) === canon(fake))).toBe(true);
    });

    // 25-REVIEW PRE-C3: the contracts/ package reads its own dotenv; a contracts/.env under a protected
    // root is blocked like the root's.
    it('a protected root contracts/.env (and contracts/.env.local) is invisible to fs.readFileSync', () => {
        const fake = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-envblock-contracts-'));
        fs.writeFileSync(path.join(fake, 'package.json'), JSON.stringify({ name: 'crypto-snipe-bot' }));
        fs.mkdirSync(path.join(fake, 'contracts'));
        for (const name of ['.env', '.env.local']) fs.writeFileSync(path.join(fake, 'contracts', name), `RAIL_ENV_MARKER=planted-${process.pid}\n`);
        core.addProtectedRoot(fake);
        for (const name of ['.env', '.env.local']) {
            let err: NodeJS.ErrnoException | undefined;
            try {
                fs.readFileSync(path.join(fake, 'contracts', name), 'utf8');
            } catch (e) {
                err = e as NodeJS.ErrnoException;
            }
            expect((err as { railCode?: string } | undefined)?.railCode, `contracts/${name}`).toBe('RAIL_ENV_BLOCKED');
        }
    });

    it('the real repo root is a protected root', () => {
        const roots = core.railsStatus().protectedRoots.map(canon);
        expect(roots).toContain(canon(REPO));
    });
});

// OS / Node / Vitest essentials the rails never delete (core.cjs ESSENTIAL_ENV_KEYS); a key in
// this list is reported as essential, never planted.
const ESSENTIAL = [
    'PATH',
    'SYSTEMROOT',
    'COMSPEC',
    'PATHEXT',
    'APPDATA',
    'LOCALAPPDATA',
    'USERPROFILE',
    'HOME',
    'TEMP',
    'TMP',
    'TMPDIR',
    'NODE_OPTIONS',
    'NODE_ENV',
    'CI',
];

function collectSourceFiles(dir: string, out: string[] = []): string[] {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
            if (e.name === 'node_modules') continue;
            collectSourceFiles(full, out);
        } else if (e.isFile() && /\.(ts|tsx|js|cjs|mjs)$/.test(e.name)) {
            out.push(full);
        }
    }
    return out;
}

/** Every literal process.env.KEY / process.env['KEY'] read in the given files. */
function literalEnvKeys(files: string[]): Set<string> {
    const keys = new Set<string>();
    const dotRe = /process\.env\.([A-Za-z_][A-Za-z0-9_]*)/g;
    const bracketRe = /process\.env\[\s*['"`]([A-Za-z_][A-Za-z0-9_]*)['"`]\s*\]/g;
    for (const f of files) {
        const text = fs.readFileSync(f, 'utf8');
        for (const m of text.matchAll(dotRe)) keys.add(must(m[1], 'the env key'));
        for (const m of text.matchAll(bracketRe)) keys.add(must(m[1], 'the env key'));
    }
    return keys;
}

/** The initializer of a top-level `const <name> = ...`, with Object.freeze(...), `as` and `satisfies` unwrapped. */
function constInitializer(sf: ts.SourceFile, name: string): ts.Expression {
    for (const s of sf.statements) {
        if (!ts.isVariableStatement(s)) continue;
        for (const d of s.declarationList.declarations) {
            if (!ts.isIdentifier(d.name) || d.name.text !== name || !d.initializer) continue;
            let init: ts.Expression = d.initializer;
            for (;;) {
                if (ts.isAsExpression(init) || ts.isSatisfiesExpression(init) || ts.isParenthesizedExpression(init)) init = init.expression;
                else if (ts.isCallExpression(init) && init.arguments.length === 1) init = must(init.arguments[0], 'the single argument');
                else break;
            }
            return init;
        }
    }
    throw new Error(`scrub coverage: no top-level const ${name} in ${sf.fileName}`);
}

/** The property names of the object literal `const <name>`; throws when it has none. */
function tableKeys(sf: ts.SourceFile, name: string): string[] {
    const init = constInitializer(sf, name);
    if (!ts.isObjectLiteralExpression(init)) throw new Error(`scrub coverage: ${name} is not an object literal in ${sf.fileName}`);
    const out: string[] = [];
    for (const p of init.properties) {
        if (!ts.isPropertyAssignment(p) || !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)))
            throw new Error(`scrub coverage: ${name} has a property the scan cannot name in ${sf.fileName}`);
        out.push(p.name.text);
    }
    if (out.length === 0) throw new Error(`scrub coverage: found no keys of ${name} in ${sf.fileName}`);
    return out;
}

/**
 * Phase 27 plan 27-15 (D-05): a table derived from the zod config schema has no object literal of
 * its own. Its keys are the keys of the spec literals the schema parts pass to `builder`
 * (numberFields for ENV_NUMBER_SPECS, chainNumberFields for CHAIN_ENV_NUMBER_SPECS), read from every
 * member of the parser group; throws when there are none.
 */
function schemaPartKeys(sources: ts.SourceFile[], name: string, builder: string): string[] {
    const out: string[] = [];
    const visit = (n: ts.Node): void => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === builder && n.arguments.length === 1) {
            const arg = must(n.arguments[0], 'the builder argument');
            if (ts.isObjectLiteralExpression(arg))
                for (const p of arg.properties)
                    if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) out.push(p.name.text);
        }
        ts.forEachChild(n, visit);
    };
    for (const sf of sources) visit(sf);
    if (out.length === 0) throw new Error(`scrub coverage: ${name} is not an object literal and no schema part passes keys to ${builder}`);
    return out;
}

/** True when the source file holds a top-level `const <name>`. */
function declaresConst(sf: ts.SourceFile, name: string): boolean {
    return sf.statements.some((s) => ts.isVariableStatement(s) && s.declarationList.declarations.some((d) => ts.isIdentifier(d.name) && d.name.text === name));
}

/**
 * D-64: every setting name in the shared parser's tables, from the one module among `files` that
 * exports ENV_NUMBER_SPECS: each ENV_NUMBER_SPECS key, and <PREFIX>_<SUFFIX> for every
 * CHAIN_PREFIXES prefix and CHAIN_ENV_NUMBER_SPECS suffix. Throws when the module is missing or
 * ambiguous, or a table reads as empty.
 *
 * Phase 27 (27-CONTEXT.md D-37; plan 27-07 split the parser, plan 27-09 applied the ruling here): the
 * parser may be a split file, its entry module plus its private fragments (test/helpers/sourceGraph.ts
 * moduleGroup). `group` lists the files of that group, which must hold the ENV_NUMBER_SPECS module;
 * each table is read from the one member that declares it. Without `group` the module is a group of one.
 */
function parserTableKeys(files: string[], group: string[] = []): { file: string; keys: string[] } {
    const parsers = files.filter((f) => /export\s+const\s+ENV_NUMBER_SPECS\b/.test(fs.readFileSync(f, 'utf8')));
    if (parsers.length !== 1)
        throw new Error(`scrub coverage: expected one module exporting ENV_NUMBER_SPECS, found ${parsers.length}: ${JSON.stringify(parsers)}`);
    const file = must(parsers[0], 'the ENV_NUMBER_SPECS module');
    const members = group.length > 0 ? group : [file];
    if (!members.includes(file)) throw new Error(`scrub coverage: the parser group ${JSON.stringify(members)} does not hold ${file}`);
    const sources = members.map((m) => ts.createSourceFile(m, fs.readFileSync(m, 'utf8'), ts.ScriptTarget.Latest, true));
    const own = must(sources[members.indexOf(file)], 'the ENV_NUMBER_SPECS module source');
    // The one member declaring the table; none falls back to the ENV_NUMBER_SPECS module, whose read then names the missing table.
    const declaring = (name: string): ts.SourceFile => {
        const found = sources.filter((x) => declaresConst(x, name));
        if (found.length > 1)
            throw new Error(`scrub coverage: ${found.length} parser modules declare ${name}: ${JSON.stringify(found.map((x) => x.fileName))}`);
        return found[0] ?? own;
    };
    const prefixesInit = constInitializer(declaring('CHAIN_PREFIXES'), 'CHAIN_PREFIXES');
    if (!ts.isArrayLiteralExpression(prefixesInit)) throw new Error(`scrub coverage: CHAIN_PREFIXES is not an array literal in ${file}`);
    const prefixes = prefixesInit.elements.map((e) => {
        if (!ts.isStringLiteral(e)) throw new Error(`scrub coverage: CHAIN_PREFIXES holds a non-literal entry in ${file}`);
        return e.text;
    });
    if (prefixes.length === 0) throw new Error(`scrub coverage: found no CHAIN_PREFIXES in ${file}`);
    // A literal table is read as such; a table derived from the schema (27-15) from the schema parts.
    const table = (sf: ts.SourceFile, name: string, builder: string): string[] =>
        ts.isObjectLiteralExpression(constInitializer(sf, name)) ? tableKeys(sf, name) : schemaPartKeys(sources, name, builder);
    const suffixes = table(declaring('CHAIN_ENV_NUMBER_SPECS'), 'CHAIN_ENV_NUMBER_SPECS', 'chainNumberFields');
    const keys = [...table(own, 'ENV_NUMBER_SPECS', 'numberFields'), ...prefixes.flatMap((p) => suffixes.map((s) => `${p}_${s}`))];
    return { file, keys };
}

let parserGroupCache: string[] | null = null;
/** The files of the src/ parser's group (D-37): the one group holding every module that exports ENV_NUMBER_SPECS. */
function srcParserGroup(): string[] {
    parserGroupCache ??= moduleGroupExporting(loadRepoModules(['src']), 'ENV_NUMBER_SPECS').members.map((m) => path.join(REPO, m.file));
    return parserGroupCache;
}

/**
 * Phase 27 plan 27-16 (QUAL-04, AC-26): src/ reads its text and rule settings through the config
 * readers, no longer as literal process.env reads, so their keys come from the schema parts too: every
 * key the parser group's parts pass to the text and rule field builders.
 */
function schemaTextAndRuleKeys(group: string[]): string[] {
    const sources = group.map((m) => ts.createSourceFile(m, fs.readFileSync(m, 'utf8'), ts.ScriptTarget.Latest, true));
    return [...schemaPartKeys(sources, 'the text settings', 'stringFields'), ...schemaPartKeys(sources, 'the rule settings', 'ruleFields')];
}

/** The scrub-coverage key set: the literal reads of src/ and scripts/, plus the parser's settings (D-64) and the schema's text and rule settings (27-16). */
function scrubCoverageKeys(): Set<string> {
    const srcFiles = collectSourceFiles(path.join(REPO, 'src'));
    const keys = literalEnvKeys([...srcFiles, ...collectSourceFiles(path.join(REPO, 'scripts'))]);
    for (const k of parserTableKeys(srcFiles, srcParserGroup()).keys) keys.add(k);
    for (const k of schemaTextAndRuleKeys(srcParserGroup())) keys.add(k);
    return keys;
}

describe('scrub coverage (D-02)', () => {
    // The src/ and scripts/ walk: 3.8 s and 4.2 s under the W4 and W4R full parallel runs, 5.06 s under the second W4R run
    // (2026-12-20), where it exceeded the 5 s default; alone the file runs in 1.5 s. It gets the walk's usual 60 s, as the
    // od63Rules invariant walk does.
    it('every process.env key read by src/ and scripts/ is scrubbed by the rails (or is an OS essential)', { timeout: 60_000 }, () => {
        const keys = scrubCoverageKeys();
        expect(keys.size).toBeGreaterThan(40);
        const essential = [...keys].filter((k) => ESSENTIAL.includes(k.toUpperCase()) || /^VITEST/i.test(k) || /^CSB_RAIL_/i.test(k));
        const plantable = [...keys].filter((k) => !essential.includes(k));
        const planted = `planted-scrub-probe-${process.pid}`;
        const saved = new Map(plantable.map((k) => [k, process.env[k]]));
        const uncovered: string[] = [];
        try {
            for (const k of plantable) process.env[k] = planted;
            // Re-install: the strictest-wins, idempotent install re-runs the scrub + sentinel load.
            core.installRails({ mode: 'full' });
            for (const k of plantable) {
                const v = process.env[k];
                if (v !== undefined && v !== sentinels[k]) uncovered.push(k);
            }
        } finally {
            for (const [k, v] of saved) {
                if (v === undefined) Reflect.deleteProperty(process.env, k);
                else process.env[k] = v;
            }
            core.installRails({ mode: 'full' });
        }
        expect(uncovered).toEqual([]);
        expect(essential.map((k) => k.toUpperCase()).every((k) => ESSENTIAL.includes(k) || /^VITEST|^CSB_RAIL_/.test(k))).toBe(true);
    });

    // 25-REVIEW WR-51: keys that left .env.example (plan 25-11 removed the three explorer keys) and
    // match no scrub prefix must still be scrubbed, as must any other secret-shaped name an old
    // shell may export.
    it('keys removed from .env.example and secret-shaped names are scrubbed by installRails (WR-51)', () => {
        const planted = [
            'BSCSCAN_API_KEY',
            'BASESCAN_API_KEY',
            'ARBISCAN_API_KEY',
            'CSBPROBE_VENDOR_API_KEY',
            'CSBPROBE_PRIVATE_KEY',
            'CSBPROBE_SECRET',
            'CSBPROBE_BOT_TOKEN',
        ];
        const saved = new Map(planted.map((k) => [k, process.env[k]]));
        const survived: string[] = [];
        try {
            for (const k of planted) process.env[k] = `planted-secret-probe-${process.pid}`;
            core.installRails({ mode: 'full' });
            for (const k of planted) if (process.env[k] !== undefined && process.env[k] !== sentinels[k]) survived.push(k);
        } finally {
            for (const [k, v] of saved) {
                if (v === undefined) Reflect.deleteProperty(process.env, k);
                else process.env[k] = v;
            }
            core.installRails({ mode: 'full' });
        }
        expect(survived).toEqual([]);
    });

    // D-64 self-check: the key set holds every setting in the shared parser's tables, and the
    // parser-table read found keys (it throws, failing this test, on a missing or empty table).
    it("the key set holds every setting in the shared parser's tables (D-64)", () => {
        const { file, keys: parserKeys } = parserTableKeys(collectSourceFiles(path.join(REPO, 'src')), srcParserGroup());
        expect(parserKeys.length).toBeGreaterThan(0);
        expect(path.relative(REPO, file).split(path.sep)[0]).toBe('src');
        const keys = scrubCoverageKeys();
        expect(parserKeys.filter((k) => !keys.has(k))).toEqual([]);
    });

    // D-64 self-test of the parser-table reader on planted modules in a temp folder: it names every
    // global key and every prefixed chain key, and refuses an empty table or a missing parser module.
    it('the parser-table reader names planted keys and refuses an empty table (D-64)', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-envsentinel-'));
        try {
            const planted = path.join(dir, 'planted.ts');
            const other = path.join(dir, 'other.ts');
            fs.writeFileSync(other, 'export const NOT_THE_PARSER = 1;\n');
            fs.writeFileSync(
                planted,
                [
                    "export const CHAIN_PREFIXES = ['AA', 'BB'] as const;",
                    "export const ENV_NUMBER_SPECS: Readonly<Record<string, unknown>> = Object.freeze({ G_ONE: { default: 1 }, 'G_TWO': { default: 2 } });",
                    'export const CHAIN_ENV_NUMBER_SPECS = Object.freeze({ SUF: { default: 3 } });',
                    '',
                ].join('\n'),
            );
            expect(parserTableKeys([other, planted]).keys.sort()).toEqual(['AA_SUF', 'BB_SUF', 'G_ONE', 'G_TWO']);
            fs.writeFileSync(
                planted,
                [
                    "export const CHAIN_PREFIXES = ['AA'] as const;",
                    'export const ENV_NUMBER_SPECS = Object.freeze({});',
                    'export const CHAIN_ENV_NUMBER_SPECS = Object.freeze({ SUF: { default: 3 } });',
                    '',
                ].join('\n'),
            );
            expect(() => parserTableKeys([other, planted])).toThrow(/found no keys of ENV_NUMBER_SPECS/);
            expect(() => parserTableKeys([other])).toThrow(/expected one module exporting ENV_NUMBER_SPECS, found 0/);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});
