// .planning/audit/tools/set-triage.ts
//
// Phase 23 / Plan 23-04 (D-21; AC-08, AC-11, AC-13, AC-16, AC-17) - the one
// writer of a finding's Phase 23 `triage` block. Triage plans record an outcome
// with this tool instead of hand-editing JSON; check.ts judges whether the
// outcome has its evidence (`--stage partial` reports unfinished items as
// PENDING, `--stage triage` fails them). The contract is PROTOCOL.md section
// "Phase 23 triage record".
//
// Usage (Node 26 or newer by absolute path, .nvmrc; never `nvm use`):
//   PATH="$N26:$PATH" node .planning/audit/tools/set-triage.ts \
//       --id AUD-BUY-002 --outcome confirmed --test-id AUD-BUY-002 --note "<one line>"
//
// What it does:
//   - loads the one finding file findings/<id>.json and refuses an unknown ID
//     or outcome (exit 2);
//   - sets `triage` (outcome, phase "23", and the given fields). When the
//     finding already has a triage block with the SAME outcome, the given flags
//     are merged over it (so a later --ruling or --fork-ref keeps the earlier
//     claims and note); a different outcome replaces the block;
//   - maps the status: confirmed -> confirmed, NOT-A-BUG -> NOT-A-BUG,
//     fixed -> fixed (a finding already `verified` keeps verified),
//     unreproduced -> unchanged (an unreproduced entry stays open). --status
//     overrides the mapping (rarely needed; check.ts still judges consistency);
//   - writes through lib.ts toJson and writeAtomic, so the JSON is byte-stable:
//     writing the same values twice gives the same bytes. A file that was not
//     in the canonical toJson layout (inline arrays) is re-laid out once, and
//     the tool says so; values are unchanged.
// It does not refuse `unreproduced` without --ruling: plan 23-15's skip path and
// the batch plans record it before the operator review record exists, and
// check.ts reports that as PENDING at partial and FAIL at triage.
// It reads only the register under .planning/audit/ (never .env or data/).
//
// Phase 24 (plan 24-02 Task 4; PROTOCOL.md section 7 "Phase 24 records"): --phase 24
// writes phase "24". A phase-24 fixed record names its R2 proof record under
// .planning/phases/24-capital-safety-fixes/proofs/ (--proof) and its test (--test-id);
// --status verified is accepted only with a phase-24 fixed outcome whose proof record's
// contents pass the shared proof judge for this ID. --outcome duplicate --duplicate-of
// records a duplicate candidate (AC-18); --assertion-edit appends an independent gate
// reviewer's stricter/equivalent verdict on a converted assertion edited after its proof.
// --fork-ref on a phase-24 record also accepts the non-UFV fork checks of
// PHASE24_FORK_CHECKS.
//
// D-120 (24-CONTEXT.md): a finding fixed after the D-120 commit names its fix commit
// (--fix-commit <40-hex SHA>) instead of --proof. It is written, and promoted with
// --status verified, only when d120.ts judgeD120Fix accepts it: a non-merge commit after
// the D-120 commit carries "Fixes: <ID>" (none at or before it does) and --fix-commit is
// one of them, and a test( commit before the first of them adds or changes a test file
// citing the ID.
//
// Phase 25 (plan 25-01; PROTOCOL.md section 11 "Phase 25 closure record"): --phase 25 is
// accepted only with --outcome fixed --fix-commit <40-hex SHA> and a --note (--test-id is
// optional; no other record flag). It writes {outcome fixed, phase "25", note, fix_commit
// [, test_id]} only when d120.ts judgePhase25Fix accepts the commit: a non-merge commit in
// HEAD's history after the Phase 24 freeze whose message has the line "Fixes: <ID>".
// Phase 27 (plan 27-01; PROTOCOL.md section 12): --phase 27 is the same closure record with
// phase "27". lib.ts CLOSURE_RECORD_PHASES (['25', '27', '28']) is the one list both this tool and
// check.ts --stage triage read, so the writer and the judge cannot disagree.
// Phase 28 (plan 28-01, D-21; PROTOCOL.md section 13): --phase 28 --outcome fixed is the same
// closure record with phase "28". --phase 28 --outcome operator-wont-fix records an operator
// won't-fix decision: it needs --ruling <the operator's answer, 28-STOP2-LISTS.md and the date>
// and --note, takes no --fix-commit, --test-id or other record flag, and writes
// {outcome operator-wont-fix, phase "28", note, ruling} with status wont-fix. Nothing is closed
// this way before the operator answers the won't-fix list (AC-25).

