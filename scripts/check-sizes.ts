// scripts/check-sizes.ts
//
// Phase 27 (STRUCT-05, STRUCT-06; SPEC AC-11 to AC-14): the size gate. No file under src/ may hold
// more than 400 code lines and no function more than 120. ESLint's max-lines rules cannot express the
// counting rule below (they drop a whitespace-only line inside a template literal), so this script
// counts on the TypeScript AST itself.
//
// Usage:
//   node scripts/check-sizes.ts --files [--root <dir>]
//   node scripts/check-sizes.ts --functions [--root <dir>]
//   node scripts/check-sizes.ts --print [--files | --functions] [--root <dir>]
//   npm run check:sizes -- --files
//
// How it decides:
//   - A line is a code line when any non-comment token covers it. Comments are trivia, not tokens,
//     and JSDoc nodes are skipped, so comment-only, JSDoc and blank lines never count. A code line
//     with a trailing comment counts. A token that spans several lines (a multi-line template or
//     string) covers every one of them, so a whitespace-only line inside a template counts.
//   - A file's count is the number of its code lines; the limit is 400.
//   - A function is every function-like node with a body: declarations, methods, constructors,
//     get/set accessors, arrow functions, function expressions and IIFEs. Its span runs from the
//     start of its first token (after leading comments) to its end, and its count is the number of
//     code lines in that span, so a nested function counts inside its parent as well as on its own.
//     The limit is 120.
//   - A function is named by its declared name, by the variable or property it is assigned to, or
//     as Class.member for a class member; anything else (an IIFE, an inline callback) is <anonymous>.
//   - There is no allow-list, no exemption file and no inline-disable comment (NAC-4).
//   - --root defaults to the repository's src/; every .ts, .mts and .cts file under it is scanned.
//
// Behavior:
//   - --files / --functions with nothing over the limit   -> summary line, exit 0
//   - --files / --functions with anything over the limit  -> one line per violation, summary, exit 1
//   - --print                                             -> every file and/or function with its
//                                                            count, largest first, exit 0
//   - Bad arguments, wrong Node, unreadable root, no source file found, or (in --functions mode) no
//     function found                                      -> error to stderr, exit 2
//
// Runs on Node 26 or newer (.nvmrc); the floor is scripts/lib/nodeFloor.ts.
// Zero new npm deps: Node built-ins plus the installed typescript package.

import './lib/requireNodeFloor.ts';
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';
import { mayBeMissing } from '../src/infra/guardReads.ts';

/** A bad argument or an environment the gate cannot run in. Exit 2. */
class UsageError extends Error {}

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const SOURCE_EXTENSIONS = new Set(['.ts', '.mts', '.cts']);
export const FILE_LIMIT = 400;
export const FUNCTION_LIMIT = 120;

type Scope = 'files' | 'functions';

interface GateArgs {
    print: boolean;
    /** Empty when --print was given without a scope: print both. */
    scopes: Scope[];
    root: string;
}

export interface FileSize {
    file: string;
    count: number;
}

export interface FunctionSize {
    file: string;
    /** 1-based line of the function's first token. */
    line: number;
    name: string;
    count: number;
}

function parseGateArgs(argv: string[]): GateArgs {
    const usage = 'usage: check-sizes.ts (--files | --functions | --print [--files | --functions]) [--root <dir>]';
    let print = false;
    const scopes: Scope[] = [];
    let root: string | undefined;
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--print') {
            if (print) throw new UsageError(`${usage} (--print given twice)`);
            print = true;
        } else if (a === '--files' || a === '--functions') {
            const scope = a.slice(2) as Scope;
            if (scopes.includes(scope)) throw new UsageError(`${usage} (${a} given twice)`);
            scopes.push(scope);
        } else if (a === '--root') {
            const value = argv[i + 1];
            if (root !== undefined) throw new UsageError(`${usage} (--root given twice)`);
            if (value === undefined || value === '' || value.startsWith('--')) throw new UsageError(`${usage} (--root needs a directory)`);
            root = value;
            i++;
        } else {
            throw new UsageError(`${usage} (unknown argument ${JSON.stringify(a)})`);
        }
    }
    if (scopes.length > 1) throw new UsageError(`${usage} (one of --files or --functions, not both)`);
    if (!print && scopes.length === 0) throw new UsageError(`${usage} (no mode given)`);
    return { print, scopes, root: root === undefined ? path.join(REPO_ROOT, 'src') : path.resolve(root) };
}

