// .planning/audit/tools/set-ruling.ts
//
// Phase 24 / Plan 24-01 (AC-45, AC-46, AC-47; review concern L40@0b6e6a0) - the
// one writer of a decision card's Phase 24 `decided` block. A ruling is
// recorded with this tool instead of hand-editing JSON; check.ts judges it on
// every run. The contract is PROTOCOL.md section 8 "Phase 24 ruling record".
//
// Usage (Node 22.16.0, ABI 127; D-21):
//   PATH="$N22:$PATH" node node_modules/ts-node/dist/bin.js .planning/audit/tools/set-ruling.ts \
//       --card OD-17 --options priority-lane-and-throw,abortable-escalation \
//       --ruling-ids D-02,D-57,D-58 \
//       --ruling-ref .planning/phases/24-capital-safety-fixes/24-CONTEXT.md --date 2026-11-13
//
// What it does:
//   - loads decisions/<card>.json and refuses an unknown card, a proposed card,
//     or a card decided in the Phase 22 {date, ruling} shape (exit 2);
//   - with --add-option <json file>, appends one option {id, name,
//     behavior_impact, risk} with added_in "phase-24-discussion" before the
//     options are checked (a ruling that matches no existing option is never
//     bent to fit one); an identical option already on the card is left alone;
//   - refuses an option id that is not on the card;
//   - never takes the ruling text from the command line. It extracts the
//     verbatim paragraph of each --ruling-ids ID from --ruling-ref with
//     lib.ts extractRulingParagraphs (CRLF normalised to LF first), refuses an
//     ID with no paragraph or with two, and stores the text with its sha256;
//   - holds the IDs to the committed card-to-ruling map
//     (inputs/phase24-ruling-map.json): the card needs an entry equal to
//     --ruling-ids, and a ruling paragraph that names cards in its lead must
//     name this card. A re-ruling updates the map entry first, then runs this;
//   - sets status "decided" and decided {date, ruling, ruling_ids,
//     ruling_sha256, option_ids, ruling_ref, provisional?}, written through
//     lib.ts toJson and writeAtomic, so the JSON is byte-stable.
// It reads only the register under .planning/audit/ and the --ruling-ref file
// (never .env or data/).

if (process.versions.modules !== '127') {
    process.stderr.write(
        `set-ruling: requires Node 22.16.0 (ABI 127); this is Node ${process.version} ` +
            `(ABI ${process.versions.modules}). Run it with ` +
            `/c/Users/jackc/AppData/Local/nvm/v22.16.0/node.exe (D-21).\n`,
    );
    process.exit(2);
}

import * as fs from 'fs';
import * as path from 'path';
import {
    Io,
    consoleIo,
    UsageError,
    parseArgs,
    readJson,
    writeAtomic,
    toJson,
    locations,
    ID_RE,
    RULING_ID_RE,
    PHASE24_RULING_MAP_REL,
    PHASE24_DECIDED_KEYS,
    RulingExtractError,
    extractRulingParagraphsEach,
    rulingLeadCards,
    repoRelProblem,
    sha256Hex,
    isPhase24Decided,
} from './lib';

const SPEC = {
    card: 'string',
    options: 'string',
    'ruling-ids': 'string',
    'ruling-ref': 'string',
    date: 'string',
    provisional: 'string',
    'add-option': 'string',
    root: 'string',
    repo: 'string',
    help: 'bool',
} as const;

const USAGE = [
    'usage: set-ruling.ts --card OD-n --options <id[,id]> --ruling-ids <D-nn[,D-nn]> --ruling-ref <path> --date YYYY-MM-DD [options]',
    '  --card OD-n                the decision card (decisions/OD-n.json)',
    '  --options <id,id>          the option ids the ruling chooses; each must be in the card\'s options[].id',
    '  --ruling-ids <D-nn,D-nn>   the ruling IDs this card records, in source order (for example D-02 or D-19,D-22);',
    '                             must equal the card\'s entry in inputs/phase24-ruling-map.json',
    '  --ruling-ref <path>        repo-relative file the ruling paragraphs are extracted from (must exist)',
    '  --date YYYY-MM-DD          the ruling date',
    '  --provisional <text>       the fork check that can re-open this ruling (D-49)',
    '  --add-option <json file>   append one option {id, name, behavior_impact, risk} (added_in phase-24-discussion) before it is referenced',
    'The ruling text is never typed: it is the verbatim paragraph of each ruling ID, extracted from --ruling-ref.',
    'Writes decisions/<card>.json atomically in the toJson layout. Exit 0 written, 2 refused or crashed.',
];

