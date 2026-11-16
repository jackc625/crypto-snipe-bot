// test/unit/envNumberScan.test.ts
// Phase 24 plan 24-09 Task 1 (AUD-DB-001, OD-25, D-19, D-20, D-22; AC-31, CAP-06): the repeatable
// sweep that every numeric risk, config, dashboard, exit and anti-rug setting in src/ is read through
// the one shared parser (the module that exports ENV_NUMBER_SPECS, today src/utils/envNumber.ts),
// never parsed in place. Source text only: a TypeScript AST of every src/**/*.ts from a directory
// walk (test/helpers/sourceGraph.ts loadRepoModules); no src/ module is imported and no src/ file
// is read by name (the AC-37 gate, test/unit/sourceTextGate.test.ts).
//
// The scan FAILs on:
//   (a) a parseInt, parseFloat or Number call (Number.parseInt and Number.parseFloat included), or a
//       unary `+`, whose operand contains a process.env access, anywhere in src/;
//   (b) a literal process.env.KEY or process.env['KEY'] read (a template key such as
//       process.env[`${prefix}_SUFFIX`] counts as the chain key SUFFIX) outside the parser module,
//       whose key, or for a chain key the key without its ETH_/BSC_/BASE_/ARB_ prefix, is a key of
//       ENV_NUMBER_SPECS or CHAIN_ENV_NUMBER_SPECS (read from the parser module's own source text)
//       or has a numeric value in .env.example;
// unless the read is on ALLOW below. A write (process.env.X = v) or a delete is not a read. A read
// whose key the source does not spell (process.env[name]) cannot be classified and is not judged.
//
// Each ALLOW entry is { file, key, reason }: the reason says why the key is not a risk, config,
// dashboard, exit or anti-rug number the bot computes with. An entry for a read a later task of
// plan 24-09 converts carries a pendingTask field naming that task; each of those tasks deletes its
// entries in its own fix commit. An entry that matches no read in src/ FAILs as stale, so a
// converted read cannot leave its entry behind. The ALLOW list never holds a risk, config,
// dashboard, exit or anti-rug number without a pendingTask.

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';
import { REPO_ROOT, loadRepoModules, moduleExporting } from '../helpers/sourceGraph';

interface AllowEntry {
    file: string;
    key: string;
    reason: string;
    /** The plan 24-09 task that converts this read (the entry is deleted in that task's fix commit). */
    pendingTask?: 'Task 2' | 'Task 3' | 'Task 4';
}