import '../../../scripts/lib/requireNodeFloor.ts';
import * as fs from 'fs';
import * as path from 'path';
import {
    type Io,
    consoleIo,
    UsageError,
    parseArgs,
    readJson,
    writeAtomic,
    toJson,
    ID_RE,
    STATUSES,
    EVIDENCE_TYPES,
    TRIAGE_OUTCOMES,
    TRIAGE_KEYS,
    CLAIM_RE,
    REVIEW_ID_RE,
    UFV_ID_RE,
    PHASE24_ONLY_OUTCOMES,
    PHASE28_ONLY_OUTCOMES,
    PHASE24_FORK_CHECKS,
    PHASE24_PROOFS_DIR,
    ASSERTION_EDIT_KEYS,
    ASSERTION_EDIT_VERDICTS,
    ASSERTION_EDIT_REVIEWER_RE,
    CLOSURE_RECORD_PHASES,
    TRIAGE_PHASES,
    closureSection,
    repoToplevel,
} from './lib.ts';
import { validateProofRecord, judgeProofRecordFile, type ProofFacts } from '../../../scripts/revert-proof.ts';
import { D120_ANCHOR, type D120Facts, d120Switch, d120GitFacts, judgeD120Fix, judgePhase25Fix } from './d120.ts';

/** Plan 25-01 (and 27-01): the record flags a closure record does not carry (it is {outcome fixed, phase, note, fix_commit[, test_id]}). */
const PHASE25_REFUSED_FLAGS =['proof', 'rail-test', 'ruling', 'needs-fork', 'fork-question', 'fork-ref', 'manual-evidence', 'proven-claim', 'open-claim', 'evidence', 'duplicate-of', 'assertion-edit'];

/** Self-test seams (function parameter only, never a flag): the facts a proof record and a D-120 fix are judged against. */
export interface SetTriageHooks {
    proofFacts?: ProofFacts;
    d120Facts?: D120Facts;
}

const SPEC = {
    id: 'string',
    outcome: 'string',
    note: 'string',
    'test-id': 'string',
    proof: 'string',
    'fix-commit': 'string',
    'rail-test': 'string',
    ruling: 'string',
    'needs-fork': 'bool',
    'fork-question': 'string',
    'fork-ref': 'string',
    'manual-evidence': 'string',
    'proven-claim': 'multi',
    'open-claim': 'multi',
    evidence: 'multi',
    status: 'string',
    phase: 'string',
    'duplicate-of': 'string',
    'assertion-edit': 'string',
    root: 'string',
    repo: 'string',
    help: 'bool',
} as const;