function collectSourceFiles(root: string): string[] {
    let stat: fs.Stats;
    try {
        stat = fs.statSync(root);
    } catch {
        throw new UsageError(`cannot read root ${root}`);
    }
    if (!stat.isDirectory()) throw new UsageError(`root ${root} is not a directory`);
    const found: string[] = [];
    const walk = (dir: string): void => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name))) found.push(full);
        }
    };
    walk(root);
    return found.sort();
}

const isJsDoc = (k: ts.SyntaxKind): boolean => k >= ts.SyntaxKind.FirstJSDocNode && k <= ts.SyntaxKind.LastJSDocNode;

/**
 * For each 0-based line of the file, whether a non-comment, non-JSDoc token covers it. A leaf node
 * (a token) covers every line from its start (after leading trivia) to its end, so each line of a
 * multi-line template or string counts, a whitespace-only one included.
 */
export function codeLineFlags(sf: ts.SourceFile): boolean[] {
    const flags = new Array<boolean>(sf.getLineStarts().length).fill(false);
    const lineOf = (p: number): number => sf.getLineAndCharacterOfPosition(p).line;
    const visit = (n: ts.Node): void => {
        if (isJsDoc(n.kind)) return;
        const kids = n.getChildren(sf);
        if (kids.length > 0) {
            for (const k of kids) visit(k);
            return;
        }
        if (n.kind === ts.SyntaxKind.EndOfFileToken) return;
        const start = n.getStart(sf);
        const end = n.getEnd();
        // A zero-width leaf (an empty list or a missing token) covers no source text.
        if (end <= start) return;
        for (let l = lineOf(start); l <= lineOf(end); l++) flags[l] = true;
    };
    visit(sf);
    return flags;
}

function hasBody(n: ts.Node): n is ts.FunctionLikeDeclaration {
    return ts.isFunctionLike(n) && (n as ts.FunctionLikeDeclaration).body !== undefined;
}

function nameText(name: ts.PropertyName | ts.BindingName | ts.MemberName): string | undefined {
    if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name)) return name.text;
    if (ts.isStringLiteral(name) || ts.isNumericLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text;
    return undefined;
}

function classPrefix(member: ts.Node): string {
    const owner = mayBeMissing(member.parent);
    if (owner && ts.isClassLike(owner)) {
        const cls = owner.name !== undefined ? owner.name.text : undefined;
        if (cls !== undefined) return `${cls}.`;
        // A class expression named by the variable it is assigned to.
        const holder = mayBeMissing(owner.parent);
        if (holder && ts.isVariableDeclaration(holder) && ts.isIdentifier(holder.name)) return `${holder.name.text}.`;
        return '<anonymous>.';
    }
    return '';
}

export function functionName(fn: ts.FunctionLikeDeclaration): string {
    if (ts.isConstructorDeclaration(fn)) return `${classPrefix(fn)}constructor`;
    if (ts.isMethodDeclaration(fn) || ts.isGetAccessorDeclaration(fn) || ts.isSetAccessorDeclaration(fn)) {
        const member = nameText(fn.name) ?? '<computed>';
        return `${classPrefix(fn)}${member}`;
    }
    if (ts.isFunctionDeclaration(fn) || ts.isFunctionExpression(fn)) {
        if (fn.name !== undefined) return fn.name.text;
    }
    // An arrow or an unnamed function expression: the name it is assigned to, through parentheses
    // and type assertions.
    let holder = mayBeMissing(fn.parent);
    while (holder && (ts.isParenthesizedExpression(holder) || ts.isAsExpression(holder) || ts.isSatisfiesExpression(holder))) {
        holder = mayBeMissing(holder.parent);
    }
    if (holder) {
        if (ts.isVariableDeclaration(holder) && ts.isIdentifier(holder.name)) return holder.name.text;
        if (ts.isPropertyAssignment(holder)) return nameText(holder.name) ?? '<anonymous>';
        if (ts.isPropertyDeclaration(holder)) return `${classPrefix(holder)}${nameText(holder.name) ?? '<computed>'}`;
        if (ts.isBinaryExpression(holder) && holder.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
            const left = holder.left;
            if (ts.isIdentifier(left)) return left.text;
            if (ts.isPropertyAccessExpression(left)) return left.name.text;
        }
    }
    return '<anonymous>';
}