const ALLOW: readonly AllowEntry[] = [
    // Task 2 (AUD-API-003): the dashboard routes still re-read three risk limits on every request.
    { file: 'src/api/routes/risk.ts', key: 'MAX_OPEN_POSITIONS', reason: 'dashboard display of a risk limit; Task 2 makes the route ask the risk manager (getRiskLimits)', pendingTask: 'Task 2' },
    { file: 'src/api/routes/risk.ts', key: 'MAX_TOTAL_EXPOSURE', reason: 'dashboard display of a risk limit; Task 2 makes the route ask the risk manager (getRiskLimits)', pendingTask: 'Task 2' },
    { file: 'src/api/routes/risk.ts', key: 'DAILY_LOSS_PCT', reason: 'dashboard display of a risk limit; Task 2 makes the route ask the risk manager (getRiskLimits)', pendingTask: 'Task 2' },
    { file: 'src/api/routes/chains.ts', key: 'MAX_OPEN_POSITIONS', reason: 'dashboard display of a risk limit; Task 2 makes the route ask the risk manager (getRiskLimits)', pendingTask: 'Task 2' },
    { file: 'src/api/routes/chains.ts', key: 'MAX_TOTAL_EXPOSURE', reason: 'dashboard display of a risk limit; Task 2 makes the route ask the risk manager (getRiskLimits)', pendingTask: 'Task 2' },
    { file: 'src/api/routes/chains.ts', key: 'DAILY_LOSS_PCT', reason: 'dashboard display of a risk limit; Task 2 makes the route ask the risk manager (getRiskLimits)', pendingTask: 'Task 2' },
    // Task 3 (AUD-ANTIRUG-017): the anti-rug numbers and the watchdog budget.
    { file: 'src/anti-rug/exitTrigger.ts', key: 'WATCHDOG_BUDGET_MS', reason: 'anti-rug exit watchdog budget; Task 3 reads it through the parser', pendingTask: 'Task 3' },
    { file: 'src/bot.ts', key: 'WATCHDOG_BUDGET_MS', reason: 'exit-worker watchdog budget (the same key as the anti-rug watchdog); Task 3 reads both through the parser', pendingTask: 'Task 3' },
    { file: 'src/chainRegistry.ts', key: 'ANTIRUG_LP_REMOVAL_PCT', reason: 'anti-rug threshold; Task 3 reads it through the parser', pendingTask: 'Task 3' },
    { file: 'src/chainRegistry.ts', key: 'ANTIRUG_CONFIRM_BLOCKS', reason: 'anti-rug threshold; Task 3 reads it through the parser', pendingTask: 'Task 3' },
    { file: 'src/chainRegistry.ts', key: 'ANTIRUG_CIRCUIT_BREAKER_TRIGGERS', reason: 'anti-rug circuit breaker; Task 3 reads it through the parser', pendingTask: 'Task 3' },
    { file: 'src/chainRegistry.ts', key: 'ANTIRUG_CIRCUIT_BREAKER_WINDOW_HOURS', reason: 'anti-rug circuit breaker; Task 3 reads it through the parser', pendingTask: 'Task 3' },
    { file: 'src/chainRegistry.ts', key: 'ANTIRUG_GAS_MULTIPLIER', reason: 'anti-rug sell gas; Task 3 reads it through the parser', pendingTask: 'Task 3' },
    { file: 'src/chainRegistry.ts', key: 'ANTIRUG_BACKFILL_CAP_BLOCKS', reason: 'anti-rug backfill chunk; Task 3 reads it through the parser', pendingTask: 'Task 3' },
    { file: 'src/chainRegistry.ts', key: 'ANTIRUG_MAX_BACKFILL_BLOCKS', reason: 'anti-rug backfill ceiling; Task 3 reads it through the parser', pendingTask: 'Task 3' },
    // Task 4 (AUD-EXIT-016): the exit settings.
    { file: 'src/config.ts', key: 'STOP_LOSS_PCT', reason: 'exit setting; Task 4 reads it through the parser', pendingTask: 'Task 4' },
    { file: 'src/config.ts', key: 'TRAILING_STOP_PCT', reason: 'exit setting; Task 4 reads it through the parser', pendingTask: 'Task 4' },
    { file: 'src/config.ts', key: 'TRAILING_MIN_PCT', reason: 'exit setting; Task 4 reads it through the parser', pendingTask: 'Task 4' },
    { file: 'src/config.ts', key: 'TRAILING_MAX_PCT', reason: 'exit setting; Task 4 reads it through the parser', pendingTask: 'Task 4' },
    { file: 'src/exitEngine.ts', key: 'MEV_SELL_FALLBACK_ATTEMPTS', reason: 'exit setting; Task 4 reads it through the parser', pendingTask: 'Task 4' },
    { file: 'src/exitEngine.ts', key: 'EXIT_ROUTINE_MAX_FAILURES', reason: 'exit setting; Task 4 reads it through the parser', pendingTask: 'Task 4' },
    { file: 'src/exitEngine.ts', key: 'EXIT_DUST_THRESHOLD_BPS', reason: 'exit setting; Task 4 reads it through the parser', pendingTask: 'Task 4' },
    { file: 'src/exitEngine.ts', key: 'MEV_SELL_ANTIRUG_SLIPPAGE_PCT', reason: 'exit setting; Task 4 reads it through the parser', pendingTask: 'Task 4' },
    // Not a risk, config, dashboard, exit or anti-rug number: a buy-submission (TX slice) knob, how
    // many blocks one signed Flashbots bundle targets (threshold TH-TX-11, card OD-27). Its typed
    // parsing belongs to the Phase 27 env schema (OD-63, AUD-DB-016), with the other MEV submission
    // knobs src/utils/mevStrategies/reconciliation.ts reads through its own env parameter.
    { file: 'src/utils/mevStrategies/flashbots.ts', key: 'MEV_BUY_TARGET_BLOCKS', reason: 'buy-submission knob (TH-TX-11, OD-27), not a risk/config/dashboard/exit/anti-rug number; the Phase 27 typed env schema (OD-63, AUD-DB-016) owns it' },
];