const USAGE = [
    'usage: set-triage.ts --id AUD-<SLICE>-NNN --outcome confirmed|NOT-A-BUG|fixed|unreproduced|duplicate|operator-wont-fix [options] [--root <register dir>] [--repo <dir>]',
    '  --phase <23|24|25|27|28>   the phase recording the outcome (default 23); --phase 24 writes phase "24" (plan 24-02);',
    '                             --phase 25, 27 or 28 with --outcome fixed --fix-commit <sha> (closure record: Phase 25',
    '                             plan 25-01, Phase 27 plan 27-01, Phase 28 plan 28-01; PROTOCOL.md sections 11 to 13);',
    '                             --phase 28 --outcome operator-wont-fix --ruling <operator answer> --note <text> (section 13)',
    '  --note <text>              one-line note (required unless the same-outcome block already has one)',
    '  --test-id <finding ID>     the finding ID of the triage test file that asserts this entry (confirmed: required by check.ts)',
    '  --proof <text>             fixed: the rail test and its RED proof; with --phase 24 the R2 proof record path under',
    '                             .planning/phases/24-capital-safety-fixes/proofs/ (required, with --test-id; no --rail-test)',
    '  --rail-test <title>        fixed: the rail test\'s exact full title path (describe > test)',
    '  --fix-commit <sha>         --phase 24 --outcome fixed, a finding fixed after the D-120 commit: the full SHA of its fix commit',
    '                             (in place of --proof; refused unless a test( commit before its first Fixes: commit cites the ID);',
    '                             with --phase 25: the commit that completes the fix (refused unless its message has "Fixes: <ID>")',
    '  --ruling <review ID>       ruling_ref: the operator review record (reviews/<ID>.json) holding the ruling for this finding;',
    '                             with --phase 28 --outcome operator-wont-fix: ruling, the operator\'s answer (28-STOP2-LISTS.md and the date)',
    '  --needs-fork               the item truly needs a fork run (AC-16); then --fork-question and --fork-ref',
    '  --fork-question <text>     the question the fork run must answer',
    '  --fork-ref <UFV-NN>        the entry in inputs/unrun-fork-verifications.json (owned by Phase 24 or 25); with --phase 24',
    `                             also one of the fork checks ${PHASE24_FORK_CHECKS.join(', ')}`,
    '  --manual-evidence <path>   repo-relative file holding manual evidence (for example a recorded response)',
    '  --proven-claim <claim>     repeatable: a kebab-case knownBug claim that is proven (unreproduced)',
    '  --open-claim <text>        repeatable: what stays unproven (unreproduced with a knownBug)',
    '  --evidence <json>          repeatable: {"type":"code|command","ref":"...","note":"..."} (NOT-A-BUG needs at least one)',
    '  --status <status>          override the outcome-to-status mapping (rarely needed); --status verified is accepted only',
    '                             with --phase 24 --outcome fixed and a proof record whose contents pass for this ID (or, with',
    '                             fix_commit, the D-120 fix and failing-test commits)',
    '  --duplicate-of <ID>        --phase 24 --outcome duplicate: the canonical entry (needs --evidence saying why it is the',
    '                             same defect; the canonical side of the merge is a direct edit, PROTOCOL.md section 5)',
    '  --assertion-edit <file>    --phase 24 --outcome fixed, used by an independent wave-gate agent: append the JSON entry',
    `                             {${ASSERTION_EDIT_KEYS.join(', ')}} to triage.assertion_edits; verdict ${ASSERTION_EDIT_VERDICTS.join(' or ')} only`,
    'Writes findings/<id>.json atomically in the toJson layout. Exit 0 written, 2 refused or crashed.',
];

const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

function str(flags: Record<string, unknown>, name: string): string | undefined {
    const v = flags[name];
    if (v === undefined) return undefined;
    if (!isStr(v)) throw new UsageError(`--${name} needs a non-empty value`);
    return v.trim();
}

function list(flags: Record<string, unknown>, name: string): string[] | undefined {
    const v = flags[name] as string[] | undefined;
    if (v === undefined) return undefined;
    const out = v.map((x) => x.trim());
    if (out.some((x) => !x)) throw new UsageError(`--${name} needs a non-empty value`);
    if (new Set(out).size !== out.length) throw new UsageError(`--${name} repeats a value`);
    return out;
}

