# Audit Protocol (Phase 22)

This is the contract every audit executor reads before auditing anything. It covers what an auditor may read, how a finding is graded, what each register file looks like, when and how to escalate, how duplicates merge, and how to commit. `.planning/audit/tools/check.ts` enforces it mechanically and `.planning/audit/tools/render.ts` turns the JSON into the readable `AUDIT-FINDINGS.md` and `OPERATOR-DECISIONS.md`. If this file and a tool disagree, stop and report it. Do not work around it.

Every tool runs on Node 22.16.0 by absolute path (D-21) and refuses any other ABI with `requires Node 22.16.0 (ABI 127)`:

```bash
export PATH="/c/Users/jackc/AppData/Local/nvm/v22.16.0:$PATH"
T=node_modules/ts-node/dist/bin.js
node $T .planning/audit/tools/slice-files.ts --slice BUY          # sorted file list at audit_base_sha
node $T .planning/audit/tools/slice-files.ts --check BUY          # list == files_at_base, anchors present
node $T .planning/audit/tools/slice-files.ts --universe [--sha r] # every tracked file in one slice or scope prefix
node $T .planning/audit/tools/slice-files.ts --snapshot BUY,EXIT --out "$(mktemp -d)/snap"
node $T .planning/audit/tools/check.ts --stage partial --slice BUY
node $T .planning/audit/tools/render.ts --out "$(mktemp -d)"      # audit plans validate rendering only
```

## 1. Audit inputs

- **What you audit:** only the tracked code at `audit_base_sha` (`BASE.json`). Read it from a `slice-files.ts --snapshot` folder outside the repo, or with `git show <sha>:<path>`. Read it from the snapshot or git, **never the working tree**, because the rails plans edit the working tree at the same time. A file that changes later gets a re-audit of its diff (section 3, `re_audit`).
- **Which files:** `slices.json` gives each slice literal `include`/`exclude` entries. An entry ending in `/` is a directory prefix and any other entry is an exact path. `slice-files.ts` is the only way to turn a slice into a file list. It lists the full tree with `git ls-tree -r -z` and filters it in JavaScript. Always use the tool and **never pass glob or brace pathspecs to git**: `'src/api/**'` returns 0 files under `git ls-tree` and 14 under `git ls-files`, and `src/utils/{a,b}.ts` returns 0 under both. The tools reject `*`, `?`, `[` and `{` in any entry.
- **Coverage is checked against the universe, not the selectors.** `scope.json` lists the out-of-scope prefixes with their reasons. Every tracked file must belong to exactly one slice or exactly one out-of-scope prefix (`checkUniverse`). This is checked at `audit_base_sha` (consolidation) and at HEAD (final). A new tracked file that fits neither fails until it is assigned with a literal include entry, or declared out of scope with a reason.
- **What you must not read (P9 anti-anchoring):** prior `.planning` VERIFICATION or SUMMARY docs, phase SUMMARYs and milestone archives. `check.ts` rejects any evidence ref matching `.planning/.*(VERIFICATION|SUMMARY)` (NAC-09).
- **Hints are not evidence.** The RC numbers in `slices.json` and the candidates in the research summary are hints to re-measure. Their line numbers were read at an older commit. Evidence is always code at `audit_base_sha` or a command you ran.
- **Never read** `.env`, `data/`, or the backups. **Never send** anything but tracked source to an external model (D-14).

## 2. Severity, capital impact, lifecycle

| Severity | Meaning |
|---|---|
| S0 | Funds are lost or stranded on a live path with no unusual condition. |
| S1 | Capital can be lost, stranded, overspent or exposed under a plausible condition. |
| S2 | Correctness/robustness defect with bounded or indirect capital effect, or test/infra drift that can hide an S0/S1. |
| S3 | Misleading behavior, telemetry or ops friction. |
| S4 | Hygiene. |

Capital-impact classes (`capital_impact`):

| Class | Meaning |
|---|---|
| LOSS | Funds can be lost. |
| STRAND | A position is held without a working exit or protection. |
| OVERSPEND | More is spent than configured or capped. |
| EXPOSURE | A risk limit or trust boundary is bypassed. |
| none | No capital effect. |