const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

function str(flags: Record<string, unknown>, name: string): string | undefined {
    const v = flags[name];
    if (v === undefined) return undefined;
    if (!isStr(v)) throw new UsageError(`--${name} needs a non-empty value`);
    return v.trim();
}

function csv(flags: Record<string, unknown>, name: string): string[] {
    const v = str(flags, name);
    if (v === undefined) throw new UsageError(`--${name} is required`);
    const out = v.split(',').map((x) => x.trim());
    if (out.some((x) => !x)) throw new UsageError(`--${name} has an empty entry`);
    if (new Set(out).size !== out.length) throw new UsageError(`--${name} repeats a value`);
    return out;
}

/** The committed card-to-ruling map, validated enough to read one entry. */
function loadMap(root: string): Record<string, string[]> {
    const abs = path.join(root, ...PHASE24_RULING_MAP_REL.split('/'));
    if (!fs.existsSync(abs)) throw new UsageError(`no Phase 24 ruling map at ${PHASE24_RULING_MAP_REL}; every Phase 24 ruling is held to it`);
    const f = readJson(abs, PHASE24_RULING_MAP_REL);
    if (f.error || !isObj(f.data) || !isObj(f.data.cards)) throw new UsageError(`${PHASE24_RULING_MAP_REL} must be {source, cards: {OD-n: [D-nn, ...]}}`);
    return f.data.cards as Record<string, string[]>;
}