const CHAIN_PREFIX_RE = /^(ETH|BSC|BASE|ARB)_/;
const NUMERIC_VALUE_RE = /^-?\d+(\.\d+)?$/;

export interface ScanHit {
    file: string;
    line: number;
    key: string;
    rule: 'a' | 'b';
    text: string;
}

function isProcessEnv(e: ts.Node): boolean {
    return ts.isPropertyAccessExpression(e) && e.name.text === 'env' && ts.isIdentifier(e.expression) && e.expression.text === 'process';
}

/** The key a process.env access names: KEY, the SUFFIX of a `${...}_SUFFIX` template, or null. */
function accessKey(n: ts.Node): string | null {
    if (ts.isPropertyAccessExpression(n) && isProcessEnv(n.expression)) return n.name.text;
    if (ts.isElementAccessExpression(n) && isProcessEnv(n.expression)) {
        const arg = n.argumentExpression;
        if (ts.isStringLiteralLike(arg)) return arg.text;
        if (ts.isTemplateExpression(arg)) {
            const tail = arg.templateSpans[arg.templateSpans.length - 1].literal.text;
            const m = /^_([A-Z0-9_]+)$/.exec(tail);
            return m ? `*_${m[1]}` : null;
        }
    }
    return null;
}

function isEnvAccess(n: ts.Node): boolean {
    return (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) && isProcessEnv(n.expression);
}

/** True when the access is written or deleted, not read. */
function isWrite(n: ts.Node): boolean {
    const p = n.parent;
    if (!p) return false;
    if (ts.isBinaryExpression(p) && p.left === n && p.operatorToken.kind === ts.SyntaxKind.EqualsToken) return true;
    if (ts.isDeleteExpression(p)) return true;
    return false;
}

/** Every process.env access inside `n`, with its key (null when the source does not spell it). */
function envAccessesIn(n: ts.Node): ts.Node[] {
    const out: ts.Node[] = [];
    const visit = (c: ts.Node): void => {
        if (isEnvAccess(c)) out.push(c);
        ts.forEachChild(c, visit);
    };
    visit(n);
    return out;
}

function isNumericParseCall(n: ts.CallExpression): boolean {
    const c = n.expression;
    if (ts.isIdentifier(c)) return c.text === 'parseInt' || c.text === 'parseFloat' || c.text === 'Number';
    return ts.isPropertyAccessExpression(c) && ts.isIdentifier(c.expression) && c.expression.text === 'Number' && (c.name.text === 'parseInt' || c.name.text === 'parseFloat');
}

/** Whether a key names a numeric setting: a spec key, a chain spec suffix, or numeric in .env.example. */
function isNumericKey(key: string, specKeys: ReadonlySet<string>, chainSuffixes: ReadonlySet<string>, numericEnv: ReadonlySet<string>): boolean {
    if (key.startsWith('*_')) {
        const suffix = key.slice(2);
        return chainSuffixes.has(suffix) || ['ETH', 'BSC', 'BASE', 'ARB'].some((p) => numericEnv.has(`${p}_${suffix}`));
    }
    if (specKeys.has(key) || numericEnv.has(key)) return true;
    const m = key.match(CHAIN_PREFIX_RE);
    return m !== null && chainSuffixes.has(key.slice(m[0].length));
}

/** The ALLOW-list key of a hit: a chain template read is keyed by its suffix. */
const allowKey = (key: string): string => (key.startsWith('*_') ? key.slice(2) : key);