Lifecycle (`status`): `candidate -> confirmed -> decided -> fixed -> verified`, or `NOT-A-BUG`, or `wont-fix` (an operator won't-fix decision recorded under section 13). In Phase 22 no research candidate (an entry with a non-empty `rc`) may be `NOT-A-BUG`. From Phase 23 a research candidate may close as `NOT-A-BUG` only through a Phase 23 triage record (section 7). An RC entry graded below `research_suggested_severity` needs a written `severity_rationale` (NAC-10). The status `deferred` does not exist anywhere in the register (AC-39).

Bug classes are `C01`..`C20` (`classes.json`, AUDIT-03 order). The sweep areas (matrix columns) are `src`, `dashboard`, `test`, `scripts`, `contracts`.

## 3. File schemas

Every item is its own JSON file (D-15), so parallel auditors never edit the same file. IDs are never renumbered. Each slice owns its prefix, so IDs are unique by construction.

| Kind | Path | ID |
|---|---|---|
| finding | `findings/AUD-<SLICE>-NNN.json` | `AUD-<SLICE>-NNN` (3 digits, next free number in your slice) |
| escalation record | `escalations/ESC-<AREA>-NN.json` | `<AREA>` is a slice name, or `PRE` (pre-phase, D-23) or `RAILS` (real defects found while building the rails, 22-08..22-16) |
| process note | `process-notes/PN-NNN.json` | `PN-NNN` |
| decision card (existing OD) | `decisions/OD-NN.json` | `OD-NN` |
| proposed card (new) | `decisions/proposed/<SLICE>-NN.json` | `<SLICE>-NN`; only 22-28's `assign-cards.ts` numbers it `OD-26`+ |
| ledger | `ledger/<SLICE>.json` | ledger-capable slices only |
| sweep | `sweep/<SLICE>.json` | sweep-capable slices only |
| sweep contribution | `sweep/contrib-<NAME>.json` | cross-cutting plans that cannot edit slice files |
| thresholds | `thresholds/<SLICE>.json` | thresholds-capable slices only |

A slice's `capabilities` (`ledger`, `sweep`, `thresholds`, `findings_only`) decide which files it may have. A findings-only slice (RAIL, FORENSIC, SECRET, CENSUS, TESTQ, REAUDIT, OD21) owns no files and has no ledger, sweep or thresholds file. A file for a capability the slice lacks fails the check.

**Finding** (all keys present; `null`, `[]` or `""` where allowed):

- `id`, `title`, `kind` (`finding`).
- `area`: the slice's area. For ROOT and findings-only slices, use the sweep area the finding affects.
- `slice`: the slice that owns the id prefix.
- `severity`, `capital_impact`.
- `classes`: list of `C01`..`C20`.
- `files`: non-empty list of repo paths.
- `evidence`: non-empty list of `{type: code|command, ref, note}`. A code ref is `path:line[-line]@sha`.
- `sibling_sites_checked`: non-empty text naming the sibling sites searched and what was found.
- `status`.
- `origin`: one of `research-candidate`, `independent`, `external`, `rails-discovery`, `re-audit`.
- `rc`: list of zero-padded `RC-NN`.
- `research_suggested_severity`: required when `rc` is non-empty, else `null`.
- `severity_rationale`: string.
- `duplicate_of`: `null` or a finding id.
- `related`: finding ids, or `rc:RC-NN` placeholders until consolidation.
- `tags`: for example `rail`, `secret`, `test-origin-db-row`, `test-quality`, `cross-class`, `capital`, `d-stop-the-line`.
- `secret_class`: required when `tags` includes `secret`. One of `known-public`, `non-public`, `scan-record`; invalid otherwise.
- `escalation_ref`: `null` or a record id.
- `od_ref`: `null`, `OD-NN`, or a proposed id before numbering.
- `recommendation`, `reported_by` (non-empty list), `found_date` (`YYYY-MM-DD`), `audited_sha` (40 hex).

Optional finding keys:

- `pre_phase_key`: the slug a pre-phase `key:` alias resolves to.
- `external_od_refs`: `[{id, owner_phase}]` for cards owned by another phase, such as OD-19 owned by Phase 32.
- `traces`: `[{scenario, steps, outcome}]`. Required wherever a slice plan demands a written trace.
- `sub_claims`: `[{claim, evidence, status}]`, so distinct mechanisms under one RC stay separately verifiable.
- `affected_cases` and `escaped_regression`, for test-quality findings. `escaped_regression` names the concrete regression that could pass while the test stays green. It is required for test-quality S0-S2.
- `input_refs`: `["<file>#<n>"]`, used when a finding resolves an `input:` alias.
- `owner_phase`: the phase that owns the fix, as a string (for example `"24"`).
- `found_phase`: the phase that registered the finding, as a string (`"24"`). Written only on findings registered in Phase 24 (section 8); `check.ts` refuses any other shape.

**Ledger** `ledger/<SLICE>.json` is a JSON array of rows. Each row is `{path, audited_sha, findings, quality_label?, fixture_provenance?, re_audit?}`.

- `findings` is a list of ids, or `"none"`. A zero-finding file is listed as `none`, never omitted (AC-32).
- A file present at `audit_base_sha` is audited at `audit_base_sha`. Later changes go in `re_audit: [{from_sha, to_sha, findings, note}]`.
- A file added after the base must be listed by the enumerator at HEAD, and its audit must reach the file's last-change SHA (directly or through `re_audit`).
- `quality_label` is for test files (D-20). It holds `{claims, mocks_mechanism: yes|no|partial, mocked_dependencies, mocked_mechanism_detail, hollow_assertions: yes|no, can_reach_real_state: yes|no, cases?, notes}`.
  - `cases` (`[{name, mocks_mechanism, hollow, missing_observable}]`) is required when one file mixes real-path and mechanism-mocking cases (`mocks_mechanism: partial`).
  - At consolidation, every `*.test.ts(x)` row in a test-area ledger needs a `quality_label`.
- `fixture_provenance` is for fixture files: `synthetic`, `public-historical` or `operator-state`.

**Sweep** `sweep/<SLICE>.json` is `{slice, area, audited_sha, cells}`.

- `cells` maps each of `C01`..`C20` to `{result, search}`.
- `result` is a non-empty list of finding ids, or `"checked, none"`.
- `search` names the search performed (patterns and files). It is never empty.

**Sweep contribution** `sweep/contrib-<NAME>.json` is `{name, contributions: [{class, area, ids, search}]}`. render.ts and check.ts merge contributions into the cells of the named area, and 22-28 folds them in. A ROOT finding goes in the cell of the area it affects.

**Thresholds** `thresholds/<SLICE>.json` is either a plain array of rows or `{rows, discovery}`. Both forms are accepted.

- Every row carries every AC-37 field: `id` (`TH-<SLICE>-NN`), `name`, `current_value`, `definition_sites` (every `file:line`), `comparison`, `units`, `representation`, `effective_unset`, `effective_empty`, `effective_non_numeric`, `rationale`, `overlap`, `env_key`, `hardcoded`, `flags`, `recommendation`, `od_ref`.
- Every flagged row has a recommendation.
- Scope (D-19): every number that changes what the bot does with money or when. Cosmetic numbers are excluded.
- The optional `discovery` is `{env_reads: [{key, sites, row_id | excluded_reason}], constants: [...]}`.

**Decision card** is `{id, title, area, capital, status: open|decided, options, keep_current_option_id, recommendation, default, behavior_impact, findings, decided, needed_by, operator_input?}`.

- `options` is `[{id, name, behavior_impact, risk}]`.
- `decided` is `null`, or `{date, ruling}` when decided in Phase 22, or the Phase 24 ruling record of section 8 (`{date, ruling, ruling_ids, ruling_sha256, option_ids, ruling_ref, provisional?}`).
- `operator_input` holds a preference the operator gave before the owning phase decides. It never changes `status`.
- A proposed card may later carry `assigned_id`, `merged_into` or `linked_od` (22-28).
- NAC-12 (P12, cards must not steer or pre-decide): at least 2 options; a keep-current-behavior option (`keep_current_option_id`) that states its risk; no card decided in the Phase 22 `{date, ruling}` shape except OD-1, OD-2, OD-7 and OD-21. A card ruled by the operator in Phase 24 carries the section 8 record instead.
- An option added after the audit, because a ruling matched no option on the card, carries `"added_in": "phase-24-discussion"` (written by `set-ruling.ts --add-option`).

**Escalation record** uses the canonical shape from 22-02, plus the optional key `tags`:

- `id`, `date` (the session the item was found).
- `tier`: `immediate`, `area-batch` or `pre-phase`.
- `items`: written once and never edited afterwards. Each item is a finding id or an alias: `rc:RC-NN`, `key:<SLICE>:<slug>`, `input:<file>#<n>` (an index into `inputs/<file>`).
- `resolved_items`: finding ids.
- `summary`, `presented_at`.
- `operator_response`: the operator's own words, verbatim, or `null`.
- `acknowledgement_evidence`: required when `operator_response` is `null`. It names where the operator was told and acknowledged. Operator text is never invented.
- `ruling`: `"none"` when the operator made no ruling.
- `phase_continued`: `true` or `false`. If `false`, the record carries the ruling that stopped the phase.
- `tags` (optional).

A close-out may add `operator_response_recorded_at`, `operator_response_channel`, `ruling_option_text`, `items_ref` and `resolution: {status, outcome, statement, ...}` without changing the as-created fields (ESC-SECRET-01 shows the pattern).

**Process note** is `{id, date, description, evidence}`. It is an honest account of an event that has no escalation tier, for example D-23 (c).

Every register file is written atomically: a temp file outside the scanned folders, then a rename (`writeAtomic` in `tools/lib.ts`).

## 4. Escalation (D-16, AC-39, AC-40)

- **Immediate tier**: stop at once at a blocking checkpoint for any of these:
  - any **S0** finding;
  - any finding tagged **`rail`**;
  - any finding tagged **`test-origin-db-row`**;
  - a secret whose **`secret_class` is `non-public`**.
- **Area-batch tier**: S1 entries, presented together at a blocking checkpoint as soon as the area finishes.
- **Never escalated**: known-public secrets (Hardhat #0) and scan records (AC-35).
- **Pre-phase tier**: the items surfaced in plan-phase and recorded as `ESC-PRE-NN` (D-23 and the 2026-11-06 operator ruling).
- **One record per item.** Every escalated item gets exactly one record, dated the session it was found, and the finding's `escalation_ref` points to it.
- **Rediscoveries.** A rediscovered item sets `escalation_ref` to the existing record and is listed as "already escalated" at the area checkpoint. It is never escalated twice.
- **Second record for one defect.** If two records turn out to exist for one defect, keep the earlier one. The later one becomes a rediscovery link: its `resolved_items` names the canonical finding, and the duplicate finding's `escalation_ref` equals the canonical one.
- **Aliases.** An alias item (`rc:`, `key:`, `input:`) resolves through `resolved_items`, to one or more findings that point back with `escalation_ref`:
  - `rc:RC-NN`: a finding carrying that RC.
  - `key:<SLICE>:<slug>`: a finding of that slice with `pre_phase_key` equal to the slug.
  - `input:<file>#<n>`: a finding with that `input_refs` entry, or a record closed with `resolution.status: closed` and an `outcome`.
- **Check stages.** At stage partial, an escalation-required item without `escalation_ref` and an unresolved alias print as PENDING, because area checkpoints come after the area audit. At consolidation they fail (`input:` aliases fail only at final).
- **Operator rulings (AC-40).** The phase continues after each stop unless the operator rules otherwise. Any ruling is copied into the record, and `operator_response` is never invented.
- **Nothing is fixed in Phase 22 (NAC-13).** Fixes are Phase 24 (capital) and Phase 29 (S2-S4). A behavior-changing recommendation becomes a decision card (AUDIT-05).

## 5. Merge rules (duplicates and cross-class findings)

- **One entry per defect.** A finding found by more than one slice or model is one entry. The others link to it with `duplicate_of`, keep their own ids, and are never renumbered.
- **What the canonical entry carries:**
  - the highest severity of the merged set, with a `severity_rationale` that names the merge (it mentions at least one duplicate id);
  - the union of `classes`, `evidence`, sibling sites and `reported_by`;
  - the single escalation and the single `od_ref`.
- **What a duplicate may keep.** A duplicate may keep an `escalation_ref` or `od_ref` only if it equals the canonical one. A canonical entry is never itself a duplicate.
- **Conflicts.** Conflicting card references or recommendations are resolved in `CONSOLIDATION.json` (`reconciliations`) with the reason.
- **Cross-class findings.** A cross-class finding lists every class, and its id appears in every relevant sweep cell of its area (AC-34).

`check.ts --stage consolidation` enforces these rules. It also checks referential integrity: every `duplicate_of`, `related`, `od_ref`, threshold `od_ref`, `escalation_ref`, `resolved_items` id, ledger finding id, card `findings` id and sweep-cell id must resolve to an existing file, and `external_od_refs` must carry an `owner_phase`.

## 6. Commits and rendering

- **Pathspec commits.** Stage only your slice's files, and commit with a pathspec: `git add -- <paths> && git commit -m "<msg>" -- <paths>`. That way, files another executor has staged never ride along in your commit. Never run a bare `git commit`, `git add -A` or `git add .`, and never stage a directory path that another plan writes into (for example `escalations/`). On `index.lock` contention, wait and retry.
- **Audit-wave commits touch only `.planning/` (AC-33).** All audit tooling lives in `.planning/audit/tools/`.
- **Rendering.** Audit plans run `render.ts --out "$(mktemp -d)"` to validate rendering only. Only 22-04 (first render), 22-28 and 22-29 commit the canonical `AUDIT-FINDINGS.md` and `OPERATOR-DECISIONS.md`.
- **Check stages:**
  - `partial`: run by each audit plan, usually with `--slice <SLICE>`.
  - `consolidation`: run by 22-28 and 22-29 after numbering cards.
  - `final`: run by 22-29. Universe and ledger equality are checked at HEAD, every changed file is re-audited to its last-change SHA, every `input:` alias is resolved, and the census (`census/signing-sites.json`) and full-history scan (`inputs/history-scan.json`) are present.
  - `triage`: the Phase 23 gate (section 7); it also judges Phase 25 closure records (section 11).
  - `phase24`: the Phase 24 register check, `--through-wave 0|A|B|C|D` (section 9).
- **Exit codes.** `check.ts` exits 0 on pass, 1 on a check failure (each failure is printed with its file and field) and 2 on a crash.

## 7. Phase 23 triage record (D-21; AC-08, AC-11, AC-13, AC-16, AC-17, AC-18)

Phase 23 gives every entry in the triage population exactly one recorded outcome, and `check.ts` checks each outcome's evidence mechanically. Tests are found **by finding ID, never by a file path**, so moving a test file later cannot leave a stale pointer.

**Which stage to run.** `check.ts --stage triage` is Phase 23's gate. It runs the per-file checks, the escalation links, the references and the triage rules, with the triage rules as FAIL. It never runs the consolidation checks or the HEAD universe check. `--stage final` stays the Phase 22 audit completeness stage: it also demands a ledger row and a re-audit row for every file changed since the audit, which is Phase 22's machinery, not this phase's. At `partial` (and `consolidation`, `final`) an unfinished triage item prints as PENDING. One per-file rule still applies at every stage: if a Phase 23 commit edits a file that was **added after `audit_base_sha`** and already has a ledger row, that row needs a `re_audit` entry ending at the file's last-change SHA (for a real review of the diff), or `partial` and `triage` fail.

**The population** is frozen in `inputs/triage-population.json` (`frozen_at_sha`, `count`, sorted `ids`, `severity_at_freeze`). It was written once by plan 23-04: every non-duplicate finding with a non-empty `rc` or severity S0 or S1, plus AUD-ANTIRUG-024 on the operator's ruling (ESC-ANTIRUG-02), 61 IDs. The checker uses these IDs joined with the same computation over the live register, so a later severity change or duplicate link can never shrink the set. A frozen ID whose finding file is gone fails. Never edit the file to remove an ID.

**The record.** A finding's optional `triage` block. Write it only with `tools/set-triage.ts` (the one writer), never by hand:

```bash
node $T .planning/audit/tools/set-triage.ts --id AUD-BUY-002 --outcome confirmed --test-id AUD-BUY-002 --note "<one line>"
node $T .planning/audit/tools/set-triage.ts --help
```

| Key | Meaning |
|---|---|
| `outcome` | `confirmed`, `NOT-A-BUG`, `fixed`, `unreproduced` or (phase `"24"` only) `duplicate` (exactly one). |
| `phase` | the string `"23"`, or `"24"` for a record written in Phase 24 (`set-triage.ts --phase 24`, below). |
| `note` | a one-line note. |
| `test_id` | the finding ID of the triage test file that asserts this entry (the lead finding of a shared-cause file). Required for `confirmed`. |
| `proof`, `rail_test` | `fixed`: the rail test and its RED proof; the rail test's exact full title path. |
| `ruling_ref` | the operator review record (`reviews/<ID>.json`) that holds this finding's ruling. |
| `needs_fork`, `fork_question`, `fork_ref` | AC-16: an item that truly needs a fork run; the question; the `UFV-NN` entry in `inputs/unrun-fork-verifications.json`, owned by Phase 24 (the first real fork run, 24-SPEC R8) or Phase 25. |
| `manual_evidence` | a repo-relative file holding manual evidence (for example a recorded response); it must exist. |
| `proven_claims`, `open_claims` | `unreproduced`: the knownBug claims that are proven, and what stays unproven. |
| `evidence` | `[{type: code|command, ref, note}]`: why a `NOT-A-BUG` is not a bug, or why a `duplicate` is the same defect (NAC-09 applies). |
| `assertion_edits` | phase `"24"` `fixed` only: `[{claim, proof_correct_sha256, proof_actual_sha256, head_correct_sha256, head_actual_sha256, commits, verdict, reviewed_by, note}]`, an independent gate reviewer's record of a converted assertion edited after its proof (below). |

Unknown keys fail. `set-triage.ts` sets the status: `confirmed` -> `confirmed`, `NOT-A-BUG` -> `NOT-A-BUG`, `fixed` -> `fixed` (a `verified` finding stays `verified`), `unreproduced` -> unchanged (an unreproduced entry stays open: `candidate`, `confirmed` or `decided`). Recording the same outcome again merges the new flags over the block; a different outcome replaces it.

**The evidence zone and the known-bug marker.** A real-path test proves a bug with `knownBug(ctx, '<finding ID>', { claim: '<kebab-case>', ... })` (`test/realpath/harness/knownBug.ts`). `check.ts` parses every source file under `test/` (TypeScript AST, no type-checking) and only a call in a file `test/realpath/triage/**/<finding ID>.test.ts`, named for a finding in the register, feeds a finding rule. A location guard fails, at every stage, naming the file and the ID:

- a call outside the evidence zone, unless the file is outside `test/realpath/triage/` and the ID is exactly the reserved self-test literal `HARNESS-SELFTEST` (the harness's own self-tests; read by no finding rule, and `ID_RE.finding` refuses it);
- `HARNESS-SELFTEST` anywhere inside `test/realpath/triage/`;
- an ID that is not a string literal, anywhere;
- any use of the name `knownBug` other than a direct call, an unaliased named import (`import { knownBug } from ...`) or its declaration in `test/realpath/harness/knownBug.ts`. An alias, a namespace or default import, a re-export, `require()` or passing it as a value is refused, because it would hide calls from the scan.

The scan reads the working tree, so run the gate on a committed tree.

**Rules per outcome.**

- **`confirmed`**: at least one `knownBug` carrying its own ID in the evidence zone; `test_id` names an existing zone file, and that file asserts this ID (a test covering several entries asserts each one, AC-11). At stage triage: a run-evidence tuple for it from a zone file, and, if it is (or was at the freeze) S0 or S1, its ID in the `acknowledged` list of a review record with an operator response (AC-18).
- **`NOT-A-BUG`**: non-empty `evidence`. If it is S0 or S1 now, or was at the freeze, `ruling_ref` must name a review record with a non-null `operator_response` whose `rulings` lists this exact finding with `ruling: "not-a-bug"` (AC-17, AC-47). A general reply does not count.
- **`fixed`**: a literal marker line `closes-finding: <ID>` next to the rail test in a file under `test/` (for example `// closes-finding: AUD-TX-004 (rail test, RED proof row N of red-proofs/INDEX.md)`), a non-empty `proof`, and `rail_test` with the exact full title path. At stage triage `rail_test` must be in `passed_tests` of the run evidence (AC-13).
- **`unreproduced`**: `ruling_ref` to a review record with an operator response that rules `keep-open` on this finding (AC-08; PENDING at partial, FAIL at triage, because the skip path records the outcome before the review exists). If any `knownBug` cites it, `open_claims` must say what stays unproven, and every `proven_claims` entry must have its `knownBug` call (and, at triage, its run-evidence tuple).
- **`needs_fork: true`**: `fork_question`, and `fork_ref` to a UFV entry whose `owner_phase` is 24 or 25 (AC-16; PENDING at partial, FAIL at triage). Plan 24-01 moved every UFV entry to Phase 24, which runs the first real fork suite (24-SPEC R8, AC-55).

**Claim-level proof.** Every `knownBug` in the evidence zone carries a `claim` string literal. A value taken from a variable, a table row or a later spread is not a literal and fails, so a test with several cases writes one call per case, each with its own literal claim (sharing a helper for the setup). A call is valid when its finding's outcome is `confirmed`, or `unreproduced` with the call's claim in `proven_claims`. Any other citation is an orphan and fails (a citation of a finding with no triage record yet is PENDING at partial, FAIL at triage).

**Run evidence** `inputs/triage-evidence.json` is written by plan 23-16 from real Vitest JSON reports: `{tuples: [{finding, file, title, claim, expected, actual}], passed_tests: [full test title]}`, with repo-relative forward-slash paths and no timestamp. A tuple from outside the evidence zone counts for nothing (it prints a WARN). Missing: PENDING at partial, FAIL at triage.

**Phase 24 records** (plan 24-02 Task 4). `set-triage.ts --phase 24` writes `phase: "24"`; a record without `--phase` stays a Phase 23 record and is judged exactly as above. Per outcome, a phase `"24"` record is judged as follows (`--stage triage`; closure itself is `--stage phase24`, section 9):

- **`confirmed`** (a new RED test, or a candidate confirmed by 24-03): a `knownBug` call carrying the ID in the evidence zone and `test_id` (required by the writer too), whose file asserts it. It needs no Phase 23 run-evidence tuple (Phase 24's run evidence is the flip gate and the R2 proof) and is not held to the TRIAGE-REVIEW-01 acknowledgement rule (a new S0/S1 is re-surfaced under 24-FIX-PROTOCOL.md section 5).
- **`fixed`**: `test_id`, the `closes-finding: <ID>` marker, and `proof` naming the R2 proof record under `.planning/phases/24-capital-safety-fixes/proofs/`; no `rail_test` and no `passed_tests` entry. Whether the record exists and validates is judged by `--stage phase24` per wave (PENDING before the entry's wave), never by `--stage triage`. An entry of the Phase 23 population that now carries a phase-24 fixed record counts as closed for the Phase 23 verdict. `--status verified` is accepted only on a phase-24 fixed record whose proof record's contents pass for this ID (the same judge `check.ts` uses); promotion never rests on an existing path.
- **`needs_fork`**: `fork_question` and a `fork_ref` in `PHASE24_FORK_CHECKS` (`UFV-06`..`UFV-09`, `OD-14`, `D-34`, `D-42`: exactly the checks plan 24-04 writes into `24-FORK-RESULTS.json`). A `UFV-NN` ref must also exist in `inputs/unrun-fork-verifications.json` owned by Phase 24 or 25; a non-UFV ref needs no UFV entry. A phase `"23"` record still takes `UFV-NN` only.
- **`unreproduced`** (a group-C candidate that stays open for the operator review in 24-21, AC-17): `note`; when it keeps a `knownBug`, non-empty `open_claims`; every `proven_claims` entry carried by a `knownBug` call; no run-evidence tuple and no `ruling_ref` at `--stage triage` (`--stage phase24` rule 4 requires the operator's ruling at D). A `ruling_ref` present must rule keep-open on this ID.
- **`NOT-A-BUG`**: the rule above (evidence; for an entry S0/S1 now or at a freeze, an operator not-a-bug ruling naming it, AC-72); no run-evidence tuple.
- **`duplicate`** (AC-18): `set-triage.ts --phase 24 --outcome duplicate --duplicate-of <canonical ID> --evidence <why it is the same defect>` writes the finding's top-level `duplicate_of` and `{outcome: "duplicate", phase: "24", note, evidence}`, and keeps the open status. The writer refuses (exit 2, naming section 5) when the canonical names no finding, the canonical is itself a duplicate, or this finding's `od_ref` or `escalation_ref` is set and differs from the canonical's. The canonical side of the merge (highest severity of the set, union of `classes`, `evidence` and `reported_by`, a `severity_rationale` naming the duplicate) is a direct edit of the canonical's finding file in the same commit, checked by `--stage consolidation`. A `knownBug` citing a duplicate is an orphan; it closes when its canonical closes (section 9 rule 2), and `revert-proof.ts` reports it "no fix commit" (AC-13). `duplicate` on a phase `"23"` record fails.
- **`assertion_edits`** (review L357@0b6e6a0): only an independent wave-gate agent writes one, never a fix author: `set-triage.ts --id <ID> --phase 24 --outcome fixed --assertion-edit <file.json>` appends `{claim, proof_correct_sha256, proof_actual_sha256, head_correct_sha256, head_actual_sha256, commits, verdict, reviewed_by: "wave-<W> gate", note}`. `<W>` is a Phase 24 wave gate (`A`-`D`) or a Phase 25 gate-wave (`W1`-`W4`, operator ruling at plan 25-21, 2026-12-09); both tools read the one rule `ASSERTION_EDIT_REVIEWER_RE` in `tools/lib.ts`. The verdict is `stricter` or `equivalent`; any other verdict is refused and nothing is written (a weaker assertion is diagnosed and returned as a gap, 24-FIX-PROTOCOL.md section 10 item 7).

**Operator review record** `reviews/<ID>.json` (for example `TRIAGE-REVIEW-01`), a record type separate from escalations, so no finding's `escalation_ref` or one-record rule changes: `id`, `date`, `summary`, `presented_at`, `operator_response` (verbatim, or `null` before the operator replies), `operator_response_recorded_at`, `acknowledged` (finding IDs), `rulings` (keyed by finding ID, each `{ruling: "not-a-bug" | "keep-open", reason, operator_words}` with the operator's own words for that finding) and `phase_continued`. A record with no operator response holds no acknowledgement or ruling. A `rulings` key must be a Phase 23 triage population ID or a Phase 24 population ID (plan 24-02); the ruling `remove-from-population` is valid only for a Phase 24 frozen ID (section 9 rule 5). The register must follow each ruling: `not-a-bug` needs outcome `NOT-A-BUG`, `keep-open` needs `unreproduced` or `confirmed` (FAIL at triage). Operator words are never invented or paraphrased.

## 8. Phase 24 ruling record (plan 24-01; AC-45, AC-46, AC-47)

Every card the operator ruled on in Phase 24 records its ruling in the card file before any fix commit that cites it (AC-45). Write it only with `tools/set-ruling.ts` (the one writer), never by hand:

```bash
node $T .planning/audit/tools/set-ruling.ts --card OD-17 --options priority-lane-and-throw,abortable-escalation --ruling-ids D-02,D-57,D-58 --ruling-ref .planning/phases/24-capital-safety-fixes/24-CONTEXT.md --date 2026-11-13
node $T .planning/audit/tools/set-ruling.ts --help
```

| Key of `decided` | Meaning |
|---|---|
| `date` | the ruling date (`YYYY-MM-DD`). |
| `ruling` | the verbatim ruling text: the paragraph of each ruling ID, extracted from `ruling_ref` by the tool, never typed. |
| `ruling_ids` | the ruling IDs (`D-NN`) this card records, in the order they appear in `ruling_ref`. |
| `ruling_sha256` | the sha256 of `ruling`. |
| `option_ids` | the card options the ruling chooses; each is one of the card's `options[].id`. A ruling that matches no option adds one first (`--add-option`, `added_in: "phase-24-discussion"`); a ruling is never bent to fit an old option. |
| `ruling_ref` | the repo-relative file the ruling is extracted from (`.planning/phases/24-capital-safety-fixes/24-CONTEXT.md`). |
| `provisional` | optional: the fork check that can re-open the ruling (D-49). |

Unknown keys fail. A `decided` block with `option_ids` is the Phase 24 shape; any other decided block is judged by NAC-12.

**Extraction** (`lib.ts` `extractRulingParagraphs(markdown, ids)`). Line endings are normalised first (every CRLF becomes LF), so the stored text and its sha256 are the same for an LF and a CRLF checkout (`core.autocrlf` is true in this repository). An ID's paragraph is the bullet whose line starts `- **<ID> ` (the ID and a space, so `D-1` never matches `D-12`) and runs up to, not including, the next line that starts `- **` (any bold top-level bullet), `### `, `## ` or `<`. Indented sub-bullets stay part of the ruling. Each paragraph is trimmed, and several are joined with one blank line. An ID with no such bullet, or with two, is refused, naming the ID.

**What `check.ts` checks on every run, at every stage**, for a card decided in the Phase 24 shape:

- the date, the option ids (all on the card), the ruling IDs, and that `ruling_ref` names an existing file;
- `ruling` is byte-identical to the paragraphs of `ruling_ids` re-extracted from `ruling_ref` now, so a ruling copied from another decision, or a ruling whose source paragraph changed after recording, fails (`ruling does not match D-02 in 24-CONTEXT.md` names the first differing ID); `ruling_sha256` is the sha256 of `ruling`;
- the card has an entry in the committed card-to-ruling map `inputs/phase24-ruling-map.json` (`{source, cards: {OD-n: [D-NN, ...]}}`, 24-01's mapping), and its `ruling_ids` equal that entry exactly;
- the map against the ruling text: for each D-NN of the card's entry, if the paragraph's lead (its first line up to the first `)`) names any `OD-n`, it must name this card (`D-03 names OD-45, not OD-17`). D-05, D-07, D-18, D-19, D-51, D-54, D-57 and D-58 name no card in their lead and are bound by the map entry alone. So a card recorded consistently with the wrong decision (its text, hash and IDs all from that decision) fails against the map, and a wrong map entry fails against the text.

`set-ruling.ts` refuses the same things before it writes: an option not on the card, an ID with no or two paragraphs, IDs out of source order, IDs that differ from the card's map entry, a lead that names other cards, and a card already decided in the Phase 22 shape.

**Findings registered in Phase 24** carry `found_phase: "24"`. Graded S2 to S4 with no `rc`, such a finding is outside the Phase 23 triage population and needs no triage record. Graded S0 or S1, it falls inside the live widening of section 7, and `check.ts` leaves it out of the Phase 23 population only when its `owner_phase` is `"24"` and its `od_ref` names a card decided in the Phase 24 shape whose `findings` list holds it: the operator's ruling on that card stands in for the Phase 23 acknowledgement. Without such a card it stays in the population and fails as before. Either way the Phase 24 register check (`--stage phase24`, plan 24-02) judges it with the population, and it closes only with its R2 proof.

**Re-ruling after a fork result** (D-49, AC-54; 24-04 Task 11, 24-16 Task 9). When a fork result contradicts a ruling's premise and the operator answers, in one commit:

1. Append the answer to `24-CONTEXT.md` under a `### Rulings after the fork run` heading placed before `</decisions>`, as ONE line: `- **D-<next> (OD-<n>; fork re-ruling, <YYYY-MM-DD>):** Operator's words: "<the operator's reply, verbatim>". Fork fact: <the premise row's observed value>.` A reply with line breaks is joined with spaces (24-20 Task 3's gate reads the bullet's first line for the literal `Operator's words: "`). `D-<next>` is the next free number after D-58, so D-59 onward (D-57 and D-58 are the operator's rulings after the first and second plan checks).
2. Add `D-<next>` to the card's entry in `inputs/phase24-ruling-map.json`.
3. Run `set-ruling.ts --card OD-<n> --options <ids> --ruling-ids <original D-NN>,D-<next> --ruling-ref .planning/phases/24-capital-safety-fixes/24-CONTEXT.md --date <date>` (no `--provisional`), and re-render.

A card-less finding (for example AUD-BUY-033 under D-52) gets a new card instead: the next free OD number through `decisions/proposed/` and `assign-cards.ts` (the route 24-01 used for OD-71..OD-74), named in the new bullet's lead, with its own map entry, recorded the same way.

## 9. Phase 24 closure check (plan 24-02; 24-SPEC R1, AC-01..AC-08, AC-17, AC-18, AC-45, AC-48, AC-49, AC-72)

```bash
node $T .planning/audit/tools/check.ts --stage phase24 --through-wave 0|A|B|C|D   # default D, the final judgment
```

`--stage phase24` runs partial's per-file checks and the triage rules (as FAIL, like `--stage triage`), then judges the frozen Phase 24 population. Its RESULT line names the wave: `RESULT PASS stage=phase24 through=<W> fail=N pending=N warn=N`. The output is byte-deterministic: two runs on an unchanged tree print the same bytes.

**The population** is `inputs/phase24-population.json`, written once by plan 24-02: `frozen_at_sha` (the commit every Phase 24 tool counts commits from, never `merge-base main HEAD`), `count` (107), `ids` (sorted, unique), `group` (ID to `A`, `A'`, `B`..`H`), `wave` (ID to `A`..`D`, 24-FIX-PROTOCOL.md section 12), `severity_at_freeze`, `additions` (`{id, ruling, card, wave, severity}`, outside `ids`) and `removals` (`{id, ruling_ref, note}`). The frozen set is judged against fixed constants in `lib.ts`, never the file's own count: `ids` plus every `removals[].id` must be exactly `PHASE24_FROZEN_COUNT` (107) IDs whose sorted, `\n`-joined list hashes to `PHASE24_FROZEN_IDS_SHA256`; `count` must be 107 and equal `ids` plus `removals`. An ID deleted from `ids` (with `count` lowered or not) fails `frozen population changed`. Every ID and addition must name a finding file; a missing one fails (AC-04).

**Waves.** `--through-wave W` judges the entries of waves up to W (every entry at D). An entry of a later wave that is not closed prints PENDING, so a wave gate judges exactly its own entries. At D nothing may stay pending: every PENDING line becomes a FAIL.

**When an entry is closed** (the rule that applies first wins):

1. **NOT-A-BUG** (AC-72): status and triage outcome `NOT-A-BUG` with non-empty `evidence`. If the entry is S0/S1 now, at the Phase 24 freeze or at the Phase 23 freeze, `ruling_ref` must name a responded review record whose `rulings` rule this exact ID `not-a-bug`.
2. **Duplicate** (AC-18): `duplicate_of` an entry that is itself closed by these rules (a canonical entry is never a duplicate). A finding outside the population closes as fixed on its status.
3. **Escalation** (AC-02): `escalation_ref` to a record that lists the ID and whose `operator_response` defers it to a named later phase (`Acknowledge. Decide in phase 29` names 29). An acknowledgement that names no later phase (`Acknowledge continue`) closes nothing.
4. **Unreproduced** (AC-17): never closed and never NOT-A-BUG by default. Below D it prints `PENDING <ID> unreproduced: listed for operator review (24-21)`, whatever its own wave, so the wave gates pass with it pending. At D it FAILs unless `ruling_ref` names a responded review record that rules `keep-open` on this ID.
5. **Removals** (AC-04): a `removals` row needs `ruling_ref` to a responded review record whose `rulings` name the removed ID (ruling `remove-from-population`, valid only for a Phase 24 frozen ID); a responded `remove-from-population` ruling whose ID is still in `ids` fails. A frozen entry re-graded below S1 is still judged.
6. **AC-03** (final stage only): every S0/S1 finding in the whole register that is `confirmed`, `candidate` or `decided` and is not a population entry (for example a duplicate, or a removed entry) fails unless it is closed by rules 1-4 (a duplicate of a closed entry, or an operator deferral).
7. **Fixed** (AC-02, AC-05): status `fixed` or `verified`, a triage block with outcome `fixed` and `phase: "24"`, `test_id`, and `proof` naming a record under `.planning/phases/24-capital-safety-fixes/proofs/`. The test file is the zone file `<test_id>.test.ts` when it exists, otherwise a file under `test/` carrying the marker (a converted pin such as `ordering/boot.test.ts`); it must carry `closes-finding: <ID>` for this exact ID and a `fixedBug` call carrying the ID. The proof record is judged by its contents, never its path alone (`validateProofRecord`, section 10); a missing, failing, stale or unrelated record does not close the entry, and a proof record attached to an entry closed without a fix must be a `no-fix-commit` record.
8. **Additions** (AC-08): each row cites a `D-NN` ruling and a card decided with a Phase 24 ruling (`decided.option_ids`, `ruling_ref`) whose `ruling_ids` include it and whose `findings` list the ID (or the finding's `od_ref` or `related` names the card).
9. **AC-49** (final stage only): no `SUSPECT(...)` tag under `test/realpath/recordings/` (scenario files and `env/`) and no `knownBug` call names a population or addition ID, except an entry escalated under rule 3, and an unreproduced entry ruled keep-open, whose `knownBug` calls for claims in its `proven_claims` stay.
10. **AC-45, ruling before fix** (every stage): for each non-merge commit in `<frozen_at_sha>..HEAD` whose subject starts `behavior(24-` and each `Fixes: <ID>` trailer line in it, every card of the finding (the union of its `od_ref`, its additions-row card and every card file whose `findings` list it; a card-less D-52 finding has none) must be decided with a Phase 24 ruling in the commit's PARENT tree (`<sha> fixes <ID> before card OD-n is ruled`).
11. **AC-48, citations**: the same commit's body, outside trailer lines, cites every one of those cards and at least one `D-NN` (`<sha> fixes <ID> but does not cite <missing>`).
12. **Containment commits** (review L203): a `behavior(24-` commit that changes `src/`, `scripts/` or `dashboard/` with no `Fixes:` trailer carries at least one `Pinned-by: <test file path>` line naming a test file that exists in its own tree (`<sha> changes behavior without Fixes: or Pinned-by:`). At D each needs a pinned proof record `proofs/wave-<W>/pinned-<short sha>.json` that validates with `kind: "pinned"` and `commit` equal to its SHA. A behavior commit that changes only tests and recordings needs neither trailer.
13. **Gate records** (review L197): `--through-wave W` needs `proofs/wave-<w>/GATE-RESULT.json` for every wave w strictly before W (A, B and C at D) with `verdict: "pass"`, `wave: "<w>"` and a `head` that HEAD descends from. A gate writes its own record after this check runs inside it.

**The fixed-bug assertion** (plan 24-02 Task 3; AC-05, AC-68). A finding's `knownBug` call becomes `fixedBug(ctx, '<ID>', { claim, correct, actual })` (`test/realpath/harness/fixedBug.ts`) in the commit that fixes it: one `expect(actual, '<ID> <claim>: correct behavior').toStrictEqual(correct)`, recorded on `ctx.task.meta.fixedClaims`. `check.ts` scans every file under `test/` with `fixed-bug-scan.ts` (shared with `scripts/revert-proof.ts`). At every stage: the same location guard as `knownBug` (a direct call, an unaliased named import or its declaration in `test/realpath/harness/fixedBug.ts`; a literal ID; `HARNESS-SELFTEST` only outside `test/realpath/triage/`), the call sits inside an `it`/`test` callback, and every `it`/`test` (including `.each`, `.for`, `.only`, `.concurrent`) that encloses a `fixedBug` call encloses exactly one (`<file> > <title>: holds <n> fixedBug calls`). At `--stage phase24`: a call cites a population or addition ID (or `HARNESS-SELFTEST`) with a literal claim, and a call citing an entry not yet recorded `fixed` in Phase 24 is PENDING below that entry's wave and FAIL at it. A multi-claim `knownBug` test is split into one test per claim in the commit that converts it; `knownBug` calls are not limited.

Rules 10 to 13 are pure functions over commit records (`judgeCommits`, `judgeGateRecords` in `check.ts`); a git adapter builds the records from the repository (argument arrays, no shell), and the self-test feeds synthetic records, so it needs no git history. Each rule has a passing and a failing self-test case (`check.ts --self-test`, cases 65-100).

## 10. Phase 24 proof records (plan 24-02 Task 6; 24-SPEC R2, AC-09..AC-15, D-56)

`scripts/revert-proof.ts` writes them (`<ID> --out`, `--pinned <sha> --out`) and judges them (`--validate <file> [--id <ID>]`, which prints `PROOF VALID <id> provedAt=<sha>`). `check.ts --stage phase24` and `set-triage.ts --status verified` call the same exported pure function, `validateProofRecord(record, facts)`, whose facts (the population's `frozen_at_sha`, the commits of `<frozen_at_sha>..HEAD` with their bodies and first-parent order, ancestry, and file bytes at a commit) come from a thin git adapter (`buildProofFacts`). Since the PR #4 merge (plan 25-01) the order is merge-aware: the first-parent chain, with each merge preceded by its merged branch's own first-parent commits in the range, so fix commits count as consecutive only when they were consecutive on the branch they were made on (a commit, a merge, or the junction onto a first parent the branch was not based on still separates them). A record is valid only when:

- **`kind: "finding"`**: `id` is the expected finding; `result` is `pass`; `frozenAtSha` is the population's; `fixCommits` is exactly the non-merge commits of the range carrying `Fixes: <ID>`, in first-parent order and consecutive; `provedAt` is the last of them and HEAD descends from it; `head` is HEAD or an ancestor; `claims` equals the literal claims of the `fixedBug(ctx, '<ID>', ...)` calls in the test files at `provedAt` (and no test there holds two `fixedBug` calls); `testFiles` are those files and every `testFileSha256` matches the file's bytes at `provedAt`; `assertions` holds one entry per claim with its file, test title and the sha256 of the TypeScript printer output of its `correct` and `actual` expressions, matching `provedAt`; `red` holds two runs, each with a non-zero exit, no unlabelled failure and a labelled failure (`<ID> <claim>: correct behavior`) for every claim; `green` holds two runs, each with exit 0 and zero failed or skipped selected tests; every run's wrapper verdict is `untouched` with `ledger: ok`, `nonLoopbackAllowed` 0 and `telegramAllowed` 0; `finishedAt` is not before `startedAt`. Counts are over the selected tests only: in a shared file Vitest reports every test the name pattern excludes as skipped, and those are ignored, while a selected test that is skipped, todo or missing, and any failure outside the selection, fails the run.
- **`kind: "pinned"`** (a containment commit, section 9 rule 12): `commit` is a non-merge `behavior(24-NN)` commit of the range with no `Fixes:` trailer, `pinnedBy` and `testFiles` equal its `Pinned-by:` lines, the file hashes match that commit, RED twice (a non-zero exit, at least one failed test, no file-level error), GREEN twice (all selected tests pass, none skipped), clean wrappers.
- **`kind: "no-fix-commit"`** (AC-13): no commit of the range carries `Fixes: <ID>`; `result` is `no-fix-commit`.

**Assertion edits** (review L357@0b6e6a0, AC-68). For every fixed entry whose proof record validated, `--stage phase24` finds at HEAD each recorded `(ID, claim)`'s `fixedBug` call by AST scan (the path may change; the identity is ID plus claim). A claim with no call at HEAD fails `converted assertion removed after its proof`. A call whose `correct` or `actual` hash differs from the proof's fails `assertion changed after its proof ... (set-triage --assertion-edit)` unless the finding's `triage.assertion_edits` holds a `stricter` or `equivalent` entry whose four hashes match the proof's and HEAD's, recorded by an independent wave-gate agent (section 7).

## 11. Phase 25 closure record (plan 25-01; 25-SPEC AC-19, AC-31, AC-54)

A finding Phase 25 fixes is recorded with `set-triage.ts --id <ID> --phase 25 --outcome fixed --fix-commit <40-hex SHA> --note "<one line>"` (`--test-id` optional, no other record flag), which writes `triage {outcome: "fixed", phase: "25", note, fix_commit[, test_id]}` and status `fixed`. The fix commit is the one that completes the fix, and its message ends with one `Fixes: <ID>` line per finding it completes (section 6 pathspec commits). `check.ts --stage triage` and set-triage.ts judge the record by one rule, `d120.ts judgePhase25Fix` over the same commit reading as the D-120 closure: `fix_commit` is a full 40-hex SHA of a non-merge commit in HEAD's history after the Phase 24 freeze (`frozen_at_sha..HEAD`), and its message has the exact line `Fixes: <ID>`. A phase `"25"` record with any other outcome, or without `fix_commit`, fails. It needs no proof record, `rail_test`, `closes-finding` marker or Phase 23 run evidence: under operator ruling D-02 (25-CONTEXT.md), which keeps Phase 24's D-120 process, a fix is shown by a failing test committed before it where a bug is fixed, and the register records the commit that completes it. Phase 23 and Phase 24 records keep their rules unchanged.

## 12. Phase 27 closure record (plan 27-01)

Phase 27 uses the section 11 contract with phase `"27"`: `set-triage.ts --id <ID> --phase 27 --outcome fixed --fix-commit <40-hex SHA> --note "<one line>"` (`--test-id` optional, no other record flag) writes `triage {outcome: "fixed", phase: "27", note, fix_commit[, test_id]}` and status `fixed`, and `check.ts --stage triage` and set-triage.ts accept it only when `d120.ts judgePhase25Fix` passes: `fix_commit` is a full 40-hex SHA of a non-merge commit in HEAD's history after the Phase 24 freeze, and its message has the exact line `Fixes: <ID>`. A phase `"27"` record with any other outcome, or without `fix_commit`, fails, exactly as a phase `"25"` record does. The two tools read the closure-record phases from one list, `lib.ts CLOSURE_RECORD_PHASES` (`['25', '27']`). Phase 27 records this way AUD-API-011, AUD-API-012, AUD-DB-011, AUD-DB-016 and any D-13 finding (27-CONTEXT.md) the operator rules "fix now". Phase 23, 24 and 25 records keep their rules unchanged.

## 13. Phase 28 closure and won't-fix record (plan 28-01)

Phase 28 uses the section 11 contract with phase `"28"` for a fix: `set-triage.ts --id <ID> --phase 28 --outcome fixed --fix-commit <40-hex SHA> --note "<one line>"` (`--test-id` optional, no other record flag) writes `triage {outcome: "fixed", phase: "28", note, fix_commit[, test_id]}` and status `fixed`, accepted only when `d120.ts judgePhase25Fix` passes, exactly as for phases `"25"` and `"27"`. An operator won't-fix decision (28-CONTEXT.md D-21) is recorded with `set-triage.ts --id <ID> --phase 28 --outcome operator-wont-fix --ruling "<the operator's answer: 28-STOP2-LISTS.md and the date>" --note "<one line>"`, which writes `triage {outcome: "operator-wont-fix", phase: "28", note, ruling}` and status `wont-fix`; it takes no `--fix-commit`, `--test-id`, `--status` or other record flag, and is refused without `--ruling`. `check.ts --stage triage` accepts a phase `"28"` record only as `fixed` with `fix_commit` or as `operator-wont-fix` with a non-empty `ruling` and no `fix_commit`; `operator-wont-fix` on any other phase, and `ruling` on any other record, fail, and the status `wont-fix` counts as closed. The tools read the shared lists in `lib.ts`: `CLOSURE_RECORD_PHASES` (`['25', '27', '28']`), `PHASE28_ONLY_OUTCOMES` (`['operator-wont-fix']`), `TRIAGE_OUTCOMES` and `STATUSES`. No finding is closed as won't-fix before the operator answers the 28-51 list (D-15 stop 2, AC-25). Phase 23, 24, 25 and 27 records keep their rules unchanged.