function readOption(file: string): Record<string, unknown> {
    let o: any;
    try {
        o = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
    } catch (e) {
        throw new UsageError(`--add-option ${file} is not readable JSON: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!isObj(o) || !isStr(o.id) || !isStr(o.name) || !isStr(o.behavior_impact) || !isStr(o.risk) || Object.keys(o).some((k) => !['id', 'name', 'behavior_impact', 'risk'].includes(k)))
        throw new UsageError('--add-option must hold exactly {id, name, behavior_impact, risk}, each non-empty');
    return { id: o.id, name: o.name, behavior_impact: o.behavior_impact, risk: o.risk, added_in: 'phase-24-discussion' };
}

export function run(argv: string[], io: Io = consoleIo): number {
    try {
        const { flags, positional } = parseArgs(argv, SPEC as unknown as Record<string, 'string' | 'bool' | 'multi'>);
        if (flags.help) {
            for (const l of USAGE) io.out(l);
            return 0;
        }
        if (positional.length) throw new UsageError(`unexpected argument '${positional[0]}'`);
        const cardId = str(flags, 'card');
        if (!cardId) throw new UsageError('--card is required');
        if (!ID_RE.card.test(cardId)) throw new UsageError(`--card ${cardId} is not a decision card ID (OD-n)`);
        const optionIds = csv(flags, 'options');
        const rulingIds = csv(flags, 'ruling-ids');
        for (const id of rulingIds) if (!RULING_ID_RE.test(id)) throw new UsageError(`--ruling-ids ${id} is not a ruling ID (D-NN)`);
        const rulingRef = str(flags, 'ruling-ref');
        if (!rulingRef) throw new UsageError('--ruling-ref is required');
        const relProblem = repoRelProblem(rulingRef);
        if (relProblem) throw new UsageError(`--ruling-ref ${relProblem}`);
        const date = str(flags, 'date');
        if (!date) throw new UsageError('--date is required');
        if (!ID_RE.date.test(date)) throw new UsageError(`--date ${date} must be YYYY-MM-DD`);
        const provisional = str(flags, 'provisional');

        const loc = locations(flags);
        const refAbs = path.join(loc.repo, ...rulingRef.split('/'));
        if (!fs.existsSync(refAbs) || !fs.statSync(refAbs).isFile()) throw new UsageError(`--ruling-ref ${rulingRef} names no file in the repository`);
        const rel = `decisions/${cardId}.json`;
        const abs = path.join(loc.root, 'decisions', `${cardId}.json`);
        if (!fs.existsSync(abs)) throw new UsageError(`unknown card ${cardId}: ${rel} does not exist under ${loc.root}`);
        const f = readJson(abs, rel);
        if (f.error || !isObj(f.data)) throw new Error(`${rel} is unreadable or not an object: ${f.error ?? 'not an object'}`);
        const d = f.data;
        if (d.id !== cardId) throw new Error(`${rel} holds id ${String(d.id)}, not ${cardId}`);
        if (d.status === 'decided' && !isPhase24Decided(d.decided))
            throw new UsageError(`${cardId} is already decided in the Phase 22 {date, ruling} shape; set-ruling.ts records Phase 24 rulings only`);
        if (!Array.isArray(d.options)) throw new Error(`${rel} has no options array`);

        const notes: string[] = [];
        const addFile = str(flags, 'add-option');
        if (addFile !== undefined) {
            const opt = readOption(addFile);
            const existing = d.options.find((o: any) => o?.id === opt.id);
            if (existing && JSON.stringify(existing) !== JSON.stringify(opt))
                throw new UsageError(`--add-option ${opt.id}: ${cardId} already has an option ${opt.id} with different content`);
            if (!existing) {
                d.options.push(opt);
                notes.push(`added option ${opt.id}`);
            }
        }
        const known = d.options.map((o: any) => String(o?.id));
        for (const o of optionIds) if (!known.includes(o)) throw new UsageError(`option ${o} is not one of ${cardId}'s options (${known.join(', ')})`);

        const source = fs.readFileSync(refAbs, 'utf8');
        let paragraphs: string[];
        try {
            paragraphs = extractRulingParagraphsEach(source, rulingIds);
        } catch (e) {
            if (e instanceof RulingExtractError) throw new UsageError(`${rulingRef}: ${e.message}`);
            throw e;
        }
        // Source order: the IDs are recorded in the order their paragraphs appear.
        const lf = '\n' + source.replace(/\r\n/g, '\n');
        const at = rulingIds.map((id) => lf.indexOf(`\n- **${id} `));
        for (let i = 1; i < at.length; i++)
            if (at[i] < at[i - 1]) throw new UsageError(`--ruling-ids must follow the order of ${rulingRef} (${rulingIds[i]} comes before ${rulingIds[i - 1]} there)`);

        const map = loadMap(loc.root);
        const entry = map[cardId];
        if (!Array.isArray(entry)) throw new UsageError(`${cardId} has no entry in ${PHASE24_RULING_MAP_REL}; add the card-to-ruling mapping first`);
        if (JSON.stringify(entry) !== JSON.stringify(rulingIds))
            throw new UsageError(`${cardId} ruling_ids [${rulingIds.join(', ')}] differ from the Phase 24 ruling map entry [${entry.join(', ')}]`);
        rulingIds.forEach((id, i) => {
            const named = rulingLeadCards(paragraphs[i]);
            if (named.length && !named.includes(cardId)) throw new UsageError(`${id} names ${named.join(', ')}, not ${cardId}`);
        });

        const ruling = paragraphs.join('\n\n');
        const decided: Record<string, unknown> = {
            date,
            ruling,
            ruling_ids: rulingIds,
            ruling_sha256: sha256Hex(ruling),
            option_ids: optionIds,
            ruling_ref: rulingRef,
        };
        if (provisional !== undefined) decided.provisional = provisional;
        const ordered: Record<string, unknown> = {};
        for (const k of PHASE24_DECIDED_KEYS) if (k in decided) ordered[k] = decided[k];

        const oldStatus = String(d.status);
        if (isPhase24Decided(d.decided)) notes.push('replaced the previous Phase 24 ruling');
        d.status = 'decided';
        d.decided = ordered;
        writeAtomic(abs, toJson(d));
        io.out(`set-ruling: ${cardId} status ${oldStatus} -> decided, options ${optionIds.join(', ')}, ruling ${rulingIds.join(', ')} (sha256 ${String(ordered.ruling_sha256).slice(0, 12)})${notes.length ? ' (' + notes.join('; ') + ')' : ''}`);
        return 0;
    } catch (e) {
        if (e instanceof UsageError) {
            io.err(`set-ruling: ${e.message}`);
            return 2;
        }
        io.err(`set-ruling: crashed: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
        return 2;
    }
}

if (require.main === module) {
    process.exitCode = run(process.argv.slice(2));
}