function relPath(file: string): string {
    const rel = path.relative(REPO_ROOT, file);
    const inside = rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
    return (inside ? rel : file).split(path.sep).join('/');
}

export interface FileScan {
    file: FileSize;
    functions: FunctionSize[];
}

export function scanFile(file: string): FileScan {
    const text = fs.readFileSync(file, 'utf8');
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const flags = codeLineFlags(sf);
    // prefix[l] = code lines among lines 0..l-1
    const prefix = new Array<number>(flags.length + 1).fill(0);
    let running = 0;
    for (let l = 0; l < flags.length; l++) {
        running += flags[l] ? 1 : 0;
        prefix[l + 1] = running;
    }
    const before = (l: number): number => {
        const n = prefix[l];
        if (n === undefined) throw new Error(`check-sizes: no code-line count before line index ${l} of ${file}`);
        return n;
    };
    const lineOf = (p: number): number => sf.getLineAndCharacterOfPosition(p).line;
    const rel = relPath(file);
    const functions: FunctionSize[] = [];
    const visit = (n: ts.Node): void => {
        if (hasBody(n)) {
            const first = lineOf(n.getStart(sf));
            const last = lineOf(n.getEnd());
            functions.push({ file: rel, line: first + 1, name: functionName(n), count: before(last + 1) - before(first) });
        }
        ts.forEachChild(n, visit);
    };
    visit(sf);
    return { file: { file: rel, count: before(flags.length) }, functions };
}

function bySize<T extends { count: number; file: string }>(a: T, b: T): number {
    return b.count - a.count || a.file.localeCompare(b.file);
}

function main(): void {
    try {
        const args = parseGateArgs(process.argv.slice(2));
        const files = collectSourceFiles(args.root);
        if (files.length === 0) throw new UsageError(`no .ts, .mts or .cts files under ${args.root}; the scan checked nothing`);
        const scans = files.map(scanFile);
        const fileSizes = scans.map((s) => s.file);
        const functionSizes = scans.flatMap((s) => s.functions);

        if (args.print) {
            const scopes: Scope[] = args.scopes.length > 0 ? args.scopes : ['files', 'functions'];
            if (scopes.includes('files')) {
                for (const f of [...fileSizes].sort(bySize)) console.log(`${f.file}: ${f.count}`);
            }
            if (scopes.includes('functions')) {
                for (const f of [...functionSizes].sort((a, b) => bySize(a, b) || a.line - b.line)) console.log(`${f.file}:${f.line} ${f.name}: ${f.count}`);
            }
            console.log(`check-sizes: ${files.length} files scanned, ${functionSizes.length} functions measured`);
            process.exit(0);
        }

        if (args.scopes[0] === 'files') {
            const over = fileSizes.filter((f) => f.count > FILE_LIMIT).sort(bySize);
            for (const f of over) console.log(`${f.file}: ${f.count} code lines (limit ${FILE_LIMIT})`);
            console.log(`check-sizes: ${files.length} files scanned, ${over.length} files over ${FILE_LIMIT} code lines`);
            process.exit(over.length === 0 ? 0 : 1);
        }

        if (functionSizes.length === 0) throw new UsageError(`no function found under ${args.root}; the scan checked nothing`);
        const over = functionSizes.filter((f) => f.count > FUNCTION_LIMIT).sort((a, b) => bySize(a, b) || a.line - b.line);
        for (const f of over) console.log(`${f.file}:${f.line} ${f.name}: ${f.count} code lines (limit ${FUNCTION_LIMIT})`);
        console.log(`check-sizes: ${files.length} files scanned, ${over.length} functions over ${FUNCTION_LIMIT} code lines`);
        process.exit(over.length === 0 ? 0 : 1);
    } catch (e) {
        console.error(`check-sizes: ${e instanceof Error ? e.message : String(e)}`);
        process.exit(2);
    }
}

if (import.meta.main) main();