/** Scans one source text (rules a and b); `isParser` skips rule b in the parser module itself. */
export function scanSource(file: string, text: string, opts: { isParser: boolean; specKeys: ReadonlySet<string>; chainSuffixes: ReadonlySet<string>; numericEnv: ReadonlySet<string> }): ScanHit[] {
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
    const hits: ScanHit[] = [];
    const lineOf = (n: ts.Node): number => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
    const add = (n: ts.Node, key: string | null, rule: 'a' | 'b'): void => {
        hits.push({ file, line: lineOf(n), key: allowKey(key ?? '<dynamic>'), rule, text: n.getText(sf).slice(0, 120) });
    };
    const visit = (n: ts.Node): void => {
        if (ts.isCallExpression(n) && isNumericParseCall(n)) {
            for (const arg of n.arguments) for (const acc of envAccessesIn(arg)) add(n, accessKey(acc), 'a');
        }
        if (ts.isPrefixUnaryExpression(n) && n.operator === ts.SyntaxKind.PlusToken) {
            for (const acc of envAccessesIn(n.operand)) add(n, accessKey(acc), 'a');
        }
        if (!opts.isParser && isEnvAccess(n) && !isWrite(n)) {
            const key = accessKey(n);
            if (key !== null && isNumericKey(key, opts.specKeys, opts.chainSuffixes, opts.numericEnv)) add(n, key, 'b');
        }
        ts.forEachChild(n, visit);
    };
    visit(sf);
    return hits;
}

/** The property names of `export const <name> = Object.freeze({...})` (or a bare object literal) in the parser module. */
function specTableKeys(sf: ts.SourceFile, name: string): Set<string> {
    const out = new Set<string>();
    for (const s of sf.statements) {
        if (!ts.isVariableStatement(s)) continue;
        for (const d of s.declarationList.declarations) {
            if (!ts.isIdentifier(d.name) || d.name.text !== name || !d.initializer) continue;
            let init: ts.Expression = d.initializer;
            if (ts.isCallExpression(init) && init.arguments.length === 1) init = init.arguments[0];
            if (!ts.isObjectLiteralExpression(init)) throw new Error(`${name} is not an object literal in ${sf.fileName}`);
            for (const p of init.properties) if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) out.add(p.name.text);
        }
    }
    if (out.size === 0) throw new Error(`found no keys of ${name} in ${sf.fileName}`);
    return out;
}

