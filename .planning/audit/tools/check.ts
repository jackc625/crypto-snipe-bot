// .planning/audit/tools/check.ts
//
// Phase 22 / Plan 22-04 (D-15; AC-31, AC-32, AC-34, AC-37..AC-40; NAC-09,
// NAC-10, NAC-12) - mechanical completeness and consistency checker for the
// audit register under .planning/audit/. The written contract it enforces is
// PROTOCOL.md.
//
// Usage (Node 26 or newer by absolute path, .nvmrc; never `nvm use`):
//   PATH="$N26:$PATH" node .planning/audit/tools/check.ts \
//       --stage partial|triage|consolidation|final|phase24 [--through-wave 0|A|B|C|D] [--slice <SLICE>]... [--root <dir>] [--repo <dir>]
//   PATH="$N26:$PATH" node .planning/audit/tools/check.ts --self-test
//
// Stages:
//   partial        schema and fields of every file in scope, ID format and
//                  uniqueness (always global), NAC-09, NAC-10, NAC-12, the
//                  operator_response/acknowledgement_evidence rule, AC-39
//                  consistency, capability rules. Things an area audit has not
//                  finished yet (missing escalation_ref on an escalation-required
//                  item, unresolved alias, missing ledger row or sweep cell,
//                  unresolved reference) print as PENDING (exit stays 0).
//                  --slice <S> (repeatable, partial only) limits the per-file
//                  checks to that slice's files; ID uniqueness stays global.
//                  The Phase 23 triage rules (checkTriage) run here too: a
//                  triage outcome that is not finished prints PENDING.
//   triage         (Phase 23, D-21) partial's checks with the triage rules
//                  promoted to FAIL: every member of the frozen triage
//                  population (inputs/triage-population.json joined with the
//                  live set) has exactly one outcome and its evidence. It never
//                  runs the consolidation or HEAD-universe checks, so files this
//                  phase adds do not need Phase 22 audit rows to pass it.
//                  Phase 24 (plan 24-01) adds, at every stage: a card decided
//                  in the Phase 24 shape (decided.option_ids) must carry the
//                  verbatim paragraphs of its ruling_ids, re-extracted from
//                  ruling_ref on every run, with a matching ruling_sha256, and
//                  must equal its entry in inputs/phase24-ruling-map.json; and
//                  a finding with found_phase "24" that a Phase 24 decided card
//                  lists stays out of the Phase 23 triage population.
//                  Phase 25 (plan 25-01; PROTOCOL.md section 11): a phase "25"
//                  record is outcome fixed only and names fix_commit, a non-merge
//                  commit of frozen_at_sha..HEAD whose message has the line
//                  "Fixes: <ID>" (d120.ts judgePhase25Fix); no proof, rail_test,
//                  closes-finding marker or Phase 23 run evidence.
//                  Phase 27 (plan 27-01; PROTOCOL.md section 12): a phase "27"
//                  record is the same closure record, judged by the same rule
//                  (lib.ts CLOSURE_RECORD_PHASES, shared with set-triage.ts).
//                  Phase 28 (plan 28-01; PROTOCOL.md section 13): a phase "28"
//                  record is that fixed closure record, or an operator won't-fix
//                  record {outcome operator-wont-fix, note, ruling} with status
//                  wont-fix, where ruling names the operator's answer (D-21).
//   phase24        (Phase 24, plan 24-02; PROTOCOL.md section 9) triage's checks
//                  plus the closure rules over inputs/phase24-population.json,
//                  judged against lib.ts's frozen constants. --through-wave
//                  0|A|B|C|D (default D) fails only the entries of waves up to
//                  W; later waves print PENDING; at D every PENDING is a FAIL.
//                  Rules 10-13 read the behavior(24-NN) commits since
//                  frozen_at_sha and the earlier waves' GATE-RESULT.json.
//                  D-120 (d120.ts, one switch on the D-120 commit 685fc90): a
//                  fixed record naming triage.fix_commit instead of proof closes
//                  by its fix commit after that commit and a test( commit before
//                  it citing the finding; commits after it skip rule 11 (AC-48)
//                  and the pinned proof record; a file whose last change is after
//                  it needs no re_audit entry. Everything at or before it is
//                  judged exactly as before.
//   consolidation  partial with every PENDING promoted to FAIL, plus: RC-01..28
//                  mapped, required cards present, proposed cards numbered,
//                  20 sweep cells per sweep slice and every finding in the cells
//                  of its classes, thresholds per thresholds slice, the universe
//                  at audit_base_sha, ledger == enumerator at audit_base_sha,
//                  referential integrity and duplicate reconciliation.
//   final          consolidation with the universe and ledger equality at HEAD,
//                  a re_audit entry for every ledger row whose file changed
//                  since audited_sha (ending at the file's last-change SHA),
//                  every input: alias resolved, and the census and full-history
//                  secret-scan records present.
// Output: FAIL, then PENDING, then WARN lines, each sorted, then one RESULT
// line; byte-deterministic. Exit 0 pass, 1 check failure, 2 crash/usage.
//
// --self-test builds a temp fixture register and a temp git repo under
// os.tmpdir() (never inside the repo), proves each required failure case
// fails with its specific message, proves the corrected fixture passes every
// stage and that render.ts is byte-deterministic, prints one line per case,
// and exits 0 only if every case behaves as expected.

import '../../../scripts/lib/requireNodeFloor.ts';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as cp from 'child_process';
import * as ts from 'typescript';
import {
    type Io,
    consoleIo,
    captureIo,
    UsageError,
    parseArgs,
    locations,
    loadConfig,
    listJson,
    readJson,
    stem,
    cmp,
    resolveSha,
    enumerateSlice,
    checkUniverse,
    listTree,
    lastChangeSha,
    toJson,
    TRIAGE_OUTCOMES,
    TRIAGE_KEYS,
    CLAIM_RE,
    REVIEW_ID_RE,
    UFV_ID_RE,
    RULING_ID_RE,
    PHASE24_RULING_MAP_REL,
    PHASE24_DECIDED_KEYS,
    PHASE_NUMBER_RE,
    RulingExtractError,
    extractRulingParagraphs,
    extractRulingParagraphsEach,
    rulingLeadCards,
    repoRelProblem,
    sha256Hex,
    isPhase24Decided,
    isAncestor,
    git,
    PHASE24_FROZEN_COUNT,
    PHASE24_FROZEN_IDS_SHA256,
    PHASE24_GROUPS,
    PHASE24_WAVES,
    PHASE24_PROOFS_DIR,
    PHASE24_FORK_CHECKS,
    PHASE24_ONLY_OUTCOMES,
    PHASE28_ONLY_OUTCOMES,
    CLOSURE_RECORD_PHASES,
    TRIAGE_PHASES,
    closureSection,
    ASSERTION_EDIT_KEYS,
    ASSERTION_EDIT_VERDICTS,
    ASSERTION_EDIT_REVIEWER_RE,
    AREAS,
    CLASS_IDS,
    RC_IDS,
    SEVERITIES,
    CAPITAL_IMPACTS,
    STATUSES,
    ORIGINS,
    TIERS,
    SECRET_CLASSES,
    EVIDENCE_TYPES,
    ESCALATION_ONLY_PREFIXES,
    REQUIRED_CARDS,
    DECIDABLE_CARDS,
    AC37_FIELDS,
    NAC09_PATTERN,
    ID_RE,
    type RegFile,
    type Slice,
    type Config,
} from './lib.ts';
import { run as runSliceFiles } from './slice-files.ts';
import { run as runRender, mergedSweep } from './render.ts';
import { run as runSetTriage } from './set-triage.ts';
import { run as runSetRuling } from './set-ruling.ts';
import { scanFixedBugSource, sharedClaimTests, FIXED_BUG_DECL_PATH, type FixedBugCall } from './fixed-bug-scan.ts';
import { validateProofRecord, judgeProofRecordFile, type ProofFacts } from '../../../scripts/revert-proof.ts';
import { D120_ANCHOR, type D120Switch, type D120Facts, d120Switch, d120GitFacts, judgeD120Fix, judgePhase25Fix } from './d120.ts';

type Level = 'FAIL' | 'PENDING' | 'WARN';
type Stage = 'partial' | 'triage' | 'consolidation' | 'final' | 'phase24';
const STAGES: Stage[] = ['partial', 'triage', 'consolidation', 'final', 'phase24'];

class Report {
    private items = new Set<string>();
    private counts: Record<Level, number> = { FAIL: 0, PENDING: 0, WARN: 0 };
    add(level: Level, file: string, field: string, msg: string): void {
        const line = `${level} ${file} ${field}: ${msg}`;
        if (this.items.has(line)) return;
        this.items.add(line);
        this.counts[level]++;
    }
    count(level: Level): number {
        return this.counts[level];
    }
    /** Every PENDING line becomes a FAIL line (the Phase 24 final judgment: nothing may stay pending). */
    promotePending(): void {
        for (const l of [...this.items]) {
            if (!l.startsWith('PENDING ')) continue;
            this.items.delete(l);
            this.counts.PENDING--;
            const f = 'FAIL ' + l.slice('PENDING '.length);
            if (!this.items.has(f)) {
                this.items.add(f);
                this.counts.FAIL++;
            }
        }
    }
    lines(): string[] {
        const all = [...this.items];
        const out: string[] = [];
        for (const lv of ['FAIL', 'PENDING', 'WARN'] as Level[]) out.push(...all.filter((l) => l.startsWith(lv + ' ')).sort(cmp));
        return out;
    }
}

const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const sevNum = (s: unknown): number => SEVERITIES.indexOf(String(s));

interface Reg {
    root: string;
    repo: string;
    stage: Stage;
    strict: boolean;
    cfg: Config;
    slices: Slice[];
    sliceBy: Map<string, Slice>;
    sel: Set<string> | null;
    findings: RegFile[];
    fById: Map<string, any>;
    escalations: RegFile[];
    eById: Map<string, any>;
    cards: RegFile[];
    cardById: Map<string, any>;
    proposed: RegFile[];
    propById: Map<string, any>;
    notes: RegFile[];
    ledgers: RegFile[];
    sweeps: RegFile[];
    contribs: RegFile[];
    thresholds: RegFile[];
    baseSha: string;
    headSha: string;
    /** The Phase 24 card-to-ruling map (inputs/phase24-ruling-map.json), or null when absent or invalid. */
    rulingMap: Map<string, string[]> | null;
    /** --stage phase24 --through-wave (default D, the final judgment). */
    through: Wave;
    /** Self-test seams (function parameter only). */
    hooks: CheckHooks;
    /** Set by checkTriage for the Phase 24 rules: the test-tree scan, the valid review records and the Phase 23 freeze severities. */
    scan?: KbScan;
    /** Every fixedBug call under test/ (plan 24-02 Task 3), set by checkTriage. */
    fixedCalls?: FixedBugCall[];
    reviews?: Map<string, any>;
    frozenSev23?: Map<string, string>;
    /** The D-120 switch (d120.ts), resolved on first use by d120Of(). */
    d120?: D120Switch;
    r: Report;
}

/**
 * The one D-120 switch (operator ruling D-120, 24-CONTEXT.md): D120_ANCHOR resolved in the
 * repository (a self-test passes its own anchor commit through hooks.d120Anchor). after(sha)
 * is true only for a commit the anchor is a proper ancestor of; an anchor that does not
 * resolve leaves every rule strict.
 */
function d120Of(R: Reg): D120Switch {
    if (!R.d120) R.d120 = d120Switch(R.repo, R.hooks.d120Anchor ?? D120_ANCHOR);
    return R.d120;
}

function inSel(R: Reg, slice: string | undefined): boolean {
    return !R.sel || (!!slice && R.sel.has(slice));
}

/** Level for things an area audit may legitimately not have finished yet. */
function pend(R: Reg): Level {
    return R.strict ? 'FAIL' : 'PENDING';
}

/** Level for Phase 23 triage work that may legitimately not be finished yet: FAIL at stage triage and at the Phase 24 stage (which includes it). */
function tri(R: Reg): Level {
    return R.stage === 'triage' || R.stage === 'phase24' ? 'FAIL' : 'PENDING';
}

function findingSlice(id: string): string | undefined {
    return ID_RE.finding.exec(id)?.[1];
}

function escPrefix(id: string): string | undefined {
    return ID_RE.escalation.exec(id)?.[1];
}

function requiresEscalation(d: any): string | null {
    if (d.duplicate_of) return null;
    const tags: string[] = Array.isArray(d.tags) ? d.tags : [];
    if (d.severity === 'S0') return 'S0 (immediate tier)';
    if (tags.includes('rail')) return 'rail finding (immediate tier)';
    if (tags.includes('test-origin-db-row')) return 'test-origin DB row (immediate tier)';
    if (tags.includes('secret') && d.secret_class === 'non-public') return 'non-public secret (immediate tier)';
    if (d.severity === 'S1') return 'S1 (area-batch tier)';
    return null;
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

function loadRegister(root: string, repo: string, stage: Stage, sel: Set<string> | null, through: Wave = 'D', hooks: CheckHooks = {}): Reg {
    const cfg = loadConfig(root);
    const r = new Report();
    const allSweep = listJson(root, 'sweep');
    const R: Reg = {
        root,
        repo,
        stage,
        // Only consolidation and final promote PENDING to FAIL; triage keeps
        // Phase 22's unfinished-audit items at PENDING and fails on its own rules.
        strict: stage === 'consolidation' || stage === 'final',
        cfg,
        slices: cfg.slices,
        sliceBy: new Map(cfg.slices.filter((s) => s && typeof s.slice === 'string').map((s) => [s.slice, s])),
        sel,
        findings: listJson(root, 'findings'),
        fById: new Map(),
        escalations: listJson(root, 'escalations'),
        eById: new Map(),
        cards: listJson(root, 'decisions'),
        cardById: new Map(),
        proposed: listJson(root, 'decisions/proposed'),
        propById: new Map(),
        notes: listJson(root, 'process-notes'),
        ledgers: listJson(root, 'ledger'),
        sweeps: allSweep.filter((f) => !stem(f.rel).startsWith('contrib-')),
        contribs: allSweep.filter((f) => stem(f.rel).startsWith('contrib-')),
        thresholds: listJson(root, 'thresholds'),
        baseSha: cfg.baseSha,
        headSha: '',
        rulingMap: null,
        through,
        hooks,
        r,
    };
    for (const f of R.findings) if (isObj(f.data) && typeof f.data.id === 'string' && !R.fById.has(f.data.id)) R.fById.set(f.data.id, f.data);
    for (const f of R.escalations) if (isObj(f.data) && typeof f.data.id === 'string' && !R.eById.has(f.data.id)) R.eById.set(f.data.id, f.data);
    for (const f of R.cards) if (isObj(f.data) && typeof f.data.id === 'string') R.cardById.set(f.data.id, f.data);
    for (const f of R.proposed) if (isObj(f.data) && typeof f.data.id === 'string') R.propById.set(f.data.id, f.data);
    return R;
}

// ---------------------------------------------------------------------------
// Per-file checks
// ---------------------------------------------------------------------------

const FINDING_REQUIRED = [
    'id', 'title', 'kind', 'area', 'slice', 'severity', 'capital_impact', 'classes', 'files', 'evidence',
    'sibling_sites_checked', 'status', 'origin', 'rc', 'research_suggested_severity', 'severity_rationale',
    'duplicate_of', 'related', 'tags', 'escalation_ref', 'od_ref', 'recommendation', 'reported_by',
    'found_date', 'audited_sha',
];

function evidenceRefs(d: any): string[] {
    const refs: string[] = [];
    for (const e of Array.isArray(d.evidence) ? d.evidence : []) if (e && typeof e.ref === 'string') refs.push(e.ref);
    for (const s of Array.isArray(d.sub_claims) ? d.sub_claims : []) {
        const ev = s?.evidence;
        if (typeof ev === 'string') refs.push(ev);
        else if (Array.isArray(ev)) for (const x of ev) refs.push(typeof x === 'string' ? x : String(x?.ref ?? ''));
    }
    return refs;
}

function checkNac09(R: Reg, file: string, refs: string[]): void {
    for (const ref of refs)
        if (NAC09_PATTERN.test(ref.replace(/\\/g, '/')))
            R.r.add('FAIL', file, 'evidence', `NAC-09: evidence cites a prior .planning VERIFICATION or SUMMARY doc (${ref}); evidence must come from code or commands`);
}

function checkFinding(R: Reg, f: RegFile): void {
    const d = f.data;
    const file = f.rel;
    const add = (field: string, msg: string) => R.r.add('FAIL', file, field, msg);
    for (const k of FINDING_REQUIRED) if (!(k in d)) add(k, `missing required field ${k}`);
    if ('kind' in d && d.kind !== 'finding') add('kind', 'must be "finding"');
    if ('title' in d && !isStr(d.title)) add('title', 'must be a non-empty string');
    const slice = R.sliceBy.get(String(d.slice));
    if ('area' in d) {
        if (slice && (AREAS as readonly string[]).includes(String(slice.area))) {
            if (d.area !== slice.area) add('area', `must be ${slice.area} (the area of slice ${slice.slice})`);
        } else if (!(AREAS as readonly string[]).includes(d.area)) add('area', `must be one of ${AREAS.join(', ')} (the area the finding affects)`);
    }
    if ('severity' in d && !SEVERITIES.includes(d.severity)) add('severity', `must be one of ${SEVERITIES.join(', ')}`);
    if ('capital_impact' in d && !CAPITAL_IMPACTS.includes(d.capital_impact)) add('capital_impact', `must be one of ${CAPITAL_IMPACTS.join(', ')}`);
    if ('classes' in d) {
        if (!Array.isArray(d.classes) || d.classes.some((k: unknown) => !CLASS_IDS.includes(String(k)))) add('classes', 'must be an array of C01..C20');
        else if (new Set(d.classes).size !== d.classes.length) add('classes', 'must not repeat a class');
    }
    if ('files' in d && (!Array.isArray(d.files) || !d.files.length || d.files.some((x: unknown) => !isStr(x)))) add('files', 'must be a non-empty array of repo paths');
    if ('evidence' in d) {
        if (!Array.isArray(d.evidence) || !d.evidence.length) add('evidence', 'must be a non-empty array of {type, ref, note}');
        else
            d.evidence.forEach((e: any, i: number) => {
                if (!isObj(e) || !EVIDENCE_TYPES.includes(e.type) || !isStr(e.ref) || typeof e.note !== 'string')
                    add(`evidence[${i}]`, 'must be {type: code|command, ref: non-empty, note: string}');
                else if (e.type === 'code' && !ID_RE.codeRef.test(e.ref)) add(`evidence[${i}].ref`, `code ref '${e.ref}' must be path:line[-line]@sha`);
            });
    }
    if ('sibling_sites_checked' in d && !isStr(d.sibling_sites_checked))
        add('sibling_sites_checked', 'must be non-empty text naming the sibling sites searched and the result');
    if ('status' in d) {
        if (d.status === 'deferred') add('status', 'status deferred is forbidden (AC-39)');
        else if (!STATUSES.includes(d.status)) add('status', `must be one of ${STATUSES.join(', ')}`);
    }
    if ('origin' in d && !ORIGINS.includes(d.origin)) add('origin', `must be one of ${ORIGINS.join(', ')}`);
    const rc: string[] = Array.isArray(d.rc) ? d.rc : [];
    if ('rc' in d && (!Array.isArray(d.rc) || d.rc.some((x: unknown) => !RC_IDS.includes(String(x))))) add('rc', 'must be an array of zero-padded RC-01..RC-28');
    if ('research_suggested_severity' in d) {
        const v = d.research_suggested_severity;
        if (rc.length && !SEVERITIES.includes(v)) add('research_suggested_severity', 'a research-candidate entry needs the research suggested severity (S0..S4)');
        if (!rc.length && v !== null && !SEVERITIES.includes(v)) add('research_suggested_severity', 'must be null or S0..S4');
    }
    if ('severity_rationale' in d && typeof d.severity_rationale !== 'string') add('severity_rationale', 'must be a string (may be empty)');
    if ('duplicate_of' in d && d.duplicate_of !== null && (!ID_RE.finding.test(String(d.duplicate_of)) || d.duplicate_of === d.id))
        add('duplicate_of', 'must be null or another finding id');
    if ('related' in d && (!Array.isArray(d.related) || d.related.some((x: unknown) => !(ID_RE.finding.test(String(x)) || ID_RE.rcAlias.test(String(x))))))
        add('related', 'must be an array of finding ids (or rc:RC-NN placeholders until consolidation)');
    if ('tags' in d && (!Array.isArray(d.tags) || d.tags.some((x: unknown) => !isStr(x)))) add('tags', 'must be an array of strings');
    const tags: string[] = Array.isArray(d.tags) ? d.tags : [];
    if (tags.includes('secret') && !SECRET_CLASSES.includes(d.secret_class)) add('secret_class', `a secret finding needs secret_class (${SECRET_CLASSES.join(' | ')})`);
    if (!tags.includes('secret') && 'secret_class' in d) add('secret_class', 'secret_class is only valid on a finding tagged secret');
    if ('escalation_ref' in d && d.escalation_ref !== null && !ID_RE.escalation.test(String(d.escalation_ref))) add('escalation_ref', 'must be null or ESC-<AREA>-NN');
    if ('pre_phase_key' in d && !/^[a-z0-9][a-z0-9-]*$/.test(String(d.pre_phase_key))) add('pre_phase_key', 'must be a lower-case slug');
    if ('od_ref' in d && d.od_ref !== null && !(ID_RE.card.test(String(d.od_ref)) || ID_RE.proposed.test(String(d.od_ref)))) add('od_ref', 'must be null, OD-N or a proposed card id');
    if ('external_od_refs' in d && (!Array.isArray(d.external_od_refs) || d.external_od_refs.some((x: any) => !ID_RE.card.test(String(x?.id)) || !isStr(x?.owner_phase))))
        add('external_od_refs', 'must be [{id: OD-N, owner_phase}] (owner_phase required)');
    if ('traces' in d && (!Array.isArray(d.traces) || d.traces.some((t: any) => !isStr(t?.scenario) || !(isStr(t?.steps) || (Array.isArray(t?.steps) && t.steps.length)) || !isStr(t?.outcome))))
        add('traces', 'must be [{scenario, steps, outcome}]');
    if ('sub_claims' in d && (!Array.isArray(d.sub_claims) || d.sub_claims.some((s: any) => !isStr(s?.claim) || !(isStr(s?.evidence) || Array.isArray(s?.evidence)) || !isStr(s?.status))))
        add('sub_claims', 'must be [{claim, evidence, status}]');
    if ('input_refs' in d && (!Array.isArray(d.input_refs) || d.input_refs.some((x: unknown) => !/^[A-Za-z0-9._-]+#\d+$/.test(String(x))))) add('input_refs', 'must be ["<file>#<n>"]');
    // Phase 24 (plan 24-01): the phase that registered the finding, written only on findings registered in Phase 24.
    if ('found_phase' in d && !(typeof d.found_phase === 'string' && PHASE_NUMBER_RE.test(d.found_phase)))
        add('found_phase', 'must be the phase number that registered the finding, as a string (for example "24")');
    if (tags.includes('test-quality') && ['S0', 'S1', 'S2'].includes(d.severity) && !isStr(d.escaped_regression))
        add('escaped_regression', 'a test-quality finding at S0-S2 must name the concrete regression that could pass while the test stays green');
    if ('affected_cases' in d && !Array.isArray(d.affected_cases)) add('affected_cases', 'must be an array of test case names');
    if ('recommendation' in d && !isStr(d.recommendation)) add('recommendation', 'must be non-empty');
    if ('reported_by' in d && (!Array.isArray(d.reported_by) || !d.reported_by.length || d.reported_by.some((x: unknown) => !isStr(x)))) add('reported_by', 'must be a non-empty array');
    if ('found_date' in d && !ID_RE.date.test(String(d.found_date))) add('found_date', 'must be YYYY-MM-DD');
    if ('audited_sha' in d && !ID_RE.sha.test(String(d.audited_sha))) add('audited_sha', 'must be a full 40-hex commit SHA');
    checkNac09(R, file, evidenceRefs(d));
    // NAC-10 / P10. Phase 23 (D-21) lifts the Phase 22 ban: a research candidate
    // may close as NOT-A-BUG only through a Phase 23 triage record, whose own
    // rules (evidence, and an operator ruling for S0/S1) checkTriage enforces.
    if (rc.length && d.status === 'NOT-A-BUG' && !isObj(d.triage))
        add('status', `NAC-10: research candidate ${rc.join(', ')} may be closed as NOT-A-BUG only with a Phase 23 triage record (triage block with outcome NOT-A-BUG)`);
    if ('triage' in d) checkTriageField(R, file, d);
    if (rc.length && SEVERITIES.includes(d.research_suggested_severity) && SEVERITIES.includes(d.severity) && sevNum(d.severity) > sevNum(d.research_suggested_severity) && !isStr(d.severity_rationale))
        add('severity_rationale', `NAC-10: severity ${d.severity} is below the research suggestion ${d.research_suggested_severity} without a written severity_rationale`);
}

// ---------------------------------------------------------------------------
// Phase 23 triage record (D-21; AC-08, AC-11, AC-13, AC-16, AC-17, AC-18)
// ---------------------------------------------------------------------------

/** The one literal a harness self-test may cite; read by no finding rule (ID_RE.finding refuses it). */
export const HARNESS_SELFTEST_ID = 'HARNESS-SELFTEST';
/** The evidence zone: every <finding ID>.test.ts at any depth under this folder. */
export const TRIAGE_DIR = 'test/realpath/triage/';
/** The only file that may declare the marker function. */
export const KNOWN_BUG_DECL_FILE = 'test/realpath/harness/knownBug.ts';
/** The only file that may declare the Phase 24 fixed-bug assertion (plan 24-02 Task 3). */
export const FIXED_BUG_DECL_FILE = FIXED_BUG_DECL_PATH;
export const POPULATION_REL = 'inputs/triage-population.json';
export const EVIDENCE_REL = 'inputs/triage-evidence.json';
export const UFV_REL = 'inputs/unrun-fork-verifications.json';
/** Severity at or above which a NOT-A-BUG closure needs an operator ruling (AC-17) and a confirmed entry needs acknowledgement (AC-18). */
const RULING_SEVERITIES = ['S0', 'S1'];
/** The phases that may own a UFV entry a triage fork_ref names: Phase 24 runs the first real fork suite (24-SPEC R8, AC-55); Phase 25 owned it before plan 24-01. */
const FORK_OWNER_PHASES = ['24', '25'];
/** Outcome -> the finding statuses it is consistent with (unreproduced keeps its open status). */
const OUTCOME_STATUS: Record<string, string[]> = {
    confirmed: ['confirmed'],
    'NOT-A-BUG': ['NOT-A-BUG'],
    fixed: ['fixed', 'verified'],
    unreproduced: ['candidate', 'confirmed', 'decided'],
    // A duplicate keeps its open status until its canonical entry closes (plan 24-02 Task 4, AC-18).
    duplicate: ['candidate', 'confirmed', 'decided'],
    // Plan 28-01 (D-21): an operator won't-fix decision closes the finding.
    'operator-wont-fix': ['wont-fix'],
};

function isStrArray(v: unknown): v is string[] {
    return Array.isArray(v) && v.every((x) => isStr(x));
}

/** Schema of the optional `triage` block (PROTOCOL.md "Phase 23 triage record"). */
function checkTriageField(R: Reg, file: string, d: any): void {
    const add = (field: string, msg: string) => R.r.add('FAIL', file, field, msg);
    const t = d.triage;
    if (!isObj(t)) {
        add('triage', 'must be an object {outcome, phase, note, ...} (Phase 23 triage record)');
        return;
    }
    for (const k of Object.keys(t)) if (!TRIAGE_KEYS.includes(k)) add(`triage.${k}`, `unknown triage key ${k} (allowed: ${TRIAGE_KEYS.join(', ')})`);
    if (!TRIAGE_OUTCOMES.includes(t.outcome)) add('triage.outcome', `must be one of ${TRIAGE_OUTCOMES.join(', ')}`);
    if (!TRIAGE_PHASES.includes(t.phase)) add('triage.phase', 'must be the string "23", "24" or "25" (the phase that recorded the outcome) or "27" or "28" (a Phase 27 or Phase 28 closure record)');
    if (PHASE24_ONLY_OUTCOMES.includes(t.outcome) && t.phase !== '24') add('triage.outcome', `outcome ${t.outcome} is valid only on a Phase 24 record (phase "24")`);
    if (PHASE28_ONLY_OUTCOMES.includes(t.outcome) && t.phase !== '28') add('triage.outcome', `outcome ${t.outcome} is valid only on a Phase 28 record (phase "28"; PROTOCOL.md section 13)`);
    // Plan 25-01 (PROTOCOL.md section 11), plan 27-01 (section 12), plan 28-01 (section 13): a closure record is fixed
    // with its fix commit; a phase-28 record may instead be an operator won't-fix decision naming the operator's ruling (D-21).
    const closure = CLOSURE_RECORD_PHASES.includes(t.phase);
    const wontFix = t.phase === '28' && t.outcome === 'operator-wont-fix';
    if (closure && t.outcome !== 'fixed' && !wontFix)
        add('triage.outcome', `a phase-${t.phase} record is a Phase ${t.phase} closure record, outcome fixed only${t.phase === '28' ? ' or operator-wont-fix' : ''} (outcome is ${t.outcome}; ${closureSection(t.phase)})`);
    if (wontFix && !isStr(t.ruling)) add('triage.ruling', "a phase-28 operator-wont-fix record needs ruling, the operator's answer that rules won't-fix (28-STOP2-LISTS.md and the date; D-21, AC-25)");
    if (wontFix && 'fix_commit' in t) add('triage.fix_commit', 'a phase-28 operator-wont-fix record carries no fix_commit (PROTOCOL.md section 13)');
    if ('ruling' in t && !wontFix) add('triage.ruling', 'ruling is recorded only on a phase-28 operator-wont-fix record (PROTOCOL.md section 13)');
    if (closure && t.outcome === 'fixed' && !('fix_commit' in t)) add('triage.fix_commit', `a phase-${t.phase} fixed record needs fix_commit, the full 40-hex SHA of the commit that completes the fix (${closureSection(t.phase)})`);
    if (!isStr(t.note)) add('triage.note', 'must be a non-empty one-line note');
    const allowed = OUTCOME_STATUS[String(t.outcome)];
    if (allowed && !allowed.includes(d.status))
        add('status', `triage outcome ${t.outcome} needs status ${allowed.join(' or ')} (status is ${d.status})${t.outcome === 'unreproduced' ? '; an unreproduced entry stays open' : ''}`);
    if ('test_id' in t && !ID_RE.finding.test(String(t.test_id))) add('triage.test_id', 'must be the finding ID of the triage test file that asserts this entry (test/realpath/triage/**/<ID>.test.ts)');
    for (const k of ['proof', 'rail_test', 'fork_question', 'manual_evidence']) if (k in t && !isStr(t[k])) add(`triage.${k}`, 'must be a non-empty string');
    if ('fix_commit' in t) {
        // D-120: a finding fixed after the D-120 commit names its fix commit instead of an R2 proof record.
        if (!ID_RE.sha.test(String(t.fix_commit))) add('triage.fix_commit', 'must be the full 40-hex SHA of the fix commit (D-120)');
        // A closure record (phase 25, 27 or 28) carries fix_commit by its own rule above (outcome fixed only); phase 23/24 as before.
        if (!closure && (t.phase !== '24' || t.outcome !== 'fixed')) add('triage.fix_commit', 'fix_commit is recorded only on a phase-24 fixed record (D-120)');
    }
    if ('ruling_ref' in t && !REVIEW_ID_RE.test(String(t.ruling_ref))) add('triage.ruling_ref', 'must name an operator review record (reviews/<ID>.json, for example TRIAGE-REVIEW-01)');
    if ('fork_ref' in t) {
        // A Phase 24 record may also name a non-UFV fork check that plan 24-04 answers in 24-FORK-RESULTS.json.
        const ok = UFV_ID_RE.test(String(t.fork_ref)) || (t.phase === '24' && PHASE24_FORK_CHECKS.includes(String(t.fork_ref)));
        if (!ok)
            add('triage.fork_ref', t.phase === '24' ? `must be a UFV-NN entry or one of the Phase 24 fork checks ${PHASE24_FORK_CHECKS.join(', ')}` : 'must name a UFV entry (UFV-NN) in inputs/unrun-fork-verifications.json');
    }
    if ('needs_fork' in t && typeof t.needs_fork !== 'boolean') add('triage.needs_fork', 'must be true or false');
    for (const k of ['proven_claims', 'open_claims']) {
        if (!(k in t)) continue;
        if (!isStrArray(t[k])) add(`triage.${k}`, 'must be an array of non-empty strings');
        else if (new Set(t[k]).size !== t[k].length) add(`triage.${k}`, 'must not repeat a claim');
    }
    if (isStrArray(t.proven_claims) && t.proven_claims.some((c) => !CLAIM_RE.test(c))) add('triage.proven_claims', 'each proven claim is the kebab-case claim literal of a knownBug call');
    if (isStrArray(t.proven_claims) && isStrArray(t.open_claims) && t.proven_claims.some((c) => t.open_claims.includes(c)))
        add('triage.open_claims', 'a claim cannot be both proven and open');
    if ('evidence' in t) {
        if (!Array.isArray(t.evidence) || !t.evidence.length) add('triage.evidence', 'must be a non-empty array of {type, ref, note}');
        else {
            t.evidence.forEach((e: any, i: number) => {
                if (!isObj(e) || !EVIDENCE_TYPES.includes(e.type) || !isStr(e.ref) || !isStr(e.note))
                    add(`triage.evidence[${i}]`, 'must be {type: code|command, ref: non-empty, note: non-empty}');
                else if (e.type === 'code' && !ID_RE.codeRef.test(e.ref)) add(`triage.evidence[${i}].ref`, `code ref '${e.ref}' must be path:line[-line]@sha`);
            });
            checkNac09(R, file, t.evidence.map((e: any) => String(e?.ref ?? '')));
        }
    }
    if ('assertion_edits' in t) {
        // Plan 24-02 Task 4 (review L357@0b6e6a0): an independent gate reviewer's record of a converted
        // assertion edited after its proof, stricter or equivalent only (set-triage.ts --assertion-edit).
        if (t.phase !== '24') add('triage.assertion_edits', 'assertion_edits are recorded only on a phase-24 record');
        if (!Array.isArray(t.assertion_edits) || !t.assertion_edits.length) add('triage.assertion_edits', 'must be a non-empty array of assertion-edit entries');
        else
            t.assertion_edits.forEach((x: any, i: number) => {
                const at = `triage.assertion_edits[${i}]`;
                if (!isObj(x)) return add(at, `must be {${ASSERTION_EDIT_KEYS.join(', ')}}`);
                for (const k of Object.keys(x)) if (!ASSERTION_EDIT_KEYS.includes(k)) add(`${at}.${k}`, `unknown key ${k}`);
                for (const k of ASSERTION_EDIT_KEYS) if (!(k in x)) add(`${at}.${k}`, `missing ${k}`);
                if (!CLAIM_RE.test(String(x.claim))) add(`${at}.claim`, 'must be the kebab-case claim literal');
                for (const k of ['proof_correct_sha256', 'proof_actual_sha256', 'head_correct_sha256', 'head_actual_sha256']) if (!/^[0-9a-f]{64}$/.test(String(x[k]))) add(`${at}.${k}`, 'must be a 64-hex sha256');
                if (!Array.isArray(x.commits) || !x.commits.length || x.commits.some((c: unknown) => !ID_RE.sha.test(String(c)))) add(`${at}.commits`, 'must be a non-empty array of 40-hex commit SHAs');
                if (!ASSERTION_EDIT_VERDICTS.includes(x.verdict)) add(`${at}.verdict`, `must be ${ASSERTION_EDIT_VERDICTS.join(' or ')} (a weaker assertion is never recorded)`);
                if (!ASSERTION_EDIT_REVIEWER_RE.test(String(x.reviewed_by))) add(`${at}.reviewed_by`, 'must be "wave-<W> gate", W one of A-D (Phase 24) or W1-W4 (Phase 25): an independent gate reviewer, never the fix author');
                if (!isStr(x.note)) add(`${at}.note`, 'must be a non-empty note');
            });
    }
}

/** One knownBug call found by the AST scan. */
interface KbCall {
    file: string;
    line: number;
    id: string | null;
    claim: string | null;
}

const SCAN_EXT = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

function scriptKindOf(rel: string): ts.ScriptKind {
    if (/\.tsx$/.test(rel)) return ts.ScriptKind.TSX;
    if (/\.jsx$/.test(rel)) return ts.ScriptKind.JSX;
    if (/\.(?:js|mjs|cjs)$/.test(rel)) return ts.ScriptKind.JS;
    return ts.ScriptKind.TS;
}

/** Every source file under <repo>/test/, repo-relative with forward slashes, sorted. */
function testSourceFiles(repo: string): string[] {
    const out: string[] = [];
    const walk = (abs: string, rel: string) => {
        for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
            if (ent.name === 'node_modules') continue;
            const a = path.join(abs, ent.name);
            const r = `${rel}/${ent.name}`;
            if (ent.isDirectory()) walk(a, r);
            else if (ent.isFile() && SCAN_EXT.test(ent.name)) out.push(r);
        }
    };
    const top = path.join(repo, 'test');
    if (fs.existsSync(top)) walk(top, 'test');
    return out.sort(cmp);
}

/** True when a module specifier names the marker module (last path segment knownBug, any extension). */
function isKnownBugModule(spec: string): boolean {
    const last = spec.split('/').pop() ?? '';
    return last.replace(/\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/, '') === 'knownBug';
}

/** The literal claim of a knownBug spec object, or null when it is not a literal the scan can trust. */
function literalClaim(arg: ts.Expression | undefined): string | null {
    if (!arg || !ts.isObjectLiteralExpression(arg)) return null;
    let claim: string | null = null;
    for (const p of arg.properties) {
        const name = p.name && (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name)) ? p.name.text : undefined;
        if (ts.isSpreadAssignment(p)) {
            // A spread after the claim could replace it at run time.
            claim = null;
            continue;
        }
        if (name !== 'claim') continue;
        claim = ts.isPropertyAssignment(p) && ts.isStringLiteralLike(p.initializer) ? p.initializer.text : null;
    }
    return claim;
}

interface KbScan {
    /** Calls in the evidence zone citing anything but the reserved literal: these feed the finding rules. */
    zone: KbCall[];
    /** Location-guard failures: file, line, message. */
    problems: { file: string; line: number; msg: string }[];
    /** Every scanned source file under test/ and its text (also read by the closes-finding marker rule). */
    texts: Map<string, string>;
    /** Evidence-zone files (repo-relative), each named for a finding in the register. */
    zoneFiles: string[];
}

/** True when a repo-relative path is in the evidence zone: test/realpath/triage/**\/<finding ID>.test.ts. */
function inZone(R: Reg, rel: string): boolean {
    if (!rel.startsWith(TRIAGE_DIR) || !rel.endsWith('.test.ts')) return false;
    return R.fById.has(path.posix.basename(rel).slice(0, -'.test.ts'.length));
}

/**
 * AST scan of every source file under test/ for the name knownBug (no type-checking).
 * Only a direct call in a file test/realpath/triage/**\/<finding ID>.test.ts feeds a finding rule;
 * the location guard refuses every other use except the reserved literal outside the triage folder.
 */
function scanKnownBug(R: Reg): KbScan {
    const zone: KbCall[] = [];
    const problems: { file: string; line: number; msg: string }[] = [];
    const texts = new Map<string, string>();
    const zoneFiles: string[] = [];
    for (const rel of testSourceFiles(R.repo)) {
        const text = fs.readFileSync(path.join(R.repo, ...rel.split('/')), 'utf8');
        texts.set(rel, text);
        const inTriageDir = rel.startsWith(TRIAGE_DIR);
        const zoneFile = inZone(R, rel);
        if (zoneFile) zoneFiles.push(rel);
        if (!text.includes('knownBug')) continue;
        const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, scriptKindOf(rel));
        const lineOf = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
        const refuse = (n: ts.Node, msg: string) => problems.push({ file: rel, line: lineOf(n), msg });
        const visit = (node: ts.Node): void => {
            // Module-level forms that would reach the marker without its name.
            if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier) && isKnownBugModule(node.moduleSpecifier.text)) {
                const c = node.importClause;
                if (c?.name) refuse(node, 'default import of the knownBug module; import { knownBug } by name with no alias');
                if (c?.namedBindings && ts.isNamespaceImport(c.namedBindings)) refuse(node, 'namespace import of the knownBug module; import { knownBug } by name with no alias');
            } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier) && isKnownBugModule(node.moduleSpecifier.text)) {
                refuse(node, 're-export of the knownBug module');
            } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && ts.isStringLiteralLike(node.moduleReference.expression) && isKnownBugModule(node.moduleReference.expression.text)) {
                refuse(node, 'import = require() of the knownBug module');
            } else if (
                ts.isCallExpression(node) &&
                (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require')) &&
                node.arguments[0] &&
                ts.isStringLiteralLike(node.arguments[0]) &&
                isKnownBugModule(node.arguments[0].text)
            ) {
                refuse(node, 'require() or import() of the knownBug module');
            }
            if (ts.isIdentifier(node) && node.text === 'knownBug') {
                const p = node.parent;
                if (ts.isCallExpression(p) && p.expression === node) {
                    const a1 = p.arguments[1];
                    const id = a1 && ts.isStringLiteralLike(a1) ? a1.text : null;
                    const call: KbCall = { file: rel, line: lineOf(p), id, claim: literalClaim(p.arguments[2]) };
                    if (id === null) refuse(p, `knownBug's second argument must be a string literal (a finding ID, or ${HARNESS_SELFTEST_ID} outside ${TRIAGE_DIR}); a computed ID cannot be located by finding ID`);
                    else if (id === HARNESS_SELFTEST_ID) {
                        if (inTriageDir) refuse(p, `knownBug(${id}): the reserved self-test literal may not be used inside ${TRIAGE_DIR}`);
                    } else if (!zoneFile)
                        refuse(p, `knownBug(${id}) is outside the evidence zone ${TRIAGE_DIR}**/<finding ID>.test.ts, so it proves nothing; only ${HARNESS_SELFTEST_ID} may be cited elsewhere`);
                    else zone.push(call);
                } else if (ts.isImportSpecifier(p) && p.name === node && !p.propertyName) {
                    // import { knownBug } from '.../knownBug': allowed.
                } else if (ts.isFunctionDeclaration(p) && p.name === node && rel === KNOWN_BUG_DECL_FILE) {
                    // The marker's own declaration: allowed.
                } else
                    refuse(node, `use of the name knownBug other than a direct call, an unaliased named import or its declaration in ${KNOWN_BUG_DECL_FILE} (an alias, re-export or value use hides calls from the D-21 scan)`);
            }
            ts.forEachChild(node, visit);
        };
        visit(sf);
    }
    return { zone, problems, texts, zoneFiles };
}

/** "missing" or "unreadable (<parse error>)", never an absolute path, so output stays byte-deterministic. */
function fileProblem(f: RegFile): string {
    return fs.existsSync(f.abs) ? `unreadable (${String(f.error).split(f.abs).join(f.rel)})` : 'missing';
}

interface Population {
    /** Frozen IDs joined with the live computation. */
    ids: string[];
    frozen: Set<string>;
    /** Severity at freeze, for the S0/S1 rules (a later downgrade never removes the ruling requirement). */
    frozenSev: Map<string, string>;
}

function triagePopulation(R: Reg): Population {
    const rel = POPULATION_REL;
    const f = readJson(path.join(R.root, ...rel.split('/')), rel);
    const frozen = new Set<string>();
    const frozenSev = new Map<string, string>();
    if (f.error) R.r.add(tri(R), rel, '(file)', `the frozen triage population is ${fileProblem(f)}; it is written once from the register (D-21)`);
    else if (!isObj(f.data)) R.r.add('FAIL', rel, '(file)', 'must be {frozen_at_sha, count, ids, severity_at_freeze}');
    else {
        const d = f.data;
        if (!ID_RE.sha.test(String(d.frozen_at_sha))) R.r.add('FAIL', rel, 'frozen_at_sha', 'must be a full 40-hex commit SHA');
        if (!isStrArray(d.ids) || d.ids.some((x) => !ID_RE.finding.test(x))) R.r.add('FAIL', rel, 'ids', 'must be an array of finding IDs');
        else {
            const sorted = [...d.ids].sort(cmp);
            if (sorted.join('\n') !== d.ids.join('\n') || new Set(sorted).size !== sorted.length) R.r.add('FAIL', rel, 'ids', 'must be sorted and unique');
            if (d.count !== d.ids.length) R.r.add('FAIL', rel, 'count', `must equal the number of ids (${d.ids.length})`);
            for (const id of d.ids) frozen.add(id);
        }
        if ('severity_at_freeze' in d) {
            const s = d.severity_at_freeze;
            if (!isObj(s) || Object.keys(s).sort(cmp).join('\n') !== [...frozen].sort(cmp).join('\n') || Object.values(s).some((v) => !SEVERITIES.includes(String(v))))
                R.r.add('FAIL', rel, 'severity_at_freeze', 'must map every frozen ID, and only those, to S0..S4');
            else for (const [k, v] of Object.entries(s)) frozenSev.set(k, String(v));
        }
    }
    for (const id of [...frozen].sort(cmp)) if (!R.fById.has(id)) R.r.add('FAIL', rel, 'ids', `frozen triage population ID ${id} names no finding (a frozen ID is never dropped)`);
    const live = [...R.fById.values()]
        .filter((F) => !F.duplicate_of && ((Array.isArray(F.rc) && F.rc.length) || F.severity === 'S0' || F.severity === 'S1') && !phase24Ruled(R, F))
        .map((F) => String(F.id));
    const ids = [...new Set([...frozen, ...live])].sort(cmp);
    return { ids, frozen, frozenSev };
}

const REVIEW_REQUIRED = ['id', 'date', 'summary', 'presented_at', 'operator_response', 'operator_response_recorded_at', 'acknowledged', 'rulings', 'phase_continued'];
const RULINGS = ['not-a-bug', 'keep-open', 'remove-from-population'];
/** A ruling only a Phase 24 frozen ID may carry: the operator removes it from the Phase 24 population (AC-04). */
const REMOVE_RULING = 'remove-from-population';

/**
 * Operator review records (reviews/*.json): the operator's verbatim reply, the
 * acknowledged batch (AC-18) and one ruling per finding (AC-08, AC-17). A
 * separate record type, so no finding's escalation_ref or one-record rule moves.
 * Returns the valid records by id.
 */
function loadReviews(R: Reg, popIds: Set<string>, p24Ids: Set<string> = new Set()): Map<string, any> {
    const byId = new Map<string, any>();
    for (const f of listJson(R.root, 'reviews')) {
        const add = (field: string, msg: string) => R.r.add('FAIL', f.rel, field, msg);
        if (f.error || !isObj(f.data)) {
            add('(file)', `unreadable or not an object: ${f.error ?? 'not an object'}`);
            continue;
        }
        const d = f.data;
        for (const k of REVIEW_REQUIRED) if (!(k in d)) add(k, `missing required field ${k}`);
        if (!REVIEW_ID_RE.test(String(d.id)) || d.id !== stem(f.rel)) add('id', 'must be an operator review id such as TRIAGE-REVIEW-01 and match the file name');
        if ('date' in d && !ID_RE.date.test(String(d.date))) add('date', 'must be YYYY-MM-DD');
        for (const k of ['summary', 'presented_at']) if (k in d && !isStr(d[k])) add(k, 'must be non-empty');
        const responded = isStr(d.operator_response);
        if ('operator_response' in d && d.operator_response !== null && !responded) add('operator_response', "must be the operator's verbatim words, or null before the operator has replied");
        if (responded && !isStr(d.operator_response_recorded_at)) add('operator_response_recorded_at', 'an operator response needs the time it was recorded');
        if ('phase_continued' in d && typeof d.phase_continued !== 'boolean') add('phase_continued', 'must be true or false');
        const ack: unknown[] = Array.isArray(d.acknowledged) ? d.acknowledged : [];
        if ('acknowledged' in d) {
            if (!Array.isArray(d.acknowledged) || ack.some((x) => !ID_RE.finding.test(String(x)))) add('acknowledged', 'must be an array of finding IDs');
            else {
                if (new Set(ack).size !== ack.length) add('acknowledged', 'must not repeat an ID');
                for (const x of ack) if (!R.fById.has(String(x))) add('acknowledged', `${x} names no finding`);
            }
        }
        const rulings = isObj(d.rulings) ? d.rulings : {};
        if ('rulings' in d) {
            if (!isObj(d.rulings)) add('rulings', 'must be an object keyed by finding ID: {ruling: not-a-bug|keep-open, reason, operator_words}');
            else
                for (const [k, v] of Object.entries(rulings)) {
                    if (!popIds.has(k) && !p24Ids.has(k)) add(`rulings.${k}`, `${k} is not a triage or Phase 24 population ID; a ruling is recorded only for a population entry`);
                    if (!isObj(v) || !RULINGS.includes((v as any).ruling) || !isStr((v as any).reason) || !isStr((v as any).operator_words))
                        add(`rulings.${k}`, `must be {ruling: ${RULINGS.join(' | ')}, reason, operator_words} with the operator's own words for this finding`);
                    else if ((v as any).ruling === REMOVE_RULING && !p24Ids.has(k)) add(`rulings.${k}`, `${REMOVE_RULING} is a Phase 24 ruling: ${k} is not in the frozen Phase 24 population`);
                }
        }
        if (!responded && (ack.length || Object.keys(rulings).length))
            add('operator_response', 'a record with no operator response can hold no acknowledgement or ruling (never invent operator words)');
        if (REVIEW_ID_RE.test(String(d.id)) && d.id === stem(f.rel)) byId.set(d.id, d);
    }
    return byId;
}

/** The run evidence written by plan 23-16 from real Vitest JSON reports, or null when absent. */
function loadEvidence(R: Reg): { tuples: any[]; passed: Set<string> } | null {
    const rel = EVIDENCE_REL;
    const f = readJson(path.join(R.root, ...rel.split('/')), rel);
    if (f.error) {
        R.r.add(tri(R), rel, '(file)', `the triage run evidence is ${fileProblem(f)}; plan 23-16 writes it from real Vitest JSON reports`);
        return null;
    }
    const d = f.data;
    if (!isObj(d) || !Array.isArray(d.tuples) || !isStrArray(d.passed_tests)) {
        R.r.add('FAIL', rel, '(file)', 'must be {tuples: [{finding, file, title, claim, expected, actual}], passed_tests: [full test title]}');
        return null;
    }
    d.tuples.forEach((x: any, i: number) => {
        if (!isObj(x) || !isStr(x.finding) || !isStr(x.file) || !isStr(x.title) || !isStr(x.claim) || !('expected' in x) || !('actual' in x))
            R.r.add('FAIL', rel, `tuples[${i}]`, 'must be {finding, file, title, claim, expected, actual}');
        else if (x.file.includes('\\') || x.file.startsWith('/') || /^[A-Za-z]:/.test(x.file)) R.r.add('FAIL', rel, `tuples[${i}].file`, 'must be repo-relative with forward slashes');
        else if (!inZone(R, x.file)) R.r.add('WARN', rel, `tuples[${i}].file`, `${x.file} is outside the evidence zone ${TRIAGE_DIR}**/<finding ID>.test.ts and counts for nothing`);
    });
    return { tuples: d.tuples.filter((x: any) => isObj(x) && isStr(x.finding) && isStr(x.file) && inZone(R, x.file)), passed: new Set(d.passed_tests) };
}

/** UFV entries by id (inputs/unrun-fork-verifications.json), or null when absent. */
function loadUfv(R: Reg): Map<string, any> | null {
    const f = readJson(path.join(R.root, ...UFV_REL.split('/')), UFV_REL);
    if (f.error || !isObj(f.data) || !Array.isArray(f.data.entries)) return null;
    return new Map(f.data.entries.filter((e: any) => isObj(e) && isStr(e.id)).map((e: any) => [e.id, e]));
}

function escapeRe(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The D-21 rules over the register, the test tree and (stage triage) the run evidence. */
function checkTriage(R: Reg): void {
    const pop = triagePopulation(R);
    const popIds = new Set(pop.ids);
    const scan = scanKnownBug(R);
    const reviews = loadReviews(R, popIds, phase24FrozenIdsQuiet(R));
    R.scan = scan;
    R.reviews = reviews;
    R.frozenSev23 = pop.frozenSev;
    const evidence = loadEvidence(R);
    const ufv = loadUfv(R);
    // Plan 25-01: the commit reading a phase-25 closure record is judged against (d120.ts), read on first use.
    let p25Facts: D120Facts | null | undefined;
    const phase25Facts = (): D120Facts | null => {
        if (p25Facts !== undefined) return p25Facts;
        if (R.hooks.d120Facts) return (p25Facts = R.hooks.d120Facts);
        const frozen = phase24FrozenAtQuiet(R);
        return (p25Facts = frozen ? d120GitFacts(R.repo, frozen, d120Of(R)) : null);
    };
    for (const p of scan.problems) R.r.add('FAIL', p.file, `knownBug(line ${p.line})`, p.msg);
    // fixedBug (plan 24-02 Task 3): the same location guard, and ONE fixedBug call per it/test
    // (review L60@0b6e6a0: the first failing claim would stop the test and hide the next one).
    const fixedCalls: FixedBugCall[] = [];
    for (const [rel, text] of scan.texts) {
        const fb = scanFixedBugSource(rel, text);
        fixedCalls.push(...fb.calls);
        for (const p of fb.problems) R.r.add('FAIL', rel, `fixedBug(line ${p.line})`, p.msg);
        for (const t of sharedClaimTests(fb))
            R.r.add('FAIL', rel, `fixedBug(test line ${t.test.line})`, `${rel} > ${t.test.title ?? '(computed title)'}: holds ${t.count} fixedBug calls; put each claim in its own test (shared setup goes in a helper or beforeEach)`);
    }
    R.fixedCalls = fixedCalls;
    const callsFor = new Map<string, KbCall[]>();
    for (const c of scan.zone) (callsFor.get(String(c.id)) ?? callsFor.set(String(c.id), []).get(String(c.id))!).push(c);
    /** A finding is held to the S0/S1 rules if it is S0/S1 now or was at the freeze (a downgrade never drops them). */
    const rulingTier = (F: any) => RULING_SEVERITIES.includes(F.severity) || RULING_SEVERITIES.includes(pop.frozenSev.get(String(F.id)) ?? '');
    const responded = (rec: any) => isObj(rec) && isStr(rec.operator_response);

    // Every population member has a triage record (FAIL at stage triage, PENDING otherwise).
    for (const id of pop.ids) {
        const F = R.fById.get(id);
        if (!F || !inSel(R, findingSlice(id))) continue;
        if (!isObj(F.triage)) R.r.add(tri(R), fileOfFinding(R, id), 'triage', `${id} is in the Phase 23 triage population and has no triage record (outcome ${TRIAGE_OUTCOMES.join(' | ')})`);
    }

    // Citation (claim-level) rules: every knownBug in the evidence zone.
    for (const c of scan.zone) {
        const id = String(c.id);
        const at = `knownBug(line ${c.line})`;
        if (!inSel(R, findingSlice(id))) continue;
        if (c.claim === null) R.r.add('FAIL', c.file, at, `knownBug(${id}) needs a claim string literal in its third argument: one call per claim, a variable or table row is not a literal`);
        const F = R.fById.get(id);
        if (!F) {
            R.r.add('FAIL', c.file, at, `knownBug(${id}) names no finding in the register (orphan)`);
            continue;
        }
        const t = F.triage;
        if (!isObj(t)) R.r.add(tri(R), c.file, at, `knownBug(${id}) cites a finding with no triage record yet (an orphan until ${id}'s outcome is recorded)`);
        else if (t.outcome === 'confirmed') continue;
        else if (t.outcome === 'unreproduced') {
            if (c.claim !== null && !(isStrArray(t.proven_claims) && t.proven_claims.includes(c.claim)))
                R.r.add('FAIL', c.file, at, `knownBug(${id}) claim ${c.claim} is not in ${id}'s triage.proven_claims: an unreproduced entry may keep a knownBug only for a claim it lists as proven (orphan)`);
        } else R.r.add('FAIL', c.file, at, `knownBug(${id}) is an orphan: ${id}'s outcome is ${t.outcome}; a knownBug may cite only a confirmed finding, or an unreproduced one for a claim in its proven_claims`);
    }

    // Review records: each ruling must match the recorded outcome (a ruling is never ignored).
    for (const rec of reviews.values()) {
        if (!responded(rec) || !isObj(rec.rulings)) continue;
        for (const [id, v] of Object.entries(rec.rulings as Record<string, any>)) {
            const F = R.fById.get(id);
            if (!F || !isObj(v) || !inSel(R, findingSlice(id))) continue;
            const want = v.ruling === 'not-a-bug' ? ['NOT-A-BUG'] : v.ruling === 'keep-open' ? ['unreproduced', 'confirmed'] : null;
            if (want && !want.includes(F.triage?.outcome))
                R.r.add(tri(R), `reviews/${rec.id}.json`, `rulings.${id}`, `the operator ruled ${v.ruling} on ${id}, but its triage outcome is ${F.triage?.outcome ?? 'not recorded'} (needs ${want.join(' or ')})`);
        }
    }

    // Per-outcome rules, for every finding that carries a triage record.
    for (const F of R.fById.values()) {
        const t = F.triage;
        if (!isObj(t) || !inSel(R, findingSlice(String(F.id)))) continue;
        const id = String(F.id);
        const file = fileOfFinding(R, id);
        const add = (lv: Level, msg: string, field = 'triage') => R.r.add(lv, file, field, msg);
        const mine = callsFor.get(id) ?? [];
        const rec = isStr(t.ruling_ref) ? reviews.get(t.ruling_ref) : undefined;
        const testFiles = isStr(t.test_id) ? scan.zoneFiles.filter((z) => path.posix.basename(z) === `${t.test_id}.test.ts`) : [];
        // A phase-24 fixed record's test may be a converted pin outside the zone; --stage phase24 rule 7 resolves it.
        // A closure record's (phase 25 or 27) test may be anywhere under test/ (PROTOCOL.md sections 11 and 12).
        if (isStr(t.test_id) && !testFiles.length && !((t.phase === '24' || CLOSURE_RECORD_PHASES.includes(t.phase)) && t.outcome === 'fixed'))
            add('FAIL', `${id}: test_id ${t.test_id} names no test file ${TRIAGE_DIR}**/${t.test_id}.test.ts`, 'triage.test_id');
        if (isStr(t.manual_evidence) && (t.manual_evidence.includes('\\') || path.isAbsolute(t.manual_evidence) || t.manual_evidence.split('/').includes('..') || !fs.existsSync(path.join(R.repo, ...t.manual_evidence.split('/')))))
            add('FAIL', `${id}: manual_evidence ${t.manual_evidence} must name an existing repo-relative file`, 'triage.manual_evidence');
        if (t.outcome === 'confirmed') {
            if (!mine.length) add('FAIL', `${id}: outcome confirmed needs a knownBug call carrying ${id} in the evidence zone ${TRIAGE_DIR}**/<finding ID>.test.ts (D-21)`);
            if (!isStr(t.test_id)) add('FAIL', `${id}: outcome confirmed needs test_id, the finding ID of the triage test file that asserts it (AC-11)`, 'triage.test_id');
            else if (testFiles.length && !mine.some((c) => testFiles.includes(c.file)))
                add('FAIL', `${id}: its test file ${testFiles.join(', ')} (test_id ${t.test_id}) does not assert ${id}; a test covering several entries needs one knownBug call per entry (AC-11)`, 'triage.test_id');
            // A phase-24 confirmed record (a new RED test, a candidate confirmed by 24-03): its run evidence is
            // the flip gate and the R2 proof, and a new S0/S1 is re-surfaced under 24-FIX-PROTOCOL.md section 5.
            if (t.phase !== '24' && evidence && !evidence.tuples.some((x) => x.finding === id))
                add(tri(R), `${id}: outcome confirmed needs a run evidence tuple for ${id} from a file in the evidence zone (inputs/triage-evidence.json)`);
            if (t.phase !== '24' && rulingTier(F) && popIds.has(id) && ![...reviews.values()].some((r) => responded(r) && Array.isArray(r.acknowledged) && r.acknowledged.includes(id)))
                add(tri(R), `${id}: a confirmed S0/S1 must be in an operator review record's acknowledged list, with its failing test shown (AC-18)`);
        } else if (t.outcome === 'NOT-A-BUG') {
            if (!Array.isArray(t.evidence) || !t.evidence.length) add('FAIL', `${id}: outcome NOT-A-BUG needs triage.evidence, a non-empty array of {type, ref, note} showing why it is not a bug`, 'triage.evidence');
            if (rulingTier(F)) {
                if (!isStr(t.ruling_ref)) add('FAIL', `${id}: an S0/S1 closed as NOT-A-BUG needs ruling_ref to an operator review record that rules not-a-bug on ${id} (AC-17)`, 'triage.ruling_ref');
                else if (!rec) add('FAIL', `${id}: ruling_ref ${t.ruling_ref} names no operator review record (reviews/${t.ruling_ref}.json)`, 'triage.ruling_ref');
                else if (!responded(rec)) add('FAIL', `${id}: review record ${t.ruling_ref} has no operator response, so it records no ruling (AC-17)`, 'triage.ruling_ref');
                else if (rec.rulings?.[id]?.ruling !== 'not-a-bug')
                    add('FAIL', `${id}: review record ${t.ruling_ref} does not rule not-a-bug on ${id} (its rulings must list this exact finding; a general reply does not count) (AC-17)`, 'triage.ruling_ref');
            }
        } else if (t.outcome === 'fixed' && CLOSURE_RECORD_PHASES.includes(t.phase)) {
            // Plan 25-01 (PROTOCOL.md section 11), plan 27-01 (section 12): a Phase 25 or Phase 27 closure record is
            // judged by its fix commit only (in HEAD's history, message line "Fixes: <ID>"); no proof, rail_test,
            // closes-finding marker or Phase 23 run evidence. The commit reading is d120.ts's (frozen_at_sha..HEAD).
            const facts = phase25Facts();
            if (!facts) add('FAIL', `${id}: a phase-${t.phase} fixed record cannot be judged: ${PHASE24_POPULATION_REL} has no frozen_at_sha that HEAD descends from (the commit reading starts there)`, 'triage.fix_commit');
            else if ('fix_commit' in t) for (const p of judgePhase25Fix(id, t.fix_commit, facts)) add('FAIL', `${id}: ${p}`, 'triage.fix_commit');
        } else if (t.outcome === 'fixed') {
            const marker = new RegExp(`(^|[^A-Za-z0-9-])closes-finding: ${escapeRe(id)}(?![A-Za-z0-9-])`, 'm');
            if (![...scan.texts.values()].some((txt) => marker.test(txt))) add('FAIL', `${id}: outcome fixed needs a marker line "closes-finding: ${id}" next to the rail test in a file under test/ (D-21)`);
            if (t.phase === '24') {
                // Phase 24 (plan 24-02): the proof is the R2 proof record; its contents are judged by
                // --stage phase24 per wave (PENDING before the entry's wave), never by --stage triage.
                // D-120: a finding fixed after the D-120 commit names fix_commit instead; --stage phase24
                // judges its fix and failing-test commits the same way, per wave.
                if ('fix_commit' in t && 'proof' in t)
                    add('FAIL', `${id}: a phase-24 fixed record names one of proof (its R2 proof record) or fix_commit (a fix after the D-120 commit), not both`, 'triage.fix_commit');
                else if (!('fix_commit' in t) && (!isStr(t.proof) || !t.proof.startsWith(PHASE24_PROOFS_DIR)))
                    add('FAIL', `${id}: a phase-24 fixed record needs proof, the path of its R2 proof record under ${PHASE24_PROOFS_DIR} (or, fixed after the D-120 commit, fix_commit)`, 'triage.proof');
            } else {
                if (!isStr(t.proof)) add('FAIL', `${id}: outcome fixed needs proof naming the rail test and its RED proof (AC-13)`, 'triage.proof');
                if (!isStr(t.rail_test)) add('FAIL', `${id}: outcome fixed needs rail_test, the rail test's exact full title path (AC-13)`, 'triage.rail_test');
                else if (evidence && !evidence.passed.has(t.rail_test))
                    add(tri(R), `${id}: rail_test "${t.rail_test}" is not in passed_tests of inputs/triage-evidence.json (the rail test must be shown to have run and passed)`, 'triage.rail_test');
            }
        } else if (t.outcome === 'unreproduced') {
            if (t.phase === '24') {
                // Phase 24 (AC-17): the operator review is plan 24-21, so --stage triage needs no ruling_ref;
                // --stage phase24 rule 4 judges it (PENDING below wave D). A ruling_ref present must rule keep-open.
                if (isStr(t.ruling_ref) && (!rec || !responded(rec) || rec.rulings?.[id]?.ruling !== 'keep-open'))
                    add('FAIL', `${id}: review record ${t.ruling_ref} does not record the operator ruling keep-open on ${id} (AC-17)`, 'triage.ruling_ref');
            } else if (!isStr(t.ruling_ref)) add(tri(R), `${id}: an unreproduced entry needs ruling_ref to an operator review record that rules keep-open on ${id} (AC-08)`, 'triage.ruling_ref');
            else if (!rec) add(tri(R), `${id}: ruling_ref ${t.ruling_ref} names no operator review record (reviews/${t.ruling_ref}.json)`, 'triage.ruling_ref');
            else if (!responded(rec) || rec.rulings?.[id]?.ruling !== 'keep-open')
                add(tri(R), `${id}: review record ${t.ruling_ref} does not record the operator ruling keep-open on ${id} (AC-08)`, 'triage.ruling_ref');
            if (mine.length && !(isStrArray(t.open_claims) && t.open_claims.length))
                add('FAIL', `${id}: an unreproduced entry that keeps a knownBug needs open_claims stating what stays unproven, so a partial proof never reads as a whole one`, 'triage.open_claims');
            for (const claim of isStrArray(t.proven_claims) ? t.proven_claims : []) {
                if (!mine.some((c) => c.claim === claim)) add('FAIL', `${id}: proven claim ${claim} has no knownBug call carrying ${id} with that claim in the evidence zone`, 'triage.proven_claims');
                // Phase 24's run evidence is the flip gate (every knownBug runs after every fix commit), not a Phase 23 tuple.
                else if (t.phase !== '24' && evidence && !evidence.tuples.some((x) => x.finding === id && x.claim === claim))
                    add(tri(R), `${id}: proven claim ${claim} has no run evidence tuple in inputs/triage-evidence.json`, 'triage.proven_claims');
            }
            if (isStrArray(t.proven_claims) && t.proven_claims.length && testFiles.length && !mine.some((c) => testFiles.includes(c.file)))
                add('FAIL', `${id}: its test file ${testFiles.join(', ')} (test_id ${t.test_id}) does not assert ${id} (AC-11)`, 'triage.test_id');
        }
        if (t.outcome === 'duplicate') {
            // Plan 24-02 Task 4 (AC-18): closes with its canonical entry (--stage phase24 rule 2); no fix commit.
            if (!isStr(F.duplicate_of)) add('FAIL', `${id}: outcome duplicate needs a top-level duplicate_of naming the canonical entry (set-triage.ts --duplicate-of)`, 'duplicate_of');
            if (!Array.isArray(t.evidence) || !t.evidence.length) add('FAIL', `${id}: outcome duplicate needs triage.evidence saying why it is the same defect`, 'triage.evidence');
        }
        // AC-16: an item that needs a fork run is flagged, and owned by the phase that runs the real
        // fork suite: Phase 24 since plan 24-01 (24-SPEC R8, AC-55), Phase 25 before it.
        if (t.needs_fork === true) {
            if (!isStr(t.fork_question)) add('FAIL', `${id}: needs_fork needs fork_question, the question the fork run must answer (AC-16)`, 'triage.fork_question');
            const e = isStr(t.fork_ref) ? ufv?.get(t.fork_ref) : undefined;
            const p24NonUfv = t.phase === '24' && isStr(t.fork_ref) && !UFV_ID_RE.test(t.fork_ref);
            if (!isStr(t.fork_ref)) add(tri(R), `${id}: needs_fork needs fork_ref to a UFV entry owned by Phase 24 or 25 in ${UFV_REL} (AC-16)`, 'triage.fork_ref');
            else if (t.phase === '24' && !PHASE24_FORK_CHECKS.includes(t.fork_ref))
                add('FAIL', `${id}: a phase-24 needs_fork record names a fork check plan 24-04 answers (${PHASE24_FORK_CHECKS.join(', ')}); ${t.fork_ref} is not one`, 'triage.fork_ref');
            else if (p24NonUfv) {
                // OD-14, D-34 or D-42: answered in 24-FORK-RESULTS.json by plan 24-04; no UFV entry.
            } else if (!e) add(tri(R), `${id}: fork_ref ${t.fork_ref} names no entry in ${UFV_REL}`, 'triage.fork_ref');
            else if (!FORK_OWNER_PHASES.includes(String(e.owner_phase)))
                add(tri(R), `${id}: fork_ref ${t.fork_ref} is owned by phase ${e.owner_phase}, not Phase 24 or 25 (AC-16; Phase 24 runs the first real fork suite, 24-SPEC R8)`, 'triage.fork_ref');
        } else if ('fork_ref' in t || 'fork_question' in t) add('FAIL', `${id}: fork_ref or fork_question without needs_fork true`, 'triage.needs_fork');
    }
}

// ---------------------------------------------------------------------------
// Phase 24 register check (plan 24-02; 24-SPEC R1, AC-01..AC-08, AC-17,
// AC-18, AC-45, AC-48, AC-49, AC-72; PROTOCOL.md "Phase 24 closure check")
// ---------------------------------------------------------------------------

/** The frozen Phase 24 population (plan 24-02 Task 1), beside POPULATION_REL. */
export const PHASE24_POPULATION_REL = 'inputs/phase24-population.json';
type Wave = '0' | 'A' | 'B' | 'C' | 'D';
const waveIdx = (w: string): number => PHASE24_WAVES.indexOf(w);

/**
 * Test seams for the self-test, passed by function parameter only: no CLI
 * flag, env var or file can reach them, so the real run is always judged
 * against lib.ts's fixed constants and the real git history.
 */
export interface CheckHooks {
    frozenCount?: number;
    frozenIdsSha256?: string;
    /** Synthetic commit records and ancestry for rules 10-13. */
    git?: P24Git;
    /** Facts validateProofRecord judges proof records against (the real adapter reads the repository). */
    proofFacts?: ProofFacts;
    /** D-120: the anchor commit in the self-test repository (the real run resolves D120_ANCHOR). */
    d120Anchor?: string;
    /** D-120: the commit facts the D-120 closure is judged against (the real adapter reads git). */
    d120Facts?: D120Facts;
}

interface P24Entry {
    id: string;
    wave: Wave;
    /** The SPEC group, or "addition" for an additions row (AC-08). */
    group: string;
    sevAtFreeze: string;
    addition: boolean;
}

interface P24Pop {
    frozenAtSha: string | null;
    entries: P24Entry[];
    byId: Map<string, P24Entry>;
    additions: any[];
    removals: any[];
}

/**
 * Loads inputs/phase24-population.json: the sorted/unique/count checks of
 * triagePopulation(), plus a group and a wave for every ID and addition, every
 * ID resolving to a finding file (AC-04), and the frozen set judged against
 * PHASE24_FROZEN_COUNT / PHASE24_FROZEN_IDS_SHA256 over ids ∪ removals, never
 * against the file's own count.
 */
function phase24Population(R: Reg): P24Pop | null {
    const rel = PHASE24_POPULATION_REL;
    const add = (field: string, msg: string) => R.r.add('FAIL', rel, field, msg);
    const f = readJson(path.join(R.root, ...rel.split('/')), rel);
    if (f.error) {
        add('(file)', `the frozen Phase 24 population is ${fileProblem(f)}; it is written once by plan 24-02 (AC-01)`);
        return null;
    }
    const d = f.data;
    if (!isObj(d)) {
        add('(file)', 'must be {frozen_at_sha, count, ids, group, wave, severity_at_freeze, additions, removals}');
        return null;
    }
    const frozenCount = R.hooks.frozenCount ?? PHASE24_FROZEN_COUNT;
    const frozenSha = R.hooks.frozenIdsSha256 ?? PHASE24_FROZEN_IDS_SHA256;
    let frozenAtSha: string | null = null;
    if (!ID_RE.sha.test(String(d.frozen_at_sha))) add('frozen_at_sha', 'must be a full 40-hex commit SHA');
    else if (!isAncestor(R.repo, d.frozen_at_sha, 'HEAD')) add('frozen_at_sha', `${d.frozen_at_sha} is not a commit that HEAD descends from (it anchors Phase 24 commit discovery)`);
    else frozenAtSha = d.frozen_at_sha;
    const ids: string[] = [];
    if (!isStrArray(d.ids) || d.ids.some((x) => !ID_RE.finding.test(x))) add('ids', 'must be an array of finding IDs');
    else {
        const sorted = [...d.ids].sort(cmp);
        if (sorted.join('\n') !== d.ids.join('\n') || new Set(sorted).size !== sorted.length) add('ids', 'must be sorted and unique');
        ids.push(...new Set(d.ids as string[]));
    }
    if (d.count !== frozenCount) add('count', `must be ${frozenCount}, the frozen population size (AC-01); it is ${JSON.stringify(d.count)}`);
    const removals: any[] = Array.isArray(d.removals) ? d.removals : [];
    if (ids.length && d.count !== ids.length + removals.length) add('count', `must equal the number of ids plus removals (${ids.length} + ${removals.length})`);
    if (!Array.isArray(d.removals)) add('removals', 'must be an array of {id, ruling_ref, note} (empty when nothing was removed)');
    removals.forEach((x, i) => {
        if (!isObj(x) || !ID_RE.finding.test(String(x.id))) add(`removals[${i}]`, 'must be {id: <finding ID>, ruling_ref: <operator review record>, note}');
        else if (ids.includes(x.id)) add(`removals[${i}]`, `${x.id} is removed and still listed in ids`);
    });
    // The frozen set: ids ∪ removals must be exactly the frozen 107 (fixed constants, AC-04).
    const union = [...new Set([...ids, ...removals.filter((x) => isObj(x) && ID_RE.finding.test(String(x.id))).map((x) => String(x.id))])].sort(cmp);
    if (union.length !== frozenCount || sha256Hex(union.join('\n')) !== frozenSha) {
        const known = new Set<string>([...(isObj(d.group) ? Object.keys(d.group) : []), ...(isObj(d.wave) ? Object.keys(d.wave) : []), ...(isObj(d.severity_at_freeze) ? Object.keys(d.severity_at_freeze) : [])]);
        const missing = [...known].filter((x) => !union.includes(x)).sort(cmp);
        const extra = union.filter((x) => !known.has(x));
        const named = [missing.length ? `missing ${missing.join(', ')}` : '', extra.length ? `extra ${extra.join(', ')}` : ''].filter(Boolean).join('; ');
        add('ids', `frozen population changed: ${named || 'the IDs differ from the frozen set'} (ids ∪ removals has ${union.length} IDs, sha256 ${sha256Hex(union.join('\n')).slice(0, 12)}; the frozen set has ${frozenCount}, sha256 ${frozenSha.slice(0, 12)}); an entry leaves only through a removals row citing an operator ruling (AC-04)`);
    }
    const group = isObj(d.group) ? d.group : {};
    const wave = isObj(d.wave) ? d.wave : {};
    const sev = isObj(d.severity_at_freeze) ? d.severity_at_freeze : {};
    if (!isObj(d.group)) add('group', `must map every ID to one of ${PHASE24_GROUPS.join(', ')}`);
    if (!isObj(d.wave)) add('wave', 'must map every ID to A, B, C or D');
    if (!isObj(d.severity_at_freeze)) add('severity_at_freeze', 'must map every ID to S0..S4');
    const entries: P24Entry[] = [];
    for (const id of ids) {
        const g = group[id];
        const w = wave[id];
        const s = sev[id];
        if (!PHASE24_GROUPS.includes(String(g))) add('group', `${id} needs a group, one of ${PHASE24_GROUPS.join(', ')}`);
        if (!['A', 'B', 'C', 'D'].includes(String(w))) add('wave', `${id} needs a wave, one of A, B, C, D`);
        if (!SEVERITIES.includes(String(s))) add('severity_at_freeze', `${id} needs its severity at the freeze (S0..S4)`);
        entries.push({ id, wave: (['A', 'B', 'C', 'D'].includes(String(w)) ? w : 'D') as Wave, group: String(g), sevAtFreeze: String(s), addition: false });
    }
    for (const k of [...new Set([...Object.keys(group), ...Object.keys(wave), ...Object.keys(sev)])].sort(cmp))
        if (!ids.includes(k)) add('ids', `${k} has a group, wave or severity but is not in ids`);
    const additions: any[] = Array.isArray(d.additions) ? d.additions : [];
    if (!Array.isArray(d.additions)) add('additions', 'must be an array of {id, ruling, card, wave, severity}');
    const seenAdd = new Set<string>();
    additions.forEach((x, i) => {
        const at = `additions[${i}]`;
        if (!isObj(x) || !ID_RE.finding.test(String(x.id))) {
            add(at, 'must be {id: <finding ID>, ruling: D-NN, card: OD-n, wave: A|B|C|D, severity: S0..S4}');
            return;
        }
        if (ids.includes(x.id) || seenAdd.has(x.id)) add(at, `${x.id} is already in the population (an addition is listed once, outside ids)`);
        seenAdd.add(x.id);
        if (!['A', 'B', 'C', 'D'].includes(String(x.wave))) add(at, `${x.id} needs a wave, one of A, B, C, D`);
        if (!SEVERITIES.includes(String(x.severity))) add(at, `${x.id} needs its severity (S0..S4)`);
        entries.push({ id: x.id, wave: (['A', 'B', 'C', 'D'].includes(String(x.wave)) ? x.wave : 'D') as Wave, group: 'addition', sevAtFreeze: String(x.severity), addition: true });
    });
    for (const e of entries) if (!R.fById.has(e.id)) add(e.addition ? 'additions' : 'ids', `Phase 24 population ID ${e.id} names no finding file; a frozen entry still counts when its finding is missing (AC-04)`);
    entries.sort((a, b) => cmp(a.id, b.id));
    return { frozenAtSha, entries, byId: new Map(entries.map((e) => [e.id, e])), additions, removals };
}

/**
 * Judges a proof file's CONTENTS for one entry, never its path alone (review
 * L61@0b6e6a0): validateProofRecord (scripts/revert-proof.ts), the same judge
 * set-triage.ts --status verified uses. `kind` is what the entry's outcome
 * allows: finding for a fixed entry, no-fix-commit for an entry closed without a
 * fix, pinned for a containment commit. Returns the problems and the record.
 */
function judgeProofFile(R: Reg, id: string, proofRel: string, kind: 'finding' | 'no-fix-commit' | 'pinned'): { problems: string[]; record: any } {
    const abs = path.join(R.repo, ...proofRel.split('/'));
    let record: any = null;
    if (fs.existsSync(abs)) {
        try {
            record = JSON.parse(fs.readFileSync(abs, 'utf8'));
        } catch {
            record = null;
        }
    }
    if (!R.hooks.proofFacts) return { problems: judgeProofRecordFile(R.repo, id, proofRel, kind), record };
    if (!fs.existsSync(abs)) return { problems: [`proof file ${proofRel} is missing`], record: null };
    if (!isObj(record)) return { problems: [`proof file ${proofRel} is not a JSON object`], record: null };
    if (record.kind !== kind) return { problems: [`proof file ${proofRel} is a ${JSON.stringify(record.kind)} record; this entry needs a ${kind} record`], record };
    return { problems: validateProofRecord(record, R.hooks.proofFacts, kind === 'pinned' ? undefined : id).map((p) => `proof file ${proofRel}: ${p}`), record };
}

/** The Phase 24 frozen IDs (ids ∪ additions ∪ removals), read silently for the review-record rule; empty when the file is absent or unreadable. */
/** Plan 25-01: the Phase 24 population's frozen_at_sha when it is a full SHA HEAD descends from, else null (no FAIL rows of its own). */
function phase24FrozenAtQuiet(R: Reg): string | null {
    const f = readJson(path.join(R.root, ...PHASE24_POPULATION_REL.split('/')), PHASE24_POPULATION_REL);
    if (f.error || !isObj(f.data) || !ID_RE.sha.test(String(f.data.frozen_at_sha))) return null;
    const sha = String(f.data.frozen_at_sha);
    return isAncestor(R.repo, sha, 'HEAD') ? sha : null;
}

function phase24FrozenIdsQuiet(R: Reg): Set<string> {
    const f = readJson(path.join(R.root, ...PHASE24_POPULATION_REL.split('/')), PHASE24_POPULATION_REL);
    const out = new Set<string>();
    if (f.error || !isObj(f.data)) return out;
    for (const x of Array.isArray(f.data.ids) ? f.data.ids : []) if (isStr(x)) out.add(x);
    for (const k of ['additions', 'removals']) for (const x of Array.isArray(f.data[k]) ? f.data[k] : []) if (isObj(x) && isStr(x.id)) out.add(x.id);
    return out;
}

/** An entry's closure verdict: closed, or the reason it is not (and whether it stays PENDING below wave D). */
interface P24Verdict {
    closed: boolean;
    msg?: string;
    /** Rule 4: an unreproduced entry is PENDING at every wave below D, whatever its own wave. */
    pendingBelowD?: boolean;
}

/** The facts the closure rules share. */
interface P24Ctx {
    pop: P24Pop;
    reviews: Map<string, any>;
    texts: Map<string, string>;
    fixedCalls: FixedBugCall[];
    /** Fixed entries whose proof record validated, with that record (for the assertion-edit rule). */
    proven: Map<string, any>;
    /** D-120: the commit facts for the D-120 closure (read from git on first use). */
    d120: () => D120Facts;
}

/** The first phase number above 24 named in an operator's words ("Acknowledge. Decide in phase 29" names 29), or null. */
export function deferredPhase(text: unknown): string | null {
    if (!isStr(text)) return null;
    for (const m of text.matchAll(/\bphase\s*(\d+(?:\.\d+)?)/gi)) if (Number(m[1]) > 24) return m[1];
    return null;
}

/**
 * Rule 3: the finding's escalation record carries the operator's own response
 * deferring it to a named later phase (AUD-SCRIPTS-002 / ESC-SCRIPTS-01
 * "Acknowledge. Decide in phase 29"). An acknowledgement that names no later
 * phase ("Acknowledge continue") is not a closure.
 */
function escalationDeferral(R: Reg, F: any): { ok: boolean; why: string } {
    if (!isStr(F.escalation_ref)) return { ok: false, why: 'no escalation_ref' };
    const rec = R.eById.get(F.escalation_ref);
    if (!isObj(rec)) return { ok: false, why: `escalation ${F.escalation_ref} names no record` };
    const listed = (Array.isArray(rec.items) && rec.items.includes(F.id)) || (Array.isArray(rec.resolved_items) && rec.resolved_items.includes(F.id));
    if (!listed) return { ok: false, why: `escalation ${F.escalation_ref} does not list ${F.id}` };
    if (!isStr(rec.operator_response)) return { ok: false, why: `escalation ${F.escalation_ref} has no operator response` };
    const ph = deferredPhase(rec.operator_response);
    if (!ph) return { ok: false, why: `escalation ${F.escalation_ref}'s operator response does not defer ${F.id} to a later phase` };
    return { ok: true, why: `covered by escalation ${F.escalation_ref} (operator: deferred to phase ${ph})` };
}

const responded = (rec: any) => isObj(rec) && isStr(rec.operator_response);

/** True when an entry is held to the S0/S1 ruling rules: S0/S1 now, at the Phase 24 freeze, or at the Phase 23 freeze. */
function p24RulingTier(R: Reg, ctx: P24Ctx, F: any): boolean {
    const e = ctx.pop.byId.get(String(F.id));
    return RULING_SEVERITIES.includes(F.severity) || RULING_SEVERITIES.includes(e?.sevAtFreeze ?? '') || RULING_SEVERITIES.includes(R.frozenSev23?.get(String(F.id)) ?? '');
}

/** The literal marker line a converted test carries next to its correct-behavior assertion. */
function closesMarker(id: string): RegExp {
    return new RegExp(`(^|[^A-Za-z0-9-])closes-finding: ${escapeRe(id)}(?![A-Za-z0-9-])`, 'm');
}

/**
 * Rule 7 (AC-05): a Phase 24 fixed entry names its test (triage.test_id), and
 * that test file carries the closes-finding marker for this exact ID. The
 * test is the zone file <test_id>.test.ts when it exists; otherwise (a
 * converted pin outside the triage folder, for example ordering/boot.test.ts)
 * a file under test/ that carries the marker.
 */
function p24TestFileProblems(R: Reg, ctx: P24Ctx, id: string, t: any): string[] {
    if (!isStr(t.test_id)) return [`${id}: a phase-24 fixed record needs test_id, the finding ID of the test that asserts it (AC-05)`];
    const marker = closesMarker(id);
    const zone = [...ctx.texts.keys()].filter((rel) => rel.startsWith(TRIAGE_DIR) && path.posix.basename(rel) === `${t.test_id}.test.ts`);
    const candidates = zone.length ? zone : [...ctx.texts.keys()].filter((rel) => marker.test(ctx.texts.get(rel)!));
    if (!candidates.length) return [`${id}: no test file under test/ carries the marker "closes-finding: ${id}" (AC-05: each fixed finding names its own test)`];
    if (!candidates.some((rel) => marker.test(ctx.texts.get(rel)!)))
        return [`${id}: its test file ${candidates.join(', ')} (test_id ${t.test_id}) does not carry the marker "closes-finding: ${id}" (AC-05: a test covering several findings marks each one)`];
    const marked = candidates.filter((rel) => marker.test(ctx.texts.get(rel)!));
    if (!ctx.fixedCalls.some((c) => c.id === id && marked.includes(c.file)))
        return [`${id}: its test file ${marked.join(', ')} carries no fixedBug call carrying ${id} (AC-05: each fixed finding has its own fixedBug call and marker)`];
    return [];
}

/** Rule 1 (AC-72): NOT-A-BUG with evidence; an S0/S1 (now or at a freeze) also needs an operator ruling naming it. */
function judgeNotABug(R: Reg, ctx: P24Ctx, F: any, t: any): P24Verdict {
    const id = String(F.id);
    if (!Array.isArray(t.evidence) || !t.evidence.length) return { closed: false, msg: `${id}: NOT-A-BUG needs triage.evidence showing why it is not a bug (AC-02)` };
    if (p24RulingTier(R, ctx, F)) {
        const rec = isStr(t.ruling_ref) ? ctx.reviews.get(t.ruling_ref) : undefined;
        if (!isStr(t.ruling_ref)) return { closed: false, msg: `${id}: an S0/S1 closed NOT-A-BUG needs ruling_ref to an operator review record that rules not-a-bug on ${id} (AC-72)` };
        if (!rec || !responded(rec) || rec.rulings?.[id]?.ruling !== 'not-a-bug')
            return { closed: false, msg: `${id}: review record ${t.ruling_ref} does not record the operator ruling not-a-bug on ${id} (AC-72)` };
    }
    return { closed: true };
}

/**
 * Closure of any finding by the Phase 24 rules. A population entry closes as
 * fixed only with a phase-24 record, its test (rule 7) and an accepted proof
 * record; a finding outside the population (a duplicate's canonical) closes as
 * fixed on its status.
 */
function p24Closure(R: Reg, ctx: P24Ctx, id: string, depth = 0): P24Verdict {
    const F = R.fById.get(id);
    if (!F) return { closed: false, msg: `${id} names no finding` };
    const e = ctx.pop.byId.get(id);
    const t = isObj(F.triage) ? F.triage : null;
    if (F.status === 'fixed' || F.status === 'verified') {
        if (!e) return { closed: true };
        if (t?.outcome !== 'fixed') return { closed: false, msg: `${id} is ${F.status} with no fixed triage record; a Phase 24 closure needs a phase "24" fixed record with its R2 proof (AC-02)` };
        if (t.phase !== '24') return { closed: false, msg: `${id} is ${F.status} by a Phase ${t.phase} record; a Phase 24 closure needs a phase "24" fixed record with its R2 proof (AC-02)` };
        // D-120: a record with fix_commit and no proof closes by its fix commit after the D-120 commit and a
        // failing-test commit before it (d120.ts judgeD120Fix); a proof record that is present is judged as before.
        const d120Record = !('proof' in t) && 'fix_commit' in t;
        if (!d120Record && (!isStr(t.proof) || !t.proof.startsWith(PHASE24_PROOFS_DIR))) return { closed: false, msg: `${id}: triage.proof must name its R2 proof record under ${PHASE24_PROOFS_DIR}` };
        const tp = p24TestFileProblems(R, ctx, id, t);
        if (tp.length) return { closed: false, msg: tp.join('; ') };
        if (d120Record) {
            const pr = judgeD120Fix(id, t.fix_commit, ctx.d120());
            return pr.length ? { closed: false, msg: `${id}: ${pr.join('; ')}` } : { closed: true };
        }
        const j = judgeProofFile(R, id, t.proof, 'finding');
        if (j.problems.length) return { closed: false, msg: `${id}: ${j.problems.join('; ')}` };
        ctx.proven.set(id, j.record);
        return { closed: true };
    }
    // A record attached to an entry closed without a fix must be a no-fix-commit record (AC-13).
    if (t && isStr(t.proof) && t.proof.startsWith(PHASE24_PROOFS_DIR) && t.outcome !== 'fixed') {
        const j = judgeProofFile(R, id, t.proof, 'no-fix-commit');
        if (j.problems.length) return { closed: false, msg: `${id}: ${j.problems.join('; ')}` };
    }
    // Plan 28-01 (D-21): an operator won't-fix decision closes the entry when its phase-28 record names the ruling.
    if (F.status === 'wont-fix') {
        if (t?.outcome !== 'operator-wont-fix' || t.phase !== '28' || !isStr(t.ruling))
            return { closed: false, msg: `${id} is wont-fix with no phase-28 operator-wont-fix record naming the operator's ruling (PROTOCOL.md section 13)` };
        return { closed: true };
    }
    if (F.status === 'NOT-A-BUG') {
        if (t?.outcome !== 'NOT-A-BUG') return { closed: false, msg: `${id} is NOT-A-BUG with no NOT-A-BUG triage record (evidence) (AC-02)` };
        return judgeNotABug(R, ctx, F, t);
    }
    // Rule 2 (AC-18): a duplicate closes when its canonical entry is itself closed.
    if (isStr(F.duplicate_of)) {
        if (depth > 0) return { closed: false, msg: `${id} is itself a duplicate (of ${F.duplicate_of}); a canonical entry is never a duplicate` };
        const c = p24Closure(R, ctx, F.duplicate_of, depth + 1);
        return c.closed ? { closed: true } : { closed: false, msg: `${id} is duplicate_of ${F.duplicate_of}, which is not closed (${c.msg})` };
    }
    // Rule 3 (AC-02): a recorded operator escalation that defers the entry to a named later phase.
    const esc = escalationDeferral(R, F);
    if (esc.ok) return { closed: true };
    // Rule 4 (AC-17): unreproduced never closes and never defaults to NOT-A-BUG; it waits for the operator review in 24-21.
    if (t?.outcome === 'unreproduced') {
        const rec = isStr(t.ruling_ref) ? ctx.reviews.get(t.ruling_ref) : undefined;
        if (rec && responded(rec) && rec.rulings?.[id]?.ruling === 'keep-open') return { closed: true };
        return { closed: false, pendingBelowD: true, msg: `${id} unreproduced: listed for operator review (24-21); it closes only through a responded review record that rules keep-open on ${id} (AC-17)` };
    }
    return {
        closed: false,
        msg: `${id} is ${F.status}${t ? ` (triage outcome ${t.outcome}, phase ${t.phase})` : ' with no triage record'}; not closed (fixed with an R2 proof, NOT-A-BUG with evidence, duplicate_of a closed entry, or a recorded operator escalation, AC-02)`,
    };
}

// ---- Rules 10-13: commit and gate records (pure functions over records; a thin git adapter builds them) ----

/** One behavior(24-NN) commit since the population freeze, as rules 10-12 read it. */
export interface P24Commit {
    sha: string;
    subject: string;
    body: string;
    /** Repo-relative paths the commit changes. */
    changedPaths: string[];
    /** Card id -> true when it is decided with a Phase 24 ruling (decided.option_ids and ruling_ref) in the commit's PARENT tree. */
    parentCards: Record<string, boolean>;
    /** Pinned-by path -> true when that test file exists in the commit's own tree. */
    pinnedExists: Record<string, boolean>;
}

/** The facts rules 10-12 need besides the commit records. */
export interface P24CommitFacts {
    /** Every card that lists the finding: its od_ref, its additions-row card and every card whose findings hold it. */
    cardsFor: (id: string) => string[];
    findingExists: (id: string) => boolean;
    /** At the final stage: the problems of the commit's pinned proof record (empty = a valid one exists). */
    pinnedProofProblems?: (sha: string) => string[];
    /** D-120: true for a commit after the D-120 commit (no AC-48 citation, no pinned proof record); absent = every commit strict. */
    afterD120?: (sha: string) => boolean;
}

const FIXES_LINE_RE = /^Fixes: (\S+)\s*$/;
const PINNED_LINE_RE = /^Pinned-by: (\S+)\s*$/;
/** Trailer-shaped lines (Key: value) the AC-48 prose check ignores (Fix-code-in: the D-61 late-flip trailer). */
const TRAILER_LINE_RE = /^(?:Fixes|Fix-code-in|Pinned-by|Co-Authored-By|Claude-Session|Signed-off-by|Reviewed-by):/i;

export function fixesOf(body: string): string[] {
    return body.split(/\r?\n/).map((l) => FIXES_LINE_RE.exec(l)?.[1]).filter((x): x is string => !!x);
}

export function pinnedOf(body: string): string[] {
    return body.split(/\r?\n/).map((l) => PINNED_LINE_RE.exec(l)?.[1]).filter((x): x is string => !!x);
}

function citesId(prose: string, id: string): boolean {
    return new RegExp(`(?<![A-Za-z0-9_-])${escapeRe(id)}(?![A-Za-z0-9_-])`).test(prose);
}

/**
 * Rules 10, 11 and 12 over the behavior(24-NN) commits since the freeze:
 * 10 (AC-45) every card of a fixed finding is ruled in the commit's parent tree;
 * 11 (AC-48) the commit prose cites every such card and at least one D-xx;
 * 12 (review L203) a behavior commit that changes src/, scripts/ or dashboard/
 * without a Fixes: trailer names its pinning tests with Pinned-by: (and, at the
 * final stage, has a valid pinned proof record).
 * D-120: a commit after the D-120 commit (facts.afterD120) is not held to rule 11
 * or to the pinned proof record; rule 10 and the Fixes:/Pinned-by: containment stay.
 */
export function judgeCommits(commits: P24Commit[], facts: P24CommitFacts): { sha: string; msg: string }[] {
    const out: { sha: string; msg: string }[] = [];
    for (const c of commits) {
        if (!c.subject.startsWith('behavior(24-')) continue;
        const short = c.sha.slice(0, 7);
        const d120 = facts.afterD120?.(c.sha) === true;
        const fixes = fixesOf(c.body);
        const prose = c.body
            .split(/\r?\n/)
            .filter((l) => !TRAILER_LINE_RE.test(l))
            .join('\n');
        for (const id of fixes) {
            if (!ID_RE.finding.test(id) || !facts.findingExists(id)) {
                out.push({ sha: c.sha, msg: `${short} carries Fixes: ${id}, which names no finding` });
                continue;
            }
            const cards = facts.cardsFor(id);
            for (const card of cards) if (c.parentCards[card] !== true) out.push({ sha: c.sha, msg: `${short} fixes ${id} before card ${card} is ruled (its parent tree has no Phase 24 decided ${card}, AC-45)` });
            const missing = [...cards.filter((card) => !citesId(prose, card)), ...(/(?<![A-Za-z0-9_-])D-\d{2,}(?![0-9])/.test(prose) ? [] : ['a D-xx ruling ID'])];
            if (missing.length && !d120) out.push({ sha: c.sha, msg: `${short} fixes ${id} but does not cite ${missing.join(', ')} in its body (AC-48)` });
        }
        const behaviorPaths = c.changedPaths.filter((x) => /^(src|scripts|dashboard)\//.test(x));
        if (!fixes.length && behaviorPaths.length) {
            const pins = pinnedOf(c.body);
            if (!pins.length) out.push({ sha: c.sha, msg: `${short} changes behavior without Fixes: or Pinned-by: (${behaviorPaths.slice(0, 3).join(', ')}${behaviorPaths.length > 3 ? ', ...' : ''})` });
            for (const pin of pins) if (c.pinnedExists[pin] !== true) out.push({ sha: c.sha, msg: `${short} Pinned-by: ${pin} names no test file in that commit's tree` });
            if (pins.length && facts.pinnedProofProblems && !d120) for (const pr of facts.pinnedProofProblems(c.sha)) out.push({ sha: c.sha, msg: `${short} containment commit: ${pr}` });
        }
    }
    return out;
}

/** Rule 13 (review L197): a passing GATE-RESULT.json for every wave strictly before W (A, B and C at D). */
export function judgeGateRecords(through: string, read: (wave: string) => any | null, isAnc: (sha: string) => boolean): string[] {
    const out: string[] = [];
    const due = ['A', 'B', 'C'].filter((w) => (through === 'D' ? true : waveIdx(w) < waveIdx(through)));
    for (const w of due) {
        const rel = `${PHASE24_PROOFS_DIR}wave-${w}/GATE-RESULT.json`;
        const g = read(w);
        if (!isObj(g)) out.push(`wave ${w}: ${rel} is missing or not a JSON object (the wave ${w} gate commits it, review L197)`);
        else if (g.wave !== w) out.push(`wave ${w}: ${rel} is for wave ${JSON.stringify(g.wave)}`);
        else if (g.verdict !== 'pass') out.push(`wave ${w}: ${rel} verdict is ${JSON.stringify(g.verdict)}, not pass`);
        else if (!isStr(g.head) || !ID_RE.sha.test(g.head) || !isAnc(g.head)) out.push(`wave ${w}: ${rel} head ${JSON.stringify(g.head)} is not an ancestor of HEAD`);
    }
    return out;
}

/** Git facts the commit and gate rules read; the self-test injects its own (hooks.git). */
export interface P24Git {
    behaviorCommits: (cardsFor: (id: string) => string[]) => P24Commit[];
    isAncestor: (sha: string) => boolean;
}

/** The real adapter: git plumbing with argument arrays (never a shell), over <frozen_at_sha>..HEAD. */
function realP24Git(R: Reg, frozen: string): P24Git {
    const rootRel = path.relative(R.repo, R.root).split(path.sep).join('/');
    const txt = (args: string[]) => git(R.repo, args).toString('utf8');
    const exists = (spec: string) => {
        try {
            git(R.repo, ['cat-file', '-e', spec]);
            return true;
        } catch {
            return false;
        }
    };
    return {
        isAncestor: (sha) => isAncestor(R.repo, sha, 'HEAD'),
        behaviorCommits: (cardsFor) => {
            const shas = txt(['rev-list', '--no-merges', '--reverse', `${frozen}..HEAD`]).split('\n').map((x) => x.trim()).filter(Boolean);
            const out: P24Commit[] = [];
            for (const sha of shas) {
                const body = txt(['log', '-1', '--format=%B', sha]).replace(/\r\n/g, '\n').replace(/\n+$/, '');
                const subject = body.split('\n')[0] ?? '';
                if (!subject.startsWith('behavior(24-')) continue;
                const changedPaths = txt(['diff-tree', '--no-commit-id', '--name-only', '-r', '--root', sha]).split('\n').map((x) => x.trim()).filter(Boolean);
                const parentCards: Record<string, boolean> = {};
                for (const id of fixesOf(body))
                    for (const card of cardsFor(id)) {
                        if (card in parentCards) continue;
                        try {
                            const d = JSON.parse(txt(['show', `${sha}^:${rootRel}/decisions/${card}.json`]));
                            parentCards[card] = isObj(d) && d.status === 'decided' && isPhase24Decided(d.decided) && isStr(d.decided.ruling_ref);
                        } catch {
                            parentCards[card] = false;
                        }
                    }
                const pinnedExists: Record<string, boolean> = {};
                for (const pin of pinnedOf(body)) pinnedExists[pin] = /^test\//.test(pin) && exists(`${sha}:${pin}`);
                out.push({ sha, subject, body, changedPaths, parentCards, pinnedExists });
            }
            return out;
        },
    };
}

/** Every card that lists a finding: its od_ref, its additions-row card and every card file whose findings hold it (plan check round 1). */
function cardsOfFinding(R: Reg, pop: P24Pop, id: string): string[] {
    const out = new Set<string>();
    const F = R.fById.get(id);
    if (F && isStr(F.od_ref) && ID_RE.card.test(F.od_ref)) out.add(F.od_ref);
    for (const a of pop.additions) if (isObj(a) && a.id === id && isStr(a.card)) out.add(a.card);
    for (const [cid, d] of R.cardById) if (Array.isArray(d.findings) && d.findings.includes(id)) out.add(cid);
    return [...out].sort(cmp);
}

/** A pinned proof record proofs/wave-<W>/pinned-<short sha>.json for a containment commit (rule 12, final stage). */
function pinnedProofProblems(R: Reg, sha: string): string[] {
    const dir = path.join(R.repo, ...PHASE24_PROOFS_DIR.split('/').filter(Boolean));
    const found: string[] = [];
    if (fs.existsSync(dir))
        for (const w of fs.readdirSync(dir).filter((n) => /^wave-[A-D]$/.test(n)).sort(cmp))
            for (const n of fs.readdirSync(path.join(dir, w)).sort(cmp)) {
                const m = /^pinned-([0-9a-f]{7,40})\.json$/.exec(n);
                if (m && sha.startsWith(m[1])) found.push(`${PHASE24_PROOFS_DIR}${w}/${n}`);
            }
    if (!found.length) return [`no pinned proof record ${PHASE24_PROOFS_DIR}wave-<W>/pinned-${sha.slice(0, 7)}.json (revert-proof.ts --pinned, run by the wave gate)`];
    const problems: string[] = [];
    for (const rel of found) {
        const j = judgeProofFile(R, sha, rel, 'pinned');
        if (!j.problems.length && isObj(j.record) && j.record.commit === sha) return [];
        problems.push(...(j.problems.length ? j.problems : [`${rel} is a pinned record for ${JSON.stringify(j.record?.commit)}, not ${sha}`]));
    }
    return problems;
}

/** Rule 9 (AC-49): SUSPECT(...) tags in the recordings, scenario files and env/ snapshots. */
function suspectTags(repo: string): { file: string; ids: string[] }[] {
    const top = path.join(repo, 'test', 'realpath', 'recordings');
    const out: { file: string; ids: string[] }[] = [];
    const walk = (abs: string, rel: string) => {
        if (!fs.existsSync(abs)) return;
        for (const ent of fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => cmp(a.name, b.name))) {
            const a = path.join(abs, ent.name);
            const r = `${rel}/${ent.name}`;
            if (ent.isDirectory()) walk(a, r);
            else if (ent.isFile()) {
                const text = fs.readFileSync(a, 'utf8');
                const ids = new Set<string>();
                for (const m of text.matchAll(/SUSPECT\(([^)]*)\)/g)) for (const x of m[1].split(',')) if (x.trim()) ids.add(x.trim());
                if (ids.size) out.push({ file: r, ids: [...ids].sort(cmp) });
            }
        }
    };
    walk(top, 'test/realpath/recordings');
    return out;
}

/**
 * --stage phase24 [--through-wave W]: every entry of a wave at or before W must
 * be closed (FAIL otherwise); entries of later waves report PENDING; at D every
 * entry is judged and nothing may stay pending. Rules 1-13: PROTOCOL.md
 * "Phase 24 closure check".
 */
function checkPhase24(R: Reg): void {
    const pop = phase24Population(R);
    if (!pop) return;
    const W = R.through;
    const atD = W === 'D';
    let d120Facts: D120Facts | undefined;
    const ctx: P24Ctx = {
        pop,
        reviews: R.reviews ?? new Map(),
        texts: R.scan?.texts ?? new Map(),
        fixedCalls: R.fixedCalls ?? [],
        proven: new Map(),
        d120: () => (d120Facts ??= R.hooks.d120Facts ?? d120GitFacts(R.repo, pop.frozenAtSha ?? 'HEAD', d120Of(R))),
    };
    const P = PHASE24_POPULATION_REL;

    // fixedBug citations (plan 24-02 Task 3): a call cites a population or addition ID (or the
    // reserved self-test literal) with a literal claim; an entry not yet recorded fixed in Phase 24
    // is PENDING below its wave and FAIL at it.
    for (const c of ctx.fixedCalls) {
        if (c.id === null || c.id === HARNESS_SELFTEST_ID) continue;
        const at = `fixedBug(line ${c.line})`;
        if (c.claim === null) R.r.add('FAIL', c.file, at, `fixedBug(${c.id}) needs a claim string literal in its third argument (one call per claim)`);
        const e = pop.byId.get(c.id);
        if (!e) {
            R.r.add('FAIL', c.file, at, `fixedBug(${c.id}) cites no Phase 24 population or addition entry (only those, or ${HARNESS_SELFTEST_ID}, may be cited)`);
            continue;
        }
        const t = R.fById.get(c.id)?.triage;
        if (isObj(t) && t.outcome === 'fixed' && t.phase === '24') continue;
        const due = W === 'D' || waveIdx(e.wave) <= waveIdx(W);
        R.r.add(due ? 'FAIL' : 'PENDING', c.file, at, `fixedBug(${c.id}) cites an entry whose outcome is not yet a phase-24 fixed record (outcome ${isObj(t) ? t.outcome : 'none'}) [wave ${e.wave}]`);
    }

    // Rules 1-4 and 7: the closure of every entry (ids and additions).
    for (const e of pop.entries) {
        if (!R.fById.has(e.id)) continue;
        const v = p24Closure(R, ctx, e.id);
        if (v.closed) continue;
        const due = atD || waveIdx(e.wave) <= waveIdx(W);
        const level: Level = !atD && (!due || v.pendingBelowD) ? 'PENDING' : 'FAIL';
        R.r.add(level, fileOfFinding(R, e.id), 'phase24', `${v.msg} [wave ${e.wave}${level === 'PENDING' && !v.pendingBelowD ? `, judged from --through-wave ${e.wave}` : ''}]`);
    }

    // Assertion edits (review L357@0b6e6a0; AC-68): every converted assertion a validated proof recorded is
    // found at HEAD by (ID, claim); its correct and actual printer-output hashes must equal the proof's,
    // unless the finding records an independent gate reviewer's stricter/equivalent entry for exactly
    // these four hashes (set-triage.ts --assertion-edit). A deleted claim always fails.
    for (const [id, record] of [...ctx.proven.entries()].sort((a, b) => cmp(a[0], b[0]))) {
        const F = R.fById.get(id);
        const edits: any[] = Array.isArray(F?.triage?.assertion_edits) ? F.triage.assertion_edits : [];
        for (const a of Array.isArray(record?.assertions) ? record.assertions : []) {
            const at = ctx.fixedCalls.filter((c) => c.id === id && c.claim === a.claim);
            if (!at.length) {
                R.r.add('FAIL', fileOfFinding(R, id), 'phase24', `${id} ${a.claim}: converted assertion removed after its proof at ${String(record.provedAt).slice(0, 7)} (AC-68)`);
                continue;
            }
            for (const c of at) {
                if (c.correctSha256 === a.correctSha256 && c.actualSha256 === a.actualSha256) continue;
                const reviewed = edits.some(
                    (x) => isObj(x) && x.claim === a.claim && x.proof_correct_sha256 === a.correctSha256 && x.proof_actual_sha256 === a.actualSha256 && x.head_correct_sha256 === c.correctSha256 && x.head_actual_sha256 === c.actualSha256 && ASSERTION_EDIT_VERDICTS.includes(x.verdict),
                );
                if (!reviewed)
                    R.r.add('FAIL', c.file, `fixedBug(line ${c.line})`, `${id} ${a.claim}: assertion changed after its proof at ${String(record.provedAt).slice(0, 7)}; an independent gate reviewer must record it (set-triage --assertion-edit)`);
            }
        }
    }

    // Rule 5 (AC-04): a removal needs a responded operator review record whose rulings name the removed ID.
    pop.removals.forEach((x, i) => {
        if (!isObj(x) || !isStr(x.id)) return;
        const rec = isStr(x.ruling_ref) ? ctx.reviews.get(x.ruling_ref) : undefined;
        if (!isStr(x.ruling_ref) || !rec || !responded(rec) || !isObj(rec.rulings?.[x.id]))
            R.r.add('FAIL', P, `removals[${i}]`, `${x.id} is removed without a recorded operator ruling that names it (ruling_ref to a responded review record whose rulings list ${x.id}, AC-04)`);
    });
    for (const rec of ctx.reviews.values()) {
        if (!responded(rec) || !isObj(rec.rulings)) continue;
        for (const [id, v] of Object.entries(rec.rulings as Record<string, any>))
            if (isObj(v) && v.ruling === REMOVE_RULING && pop.byId.has(id) && !pop.removals.some((x) => isObj(x) && x.id === id))
                R.r.add('FAIL', `reviews/${rec.id}.json`, `rulings.${id}`, `the operator ruled ${REMOVE_RULING} on ${id}, but it is still in the population (add a removals row citing ${rec.id})`);
    }

    // Rule 8 (AC-08): an addition cites a Phase 24 ruling and a decided Phase 24 card that lists it.
    pop.additions.forEach((x, i) => {
        if (!isObj(x) || !isStr(x.id)) return;
        const at = `additions[${i}]`;
        const F = R.fById.get(x.id);
        const card = isStr(x.card) ? R.cardById.get(x.card) : undefined;
        if (!RULING_ID_RE.test(String(x.ruling))) R.r.add('FAIL', P, at, `${x.id} must cite a Phase 24 ruling (D-NN) (AC-08)`);
        if (!isStr(x.card) || !ID_RE.card.test(x.card) || !isObj(card)) {
            R.r.add('FAIL', P, at, `${x.id} must cite a decision card (OD-n) that exists (AC-08)`);
            return;
        }
        if (card.status !== 'decided' || !isPhase24Decided(card.decided) || !isStr(card.decided.ruling_ref))
            R.r.add('FAIL', P, at, `${x.id}: card ${x.card} is not decided with a Phase 24 ruling_ref (AC-08)`);
        else if (RULING_ID_RE.test(String(x.ruling)) && !(Array.isArray(card.decided.ruling_ids) && card.decided.ruling_ids.includes(x.ruling)))
            R.r.add('FAIL', P, at, `${x.id}: card ${x.card} does not record ruling ${x.ruling} (its ruling_ids are ${JSON.stringify(card.decided.ruling_ids)})`);
        const lists = (Array.isArray(card.findings) && card.findings.includes(x.id)) || (F && (F.od_ref === x.card || (Array.isArray(F.related) && F.related.includes(x.card))));
        if (!lists) R.r.add('FAIL', P, at, `${x.id}: card ${x.card} does not list it in findings, and its od_ref and related do not name ${x.card} (AC-08)`);
    });

    if (atD) {
        // Rule 6 (AC-03): no open S0/S1 anywhere in the register outside fixed, verified or a recorded
        // operator escalation (population entries are judged above; a removed entry is judged here).
        for (const F of [...R.fById.values()].sort((a, b) => cmp(String(a.id), String(b.id)))) {
            if (pop.byId.has(String(F.id)) || !RULING_SEVERITIES.includes(F.severity) || !['confirmed', 'candidate', 'decided'].includes(F.status)) continue;
            const v = p24Closure(R, ctx, String(F.id));
            if (!v.closed) R.r.add('FAIL', fileOfFinding(R, String(F.id)), 'phase24', `AC-03: ${F.severity} ${F.id} is ${F.status} outside fixed, verified or a recorded operator escalation (${v.msg})`);
        }
        // Rule 9 (AC-49): no SUSPECT tag and no knownBug call names a population ID, except an escalated
        // entry (rule 3) and an unreproduced entry ruled keep-open (its proven claims keep their knownBug).
        const outOfScope = (id: string) => {
            const F = R.fById.get(id);
            return !!F && escalationDeferral(R, F).ok;
        };
        const keepOpen = (id: string) => {
            const t = R.fById.get(id)?.triage;
            const rec = isObj(t) && isStr(t.ruling_ref) ? ctx.reviews.get(t.ruling_ref) : undefined;
            return isObj(t) && t.outcome === 'unreproduced' && !!rec && responded(rec) && rec.rulings?.[id]?.ruling === 'keep-open';
        };
        for (const tag of suspectTags(R.repo))
            for (const id of tag.ids)
                if (pop.byId.has(id) && !outOfScope(id)) R.r.add('FAIL', tag.file, 'SUSPECT', `names Phase 24 population entry ${id}; its fix removes the ID from every SUSPECT tag (AC-49)`);
        for (const c of R.scan?.zone ?? []) {
            const id = String(c.id);
            if (!pop.byId.has(id) || outOfScope(id)) continue;
            const t = R.fById.get(id)?.triage;
            if (keepOpen(id) && c.claim !== null && isStrArray(t?.proven_claims) && t.proven_claims.includes(c.claim)) continue;
            R.r.add('FAIL', c.file, `knownBug(line ${c.line})`, `knownBug(${id}) names a Phase 24 population entry at the final stage; its fix converts it to fixedBug (AC-49)`);
        }
    }

    // Rules 10-12 (every stage): behavior commits since the freeze. Rule 13: earlier waves' gate records.
    if (!pop.frozenAtSha) return;
    const g = R.hooks.git ?? realP24Git(R, pop.frozenAtSha);
    const facts: P24CommitFacts = {
        cardsFor: (id) => cardsOfFinding(R, pop, id),
        findingExists: (id) => R.fById.has(id),
        pinnedProofProblems: atD ? (sha) => pinnedProofProblems(R, sha) : undefined,
        afterD120: (sha) => d120Of(R).after(sha),
    };
    for (const p of judgeCommits(g.behaviorCommits(facts.cardsFor), facts)) R.r.add('FAIL', `commit ${p.sha.slice(0, 7)}`, 'phase24', p.msg);
    const readGate = (w: string) => {
        const rel = `${PHASE24_PROOFS_DIR}wave-${w}/GATE-RESULT.json`;
        const f = readJson(path.join(R.repo, ...rel.split('/')), rel);
        return f.error ? null : f.data;
    };
    for (const p of judgeGateRecords(W, readGate, g.isAncestor)) R.r.add('FAIL', 'gate-records', 'phase24', p);
}

const ESC_REQUIRED = ['id', 'date', 'tier', 'items', 'resolved_items', 'summary', 'presented_at', 'operator_response', 'ruling', 'phase_continued'];

function isItem(x: string): boolean {
    return ID_RE.finding.test(x) || ID_RE.rcAlias.test(x) || ID_RE.keyAlias.test(x) || ID_RE.inputAlias.test(x);
}

function checkEscalation(R: Reg, f: RegFile): void {
    const d = f.data;
    const add = (field: string, msg: string) => R.r.add('FAIL', f.rel, field, msg);
    for (const k of ESC_REQUIRED) if (!(k in d)) add(k, `missing required field ${k}`);
    if ('date' in d && !ID_RE.date.test(String(d.date))) add('date', 'must be YYYY-MM-DD (the session the item was found)');
    if ('tier' in d && !TIERS.includes(d.tier)) add('tier', `must be one of ${TIERS.join(', ')}`);
    if ('items' in d) {
        if (!Array.isArray(d.items) || !d.items.length) add('items', 'must be a non-empty array');
        else {
            if (d.items.some((x: unknown) => typeof x !== 'string' || !isItem(x))) add('items', 'each item is a finding id or an alias rc:RC-NN, key:<SLICE>:<slug>, input:<file>#<n>');
            if (new Set(d.items).size !== d.items.length) add('items', 'must not repeat an item');
        }
    }
    if ('resolved_items' in d) {
        if (!Array.isArray(d.resolved_items) || d.resolved_items.some((x: unknown) => !ID_RE.finding.test(String(x)))) add('resolved_items', 'must be an array of finding ids');
        else if (new Set(d.resolved_items).size !== d.resolved_items.length) add('resolved_items', 'must not repeat an id');
    }
    if ('summary' in d && !isStr(d.summary)) add('summary', 'must be non-empty');
    if ('presented_at' in d && !isStr(d.presented_at)) add('presented_at', 'must say when and where the item was presented to the operator');
    if ('operator_response' in d) {
        if (d.operator_response === null) {
            if (!isStr(d.acknowledgement_evidence))
                add('acknowledgement_evidence', 'operator_response is null, so acknowledgement_evidence must name where the operator was told and acknowledged (never invent operator words)');
        } else if (!isStr(d.operator_response)) add('operator_response', "must be the operator's own words, or null with acknowledgement_evidence");
    }
    if ('ruling' in d && !isStr(d.ruling)) add('ruling', 'must be non-empty ("none" when the operator made no ruling)');
    if ('phase_continued' in d) {
        if (typeof d.phase_continued !== 'boolean') add('phase_continued', 'must be true or false');
        else if (d.phase_continued === false && (!isStr(d.ruling) || d.ruling === 'none')) add('ruling', 'phase_continued false needs the operator ruling that stopped the phase (AC-40)');
    }
    if ('tags' in d && (!Array.isArray(d.tags) || d.tags.some((x: unknown) => !isStr(x)))) add('tags', 'must be an array of strings');
    if (d.status === 'deferred' || d.resolution?.status === 'deferred') add('status', 'status deferred is forbidden (AC-39)');
    if ('rediscovery_of' in d && !ID_RE.escalation.test(String(d.rediscovery_of))) add('rediscovery_of', 'must be an escalation id');
    if ('resolution' in d && (!isObj(d.resolution) || !isStr(d.resolution.status))) add('resolution', 'must be an object with a status');
}

const CARD_REQUIRED = ['id', 'title', 'area', 'capital', 'status', 'options', 'keep_current_option_id', 'recommendation', 'default', 'behavior_impact', 'findings', 'decided', 'needed_by'];

function checkCard(R: Reg, f: RegFile, proposed: boolean): void {
    const d = f.data;
    const add = (field: string, msg: string) => R.r.add('FAIL', f.rel, field, msg);
    for (const k of CARD_REQUIRED) if (!(k in d)) add(k, `missing required field ${k}`);
    for (const k of ['title', 'recommendation', 'default', 'behavior_impact', 'needed_by']) if (k in d && !isStr(d[k])) add(k, 'must be non-empty');
    if ('area' in d && !(isStr(d.area) && (R.sliceBy.has(d.area) || (AREAS as readonly string[]).includes(d.area) || d.area === 'root')))
        add('area', 'must be a slice name, one of the five areas, or root');
    if ('capital' in d && typeof d.capital !== 'boolean') add('capital', 'must be true or false');
    if ('status' in d && !['open', 'decided'].includes(d.status)) add('status', 'must be open or decided');
    const opts = Array.isArray(d.options) ? d.options : [];
    if ('options' in d) {
        if (!Array.isArray(d.options) || opts.length < 2) add('options', 'NAC-12: a card must list at least 2 options');
        opts.forEach((o: any, i: number) => {
            if (!isStr(o?.id) || !isStr(o?.name) || !isStr(o?.behavior_impact) || typeof o?.risk !== 'string') add(`options[${i}]`, 'must be {id, name, behavior_impact, risk}');
        });
        if (new Set(opts.map((o: any) => o?.id)).size !== opts.length) add('options', 'option ids must be unique');
    }
    if ('keep_current_option_id' in d) {
        const keep = opts.find((o: any) => o?.id === d.keep_current_option_id);
        if (!keep) add('keep_current_option_id', 'NAC-12: the card has no keep-current-behavior option');
        else if (!isStr(keep.risk)) add('keep_current_option_id', 'NAC-12: the keep-current option must state its risk');
    }
    if ('findings' in d && (!Array.isArray(d.findings) || d.findings.some((x: unknown) => !ID_RE.finding.test(String(x))))) add('findings', 'must be an array of finding ids');
    if (d.status === 'decided') {
        if (isPhase24Decided(d.decided)) checkPhase24Decided(R, f, d, proposed);
        else {
            if (proposed || !DECIDABLE_CARDS.includes(String(d.id)))
                add('status', `NAC-12: only ${DECIDABLE_CARDS.join(', ')} may be decided in Phase 22; a Phase 24 ruling is recorded with set-ruling.ts (decided.option_ids)`);
            if (!isObj(d.decided) || !ID_RE.date.test(String(d.decided.date)) || !isStr(d.decided.ruling)) add('decided', 'a decided card needs decided {date, ruling}');
        }
    } else if ('decided' in d && d.decided !== null) add('decided', 'an open card has decided null');
    if (proposed) {
        if ('assigned_id' in d && !ID_RE.card.test(String(d.assigned_id))) add('assigned_id', 'must be OD-N');
        if ('linked_od' in d && !/^OD-([1-9]|1\d|2[0-5])$/.test(String(d.linked_od))) add('linked_od', 'must name an existing research card OD-1..OD-25');
        if ('merged_into' in d && !(ID_RE.card.test(String(d.merged_into)) || ID_RE.proposed.test(String(d.merged_into)))) add('merged_into', 'must be a card id');
    }
}

// ---------------------------------------------------------------------------
// Phase 24 ruling record (plan 24-01; PROTOCOL.md section 8)
// ---------------------------------------------------------------------------

/**
 * Loads and validates inputs/phase24-ruling-map.json once per run:
 * {source, cards: {OD-n: [D-nn, ...]}}. Absent: R.rulingMap stays null and only
 * a Phase 24 decided card fails for want of it.
 */
function loadRulingMap(R: Reg): void {
    const rel = PHASE24_RULING_MAP_REL;
    const abs = path.join(R.root, ...rel.split('/'));
    if (!fs.existsSync(abs)) return;
    const f = readJson(abs, rel);
    const add = (field: string, msg: string) => R.r.add('FAIL', rel, field, msg);
    if (f.error || !isObj(f.data)) {
        add('(file)', `unreadable or not an object: ${f.error ?? 'not an object'}`);
        return;
    }
    const d = f.data;
    for (const k of Object.keys(d)) if (!['source', 'cards'].includes(k)) add(k, `unknown key ${k} (allowed: source, cards)`);
    if (!isStr(d.source)) add('source', 'must name where the mapping comes from (for example "24-01-PLAN.md card mapping")');
    if (!isObj(d.cards)) {
        add('cards', 'must be an object {OD-n: [D-nn, ...]}');
        return;
    }
    const map = new Map<string, string[]>();
    for (const [card, ids] of Object.entries(d.cards as Record<string, unknown>)) {
        if (!ID_RE.card.test(card)) add(`cards.${card}`, `${card} is not a decision card ID (OD-n)`);
        else if (!isStrArray(ids) || !ids.length || ids.some((x) => !RULING_ID_RE.test(x))) add(`cards.${card}`, 'must be a non-empty array of ruling IDs (D-NN)');
        else if (new Set(ids).size !== ids.length) add(`cards.${card}`, 'must not repeat a ruling ID');
        else map.set(card, ids);
    }
    R.rulingMap = map;
}

/** The first ruling ID whose paragraph the stored text does not carry at its place (the stored text is the paragraphs joined by one blank line). */
function firstDifferingRuling(stored: string, ids: string[], paragraphs: string[]): string {
    let pos = 0;
    for (let i = 0; i < ids.length; i++) {
        if (stored.slice(pos, pos + paragraphs[i].length) !== paragraphs[i]) return ids[i];
        pos += paragraphs[i].length;
        if (i < ids.length - 1) {
            if (stored.slice(pos, pos + 2) !== '\n\n') return ids[i + 1];
            pos += 2;
        }
    }
    return ids[ids.length - 1];
}

/**
 * A card decided in the Phase 24 shape (decided.option_ids; review concern
 * L40@0b6e6a0 and plan check round 1): option ids on the card, ruling IDs, an
 * existing ruling_ref, a ruling byte-identical to the paragraphs of its
 * ruling_ids re-extracted from ruling_ref now, a matching ruling_sha256, and
 * ruling_ids equal to the card's ruling map entry, whose paragraphs (when they
 * name cards in their lead) name this card.
 */
function checkPhase24Decided(R: Reg, f: RegFile, d: any, proposed: boolean): void {
    const add = (field: string, msg: string) => R.r.add('FAIL', f.rel, field, msg);
    const dec = d.decided;
    const id = String(d.id);
    if (proposed) add('status', 'a proposed card is never decided; the ruling is recorded on its assigned OD card');
    for (const k of Object.keys(dec)) if (!PHASE24_DECIDED_KEYS.includes(k)) add(`decided.${k}`, `unknown key ${k} in a Phase 24 decided block (allowed: ${PHASE24_DECIDED_KEYS.join(', ')})`);
    if (!ID_RE.date.test(String(dec.date))) add('decided.date', 'must be YYYY-MM-DD');
    const optIds = Array.isArray(d.options) ? d.options.map((o: any) => String(o?.id)) : [];
    if (!isStrArray(dec.option_ids) || !dec.option_ids.length) add('decided.option_ids', "must be a non-empty array of the card's option ids");
    else {
        if (new Set(dec.option_ids).size !== dec.option_ids.length) add('decided.option_ids', 'must not repeat an option id');
        for (const o of dec.option_ids) if (!optIds.includes(o)) add('decided.option_ids', `option id ${o} is not one of ${id}'s options (${optIds.join(', ')})`);
    }
    const ids: string[] | null =
        isStrArray(dec.ruling_ids) && dec.ruling_ids.length && dec.ruling_ids.every((x: string) => RULING_ID_RE.test(x)) && new Set(dec.ruling_ids).size === dec.ruling_ids.length ? dec.ruling_ids : null;
    if (!ids) add('decided.ruling_ids', 'must be a non-empty array of distinct ruling IDs (D-NN), the decisions this card records');
    if ('provisional' in dec && !isStr(dec.provisional)) add('decided.provisional', 'must name the fork check that can re-open the ruling (D-49), or be absent');
    if (!isStr(dec.ruling)) add('decided.ruling', 'must be the verbatim ruling text extracted by set-ruling.ts');
    if (!(typeof dec.ruling_sha256 === 'string' && /^[0-9a-f]{64}$/.test(dec.ruling_sha256))) add('decided.ruling_sha256', 'must be the 64-hex sha256 of the ruling text');
    else if (isStr(dec.ruling) && sha256Hex(dec.ruling) !== dec.ruling_sha256) add('decided.ruling_sha256', 'does not match the sha256 of the stored ruling text');
    let source: string | null = null;
    const refName = isStr(dec.ruling_ref) ? path.posix.basename(dec.ruling_ref) : '';
    if (!isStr(dec.ruling_ref)) add('decided.ruling_ref', 'must name the repo-relative file the ruling is extracted from');
    else {
        const bad = repoRelProblem(dec.ruling_ref);
        const abs = path.join(R.repo, ...dec.ruling_ref.split('/'));
        if (bad) add('decided.ruling_ref', bad);
        else if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) add('decided.ruling_ref', `ruling_ref ${dec.ruling_ref} names no file`);
        else source = fs.readFileSync(abs, 'utf8');
    }
    if (source !== null && ids && isStr(dec.ruling)) {
        try {
            const paragraphs = extractRulingParagraphsEach(source, ids);
            if (paragraphs.join('\n\n') !== dec.ruling) add('decided.ruling', `ruling does not match ${firstDifferingRuling(dec.ruling, ids, paragraphs)} in ${refName}`);
        } catch (e) {
            if (!(e instanceof RulingExtractError)) throw e;
            add('decided.ruling_ids', `${e.message} in ${refName}`);
        }
    }
    // Card-to-ruling binding (plan check round 1): the committed map, and the map against the ruling text.
    if (!ids) return;
    if (!R.rulingMap) {
        add('decided', `${id} is decided in the Phase 24 shape but there is no valid Phase 24 ruling map (${PHASE24_RULING_MAP_REL})`);
        return;
    }
    const entry = R.rulingMap.get(id);
    if (!entry) {
        add('decided.ruling_ids', `${id} is decided in the Phase 24 shape but has no entry in the Phase 24 ruling map (${PHASE24_RULING_MAP_REL})`);
        return;
    }
    if (entry.join('\n') !== ids.join('\n')) add('decided.ruling_ids', `${id} ruling_ids [${ids.join(', ')}] differ from the Phase 24 ruling map entry [${entry.join(', ')}]`);
    if (source === null) return;
    for (const rid of entry) {
        let paragraph: string;
        try {
            paragraph = extractRulingParagraphsEach(source, [rid])[0];
        } catch (e) {
            if (!(e instanceof RulingExtractError)) throw e;
            R.r.add('FAIL', PHASE24_RULING_MAP_REL, `cards.${id}`, `${e.message} in ${refName}`);
            continue;
        }
        const named = rulingLeadCards(paragraph);
        if (named.length && !named.includes(id)) R.r.add('FAIL', PHASE24_RULING_MAP_REL, `cards.${id}`, `${rid} names ${named.join(', ')}, not ${id}`);
    }
}

/**
 * Plan 24-01 (plan check round 1): a finding registered in Phase 24 that the
 * operator has ruled on through a Phase 24 decided card. Such a finding needs no
 * Phase 23 triage record (the ruling stands in for the acknowledgement); the
 * Phase 24 register check (24-02) judges it with the population and requires its
 * R2 proof.
 */
function phase24Ruled(R: Reg, F: any): boolean {
    if (F.found_phase !== '24' || String(F.owner_phase) !== '24' || !isStr(F.od_ref)) return false;
    const card = R.cardById.get(F.od_ref);
    return isObj(card) && card.status === 'decided' && isPhase24Decided(card.decided) && Array.isArray(card.findings) && card.findings.includes(F.id);
}

function checkNote(R: Reg, f: RegFile): void {
    const d = f.data;
    const add = (field: string, msg: string) => R.r.add('FAIL', f.rel, field, msg);
    if (!ID_RE.note.test(String(d.id)) || d.id !== stem(f.rel)) add('id', 'must be PN-NNN and match the file name');
    if (!ID_RE.date.test(String(d.date))) add('date', 'must be YYYY-MM-DD');
    if (!isStr(d.description)) add('description', 'must be non-empty');
    const ev = d.evidence;
    if (!(isStr(ev) || (Array.isArray(ev) && ev.length))) add('evidence', 'must be non-empty');
    const refs = typeof ev === 'string' ? [ev] : Array.isArray(ev) ? ev.map((e: any) => (typeof e === 'string' ? e : String(e?.ref ?? ''))) : [];
    checkNac09(R, f.rel, refs);
}

const QL_KEYS = ['claims', 'mocks_mechanism', 'mocked_dependencies', 'mocked_mechanism_detail', 'hollow_assertions', 'can_reach_real_state', 'notes'];

/**
 * D-120 (no audit-ledger re-audit rows after the D-120 commit): true when a file's last change
 * is after the D-120 commit and the audit `reached` (audited_sha or the last re_audit to_sha)
 * covers the file's last change at or before that commit (it is that change or descends from
 * it), or the file did not exist at that commit. A last change at or before the D-120 commit
 * keeps the AC-32 rule exactly (this returns false).
 */
function d120AuditReaches(R: Reg, p: string, reached: unknown, last: string): boolean {
    if (typeof reached !== 'string' || !ID_RE.sha.test(reached)) return false;
    const sw = d120Of(R);
    if (!sw.anchor || !sw.after(last)) return false;
    const target = lastChangeSha(R.repo, sw.anchor, p);
    return !target || reached === target || isAncestor(R.repo, target, reached);
}

function checkLedger(R: Reg, f: RegFile, s: Slice): void {
    const file = f.rel;
    const add = (lv: Level, field: string, msg: string) => R.r.add(lv, file, field, msg);
    if (!Array.isArray(f.data)) {
        add('FAIL', '(file)', 'a ledger file is a JSON array of rows');
        return;
    }
    const base = new Set(enumerateSlice(R.baseSha, s, { repo: R.repo }));
    const head = new Set(enumerateSlice(R.headSha, s, { repo: R.repo }));
    const seen = new Set<string>();
    f.data.forEach((row: any, i: number) => {
        const at = `[${i}]${isObj(row) && typeof row.path === 'string' ? ' ' + row.path : ''}`;
        if (!isObj(row) || !isStr(row.path)) {
            add('FAIL', at, 'row needs a path');
            return;
        }
        if (seen.has(row.path)) add('FAIL', at, 'duplicate ledger row');
        seen.add(row.path);
        if (!ID_RE.sha.test(String(row.audited_sha))) add('FAIL', `${at}.audited_sha`, 'must be a full 40-hex SHA');
        const fs_ = row.findings;
        if (!(fs_ === 'none' || (Array.isArray(fs_) && fs_.length && fs_.every((x: unknown) => ID_RE.finding.test(String(x))))))
            add('FAIL', `${at}.findings`, 'must be "none" or a non-empty array of finding ids (never omitted)');
        else if (Array.isArray(fs_)) for (const id of fs_) if (!R.fById.has(id)) add(pend(R), `${at}.findings`, `${id} names no finding`);
        if ('quality_label' in row) {
            const q = row.quality_label;
            if (!isObj(q) || QL_KEYS.some((k) => !(k in q))) add('FAIL', `${at}.quality_label`, `needs ${QL_KEYS.join(', ')}`);
            else {
                if (!['yes', 'no', 'partial'].includes(q.mocks_mechanism)) add('FAIL', `${at}.quality_label.mocks_mechanism`, 'must be yes, no or partial');
                if (!['yes', 'no'].includes(q.hollow_assertions)) add('FAIL', `${at}.quality_label.hollow_assertions`, 'must be yes or no');
                if (!['yes', 'no'].includes(q.can_reach_real_state)) add('FAIL', `${at}.quality_label.can_reach_real_state`, 'must be yes or no');
                if (!Array.isArray(q.mocked_dependencies)) add('FAIL', `${at}.quality_label.mocked_dependencies`, 'must be an array');
                if (q.mocks_mechanism === 'partial' && !(Array.isArray(q.cases) && q.cases.length))
                    add('FAIL', `${at}.quality_label.cases`, 'a file that mixes real-path and mechanism-mocking cases needs per-case labels');
            }
        } else if (R.strict && s.area === 'test' && /\.test\.tsx?$/.test(row.path)) add('FAIL', `${at}.quality_label`, 'every test file row needs a quality_label (D-20)');
        if ('fixture_provenance' in row && !['synthetic', 'public-historical', 'operator-state'].includes(row.fixture_provenance))
            add('FAIL', `${at}.fixture_provenance`, 'must be synthetic, public-historical or operator-state');
        if ('re_audit' in row) {
            if (!Array.isArray(row.re_audit) || row.re_audit.some((x: any) => !ID_RE.sha.test(String(x?.from_sha)) || !ID_RE.sha.test(String(x?.to_sha)) || !isStr(x?.note) || !(x?.findings === 'none' || Array.isArray(x?.findings))))
                add('FAIL', `${at}.re_audit`, 'must be [{from_sha, to_sha, findings, note}]');
        }
        // Membership: a base file is audited at the base SHA; a post-base file is
        // allowed only when the enumerator lists it at HEAD and its audit reaches
        // the file's last-change SHA (directly or through re_audit).
        if (base.has(row.path)) {
            if (row.audited_sha !== R.baseSha) add('FAIL', `${at}.audited_sha`, `a file present at audit_base_sha is audited at ${R.baseSha} (record later changes in re_audit)`);
        } else if (head.has(row.path)) {
            const last = lastChangeSha(R.repo, R.headSha, row.path);
            const raEnd = Array.isArray(row.re_audit) && row.re_audit.length ? row.re_audit[row.re_audit.length - 1]?.to_sha : undefined;
            const reached = row.audited_sha === last || (raEnd !== undefined && raEnd === last) || d120AuditReaches(R, row.path, row.audited_sha, last) || d120AuditReaches(R, row.path, raEnd, last);
            if (!reached) add('FAIL', `${at}.audited_sha`, `file added after audit_base_sha must be audited at its last-change SHA ${last}`);
        } else add('FAIL', at, `path is not in slice ${s.slice}'s enumerator at audit_base_sha or HEAD (extra ledger row)`);
    });
    // Coverage: every enumerated file has a row ("none" when it has no finding).
    const want = R.stage === 'final' ? head : base;
    const sha = R.stage === 'final' ? R.headSha : R.baseSha;
    for (const p of [...want].sort(cmp)) if (!seen.has(p)) add(pend(R), '(rows)', `missing ledger row for ${p} (enumerated at ${sha})`);
    if (R.stage === 'final') {
        const headTree = listTree(R.repo, R.headSha);
        for (const row of f.data as any[]) {
            if (!isObj(row) || !isStr(row.path) || !ID_RE.sha.test(String(row.audited_sha))) continue;
            const auditedOid = listTree(R.repo, row.audited_sha).get(row.path)?.oid;
            const headOid = headTree.get(row.path)?.oid;
            if (auditedOid === headOid) continue;
            const last = lastChangeSha(R.repo, R.headSha, row.path);
            const ra = Array.isArray(row.re_audit) ? row.re_audit : [];
            const raEnd = ra.length ? ra[ra.length - 1]?.to_sha : undefined;
            if ((!ra.length || raEnd !== last) && !d120AuditReaches(R, row.path, raEnd ?? row.audited_sha, last))
                add('FAIL', `${row.path}.re_audit`, `file changed after audited_sha ${String(row.audited_sha).slice(0, 7)}; a re_audit entry must end at its last-change SHA ${last} (AC-32)`);
        }
    }
}

function checkSweep(R: Reg, f: RegFile, s: Slice): void {
    const d = f.data;
    const add = (lv: Level, field: string, msg: string) => R.r.add(lv, f.rel, field, msg);
    if (!isObj(d)) {
        add('FAIL', '(file)', 'a sweep file is {slice, area, audited_sha, cells}');
        return;
    }
    if (d.slice !== s.slice) add('FAIL', 'slice', `must be ${s.slice}`);
    if (d.area !== s.area) add('FAIL', 'area', `must be ${s.area}`);
    if (!ID_RE.sha.test(String(d.audited_sha))) add('FAIL', 'audited_sha', 'must be a full 40-hex SHA');
    if (!isObj(d.cells)) {
        add('FAIL', 'cells', 'must be an object keyed C01..C20');
        return;
    }
    for (const k of Object.keys(d.cells)) if (!CLASS_IDS.includes(k)) add('FAIL', `cells.${k}`, 'unknown class (C01..C20)');
    for (const k of CLASS_IDS) {
        const cell = d.cells[k];
        if (cell === undefined) {
            add(pend(R), `cells.${k}`, `missing sweep cell ${k}`);
            continue;
        }
        if (!isObj(cell)) {
            add('FAIL', `cells.${k}`, 'must be {result, search}');
            continue;
        }
        if (!(cell.result === 'checked, none' || (Array.isArray(cell.result) && cell.result.length && cell.result.every((x: unknown) => ID_RE.finding.test(String(x))))))
            add('FAIL', `cells.${k}.result`, 'must be a non-empty list of finding ids or "checked, none"');
        else if (Array.isArray(cell.result)) for (const id of cell.result) if (!R.fById.has(id)) add(pend(R), `cells.${k}.result`, `${id} names no finding`);
        if (!isStr(cell.search)) add('FAIL', `cells.${k}.search`, 'must name the search performed (patterns/files)');
    }
}

function checkContrib(R: Reg, f: RegFile): void {
    const d = f.data;
    const add = (lv: Level, field: string, msg: string) => R.r.add(lv, f.rel, field, msg);
    const name = stem(f.rel).slice('contrib-'.length);
    if (!isObj(d) || d.name !== name || !Array.isArray(d.contributions)) {
        add('FAIL', '(file)', `a contribution file is {name: "${name}", contributions: [{class, area, ids, search}]}`);
        return;
    }
    d.contributions.forEach((c: any, i: number) => {
        if (!CLASS_IDS.includes(String(c?.class)) || !(AREAS as readonly string[]).includes(c?.area) || !Array.isArray(c?.ids) || !isStr(c?.search))
            add('FAIL', `contributions[${i}]`, 'must be {class: C01..C20, area: one of the five areas, ids: [...], search}');
        else for (const id of c.ids) if (!R.fById.has(String(id))) add(pend(R), `contributions[${i}].ids`, `${id} names no finding`);
    });
}

function checkThresholds(R: Reg, f: RegFile, s: Slice): void {
    const add = (lv: Level, field: string, msg: string) => R.r.add(lv, f.rel, field, msg);
    const d = f.data;
    const rows = Array.isArray(d) ? d : isObj(d) && Array.isArray(d.rows) ? d.rows : null;
    if (!rows) {
        add('FAIL', '(file)', 'a thresholds file is an array of rows or {rows, discovery}');
        return;
    }
    if (!rows.length) add('FAIL', '(file)', 'the inventory is empty');
    const ids = new Set<string>();
    rows.forEach((row: any, i: number) => {
        const at = `[${i}]${isObj(row) && typeof row.id === 'string' ? ' ' + row.id : ''}`;
        if (!isObj(row)) {
            add('FAIL', at, 'row must be an object');
            return;
        }
        for (const k of AC37_FIELDS) if (!(k in row)) add('FAIL', `${at}.${k}`, `missing AC-37 field ${k}`);
        if (!new RegExp(`^TH-${s.slice}-\\d{2,}$`).test(String(row.id))) add('FAIL', `${at}.id`, `must be TH-${s.slice}-NN`);
        else if (ids.has(row.id)) add('FAIL', `${at}.id`, 'duplicate threshold id');
        ids.add(String(row.id));
        if ('definition_sites' in row && (!Array.isArray(row.definition_sites) || !row.definition_sites.length)) add('FAIL', `${at}.definition_sites`, 'must list every definition site (file:line)');
        if ('flags' in row && !Array.isArray(row.flags)) add('FAIL', `${at}.flags`, 'must be an array');
        if (Array.isArray(row.flags) && row.flags.length && !isStr(row.recommendation)) add('FAIL', `${at}.recommendation`, 'every flagged row needs a recommendation');
        if (row.od_ref !== null && row.od_ref !== undefined) {
            if (!(ID_RE.card.test(String(row.od_ref)) || ID_RE.proposed.test(String(row.od_ref)))) add('FAIL', `${at}.od_ref`, 'must be null or a card id');
            else checkOdRef(R, f.rel, `${at}.od_ref`, String(row.od_ref));
        }
    });
    if (isObj(d) && 'discovery' in d) {
        const disc = d.discovery;
        if (!isObj(disc)) add('FAIL', 'discovery', 'must be {env_reads, constants}');
        else
            for (const k of ['env_reads', 'constants']) {
                const list = disc[k];
                if (list === undefined) continue;
                if (!Array.isArray(list)) add('FAIL', `discovery.${k}`, 'must be an array');
                else
                    list.forEach((e: any, i: number) => {
                        if (!isObj(e)) add('FAIL', `discovery.${k}[${i}]`, 'must be an object');
                        else if (!(isStr(e.row_id) ? ids.has(e.row_id) : isStr(e.excluded_reason)))
                            add('FAIL', `discovery.${k}[${i}]`, 'needs row_id naming a row in this file, or an excluded_reason');
                    });
            }
    }
}

function checkOdRef(R: Reg, file: string, field: string, id: string): void {
    if (R.strict) {
        if (R.cardById.has(id)) return;
        if (R.propById.has(id)) R.r.add('FAIL', file, field, `${id} is a proposed card; use the id assigned by assign-cards.ts`);
        else R.r.add('FAIL', file, field, `od_ref ${id} names no decision card`);
    } else if (!R.cardById.has(id) && !R.propById.has(id)) R.r.add('PENDING', file, field, `od_ref ${id} names no decision card yet`);
}

// ---------------------------------------------------------------------------
// Cross-file checks
// ---------------------------------------------------------------------------

function fileOfFinding(R: Reg, id: string): string {
    return `findings/${id}.json`;
}

function fileOfEsc(id: string): string {
    return `escalations/${id}.json`;
}

const inputCache = new Map<string, RegFile>();
function inputFile(R: Reg, name: string): RegFile {
    const key = `${R.root}\u0000${name}`;
    let f = inputCache.get(key);
    if (!f) {
        f = readJson(path.join(R.root, 'inputs', name), `inputs/${name}`);
        inputCache.set(key, f);
    }
    return f;
}

function checkEscalationLinks(R: Reg): void {
    // Listings: finding id -> records listing it.
    const listings = new Map<string, { rec: any; where: 'items' | 'resolved' }[]>();
    for (const e of R.eById.values()) {
        for (const it of Array.isArray(e.items) ? e.items : [])
            if (ID_RE.finding.test(String(it))) (listings.get(it) ?? listings.set(it, []).get(it)!).push({ rec: e, where: 'items' });
        for (const it of Array.isArray(e.resolved_items) ? e.resolved_items : [])
            if (ID_RE.finding.test(String(it))) (listings.get(it) ?? listings.set(it, []).get(it)!).push({ rec: e, where: 'resolved' });
    }
    const relevant = (fid: string, rec: any) => inSel(R, findingSlice(fid)) || inSel(R, escPrefix(String(rec.id)));
    // Every listing must be the finding's own record or a rediscovery link.
    for (const [fid, ls] of listings) {
        const F = R.fById.get(fid);
        for (const l of ls) {
            if (!relevant(fid, l.rec)) continue;
            const file = fileOfEsc(l.rec.id);
            const field = l.where === 'items' ? 'items' : 'resolved_items';
            if (!F) {
                R.r.add(pend(R), file, field, `${fid} names no finding`);
                continue;
            }
            if (F.escalation_ref === l.rec.id) continue;
            const recItems: string[] = Array.isArray(l.rec.items) ? l.rec.items : [];
            const recResolved: string[] = Array.isArray(l.rec.resolved_items) ? l.rec.resolved_items : [];
            const canon = F.duplicate_of ? R.fById.get(F.duplicate_of) : undefined;
            const rediscoveryItem = l.where === 'items' && F.duplicate_of && recResolved.includes(F.duplicate_of) && canon && F.escalation_ref === canon.escalation_ref;
            const rediscoveryResolved = l.where === 'resolved' && recItems.some((g) => R.fById.get(g)?.duplicate_of === fid);
            if (!rediscoveryItem && !rediscoveryResolved)
                R.r.add('FAIL', file, field, `${fid} is listed here but its escalation_ref is ${F.escalation_ref ?? 'null'}; an item has exactly one record, and a second record may only list it as a rediscovery link (AC-39)`);
        }
    }
    // Every finding that carries an escalation_ref is listed by that record.
    for (const f of R.findings) {
        const F = f.data;
        if (!isObj(F) || !F.escalation_ref || !inSel(R, findingSlice(String(F.id)))) continue;
        const E = R.eById.get(F.escalation_ref);
        if (!E) {
            R.r.add('FAIL', f.rel, 'escalation_ref', `${F.escalation_ref} names no escalation record`);
            continue;
        }
        const listed = (Array.isArray(E.items) && E.items.includes(F.id)) || (Array.isArray(E.resolved_items) && E.resolved_items.includes(F.id));
        if (!listed) R.r.add('FAIL', f.rel, 'escalation_ref', `${F.escalation_ref} does not list ${F.id} in items or resolved_items (AC-39)`);
    }
    // Escalation-required items.
    for (const f of R.findings) {
        const F = f.data;
        if (!isObj(F) || !inSel(R, findingSlice(String(F.id)))) continue;
        const why = requiresEscalation(F);
        if (why && !F.escalation_ref) R.r.add(pend(R), f.rel, 'escalation_ref', `escalation required (${why}) but escalation_ref is null`);
    }
    // Alias resolution.
    for (const ef of R.escalations) {
        const E = ef.data;
        if (!isObj(E) || !inSel(R, escPrefix(String(E.id)))) continue;
        const resolvers: any[] = (Array.isArray(E.resolved_items) ? E.resolved_items : []).map((x: string) => R.fById.get(x)).filter((F: any) => F && F.escalation_ref === E.id);
        for (const it of Array.isArray(E.items) ? E.items : []) {
            const s = String(it);
            let m: RegExpExecArray | null;
            if ((m = ID_RE.rcAlias.exec(s))) {
                const rc = m[1];
                if (!RC_IDS.includes(rc)) R.r.add('FAIL', ef.rel, 'items', `${s}: ${rc} is not RC-01..RC-28`);
                else if (!resolvers.some((F) => Array.isArray(F.rc) && F.rc.includes(rc)))
                    R.r.add(pend(R), ef.rel, 'items', `alias ${s} is not yet resolved: no finding in resolved_items carries ${rc} and points back with escalation_ref ${E.id}`);
            } else if ((m = ID_RE.keyAlias.exec(s))) {
                const [, slice, slug] = m;
                if (!R.sliceBy.has(slice)) R.r.add('FAIL', ef.rel, 'items', `${s}: unknown slice ${slice}`);
                else if (!resolvers.some((F) => F.slice === slice && F.pre_phase_key === slug))
                    R.r.add(pend(R), ef.rel, 'items', `alias ${s} is not yet resolved: no ${slice} finding with pre_phase_key ${slug} in resolved_items points back with escalation_ref ${E.id}`);
            } else if ((m = ID_RE.inputAlias.exec(s))) {
                const [, name, nStr] = m;
                const inp = inputFile(R, name);
                if (inp.error) {
                    R.r.add('FAIL', ef.rel, 'items', `${s}: inputs/${name} is missing or unreadable`);
                    continue;
                }
                if (Array.isArray(inp.data?.hits) && Number(nStr) >= inp.data.hits.length) {
                    R.r.add('FAIL', ef.rel, 'items', `${s}: index ${nStr} is past the ${inp.data.hits.length} hits in inputs/${name}`);
                    continue;
                }
                const closed = isObj(E.resolution) && E.resolution.status === 'closed' && isStr(E.resolution.outcome);
                if (!closed && !resolvers.some((F) => Array.isArray(F.input_refs) && F.input_refs.includes(`${name}#${nStr}`)))
                    R.r.add(R.stage === 'final' ? 'FAIL' : 'PENDING', ef.rel, 'items', `alias ${s} is not yet resolved (no closed resolution and no finding with input_refs ${name}#${nStr})`);
            }
        }
    }
}

function checkReferences(R: Reg): void {
    for (const f of R.findings) {
        const F = f.data;
        if (!isObj(F) || !inSel(R, findingSlice(String(F.id)))) continue;
        if (F.duplicate_of && ID_RE.finding.test(String(F.duplicate_of)) && !R.fById.has(F.duplicate_of)) R.r.add(pend(R), f.rel, 'duplicate_of', `${F.duplicate_of} names no finding`);
        for (const x of Array.isArray(F.related) ? F.related : []) {
            if (ID_RE.rcAlias.test(String(x))) {
                if (R.strict) R.r.add('FAIL', f.rel, 'related', `placeholder ${x} must be resolved to finding ids at consolidation`);
            } else if (!R.fById.has(x)) R.r.add(pend(R), f.rel, 'related', `${x} names no finding`);
        }
        if (isStr(F.od_ref)) checkOdRef(R, f.rel, 'od_ref', F.od_ref);
    }
    for (const cf of [...R.cards, ...R.proposed]) {
        const d = cf.data;
        if (!isObj(d) || !cardInSel(R, cf, d)) continue;
        for (const id of Array.isArray(d.findings) ? d.findings : []) if (!R.fById.has(id)) R.r.add(pend(R), cf.rel, 'findings', `${id} names no finding`);
    }
}

function cardInSel(R: Reg, f: RegFile, d: any): boolean {
    if (!R.sel) return true;
    if (f.rel.startsWith('decisions/proposed/')) return inSel(R, ID_RE.proposed.exec(String(d?.id ?? stem(f.rel)))?.[1]);
    const id = String(d?.id ?? stem(f.rel));
    return R.slices.some((s) => R.sel!.has(s.slice) && Array.isArray(s.owned_od_cards) && s.owned_od_cards.includes(id));
}

function checkUniverseAt(R: Reg, sha: string, label: string): void {
    const u = checkUniverse(sha, { repo: R.repo, slices: R.slices, scope: R.cfg.scope });
    for (const p of u.unassigned) R.r.add('FAIL', 'scope.json', 'universe', `${p} (tracked at ${label}) belongs to no slice and no out-of-scope prefix`);
    for (const m of u.multiply_assigned) R.r.add('FAIL', 'scope.json', 'universe', `${m.path} (tracked at ${label}) is multiply assigned: ${m.owners.join(', ')}`);
}

function checkConsolidation(R: Reg): void {
    // RC map
    for (const rc of RC_IDS) if (![...R.fById.values()].some((F) => Array.isArray(F.rc) && F.rc.includes(rc))) R.r.add('FAIL', 'findings', 'rc', `${rc} maps to no entry (AC-31)`);
    // Required cards
    for (const id of REQUIRED_CARDS) if (!R.cardById.has(id)) R.r.add('FAIL', `decisions/${id}.json`, '(file)', `required decision card ${id} is missing (AC-38)`);
    // Proposed cards must be numbered, merged or linked
    for (const f of R.proposed) {
        const d = f.data;
        if (!isObj(d)) continue;
        if (d.assigned_id) {
            const n = Number(String(d.assigned_id).slice(3));
            if (!R.cardById.has(d.assigned_id)) R.r.add('FAIL', f.rel, 'assigned_id', `${d.assigned_id} has no decisions/${d.assigned_id}.json`);
            if (!(n >= 26)) R.r.add('FAIL', f.rel, 'assigned_id', 'new cards are numbered OD-26 or higher');
        } else if (d.merged_into) {
            if (!R.cardById.has(d.merged_into) && !R.propById.has(d.merged_into)) R.r.add('FAIL', f.rel, 'merged_into', `${d.merged_into} names no card`);
        } else if (!d.linked_od) R.r.add('FAIL', f.rel, 'assigned_id', 'proposed card is not yet merged, linked or numbered (run assign-cards.ts)');
    }
    for (const [id] of R.cardById) {
        const n = Number(id.slice(3));
        if (n >= 26) {
            const srcs = R.proposed.filter((f) => f.data?.assigned_id === id);
            if (srcs.length !== 1) R.r.add('FAIL', `decisions/${id}.json`, 'id', `${id} must come from exactly one proposed card's assigned_id (assign-cards.ts), found ${srcs.length}`);
        }
    }
    // Capability files exist
    const has = (list: RegFile[], name: string) => list.some((f) => stem(f.rel) === name);
    for (const s of R.slices) {
        if (s.capabilities.ledger && !has(R.ledgers, s.slice)) R.r.add('FAIL', `ledger/${s.slice}.json`, '(file)', `ledger slice ${s.slice} has no ledger file`);
        if (s.capabilities.sweep && !has(R.sweeps, s.slice)) R.r.add('FAIL', `sweep/${s.slice}.json`, '(file)', `sweep slice ${s.slice} has no sweep file (20 cells required)`);
        if (s.capabilities.thresholds && !has(R.thresholds, s.slice)) R.r.add('FAIL', `thresholds/${s.slice}.json`, '(file)', `thresholds slice ${s.slice} has no thresholds file`);
    }
    for (const a of AREAS) if (!R.slices.some((s) => s.capabilities.sweep && s.area === a)) R.r.add('FAIL', 'slices.json', 'area', `area ${a} has no sweep slice (20 x 5 matrix)`);
    // Cross-class: every (non-duplicate) finding appears in its area's cell for each of its classes.
    const m = mergedSweep({ slices: R.slices, sweeps: R.sweeps, contribs: R.contribs });
    for (const f of R.findings) {
        const F = f.data;
        if (!isObj(F) || F.duplicate_of || !m.has(String(F.area)) || !Array.isArray(F.classes)) continue;
        for (const k of F.classes) {
            const slot = m.get(String(F.area))?.get(String(k));
            if (slot && !slot.ids.has(F.id)) R.r.add('FAIL', f.rel, 'classes', `${F.id} (${k}) is missing from sweep cell ${F.area} x ${k} (AC-34)`);
        }
    }
    // Duplicate reconciliation (PROTOCOL section 5)
    const dupsOf = new Map<string, any[]>();
    for (const F of R.fById.values()) if (F.duplicate_of) (dupsOf.get(F.duplicate_of) ?? dupsOf.set(F.duplicate_of, []).get(F.duplicate_of)!).push(F);
    for (const [cid, dups] of dupsOf) {
        const C = R.fById.get(cid);
        if (!C) continue;
        const cf = fileOfFinding(R, cid);
        if (C.duplicate_of) R.r.add('FAIL', cf, 'duplicate_of', `${cid} is a canonical entry for ${dups.map((d) => d.id).join(', ')} and may not itself be a duplicate`);
        for (const D of dups) {
            const df = fileOfFinding(R, D.id);
            if (sevNum(D.severity) >= 0 && sevNum(C.severity) > sevNum(D.severity)) R.r.add('FAIL', cf, 'severity', `canonical ${cid} must carry the highest severity of its merged set (${D.id} is ${D.severity})`);
            for (const k of Array.isArray(D.classes) ? D.classes : []) if (!(C.classes ?? []).includes(k)) R.r.add('FAIL', cf, 'classes', `canonical ${cid} must carry the union of classes (missing ${k} from ${D.id})`);
            for (const k of Array.isArray(D.reported_by) ? D.reported_by : []) if (!(C.reported_by ?? []).includes(k)) R.r.add('FAIL', cf, 'reported_by', `canonical ${cid} must carry the union of reported_by (missing ${k} from ${D.id})`);
            const cRefs = new Set((C.evidence ?? []).map((e: any) => e?.ref));
            for (const e of Array.isArray(D.evidence) ? D.evidence : []) if (!cRefs.has(e?.ref)) R.r.add('FAIL', cf, 'evidence', `canonical ${cid} must carry the union of evidence (missing ${e?.ref} from ${D.id})`);
            if (D.escalation_ref && D.escalation_ref !== C.escalation_ref)
                R.r.add('FAIL', df, 'escalation_ref', `duplicate_of ${cid}: a duplicate may keep an escalation_ref only if it equals the canonical one (${D.escalation_ref} vs ${C.escalation_ref ?? 'none'})`);
            if (D.od_ref && D.od_ref !== C.od_ref) R.r.add('FAIL', df, 'od_ref', `duplicate_of ${cid}: a duplicate may keep an od_ref only if it equals the canonical one (${D.od_ref} vs ${C.od_ref ?? 'none'})`);
        }
        if (!isStr(C.severity_rationale) || !dups.some((D) => C.severity_rationale.includes(D.id)))
            R.r.add('FAIL', cf, 'severity_rationale', `canonical ${cid} must name the merge (one of ${dups.map((d) => d.id).join(', ')}) in severity_rationale`);
    }
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

export function check(root: string, repo: string, stage: Stage, slicesSel: string[], through: Wave = 'D', hooks: CheckHooks = {}): { report: Report; fatal?: string } {
    const sel = slicesSel.length ? new Set(slicesSel) : null;
    const R = loadRegister(root, repo, stage, sel, through, hooks);
    const r = R.r;
    for (const p of R.cfg.problems) r.add('FAIL', p.file, p.field, p.msg);
    if (R.cfg.problems.some((p) => p.file === 'slices.json' || p.file === 'BASE.json' || p.file === 'scope.json')) return { report: r, fatal: 'configuration invalid' };
    for (const s of slicesSel) if (!R.sliceBy.has(s)) throw new UsageError(`unknown slice '${s}'`);
    R.headSha = resolveSha(repo, 'HEAD');
    try {
        listTree(repo, R.baseSha);
    } catch {
        r.add('FAIL', 'BASE.json', 'audit_base_sha', `${R.baseSha} is not a commit in the repository`);
        return { report: r, fatal: 'base sha unknown' };
    }

    // Findings: ID format and global uniqueness always; schema for the selection.
    const idFiles = new Map<string, string[]>();
    for (const f of R.findings) {
        const nameId = stem(f.rel);
        const nameSlice = findingSlice(nameId);
        const mine = inSel(R, nameSlice) || inSel(R, findingSlice(String(f.data?.id ?? '')));
        if (f.error || !isObj(f.data)) {
            r.add(mine ? 'FAIL' : 'WARN', f.rel, '(file)', `unreadable or not an object: ${f.error ?? 'not an object'}`);
            continue;
        }
        const id = String(f.data.id ?? '');
        (idFiles.get(id) ?? idFiles.set(id, []).get(id)!).push(f.rel);
        if (!mine) continue;
        if (!ID_RE.finding.test(nameId)) r.add('FAIL', f.rel, '(file)', 'file name must be AUD-<SLICE>-NNN.json');
        if (!ID_RE.finding.test(id)) r.add('FAIL', f.rel, 'id', 'must be AUD-<SLICE>-NNN');
        else {
            if (id !== nameId) r.add('FAIL', f.rel, 'id', `id ${id} does not match the file name`);
            const s = findingSlice(id)!;
            if (!R.sliceBy.has(s)) r.add('FAIL', f.rel, 'id', `prefix AUD-${s} is not a slice in slices.json`);
            else if (f.data.slice !== s) r.add('FAIL', f.rel, 'slice', `must be ${s} (the slice that owns prefix AUD-${s})`);
        }
        checkFinding(R, f);
    }
    for (const [id, files] of idFiles) if (files.length > 1 && id) for (const file of files) r.add('FAIL', file, 'id', `duplicate id ${id} (also in ${files.filter((x) => x !== file).join(', ')})`);

    // Escalation records
    const escIds = new Map<string, string[]>();
    for (const f of R.escalations) {
        const nameId = stem(f.rel);
        const mine = inSel(R, escPrefix(nameId));
        if (f.error || !isObj(f.data)) {
            r.add(mine ? 'FAIL' : 'WARN', f.rel, '(file)', `unreadable or not an object: ${f.error ?? 'not an object'}`);
            continue;
        }
        const id = String(f.data.id ?? '');
        (escIds.get(id) ?? escIds.set(id, []).get(id)!).push(f.rel);
        if (!mine) continue;
        if (id !== nameId) r.add('FAIL', f.rel, 'id', `id ${id} does not match the file name`);
        const pre = escPrefix(id);
        if (!pre) r.add('FAIL', f.rel, 'id', 'must be ESC-<AREA>-NN');
        else if (!R.sliceBy.has(pre) && !ESCALATION_ONLY_PREFIXES.includes(pre)) r.add('FAIL', f.rel, 'id', `prefix ESC-${pre} is neither a slice nor one of ${ESCALATION_ONLY_PREFIXES.join(', ')}`);
        checkEscalation(R, f);
    }
    for (const [id, files] of escIds) if (files.length > 1 && id) for (const file of files) r.add('FAIL', file, 'id', `duplicate escalation id ${id}`);

    // Decision cards (the Phase 24 ruling map first: the card rule reads it)
    loadRulingMap(R);
    for (const f of R.cards) {
        if (!cardInSel(R, f, f.data)) continue;
        if (f.error || !isObj(f.data)) {
            r.add('FAIL', f.rel, '(file)', `unreadable or not an object: ${f.error ?? 'not an object'}`);
            continue;
        }
        if (!ID_RE.card.test(String(f.data.id)) || f.data.id !== stem(f.rel)) r.add('FAIL', f.rel, 'id', 'must be OD-N and match the file name');
        checkCard(R, f, false);
    }
    for (const f of R.proposed) {
        if (!cardInSel(R, f, f.data)) continue;
        if (f.error || !isObj(f.data)) {
            r.add('FAIL', f.rel, '(file)', `unreadable or not an object: ${f.error ?? 'not an object'}`);
            continue;
        }
        const m = ID_RE.proposed.exec(String(f.data.id));
        if (!m || f.data.id !== stem(f.rel) || !R.sliceBy.has(m[1])) r.add('FAIL', f.rel, 'id', 'must be <SLICE>-NN for a slice in slices.json and match the file name');
        checkCard(R, f, true);
    }

    // Process notes (not slice-owned: checked when no --slice filter is given)
    if (!R.sel)
        for (const f of R.notes) {
            if (f.error || !isObj(f.data)) r.add('FAIL', f.rel, '(file)', `unreadable or not an object: ${f.error ?? 'not an object'}`);
            else checkNote(R, f);
        }

    // Ledger / sweep / thresholds files
    const capFiles: [RegFile[], 'ledger' | 'sweep' | 'thresholds'][] = [
        [R.ledgers, 'ledger'],
        [R.sweeps, 'sweep'],
        [R.thresholds, 'thresholds'],
    ];
    for (const [list, cap] of capFiles)
        for (const f of list) {
            const s = R.sliceBy.get(stem(f.rel));
            if (!inSel(R, stem(f.rel))) continue;
            if (!s) {
                r.add('FAIL', f.rel, '(file)', `${stem(f.rel)} is not a slice in slices.json`);
                continue;
            }
            if (!s.capabilities[cap]) {
                r.add('FAIL', f.rel, '(file)', `slice ${s.slice} has no ${cap} capability, so it may not have a ${cap} file`);
                continue;
            }
            if (f.error) {
                r.add('FAIL', f.rel, '(file)', `unreadable: ${f.error}`);
                continue;
            }
            if (cap === 'ledger') checkLedger(R, f, s);
            else if (cap === 'sweep') checkSweep(R, f, s);
            else checkThresholds(R, f, s);
        }
    for (const f of R.contribs) {
        if (!inSel(R, stem(f.rel).slice('contrib-'.length))) continue;
        if (f.error) r.add('FAIL', f.rel, '(file)', `unreadable: ${f.error}`);
        else checkContrib(R, f);
    }

    checkEscalationLinks(R);
    checkReferences(R);
    checkTriage(R);
    // The Phase 24 register check (plan 24-02): partial's per-file checks and the
    // triage rules (as FAIL), plus the closure rules over the frozen population.
    if (stage === 'phase24') {
        checkPhase24(R);
        // At the final judgment (D) nothing may stay pending (AC-02).
        if (through === 'D') r.promotePending();
    }

    // Consolidation and the universe checks belong to Phase 22's audit
    // completeness; stage triage (Phase 23) never runs them.
    if (stage === 'consolidation' || stage === 'final') {
        checkConsolidation(R);
        if (stage === 'consolidation') checkUniverseAt(R, R.baseSha, 'audit_base_sha');
        else {
            checkUniverseAt(R, R.headSha, 'HEAD');
            for (const [rel, what] of [
                ['census/signing-sites.json', 'signing-site census (AC-36)'],
                ['inputs/history-scan.json', 'full-history secret scan record (AC-35)'],
            ]) {
                const f = readJson(path.join(root, ...rel.split('/')), rel);
                if (f.error) r.add('FAIL', rel, '(file)', `the ${what} must be present at stage final`);
            }
        }
    }
    return { report: r };
}

const SPEC = { stage: 'string', slice: 'multi', root: 'string', repo: 'string', 'through-wave': 'string', 'self-test': 'bool', help: 'bool' } as const;

/** `hooks` is the self-test's seam; the CLI entry never passes it. */
export function run(argv: string[], io: Io = consoleIo, hooks: CheckHooks = {}): number {
    try {
        const { flags, positional } = parseArgs(argv, SPEC as unknown as Record<string, 'string' | 'bool' | 'multi'>);
        if (flags.help) {
            io.out('usage: check.ts --stage partial|triage|consolidation|final|phase24 [--through-wave 0|A|B|C|D] [--slice S]... [--root d] [--repo d] | --self-test');
            io.out('  triage: Phase 23 gate (D-21): per-file checks plus the triage rules as FAIL; never the consolidation or HEAD-universe checks');
            io.out('  phase24: Phase 24 register check (plan 24-02): triage plus the closure rules over inputs/phase24-population.json;');
            io.out('           --through-wave W (default D) fails only entries of waves up to W, later waves print PENDING; at D nothing may stay pending');
            return 0;
        }
        if (positional.length) throw new UsageError(`unexpected argument '${positional[0]}'`);
        if (flags['self-test']) return selfTest(io);
        const stage = flags.stage as Stage;
        if (!STAGES.includes(stage)) throw new UsageError('--stage must be partial, triage, consolidation, final or phase24');
        const sel = (flags.slice as string[] | undefined) ?? [];
        if (sel.length && stage !== 'partial') throw new UsageError('--slice is only valid with --stage partial');
        const tw = flags['through-wave'] as string | undefined;
        if (tw !== undefined && stage !== 'phase24') throw new UsageError('--through-wave is only valid with --stage phase24');
        if (tw !== undefined && !PHASE24_WAVES.includes(tw)) throw new UsageError(`--through-wave must be one of ${PHASE24_WAVES.join(', ')}`);
        const through = (tw ?? 'D') as Wave;
        const loc = locations(flags);
        const { report, fatal } = check(loc.root, loc.repo, stage, sel, through, hooks);
        for (const l of report.lines()) io.out(l);
        const fails = report.count('FAIL');
        io.out(
            `RESULT ${fails ? 'FAIL' : 'PASS'} stage=${stage}${stage === 'phase24' ? ' through=' + through : ''}${sel.length ? ' slices=' + [...sel].sort(cmp).join(',') : ''} fail=${fails} pending=${report.count('PENDING')} warn=${report.count('WARN')}${fatal ? ' (' + fatal + ')' : ''}`,
        );
        return fails ? 1 : 0;
    } catch (e) {
        if (e instanceof UsageError) {
            io.err(`check: ${e.message}`);
            return 2;
        }
        io.err(`check: crashed: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
        return 2;
    }
}

// ---------------------------------------------------------------------------
// Self-test: a temp fixture register and a temp git repo under os.tmpdir()
// ---------------------------------------------------------------------------

function sh(cwd: string, args: string[], hooks: string): string {
    return cp
        .execFileSync('git', ['-C', cwd, '-c', `core.hooksPath=${hooks}`, '-c', 'commit.gpgsign=false', '-c', 'user.name=fixture', '-c', 'user.email=fixture@invalid', '-c', 'core.autocrlf=false', ...args], {
            stdio: ['pipe', 'pipe', 'pipe'],
            windowsHide: true,
        })
        .toString('utf8')
        .trim();
}

function put(dir: string, rel: string, content: string): void {
    const abs = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
}

function putJson(dir: string, rel: string, data: unknown): void {
    put(dir, rel, toJson(data));
}

function getJson(dir: string, rel: string): any {
    return JSON.parse(fs.readFileSync(path.join(dir, ...rel.split('/')), 'utf8'));
}

interface Fixture {
    tmp: string;
    repo: string;
    root: string;
    base: string;
    head: string;
    side: string;
}

function card(id: string, decided = false): any {
    return {
        id,
        title: `fixture card ${id}`,
        area: 'SRC',
        capital: !decided,
        status: decided ? 'decided' : 'open',
        options: [
            { id: 'keep', name: 'keep current behavior', behavior_impact: 'none', risk: 'the defect stays reachable' },
            { id: 'change', name: 'change behavior', behavior_impact: 'behavior changes', risk: 'regression risk' },
        ],
        keep_current_option_id: 'keep',
        recommendation: 'decide in the owning phase',
        default: 'keep current behavior until decided',
        behavior_impact: 'depends on the option',
        findings: [],
        decided: decided ? { date: '2026-11-06', ruling: 'change' } : null,
        needed_by: 'Phase 24',
    };
}

function finding(id: string, extra: Record<string, unknown>, sha: string): any {
    const slice = findingSlice(id)!;
    return {
        id,
        title: `fixture finding ${id}`,
        kind: 'finding',
        area: 'src',
        slice,
        severity: 'S2',
        capital_impact: 'none',
        classes: ['C01'],
        files: ['src/a.ts'],
        evidence: [{ type: 'code', ref: `src/a.ts:1@${sha}`, note: 'fixture' }],
        sibling_sites_checked: 'src/b.ts searched; no sibling',
        status: 'candidate',
        origin: 'independent',
        rc: [],
        research_suggested_severity: null,
        severity_rationale: '',
        duplicate_of: null,
        related: [],
        tags: [],
        escalation_ref: null,
        od_ref: null,
        recommendation: 'fixture recommendation',
        reported_by: ['claude'],
        found_date: '2026-11-06',
        audited_sha: sha,
        ...extra,
    };
}

function esc(id: string, items: string[], resolved: string[], extra: Record<string, unknown> = {}): any {
    return {
        id,
        date: '2026-11-06',
        tier: 'area-batch',
        items,
        resolved_items: resolved,
        summary: `fixture escalation ${id}`,
        presented_at: 'fixture session',
        operator_response: null,
        acknowledgement_evidence: 'fixture: acknowledged in the fixture session',
        ruling: 'none',
        phase_continued: true,
        ...extra,
    };
}

function buildFixture(): Fixture {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-check-selftest-'));
    const repo = path.join(tmp, 'repo');
    const hooks = path.join(tmp, 'nohooks');
    fs.mkdirSync(hooks, { recursive: true });
    fs.mkdirSync(repo, { recursive: true });
    sh(repo, ['init', '-q', '-b', 'main'], hooks);
    const files: Record<string, string> = {
        'package.json': '{"name":"fixture"}\n',
        'src/a.ts': 'export const a = 1;\n',
        'src/b.ts': 'export const b = 2;\n',
        'src/sub/c.ts': 'export const c = 3;\n',
        'dashboard/d.tsx': 'export const d = 4;\n',
        'test/unit/u.test.ts': 'export const u = 5;\n',
        'test/helpers/h.ts': 'export const h = 6;\n',
        'scripts/s.ts': 'export const s = 7;\n',
        'contracts/K.sol': '// fixture\n',
        'docs/x.md': '# fixture\n',
    };
    for (const [rel, content] of Object.entries(files)) put(repo, rel, content);
    sh(repo, ['add', '-A'], hooks);
    sh(repo, ['commit', '-q', '-m', 'base'], hooks);
    const base = sh(repo, ['rev-parse', 'HEAD'], hooks);
    put(repo, 'src/b.ts', 'export const b = 20;\n');
    put(repo, 'src/sub/n.ts', 'export const n = 8;\n');
    sh(repo, ['add', '-A'], hooks);
    sh(repo, ['commit', '-q', '-m', 'change b, add n'], hooks);
    const head = sh(repo, ['rev-parse', 'HEAD'], hooks);
    sh(repo, ['switch', '-q', '-c', 'side'], hooks);
    put(repo, 'orphan/x.ts', 'export const x = 9;\n');
    sh(repo, ['add', '-A'], hooks);
    sh(repo, ['commit', '-q', '-m', 'orphan'], hooks);
    const side = sh(repo, ['rev-parse', 'HEAD'], hooks);
    sh(repo, ['switch', '-q', 'main'], hooks);

    const root = path.join(tmp, 'register');
    putJson(root, 'BASE.json', { audit_base_sha: base, recorded_at: 'fixture', rule: 'fixture' });
    putJson(root, 'classes.json', { areas: [...AREAS], classes: CLASS_IDS.map((id) => ({ id, name: `class ${id}` })) });
    putJson(root, 'scope.json', { out_of_scope: [{ prefix: 'docs/', reason: 'fixture prose' }] });
    const mk = (slice: string, area: string | null, caps: [boolean, boolean, boolean, boolean], include: string[], anchors: string[], rc: number[], ods: string[], exclude: string[] = []) => ({
        slice,
        id_prefix: `AUD-${slice}`,
        area,
        capabilities: { ledger: caps[0], sweep: caps[1], thresholds: caps[2], findings_only: caps[3] },
        include,
        exclude,
        anchors,
        files_at_base: [] as string[],
        count_at_base: 0,
        owned_rc: rc,
        owned_section_c: [],
        owned_od_cards: ods,
        plan: '22-04',
    });
    const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
    const slices: any[] = [
        mk('SRC', 'src', [true, true, true, false], ['src/a.ts', 'src/sub/'], ['src/a.ts'], range(1, 14), ['OD-6', 'OD-9', 'OD-10', 'OD-11', 'OD-14']),
        mk('SRCB', 'src', [true, true, false, false], ['src/b.ts'], ['src/b.ts'], range(15, 27), ['OD-15', 'OD-16', 'OD-17', 'OD-18', 'OD-25']),
        mk('DASH', 'dashboard', [true, true, false, false], ['dashboard/'], ['dashboard/d.tsx'], [], []),
        mk('TESTU', 'test', [true, true, false, false], ['test/unit/'], ['test/unit/u.test.ts'], [], []),
        mk('TESTI', 'test', [true, true, false, false], ['test/'], ['test/helpers/h.ts'], [], [], ['test/unit/']),
        mk('SCRIPTS', 'scripts', [true, true, false, false], ['scripts/'], ['scripts/s.ts'], [], []),
        mk('CONTRACTS', 'contracts', [true, true, false, false], ['contracts/'], ['contracts/K.sol'], [], []),
        mk('ROOT', 'root', [true, false, false, false], ['package.json'], ['package.json'], [], []),
        mk('RAIL', null, [false, false, false, true], [], [], [28], ['OD-21']),
    ];
    for (const s of slices)
        if (s.capabilities.ledger) {
            s.files_at_base = enumerateSlice(base, s, { repo });
            s.count_at_base = s.files_at_base.length;
        }
    putJson(root, 'slices.json', slices);

    // Findings: one per RC (RC-10 resolves an rc: alias), plus escalation, secret,
    // duplicate and key-alias cases.
    const F: any[] = [];
    for (let n = 1; n <= 28; n++) {
        const rc = `RC-${String(n).padStart(2, '0')}`;
        F.push(finding(`AUD-SRC-${String(n).padStart(3, '0')}`, { rc: [rc], origin: 'research-candidate', research_suggested_severity: 'S2' }, base));
    }
    F[0].severity_rationale = 'merged duplicate AUD-SRCB-001 into this entry';
    F[0].reported_by = ['claude', 'second-model'];
    F[1].od_ref = 'OD-6';
    F[9].escalation_ref = 'ESC-SRC-01';
    F.push(finding('AUD-SRC-029', { severity: 'S1', capital_impact: 'STRAND', escalation_ref: 'ESC-SRC-02' }, base));
    F.push(finding('AUD-SRC-030', { severity: 'S2', tags: ['secret'], secret_class: 'non-public', classes: ['C17'], escalation_ref: 'ESC-SRC-03' }, base));
    F.push(finding('AUD-SRC-031', { severity: 'S4', tags: ['secret'], secret_class: 'known-public', classes: ['C17'] }, base));
    F.push(finding('AUD-SRCB-001', { duplicate_of: 'AUD-SRC-001', files: ['src/b.ts'], reported_by: ['second-model'] }, base));
    F.push(finding('AUD-SRCB-002', { pre_phase_key: 'fixture-key', escalation_ref: 'ESC-PRE-01', files: ['src/b.ts'] }, base));
    F.push(finding('AUD-RAIL-001', { area: 'test', severity: 'S1', capital_impact: 'EXPOSURE', tags: ['rail'], classes: ['C18'], files: ['test/helpers/h.ts'], escalation_ref: 'ESC-RAIL-01' }, base));
    // Phase 23 triage (D-21): the corrected fixture is fully triaged so it passes
    // stage triage as well. Population = non-duplicate RC or S0/S1 entries:
    // AUD-SRC-001..027 confirmed (one shared-cause file named for AUD-SRC-001),
    // AUD-SRC-028 (RC-28, S2) closed NOT-A-BUG with evidence (the NAC-10 path),
    // AUD-SRC-029 (S1) confirmed in its own file and acknowledged by the
    // operator, and AUD-RAIL-001 (S1) fixed by a rail test with its marker.
    const popIds: string[] = [];
    const popSev: Record<string, string> = {};
    const tuples: any[] = [];
    for (const d of F) {
        if (d.duplicate_of || !(d.rc.length || d.severity === 'S0' || d.severity === 'S1')) continue;
        popIds.push(d.id);
        popSev[d.id] = d.severity;
        if (d.id === 'AUD-RAIL-001') {
            d.status = 'fixed';
            d.triage = { outcome: 'fixed', phase: '23', note: 'fixture: the rail closes it', proof: 'fixture RED proof row 1', rail_test: FIXTURE_RAIL_TEST };
        } else if (d.id === 'AUD-SRC-028') {
            d.status = 'NOT-A-BUG';
            d.triage = { outcome: 'NOT-A-BUG', phase: '23', note: 'fixture: the guard exists', evidence: [{ type: 'code', ref: `src/a.ts:1@${base}`, note: 'fixture: the value is guarded' }] };
        } else {
            const own = d.id === 'AUD-SRC-029';
            d.status = 'confirmed';
            d.triage = { outcome: 'confirmed', phase: '23', note: 'fixture: reproduced on the real path', test_id: own ? 'AUD-SRC-029' : 'AUD-SRC-001' };
            tuples.push({ finding: d.id, file: `test/realpath/triage/${own ? 'AUD-SRC-029' : 'AUD-SRC-001'}.test.ts`, title: 'fixture case', claim: 'fixture-claim', expected: 1, actual: 2 });
        }
    }
    popIds.sort(cmp);
    putJson(root, POPULATION_REL, { frozen_at_sha: base, count: popIds.length, ids: popIds, severity_at_freeze: popSev });
    putJson(root, EVIDENCE_REL, { tuples, passed_tests: [FIXTURE_RAIL_TEST] });
    putJson(root, 'reviews/TRIAGE-REVIEW-01.json', review('TRIAGE-REVIEW-01', ['AUD-SRC-029'], {}));
    putJson(root, UFV_REL, {
        description: 'fixture unrun fork verifications',
        registered_by_plan: '22-29',
        entries: [
            { id: 'UFV-01', owner_phase: 25, why_unrun: 'fixture' },
            { id: 'UFV-02', owner_phase: 26, why_unrun: 'fixture: owned by another phase' },
            { id: 'UFV-03', owner_phase: 24, why_unrun: 'fixture: owned by Phase 24 (24-SPEC R8)' },
        ],
    });
    for (const d of F) putJson(root, `findings/${d.id}.json`, d);

    putJson(root, 'escalations/ESC-SRC-01.json', esc('ESC-SRC-01', ['rc:RC-10'], ['AUD-SRC-010'], { tier: 'pre-phase' }));
    putJson(root, 'escalations/ESC-SRC-02.json', esc('ESC-SRC-02', ['AUD-SRC-029'], []));
    putJson(root, 'escalations/ESC-SRC-03.json', esc('ESC-SRC-03', ['AUD-SRC-030'], [], { tier: 'immediate', operator_response: 'fixture operator words' }));
    putJson(root, 'escalations/ESC-RAIL-01.json', esc('ESC-RAIL-01', ['AUD-RAIL-001'], [], { tier: 'immediate' }));
    putJson(root, 'escalations/ESC-PRE-01.json', esc('ESC-PRE-01', ['key:SRCB:fixture-key'], ['AUD-SRCB-002'], { tier: 'pre-phase' }));
    putJson(root, 'escalations/ESC-PRE-02.json', esc('ESC-PRE-02', ['input:scan.json#0'], [], { tier: 'immediate', resolution: { status: 'closed', outcome: 'fixture-closed' } }));
    putJson(root, 'inputs/scan.json', { hits: [{ rule_id: 'fixture' }] });
    putJson(root, 'inputs/history-scan.json', { tool: 'fixture', version: '0', hits: [] });
    putJson(root, 'census/signing-sites.json', { sites: [], total_tx_signing: 0, total_message_signing: 0, by_lock_status: {}, method: 'fixture' });
    putJson(root, 'process-notes/PN-001.json', { id: 'PN-001', date: '2026-11-06', description: 'fixture note', evidence: 'fixture' });

    for (const id of REQUIRED_CARDS) putJson(root, `decisions/${id}.json`, card(id, id === 'OD-21'));
    putJson(root, 'decisions/OD-26.json', card('OD-26'));
    putJson(root, 'decisions/proposed/SRC-01.json', { ...card('SRC-01'), assigned_id: 'OD-26' });

    // Ledgers: every enumerated file, "none" when no finding.
    const row = (p: string, extra: Record<string, unknown> = {}) => ({ path: p, audited_sha: base, findings: 'none', ...extra });
    const ql = { claims: 'fixture', mocks_mechanism: 'no', mocked_dependencies: [], mocked_mechanism_detail: '', hollow_assertions: 'no', can_reach_real_state: 'no', notes: '' };
    putJson(root, 'ledger/SRC.json', [row('src/a.ts', { findings: ['AUD-SRC-001'] }), row('src/sub/c.ts'), { path: 'src/sub/n.ts', audited_sha: head, findings: 'none' }]);
    putJson(root, 'ledger/SRCB.json', [row('src/b.ts', { re_audit: [{ from_sha: base, to_sha: head, findings: 'none', note: 'fixture re-audit of the diff' }] })]);
    putJson(root, 'ledger/DASH.json', [row('dashboard/d.tsx')]);
    putJson(root, 'ledger/TESTU.json', [row('test/unit/u.test.ts', { quality_label: ql })]);
    putJson(root, 'ledger/TESTI.json', [row('test/helpers/h.ts')]);
    putJson(root, 'ledger/SCRIPTS.json', [row('scripts/s.ts')]);
    putJson(root, 'ledger/CONTRACTS.json', [row('contracts/K.sol')]);
    putJson(root, 'ledger/ROOT.json', [row('package.json')]);

    // Sweep files: 20 cells each; a finding appears in each cell of its classes.
    for (const s of slices.filter((x: any) => x.capabilities.sweep)) {
        const cells: Record<string, unknown> = {};
        for (const k of CLASS_IDS) {
            const ids = F.filter((d) => !d.duplicate_of && d.area === s.area && d.classes.includes(k) && (s.area !== 'src' || d.slice === s.slice)).map((d) => d.id).sort(cmp);
            cells[k] = { result: ids.length ? ids : 'checked, none', search: `fixture search ${k}` };
        }
        if (s.slice === 'TESTU') for (const k of CLASS_IDS) cells[k] = { result: 'checked, none', search: `fixture search ${k}` };
        putJson(root, `sweep/${s.slice}.json`, { slice: s.slice, area: s.area, audited_sha: base, cells });
    }
    const th: Record<string, unknown> = {};
    for (const k of AC37_FIELDS) th[k] = 'fixture';
    Object.assign(th, { id: 'TH-SRC-01', definition_sites: ['src/a.ts:1'], flags: [], recommendation: null, od_ref: null, env_key: null, hardcoded: true });
    putJson(root, 'thresholds/SRC.json', [th]);
    // Triage test files live in the fixture repo's working tree, untracked, so
    // the git-based ledger and universe checks never see them.
    for (const [rel, content] of Object.entries(fixtureTestFiles())) put(repo, rel, content);
    // Phase 24 ruling record (plan 24-01): the ruling sources, also untracked, and the map.
    const ctx = fixtureRulingSource();
    put(repo, FIXTURE_CTX, ctx);
    put(repo, FIXTURE_CTX_CRLF, ctx.replace(/\n/g, '\r\n'));
    put(repo, FIXTURE_CTX_EDITED, ctx.replace('The fixture ruling for OD-17.', 'The fixture ruling for OD-17, edited after it was recorded.'));
    put(repo, FIXTURE_CTX_DUP, ctx.replace('- **Plan shape', '- **D-02 (OD-17): a second D-02 paragraph.\n- **Plan shape'));
    putJson(root, PHASE24_RULING_MAP_REL, { source: 'fixture card mapping', cards: { 'OD-17': ['D-02'] } });
    return { tmp, repo, root, base, head, side };
}

const FIXTURE_CTX = 'docs/fixture-24-CONTEXT.md';
const FIXTURE_CTX_CRLF = 'docs/fixture-24-CONTEXT-crlf.md';
const FIXTURE_CTX_EDITED = 'docs/fixture-24-CONTEXT-edited.md';
const FIXTURE_CTX_DUP = 'docs/fixture-24-CONTEXT-dup.md';

/** A CONTEXT.md in the shape of 24-CONTEXT.md: card rulings, a ruling naming no card, a sub-bullet and a non-ruling bold bullet. */
function fixtureRulingSource(): string {
    return [
        '# Fixture context',
        '',
        '<decisions>',
        '## Implementation Decisions',
        '',
        '### Wave A',
        '',
        '- **D-02 (OD-17): priority lane.** The fixture ruling for OD-17.',
        '  - a sub-bullet that stays part of D-02',
        '- **D-03 (OD-45): escalate in flight.** The fixture ruling for OD-45.',
        '- **D-57 (operator, 2026-11-13; names no card): takeover.** The fixture amendment of D-02.',
        '- **Plan shape (operator):** not a ruling.',
        '',
        '</decisions>',
        '',
    ].join('\n');
}

const FIXTURE_RAIL_TEST = 'fixture rails > denies the fixture reach';

/** One knownBug call line for a fixture test file (claim omitted when undefined). */
function kbCall(id: string, claim?: string): string {
    const c = claim === undefined ? '' : `claim: '${claim}', `;
    return `knownBug(ctx, '${id}', { ${c}correct: 1, observed: 2, actual: 2, expectedPlain: 'fixture expected', actualPlain: 'fixture actual' });`;
}

function kbFile(body: string[], imp = "import { knownBug } from '../harness/knownBug';"): string {
    return `${imp}\nit('fixture case', (ctx) => {\n${body.map((b) => '    ' + b).join('\n')}\n});\n`;
}

/** An operator review record (PROTOCOL.md "Phase 23 triage record"). */
function review(id: string, acknowledged: string[], rulings: Record<string, unknown>, extra: Record<string, unknown> = {}): any {
    return {
        id,
        date: '2026-11-11',
        summary: `fixture review ${id}`,
        presented_at: 'fixture session',
        operator_response: 'fixture operator words',
        operator_response_recorded_at: '2026-11-11T00:00:00Z',
        acknowledged,
        rulings,
        phase_continued: true,
        ...extra,
    };
}

function fixtureTestFiles(): Record<string, string> {
    const shared: string[] = [];
    for (let n = 1; n <= 27; n++) shared.push(kbCall(`AUD-SRC-${String(n).padStart(3, '0')}`, 'fixture-claim'));
    return {
        [KNOWN_BUG_DECL_FILE]: 'export function knownBug(ctx: unknown, id: string, spec: unknown): void {\n    void ctx;\n    void id;\n    void spec;\n}\n',
        'test/realpath/triage/AUD-SRC-001.test.ts': kbFile(shared),
        'test/realpath/triage/AUD-SRC-029.test.ts': kbFile([kbCall('AUD-SRC-029', 'fixture-claim')]),
        'test/unit/rail.test.ts': `// closes-finding: AUD-RAIL-001 (fixture rail test)\nit('denies the fixture reach', () => {});\n`,
    };
}

function cloneRoot(fx: Fixture, name: string): string {
    const dest = path.join(fx.tmp, `case-${name}`);
    fs.cpSync(fx.root, dest, { recursive: true });
    return dest;
}

interface Res {
    code: number;
    lines: string[];
}

function runCheckIn(root: string, repo: string, stage: Stage, extra: string[] = []): Res {
    const io = captureIo();
    const code = run(['--stage', stage, '--root', root, '--repo', repo, ...extra], io);
    return { code, lines: [...io.lines, ...io.errLines] };
}

function runSlicesIn(root: string, repo: string, args: string[]): Res {
    const io = captureIo();
    const code = runSliceFiles([...args, '--root', root, '--repo', repo], io);
    return { code, lines: [...io.lines, ...io.errLines] };
}

const hasFail = (r: Res, s: string) => r.code === 1 && r.lines.some((l) => l.startsWith('FAIL ') && l.includes(s));
const hasPending = (r: Res, s: string) => r.code === 0 && r.lines.some((l) => l.startsWith('PENDING ') && l.includes(s)) && !r.lines.some((l) => l.startsWith('FAIL '));
const passes = (r: Res) => r.code === 0 && !r.lines.some((l) => l.startsWith('FAIL '));
const errHas = (r: Res, s: string) => r.code === 1 && r.lines.some((l) => l.includes(s));
const firstFail = (r: Res, s: string) => r.lines.find((l) => l.includes(s)) ?? r.lines.find((l) => l.startsWith('FAIL ')) ?? `exit ${r.code}`;

function selfTest(io: Io): number {
    const fx = buildFixture();
    const results: { name: string; ok: boolean; detail: string }[] = [];
    const record = (name: string, ok: boolean, detail: string) => results.push({ name, ok, detail });
    try {
        const { repo } = fx;
        const mutate = (name: string, fn: (root: string) => void): string => {
            const root = cloneRoot(fx, name);
            fn(root);
            return root;
        };
        const edit = (root: string, rel: string, fn: (d: any) => void) => {
            const d = getJson(root, rel);
            fn(d);
            putJson(root, rel, d);
        };

        // 1. missing sibling_sites_checked
        {
            const root = mutate('01', (r) => edit(r, 'findings/AUD-SRC-002.json', (d) => delete d.sibling_sites_checked));
            const res = runCheckIn(root, repo, 'partial');
            record('01 missing sibling_sites_checked fails', hasFail(res, 'missing required field sibling_sites_checked'), firstFail(res, 'sibling_sites_checked'));
        }
        // 2. duplicate id
        {
            const root = mutate('02', (r) => putJson(r, 'findings/AUD-SRC-099.json', getJson(r, 'findings/AUD-SRC-003.json')));
            const res = runCheckIn(root, repo, 'partial');
            record('02 duplicate id fails', hasFail(res, 'duplicate id AUD-SRC-003'), firstFail(res, 'duplicate id'));
        }
        // 3. evidence ref into a SUMMARY doc (NAC-09)
        {
            const root = mutate('03', (r) =>
                edit(r, 'findings/AUD-SRC-005.json', (d) => d.evidence.push({ type: 'command', ref: 'cat .planning/phases/21-x/21-03-SUMMARY.md', note: 'anchoring' })),
            );
            const res = runCheckIn(root, repo, 'partial');
            record('03 evidence citing a SUMMARY doc fails (NAC-09)', hasFail(res, 'NAC-09'), firstFail(res, 'NAC-09'));
        }
        // 4. RC entry closed as NOT-A-BUG with no Phase 23 triage record (NAC-10), and severity lowered without rationale
        {
            const root = mutate('04', (r) => {
                edit(r, 'findings/AUD-SRC-004.json', (d) => {
                    d.status = 'NOT-A-BUG';
                    delete d.triage;
                });
                edit(r, 'findings/AUD-SRC-006.json', (d) => {
                    d.research_suggested_severity = 'S1';
                    d.severity = 'S3';
                });
            });
            const res = runCheckIn(root, repo, 'partial');
            record(
                '04 RC entry NOT-A-BUG with no Phase 23 triage record / severity lowered without rationale fails (NAC-10)',
                hasFail(res, 'NAC-10: research candidate RC-04 may be closed as NOT-A-BUG only with a Phase 23 triage record') && hasFail(res, 'NAC-10: severity S3 is below'),
                firstFail(res, 'NAC-10'),
            );
        }
        // 5. card with one option (NAC-12)
        {
            const root = mutate('05', (r) => edit(r, 'decisions/OD-9.json', (d) => (d.options = d.options.slice(0, 1))));
            const res = runCheckIn(root, repo, 'partial');
            record('05 card with one option fails (NAC-12)', hasFail(res, 'NAC-12: a card must list at least 2 options'), firstFail(res, 'NAC-12'));
        }
        // 6. S1 finding without escalation_ref: PENDING at partial, FAIL at consolidation
        {
            const root = mutate('06', (r) => putJson(r, 'findings/AUD-SRC-042.json', finding('AUD-SRC-042', { severity: 'S1', classes: [] }, fx.base)));
            const p = runCheckIn(root, repo, 'partial');
            const c = runCheckIn(root, repo, 'consolidation');
            record(
                '06 S1 without escalation_ref: PENDING at partial, FAIL at consolidation',
                hasPending(p, 'escalation required (S1') && hasFail(c, 'escalation required (S1'),
                `${firstFail(p, 'escalation required')} | ${firstFail(c, 'escalation required')}`,
            );
        }
        // 7. non-public secret without escalation fails; known-public passes
        {
            const np = mutate('07a', (r) => putJson(r, 'findings/AUD-SRC-040.json', finding('AUD-SRC-040', { tags: ['secret'], secret_class: 'non-public', classes: [] }, fx.base)));
            const kp = mutate('07b', (r) => putJson(r, 'findings/AUD-SRC-041.json', finding('AUD-SRC-041', { severity: 'S4', tags: ['secret'], secret_class: 'known-public', classes: [] }, fx.base)));
            const a = runCheckIn(np, repo, 'consolidation');
            const b = runCheckIn(kp, repo, 'consolidation');
            record(
                '07 non-public secret without escalation fails; known-public without escalation passes',
                hasFail(a, 'escalation required (non-public secret') && passes(b),
                `${firstFail(a, 'non-public')} | known-public exit ${b.code}`,
            );
        }
        // 8. rc:RC-10 alias unresolved fails at consolidation; resolved passes (the corrected fixture)
        {
            const root = mutate('08', (r) => {
                edit(r, 'findings/AUD-SRC-010.json', (d) => (d.escalation_ref = null));
                edit(r, 'escalations/ESC-SRC-01.json', (d) => (d.resolved_items = []));
            });
            const c = runCheckIn(root, repo, 'consolidation');
            const ok = runCheckIn(fx.root, repo, 'consolidation');
            record('08 unresolved rc:RC-10 alias fails at consolidation; resolved record passes', hasFail(c, 'alias rc:RC-10 is not yet resolved') && passes(ok), firstFail(c, 'rc:RC-10'));
        }
        // 9. sweep slice missing a cell fails; findings-only slice with no sweep/ledger passes
        {
            const root = mutate('09', (r) => edit(r, 'sweep/SRCB.json', (d) => delete d.cells.C05));
            const c = runCheckIn(root, repo, 'consolidation');
            const ok = runCheckIn(fx.root, repo, 'consolidation');
            const railClean = !ok.lines.some((l) => l.includes('RAIL') && l.startsWith('FAIL'));
            record('09 sweep slice missing cell C05 fails; findings-only RAIL with no sweep/ledger passes', hasFail(c, 'missing sweep cell C05') && passes(ok) && railClean, firstFail(c, 'C05'));
        }
        // 10. zero-file include, missing anchor, '*' and '{' entries
        {
            const z = mutate('10a', (r) => edit(r, 'slices.json', (d) => (d.find((s: any) => s.slice === 'DASH').include = ['dashboard/none/'])));
            const a = mutate('10b', (r) => edit(r, 'slices.json', (d) => d.find((s: any) => s.slice === 'SRC').anchors.push('src/missing.ts')));
            const g = mutate('10c', (r) => edit(r, 'slices.json', (d) => (d.find((s: any) => s.slice === 'SRC').include = ['src/*.ts'])));
            const b = mutate('10d', (r) => edit(r, 'slices.json', (d) => (d.find((s: any) => s.slice === 'SRC').include = ['src/{a,b}.ts'])));
            const rz = runSlicesIn(z, repo, ['--slice', 'DASH']);
            const ra = runSlicesIn(a, repo, ['--slice', 'SRC']);
            const rg = runSlicesIn(g, repo, ['--slice', 'SRC']);
            const rb = runSlicesIn(b, repo, ['--slice', 'SRC']);
            const cg = runCheckIn(g, repo, 'partial');
            record(
                '10 zero-file selection, missing anchor, and * / { entries are rejected',
                errHas(rz, 'selects zero files') && errHas(ra, 'missing anchor src/missing.ts') && errHas(rg, 'glob or brace') && errHas(rb, 'glob or brace') && hasFail(cg, 'glob or brace'),
                `${rz.code}/${ra.code}/${rg.code}/${rb.code}/${cg.code}`,
            );
        }
        // 11. unassigned and multiply-assigned tracked files fail the universe check
        {
            const u = runSlicesIn(fx.root, repo, ['--universe', '--sha', fx.side]);
            const mroot = mutate('11', (r) => edit(r, 'slices.json', (d) => d.find((s: any) => s.slice === 'SRCB').include.push('src/a.ts')));
            const m = runSlicesIn(mroot, repo, ['--universe']);
            const mc = runCheckIn(mroot, repo, 'consolidation');
            record(
                '11 unassigned and multiply-assigned files fail the universe check',
                errHas(u, 'UNASSIGNED orphan/x.ts') && errHas(m, 'MULTIPLY-ASSIGNED src/a.ts') && hasFail(mc, 'src/a.ts (tracked at audit_base_sha) is multiply assigned'),
                `${u.code}/${m.code}/${mc.code}`,
            );
        }
        // 12. od_ref to a missing card; duplicate carrying a different escalation_ref
        {
            const o = mutate('12a', (r) => edit(r, 'findings/AUD-SRC-003.json', (d) => (d.od_ref = 'OD-99')));
            const d2 = mutate('12b', (r) => edit(r, 'findings/AUD-SRCB-001.json', (d) => (d.escalation_ref = 'ESC-SRC-02')));
            const ro = runCheckIn(o, repo, 'consolidation');
            const rd = runCheckIn(d2, repo, 'consolidation');
            record(
                '12 od_ref to a missing card and a duplicate with a different escalation_ref fail',
                hasFail(ro, 'od_ref OD-99 names no decision card') && hasFail(rd, 'a duplicate may keep an escalation_ref only if it equals the canonical one'),
                `${firstFail(ro, 'OD-99')} | ${firstFail(rd, 'duplicate may keep')}`,
            );
        }
        // 13. operator_response null without acknowledgement_evidence
        {
            const root = mutate('13', (r) => edit(r, 'escalations/ESC-RAIL-01.json', (d) => delete d.acknowledgement_evidence));
            const res = runCheckIn(root, repo, 'partial');
            record('13 null operator_response without acknowledgement_evidence fails', hasFail(res, 'acknowledgement_evidence must name where the operator was told'), firstFail(res, 'acknowledgement_evidence'));
        }
        // 14. snapshot reproduces exactly the enumerated list (and refuses a non-empty folder)
        {
            const out = path.join(fx.tmp, 'snap');
            const s = runSlicesIn(fx.root, repo, ['--snapshot', 'SRC,TESTI', '--out', out]);
            const cfg = getJson(fx.root, 'slices.json');
            const want = [...new Set(['SRC', 'TESTI'].flatMap((n) => enumerateSlice(fx.base, cfg.find((x: any) => x.slice === n), { repo })))].sort(cmp);
            const walk = (dir: string, b = dir): string[] =>
                fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), b) : [path.relative(b, path.join(dir, e.name)).split(path.sep).join('/')]));
            const got = fs.existsSync(out) ? walk(out).sort(cmp) : [];
            const again = runSlicesIn(fx.root, repo, ['--snapshot', 'SRC', '--out', out]);
            record(
                '14 --snapshot reproduces exactly the enumerated list; a non-empty folder is refused',
                s.code === 0 && got.join('\n') === want.join('\n') && want.length === 3 && errHas(again, 'is not empty'),
                `snapshot exit ${s.code}, ${got.length} files (want ${want.length}: ${want.join(', ')})`,
            );
        }
        // 15. final: a ledger row whose file changed after audited_sha needs a re_audit entry
        {
            const root = mutate('15', (r) => edit(r, 'ledger/SRCB.json', (d) => delete d[0].re_audit));
            const c = runCheckIn(root, repo, 'consolidation');
            const f = runCheckIn(root, repo, 'final');
            record('15 changed file without re_audit passes consolidation and fails final (AC-32)', passes(c) && hasFail(f, 'a re_audit entry must end at its last-change SHA'), firstFail(f, 're_audit'));
        }
        // 16. keep-current option without a stated risk, and a decided card other than OD-1/2/7/21 (NAC-12)
        {
            const root = mutate('16', (r) => {
                edit(r, 'decisions/OD-10.json', (d) => (d.options[0].risk = ''));
                edit(r, 'decisions/OD-11.json', (d) => {
                    d.status = 'decided';
                    d.decided = { date: '2026-11-06', ruling: 'change' };
                });
            });
            const res = runCheckIn(root, repo, 'partial');
            record(
                '16 keep-current option without risk and a non-allowed decided card fail (NAC-12)',
                hasFail(res, 'NAC-12: the keep-current option must state its risk') && hasFail(res, 'NAC-12: only OD-1, OD-2, OD-7, OD-21 may be decided'),
                firstFail(res, 'NAC-12'),
            );
        }
        // ---- Phase 23 triage rules (D-21) ----
        // Writes test files into the fixture repo's working tree for one case and
        // removes them afterwards, so no case sees another's files.
        const withFiles = <T>(files: Record<string, string>, fn: () => T): T => {
            for (const rel of Object.keys(files)) if (fs.existsSync(path.join(repo, ...rel.split('/')))) throw new Error(`self-test: ${rel} already exists in the fixture repo`);
            try {
                for (const [rel, content] of Object.entries(files)) put(repo, rel, content);
                return fn();
            } finally {
                for (const rel of Object.keys(files)) fs.rmSync(path.join(repo, ...rel.split('/')), { force: true });
            }
        };
        const hasLine = (r: Res, file: string, s: string) => r.code === 1 && r.lines.some((l) => l.startsWith(`FAIL ${file} `) && l.includes(s));
        // A register where AUD-SRCB-002 (S2, outside the population) is recorded confirmed.
        const confirmedRoot = (name: string) =>
            mutate(name, (r) =>
                edit(r, 'findings/AUD-SRCB-002.json', (d) => {
                    d.status = 'confirmed';
                    d.triage = { outcome: 'confirmed', phase: '23', note: 'fixture', test_id: 'AUD-SRCB-002' };
                }),
            );
        const NOCALL = 'AUD-SRCB-002: outcome confirmed needs a knownBug call carrying AUD-SRCB-002';
        const OUTSIDE = 'knownBug(AUD-SRCB-002) is outside the evidence zone';
        const HARNESS = 'test/realpath/harnessCapture.test.ts';
        const HARNESS_IMPORT = "import { knownBug } from './harness/knownBug';";
        // 17. confirmed needs a knownBug call carrying its own ID in the evidence zone
        {
            const root = confirmedRoot('17');
            const no = runCheckIn(root, repo, 'partial');
            const yes = withFiles({ 'test/realpath/triage/AUD-SRCB-002.test.ts': kbFile([kbCall('AUD-SRCB-002', 'fixture-claim')]) }, () => runCheckIn(root, repo, 'partial'));
            record('17 confirmed outcome with no knownBug call carrying its ID fails; with the call it passes (D-21)', hasFail(no, NOCALL) && passes(yes), `${firstFail(no, NOCALL)} | with call exit ${yes.code} ${firstFail(yes, 'FAIL')}`);
        }
        // 18. stage triage never runs the consolidation or HEAD-universe check
        {
            const root = mutate('18', (r) => {
                edit(r, 'scope.json', (d) => (d.out_of_scope = []));
                fs.rmSync(path.join(r, 'decisions', 'OD-25.json'));
            });
            const t = runCheckIn(root, repo, 'triage');
            const c = runCheckIn(root, repo, 'consolidation');
            const f = runCheckIn(root, repo, 'final');
            record(
                '18 stage triage passes a tree with a tracked file outside the universe manifest and a missing required card (no consolidation or HEAD-universe check)',
                passes(t) && hasFail(c, 'docs/x.md (tracked at audit_base_sha) belongs to no slice') && hasFail(c, 'required decision card OD-25 is missing') && hasFail(f, 'docs/x.md (tracked at HEAD) belongs to no slice'),
                `triage exit ${t.code} ${firstFail(t, 'FAIL')} | consolidation exit ${c.code} | final exit ${f.code}`,
            );
        }
        // 19. the frozen population can never shrink
        {
            const sev = mutate('19a', (r) =>
                edit(r, 'findings/AUD-SRC-029.json', (d) => {
                    d.severity = 'S3';
                    d.status = 'candidate';
                    delete d.triage;
                }),
            );
            const gone = mutate('19b', (r) => fs.rmSync(path.join(r, 'findings', 'AUD-SRC-029.json')));
            const MSG = 'AUD-SRC-029 is in the Phase 23 triage population and has no triage record';
            const t = runCheckIn(sev, repo, 'triage');
            const p = runCheckIn(sev, repo, 'partial');
            const g = runCheckIn(gone, repo, 'triage');
            record(
                '19 a frozen ID changed to S3 is still required (FAIL at triage, PENDING at partial); a frozen ID whose finding file is gone fails',
                hasFail(t, MSG) && p.code === 0 && p.lines.some((l) => l.startsWith('PENDING ') && l.includes(MSG)) && hasFail(g, 'frozen triage population ID AUD-SRC-029 names no finding'),
                `${firstFail(t, MSG)} | partial exit ${p.code} | ${firstFail(g, 'frozen triage population')}`,
            );
        }
        // 20-30. knownBug location: only the evidence zone feeds a finding rule
        {
            const root = confirmedRoot('20');
            const res = withFiles({ [HARNESS]: kbFile([kbCall('AUD-SRCB-002', 'fixture-claim')], HARNESS_IMPORT) }, () => runCheckIn(root, repo, 'partial'));
            record('20 knownBug location: real ID at the harness path cannot satisfy confirmed', hasFail(res, NOCALL) && hasLine(res, HARNESS, OUTSIDE), `${firstFail(res, NOCALL)} | ${firstFail(res, OUTSIDE)}`);
        }
        {
            const files = { [HARNESS]: kbFile([kbCall(HARNESS_SELFTEST_ID, 'selftest-with-claim'), kbCall(HARNESS_SELFTEST_ID)], HARNESS_IMPORT) };
            const p = withFiles(files, () => runCheckIn(fx.root, repo, 'partial'));
            const t = withFiles(files, () => runCheckIn(fx.root, repo, 'triage'));
            const clean = (r: Res) => passes(r) && !r.lines.some((l) => l.includes(HARNESS));
            record('21 knownBug location: reserved ID at the harness path cannot orphan (with and without a claim)', clean(p) && clean(t), `partial exit ${p.code} ${firstFail(p, HARNESS)} | triage exit ${t.code} ${firstFail(t, HARNESS)}`);
        }
        {
            const MSG = 'the reserved self-test literal may not be used inside test/realpath/triage/';
            const a = withFiles({ 'test/realpath/triage/AUD-SRCB-002.test.ts': kbFile([kbCall(HARNESS_SELFTEST_ID, 'selftest-claim')]) }, () => runCheckIn(fx.root, repo, 'partial'));
            const b = withFiles({ 'test/realpath/triage/helpers/selftest.ts': kbFile([kbCall(HARNESS_SELFTEST_ID, 'selftest-claim')], "import { knownBug } from '../../harness/knownBug';") }, () =>
                runCheckIn(fx.root, repo, 'partial'),
            );
            record(
                '22 knownBug location: reserved ID inside the triage folder fails (zone file and helper)',
                hasLine(a, 'test/realpath/triage/AUD-SRCB-002.test.ts', MSG) && hasLine(b, 'test/realpath/triage/helpers/selftest.ts', MSG),
                `${firstFail(a, MSG)} | ${firstFail(b, MSG)}`,
            );
        }
        {
            const root = confirmedRoot('23');
            const a = withFiles({ 'test/realpath/triage/not-a-finding.test.ts': kbFile([kbCall('AUD-SRCB-002', 'fixture-claim')]) }, () => runCheckIn(root, repo, 'partial'));
            const b = withFiles({ 'test/realpath/triage/AUD-SRC-999.test.ts': kbFile([kbCall('AUD-SRCB-002', 'fixture-claim')]) }, () => runCheckIn(root, repo, 'partial'));
            record(
                '23 knownBug location: real ID in a triage file not named for a finding fails and does not satisfy confirmed',
                hasLine(a, 'test/realpath/triage/not-a-finding.test.ts', OUTSIDE) && hasFail(a, NOCALL) && hasLine(b, 'test/realpath/triage/AUD-SRC-999.test.ts', OUTSIDE) && hasFail(b, NOCALL),
                `${firstFail(a, OUTSIDE)} | ${firstFail(b, OUTSIDE)}`,
            );
        }
        {
            const root = confirmedRoot('24');
            const H = 'test/realpath/triage/fixtures/helper.ts';
            const res = withFiles({ [H]: kbFile([kbCall('AUD-SRCB-002', 'fixture-claim')], "import { knownBug } from '../../harness/knownBug';") }, () => runCheckIn(root, repo, 'partial'));
            record('24 knownBug location: real ID in a triage helper fails and does not satisfy confirmed', hasLine(res, H, OUTSIDE) && hasFail(res, NOCALL), firstFail(res, OUTSIDE));
        }
        {
            const root = confirmedRoot('25');
            const A = 'test/realpath/triageLookalike.test.ts';
            const B = 'test/realpath/triage-old/AUD-SRCB-002.test.ts';
            const a = withFiles({ [A]: kbFile([kbCall('AUD-SRCB-002', 'fixture-claim')], HARNESS_IMPORT) }, () => runCheckIn(root, repo, 'partial'));
            const b = withFiles({ [B]: kbFile([kbCall('AUD-SRCB-002', 'fixture-claim')]) }, () => runCheckIn(root, repo, 'partial'));
            record('25 knownBug location: lookalike folder is outside the zone (real ID fails, does not satisfy confirmed)', hasLine(a, A, OUTSIDE) && hasFail(a, NOCALL) && hasLine(b, B, OUTSIDE) && hasFail(b, NOCALL), `${firstFail(a, OUTSIDE)} | ${firstFail(b, OUTSIDE)}`);
        }
        {
            const root = confirmedRoot('26');
            const S = 'test/realpath/scenarios/AUD-SRCB-002.test.ts';
            const O = 'test/realpath/ordering/AUD-SRCB-002.test.ts';
            const s = withFiles({ [S]: kbFile([kbCall('AUD-SRCB-002', 'fixture-claim')]) }, () => runCheckIn(root, repo, 'partial'));
            const o = withFiles({ [O]: kbFile([kbCall('AUD-SRCB-002', 'fixture-claim')]) }, () => runCheckIn(root, repo, 'partial'));
            record('26 knownBug location: real ID in scenarios or ordering fails and does not satisfy confirmed', hasLine(s, S, OUTSIDE) && hasFail(s, NOCALL) && hasLine(o, O, OUTSIDE) && hasFail(o, NOCALL), `${firstFail(s, OUTSIDE)} | ${firstFail(o, OUTSIDE)}`);
        }
        {
            const root = confirmedRoot('27');
            const res = withFiles({ 'test/realpath/triage/nested/AUD-SRCB-002.test.ts': kbFile([kbCall('AUD-SRCB-002', 'fixture-claim')], "import { knownBug } from '../../harness/knownBug';") }, () =>
                runCheckIn(root, repo, 'partial'),
            );
            record('27 knownBug location: nested triage test named for a finding counts', passes(res) && !res.lines.some((l) => l.includes(NOCALL)), `exit ${res.code} ${firstFail(res, 'FAIL')}`);
        }
        {
            const root = confirmedRoot('28');
            const Z = 'test/realpath/triage/AUD-SRCB-002.test.ts';
            const USE = 'use of the name knownBug other than a direct call';
            const alias = withFiles({ [Z]: `import { knownBug as k } from '../harness/knownBug';\nit('x', (ctx) => {\n    k(ctx, 'AUD-SRCB-002', { claim: 'a', correct: 1, observed: 2, actual: 2, expectedPlain: 'e', actualPlain: 'a' });\n});\n` }, () =>
                runCheckIn(root, repo, 'partial'),
            );
            const value = withFiles({ [Z]: `import { knownBug } from '../harness/knownBug';\nconst k = knownBug;\nit('x', (ctx) => {\n    k(ctx, 'AUD-SRCB-002', { claim: 'a', correct: 1, observed: 2, actual: 2, expectedPlain: 'e', actualPlain: 'a' });\n});\n` }, () =>
                runCheckIn(root, repo, 'partial'),
            );
            const ns = withFiles({ [Z]: `import * as m from '../harness/knownBug';\nit('x', (ctx) => {\n    m.knownBug(ctx, 'AUD-SRCB-002', { claim: 'a', correct: 1, observed: 2, actual: 2, expectedPlain: 'e', actualPlain: 'a' });\n});\n` }, () =>
                runCheckIn(root, repo, 'partial'),
            );
            const reexp = withFiles({ 'test/realpath/harness/index.ts': `export { knownBug } from './knownBug';\n` }, () => runCheckIn(fx.root, repo, 'partial'));
            record(
                '28 knownBug location: an alias or namespace import fails (import as, const alias, import * as, re-export)',
                hasLine(alias, Z, USE) && hasFail(alias, NOCALL) && hasLine(value, Z, USE) && hasFail(value, NOCALL) && hasLine(ns, Z, 'namespace import of the knownBug module') && hasLine(ns, Z, USE) && hasFail(ns, NOCALL) &&
                    hasLine(reexp, 'test/realpath/harness/index.ts', 're-export of the knownBug module'),
                `${firstFail(alias, USE)} | ${firstFail(value, USE)} | ${firstFail(ns, 'namespace')} | ${firstFail(reexp, 're-export')}`,
            );
        }
        {
            const MSG = "knownBug's second argument must be a string literal";
            const Z = 'test/realpath/triage/AUD-SRCB-002.test.ts';
            const O = 'test/realpath/elsewhere.test.ts';
            const body = ["const id = 'AUD-SRCB-002';", "knownBug(ctx, id, { claim: 'a', correct: 1, observed: 2, actual: 2, expectedPlain: 'e', actualPlain: 'a' });"];
            const z = withFiles({ [Z]: kbFile(body) }, () => runCheckIn(fx.root, repo, 'partial'));
            const o = withFiles({ [O]: kbFile(body, HARNESS_IMPORT) }, () => runCheckIn(fx.root, repo, 'partial'));
            record('29 knownBug location: non-literal ID fails, inside and outside the zone', hasLine(z, Z, MSG) && hasLine(o, O, MSG), `${firstFail(z, MSG)} | ${firstFail(o, MSG)}`);
        }
        record('30 knownBug location: reserved ID is not a finding ID', !ID_RE.finding.test(HARNESS_SELFTEST_ID), `ID_RE.finding.test(${HARNESS_SELFTEST_ID}) = ${ID_RE.finding.test(HARNESS_SELFTEST_ID)}`);

        // ---- Task 2 rules ----
        const triEdit = (r: string, id: string, fn: (t: any, d: any) => void) => edit(r, `findings/${id}.json`, (d) => fn(d.triage, d));
        // 31. fixed needs the closes-finding marker, proof and rail_test
        {
            const noMarker = mutate('31a', (r) => triEdit(r, 'AUD-SRC-031', (_t, d) => {
                d.status = 'fixed';
                d.triage = { outcome: 'fixed', phase: '23', note: 'fixture', proof: 'fixture RED proof', rail_test: FIXTURE_RAIL_TEST };
            }));
            const noProof = mutate('31b', (r) => triEdit(r, 'AUD-RAIL-001', (t) => {
                delete t.proof;
                delete t.rail_test;
            }));
            const a = runCheckIn(noMarker, repo, 'partial');
            const b = runCheckIn(noProof, repo, 'partial');
            const lookalike = withFiles({ 'test/unit/other.test.ts': '// closes-finding: AUD-SRC-0310 (not this finding)\n' }, () => runCheckIn(noMarker, repo, 'partial'));
            const ok = withFiles({ 'test/unit/other.test.ts': '// closes-finding: AUD-SRC-031 (fixture rail test)\n' }, () => runCheckIn(noMarker, repo, 'partial'));
            const MSG = 'outcome fixed needs a marker line "closes-finding: AUD-SRC-031"';
            record(
                '31 fixed without a closes-finding marker, proof or rail_test fails; a marker for a longer ID does not count; the exact marker passes',
                hasFail(a, MSG) && hasFail(b, 'AUD-RAIL-001: outcome fixed needs proof') && hasFail(b, 'AUD-RAIL-001: outcome fixed needs rail_test') && hasFail(lookalike, MSG) && passes(ok),
                `${firstFail(a, MSG)} | ${firstFail(b, 'needs proof')} | marker exit ${ok.code} ${firstFail(ok, 'FAIL')}`,
            );
        }
        // 32. S0/S1 NOT-A-BUG without a ruling fails; with a matching ruling passes
        {
            const ev = [{ type: 'code', ref: `src/a.ts:1@${fx.base}`, note: 'fixture: guarded' }];
            const close = (r: string, extra: Record<string, unknown>) =>
                triEdit(r, 'AUD-SRC-029', (_t, d) => {
                    d.status = 'NOT-A-BUG';
                    d.triage = { outcome: 'NOT-A-BUG', phase: '23', note: 'fixture', evidence: ev, ...extra };
                });
            const noRuling = mutate('32a', (r) => close(r, {}));
            const ruled = mutate('32b', (r) => {
                close(r, { ruling_ref: 'TRIAGE-REVIEW-02' });
                putJson(r, 'reviews/TRIAGE-REVIEW-02.json', review('TRIAGE-REVIEW-02', [], { 'AUD-SRC-029': { ruling: 'not-a-bug', reason: 'fixture', operator_words: 'fixture: not a bug' } }));
            });
            // AUD-SRC-029's own fixture test file still cites it, so once it is NOT-A-BUG that call is an orphan
            // (asserted on the ruled register, which proves the orphan rule fires while the ruling rule is satisfied).
            const a = runCheckIn(noRuling, repo, 'triage');
            const b = runCheckIn(ruled, repo, 'triage');
            const RUL = 'AUD-SRC-029: an S0/S1 closed as NOT-A-BUG needs ruling_ref';
            record(
                '32 S0/S1 NOT-A-BUG without ruling fails (AC-17); a matching not-a-bug ruling clears the ruling rule',
                hasFail(a, RUL) && !b.lines.some((l) => l.includes('AUD-SRC-029') && l.includes('ruling')) && hasFail(b, 'knownBug(AUD-SRC-029) is an orphan'),
                `${firstFail(a, RUL)} | ruled: ${firstFail(b, 'AUD-SRC-029')}`,
            );
        }
        // 33. S0/S1 NOT-A-BUG with a review record that lists a different finding, or has no operator response, or rules keep-open
        {
            const ev = [{ type: 'code', ref: `src/a.ts:1@${fx.base}`, note: 'fixture: guarded' }];
            const mk = (name: string, rec: any) =>
                mutate(name, (r) => {
                    triEdit(r, 'AUD-RAIL-001', (_t, d) => {
                        d.status = 'NOT-A-BUG';
                        d.triage = { outcome: 'NOT-A-BUG', phase: '23', note: 'fixture', evidence: ev, ruling_ref: 'TRIAGE-REVIEW-02' };
                    });
                    putJson(r, 'reviews/TRIAGE-REVIEW-02.json', rec);
                });
            const other = runCheckIn(mk('33a', review('TRIAGE-REVIEW-02', [], { 'AUD-SRC-029': { ruling: 'not-a-bug', reason: 'fixture', operator_words: 'fixture' } })), repo, 'partial');
            const silent = runCheckIn(mk('33b', review('TRIAGE-REVIEW-02', [], {}, { operator_response: null })), repo, 'partial');
            const keep = runCheckIn(mk('33c', review('TRIAGE-REVIEW-02', [], { 'AUD-RAIL-001': { ruling: 'keep-open', reason: 'fixture', operator_words: 'fixture' } })), repo, 'partial');
            const D = 'does not rule not-a-bug on AUD-RAIL-001';
            record(
                '33 S0/S1 NOT-A-BUG with a review record that lists a different finding, has no operator response, or rules keep-open fails (AC-17)',
                hasFail(other, D) && hasFail(silent, 'review record TRIAGE-REVIEW-02 has no operator response') && hasFail(keep, D),
                `${firstFail(other, D)} | ${firstFail(silent, 'no operator response')} | ${firstFail(keep, D)}`,
            );
        }
        // 34. NOT-A-BUG (S2) without triage evidence fails; a downgraded frozen S1 closed without a ruling still fails
        {
            const s2 = mutate('34a', (r) => triEdit(r, 'AUD-SRC-028', (t) => delete t.evidence));
            const down = mutate('34b', (r) =>
                triEdit(r, 'AUD-RAIL-001', (_t, d) => {
                    d.severity = 'S3';
                    d.status = 'NOT-A-BUG';
                    d.triage = { outcome: 'NOT-A-BUG', phase: '23', note: 'fixture', evidence: [{ type: 'command', ref: 'fixture command', note: 'fixture' }] };
                }),
            );
            const a = runCheckIn(s2, repo, 'partial');
            const b = runCheckIn(down, repo, 'partial');
            record(
                '34 S2 NOT-A-BUG without evidence fails; a frozen S1 downgraded to S3 and closed NOT-A-BUG still needs a ruling (AC-47)',
                hasFail(a, 'AUD-SRC-028: outcome NOT-A-BUG needs triage.evidence') && hasFail(b, 'AUD-RAIL-001: an S0/S1 closed as NOT-A-BUG needs ruling_ref'),
                `${firstFail(a, 'needs triage.evidence')} | ${firstFail(b, 'ruling_ref')}`,
            );
        }
        // 35. needs_fork without a UFV ref: PENDING at partial, FAIL at triage; a non-Phase-25 entry fails; UFV-01 passes
        {
            const set = (name: string, extra: Record<string, unknown>) => mutate(name, (r) => triEdit(r, 'AUD-SRC-002', (t) => Object.assign(t, { needs_fork: true, fork_question: 'fixture question', ...extra })));
            const none = set('35a', {});
            const p = runCheckIn(none, repo, 'partial');
            const t = runCheckIn(none, repo, 'triage');
            const wrong = runCheckIn(set('35b', { fork_ref: 'UFV-02' }), repo, 'triage');
            const good = runCheckIn(set('35c', { fork_ref: 'UFV-01' }), repo, 'triage');
            const noQ = runCheckIn(mutate('35d', (r) => triEdit(r, 'AUD-SRC-002', (x) => Object.assign(x, { needs_fork: true, fork_ref: 'UFV-01' }))), repo, 'partial');
            const M = 'AUD-SRC-002: needs_fork needs fork_ref';
            record(
                '35 needs_fork without a UFV ref is PENDING at partial and FAIL at triage; a UFV owned by phase 26 fails; UFV-01 (Phase 25) passes; no fork_question fails (AC-16)',
                hasPending(p, M) && hasFail(t, M) && hasFail(wrong, 'is owned by phase 26, not Phase 24 or 25') && passes(good) && hasFail(noQ, 'needs_fork needs fork_question'),
                `${firstFail(t, M)} | ${firstFail(wrong, 'phase 26')} | good exit ${good.code} ${firstFail(good, 'FAIL')}`,
            );
        }
        // 64. a fork_ref to a UFV entry owned by Phase 24 passes; one owned by phase 26 still fails (plan 24-01 Task 3, AC-55)
        {
            const set = (name: string, ref: string) => mutate(name, (r) => triEdit(r, 'AUD-SRC-002', (t) => Object.assign(t, { needs_fork: true, fork_question: 'fixture question', fork_ref: ref })));
            const p24 = runCheckIn(set('64a', 'UFV-03'), repo, 'triage');
            const p26 = runCheckIn(set('64b', 'UFV-02'), repo, 'triage');
            record(
                '64 a needs_fork fork_ref to a UFV entry owned by Phase 24 passes --stage triage; one owned by phase 26 fails (AC-16 with 24-SPEC R8)',
                passes(p24) && hasFail(p26, 'is owned by phase 26, not Phase 24 or 25'),
                `phase24 exit ${p24.code} ${firstFail(p24, 'FAIL')} | ${firstFail(p26, 'phase 26')}`,
            );
        }
        // 36. orphan knownBug: a zone call citing a NOT-A-BUG entry, an entry with no triage, and an ID with no finding
        {
            const Z = 'test/realpath/triage/AUD-SRC-028.test.ts';
            const nab = withFiles({ [Z]: kbFile([kbCall('AUD-SRC-028', 'fixture-claim')]) }, () => runCheckIn(fx.root, repo, 'partial'));
            const ZB = 'test/realpath/triage/AUD-SRCB-002.test.ts';
            const notri = withFiles({ [ZB]: kbFile([kbCall('AUD-SRCB-002', 'fixture-claim')]) }, () => ({ p: runCheckIn(fx.root, repo, 'partial'), t: runCheckIn(fx.root, repo, 'triage') }));
            const ghost = withFiles({ [ZB]: kbFile([kbCall('AUD-SRC-777', 'fixture-claim')]) }, () => runCheckIn(fx.root, repo, 'partial'));
            const NOTRI = 'knownBug(AUD-SRCB-002) cites a finding with no triage record yet';
            record(
                '36 orphan knownBug fails: citing a NOT-A-BUG entry or a non-finding ID; citing an entry with no triage record is PENDING at partial and FAIL at triage',
                hasLine(nab, Z, 'knownBug(AUD-SRC-028) is an orphan') && hasPending(notri.p, NOTRI) && hasLine(notri.t, ZB, NOTRI) && hasLine(ghost, ZB, 'knownBug(AUD-SRC-777) names no finding'),
                `${firstFail(nab, 'orphan')} | ${firstFail(notri.t, NOTRI)} | ${firstFail(ghost, 'names no finding')}`,
            );
        }
        // 37-38. a knownBug with no claim, and one whose claim is a variable (or replaced by a later spread)
        {
            const Z = 'test/realpath/triage/AUD-SRC-002.test.ts';
            const none = withFiles({ [Z]: kbFile([kbCall('AUD-SRC-002')]) }, () => runCheckIn(fx.root, repo, 'partial'));
            record('37 a knownBug with no claim fails', hasLine(none, Z, 'knownBug(AUD-SRC-002) needs a claim string literal'), firstFail(none, 'claim'));
            const variable = withFiles(
                { [Z]: kbFile(["const claim = 'fixture-claim';", "knownBug(ctx, 'AUD-SRC-002', { claim, correct: 1, observed: 2, actual: 2, expectedPlain: 'e', actualPlain: 'a' });"]) },
                () => runCheckIn(fx.root, repo, 'partial'),
            );
            const row = withFiles(
                { [Z]: kbFile(["const row = { claim: 'fixture-claim' };", "knownBug(ctx, 'AUD-SRC-002', { claim: row.claim, correct: 1, observed: 2, actual: 2, expectedPlain: 'e', actualPlain: 'a' });"]) },
                () => runCheckIn(fx.root, repo, 'partial'),
            );
            const spread = withFiles(
                { [Z]: kbFile(["const spec = { claim: 'other-claim' };", "knownBug(ctx, 'AUD-SRC-002', { claim: 'fixture-claim', ...spec, correct: 1, observed: 2, actual: 2, expectedPlain: 'e', actualPlain: 'a' });"]) },
                () => runCheckIn(fx.root, repo, 'partial'),
            );
            const M = 'knownBug(AUD-SRC-002) needs a claim string literal';
            record(
                '38 a knownBug whose claim is a variable, a table row or overridden by a later spread fails (not a string literal)',
                hasLine(variable, Z, M) && hasLine(row, Z, M) && hasLine(spread, Z, M),
                `${firstFail(variable, M)} | ${firstFail(row, M)} | ${firstFail(spread, M)}`,
            );
        }
        // 39. unreproduced: a claim not in proven_claims fails; a knownBug with no open_claims fails; a listed proven claim with its call passes
        {
            const Z = 'test/realpath/triage/AUD-SRCB-002.test.ts';
            const unrep = (name: string, extra: Record<string, unknown>) =>
                mutate(name, (r) => {
                    triEdit(r, 'AUD-SRCB-002', (_t, d) => {
                        d.triage = { outcome: 'unreproduced', phase: '23', note: 'fixture', test_id: 'AUD-SRCB-002', ruling_ref: 'TRIAGE-REVIEW-02', ...extra };
                    });
                    putJson(r, 'reviews/TRIAGE-REVIEW-02.json', review('TRIAGE-REVIEW-02', [], {}));
                });
            const files = { [Z]: kbFile([kbCall('AUD-SRCB-002', 'proven-part'), kbCall('AUD-SRCB-002', 'other-part')]) };
            const notListed = withFiles(files, () => runCheckIn(unrep('39a', { proven_claims: ['proven-part'], open_claims: ['the rest stays open'] }), repo, 'partial'));
            const noOpen = withFiles({ [Z]: kbFile([kbCall('AUD-SRCB-002', 'proven-part')]) }, () => runCheckIn(unrep('39b', { proven_claims: ['proven-part'] }), repo, 'partial'));
            const unbacked = runCheckIn(unrep('39c', { proven_claims: ['proven-part'], open_claims: ['the rest stays open'] }), repo, 'partial');
            const ok = withFiles({ [Z]: kbFile([kbCall('AUD-SRCB-002', 'proven-part')]) }, () => runCheckIn(unrep('39d', { proven_claims: ['proven-part'], open_claims: ['the rest stays open'] }), repo, 'partial'));
            record(
                '39 unreproduced: a knownBug claim not in proven_claims fails, a knownBug with no open_claims fails, a proven claim with no call fails, a listed claim with its call passes',
                hasLine(notListed, Z, "claim other-part is not in AUD-SRCB-002's triage.proven_claims") &&
                    hasFail(noOpen, 'AUD-SRCB-002: an unreproduced entry that keeps a knownBug needs open_claims') &&
                    hasFail(unbacked, 'AUD-SRCB-002: proven claim proven-part has no knownBug call') &&
                    passes(ok),
                `${firstFail(notListed, 'other-part')} | ${firstFail(noOpen, 'open_claims')} | ok exit ${ok.code} ${firstFail(ok, 'FAIL')}`,
            );
        }
        // 40. unreproduced without ruling_ref: PENDING with exit 0 at partial, FAIL with exit 1 at triage (AC-08)
        {
            const root = mutate('40', (r) =>
                triEdit(r, 'AUD-SRCB-002', (_t, d) => {
                    d.triage = { outcome: 'unreproduced', phase: '23', note: 'fixture: could not reproduce' };
                }),
            );
            const p = runCheckIn(root, repo, 'partial');
            const t = runCheckIn(root, repo, 'triage');
            const keep = mutate('40b', (r) => {
                triEdit(r, 'AUD-SRCB-002', (_t, d) => {
                    d.triage = { outcome: 'unreproduced', phase: '23', note: 'fixture', ruling_ref: 'TRIAGE-REVIEW-01' };
                });
                edit(r, 'reviews/TRIAGE-REVIEW-01.json', (d) => (d.rulings = { 'AUD-SRC-002': { ruling: 'keep-open', reason: 'fixture', operator_words: 'fixture' } }));
            });
            const k = runCheckIn(keep, repo, 'triage');
            const M = 'AUD-SRCB-002: an unreproduced entry needs ruling_ref';
            record(
                '40 unreproduced without ruling_ref is PENDING (exit 0) at partial and FAIL (exit 1) at triage; a review record that does not rule keep-open on it fails at triage',
                hasPending(p, M) && p.code === 0 && hasFail(t, M) && t.code === 1 && hasFail(k, 'does not record the operator ruling keep-open on AUD-SRCB-002'),
                `partial exit ${p.code} ${p.lines.find((l) => l.includes(M)) ?? ''} | triage exit ${t.code} | ${firstFail(k, 'keep-open')}`,
            );
        }
        // 41. shared-cause file missing one ID fails (AC-11); confirmed with no test_id fails; a test_id naming no file fails
        {
            const ZB = 'test/realpath/triage/AUD-SRCB-002.test.ts';
            const shared = confirmedRoot('41a');
            edit(shared, 'findings/AUD-SRCB-002.json', (d) => (d.triage.test_id = 'AUD-SRC-001'));
            const a = withFiles({ [ZB]: kbFile([kbCall('AUD-SRCB-002', 'fixture-claim')]) }, () => runCheckIn(shared, repo, 'partial'));
            const noId = mutate('41b', (r) => triEdit(r, 'AUD-SRC-003', (t) => delete t.test_id));
            const b = runCheckIn(noId, repo, 'partial');
            const ghost = mutate('41c', (r) => triEdit(r, 'AUD-SRC-003', (t) => (t.test_id = 'AUD-SRC-030')));
            const c = runCheckIn(ghost, repo, 'partial');
            record(
                '41 shared-cause file missing one ID fails; confirmed with no test_id fails; a test_id naming no test file fails (AC-11)',
                hasFail(a, 'AUD-SRCB-002: its test file test/realpath/triage/AUD-SRC-001.test.ts (test_id AUD-SRC-001) does not assert AUD-SRCB-002') &&
                    hasFail(b, 'AUD-SRC-003: outcome confirmed needs test_id') &&
                    hasFail(c, 'AUD-SRC-003: test_id AUD-SRC-030 names no test file'),
                `${firstFail(a, 'does not assert')} | ${firstFail(b, 'needs test_id')} | ${firstFail(c, 'names no test file')}`,
            );
        }
        // 42. a confirmed S0/S1 absent from acknowledged: PENDING at partial, FAIL at triage (AC-18); a silent record cannot acknowledge
        {
            const root = mutate('42', (r) => edit(r, 'reviews/TRIAGE-REVIEW-01.json', (d) => (d.acknowledged = [])));
            const p = runCheckIn(root, repo, 'partial');
            const t = runCheckIn(root, repo, 'triage');
            const silent = mutate('42b', (r) => edit(r, 'reviews/TRIAGE-REVIEW-01.json', (d) => (d.operator_response = null)));
            const s = runCheckIn(silent, repo, 'triage');
            const M = "AUD-SRC-029: a confirmed S0/S1 must be in an operator review record's acknowledged list";
            record(
                '42 a confirmed S0 or S1 absent from acknowledged is PENDING at partial and FAIL at triage; a record with no operator response cannot acknowledge (AC-18)',
                hasPending(p, M) && hasFail(t, M) && hasFail(s, 'a record with no operator response can hold no acknowledgement or ruling') && hasFail(s, M),
                `${firstFail(t, M)} | ${firstFail(s, 'no operator response')}`,
            );
        }
        // 43. a fixed entry whose rail_test is not in the evidence file; a missing evidence file at triage
        {
            const root = mutate('43', (r) => edit(r, EVIDENCE_REL, (d) => (d.passed_tests = [])));
            const t = runCheckIn(root, repo, 'triage');
            const p = runCheckIn(root, repo, 'partial');
            const gone = mutate('43b', (r) => fs.rmSync(path.join(r, ...EVIDENCE_REL.split('/'))));
            const g = runCheckIn(gone, repo, 'triage');
            const gp = runCheckIn(gone, repo, 'partial');
            const M = `AUD-RAIL-001: rail_test "${FIXTURE_RAIL_TEST}" is not in passed_tests`;
            record(
                '43 a fixed entry whose rail_test is not in the evidence file fails at triage (PENDING at partial); a missing evidence file fails at triage, PENDING at partial',
                hasFail(t, M) && hasPending(p, M) && hasFail(g, 'the triage run evidence is missing') && hasPending(gp, 'the triage run evidence is missing'),
                `${firstFail(t, M)} | ${firstFail(g, 'run evidence')}`,
            );
        }
        // 44. a stray rulings key; a malformed review record; a ruling that the register ignores
        {
            const stray = mutate('44a', (r) => edit(r, 'reviews/TRIAGE-REVIEW-01.json', (d) => (d.rulings = { 'AUD-SRCB-002': { ruling: 'keep-open', reason: 'fixture', operator_words: 'fixture' } })));
            const bad = mutate('44b', (r) => edit(r, 'reviews/TRIAGE-REVIEW-01.json', (d) => (d.rulings = { 'AUD-SRC-029': { ruling: 'maybe' } })));
            const ignored = mutate('44c', (r) => edit(r, 'reviews/TRIAGE-REVIEW-01.json', (d) => (d.rulings = { 'AUD-SRC-029': { ruling: 'not-a-bug', reason: 'fixture', operator_words: 'fixture' } })));
            const a = runCheckIn(stray, repo, 'partial');
            const b = runCheckIn(bad, repo, 'partial');
            const c = runCheckIn(ignored, repo, 'triage');
            record(
                '44 a stray rulings key fails; a malformed ruling fails; a ruling the register does not follow fails at triage',
                hasFail(a, 'AUD-SRCB-002 is not a triage or Phase 24 population ID') && hasFail(b, 'must be {ruling: not-a-bug | keep-open | remove-from-population, reason, operator_words}') && hasFail(c, 'the operator ruled not-a-bug on AUD-SRC-029, but its triage outcome is confirmed'),
                `${firstFail(a, 'population ID')} | ${firstFail(b, 'ruling')} | ${firstFail(c, 'operator ruled')}`,
            );
        }
        // 45. knownBug location: evidence from outside the zone does not count
        {
            const root = mutate('45', (r) =>
                edit(r, EVIDENCE_REL, (d) => {
                    d.tuples = d.tuples.filter((x: any) => x.finding !== 'AUD-SRC-029');
                    d.tuples.push({ finding: 'AUD-SRC-029', file: HARNESS, title: 'harness self-test', claim: 'fixture-claim', expected: 1, actual: 2 });
                }),
            );
            const t = runCheckIn(root, repo, 'triage');
            const M = 'AUD-SRC-029: outcome confirmed needs a run evidence tuple';
            record('45 knownBug location: evidence from outside the zone does not count', hasFail(t, M) && t.lines.some((l) => l.startsWith('WARN ') && l.includes(`${HARNESS} is outside the evidence zone`)), firstFail(t, M));
        }
        // 46. triage field schema: unknown key, bad phase, status inconsistent with the outcome, unreproduced on a closed status
        {
            const root = mutate('46', (r) => {
                triEdit(r, 'AUD-SRC-002', (t) => {
                    t.ruling_note = 'TRIAGE-REVIEW-01';
                    t.phase = 23;
                });
                triEdit(r, 'AUD-SRC-003', (_t, d) => (d.status = 'candidate'));
                triEdit(r, 'AUD-SRCB-002', (_t, d) => {
                    d.status = 'fixed';
                    d.triage = { outcome: 'unreproduced', phase: '23', note: 'fixture' };
                });
            });
            const res = runCheckIn(root, repo, 'partial');
            record(
                '46 triage schema: an unknown key, a numeric phase, a status that contradicts the outcome and an unreproduced entry on a closed status fail',
                hasFail(res, 'unknown triage key ruling_note') && hasFail(res, 'must be the string "23"') && hasFail(res, 'triage outcome confirmed needs status confirmed (status is candidate)') && hasFail(res, 'an unreproduced entry stays open'),
                firstFail(res, 'triage'),
            );
        }
        // 47. manual_evidence must name an existing repo file
        {
            const root = mutate('47', (r) => triEdit(r, 'AUD-SRC-002', (t) => (t.manual_evidence = 'docs/missing-response.json')));
            const ok = mutate('47b', (r) => triEdit(r, 'AUD-SRC-002', (t) => (t.manual_evidence = 'docs/x.md')));
            const a = runCheckIn(root, repo, 'partial');
            const b = runCheckIn(ok, repo, 'partial');
            record('47 manual_evidence naming a missing file fails; an existing file passes', hasFail(a, 'manual_evidence docs/missing-response.json must name an existing repo-relative file') && passes(b), `${firstFail(a, 'manual_evidence')} | ok exit ${b.code}`);
        }
        // 48. set-triage.ts: one writer, status mapping, verified kept, merge, byte-stable, refusals
        {
            const root = mutate('48', (r) => edit(r, 'findings/AUD-SRC-031.json', (d) => (d.status = 'verified')));
            const st = (args: string[]) => {
                const io = captureIo();
                const code = runSetTriage([...args, '--root', root], io);
                return { code, lines: [...io.lines, ...io.errLines] };
            };
            const read = (id: string) => getJson(root, `findings/${id}.json`);
            const bytes = (id: string) => fs.readFileSync(path.join(root, 'findings', `${id}.json`), 'utf8');
            const c1 = st(['--id', 'AUD-SRCB-002', '--outcome', 'confirmed', '--test-id', 'AUD-SRCB-002', '--note', 'fixture: reproduced']);
            const after1 = bytes('AUD-SRCB-002');
            const c1again = st(['--id', 'AUD-SRCB-002', '--outcome', 'confirmed', '--test-id', 'AUD-SRCB-002', '--note', 'fixture: reproduced']);
            const stable = after1 === bytes('AUD-SRCB-002') && after1 === toJson(JSON.parse(after1));
            const v = st(['--id', 'AUD-SRC-031', '--outcome', 'fixed', '--rail-test', FIXTURE_RAIL_TEST, '--proof', 'fixture RED proof', '--note', 'fixture']);
            const u1 = st(['--id', 'AUD-SRC-030', '--outcome', 'unreproduced', '--proven-claim', 'proven-part', '--open-claim', 'the rest stays open', '--note', 'fixture: partial']);
            const u2 = st(['--id', 'AUD-SRC-030', '--outcome', 'unreproduced', '--ruling', 'TRIAGE-REVIEW-01']);
            const n = st(['--id', 'AUD-SRC-031', '--outcome', 'NOT-A-BUG', '--evidence', JSON.stringify({ type: 'command', ref: 'fixture command', note: 'fixture' }), '--note', 'fixture: not a bug']);
            const unknownId = st(['--id', 'AUD-SRC-777', '--outcome', 'confirmed', '--note', 'x']);
            const unknownOutcome = st(['--id', 'AUD-SRC-030', '--outcome', 'maybe', '--note', 'x']);
            const noRulingOk = st(['--id', 'AUD-SRCB-001', '--outcome', 'unreproduced', '--note', 'fixture: no ruling yet']);
            const helpIo = captureIo();
            const help = runSetTriage(['--help'], helpIo);
            const d1 = read('AUD-SRCB-002');
            const d30 = read('AUD-SRC-030');
            const d31 = read('AUD-SRC-031');
            const ok =
                c1.code === 0 && c1again.code === 0 && stable && d1.status === 'confirmed' && d1.triage.outcome === 'confirmed' && d1.triage.phase === '23' && d1.triage.test_id === 'AUD-SRCB-002' &&
                v.code === 0 && d31.status === 'NOT-A-BUG' && n.code === 0 && d31.triage.outcome === 'NOT-A-BUG' && d31.triage.evidence?.[0]?.ref === 'fixture command' &&
                u1.code === 0 && u2.code === 0 && d30.status === 'candidate' && d30.triage.ruling_ref === 'TRIAGE-REVIEW-01' && d30.triage.proven_claims?.[0] === 'proven-part' && d30.triage.note === 'fixture: partial' &&
                unknownId.code === 2 && !fs.existsSync(path.join(root, 'findings', 'AUD-SRC-777.json')) && unknownOutcome.code === 2 && noRulingOk.code === 0 &&
                help === 0 && helpIo.lines.some((l) => l.startsWith('usage: set-triage.ts'));
            // The verified case is read before the NOT-A-BUG overwrite, from its own output line.
            const keptVerified = v.lines.some((l) => l.includes('AUD-SRC-031 outcome fixed, status verified -> verified'));
            record(
                '48 set-triage.ts writes the triage block and status mapping, keeps verified on fixed, merges a same-outcome update, is byte-stable, refuses an unknown ID or outcome, accepts unreproduced with no ruling',
                ok && keptVerified,
                `confirmed ${c1.code}/${c1again.code} stable=${stable} verified=${keptVerified} unrep ${u1.code}/${u2.code} NAB ${n.code} unknownId ${unknownId.code} unknownOutcome ${unknownOutcome.code} help ${help}`,
            );
        }

        // ---- Phase 24 ruling record (plan 24-01; review L40@0b6e6a0, plan checks rounds 1-3) ----
        const sr = (root: string, args: string[]): Res => {
            const io = captureIo();
            const code = runSetRuling([...args, '--root', root, '--repo', repo], io);
            return { code, lines: [...io.lines, ...io.errLines] };
        };
        const rule = (root: string, ids = 'D-02', ref = FIXTURE_CTX, opts = 'change', cardId = 'OD-17'): Res =>
            sr(root, ['--card', cardId, '--options', opts, '--ruling-ids', ids, '--ruling-ref', ref, '--date', '2026-11-13']);
        const mapSet = (root: string, cards: Record<string, string[]>) => putJson(root, PHASE24_RULING_MAP_REL, { source: 'fixture card mapping', cards });
        const decEdit = (root: string, fn: (dec: any, d: any) => void, cardId = 'OD-17') => edit(root, `decisions/${cardId}.json`, (d) => fn(d.decided, d));
        const ctxText = fs.readFileSync(path.join(repo, ...FIXTURE_CTX.split('/')), 'utf8');
        const d03 = extractRulingParagraphs(ctxText, ['D-03']);
        // 49. a valid Phase 24 ruling passes partial and triage and renders its decided lines
        {
            let w: Res = { code: -1, lines: [] };
            const root = mutate('49', (r) => (w = rule(r)));
            const p = runCheckIn(root, repo, 'partial');
            const t = runCheckIn(root, repo, 'triage');
            const c = getJson(root, 'decisions/OD-17.json');
            const out = path.join(fx.tmp, 'render49');
            const rc = runRender(['--root', root, '--repo', repo, '--out', out], captureIo());
            const dec = rc === 0 ? fs.readFileSync(path.join(out, 'OPERATOR-DECISIONS.md'), 'utf8') : '';
            const shaped =
                c.status === 'decided' && JSON.stringify(c.decided.option_ids) === '["change"]' && JSON.stringify(c.decided.ruling_ids) === '["D-02"]' &&
                c.decided.ruling === '- **D-02 (OD-17): priority lane.** The fixture ruling for OD-17.\n  - a sub-bullet that stays part of D-02' &&
                c.decided.ruling_sha256 === sha256Hex(c.decided.ruling) && c.decided.ruling_ref === FIXTURE_CTX;
            const rendered = ['- **Decided options:** change', '- **Ruling IDs:** D-02', `- **Ruling ref:** ${FIXTURE_CTX}`].every((l) => dec.includes(l));
            const boundary = !extractRulingParagraphs(ctxText, ['D-57']).includes('Plan shape') && !extractRulingParagraphs(ctxText, ['D-02']).includes('D-03');
            record('49 a valid Phase 24 ruling (set-ruling.ts) passes partial and triage, and renders Decided options / Ruling IDs / Ruling ref', w.code === 0 && passes(p) && passes(t) && shaped && rendered && boundary, `write ${w.code} partial ${p.code} triage ${t.code} shaped=${shaped} rendered=${rendered} boundary=${boundary} ${firstFail(t, 'FAIL')}`);
        }
        // 50. an option id that is not on the card fails (and the writer refuses it)
        {
            const root = mutate('50', (r) => {
                rule(r);
                decEdit(r, (dec) => (dec.option_ids = ['nope']));
            });
            const res = runCheckIn(root, repo, 'partial');
            const w = rule(mutate('50b', () => undefined), 'D-02', FIXTURE_CTX, 'nope');
            record('50 a Phase 24 ruling with an option id not on the card fails; set-ruling.ts refuses it', hasFail(res, 'option id nope is not one of OD-17') && w.code === 2, `${firstFail(res, 'option id')} | writer ${w.code}`);
        }
        // 51. a ruling_ref that names no file fails
        {
            const root = mutate('51', (r) => {
                rule(r);
                decEdit(r, (dec) => (dec.ruling_ref = 'docs/missing-CONTEXT.md'));
            });
            const res = runCheckIn(root, repo, 'partial');
            const w = rule(mutate('51b', () => undefined), 'D-02', 'docs/missing-CONTEXT.md');
            record('51 a Phase 24 ruling whose ruling_ref names no file fails; set-ruling.ts refuses it', hasFail(res, 'ruling_ref docs/missing-CONTEXT.md names no file') && w.code === 2, `${firstFail(res, 'ruling_ref')} | writer ${w.code}`);
        }
        // 52. a ruling copied from another decision (ruling_ids D-02, the D-03 text and its own hash) fails
        {
            const root = mutate('52', (r) => {
                rule(r);
                decEdit(r, (dec) => {
                    dec.ruling = d03;
                    dec.ruling_sha256 = sha256Hex(d03);
                });
            });
            const res = runCheckIn(root, repo, 'partial');
            record('52 a card with ruling_ids D-02 but the D-03 paragraph as its ruling fails (review L40@0b6e6a0)', hasFail(res, 'ruling does not match D-02 in fixture-24-CONTEXT.md'), firstFail(res, 'ruling does not match'));
        }
        // 53. a ruling_sha256 that does not match the stored text fails
        {
            const root = mutate('53', (r) => {
                rule(r);
                decEdit(r, (dec) => (dec.ruling_sha256 = '0'.repeat(64)));
            });
            const res = runCheckIn(root, repo, 'partial');
            record('53 a ruling_sha256 that does not match the stored ruling fails', hasFail(res, 'does not match the sha256 of the stored ruling text'), firstFail(res, 'sha256'));
        }
        // 54. a ruling whose source paragraph was edited after recording fails
        {
            const root = mutate('54', (r) => {
                rule(r);
                decEdit(r, (dec) => (dec.ruling_ref = FIXTURE_CTX_EDITED));
            });
            const res = runCheckIn(root, repo, 'partial');
            record('54 a ruling whose D-02 paragraph changed in its ruling_ref after recording fails', hasFail(res, 'ruling does not match D-02 in fixture-24-CONTEXT-edited.md'), firstFail(res, 'ruling does not match'));
        }
        // 55. CRLF: a card recorded from an LF copy passes against a CRLF copy; extraction and sha256 are identical
        {
            const root = mutate('55', (r) => {
                rule(r);
                decEdit(r, (dec) => (dec.ruling_ref = FIXTURE_CTX_CRLF));
            });
            const res = runCheckIn(root, repo, 'partial');
            const crlfText = fs.readFileSync(path.join(repo, ...FIXTURE_CTX_CRLF.split('/')), 'utf8');
            const lfRuling = extractRulingParagraphs(ctxText, ['D-02', 'D-57']);
            const crlfRuling = extractRulingParagraphs(crlfText, ['D-02', 'D-57']);
            const viaCrlf = mutate('55b', (r) => rule(r, 'D-02', FIXTURE_CTX_CRLF));
            const a = getJson(root, 'decisions/OD-17.json').decided;
            const b = getJson(viaCrlf, 'decisions/OD-17.json').decided;
            const same = crlfText.includes('\r\n') && lfRuling === crlfRuling && !crlfRuling.includes('\r') && sha256Hex(lfRuling) === sha256Hex(crlfRuling) && a.ruling === b.ruling && a.ruling_sha256 === b.ruling_sha256;
            record('55 a ruling recorded from an LF copy passes against a CRLF copy; extractRulingParagraphs gives the same text and sha256 for both (plan check round 2)', passes(res) && same, `exit ${res.code} same=${same} ${firstFail(res, 'FAIL')}`);
        }
        // 56. the NAC-12 rule still refuses a Phase 22-shape decided card outside the list
        {
            const root = mutate('56', (r) =>
                edit(r, 'decisions/OD-11.json', (d) => {
                    d.status = 'decided';
                    d.decided = { date: '2026-11-13', ruling: 'change' };
                }),
            );
            const res = runCheckIn(root, repo, 'partial');
            record('56 a Phase 22-shape decided card other than OD-1/2/7/21 still fails NAC-12 with the Phase 24 shape in force', hasFail(res, 'NAC-12: only OD-1, OD-2, OD-7, OD-21 may be decided'), firstFail(res, 'NAC-12'));
        }
        // 57. OD-17 recorded consistently with D-03 (text, hash and ruling_ids) fails against the map
        {
            const root = mutate('57', (r) => {
                rule(r);
                decEdit(r, (dec) => {
                    dec.ruling_ids = ['D-03'];
                    dec.ruling = d03;
                    dec.ruling_sha256 = sha256Hex(d03);
                });
            });
            const res = runCheckIn(root, repo, 'partial');
            const w = rule(mutate('57b', () => undefined), 'D-03');
            record(
                '57 OD-17 recorded consistently with D-03 (its text, hash and ruling_ids) fails against the ruling map; set-ruling.ts refuses it (plan check round 1)',
                hasFail(res, 'OD-17 ruling_ids [D-03] differ from the Phase 24 ruling map entry [D-02]') && !res.lines.some((l) => l.includes('ruling does not match')) && w.code === 2,
                `${firstFail(res, 'differ from')} | writer ${w.code}`,
            );
        }
        // 58. a map entry OD-17 -> D-03 fails the lead cross-check (D-03 names OD-45)
        {
            const root = mutate('58', (r) => {
                rule(r);
                decEdit(r, (dec) => {
                    dec.ruling_ids = ['D-03'];
                    dec.ruling = d03;
                    dec.ruling_sha256 = sha256Hex(d03);
                });
                mapSet(r, { 'OD-17': ['D-03'] });
            });
            const res = runCheckIn(root, repo, 'partial');
            const wRoot = mutate('58b', (r) => mapSet(r, { 'OD-17': ['D-03'] }));
            const w = rule(wRoot, 'D-03');
            record(
                '58 a ruling map entry OD-17 -> D-03 fails the lead cross-check (D-03 names OD-45); set-ruling.ts refuses it (plan check round 1)',
                hasFail(res, 'D-03 names OD-45, not OD-17') && !res.lines.some((l) => l.includes('differ from the Phase 24 ruling map')) && w.code === 2 && w.lines.some((l) => l.includes('D-03 names OD-45, not OD-17')),
                `${firstFail(res, 'names OD-45')} | writer ${w.code}`,
            );
        }
        // 59. a Phase 24 decided card with no map entry (or no map) fails
        {
            const noEntry = mutate('59', (r) => {
                rule(r);
                mapSet(r, { 'OD-9': ['D-57'] });
            });
            const noMap = mutate('59b', (r) => {
                rule(r);
                fs.rmSync(path.join(r, ...PHASE24_RULING_MAP_REL.split('/')));
            });
            const a = runCheckIn(noEntry, repo, 'partial');
            const b = runCheckIn(noMap, repo, 'partial');
            record(
                '59 a Phase 24 decided card with no ruling map entry fails, and so does one with no ruling map',
                hasFail(a, 'OD-17 is decided in the Phase 24 shape but has no entry in the Phase 24 ruling map') && hasFail(b, 'there is no valid Phase 24 ruling map'),
                `${firstFail(a, 'no entry')} | ${firstFail(b, 'ruling map')}`,
            );
        }
        // 60-62. found_phase: a Phase 24 S1 ruled through a Phase 24 decided card needs no Phase 23 triage record
        const p24Finding = (r: string, extra: Record<string, unknown> = {}) => {
            putJson(r, 'findings/AUD-SRCB-050.json', finding('AUD-SRCB-050', { severity: 'S1', capital_impact: 'STRAND', status: 'confirmed', files: ['src/b.ts'], found_phase: '24', owner_phase: '24', od_ref: 'OD-17', escalation_ref: 'ESC-SRCB-01', ...extra }, fx.base));
            putJson(r, 'escalations/ESC-SRCB-01.json', esc('ESC-SRCB-01', ['AUD-SRCB-050'], [], { operator_response: 'fixture operator choice' }));
            edit(r, 'decisions/OD-17.json', (d) => (d.findings = [...d.findings, 'AUD-SRCB-050']));
        };
        {
            const root = mutate('60', (r) => {
                p24Finding(r);
                rule(r);
            });
            const t = runCheckIn(root, repo, 'triage');
            record('60 an S1 with found_phase "24", owner_phase "24" and a Phase 24 decided card that lists it passes --stage triage with no triage record', passes(t), `exit ${t.code} ${firstFail(t, 'AUD-SRCB-050')}`);
        }
        {
            const root = mutate('61', (r) => p24Finding(r));
            const t = runCheckIn(root, repo, 'triage');
            record('61 the same S1 whose card is still undecided fails --stage triage (no triage record)', hasFail(t, 'AUD-SRCB-050 is in the Phase 23 triage population and has no triage record'), firstFail(t, 'AUD-SRCB-050'));
        }
        {
            const root = mutate('62', (r) => {
                p24Finding(r);
                edit(r, 'findings/AUD-SRCB-050.json', (d) => delete d.found_phase);
                rule(r);
            });
            const bad = mutate('62b', (r) => {
                p24Finding(r, { found_phase: 24 });
                rule(r);
            });
            const t = runCheckIn(root, repo, 'triage');
            const b = runCheckIn(bad, repo, 'partial');
            record(
                '62 an S1 with no found_phase and no triage record still fails --stage triage; a numeric found_phase fails',
                hasFail(t, 'AUD-SRCB-050 is in the Phase 23 triage population and has no triage record') && hasFail(b, 'must be the phase number that registered the finding'),
                `${firstFail(t, 'AUD-SRCB-050')} | ${firstFail(b, 'found_phase')}`,
            );
        }
        // 63. set-ruling.ts: help, no ruling text flag, refusals, source order, add-option, byte-stable, Phase 22 cards untouched
        {
            const root = mutate('63', (r) => mapSet(r, { 'OD-17': ['D-02'], 'OD-21': ['D-02'], 'OD-9': ['D-57', 'D-02'] }));
            const bytes = (id: string) => fs.readFileSync(path.join(root, 'decisions', `${id}.json`), 'utf8');
            const helpIo = captureIo();
            const help = runSetRuling(['--help'], helpIo);
            const helpOk = help === 0 && helpIo.lines.some((l) => l.includes('--ruling-ids')) && !helpIo.lines.some((l) => /--ruling\s/.test(l));
            const before = bytes('OD-17');
            const textFlag = sr(root, ['--card', 'OD-17', '--options', 'change', '--ruling-ids', 'D-02', '--ruling-ref', FIXTURE_CTX, '--date', '2026-11-13', '--ruling', 'typed text']);
            const badOpt = rule(root, 'D-02', FIXTURE_CTX, 'nope');
            const noPara = rule(root, 'D-99');
            const dup = rule(root, 'D-02', FIXTURE_CTX_DUP);
            const order = sr(root, ['--card', 'OD-9', '--options', 'change', '--ruling-ids', 'D-57,D-02', '--ruling-ref', FIXTURE_CTX, '--date', '2026-11-13']);
            const phase22 = rule(root, 'D-02', FIXTURE_CTX, 'change', 'OD-21');
            const untouched = bytes('OD-17') === before;
            const optFile = path.join(fx.tmp, 'opt63.json');
            fs.writeFileSync(optFile, JSON.stringify({ id: 'ruled-variant', name: 'the ruled variant', behavior_impact: 'fixture behavior', risk: 'fixture risk' }));
            const add1 = sr(root, ['--card', 'OD-17', '--options', 'ruled-variant', '--ruling-ids', 'D-02', '--ruling-ref', FIXTURE_CTX, '--date', '2026-11-13', '--add-option', optFile]);
            const after1 = bytes('OD-17');
            const add2 = sr(root, ['--card', 'OD-17', '--options', 'ruled-variant', '--ruling-ids', 'D-02', '--ruling-ref', FIXTURE_CTX, '--date', '2026-11-13', '--add-option', optFile]);
            const stable = after1 === bytes('OD-17') && after1 === toJson(JSON.parse(after1));
            const c = getJson(root, 'decisions/OD-17.json');
            const added = c.options.filter((o: any) => o.id === 'ruled-variant');
            const optOk = added.length === 1 && added[0].added_in === 'phase-24-discussion' && JSON.stringify(c.decided.option_ids) === '["ruled-variant"]';
            const res = runCheckIn(root, repo, 'partial');
            const ok =
                helpOk && textFlag.code === 2 && badOpt.code === 2 && untouched && noPara.code === 2 && noPara.lines.some((l) => l.includes('D-99 has no ruling paragraph')) &&
                dup.code === 2 && dup.lines.some((l) => l.includes('D-02 has 2 ruling paragraphs')) && order.code === 2 && order.lines.some((l) => l.includes('must follow the order')) &&
                phase22.code === 2 && add1.code === 0 && add2.code === 0 && stable && optOk && passes(res);
            record(
                '63 set-ruling.ts: --help names --ruling-ids and there is no ruling text flag; refuses an unknown option, an ID with no or two paragraphs, out-of-order IDs and a Phase 22-decided card; --add-option appends once; byte-stable',
                ok,
                `help=${helpOk} text=${textFlag.code} opt=${badOpt.code} untouched=${untouched} noPara=${noPara.code} dup=${dup.code} order=${order.code} p22=${phase22.code} add=${add1.code}/${add2.code} stable=${stable} optOk=${optOk} check=${res.code} ${firstFail(res, 'FAIL')}`,
            );
        }

        // ---- Phase 24 register check (plan 24-02) ----
        // A two-entry fixture population judged against its own frozen constants,
        // passed through run()'s hooks parameter (never reachable from the CLI).
        const P24_IDS = ['AUD-SRC-031', 'AUD-SRCB-002'];
        const P24_HOOKS: CheckHooks = { frozenCount: 2, frozenIdsSha256: sha256Hex(P24_IDS.join('\n')) };
        const P24_PROOF = `${PHASE24_PROOFS_DIR}wave-A/AUD-SRCB-002.json`;
        const P24_TEST = 'test/realpath/triage/AUD-SRCB-002.test.ts';
        const p24Pop = (extra: Record<string, unknown> = {}) => ({
            frozen_at_sha: fx.base,
            count: 2,
            ids: [...P24_IDS],
            group: { 'AUD-SRC-031': 'D', 'AUD-SRCB-002': 'B' },
            wave: { 'AUD-SRC-031': 'B', 'AUD-SRCB-002': 'A' },
            severity_at_freeze: { 'AUD-SRC-031': 'S4', 'AUD-SRCB-002': 'S2' },
            additions: [],
            removals: [],
            ...extra,
        });
        const p24Root = (name: string, fn: (r: string) => void = () => undefined, pop: Record<string, unknown> = p24Pop()) =>
            mutate(name, (r) => {
                putJson(r, PHASE24_POPULATION_REL, pop);
                fn(r);
            });
        const fixSrcb = (r: string) =>
            edit(r, 'findings/AUD-SRCB-002.json', (d) => {
                d.status = 'fixed';
                d.triage = { outcome: 'fixed', phase: '24', note: 'fixture: fixed in Phase 24', test_id: 'AUD-SRCB-002', proof: P24_PROOF };
            });
        const FB_IMPORT = "import { fixedBug } from '../harness/fixedBug';";
        const fbCall = (id: string, claim: string, correct = '1', actual = '1') => `fixedBug(ctx, '${id}', { claim: '${claim}', correct: ${correct}, actual: ${actual} });`;
        const fbTest = (title: string, body: string[]) => `it('${title}', (ctx) => {\n${body.map((b) => '    ' + b).join('\n')}\n});\n`;
        const P24_TEST_TEXT = `${FB_IMPORT}\n${fbTest('fixture fixed case', ['// closes-finding: AUD-SRCB-002', fbCall('AUD-SRCB-002', 'fixture-claim')])}`;
        // A proof record that validates (validateProofRecord, scripts/revert-proof.ts) against injected facts:
        // the fix commit P24_L carries "Fixes: AUD-SRCB-002" and the test file holds its one fixedBug call.
        const P24_L = 'e'.repeat(40);
        const P24_FIX_BODY = 'behavior(24-05): fixture fix\n\nAUD-SRCB-002 under D-02.\n\nFixes: AUD-SRCB-002';
        const p24Facts = (over: Partial<ProofFacts> = {}): ProofFacts => ({
            frozenAtSha: fx.base,
            headSha: fx.head,
            firstParent: [P24_L],
            bodies: new Map([[P24_L, P24_FIX_BODY]]),
            isAncestor: () => true,
            fileAt: (_sha, rel) => (rel === P24_TEST ? Buffer.from(P24_TEST_TEXT, 'utf8') : null),
            fixedBugFilesAt: () => [P24_TEST],
            changedPathsOf: () => [],
            ...over,
        });
        const P24_FACTS = p24Facts();
        P24_HOOKS.proofFacts = P24_FACTS;
        const p24Scanned = scanFixedBugSource(P24_TEST, P24_TEST_TEXT).calls[0];
        const cleanWrapper = { verdict: 'untouched', ledgerOk: true, nonLoopbackAllowed: 0, telegramAllowed: 0, runId: 'vpu-fixture' };
        const redRun = { exitCode: 1, total: 1, failed: 1, passed: 0, skipped: 0, labelledClaims: ['fixture-claim'], unlabelledFailures: [], fileErrors: [], wrapper: cleanWrapper };
        const greenRun = { exitCode: 0, total: 1, failed: 0, passed: 1, skipped: 0, labelledClaims: [], unlabelledFailures: [], fileErrors: [], wrapper: cleanWrapper };
        const P24_VALID: any = {
            id: 'AUD-SRCB-002',
            kind: 'finding',
            head: fx.head,
            frozenAtSha: fx.base,
            fixCommits: [P24_L],
            provedAt: P24_L,
            revertedPaths: ['src/b.ts'],
            testFiles: [P24_TEST],
            testFileSha256: { [P24_TEST]: sha256Hex(P24_TEST_TEXT) },
            tests: ['fixture fixed case'],
            claims: ['fixture-claim'],
            assertions: [{ claim: 'fixture-claim', file: P24_TEST, testTitle: 'fixture fixed case', correctSha256: p24Scanned.correctSha256, actualSha256: p24Scanned.actualSha256 }],
            red: [redRun, redRun],
            green: [greenRun, greenRun],
            result: 'pass',
            startedAt: '2026-11-14T00:00:00.000Z',
            finishedAt: '2026-11-14T00:05:00.000Z',
        };
        const p24Files = (proof: unknown | null): Record<string, string> => ({
            [P24_TEST]: P24_TEST_TEXT,
            ...(proof === null ? {} : { [P24_PROOF]: toJson(proof) }),
        });
        const runP24 = (root: string, through: string, hooks: CheckHooks = P24_HOOKS): Res => {
            const io = captureIo();
            const code = run(['--stage', 'phase24', '--through-wave', through, '--root', root, '--repo', repo], io, hooks);
            return { code, lines: [...io.lines, ...io.errLines] };
        };
        // 65. (a) an entry fixed with a proof file passes at its wave (the later-wave entry is PENDING)
        {
            const root = p24Root('65', fixSrcb);
            const res = withFiles(p24Files(P24_VALID), () => runP24(root, 'A'));
            const result = res.lines.find((l) => l.startsWith('RESULT ')) ?? '';
            record(
                '65 phase24 (a): a phase-24 fixed entry with its proof file passes at --through-wave A; the wave-B entry is PENDING',
                passes(res) && result.startsWith('RESULT PASS stage=phase24 through=A ') && res.lines.some((l) => l.startsWith('PENDING ') && l.includes('AUD-SRC-031 is candidate')),
                result || firstFail(res, 'FAIL'),
            );
        }
        // 66. (b) the same entry with its proof file missing fails at its wave and is PENDING before it
        {
            const root = p24Root('66', fixSrcb);
            const [atA, at0] = withFiles(p24Files(null), () => [runP24(root, 'A'), runP24(root, '0')]);
            const M = `AUD-SRCB-002: proof file ${P24_PROOF} is missing`;
            record('66 phase24 (b): a missing proof file fails at the entry\'s wave (A) and is PENDING at --through-wave 0', hasFail(atA, M) && hasPending(at0, M), `A: ${firstFail(atA, M)} | 0: ${at0.code} ${firstFail(at0, M)}`);
        }
        // 67. (c) a frozen ID whose finding file is deleted fails
        {
            const root = p24Root('67', (r) => fs.rmSync(path.join(r, 'findings', 'AUD-SRC-031.json')));
            const res = runP24(root, '0');
            const M = 'Phase 24 population ID AUD-SRC-031 names no finding file';
            record('67 phase24 (c): a frozen ID whose finding file is deleted fails (AC-04)', hasFail(res, M), firstFail(res, M));
        }
        // 68. (d) silent deletion: one ID removed from ids, count decremented, removals empty
        {
            const M = 'frozen population changed';
            const keepMaps = runP24(p24Root('68a', () => undefined, p24Pop({ count: 1, ids: ['AUD-SRCB-002'] })), '0');
            const dropAll = runP24(
                p24Root('68b', () => undefined, p24Pop({ count: 1, ids: ['AUD-SRCB-002'], group: { 'AUD-SRCB-002': 'B' }, wave: { 'AUD-SRCB-002': 'A' }, severity_at_freeze: { 'AUD-SRCB-002': 'S2' } })),
                '0',
            );
            record(
                '68 phase24 (d): an ID silently deleted from ids with count decremented and no removals row fails "frozen population changed" (judged against the fixed constants, not the file\'s count)',
                hasFail(keepMaps, M) && hasFail(keepMaps, 'missing AUD-SRC-031') && hasFail(dropAll, M),
                `${firstFail(keepMaps, M)} | ${firstFail(dropAll, M)}`,
            );
        }
        // 69. (e) an extra ID added to ids with count 3 fails the same way
        {
            const res = runP24(
                p24Root('69', () => undefined, p24Pop({ count: 3, ids: ['AUD-SRC-030', ...P24_IDS], group: { ...p24Pop().group as object, 'AUD-SRC-030': 'B' }, wave: { ...p24Pop().wave as object, 'AUD-SRC-030': 'A' }, severity_at_freeze: { ...p24Pop().severity_at_freeze as object, 'AUD-SRC-030': 'S2' } })),
                '0',
            );
            const M = 'frozen population changed';
            record('69 phase24 (e): an extra ID added to ids with count 3 fails "frozen population changed"', hasFail(res, M) && hasFail(res, 'must be 2, the frozen population size'), firstFail(res, M));
        }

        // ---- Phase 24 closure rules 1-13 (plan 24-02 Task 2): a pass case and a fail case each ----
        const P24_REVIEW = 'P24-REVIEW-01';
        const pRuling = (v: string) => ({ ruling: v, reason: 'fixture reason', operator_words: 'fixture operator words' });
        const putReview = (r: string, rulings: Record<string, unknown>) => putJson(r, `reviews/${P24_REVIEW}.json`, review(P24_REVIEW, [], rulings));
        const nab = (r: string, id = 'AUD-SRC-031', extra: Record<string, unknown> = {}) =>
            edit(r, `findings/${id}.json`, (d) => {
                d.status = 'NOT-A-BUG';
                d.triage = { outcome: 'NOT-A-BUG', phase: '24', note: 'fixture: not a bug', evidence: [{ type: 'code', ref: `src/a.ts:1@${fx.base}`, note: 'fixture: the value is guarded' }], ...extra };
            });
        const deferEsc = (r: string, escId: string, items: string[], words: string) =>
            putJson(r, `escalations/${escId}.json`, esc(escId, items, [], { operator_response: words, operator_response_recorded_at: '2026-11-14T00:00:00Z' }));
        const gateFiles = (verdict = 'pass', waves = ['A', 'B', 'C']): Record<string, string> =>
            Object.fromEntries(waves.map((w) => [`${PHASE24_PROOFS_DIR}wave-${w}/GATE-RESULT.json`, toJson({ wave: w, head: fx.head, verdict })]));
        /** Every fixture entry closed, AUD-SRC-029 (S1) deferred by its operator: passes --through-wave D with the gate files. */
        const dPassRoot = (name: string, fn: (r: string) => void = () => undefined, pop: Record<string, unknown> = p24Pop()) =>
            p24Root(
                name,
                (r) => {
                    fixSrcb(r);
                    nab(r);
                    edit(r, 'escalations/ESC-SRC-02.json', (d) => {
                        d.operator_response = 'Acknowledge. Decide in phase 29';
                        d.operator_response_recorded_at = '2026-11-14T00:00:00Z';
                    });
                    fn(r);
                },
                pop,
            );
        const dPassFiles = (extra: Record<string, string> = {}) => ({ ...p24Files(P24_VALID), ...gateFiles(), ...extra });
        const cleanFor = (r: Res, id: string) => !r.lines.some((l) => l.startsWith('FAIL ') && l.includes(id));
        const resultLine = (r: Res) => r.lines.find((l) => l.startsWith('RESULT ')) ?? `exit ${r.code}`;
        // 70. rule 1 pass: NOT-A-BUG with evidence closes an S2-S4 entry; the fully closed fixture passes at D
        {
            const res = withFiles(dPassFiles(), () => runP24(dPassRoot('70'), 'D'));
            record('70 phase24 rule 1 pass: NOT-A-BUG with evidence closes an S2-S4 entry; the fully closed fixture passes --through-wave D', passes(res) && resultLine(res).startsWith('RESULT PASS stage=phase24 through=D '), `${resultLine(res)} ${firstFail(res, 'FAIL')}`);
        }
        // 71. rule 1 fail: NOT-A-BUG with no evidence
        {
            const res = runP24(p24Root('71', (r) => nab(r, 'AUD-SRC-031', { evidence: [] })), 'B');
            const M = 'AUD-SRC-031: NOT-A-BUG needs triage.evidence';
            record('71 phase24 rule 1 fail: NOT-A-BUG with no evidence does not close', hasFail(res, M), firstFail(res, M));
        }
        // 72-73. rule 1 (AC-72): an entry S0/S1 at the freeze closed NOT-A-BUG needs an operator ruling naming it
        {
            const s1 = p24Pop({ severity_at_freeze: { 'AUD-SRC-031': 'S1', 'AUD-SRCB-002': 'S2' } });
            const no = runP24(p24Root('72', (r) => nab(r), s1), 'B');
            const M = 'AUD-SRC-031: an S0/S1 closed NOT-A-BUG needs ruling_ref';
            record('72 phase24 rule 1 fail (AC-72): an entry S1 at the freeze closed NOT-A-BUG without an operator ruling fails', hasFail(no, M), firstFail(no, M));
            const yes = runP24(
                p24Root(
                    '73',
                    (r) => {
                        nab(r, 'AUD-SRC-031', { ruling_ref: P24_REVIEW });
                        putReview(r, { 'AUD-SRC-031': pRuling('not-a-bug') });
                    },
                    s1,
                ),
                'B',
            );
            record('73 phase24 rule 1 pass (AC-72): the same with a responded review record that rules not-a-bug on it closes', cleanFor(yes, 'AUD-SRC-031'), firstFail(yes, 'AUD-SRC-031'));
        }
        // 74-75. rule 2 (AC-18): a duplicate closes only when its canonical entry is closed
        {
            const dup = (r: string) => edit(r, 'findings/AUD-SRC-031.json', (d) => (d.duplicate_of = 'AUD-SRCB-002'));
            const ok = withFiles(p24Files(P24_VALID), () => runP24(p24Root('74', (r) => (fixSrcb(r), dup(r))), 'B'));
            record('74 phase24 rule 2 pass: a duplicate_of a closed (proven fixed) entry closes', cleanFor(ok, 'AUD-SRC-031') && cleanFor(ok, 'AUD-SRCB-002'), firstFail(ok, 'AUD-SRC'));
            const bad = withFiles(p24Files(null), () => runP24(p24Root('75', (r) => (fixSrcb(r), dup(r))), 'B'));
            const M = 'AUD-SRC-031 is duplicate_of AUD-SRCB-002, which is not closed';
            record('75 phase24 rule 2 fail: a duplicate_of an entry that is not closed (its proof is missing) does not close', hasFail(bad, M), firstFail(bad, M));
        }
        // 76-77. rule 3 (AC-02): an escalation whose operator response defers the entry to a named later phase
        {
            const escRoot = (name: string, words: string) =>
                p24Root(name, (r) => {
                    edit(r, 'findings/AUD-SRC-031.json', (d) => (d.escalation_ref = 'ESC-SRC-04'));
                    deferEsc(r, 'ESC-SRC-04', ['AUD-SRC-031'], words);
                });
            const ok = runP24(escRoot('76', 'Acknowledge. Decide in phase 29'), 'B');
            record('76 phase24 rule 3 pass: an escalation the operator deferred to a named later phase ("Decide in phase 29") covers the entry', cleanFor(ok, 'AUD-SRC-031'), firstFail(ok, 'AUD-SRC-031'));
            const ack = runP24(escRoot('77', 'Acknowledge continue'), 'B');
            const M = 'AUD-SRC-031 is candidate';
            record('77 phase24 rule 3 fail: an acknowledgement that names no later phase ("Acknowledge continue") does not close it', hasFail(ack, M), firstFail(ack, M));
        }
        // 78-79. rule 4 (AC-17): unreproduced is PENDING below D, FAILs at D, and closes at D only with a keep-open ruling
        {
            const unrep = (r: string, extra: Record<string, unknown> = {}) =>
                edit(r, 'findings/AUD-SRCB-002.json', (d) => {
                    d.status = 'candidate';
                    d.triage = { outcome: 'unreproduced', phase: '24', note: 'fixture: the trigger was modelled and the bug did not appear', ...extra };
                });
            const M = 'AUD-SRCB-002 unreproduced: listed for operator review (24-21)';
            const root = p24Root('78', (r) => unrep(r));
            const atC = runP24(root, 'C');
            const atD = runP24(root, 'D');
            const pendingAtC = atC.lines.some((l) => l.startsWith('PENDING ') && l.includes(M)) && cleanFor(atC, 'AUD-SRCB-002');
            record('78 phase24 rule 4 fail: an unreproduced entry with no ruling is PENDING at --through-wave C and FAILs at D', pendingAtC && hasFail(atD, M), `C pending=${pendingAtC} | D: ${firstFail(atD, M)}`);
            const kept = withFiles(gateFiles(), () =>
                runP24(
                    dPassRoot('79', (r) => {
                        unrep(r, { ruling_ref: P24_REVIEW });
                        putReview(r, { 'AUD-SRCB-002': pRuling('keep-open') });
                    }),
                    'D',
                ),
            );
            record('79 phase24 rule 4 pass: the same with a responded review record that rules keep-open passes at D', passes(kept), `${resultLine(kept)} ${firstFail(kept, 'FAIL')}`);
        }
        // 80-82. rule 5 (AC-04): a removal needs an operator ruling naming the ID; a re-graded entry is still judged
        {
            const removed = p24Pop({
                ids: ['AUD-SRCB-002'],
                group: { 'AUD-SRCB-002': 'B' },
                wave: { 'AUD-SRCB-002': 'A' },
                severity_at_freeze: { 'AUD-SRCB-002': 'S2' },
                removals: [{ id: 'AUD-SRC-031', ruling_ref: P24_REVIEW, note: 'fixture: removed by the operator' }],
            });
            const ok = runP24(p24Root('80', (r) => putReview(r, { 'AUD-SRC-031': pRuling('remove-from-population') }), removed), '0');
            record('80 phase24 rule 5 pass: a removals row citing a responded review record that names the ID keeps the frozen set (ids + removals)', passes(ok), firstFail(ok, 'FAIL'));
            const noRuling = runP24(p24Root('81', () => undefined, { ...removed, removals: [{ id: 'AUD-SRC-031', note: 'fixture: removed with no ruling' }] }), '0');
            const M = 'AUD-SRC-031 is removed without a recorded operator ruling that names it';
            record('81 phase24 rule 5 fail: a removals row with no operator ruling fails', hasFail(noRuling, M), firstFail(noRuling, M));
            const regraded = runP24(p24Root('82', () => undefined, p24Pop({ severity_at_freeze: { 'AUD-SRC-031': 'S1', 'AUD-SRCB-002': 'S2' } })), 'B');
            record('82 phase24 rule 5: a frozen entry S1 at the freeze and now graded S4 is still judged (fails while open)', hasFail(regraded, 'AUD-SRC-031 is candidate'), firstFail(regraded, 'AUD-SRC-031'));
        }
        // 83-84. rule 6 (AC-03): no open S0/S1 anywhere in the register outside fixed, verified or an operator deferral (final stage)
        {
            const open = withFiles(dPassFiles(), () =>
                runP24(
                    dPassRoot('83', (r) =>
                        edit(r, 'escalations/ESC-SRC-02.json', (d) => {
                            d.operator_response = null;
                            delete d.operator_response_recorded_at;
                        }),
                    ),
                    'D',
                ),
            );
            const M = 'AC-03: S1 AUD-SRC-029 is confirmed';
            record('83 phase24 rule 6 fail (AC-03): an open S1 outside the population with no operator deferral fails at D', hasFail(open, M), firstFail(open, M));
            const ok = withFiles(dPassFiles(), () => runP24(dPassRoot('84'), 'D'));
            record('84 phase24 rule 6 pass (AC-03): the same S1 deferred by its operator to a later phase passes at D', passes(ok) && !ok.lines.some((l) => l.includes('AC-03')), firstFail(ok, 'FAIL'));
        }
        // 85-86. rule 7 (AC-05): a fixed entry's test file carries its own closes-finding marker
        {
            const ok = withFiles(p24Files(P24_VALID), () => runP24(p24Root('85', fixSrcb), 'A'));
            record('85 phase24 rule 7 pass: a fixed entry whose test file carries "closes-finding: <ID>" closes', cleanFor(ok, 'AUD-SRCB-002') && passes(ok), firstFail(ok, 'FAIL'));
            const noMarker = withFiles({ [P24_TEST]: "it('fixture fixed case', () => {});\n", [P24_PROOF]: toJson(P24_VALID) }, () => runP24(p24Root('86', fixSrcb), 'A'));
            const M = 'does not carry the marker "closes-finding: AUD-SRCB-002"';
            record('86 phase24 rule 7 fail: a fixed entry whose test file lacks its closes-finding marker does not close (AC-05)', hasFail(noMarker, M), firstFail(noMarker, M));
        }
        // 87-88. rule 8 (AC-08): an addition cites a Phase 24 ruling and a decided Phase 24 card that lists it
        {
            const added = p24Pop({ additions: [{ id: 'AUD-SRC-030', ruling: 'D-02', card: 'OD-17', wave: 'A', severity: 'S2' }] });
            const ok = runP24(
                p24Root(
                    '87',
                    (r) => {
                        rule(r);
                        edit(r, 'decisions/OD-17.json', (d) => (d.findings = ['AUD-SRC-030']));
                    },
                    added,
                ),
                '0',
            );
            record('87 phase24 rule 8 pass: an addition citing D-02 and card OD-17 (decided in the Phase 24 shape, lists it) is accepted', passes(ok) && ok.lines.some((l) => l.startsWith('PENDING ') && l.includes('AUD-SRC-030')), firstFail(ok, 'FAIL'));
            const bad = runP24(p24Root('88', (r) => edit(r, 'decisions/OD-17.json', (d) => (d.findings = ['AUD-SRC-030'])), added), '0');
            const M = 'AUD-SRC-030: card OD-17 is not decided with a Phase 24 ruling_ref';
            record('88 phase24 rule 8 fail: an addition whose card is not ruled in Phase 24 fails', hasFail(bad, M), firstFail(bad, M));
        }
        // 89-90. rule 9 (AC-49): no SUSPECT tag or knownBug names an open population entry at the final stage
        {
            const REC = 'test/realpath/recordings/p24-fixture.jsonl';
            const tagged = withFiles(dPassFiles({ [REC]: '{"header":"fixture SUSPECT(AUD-SRCB-002)"}\n' }), () => runP24(dPassRoot('89'), 'D'));
            const M = 'names Phase 24 population entry AUD-SRCB-002';
            record('89 phase24 rule 9 fail (AC-49): a SUSPECT tag naming a population entry fails at D', hasFail(tagged, M), firstFail(tagged, M));
            const files = {
                ...gateFiles(),
                [P24_TEST]: kbFile([kbCall('AUD-SRCB-002', 'fixture-proven')]),
                [REC]: '{"header":"fixture SUSPECT(AUD-SRC-031)"}\n',
            };
            const allowed = withFiles(files, () =>
                runP24(
                    dPassRoot('90', (r) => {
                        edit(r, 'findings/AUD-SRCB-002.json', (d) => {
                            d.status = 'candidate';
                            d.triage = { outcome: 'unreproduced', phase: '24', note: 'fixture', test_id: 'AUD-SRCB-002', ruling_ref: P24_REVIEW, proven_claims: ['fixture-proven'], open_claims: ['fixture-open'] };
                        });
                        putReview(r, { 'AUD-SRCB-002': pRuling('keep-open') });
                        edit(r, 'findings/AUD-SRC-031.json', (d) => {
                            d.status = 'candidate';
                            delete d.triage;
                            d.escalation_ref = 'ESC-SRC-04';
                        });
                        deferEsc(r, 'ESC-SRC-04', ['AUD-SRC-031'], 'Acknowledge. Decide in phase 29');
                    }),
                    'D',
                ),
            );
            record('90 phase24 rule 9 pass (AC-49): an escalated entry may keep its SUSPECT tag and a keep-open entry its proven-claim knownBug at D', passes(allowed), `${resultLine(allowed)} ${firstFail(allowed, 'FAIL')}`);
        }
        // 91-96. rules 10-12 over synthetic commit records (no git repository needed)
        {
            const sha = 'a'.repeat(40);
            const commit = (body: string, parentCards: Record<string, boolean>, changedPaths = ['src/a.ts'], pinnedExists: Record<string, boolean> = {}): P24Commit => ({
                sha,
                subject: body.split('\n')[0],
                body,
                changedPaths,
                parentCards,
                pinnedExists,
            });
            const facts = (cards: Record<string, string[]>, pinned?: (s: string) => string[]): P24CommitFacts => ({ cardsFor: (id) => cards[id] ?? [], findingExists: () => true, pinnedProofProblems: pinned });
            const one = { 'AUD-TX-001': ['OD-17'] };
            const two = { 'AUD-BUY-002': ['OD-27', 'OD-6'] };
            const fx10 = 'behavior(24-05): bound the lock\n\nFixes AUD-TX-001 under card OD-17, ruling D-02.\n\nFixes: AUD-TX-001';
            const p10 = judgeCommits([commit(fx10, { 'OD-17': true })], facts(one));
            const cardless = judgeCommits([commit('behavior(24-06): static network\n\nAUD-TX-028 under D-52.\n\nFixes: AUD-TX-028', {})], facts({}));
            record('91 phase24 rule 10 pass (AC-45): a fix whose card is ruled in its parent tree passes; a card-less D-52 fix passes', p10.length === 0 && cardless.length === 0, JSON.stringify([...p10, ...cardless]));
            const undecided = judgeCommits([commit(fx10, { 'OD-17': false })], facts(one));
            const secondUndecided = judgeCommits([commit('behavior(24-10): intent row\n\nAUD-BUY-002, cards OD-27 and OD-6, D-12.\n\nFixes: AUD-BUY-002', { 'OD-27': true, 'OD-6': false })], facts(two));
            record(
                '92 phase24 rule 10 fail (AC-45): a fix whose card is undecided in the parent tree fails; a two-card finding whose second card is undecided fails',
                undecided.some((p) => p.msg.includes('fixes AUD-TX-001 before card OD-17 is ruled')) && secondUndecided.some((p) => p.msg.includes('before card OD-6 is ruled')) && !secondUndecided.some((p) => p.msg.includes('OD-27 is ruled')),
                JSON.stringify([...undecided, ...secondUndecided]),
            );
            const noCard = judgeCommits([commit('behavior(24-05): x\n\nFixes AUD-TX-001 per D-02.\n\nFixes: AUD-TX-001', { 'OD-17': true })], facts(one));
            const noD = judgeCommits([commit('behavior(24-05): x\n\nFixes AUD-TX-001 under OD-17.\n\nFixes: AUD-TX-001', { 'OD-17': true })], facts(one));
            const onlyOdRef = judgeCommits([commit('behavior(24-10): x\n\nAUD-BUY-002 under OD-27, D-12.\n\nFixes: AUD-BUY-002', { 'OD-27': true, 'OD-6': true })], facts(two));
            record(
                '93 phase24 rule 11 fail (AC-48): citing the finding but not its card, the card but no D-xx, or only the od_ref card of a two-card finding fails',
                noCard.some((p) => p.msg.includes('does not cite OD-17')) && noD.some((p) => p.msg.includes('does not cite a D-xx ruling ID')) && onlyOdRef.some((p) => p.msg.includes('does not cite OD-6')),
                JSON.stringify([...noCard, ...noD, ...onlyOdRef]),
            );
            const both = judgeCommits([commit('behavior(24-10): x\n\nAUD-BUY-002 under OD-27 and OD-6, D-12.\n\nFixes: AUD-BUY-002', { 'OD-27': true, 'OD-6': true })], facts(two));
            const trailerOnly = judgeCommits([commit('behavior(24-05): x\n\nAUD-TX-001.\n\nFixes: AUD-TX-001\nCo-Authored-By: OD-17 D-02', { 'OD-17': true })], facts(one));
            record(
                '94 phase24 rule 11 pass (AC-48): a fix citing both cards of a two-card finding and a D-xx passes; card IDs inside trailer lines do not count as prose',
                both.length === 0 && trailerOnly.some((p) => p.msg.includes('does not cite OD-17')),
                JSON.stringify([...both, ...trailerOnly]),
            );
            const pinnedOk = judgeCommits([commit('behavior(24-06): fail-closed guard\n\nContainment.\n\nPinned-by: test/unit/guard.test.ts', {}, ['src/guard.ts'], { 'test/unit/guard.test.ts': true })], facts({}));
            const testOnly = judgeCommits([commit('behavior(24-06): re-record\n\nRe-records AUD-TX-001 traces.', {}, ['test/realpath/recordings/x.jsonl'])], facts({}));
            record('95 phase24 rule 12 pass: a behavior commit changing src/ with Pinned-by: an existing test passes; a test-only behavior commit needs neither trailer', pinnedOk.length === 0 && testOnly.length === 0, JSON.stringify([...pinnedOk, ...testOnly]));
            const bare = judgeCommits([commit('behavior(24-06): guard\n\nNo trailer.', {}, ['scripts/x.ts'])], facts({}));
            const missingPin = judgeCommits([commit('behavior(24-06): guard\n\nPinned-by: test/unit/gone.test.ts', {}, ['src/guard.ts'], { 'test/unit/gone.test.ts': false })], facts({}));
            const noProof = judgeCommits(
                [commit('behavior(24-06): guard\n\nPinned-by: test/unit/guard.test.ts', {}, ['src/guard.ts'], { 'test/unit/guard.test.ts': true })],
                facts({}, () => ['no pinned proof record']),
            );
            record(
                '96 phase24 rule 12 fail: a src/scripts change with no Fixes: or Pinned-by: fails; a Pinned-by: naming no file fails; at D a pinned commit with no pinned proof fails',
                bare.some((p) => p.msg.includes('changes behavior without Fixes: or Pinned-by:')) && missingPin.some((p) => p.msg.includes('names no test file')) && noProof.some((p) => p.msg.includes('no pinned proof record')),
                JSON.stringify([...bare, ...missingPin, ...noProof]),
            );
        }
        // 97-98. rule 13: a passing GATE-RESULT.json for every earlier wave
        {
            const head = 'b'.repeat(40);
            const missing = judgeGateRecords('B', () => null, () => true);
            const failing = judgeGateRecords('C', (w) => ({ wave: w, head, verdict: w === 'B' ? 'fail' : 'pass' }), () => true);
            const foreign = judgeGateRecords('B', (w) => ({ wave: w, head, verdict: 'pass' }), () => false);
            record(
                '97 phase24 rule 13 fail: a missing earlier-wave GATE-RESULT.json, a failing one and one whose head is not an ancestor of HEAD fail',
                missing.some((p) => p.startsWith('wave A:')) && failing.some((p) => p.startsWith('wave B:') && p.includes('not pass')) && foreign.some((p) => p.includes('not an ancestor')),
                JSON.stringify([...missing, ...failing, ...foreign]),
            );
            const ok = judgeGateRecords('B', (w) => ({ wave: w, head, verdict: 'pass' }), () => true);
            const none = judgeGateRecords('A', () => null, () => true);
            const atD = judgeGateRecords('D', (w) => ({ wave: w, head, verdict: 'pass' }), () => true);
            record('98 phase24 rule 13 pass: a passing wave-A record satisfies --through-wave B; --through-wave A needs none; D needs A, B and C', ok.length === 0 && none.length === 0 && atD.length === 0 && judgeGateRecords('D', (w) => (w === 'C' ? null : { wave: w, head, verdict: 'pass' }), () => true).length === 1, JSON.stringify([...ok, ...none, ...atD]));
        }
        // 99. the commit rules are wired into the stage (a synthetic failing commit through the hooks' git adapter)
        {
            const bad: P24Commit = { sha: 'c'.repeat(40), subject: 'behavior(24-05): x', body: 'behavior(24-05): x\n\nno trailer', changedPaths: ['src/a.ts'], parentCards: {}, pinnedExists: {} };
            const res = runP24(p24Root('99'), '0', { ...P24_HOOKS, git: { behaviorCommits: () => [bad], isAncestor: () => true } });
            const M = 'ccccccc changes behavior without Fixes: or Pinned-by:';
            record('99 phase24 rules 10-12 run inside --stage phase24 through the git adapter seam', hasFail(res, M), firstFail(res, M));
        }
        // 100. R1 idempotency: two runs on an unchanged register print byte-identical output
        {
            const root = p24Root('100', fixSrcb);
            const [a, b] = withFiles(p24Files(P24_VALID), () => [runP24(root, 'C'), runP24(root, 'C')]);
            record('100 phase24 output is byte-identical across two runs on an unchanged register', a.lines.join('\n') === b.lines.join('\n') && a.code === b.code && a.lines.length > 1, `${a.lines.length}/${b.lines.length} lines`);
        }

        // 101-108. fixedBug (plan 24-02 Task 3): the scan, the per-finding rule and one claim per test
        {
            const ok = withFiles(p24Files(P24_VALID), () => runP24(p24Root('101', fixSrcb), 'A'));
            record('101 fixedBug: a fixed entry whose test file holds its fixedBug call and marker closes', passes(ok), firstFail(ok, 'FAIL'));
            const markerOnly = withFiles({ [P24_TEST]: `// closes-finding: AUD-SRCB-002\nit('fixture fixed case', () => {});\n`, [P24_PROOF]: toJson(P24_VALID) }, () => runP24(p24Root('102', fixSrcb), 'A'));
            const M = 'carries no fixedBug call carrying AUD-SRCB-002';
            record('102 fixedBug: a fixed entry with a marker but no fixedBug call carrying its ID does not close (AC-05)', hasFail(markerOnly, M), firstFail(markerOnly, M));
        }
        {
            const other = 'test/realpath/scenarios/p24-other.test.ts';
            const res = withFiles({ ...p24Files(P24_VALID), [other]: `import { fixedBug } from '../harness/fixedBug';\n${fbTest('cites a non-population finding', [fbCall('AUD-SRC-005', 'fixture-claim')])}` }, () =>
                runP24(p24Root('103', fixSrcb), 'A'),
            );
            const M = 'fixedBug(AUD-SRC-005) cites no Phase 24 population or addition entry';
            record('103 fixedBug: a call citing an ID outside the population fails', hasFail(res, M), firstFail(res, M));
        }
        {
            const conf = (r: string) =>
                edit(r, 'findings/AUD-SRC-031.json', (d) => {
                    d.status = 'confirmed';
                });
            const files = { ...p24Files(P24_VALID), 'test/realpath/scenarios/p24-early.test.ts': `${FB_IMPORT}\n${fbTest('converted too early', [fbCall('AUD-SRC-031', 'early-claim')])}` };
            const [atA, atB] = withFiles(files, () => [runP24(p24Root('104', (r) => (fixSrcb(r), conf(r))), 'A'), runP24(p24Root('104b', (r) => (fixSrcb(r), conf(r))), 'B')]);
            const M = 'fixedBug(AUD-SRC-031) cites an entry whose outcome is not yet a phase-24 fixed record';
            const pendA = atA.lines.some((l) => l.startsWith('PENDING ') && l.includes(M)) && !atA.lines.some((l) => l.startsWith('FAIL ') && l.includes(M));
            record('104 fixedBug: a call citing an entry not yet recorded fixed is PENDING below its wave (B) and FAILs at it', pendA && hasFail(atB, M), `A pending=${pendA} | B: ${firstFail(atB, M)}`);
        }
        {
            const f = 'test/realpath/scenarios/p24-alias.test.ts';
            const res = withFiles(
                {
                    [f]: `import { fixedBug as fb } from '../harness/fixedBug';\nexport { fixedBug } from '../harness/fixedBug';\nconst id = 'AUD-SRCB-002';\nit('computed id', (ctx) => {\n    fixedBug(ctx, id, { claim: 'x', correct: 1, actual: 1 });\n});\n`,
                },
                () => runCheckIn(fx.root, repo, 'triage'),
            );
            const ok =
                hasFail(res, 'use of the name fixedBug other than a direct call') &&
                hasFail(res, 're-export of the fixedBug module') &&
                hasFail(res, "fixedBug's second argument must be a string literal");
            record('105 fixedBug location guard (every stage): an aliased import, a re-export and a computed ID are refused', ok, firstFail(res, 'fixedBug'));
        }
        {
            const f = 'test/realpath/triage/AUD-SRC-002.test.ts';
            const res = withFiles({ [f]: `${FB_IMPORT}\n${fbTest('self-test literal in the triage folder', [fbCall('HARNESS-SELFTEST', 'selftest-x')])}` }, () => runCheckIn(fx.root, repo, 'triage'));
            const helper = 'test/realpath/scenarios/p24-helper.test.ts';
            const res2 = withFiles({ [helper]: `${FB_IMPORT}\nfunction check(ctx: any) {\n    fixedBug(ctx, 'HARNESS-SELFTEST', { claim: 'in-helper', correct: 1, actual: 1 });\n}\nit('calls a helper', (ctx) => check(ctx));\n` }, () => runCheckIn(fx.root, repo, 'triage'));
            record(
                '106 fixedBug location guard: HARNESS-SELFTEST inside the triage folder and a call outside any it/test callback are refused',
                hasFail(res, 'the reserved self-test literal may not be used inside') && hasFail(res2, 'must be called inside an it/test callback'),
                `${firstFail(res, 'reserved')} | ${firstFail(res2, 'callback')}`,
            );
        }
        {
            const f = 'test/realpath/scenarios/p24-shared.test.ts';
            const shared = withFiles({ [f]: `${FB_IMPORT}\n${fbTest('two claims share a test', [fbCall('HARNESS-SELFTEST', 'claim-one'), fbCall('HARNESS-SELFTEST', 'claim-two')])}` }, () => runCheckIn(fx.root, repo, 'triage'));
            const M = `${f} > two claims share a test: holds 2 fixedBug calls; put each claim in its own test`;
            const split = withFiles({ [f]: `${FB_IMPORT}\n${fbTest('claim one', [fbCall('HARNESS-SELFTEST', 'claim-one')])}${fbTest('claim two', [fbCall('HARNESS-SELFTEST', 'claim-two')])}` }, () => runCheckIn(fx.root, repo, 'triage'));
            record('107 one claim per test: two fixedBug calls in one it FAIL; the same claims split into two tests PASS (review L60)', hasFail(shared, M) && passes(split), `${firstFail(shared, 'holds')} | split ${split.code} ${firstFail(split, 'FAIL')}`);
        }
        {
            const f = 'test/realpath/scenarios/p24-forms.test.ts';
            const body = [
                FB_IMPORT,
                `it.each([1, 2])('each form %s', (n, ctx: any) => {\n    ${fbCall('HARNESS-SELFTEST', 'each-one')}\n    ${fbCall('HARNESS-SELFTEST', 'each-two')}\n});`,
                `test.only('only form', (ctx) => {\n    ${fbCall('HARNESS-SELFTEST', 'only-one')}\n    ${fbCall('HARNESS-SELFTEST', 'only-two')}\n});`,
                `it.concurrent('concurrent form', async (ctx) => {\n    ${fbCall('HARNESS-SELFTEST', 'conc-one')}\n    ${fbCall('HARNESS-SELFTEST', 'conc-two')}\n});`,
                '',
            ].join('\n');
            const res = withFiles({ [f]: body }, () => runCheckIn(fx.root, repo, 'triage'));
            const ok = ['each form %s', 'only form', 'concurrent form'].every((t) => hasFail(res, `${f} > ${t}: holds 2 fixedBug calls`));
            record('108 one claim per test covers it.each(...)(...), test.only and it.concurrent forms', ok, firstFail(res, 'holds'));
        }

        // 109-124. phase-24 triage records and set-triage.ts --phase 24 (plan 24-02 Task 4, cases (i)-(xv))
        {
            const st = (root: string, args: string[], extraRepo = true): Res => {
                const io = captureIo();
                const code = runSetTriage([...args, '--root', root, ...(extraRepo ? ['--repo', repo] : [])], io, { proofFacts: P24_FACTS });
                return { code, lines: [...io.lines, ...io.errLines] };
            };
            const ZF = 'test/realpath/triage/AUD-SRCB-002.test.ts';
            const zoneKb = (claim = 'p24-claim') => ({ [ZF]: kbFile([kbCall('AUD-SRCB-002', claim)]) });
            const srcb = (r: string, triage: Record<string, unknown>, status = 'confirmed') =>
                edit(r, 'findings/AUD-SRCB-002.json', (d) => {
                    d.status = status;
                    d.triage = { phase: '24', note: 'fixture phase-24 record', ...triage };
                });
            const ev = [{ type: 'code', ref: `src/b.ts:1@${fx.base}`, note: 'fixture: why' }];
            // (i) phase-24 confirmed with a knownBug call and test_id, no Phase 23 evidence tuple
            {
                const p24 = withFiles(zoneKb(), () => runCheckIn(mutate('109a', (r) => srcb(r, { outcome: 'confirmed', test_id: 'AUD-SRCB-002' })), repo, 'triage'));
                const p23 = withFiles(zoneKb(), () => runCheckIn(mutate('109b', (r) => srcb(r, { outcome: 'confirmed', test_id: 'AUD-SRCB-002', phase: '23' })), repo, 'triage'));
                record('109 (i) a phase-24 confirmed record with its knownBug call and test_id passes --stage triage with no Phase 23 evidence tuple (a phase-23 one still needs it)', passes(p24) && hasFail(p23, 'needs a run evidence tuple for AUD-SRCB-002'), `${firstFail(p24, 'FAIL')} | ${firstFail(p23, 'tuple')}`);
            }
            // (ii) a Phase 23 population ID with a phase-24 fixed record, its marker and a proof path whose file does not exist yet
            {
                const res = runCheckIn(
                    mutate('110', (r) =>
                        edit(r, 'findings/AUD-RAIL-001.json', (d) => {
                            d.status = 'fixed';
                            d.triage = { outcome: 'fixed', phase: '24', note: 'fixture: fixed in Phase 24', test_id: 'AUD-RAIL-001', proof: `${PHASE24_PROOFS_DIR}wave-A/AUD-RAIL-001.json` };
                        }),
                    ),
                    repo,
                    'triage',
                );
                record('110 (ii) a Phase 23 population entry with a phase-24 fixed record, its marker and a not-yet-written proof path passes --stage triage', passes(res), firstFail(res, 'FAIL'));
            }
            // (iii)-(iv) a phase-24 needs_fork record names one of PHASE24_FORK_CHECKS
            {
                const fork = (ref: string) => (r: string) => srcb(r, { outcome: 'confirmed', test_id: 'AUD-SRCB-002', needs_fork: true, fork_question: 'fixture: does the taxed token sell?', fork_ref: ref });
                const ok = withFiles(zoneKb(), () => runCheckIn(mutate('111', fork('D-34')), repo, 'triage'));
                record('111 (iii) a phase-24 needs_fork record with fork_ref D-34 passes --stage triage (no UFV entry needed)', passes(ok), firstFail(ok, 'FAIL'));
                const bad = withFiles(zoneKb(), () => runCheckIn(mutate('112', fork('D-99')), repo, 'triage'));
                const M = 'UFV-06, UFV-07, UFV-08, UFV-09, OD-14, D-34, D-42';
                record('112 (iv) fork_ref D-99 fails naming the allowed list', hasFail(bad, M), firstFail(bad, 'fork_ref'));
            }
            // (v) phase-24 confirmed without test_id
            {
                const res = withFiles(zoneKb(), () => runCheckIn(mutate('113', (r) => srcb(r, { outcome: 'confirmed' })), repo, 'triage'));
                const M = 'AUD-SRCB-002: outcome confirmed needs test_id';
                record('113 (v) a phase-24 confirmed record without test_id fails', hasFail(res, M), firstFail(res, M));
            }
            // (vi) phase-24 fixed with a missing proof is PENDING before its wave
            {
                const res = withFiles(p24Files(null), () => runP24(p24Root('114', fixSrcb), '0'));
                const M = `AUD-SRCB-002: proof file ${P24_PROOF} is missing`;
                record('114 (vi) a phase-24 fixed record with a missing proof file is PENDING before its wave in --stage phase24', hasPending(res, M), firstFail(res, M));
            }
            // (vii) verified without a proof file: set-triage refuses the promotion, and --stage phase24 fails it at its wave
            {
                const root = p24Root('115', fixSrcb);
                const refused = st(root, ['--id', 'AUD-SRCB-002', '--phase', '24', '--outcome', 'fixed', '--status', 'verified']);
                const res = withFiles(p24Files(null), () => runP24(p24Root('115b', (r) => (fixSrcb(r), edit(r, 'findings/AUD-SRCB-002.json', (d) => (d.status = 'verified')))), 'A'));
                const promoted = withFiles(p24Files(P24_VALID), () => st(p24Root('115c', fixSrcb), ['--id', 'AUD-SRCB-002', '--phase', '24', '--outcome', 'fixed', '--status', 'verified']));
                record(
                    '115 (vii) --status verified is refused without a proof record that passes for the ID; a verified entry with no proof file fails at its wave; with one it is promoted',
                    refused.code === 2 && refused.lines.some((l) => l.includes('--status verified refused: proof file')) && hasFail(res, 'proof file') && promoted.code === 0,
                    `refused=${refused.code} ${refused.lines.join(' ')} | ${firstFail(res, 'proof')} | promoted=${promoted.code} ${promoted.lines.join(' ')}`,
                );
            }
            // (viii)-(ix) phase-24 unreproduced: open_claims, a proven claim carried by its knownBug, no tuple, no ruling
            {
                const unrep = (claims: string[]) => (r: string) => srcb(r, { outcome: 'unreproduced', test_id: 'AUD-SRCB-002', proven_claims: claims, open_claims: ['fixture-open'] }, 'candidate');
                const ok = withFiles(zoneKb('p24-proven'), () => runCheckIn(mutate('116', unrep(['p24-proven'])), repo, 'triage'));
                record('116 (viii) a phase-24 unreproduced record (open_claims, a proven claim its knownBug carries, no tuple, no ruling_ref) passes --stage triage', passes(ok), firstFail(ok, 'FAIL'));
                const bad = withFiles(zoneKb('p24-proven'), () => runCheckIn(mutate('117', unrep(['p24-proven', 'not-carried'])), repo, 'triage'));
                const M = 'proven claim not-carried has no knownBug call';
                record('117 (ix) the same with a proven claim no knownBug call carries fails', hasFail(bad, M), firstFail(bad, M));
            }
            // (x)-(xi) phase-24 NOT-A-BUG
            {
                const ok = runCheckIn(mutate('118', (r) => srcb(r, { outcome: 'NOT-A-BUG', evidence: ev }, 'NOT-A-BUG')), repo, 'triage');
                record('118 (x) a phase-24 S2 NOT-A-BUG with evidence and no ruling passes --stage triage', passes(ok), firstFail(ok, 'FAIL'));
                const bad = runCheckIn(mutate('119', (r) => srcb(r, { outcome: 'NOT-A-BUG' }, 'NOT-A-BUG')), repo, 'triage');
                const M = 'AUD-SRCB-002: outcome NOT-A-BUG needs triage.evidence';
                record('119 (xi) a phase-24 NOT-A-BUG with no evidence fails', hasFail(bad, M), firstFail(bad, M));
            }
            // (xii)-(xiv) duplicates
            {
                const dup = (extra: Record<string, unknown>, top: string | null) => (r: string) =>
                    edit(r, 'findings/AUD-SRC-031.json', (d) => {
                        d.duplicate_of = top;
                        d.triage = { outcome: 'duplicate', phase: '24', note: 'fixture: the same defect', evidence: ev, ...extra };
                    });
                const ok = runCheckIn(mutate('120', dup({}, 'AUD-SRCB-002')), repo, 'triage');
                record('120 (xii) a phase-24 duplicate with duplicate_of and evidence passes --stage triage', passes(ok), firstFail(ok, 'FAIL'));
                const noTop = runCheckIn(mutate('121', dup({}, null)), repo, 'triage');
                record('121 (xiii) a phase-24 duplicate with no duplicate_of fails', hasFail(noTop, 'outcome duplicate needs a top-level duplicate_of'), firstFail(noTop, 'duplicate'));
                const p23 = runCheckIn(mutate('122', dup({ phase: '23' }, 'AUD-SRCB-002')), repo, 'triage');
                record('122 (xiv) a phase-23 record with outcome duplicate fails', hasFail(p23, 'outcome duplicate is valid only on a Phase 24 record'), firstFail(p23, 'duplicate'));
            }
            // (xv) --assertion-edit: weaker refused; a stricter entry from a gate reviewer is appended and accepted
            {
                const root = p24Root('123', fixSrcb);
                const entry = (verdict: string) => ({
                    claim: 'fixture-claim',
                    proof_correct_sha256: 'a'.repeat(64),
                    proof_actual_sha256: 'b'.repeat(64),
                    head_correct_sha256: 'c'.repeat(64),
                    head_actual_sha256: 'b'.repeat(64),
                    commits: ['d'.repeat(40)],
                    verdict,
                    reviewed_by: 'wave-A gate',
                    note: 'fixture: the edited correct value is stricter',
                });
                const weakFile = path.join(fx.tmp, 'edit-weaker.json');
                const strictFile = path.join(fx.tmp, 'edit-stricter.json');
                fs.writeFileSync(weakFile, JSON.stringify(entry('weaker')));
                fs.writeFileSync(strictFile, JSON.stringify(entry('stricter')));
                const before = fs.readFileSync(path.join(root, 'findings', 'AUD-SRCB-002.json'));
                const weak = st(root, ['--id', 'AUD-SRCB-002', '--phase', '24', '--outcome', 'fixed', '--assertion-edit', weakFile]);
                const untouched = fs.readFileSync(path.join(root, 'findings', 'AUD-SRCB-002.json')).equals(before);
                const strict = st(root, ['--id', 'AUD-SRCB-002', '--phase', '24', '--outcome', 'fixed', '--assertion-edit', strictFile]);
                const edits = getJson(root, 'findings/AUD-SRCB-002.json').triage.assertion_edits;
                const tri24 = withFiles(p24Files(P24_VALID), () => runCheckIn(root, repo, 'triage'));
                record(
                    '123 (xv) --assertion-edit with verdict weaker is refused and writes nothing; a stricter entry is appended in key order and passes --stage triage',
                    weak.code === 2 && weak.lines.some((l) => l.includes('a weaker assertion is diagnosed and returned as a gap')) && untouched && strict.code === 0 && Array.isArray(edits) && edits.length === 1 && Object.keys(edits[0]).join(',') === ASSERTION_EDIT_KEYS.join(',') && passes(tri24),
                    `weak=${weak.code} untouched=${untouched} strict=${strict.code} ${strict.lines.join(' ')} edits=${JSON.stringify(edits)} triage=${tri24.code} ${firstFail(tri24, 'FAIL')}`,
                );
            }
            // (xv-b) reviewer label: a Phase 25 wave gate (W1-W4) may record an edit; any other label is refused and writes nothing
            {
                const root = p24Root('123w', fixSrcb);
                const entry = (reviewed_by: string) => ({
                    claim: 'fixture-claim',
                    proof_correct_sha256: 'a'.repeat(64),
                    proof_actual_sha256: 'b'.repeat(64),
                    head_correct_sha256: 'a'.repeat(64),
                    head_actual_sha256: 'c'.repeat(64),
                    commits: ['d'.repeat(40)],
                    verdict: 'equivalent',
                    reviewed_by,
                    note: 'fixture: a rename to the same moved function',
                });
                const before = fs.readFileSync(path.join(root, 'findings', 'AUD-SRCB-002.json'));
                const refused = ['wave-W5 gate', 'wave-E gate', 'wave-W3', '25-17 executor'].map((label, i) => {
                    const f = path.join(fx.tmp, `edit-label-${i}.json`);
                    fs.writeFileSync(f, JSON.stringify(entry(label)));
                    return st(root, ['--id', 'AUD-SRCB-002', '--phase', '24', '--outcome', 'fixed', '--assertion-edit', f]);
                });
                const untouched = fs.readFileSync(path.join(root, 'findings', 'AUD-SRCB-002.json')).equals(before);
                const w3File = path.join(fx.tmp, 'edit-label-w3.json');
                fs.writeFileSync(w3File, JSON.stringify(entry('wave-W3 gate')));
                const w3 = st(root, ['--id', 'AUD-SRCB-002', '--phase', '24', '--outcome', 'fixed', '--assertion-edit', w3File]);
                const edits = getJson(root, 'findings/AUD-SRCB-002.json').triage.assertion_edits;
                const tri = withFiles(p24Files(P24_VALID), () => runCheckIn(root, repo, 'triage'));
                record(
                    '123w (xv-b) --assertion-edit accepts reviewed_by "wave-W3 gate" (Phase 25) and refuses wave-W5, wave-E, an unlabelled wave and a fix author, writing nothing',
                    refused.every((r) => r.code === 2 && r.lines.some((l) => l.includes('reviewed_by must be "wave-<W> gate"'))) && untouched && w3.code === 0 && Array.isArray(edits) && edits.length === 1 && edits[0].reviewed_by === 'wave-W3 gate' && passes(tri),
                    `refused=${refused.map((r) => r.code).join(',')} untouched=${untouched} w3=${w3.code} ${w3.lines.join(' ')} edits=${JSON.stringify(edits)} triage=${tri.code} ${firstFail(tri, 'FAIL')}`,
                );
            }
            // 124. set-triage.ts --phase 24 refusals and writes (run on throwaway fixture copies, never a real finding)
            {
                const root = mutate('124', () => undefined);
                const noTest = st(root, ['--id', 'AUD-SRCB-002', '--phase', '24', '--outcome', 'confirmed', '--note', 'n']);
                const d99 = st(root, ['--id', 'AUD-SRCB-002', '--phase', '24', '--outcome', 'confirmed', '--test-id', 'AUD-SRCB-002', '--needs-fork', '--fork-question', 'q', '--fork-ref', 'D-99', '--note', 'n']);
                const d34p23 = st(root, ['--id', 'AUD-SRCB-002', '--outcome', 'confirmed', '--test-id', 'AUD-SRCB-002', '--needs-fork', '--fork-question', 'q', '--fork-ref', 'D-34', '--note', 'n']);
                const dupP23 = st(root, ['--id', 'AUD-SRC-031', '--outcome', 'duplicate', '--duplicate-of', 'AUD-SRCB-002', '--evidence', JSON.stringify(ev[0]), '--note', 'n']);
                const unknownCanon = st(root, ['--id', 'AUD-SRC-031', '--phase', '24', '--outcome', 'duplicate', '--duplicate-of', 'AUD-SRC-099', '--evidence', JSON.stringify(ev[0]), '--note', 'n']);
                const dupCanon = st(root, ['--id', 'AUD-SRC-031', '--phase', '24', '--outcome', 'duplicate', '--duplicate-of', 'AUD-SRCB-001', '--evidence', JSON.stringify(ev[0]), '--note', 'n']);
                const odDiffers = st(root, ['--id', 'AUD-SRC-002', '--phase', '24', '--outcome', 'duplicate', '--duplicate-of', 'AUD-SRC-031', '--evidence', JSON.stringify(ev[0]), '--note', 'n']);
                const noEv = st(root, ['--id', 'AUD-SRC-031', '--phase', '24', '--outcome', 'duplicate', '--duplicate-of', 'AUD-SRCB-002', '--note', 'n']);
                const before = getJson(root, 'findings/AUD-SRC-031.json');
                const okDup = st(root, ['--id', 'AUD-SRC-031', '--phase', '24', '--outcome', 'duplicate', '--duplicate-of', 'AUD-SRCB-002', '--evidence', JSON.stringify(ev[0]), '--note', 'fixture: same defect']);
                const after = getJson(root, 'findings/AUD-SRC-031.json');
                const okFix = st(root, ['--id', 'AUD-SRCB-002', '--phase', '24', '--outcome', 'fixed', '--test-id', 'AUD-SRCB-002', '--proof', P24_PROOF, '--note', 'fixture: fixed']);
                const fixed = getJson(root, 'findings/AUD-SRCB-002.json');
                const s5 = (r: Res) => r.code === 2 && r.lines.some((l) => l.includes('PROTOCOL.md section 5'));
                const ok =
                    noTest.code === 2 && d99.code === 2 && d99.lines.some((l) => l.includes('UFV-06, UFV-07, UFV-08, UFV-09, OD-14, D-34, D-42')) && d34p23.code === 2 && dupP23.code === 2 &&
                    s5(unknownCanon) && s5(dupCanon) && s5(odDiffers) && noEv.code === 2 && okDup.code === 0 && after.duplicate_of === 'AUD-SRCB-002' && after.triage.phase === '24' && after.status === before.status &&
                    okFix.code === 0 && fixed.status === 'fixed' && fixed.triage.phase === '24' && fixed.triage.proof === P24_PROOF;
                record(
                    '124 set-triage.ts --phase 24: refuses confirmed without --test-id, fork_ref D-99 (naming the list), D-34 without --phase 24, duplicate without --phase 24, an unknown or duplicate canonical and a differing od_ref (naming PROTOCOL.md section 5), a duplicate without evidence; writes a duplicate (status kept) and a fixed record',
                    ok,
                    [noTest, d99, d34p23, dupP23, unknownCanon, dupCanon, odDiffers, noEv, okDup, okFix].map((r) => r.code).join(',') + ` dup=${after.duplicate_of} status ${before.status}->${after.status} fixed=${fixed.status}`,
                );
            }
        }

        // 125-137. validateProofRecord (plan 24-02 Task 6, review L61): closure and promotion judge contents, never a path
        {
            const v = (rec: any, facts: ProofFacts = P24_FACTS) => validateProofRecord(rec, facts, 'AUD-SRCB-002');
            const mut = (fn: (r: any) => void) => {
                const r = JSON.parse(JSON.stringify(P24_VALID));
                fn(r);
                return r;
            };
            record('125 validateProofRecord: the fixture record (exact Fixes: commits, provedAt, every claim, two labelled RED and two GREEN runs, clean wrappers, file hashes) is valid', v(P24_VALID).length === 0, JSON.stringify(v(P24_VALID)));
            const L0 = 'f'.repeat(40);
            const twoFix = p24Facts({ firstParent: [L0, P24_L], bodies: new Map([[L0, P24_FIX_BODY], [P24_L, P24_FIX_BODY]]) });
            const cases: [string, any, ProofFacts, string][] = [
                ['a wrong id', mut((r) => (r.id = 'AUD-SRC-031')), P24_FACTS, 'is not the expected AUD-SRCB-002'],
                ['result fail', mut((r) => (r.result = 'fail')), P24_FACTS, 'not pass'],
                ['fixCommits missing one Fixes: commit', P24_VALID, twoFix, 'are not exactly the commits carrying "Fixes: AUD-SRCB-002"'],
                ['a provedAt that is not the last fix commit', mut((r) => ((r.fixCommits = [L0, P24_L]), (r.provedAt = L0))), twoFix, 'is not the last fix commit'],
                ['a missing claim', mut((r) => (r.claims = [])), P24_FACTS, 'are not the fixedBug claims'],
                ['one RED run', mut((r) => (r.red = [r.red[0]])), P24_FACTS, 'red must hold exactly two runs'],
                ['a RED run with an unlabelled failure', mut((r) => (r.red[1].unlabelledFailures = ['TypeError: x'])), P24_FACTS, 'has unlabelled failures'],
                ['a GREEN run with a skipped test', mut((r) => (r.green[0].skipped = 1)), P24_FACTS, 'skipped 1'],
                ['a tampered test-file hash', mut((r) => (r.testFileSha256[P24_TEST] = '0'.repeat(64))), P24_FACTS, 'does not match its bytes'],
                ['a dirty wrapper verdict', mut((r) => (r.green[1].wrapper.telegramAllowed = 1)), P24_FACTS, 'wrapper verdict is not clean'],
            ];
            let i = 126;
            for (const [label, r, facts, want] of cases) {
                const p = v(r, facts);
                record(`${i++} validateProofRecord fails ${label} by name`, p.some((x) => x.includes(want)), JSON.stringify(p));
            }
        }
        {
            const noFix = { id: 'AUD-SRCB-002', kind: 'no-fix-commit', head: fx.head, result: 'no-fix-commit', startedAt: '2026-11-14T00:00:00.000Z', finishedAt: '2026-11-14T00:00:01.000Z' };
            const res = withFiles(p24Files(noFix), () => runP24(p24Root('136', fixSrcb), 'A'));
            const M = 'is a "no-fix-commit" record; this entry needs a finding record';
            record('136 a no-fix-commit record does not close a fixed entry (the record kind must match the outcome)', hasFail(res, M), firstFail(res, M));
        }
        {
            const changed = P24_TEST_TEXT.replace("correct: 1, actual: 1", "correct: 2, actual: 1");
            const headScan = scanFixedBugSource(P24_TEST, changed).calls[0];
            const M = 'AUD-SRCB-002 fixture-claim: assertion changed after its proof';
            const noEdit = withFiles({ ...p24Files(P24_VALID), [P24_TEST]: changed }, () => runP24(p24Root('137a', fixSrcb), 'A'));
            const withEdit = withFiles({ ...p24Files(P24_VALID), [P24_TEST]: changed }, () =>
                runP24(
                    p24Root('137b', (r) => {
                        fixSrcb(r);
                        edit(r, 'findings/AUD-SRCB-002.json', (d) => {
                            d.triage.assertion_edits = [
                                {
                                    claim: 'fixture-claim',
                                    proof_correct_sha256: p24Scanned.correctSha256,
                                    proof_actual_sha256: p24Scanned.actualSha256,
                                    head_correct_sha256: headScan.correctSha256,
                                    head_actual_sha256: headScan.actualSha256,
                                    commits: ['d'.repeat(40)],
                                    verdict: 'stricter',
                                    reviewed_by: 'wave-A gate',
                                    note: 'fixture: the edited value is stricter',
                                },
                            ];
                        });
                    }),
                    'A',
                ),
            );
            const deleted = withFiles({ ...p24Files(P24_VALID), [P24_TEST]: `${FB_IMPORT}\n// closes-finding: AUD-SRCB-002\n${fbTest('fixture fixed case', [fbCall('AUD-SRCB-002', 'other-claim')])}` }, () => runP24(p24Root('137c', fixSrcb), 'A'));
            record(
                '137 an assertion whose correct hash changed at HEAD fails without an assertion_edits entry and passes with a matching one; a deleted claim fails (review L357, AC-68)',
                hasFail(noEdit, M) && passes(withEdit) && hasFail(deleted, 'AUD-SRCB-002 fixture-claim: converted assertion removed after its proof'),
                `${firstFail(noEdit, M)} | with=${withEdit.code} ${firstFail(withEdit, 'FAIL')} | ${firstFail(deleted, 'removed')}`,
            );
        }

        // 138-139. D-61 late-flip rule: check.ts's own proof judge accepts a late-flip record and re-judges its codeCommits; Fix-code-in is a trailer, not prose
        {
            const P24_X = 'd'.repeat(40);
            const lateFacts = p24Facts({
                firstParent: [P24_X, P24_L],
                bodies: new Map([
                    [P24_X, 'behavior(24-05): fixture code commit\n\nAUD-SRC-031 under D-02.\n\nFixes: AUD-SRC-031'],
                    [P24_L, `${P24_FIX_BODY}\nFix-code-in: ${P24_X}`],
                ]),
                changedPathsOf: (s) => (s === P24_X ? ['src/b.ts'] : [P24_TEST]),
            });
            const lateHooks: CheckHooks = { ...P24_HOOKS, proofFacts: lateFacts };
            const ok = withFiles(p24Files({ ...P24_VALID, codeCommits: [P24_X] }), () => runP24(p24Root('138a', fixSrcb), 'A', lateHooks));
            const noCode = withFiles(p24Files(P24_VALID), () => runP24(p24Root('138b', fixSrcb), 'A', lateHooks));
            const M = 'codeCommits null are not exactly';
            record(
                '138 phase24 (D-61): a late-flip proof record whose codeCommits are its Fix-code-in commit closes the entry; the same record without codeCommits does not',
                cleanFor(ok, 'AUD-SRCB-002') && passes(ok) && hasFail(noCode, M),
                `${firstFail(ok, 'FAIL')} | ${firstFail(noCode, M)}`,
            );
            const lateCommit = (body: string): P24Commit => ({ sha: 'a'.repeat(40), subject: body.split('\n')[0], body, changedPaths: ['test/realpath/triage/AUD-TX-011.test.ts'], parentCards: { 'OD-54': true }, pinnedExists: {} });
            const cardsFacts: P24CommitFacts = { cardsFor: (id) => (id === 'AUD-TX-011' ? ['OD-54'] : []), findingExists: () => true };
            const good = judgeCommits([lateCommit(`behavior(24-07): convert AUD-TX-011 (late flip)\n\nAUD-TX-011 under OD-54, D-04, D-61; its code is in bbbbbbb.\n\nFixes: AUD-TX-011\nFix-code-in: ${'b'.repeat(40)}`)], cardsFacts);
            const trailerOnly = judgeCommits([lateCommit('behavior(24-07): convert AUD-TX-011\n\nAUD-TX-011.\n\nFixes: AUD-TX-011\nFix-code-in: OD-54 D-04')], cardsFacts);
            record(
                '139 phase24 rule 11 (AC-48, D-61): a late-flip commit citing its card and ruling in prose passes with its Fix-code-in trailer; a card or ruling written only on a Fix-code-in line is not prose',
                good.length === 0 && trailerOnly.some((p) => p.msg.includes('does not cite OD-54')) && trailerOnly.some((p) => p.msg.includes('a D-xx ruling ID')),
                JSON.stringify([...good, ...trailerOnly]),
            );
        }

        // 140-146. Operator ruling D-120 (d120.ts): after the D-120 commit a finding closes by its fix commit and a
        // failing-test commit before it (no proof record), rule 11 (AC-48) and the pinned proof record are skipped, and
        // no re-audit row is needed; at or before that commit every rule is exactly as before.
        {
            const ID = 'AUD-SRCB-002';
            const D_PRE = '1'.repeat(40);
            const D_RED = '2'.repeat(40);
            const D_FIX = '3'.repeat(40);
            const D_OTHER = '4'.repeat(40);
            type DC = { sha: string; subject: string; body: string };
            const preFix: DC = { sha: D_PRE, subject: 'behavior(24-17): earlier partial fix', body: `behavior(24-17): earlier partial fix\n\nFixes: ${ID}` };
            const red: DC = { sha: D_RED, subject: `test(24-18): ${ID} RED`, body: `test(24-18): ${ID} RED` };
            const fix: DC = { sha: D_FIX, subject: 'behavior(24-18): the fix', body: `behavior(24-18): the fix\n\nFixes: ${ID}` };
            const other: DC = { sha: D_OTHER, subject: 'test(24-18): an unrelated test', body: 'test(24-18): an unrelated test' };
            /** Synthetic facts: list order is ancestry; `afterSet` holds the commits after the anchor; `cites` maps a commit to the IDs its test files cite. */
            const dFacts = (commits: DC[], afterSet: string[], cites: Record<string, string[]>): D120Facts => ({
                commits,
                after: (s) => afterSet.includes(s),
                isAncestor: (a, b) => commits.findIndex((c) => c.sha === a) >= 0 && commits.findIndex((c) => c.sha === a) <= commits.findIndex((c) => c.sha === b),
                testFilesCiting: (s, id) => ((cites[s] ?? []).includes(id) ? [P24_TEST] : []),
            });
            const GOOD = dFacts([red, fix], [D_RED, D_FIX], { [D_RED]: [ID] });
            // 140. the pure D-120 closure judge
            {
                const ok = judgeD120Fix(ID, D_FIX, GOOD);
                const noRed = judgeD120Fix(ID, D_FIX, dFacts([fix], [D_FIX], {}));
                const wrongId = judgeD120Fix(ID, D_FIX, dFacts([red, fix], [D_RED, D_FIX], { [D_RED]: ['AUD-SRC-031'] }));
                const notTest = judgeD120Fix(ID, D_FIX, dFacts([{ ...red, subject: `behavior(24-18): ${ID} RED` }, fix], [D_RED, D_FIX], { [D_RED]: [ID] }));
                const redAfter = judgeD120Fix(ID, D_FIX, dFacts([fix, red], [D_RED, D_FIX], { [D_RED]: [ID] }));
                const redBeforeAnchor = judgeD120Fix(ID, D_FIX, dFacts([red, fix], [D_FIX], { [D_RED]: [ID] }));
                const fixAtAnchor = judgeD120Fix(ID, D_FIX, dFacts([red, fix], [], { [D_RED]: [ID] }));
                const alsoPre = judgeD120Fix(ID, D_FIX, dFacts([preFix, red, fix], [D_RED, D_FIX], { [D_RED]: [ID] }));
                const wrongSha = judgeD120Fix(ID, D_OTHER, GOOD);
                const shortSha = judgeD120Fix(ID, D_FIX.slice(0, 7), GOOD);
                const has = (p: string[], s: string) => p.some((x) => x.includes(s));
                record(
                    '140 D-120 judge: a fix after the anchor with a test( commit before it citing the ID closes (the RED test may predate the anchor); no test( commit, one citing another ID, a non-test( commit, a test after the fix, a fix at or before the anchor, an earlier fix commit, or a fix_commit that is not the fix commit does not',
                    ok.length === 0 && redBeforeAnchor.length === 0 &&
                        has(noRed, 'no test( commit before its first fix commit') && has(wrongId, 'no test( commit before') && has(notTest, 'no test( commit before') && has(redAfter, 'no test( commit before') &&
                        has(fixAtAnchor, 'no non-merge commit after the D-120 commit carries "Fixes: AUD-SRCB-002"') && has(alsoPre, 'also has fix commits at or before the D-120 commit') &&
                        has(wrongSha, 'is not a non-merge commit after the D-120 commit') && has(shortSha, 'must be the full 40-hex SHA'),
                    JSON.stringify({ ok, redBeforeAnchor, noRed, wrongId, notTest, redAfter, fixAtAnchor, alsoPre, wrongSha, shortSha }),
                );
            }
            // 140b. a failing test already in the tree before the first fix (a knownBug call naming the ID, e.g. Phase 23's
            // RED test) is the failing-test-first evidence; none there, or one naming another ID, is not
            {
                const base = dFacts([fix], [D_FIX], {});
                const pre = judgeD120Fix(ID, D_FIX, { ...base, knownBugTestsBefore: (s, id) => (s === D_FIX && id === ID ? [P24_TEST] : []) });
                const preNone = judgeD120Fix(ID, D_FIX, { ...base, knownBugTestsBefore: () => [] });
                const preOther = judgeD120Fix(ID, D_FIX, { ...base, knownBugTestsBefore: (s, id) => (id === 'AUD-SRC-031' ? [P24_TEST] : []) });
                record(
                    '140b D-120 judge: a knownBug test naming the ID in the tree before the first fix closes the finding without a new test( commit; none, or one naming another ID, does not',
                    pre.length === 0 && preNone.some((x) => x.includes('no test( commit before its first fix commit')) && preOther.some((x) => x.includes('no test( commit before')),
                    JSON.stringify({ pre, preNone, preOther }),
                );
            }
            const fixD120 = (fixCommit: string) => (r: string) =>
                edit(r, `findings/${ID}.json`, (d) => {
                    d.status = 'fixed';
                    d.triage = { outcome: 'fixed', phase: '24', note: 'fixture: fixed after D-120', test_id: ID, fix_commit: fixCommit };
                });
            const dHooks = (facts: D120Facts): CheckHooks => ({ ...P24_HOOKS, d120Facts: facts });
            const testOnly = { [P24_TEST]: P24_TEST_TEXT };
            // 141. --stage phase24 closes a D-120 record with no proof record; the same rules fail without the RED commit or with the fix at or before the anchor; a proof record that is present is still judged
            {
                const ok = withFiles(testOnly, () => runP24(p24Root('141a', fixD120(D_FIX)), 'A', dHooks(GOOD)));
                const noRed = withFiles(testOnly, () => runP24(p24Root('141b', fixD120(D_FIX)), 'A', dHooks(dFacts([fix], [D_FIX], {}))));
                const atAnchor = withFiles(testOnly, () => runP24(p24Root('141c', fixD120(D_FIX)), 'A', dHooks(dFacts([red, fix], [], { [D_RED]: [ID] }))));
                const proofStill = withFiles(testOnly, () => runP24(p24Root('141d', fixSrcb), 'A', dHooks(GOOD)));
                const noMarker = withFiles({ [P24_TEST]: P24_TEST_TEXT.replace('// closes-finding: AUD-SRCB-002', '// no marker') }, () => runP24(p24Root('141e', fixD120(D_FIX)), 'A', dHooks(GOOD)));
                record(
                    '141 phase24 (D-120): a fixed record naming fix_commit (no proof) closes with its fix commit after the anchor and a test( commit before it; it fails without the test( commit or with the fix at or before the anchor; a proof path still needs its valid proof file; the test marker rule still applies',
                    passes(ok) && cleanFor(ok, ID) && resultLine(ok).startsWith('RESULT PASS stage=phase24 through=A ') &&
                        hasFail(noRed, `${ID}: no test( commit before its first fix commit`) && hasFail(atAnchor, `${ID}: no non-merge commit after the D-120 commit`) &&
                        hasFail(proofStill, `${ID}: proof file ${P24_PROOF} is missing`) && hasFail(noMarker, 'closes-finding: AUD-SRCB-002'),
                    `${resultLine(ok)} ${firstFail(ok, 'FAIL')} | ${firstFail(noRed, 'test(')} | ${firstFail(atAnchor, 'D-120')} | ${firstFail(proofStill, 'proof file')} | ${firstFail(noMarker, 'closes-finding')}`,
                );
            }
            // 142. --stage triage: fix_commit replaces proof on a phase-24 fixed record only; never both, never malformed, never on another record
            {
                const ok = withFiles(testOnly, () => runCheckIn(p24Root('142a', fixD120(D_FIX)), repo, 'triage'));
                const both = withFiles(testOnly, () => runCheckIn(p24Root('142b', (r) => (fixD120(D_FIX)(r), edit(r, `findings/${ID}.json`, (d) => (d.triage.proof = P24_PROOF)))), repo, 'triage'));
                const bad = withFiles(testOnly, () => runCheckIn(p24Root('142c', fixD120('abc1234')), repo, 'triage'));
                const neither = withFiles(testOnly, () => runCheckIn(p24Root('142d', (r) => (fixD120(D_FIX)(r), edit(r, `findings/${ID}.json`, (d) => delete d.triage.fix_commit))), repo, 'triage'));
                const onConfirmed = runCheckIn(p24Root('142e', (r) => edit(r, `findings/${ID}.json`, (d) => (d.triage = { outcome: 'unreproduced', phase: '24', note: 'fixture', fix_commit: D_FIX }))), repo, 'triage');
                record(
                    '142 triage (D-120): a phase-24 fixed record with fix_commit and no proof passes; proof and fix_commit together, a short fix_commit, neither, or fix_commit on a non-fixed record fail',
                    passes(ok) && hasFail(both, 'not both') && hasFail(bad, 'must be the full 40-hex SHA of the fix commit') && hasFail(neither, 'a phase-24 fixed record needs proof') && hasFail(onConfirmed, 'fix_commit is recorded only on a phase-24 fixed record'),
                    `${firstFail(ok, 'FAIL')} | ${firstFail(both, 'both')} | ${firstFail(bad, 'fix_commit')} | ${firstFail(neither, 'needs proof')} | ${firstFail(onConfirmed, 'fix_commit')}`,
                );
            }
            // 143. rules 10-12 after the anchor: no AC-48 citation and no pinned proof record; rule 10 and the Fixes:/Pinned-by: containment stay
            {
                const S = 'a'.repeat(40);
                const c = (body: string, parentCards: Record<string, boolean>, changedPaths = ['src/a.ts'], pinnedExists: Record<string, boolean> = {}): P24Commit => ({ sha: S, subject: body.split('\n')[0], body, changedPaths, parentCards, pinnedExists });
                const f = (after: boolean | undefined, pinned?: (s: string) => string[]): P24CommitFacts => ({
                    cardsFor: (id) => (id === 'AUD-TX-001' ? ['OD-17'] : []),
                    findingExists: () => true,
                    pinnedProofProblems: pinned,
                    afterD120: after === undefined ? undefined : () => after,
                });
                const plain = c('behavior(24-18): bound the lock\n\nThe plain message.\n\nFixes: AUD-TX-001', { 'OD-17': true });
                const pinnedC = c('behavior(24-18): guard\n\nPinned-by: test/unit/guard.test.ts', {}, ['src/guard.ts'], { 'test/unit/guard.test.ts': true });
                const noProof = () => ['no pinned proof record'];
                const after = [...judgeCommits([plain], f(true)), ...judgeCommits([pinnedC], f(true, noProof))];
                const before = judgeCommits([plain], f(false));
                const absent = judgeCommits([plain], f(undefined));
                const beforePinned = judgeCommits([pinnedC], f(false, noProof));
                const unruled = judgeCommits([c('behavior(24-18): x\n\nFixes: AUD-TX-001', { 'OD-17': false })], f(true));
                const bare = judgeCommits([c('behavior(24-18): guard\n\nNo trailer.', {}, ['scripts/x.ts'])], f(true));
                const missingPin = judgeCommits([c('behavior(24-18): guard\n\nPinned-by: test/unit/gone.test.ts', {}, ['src/guard.ts'], { 'test/unit/gone.test.ts': false })], f(true));
                record(
                    '143 rules 10-12 (D-120): after the anchor a fix with a plain message and a pinned commit with no pinned proof pass; at or before it (or with no switch) both still fail; after it an unruled card, a bare behavior commit and a Pinned-by naming no file still fail',
                    after.length === 0 && before.some((p) => p.msg.includes('does not cite OD-17')) && absent.some((p) => p.msg.includes('does not cite OD-17')) && beforePinned.some((p) => p.msg.includes('no pinned proof record')) &&
                        unruled.some((p) => p.msg.includes('before card OD-17 is ruled')) && bare.some((p) => p.msg.includes('changes behavior without Fixes: or Pinned-by:')) && missingPin.some((p) => p.msg.includes('names no test file')),
                    JSON.stringify({ after, before, beforePinned, unruled, bare, missingPin }),
                );
            }
            // 144. ledger (AC-32) on the fixture git history: a change after the anchor needs no re-audit row; a change at or before it still does
            {
                const runH = (root: string, stage: Stage, anchor: string): Res => {
                    const io = captureIo();
                    const code = run(['--stage', stage, '--root', root, '--repo', repo], io, { d120Anchor: anchor });
                    return { code, lines: [...io.lines, ...io.errLines] };
                };
                const noReaudit = mutate('144a', (r) => edit(r, 'ledger/SRCB.json', (d) => delete d[0].re_audit));
                const finAfter = runH(noReaudit, 'final', fx.base);
                const finAt = runH(noReaudit, 'final', fx.head);
                const finNone = runCheckIn(noReaudit, repo, 'final');
                const M = 'a re_audit entry must end at its last-change SHA';
                const stale = mutate('144b', (r) => edit(r, 'ledger/SRC.json', (d) => (d.find((x: any) => x.path === 'src/sub/n.ts').audited_sha = fx.base)));
                const memAfter = runH(stale, 'partial', fx.base);
                const memAt = runH(stale, 'partial', fx.head);
                const N = 'file added after audit_base_sha must be audited at its last-change SHA';
                record(
                    '144 ledger (D-120): a file changed after the anchor passes final with no re_audit entry and a row for a file added after it passes membership; with the anchor at the change (or unresolved) both still fail',
                    passes(finAfter) && hasFail(finAt, M) && hasFail(finNone, M) && passes(memAfter) && hasFail(memAt, N),
                    `${firstFail(finAfter, 'FAIL')} | ${firstFail(finAt, M)} | ${firstFail(finNone, M)} | ${firstFail(memAfter, 'FAIL')} | ${firstFail(memAt, N)}`,
                );
            }
            // 145. set-triage.ts --fix-commit (D-120): written and promoted to verified only when the D-120 judge accepts it
            {
                const stD = (root: string, args: string[], facts: D120Facts): Res => {
                    const io = captureIo();
                    const code = runSetTriage([...args, '--root', root, '--repo', repo], io, { proofFacts: P24_FACTS, d120Facts: facts });
                    return { code, lines: [...io.lines, ...io.errLines] };
                };
                const base = ['--id', ID, '--phase', '24', '--outcome', 'fixed', '--test-id', ID, '--note', 'fixture: fixed after D-120'];
                const root = p24Root('145a');
                const wrote = stD(root, [...base, '--fix-commit', D_FIX], GOOD);
                const rec = getJson(root, `findings/${ID}.json`);
                const written = wrote.code === 0 && rec.status === 'fixed' && rec.triage.fix_commit === D_FIX && !('proof' in rec.triage);
                const promoted = stD(root, [...base, '--status', 'verified'], GOOD);
                const verified = promoted.code === 0 && getJson(root, `findings/${ID}.json`).status === 'verified';
                const root2 = p24Root('145b');
                const noRed = stD(root2, [...base, '--fix-commit', D_FIX], dFacts([fix], [D_FIX], {}));
                const both = stD(root2, [...base, '--fix-commit', D_FIX, '--proof', P24_PROOF], GOOD);
                const p23 = stD(root2, ['--id', ID, '--outcome', 'fixed', '--fix-commit', D_FIX, '--note', 'x'], GOOD);
                const shortSha = stD(root2, [...base, '--fix-commit', 'abc1234'], GOOD);
                const untouched = getJson(root2, `findings/${ID}.json`).status !== 'fixed';
                const root3 = p24Root('145c');
                stD(root3, [...base, '--fix-commit', D_FIX], GOOD);
                const refusedVerify = stD(root3, [...base, '--status', 'verified'], dFacts([fix], [D_FIX], {}));
                const err = (r: Res, s: string) => r.code === 2 && r.lines.some((l) => l.includes(s));
                record(
                    '145 set-triage.ts --fix-commit (D-120): writes fix_commit with no proof and promotes it to verified when the judge accepts it; refuses no test( commit, proof plus fix_commit, a phase-23 record and a short SHA, and refuses verified when the judge does not accept it',
                    written && verified && err(noRed, 'fix_commit refused (D-120)') && err(both, 'not both') && err(p23, 'valid only with --phase 24 --outcome fixed') && err(shortSha, 'must be a full 40-hex commit SHA') && untouched && err(refusedVerify, 'fix_commit refused (D-120)'),
                    `wrote=${wrote.code} ${JSON.stringify(rec.triage)} promoted=${promoted.code} noRed=${noRed.code} both=${both.code} p23=${p23.code} short=${shortSha.code} untouched=${untouched} refusedVerify=${refusedVerify.code} ${[...noRed.lines, ...refusedVerify.lines].join(' / ')}`,
                );
            }
            // 146. the real adapters on a throwaway git repository: d120Switch resolves the anchor and orders commits; d120GitFacts reads the fix and RED commits
            {
                const g = path.join(fx.tmp, 'd120-repo');
                const hooksDir = path.join(fx.tmp, 'nohooks');
                fs.mkdirSync(g, { recursive: true });
                sh(g, ['init', '-q', '-b', 'main'], hooksDir);
                const commitAll = (msg: string) => {
                    sh(g, ['add', '-A'], hooksDir);
                    sh(g, ['commit', '-q', '-m', msg], hooksDir);
                    return sh(g, ['rev-parse', 'HEAD'], hooksDir);
                };
                put(g, 'src/x.ts', 'export const x = 1;\n');
                const c0 = commitAll('chore: base');
                put(g, 'docs/d.md', '# anchor\n');
                const c1 = commitAll('docs(24): the anchor');
                put(g, 'test/realpath/x.test.ts', `// ${ID} RED: the bug\n`);
                put(g, 'test/realpath/y.test.ts', '// AUD-SRCB-0021 is not the ID\n');
                const c2 = commitAll(`test(24-18): ${ID} RED`);
                put(g, 'src/x.ts', 'export const x = 2;\n');
                const c3 = commitAll(`behavior(24-18): the fix\n\nFixes: ${ID}`);
                const sw = d120Switch(g, c1.slice(0, 7));
                const swNone = d120Switch(g, '0000000');
                const order = sw.anchor === c1 && sw.after(c2) && sw.after(c3) && !sw.after(c1) && !sw.after(c0) && !sw.after(c2.slice(0, 7)) && swNone.anchor === null && !swNone.after(c3);
                const facts = d120GitFacts(g, c0, sw);
                const cites = JSON.stringify(facts.testFilesCiting(c2, ID)) === JSON.stringify(['test/realpath/x.test.ts']) && facts.testFilesCiting(c3, ID).length === 0;
                const ok = judgeD120Fix(ID, c3, facts);
                const redPreAnchor = judgeD120Fix(ID, c3, d120GitFacts(g, c0, d120Switch(g, c2)));
                const fixAtAnchor = judgeD120Fix(ID, c3, d120GitFacts(g, c0, d120Switch(g, c3)));
                const unresolved = judgeD120Fix(ID, c3, d120GitFacts(g, c0, swNone));
                record(
                    '146 d120Switch/d120GitFacts on a real git repository: the anchor resolves from its short SHA and only later commits are after it (an unresolvable anchor relaxes nothing); the RED commit cites the ID by whole token; the fix closes, also with the RED commit before the anchor, and not with the anchor at the fix or unresolved',
                    order && cites && facts.commits.length === 3 && ok.length === 0 && redPreAnchor.length === 0 && fixAtAnchor.some((p) => p.includes('no non-merge commit after')) && unresolved.some((p) => p.includes('no non-merge commit after')),
                    JSON.stringify({ order, cites, n: facts.commits.length, ok, redPreAnchor, fixAtAnchor, unresolved }),
                );
            }
            // 147-149. Plan 25-01 (PROTOCOL.md section 11): the Phase 25 closure record {outcome fixed, phase "25", note,
            // fix_commit}: fix_commit is in HEAD's history and its message has the line "Fixes: <ID>"; nothing else is needed.
            // 147. the judge over the real adapter on a throwaway git repository
            {
                const g = path.join(fx.tmp, 'p25-repo');
                const hooksDir = path.join(fx.tmp, 'nohooks');
                fs.mkdirSync(g, { recursive: true });
                sh(g, ['init', '-q', '-b', 'main'], hooksDir);
                const commitAll = (msg: string) => {
                    sh(g, ['add', '-A'], hooksDir);
                    sh(g, ['commit', '-q', '-m', msg], hooksDir);
                    return sh(g, ['rev-parse', 'HEAD'], hooksDir);
                };
                put(g, 'src/x.ts', 'export const x = 1;\n');
                const c0 = commitAll('chore: base (the freeze)');
                put(g, 'src/x.ts', 'export const x = 2;\n');
                const c1 = commitAll(`chore(25-01): the fix\n\nThe body.\n\nFixes: ${ID}`);
                put(g, 'docs/d.md', `# mentions ${ID} but has no Fixes line\n`);
                const c2 = commitAll(`docs(25-01): about ${ID}`);
                put(g, 'src/y.ts', 'export const y = 1;\n');
                const c3 = commitAll('chore(25-01): fixes another finding\n\nFixes: AUD-SRCB-0021');
                put(g, 'src/z.ts', 'export const z = 1;\n');
                const c4 = commitAll(`chore(25-01): an inline mention is not the line\n\nThis Fixes: ${ID} sits inside a sentence.`);
                sh(g, ['checkout', '-q', '-b', 'side'], hooksDir);
                put(g, 'src/side.ts', 'export const side = 1;\n');
                const cs = commitAll(`chore(25-01): an unmerged fix\n\nFixes: ${ID}`);
                sh(g, ['checkout', '-q', 'main'], hooksDir);
                const facts = d120GitFacts(g, c0, d120Switch(g, c0));
                const ok = judgePhase25Fix(ID, c1, facts);
                const noLine = judgePhase25Fix(ID, c2, facts);
                const otherId = judgePhase25Fix(ID, c3, facts);
                const inline = judgePhase25Fix(ID, c4, facts);
                const offHistory = judgePhase25Fix(ID, cs, facts);
                const atFreeze = judgePhase25Fix(ID, c0, facts);
                const shortSha = judgePhase25Fix(ID, c1.slice(0, 7), facts);
                const missing = judgePhase25Fix(ID, undefined, facts);
                const has = (p: string[], s: string) => p.length === 1 && p[0].includes(s);
                const NOLINE = `has no line "Fixes: ${ID}"`;
                const OFF = "is not a non-merge commit in HEAD's history after the Phase 24 freeze";
                record(
                    '147 Phase 25 judge (judgePhase25Fix over d120GitFacts on a real git repository): a commit in HEAD\'s history with the line "Fixes: <ID>" stands; no Fixes line, a Fixes line for another ID, an inline mention, a commit on an unmerged branch, the freeze commit itself, a short SHA or none does not',
                    ok.length === 0 && has(noLine, NOLINE) && has(otherId, NOLINE) && has(inline, NOLINE) && has(offHistory, OFF) && has(atFreeze, OFF) && has(shortSha, 'must be the full 40-hex SHA') && has(missing, 'must be the full 40-hex SHA'),
                    JSON.stringify({ ok, noLine, otherId, inline, offHistory, atFreeze, shortSha, missing }),
                );
            }
            const fixP25 = (over: Record<string, unknown>, status = 'fixed') => (r: string) =>
                edit(r, `findings/${ID}.json`, (d) => {
                    d.status = status;
                    d.triage = { outcome: 'fixed', phase: '25', note: 'fixture: fixed in Phase 25', fix_commit: D_FIX, ...over };
                });
            const runTriageH = (root: string, hooks: CheckHooks): Res => {
                const io = captureIo();
                const code = run(['--stage', 'triage', '--root', root, '--repo', repo], io, hooks);
                return { code, lines: [...io.lines, ...io.errLines] };
            };
            // 148. --stage triage judges a phase-25 record by its fix commit only
            {
                const ok = runTriageH(p24Root('148a', fixP25({})), dHooks(GOOD));
                const noLine = runTriageH(p24Root('148b', fixP25({ fix_commit: D_RED })), dHooks(GOOD));
                const offHistory = runTriageH(p24Root('148c', fixP25({ fix_commit: D_OTHER })), dHooks(GOOD));
                const shortSha = runTriageH(p24Root('148d', fixP25({ fix_commit: 'abc1234' })), dHooks(GOOD));
                const missing = runTriageH(p24Root('148e', (r) => (fixP25({})(r), edit(r, `findings/${ID}.json`, (d) => delete d.triage.fix_commit))), dHooks(GOOD));
                const notFixed = runTriageH(p24Root('148f', fixP25({ outcome: 'confirmed', test_id: ID }, 'confirmed')), dHooks(GOOD));
                const unknownPhase = runTriageH(p24Root('148g', fixP25({ phase: '26' })), dHooks(GOOD));
                record(
                    '148 triage (Phase 25 closure record): a phase-25 fixed record whose fix_commit is in HEAD\'s history with "Fixes: <ID>" passes with no proof, rail_test, closes-finding marker or run evidence; no Fixes line, a commit outside the history, a short SHA, no fix_commit, an outcome other than fixed, or phase "26" fails',
                    passes(ok) && cleanFor(ok, ID) &&
                        hasFail(noLine, `${ID}: triage.fix_commit ${D_RED.slice(0, 7)} has no line "Fixes: ${ID}"`) &&
                        hasFail(offHistory, "is not a non-merge commit in HEAD's history") &&
                        hasFail(shortSha, 'must be the full 40-hex SHA') &&
                        hasFail(missing, 'a phase-25 fixed record needs fix_commit') &&
                        hasFail(notFixed, 'a phase-25 record is a Phase 25 closure record, outcome fixed only') &&
                        hasFail(unknownPhase, 'must be the string "23", "24" or "25"'),
                    `${firstFail(ok, 'FAIL')} | ${firstFail(noLine, 'Fixes')} | ${firstFail(offHistory, 'history')} | ${firstFail(shortSha, '40-hex')} | ${firstFail(missing, 'needs fix_commit')} | ${firstFail(notFixed, 'closure record')} | ${firstFail(unknownPhase, 'triage.phase')}`,
                );
            }
            // 149. set-triage.ts --phase 25: written only as {outcome fixed, phase "25", note, fix_commit[, test_id]} and only when the judge accepts the commit
            {
                const stP = (root: string, args: string[], facts: D120Facts = GOOD): Res => {
                    const io = captureIo();
                    const code = runSetTriage([...args, '--root', root, '--repo', repo], io, { d120Facts: facts });
                    return { code, lines: [...io.lines, ...io.errLines] };
                };
                const base = ['--id', ID, '--phase', '25', '--outcome', 'fixed', '--note', 'fixture: fixed in Phase 25'];
                const root = p24Root('149a');
                const wrote = stP(root, [...base, '--fix-commit', D_FIX]);
                const rec = getJson(root, `findings/${ID}.json`);
                const written = wrote.code === 0 && rec.status === 'fixed' && JSON.stringify(rec.triage) === JSON.stringify({ outcome: 'fixed', phase: '25', note: 'fixture: fixed in Phase 25', fix_commit: D_FIX });
                const judged = runTriageH(root, dHooks(GOOD));
                const withTest = stP(p24Root('149b'), [...base, '--fix-commit', D_FIX, '--test-id', ID]);
                const root2 = p24Root('149c');
                const before2 = fs.readFileSync(path.join(root2, 'findings', `${ID}.json`), 'utf8');
                const noFix = stP(root2, base);
                const notFixed = stP(root2, ['--id', ID, '--phase', '25', '--outcome', 'confirmed', '--fix-commit', D_FIX, '--note', 'x']);
                const noLine = stP(root2, [...base, '--fix-commit', D_RED]);
                const offHistory = stP(root2, [...base, '--fix-commit', D_OTHER]);
                const shortSha = stP(root2, [...base, '--fix-commit', 'abc1234']);
                const withProof = stP(root2, [...base, '--fix-commit', D_FIX, '--proof', P24_PROOF]);
                const withStatus = stP(root2, [...base, '--fix-commit', D_FIX, '--status', 'verified']);
                const noNote = stP(root2, ['--id', ID, '--phase', '25', '--outcome', 'fixed', '--fix-commit', D_FIX]);
                const untouched = fs.readFileSync(path.join(root2, 'findings', `${ID}.json`), 'utf8') === before2;
                const err = (r: Res, s: string) => r.code === 2 && r.lines.some((l) => l.includes(s));
                const ONLY = '--phase 25 is accepted only with --outcome fixed --fix-commit <sha>';
                record(
                    '149 set-triage.ts --phase 25: writes exactly {outcome fixed, phase "25", note, fix_commit} (status fixed; --test-id optional) and check.ts --stage triage passes it; refuses no --fix-commit, another outcome, a commit with no Fixes line or outside the history, a short SHA, --proof, --status and a missing note, writing nothing',
                    written && passes(judged) && withTest.code === 0 && err(noFix, ONLY) && err(notFixed, ONLY) &&
                        err(noLine, 'fix_commit refused (Phase 25 closure record)') && err(noLine, `has no line "Fixes: ${ID}"`) &&
                        err(offHistory, "is not a non-merge commit in HEAD's history") && err(shortSha, 'must be a full 40-hex commit SHA') &&
                        err(withProof, 'refused: --proof') && err(withStatus, '--status is not accepted with --phase 25') && err(noNote, '--note is required') && untouched,
                    `wrote=${wrote.code} ${JSON.stringify(rec.triage)} judged=${firstFail(judged, 'FAIL')} withTest=${withTest.code} noFix=${noFix.code} notFixed=${notFixed.code} noLine=${noLine.code} off=${offHistory.code} short=${shortSha.code} proof=${withProof.code} status=${withStatus.code} noNote=${noNote.code} untouched=${untouched} ${[...noLine.lines, ...withProof.lines].join(' / ')}`,
                );
            }
        }

        // Corrected fixture passes every stage
        const stages = STAGES.filter((st) => st !== 'phase24').map((st) => ({ st, res: runCheckIn(fx.root, repo, st) }));
        const allPass = stages.every((x) => passes(x.res) && !x.res.lines.some((l) => l.startsWith('PENDING ')));
        record(
            'FX corrected fixture passes partial, triage, consolidation and final with no PENDING',
            allPass,
            stages.map((x) => `${x.st}=${x.res.code}${passes(x.res) ? '' : ' ' + firstFail(x.res, 'FAIL')}`).join(' '),
        );
        // Render is byte-deterministic and independent of the output folder
        {
            const o1 = path.join(fx.tmp, 'render1');
            const o2 = path.join(fx.tmp, 'render2', 'nested');
            const io1 = captureIo();
            const io2 = captureIo();
            const c1 = runRender(['--root', fx.root, '--repo', repo, '--out', o1], io1);
            const c2 = runRender(['--root', fx.root, '--repo', repo, '--out', o2], io2);
            const same = (n: string) => fs.existsSync(path.join(o1, n)) && fs.readFileSync(path.join(o1, n)).equals(fs.readFileSync(path.join(o2, n)));
            const text = c1 === 0 ? fs.readFileSync(path.join(o1, 'AUDIT-FINDINGS.md'), 'utf8') : '';
            const dec = c1 === 0 ? fs.readFileSync(path.join(o1, 'OPERATOR-DECISIONS.md'), 'utf8') : '';
            const content = ['ESC-PRE-01', 'AUD-RAIL-001', 'PN-001', '| RC-10 |'].every((s) => text.includes(s)) && dec.includes('OD-21') && !text.includes(fx.tmp) && !text.includes(fx.tmp.replace(/\\/g, '/'));
            record('RD render.ts is byte-identical across runs and output folders', c1 === 0 && c2 === 0 && same('AUDIT-FINDINGS.md') && same('OPERATOR-DECISIONS.md') && content, `exit ${c1}/${c2}`);
        }
    } catch (e) {
        record('XX self-test crashed', false, e instanceof Error ? e.stack ?? e.message : String(e));
    } finally {
        fs.rmSync(fx.tmp, { recursive: true, force: true });
    }
    for (const r of results) io.out(`${r.ok ? 'PASS' : 'FAIL'} case ${r.name} :: ${r.detail}`);
    const cases = results.filter((r) => /^\d\d /.test(r.name));
    const ok = results.every((r) => r.ok) && cases.length >= 14;
    io.out(`SELF-TEST: ${ok ? 'PASS' : 'FAIL'} ${results.filter((r) => r.ok).length}/${results.length} (${cases.length} failure cases, corrected fixture, render determinism)`);
    return ok ? 0 : 1;
}

if (import.meta.main) {
    process.exitCode = run(process.argv.slice(2));
}