function parseEvidence(raw: string): { type: string; ref: string; note: string } {
    let e: any;
    try {
        e = JSON.parse(raw);
    } catch {
        throw new UsageError(`--evidence must be JSON {"type":"code|command","ref":"...","note":"..."}, got ${JSON.stringify(raw)}`);
    }
    if (!isObj(e) || !EVIDENCE_TYPES.includes(e.type) || !isStr(e.ref) || !isStr(e.note) || Object.keys(e).some((k) => !['type', 'ref', 'note'].includes(k)))
        throw new UsageError('--evidence must be exactly {type: code|command, ref, note}, each non-empty');
    if (e.type === 'code' && !ID_RE.codeRef.test(e.ref)) throw new UsageError(`--evidence code ref '${e.ref}' must be path:line[-line]@sha`);
    return { type: e.type, ref: e.ref, note: e.note };
}

export function run(argv: string[], io: Io = consoleIo, hooks: SetTriageHooks = {}): number {
    try {
        const { flags, positional } = parseArgs(argv, SPEC as unknown as Record<string, 'string' | 'bool' | 'multi'>);
        if (flags.help) {
            for (const l of USAGE) io.out(l);
            return 0;
        }
        if (positional.length) throw new UsageError(`unexpected argument '${positional[0]}'`);
        const id = str(flags, 'id');
        const outcome = str(flags, 'outcome');
        if (!id) throw new UsageError('--id is required');
        if (!ID_RE.finding.test(id)) throw new UsageError(`--id ${id} is not a finding ID (AUD-<SLICE>-NNN)`);
        if (!outcome) throw new UsageError('--outcome is required');
        if (!TRIAGE_OUTCOMES.includes(outcome)) throw new UsageError(`unknown outcome '${outcome}' (one of ${TRIAGE_OUTCOMES.join(', ')})`);
        const phase = str(flags, 'phase') ?? '23';
        if (!TRIAGE_PHASES.includes(phase)) throw new UsageError(`--phase must be ${TRIAGE_PHASES.slice(0, -1).join(', ')} or ${TRIAGE_PHASES[TRIAGE_PHASES.length - 1]}, got ${phase}`);
        const closure = CLOSURE_RECORD_PHASES.includes(phase);
        // Plan 28-01 (D-21, PROTOCOL.md section 13): an operator won't-fix decision, {outcome, phase "28", note, ruling}.
        const wontFix = phase === '28' && outcome === 'operator-wont-fix';
        if (wontFix) {
            if (flags.ruling === undefined) throw new UsageError("--outcome operator-wont-fix needs --ruling, the operator's answer that rules won't-fix (28-STOP2-LISTS.md and the date; D-21, AC-25)");
            const extra = [...PHASE25_REFUSED_FLAGS.filter((k) => k !== 'ruling'), 'fix-commit', 'test-id'].filter((k) => flags[k] !== undefined);
            if (extra.length) throw new UsageError(`a Phase 28 operator-wont-fix record carries only --ruling and --note; refused: ${extra.map((k) => `--${k}`).join(', ')}`);
            if (flags.status !== undefined) throw new UsageError('--status is not accepted with --outcome operator-wont-fix (the record is written wont-fix)');
        } else if (closure) {
            // Plan 25-01 (PROTOCOL.md section 11), plan 27-01 (section 12), plan 28-01 (section 13): a closure record only.
            if (outcome !== 'fixed' || flags['fix-commit'] === undefined)
                throw new UsageError(`--phase ${phase} is accepted only with --outcome fixed --fix-commit <sha>${phase === '28' ? ' or --outcome operator-wont-fix --ruling <operator answer>' : ''} (the Phase ${phase} closure record, ${closureSection(phase)})`);
            const extra = PHASE25_REFUSED_FLAGS.filter((k) => flags[k] !== undefined);
            if (extra.length) throw new UsageError(`a Phase ${phase} closure record carries only --fix-commit, --note and --test-id; refused: ${extra.map((k) => `--${k}`).join(', ')}`);
            if (flags.status !== undefined) throw new UsageError(`--status is not accepted with --phase ${phase} (a Phase ${phase} closure record is written fixed)`);
        }
        if (PHASE24_ONLY_OUTCOMES.includes(outcome) && phase !== '24') throw new UsageError(`outcome ${outcome} is valid only with --phase 24`);
        if (PHASE28_ONLY_OUTCOMES.includes(outcome) && phase !== '28') throw new UsageError(`outcome ${outcome} is valid only with --phase 28`);
        for (const k of ['duplicate-of', 'assertion-edit'])
            if (flags[k] !== undefined && phase !== '24') throw new UsageError(`--${k} is valid only with --phase 24`);

        const root = path.resolve(typeof flags.root === 'string' ? flags.root : path.join(import.meta.dirname, '..'));
        const rel = `findings/${id}.json`;
        const abs = path.join(root, 'findings', `${id}.json`);
        if (!fs.existsSync(abs)) throw new UsageError(`unknown finding ${id}: ${rel} does not exist under ${root}`);
        const before = fs.readFileSync(abs, 'utf8');
        const f = readJson(abs, rel);
        if (f.error || !isObj(f.data)) throw new Error(`${rel} is unreadable or not an object: ${f.error ?? 'not an object'}`);
        const d = f.data;
        if (d.id !== id) throw new Error(`${rel} holds id ${String(d.id)}, not ${id}`);

        const prev = isObj(d.triage) ? d.triage : null;
        // A closure record (Phase 25 or 27) never inherits another phase's fixed block (its proof or rail_test).
        const merged: Record<string, unknown> = prev && prev.outcome === outcome && (!closure || prev.phase === phase) ? { ...prev } : {};
        merged.outcome = outcome;
        merged.phase = phase;
        const set = (key: string, value: unknown) => {
            if (value !== undefined) merged[key] = value;
        };
        set('note', str(flags, 'note'));
        const testId = str(flags, 'test-id');
        if (testId !== undefined && !ID_RE.finding.test(testId)) throw new UsageError(`--test-id ${testId} is not a finding ID`);
        set('test_id', testId);
        set('proof', str(flags, 'proof'));
        const fixCommit = str(flags, 'fix-commit');
        if (fixCommit !== undefined) {
            if (!closure && (phase !== '24' || outcome !== 'fixed')) throw new UsageError('--fix-commit is valid only with --phase 24 --outcome fixed (D-120)');
            if (!ID_RE.sha.test(fixCommit)) throw new UsageError(`--fix-commit ${fixCommit} must be a full 40-hex commit SHA`);
        }
        set('fix_commit', fixCommit);
        set('rail_test', str(flags, 'rail-test'));
        const ruling = str(flags, 'ruling');
        if (wontFix) set('ruling', ruling);
        else {
            if (ruling !== undefined && !REVIEW_ID_RE.test(ruling)) throw new UsageError(`--ruling ${ruling} is not an operator review id such as TRIAGE-REVIEW-01`);
            set('ruling_ref', ruling);
        }
        if (flags['needs-fork']) merged.needs_fork = true;
        set('fork_question', str(flags, 'fork-question'));
        const forkRef = str(flags, 'fork-ref');
        if (forkRef !== undefined && !UFV_ID_RE.test(forkRef)) {
            if (phase !== '24') throw new UsageError(`--fork-ref ${forkRef} is not a UFV entry id (UFV-NN)`);
            if (!PHASE24_FORK_CHECKS.includes(forkRef)) throw new UsageError(`--fork-ref ${forkRef} is neither a UFV entry id (UFV-NN) nor a Phase 24 fork check (${PHASE24_FORK_CHECKS.join(', ')})`);
        }
        set('fork_ref', forkRef);
        const manual = str(flags, 'manual-evidence');
        if (manual !== undefined && (manual.includes('\\') || path.isAbsolute(manual) || manual.split('/').includes('..')))
            throw new UsageError(`--manual-evidence ${manual} must be a repo-relative path with forward slashes`);
        set('manual_evidence', manual);
        const proven = list(flags, 'proven-claim');
        if (proven?.some((c) => !CLAIM_RE.test(c))) throw new UsageError('--proven-claim must be the kebab-case claim literal of a knownBug call');
        set('proven_claims', proven);
        set('open_claims', list(flags, 'open-claim'));
        const ev = flags.evidence as string[] | undefined;
        if (ev !== undefined) merged.evidence = ev.map(parseEvidence);
        if (!isStr(merged.note)) throw new UsageError('--note is required (a one-line note), unless the existing triage block with this outcome already has one');
        const repoOf = () => (typeof flags.repo === 'string' ? path.resolve(flags.repo) : repoToplevel(root));
        // The commits since the Phase 24 freeze (d120.ts's one reading), or the reason they cannot be read.
        const commitFacts = (): D120Facts | string => {
            if (hooks.d120Facts) return hooks.d120Facts;
            const pop = readJson(path.join(root, 'inputs', 'phase24-population.json'), 'inputs/phase24-population.json');
            const frozen = !pop.error && isObj(pop.data) && ID_RE.sha.test(String(pop.data.frozen_at_sha)) ? String(pop.data.frozen_at_sha) : null;
            if (!frozen) return 'inputs/phase24-population.json has no frozen_at_sha to read the Phase 24 commits from';
            const repo = repoOf();
            return d120GitFacts(repo, frozen, d120Switch(repo, D120_ANCHOR));
        };
        // D-120: the fix and failing-test commits of a fix_commit record, judged by the one shared rule.
        const d120Problems = (): string[] => {
            const facts = commitFacts();
            return typeof facts === 'string' ? [facts] : judgeD120Fix(id, merged.fix_commit, facts);
        };
        if (closure && !wontFix) {
            // Plan 25-01 / 27-01 / 28-01: the same rule check.ts --stage triage applies (d120.ts judgePhase25Fix).
            const facts = commitFacts();
            const problems = typeof facts === 'string' ? [facts] : judgePhase25Fix(id, merged.fix_commit, facts);
            if (problems.length) throw new UsageError(`fix_commit refused (Phase ${phase} closure record): ${problems.join('; ')}`);
        }
        if (phase === '24') {
            if (outcome === 'confirmed' && !isStr(merged.test_id)) throw new UsageError('a phase-24 confirmed outcome needs --test-id (the finding ID of the test that asserts it)');
            if (outcome === 'fixed') {
                if ('fix_commit' in merged && 'proof' in merged)
                    throw new UsageError('a phase-24 fixed record names one of --proof (its R2 proof record) or --fix-commit (a fix after the D-120 commit), not both');
                if (!('fix_commit' in merged) && (!isStr(merged.proof) || !String(merged.proof).startsWith(PHASE24_PROOFS_DIR)))
                    throw new UsageError(`a phase-24 fixed outcome needs --proof, the R2 proof record path under ${PHASE24_PROOFS_DIR} (or, fixed after the D-120 commit, --fix-commit)`);
                if (!isStr(merged.test_id)) throw new UsageError('a phase-24 fixed outcome needs --test-id (the finding ID of the test that asserts it, AC-05)');
                if ('fix_commit' in merged) {
                    const problems = d120Problems();
                    if (problems.length) throw new UsageError(`fix_commit refused (D-120): ${problems.join('; ')}`);
                }
            }
        }
        // Duplicate candidates (AC-18): the canonical entry must exist, be canonical, and agree on card and escalation.
        const dupOf = str(flags, 'duplicate-of');
        if (outcome === 'duplicate') {
            const canonicalId = dupOf ?? (isStr(d.duplicate_of) ? d.duplicate_of : undefined);
            if (!canonicalId) throw new UsageError('--outcome duplicate needs --duplicate-of <canonical ID>');
            if (!ID_RE.finding.test(canonicalId) || canonicalId === id) throw new UsageError(`--duplicate-of ${canonicalId} must be another finding ID (PROTOCOL.md section 5)`);
            const cf = readJson(path.join(root, 'findings', `${canonicalId}.json`), `findings/${canonicalId}.json`);
            if (cf.error || !isObj(cf.data)) throw new UsageError(`--duplicate-of ${canonicalId} names no finding (PROTOCOL.md section 5)`);
            const C = cf.data;
            if (isStr(C.duplicate_of)) throw new UsageError(`--duplicate-of ${canonicalId} is itself a duplicate (of ${C.duplicate_of}); a canonical entry is never a duplicate (PROTOCOL.md section 5)`);
            for (const k of ['od_ref', 'escalation_ref'])
                if (d[k] !== null && d[k] !== undefined && d[k] !== C[k])
                    throw new UsageError(`${id}'s ${k} ${String(d[k])} differs from the canonical ${canonicalId}'s ${String(C[k] ?? 'null')}; a duplicate may keep a ${k} only if it equals the canonical one (PROTOCOL.md section 5)`);
            if (!Array.isArray(merged.evidence) || !(merged.evidence as unknown[]).length) throw new UsageError('--outcome duplicate needs at least one --evidence entry saying why it is the same defect');
            if (!['candidate', 'confirmed', 'decided'].includes(String(d.status))) throw new UsageError(`${id} is ${String(d.status)}; only an open finding is recorded as a duplicate`);
            d.duplicate_of = canonicalId;
        } else if (dupOf !== undefined) throw new UsageError('--duplicate-of is valid only with --outcome duplicate');
        // Assertion edits (review L357@0b6e6a0): an independent wave-gate agent's verdict, stricter or equivalent only.
        const editFile = str(flags, 'assertion-edit');
        if (editFile !== undefined) {
            if (outcome !== 'fixed' || !prev || prev.outcome !== 'fixed' || prev.phase !== '24') throw new UsageError('--assertion-edit needs an existing phase-24 fixed record and --outcome fixed');
            let entry: any;
            try {
                entry = JSON.parse(fs.readFileSync(path.resolve(editFile), 'utf8'));
            } catch (e) {
                throw new UsageError(`--assertion-edit ${editFile} is not a readable JSON file: ${e instanceof Error ? e.message : String(e)}`);
            }
            if (!isObj(entry)) throw new UsageError('--assertion-edit must hold one JSON object');
            if (!ASSERTION_EDIT_VERDICTS.includes(entry.verdict))
                throw new UsageError(`--assertion-edit verdict ${JSON.stringify(entry.verdict)} is refused: only ${ASSERTION_EDIT_VERDICTS.join(' or ')} is recorded; a weaker assertion is diagnosed and returned as a gap (24-FIX-PROTOCOL.md section 10 item 7)`);
            const keys = Object.keys(entry);
            const extra = keys.filter((k) => !ASSERTION_EDIT_KEYS.includes(k));
            const missing = ASSERTION_EDIT_KEYS.filter((k) => !keys.includes(k));
            if (extra.length || missing.length) throw new UsageError(`--assertion-edit entry must have exactly {${ASSERTION_EDIT_KEYS.join(', ')}}${missing.length ? '; missing ' + missing.join(', ') : ''}${extra.length ? '; unknown ' + extra.join(', ') : ''}`);
            if (!CLAIM_RE.test(String(entry.claim))) throw new UsageError('--assertion-edit claim must be the kebab-case claim literal');
            for (const k of ['proof_correct_sha256', 'proof_actual_sha256', 'head_correct_sha256', 'head_actual_sha256'])
                if (!/^[0-9a-f]{64}$/.test(String(entry[k]))) throw new UsageError(`--assertion-edit ${k} must be a 64-hex sha256`);
            if (!Array.isArray(entry.commits) || !entry.commits.length || entry.commits.some((c: unknown) => !ID_RE.sha.test(String(c)))) throw new UsageError('--assertion-edit commits must be a non-empty array of 40-hex SHAs');
            if (!ASSERTION_EDIT_REVIEWER_RE.test(String(entry.reviewed_by))) throw new UsageError('--assertion-edit reviewed_by must be "wave-<W> gate", W one of A-D (Phase 24) or W1-W4 (Phase 25): an independent gate reviewer, never the fix author');
            if (!isStr(entry.note)) throw new UsageError('--assertion-edit note must be non-empty');
            const ordered: Record<string, unknown> = {};
            for (const k of ASSERTION_EDIT_KEYS) ordered[k] = entry[k];
            merged.assertion_edits = [...(Array.isArray(merged.assertion_edits) ? (merged.assertion_edits as unknown[]) : []), ordered];
        }

        // Canonical key order, so two writers of the same values give the same bytes.
        const triage: Record<string, unknown> = {};
        for (const k of TRIAGE_KEYS) if (k in merged) triage[k] = merged[k];
        for (const k of Object.keys(merged)) if (!TRIAGE_KEYS.includes(k)) triage[k] = merged[k];

        const oldStatus = String(d.status);
        let status = oldStatus;
        const override = str(flags, 'status');
        if (override !== undefined) {
            if (!STATUSES.includes(override)) throw new UsageError(`--status must be one of ${STATUSES.join(', ')}`);
            if (override === 'verified') {
                // Promotion consumes validated proof contents, never an existing path (review L196, L358, L471@0b6e6a0).
                if (phase !== '24' || outcome !== 'fixed') throw new UsageError('--status verified is accepted only with --phase 24 --outcome fixed');
                const rel = String(merged.proof);
                let problems: string[];
                // D-120: a fix_commit record (no proof) is judged by the D-120 rule; a proof record is judged as before.
                if ('fix_commit' in merged && !('proof' in merged)) problems = d120Problems();
                else if (hooks.proofFacts) {
                    const abs = path.join(repoOf(), ...rel.split('/'));
                    let record: any = null;
                    try {
                        record = JSON.parse(fs.readFileSync(abs, 'utf8'));
                    } catch {
                        record = null;
                    }
                    problems = !fs.existsSync(abs) ? [`proof file ${rel} is missing`] : !isObj(record) || record.kind !== 'finding' ? [`proof file ${rel} is not a finding proof record`] : validateProofRecord(record, hooks.proofFacts, id);
                } else problems = judgeProofRecordFile(repoOf(), id, rel, 'finding');
                if (problems.length) throw new UsageError(`--status verified refused: ${problems.join('; ')}`);
            }
            status = override;
        } else if (outcome === 'confirmed') status = 'confirmed';
        else if (outcome === 'NOT-A-BUG') status = 'NOT-A-BUG';
        else if (outcome === 'fixed') status = oldStatus === 'verified' ? 'verified' : 'fixed';
        else if (outcome === 'operator-wont-fix') status = 'wont-fix';

        d.triage = triage;
        d.status = status;
        const after = toJson(d);
        writeAtomic(abs, after);
        const notes: string[] = [];
        if (prev && prev.outcome !== outcome) notes.push(`replaced the previous ${String(prev.outcome)} triage block`);
        if (prev && prev.outcome === outcome) notes.push('merged over the existing triage block');
        if (toJson(JSON.parse(before.charCodeAt(0) === 0xfeff ? before.slice(1) : before)) !== before) notes.push('the file was re-laid out once in the canonical toJson format; values unchanged');
        io.out(`set-triage: ${id} outcome ${outcome}, status ${oldStatus} -> ${status}${notes.length ? ' (' + notes.join('; ') + ')' : ''}`);
        return 0;
    } catch (e) {
        if (e instanceof UsageError) {
            io.err(`set-triage: ${e.message}`);
            return 2;
        }
        io.err(`set-triage: crashed: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
        return 2;
    }
}

if (import.meta.main) {
    process.exitCode = run(process.argv.slice(2));
}