/** Keys whose active `KEY=value` line in .env.example has a numeric value. */
function numericEnvExampleKeys(): Set<string> {
    const out = new Set<string>();
    for (const line of fs.readFileSync(path.join(REPO_ROOT, '.env.example'), 'utf8').split(/\r?\n/)) {
        const m = /^\s*([A-Z][A-Z0-9_]*)=([^\s#]*)/.exec(line);
        if (m && NUMERIC_VALUE_RE.test(m[2])) out.add(m[1]);
    }
    return out;
}

interface Inventory {
    parserFile: string;
    hits: ScanHit[];
    specKeys: Set<string>;
    chainSuffixes: Set<string>;
}

let cached: Inventory | null = null;
function inventory(): Inventory {
    if (cached) return cached;
    const mods = loadRepoModules(['src']);
    const parser = moduleExporting(mods, 'ENV_NUMBER_SPECS');
    const specKeys = specTableKeys(parser.sf, 'ENV_NUMBER_SPECS');
    const chainSuffixes = specTableKeys(parser.sf, 'CHAIN_ENV_NUMBER_SPECS');
    const numericEnv = numericEnvExampleKeys();
    const hits: ScanHit[] = [];
    for (const m of mods.values()) {
        hits.push(...scanSource(m.file, m.sf.getFullText(), { isParser: m.file === parser.file, specKeys, chainSuffixes, numericEnv }));
    }
    cached = { parserFile: parser.file, hits, specKeys, chainSuffixes };
    return cached;
}

const allowed = (h: ScanHit): boolean => ALLOW.some((a) => a.file === h.file && a.key === h.key);

describe('envNumberScan: every numeric setting in src/ goes through the one shared parser (AC-31, D-19, CAP-06)', () => {
    // Measured 2026-11-16 (Node 22.16.0): the src/ walk and the AST pass take about 2 s alone, inside
    // the unit project's 5 s limit with room to spare only when cached; 30 s covers a slow full run.
    it('no numeric env read in src/ is parsed in place or read outside the parser, except the ALLOW list', { timeout: 30_000 }, () => {
        const inv = inventory();
        const offending = inv.hits.filter((h) => !allowed(h)).map((h) => `${h.file}:${h.line} rule (${h.rule}) ${h.key}: ${h.text}`);
        expect(offending, 'a numeric setting read outside src/utils/envNumber.ts (read it with readEnvNumber / readChainEnvNumber, or add an ALLOW entry with its reason)').toEqual([]);
    });

    it('every ALLOW entry matches a read in src/ (a stale entry fails) and carries a reason', { timeout: 30_000 }, () => {
        const inv = inventory();
        const stale = ALLOW.filter((a) => !inv.hits.some((h) => h.file === a.file && h.key === a.key)).map((a) => `${a.file} ${a.key}`);
        expect(stale, 'ALLOW entries whose read is gone (delete them in the commit that converted the read)').toEqual([]);
        for (const a of ALLOW) expect(a.reason.trim().split(/\s+/).length, `${a.file} ${a.key}: a reason of at least 5 words`).toBeGreaterThanOrEqual(5);
    });

    it('an ALLOW entry without pendingTask never names a spec key (the list holds no risk, config, dashboard, exit or anti-rug number)', { timeout: 30_000 }, () => {
        const inv = inventory();
        const bad = ALLOW.filter((a) => a.pendingTask === undefined && (inv.specKeys.has(a.key) || inv.chainSuffixes.has(a.key))).map((a) => `${a.file} ${a.key}`);
        expect(bad).toEqual([]);
    });

    it('the parser module is found by its exported symbol and is excluded from rule (b) only', { timeout: 30_000 }, () => {
        const inv = inventory();
        expect(inv.parserFile).toMatch(/envNumber\.ts$/);
        expect(inv.specKeys.has('SIGINT_GRACE_MS')).toBe(true);
    });
});

describe('envNumberScan self-test: planted source text (the scan is able to fail)', () => {
    const opts = { isParser: false, specKeys: new Set(['X_KEY']), chainSuffixes: new Set(['SNIPE_AMOUNT']), numericEnv: new Set(['Y_KEY', 'Z_KEY', 'ETH_FROM_EXAMPLE']) };
    const scan = (text: string) => scanSource('planted.ts', text, opts);

    it('parseInt(process.env.X) is flagged by rule (a)', () => {
        const hits = scan("const a = parseInt(process.env.X || '10', 10);");
        expect(hits.some((h) => h.rule === 'a' && h.key === 'X')).toBe(true);
    });
    it("Number(process.env['Y']) is flagged by rule (a)", () => {
        expect(scan("const b = Number(process.env['Y']);").some((h) => h.rule === 'a' && h.key === 'Y')).toBe(true);
    });
    it('+process.env.Z is flagged by rule (a)', () => {
        expect(scan('const c = +process.env.Z;').some((h) => h.rule === 'a' && h.key === 'Z')).toBe(true);
    });
    it('Number.parseFloat over a process.env read inside an expression is flagged by rule (a)', () => {
        expect(scan('const d = Number.parseFloat(process.env.W ?? "1");').some((h) => h.rule === 'a' && h.key === 'W')).toBe(true);
    });
    it("readEnvNumber('X') is not flagged", () => {
        expect(scan("const e = readEnvNumber('X_KEY');")).toEqual([]);
    });
    it('a plain read of a spec key, an .env.example-numeric key or a chain-spec key is flagged by rule (b)', () => {
        expect(scan('const f = process.env.X_KEY;').map((h) => `${h.rule}:${h.key}`)).toEqual(['b:X_KEY']);
        expect(scan("const g = process.env['Y_KEY'] || '3';").map((h) => `${h.rule}:${h.key}`)).toEqual(['b:Y_KEY']);
        expect(scan('const h = process.env.BSC_SNIPE_AMOUNT;').map((h) => `${h.rule}:${h.key}`)).toEqual(['b:BSC_SNIPE_AMOUNT']);
        expect(scan('const i = process.env[`${p}_SNIPE_AMOUNT`];').map((h) => `${h.rule}:${h.key}`)).toEqual(['b:SNIPE_AMOUNT']);
    });
    it('a non-numeric key, a write, a delete and the parser module itself are not flagged by rule (b)', () => {
        expect(scan('const j = process.env.DASHBOARD_HOST;')).toEqual([]);
        expect(scan("process.env.X_KEY = '1'; delete process.env.Y_KEY;")).toEqual([]);
        expect(scanSource('parser.ts', 'const k = process.env.X_KEY;', { ...opts, isParser: true })).toEqual([]);
    });
});
