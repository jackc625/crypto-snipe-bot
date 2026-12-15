---
phase: 25
review: 25-REVIEW.md
titles: json
findings:
  - id: WR-01
    severity: warning
    disposition: fixed
    title: "The env loader discards dotenv's read error and silences the only signal a .env failed to load"
  - id: WR-30
    severity: warning
    disposition: fixed
    title: "The single env loader removed the dotenv stdout line from seven operator CLIs; the code says the output is unchanged"
  - id: WR-31
    severity: warning
    disposition: fixed
    title: "The docs give Node 22 as the runtime and CI version; HEAD runs Node 26.15.0 and every gate script refuses Node 22"
  - id: WR-32
    severity: warning
    disposition: fixed
    title: "Docs still name files this phase deleted"
  - id: WR-33
    severity: warning
    disposition: fixed
    title: "Docs describe env loading, tooling and dependency versions this phase changed"
  - id: WR-34
    severity: warning
    disposition: fixed
    title: "CI no longer type-checks anything in the contracts package"
  - id: WR-35
    severity: warning
    disposition: fixed
    title: "Already defended elsewhere: the serializer record-folder source-text check repeats the runtime folder check below it"
  - id: WR-50
    severity: warning
    disposition: fixed
    title: "The DB tripwire does not check better-sqlite3 13's file-descriptor open route (commit 3597da58, with the 25-22 bump 5fd187c8)"
  - id: WR-51
    severity: warning
    disposition: fixed
    title: "Deleting keys from .env.example silently took them out of the rails' env scrub (commit 144c019d)"
  - id: WR-52
    severity: warning
    disposition: fixed
    title: "The legacy-package checks in ethersV6ToolboxConfig still read only the root manifest after Hardhat moved to contracts/ (commit cc232149)"
  - id: WR-70
    severity: warning
    disposition: fixed
    title: "captureRehearsal's stage-1 \"exit_state KEPT\" check passes only because the read falls inside the finality re-check's 12 s sleep"
  - id: WR-71
    severity: warning
    disposition: fixed
    title: "exitStatePersistence Test 3 still seeds the legacy, probe-less row shape, so the failed-held restart case runs the pre-schema-13 re-baseline path, not the production one"
  - id: WR-90
    severity: warning
    disposition: fixed
    title: "The AUD-BUY-032 fixedBug measured value changed meaning (behavioral call to file-existence check), with no assertion_edits record"
  - id: WR-91
    severity: warning
    disposition: fixed
    title: "fixedBug `actual` values are fed by helpers and locals that the phase edited, and the assertion-edit gate cannot see those edits (081e7eb2, 46011787)"
  - id: WR-92
    severity: warning
    disposition: fixed
    title: "The AUD-DB-005 knownBug and its register record name a cause that plan 25-15 made false, so the Phase 29 fix reading is now wrong"
  - id: IN-01
    severity: info
    disposition: fixed
    title: "The loader still honors shell DOTENV_ENCODING / DOTENV_FAST / DOTENV_DEBUG (and the DOTENV_CONFIG_* forms)"
  - id: IN-02
    severity: info
    disposition: fixed
    title: "\"Shell wins\" uses `in`, which also matches Object.prototype names; dotenv's populate used an own-property check"
  - id: IN-03
    severity: info
    disposition: fixed
    title: "tokenSafety's module logger is now unused"
  - id: IN-04
    severity: info
    disposition: fixed
    title: "A stale comment points at a function this phase deleted"
  - id: IN-05
    severity: info
    disposition: fixed
    title: "The legacy no-argument path of getProvider has no production caller left"
  - id: IN-06
    severity: info
    disposition: fixed
    title: "Legacy CONFIG addresses now have no src/scripts reader, and their comment names callers that do not exist"
  - id: IN-07
    severity: info
    disposition: fixed
    title: "A failed re-arm after a reorg restore is alerted as \"no LP baseline\", now including the new ANTIRUG_ARM_UNBOUND path"
  - id: IN-08
    severity: info
    disposition: fixed
    title: "Generality without instantiation: the alert's `failed` / `unknown` wording and the verdict-checking guards can never be reached at either call site"
  - id: IN-09
    severity: info
    disposition: skipped
    title: "Phantom requirement: the loader's once-guard covers a double load that no production process performs"
  - id: IN-30
    severity: info
    disposition: fixed
    title: "check-empty-files.sh uses `:$f` as the object name and silently skips any `cat-file` failure"
  - id: IN-31
    severity: info
    disposition: fixed
    title: "run-fork-suite trusts whatever report file sits at its pid path, and has no Node floor"
  - id: IN-32
    severity: info
    disposition: fixed
    title: "The Node floor is major 26 while engines and .nvmrc require 26.15.0; the comment says they are equal"
  - id: IN-33
    severity: info
    disposition: fixed
    title: "`@types/node` is still on 22 while the runtime is Node 26"
  - id: IN-34
    severity: info
    disposition: fixed
    title: "`.prettierignore` lists the removed root `ignition/` folder"
  - id: IN-35
    severity: info
    disposition: fixed
    title: "The \"standalone\" contracts package needs the root `node_modules` for its deploy CLI"
  - id: IN-50
    severity: info
    disposition: fixed
    title: "The AC-29 static check proves the gate call exists, not that it runs first; realMainnetGate.ts claims more"
  - id: IN-51
    severity: info
    disposition: fixed
    title: "watchProcessTree's PowerShell wait for \"GO\" has no limit, and an empty watch reports exited: true"
  - id: IN-52
    severity: info
    disposition: fixed
    title: "The new antiRugRegistry singleton is missing from the duplicate-load guard test"
  - id: IN-53
    severity: info
    disposition: fixed
    title: "Necessity: already-defended-elsewhere. Empty detector mocks guard a module nothing in these tests imports"
  - id: IN-54
    severity: info
    disposition: fixed
    title: "ethersV6BigIntArithmetic's header and section comment describe tests that no longer exist"
  - id: IN-55
    severity: info
    disposition: fixed
    title: "envExampleReadSync's call-site resolution over-matches, which can hide an unread .env.example key"
  - id: IN-56
    severity: info
    disposition: fixed
    title: "The .env.test lock-step rule is written three times, with different key-case handling"
  - id: IN-70
    severity: info
    disposition: fixed
    title: "The three replay files stop interval mining only inside the test body; the afterAll guard 25-26 added to captureRehearsal is missing from them"
  - id: IN-71
    severity: info
    disposition: fixed
    title: "The \".bak was created\" check in the legacy-JSON upgrade case cannot fail, because tempRepo writes `.bot-state.json.bak` before the run"
  - id: IN-72
    severity: info
    disposition: fixed
    title: "The honeypots README's \"Test wiring\" step contradicts the corrected header"
  - id: IN-73
    severity: info
    disposition: fixed
    title: "honeypotDeploy.eth.test.ts skips silently if the Ignition record path moves, which goes against the fail-closed policy 25-06 applied to the fork files"
  - id: IN-74
    severity: info
    disposition: fixed
    title: "Impossible-state guard: artifact re-checks in test bodies after beforeAll has already thrown"
  - id: IN-90
    severity: info
    disposition: fixed
    title: "The arm-unbound test does not pin the cause it claims, and the alert it accepts gives the wrong reason"
  - id: IN-91
    severity: info
    disposition: fixed
    title: "The identity test header says there are five guarded modules; there are six"
  - id: IN-92
    severity: info
    disposition: fixed
    title: "\"FakeWebSocket matches ws\" dropped its version pin, but the test still checks hardcoded expectations, not the ws library"
  - id: IN-93
    severity: info
    disposition: fixed
    title: "An empty section header was left behind in scriptsStatic.ts"
  - id: IN-94
    severity: info
    disposition: fixed
    title: "The env matrix lists loader variables under the config module, and its failure message points to the wrong file"
  - id: IN-95
    severity: info
    disposition: deferred
    title: "`sc.registry` and `sc.graph.registry` are two different registries"
---

# Phase 25: Code Review Disposition

| Finding | Severity | Disposition | Source |
|---------|----------|-------------|--------|
| WR-01 | warning | fixed | 25-REVIEW-FIX.md iteration 2 (4033ee5b RED, e0fcecbc; OD-77) |
| WR-30 | warning | fixed | 25-REVIEW-FIX.md (251d1324) |
| WR-31 | warning | fixed | 25-REVIEW-FIX.md (2b847be4) |
| WR-32 | warning | fixed | 25-REVIEW-FIX.md (51dccd96) |
| WR-33 | warning | fixed | 25-REVIEW-FIX.md (2fcccfb0) |
| WR-34 | warning | fixed | 25-REVIEW-FIX.md (e0d814bc, f4511c8b) |
| WR-35 | warning | fixed | 25-REVIEW-FIX.md (acad8c45) |
| WR-50 | warning | fixed | 25-REVIEW-FIX.md (8edd4637 RED, 5ae9c072) |
| WR-51 | warning | fixed | 25-REVIEW-FIX.md (f1400e78 RED, 129f19fb) |
| WR-52 | warning | fixed | 25-REVIEW-FIX.md (05a941f4) |
| WR-70 | warning | fixed | 25-REVIEW-FIX.md (aa8b5549) |
| WR-71 | warning | fixed | 25-REVIEW-FIX.md (63f8a057) |
| WR-90 | warning | fixed | 25-REVIEW-FIX.md (52031236) |
| WR-91 | warning | fixed | assertion-edit records 3928946a (21 equivalent, 1 stricter; reviewed_by wave-W4 gate) |
| WR-92 | warning | fixed | 25-REVIEW-FIX.md (14cc38b9) |
| IN-01 | info | fixed | 25-REVIEW-FIX.md (6c5ef154) |
| IN-02 | info | fixed | 25-REVIEW-FIX.md iteration 2 (2afdb016 RED, dc14566d; OD-77) |
| IN-03 | info | fixed | 25-REVIEW-FIX.md (2ad42144) |
| IN-04 | info | fixed | 25-REVIEW-FIX.md (57c837b6) |
| IN-05 | info | fixed | 25-REVIEW-FIX.md (dc64e505) |
| IN-06 | info | fixed | 25-REVIEW-FIX.md (abd375de) |
| IN-07 | info | fixed | 25-REVIEW-FIX.md iteration 2 (1da19b4d, 13030b6e RED, c58e696e; OD-78) |
| IN-08 | info | fixed | 25-REVIEW-FIX.md (ff622a05) |
| IN-09 | info | skipped | operator ruling D-15 (keep AC-14) |
| IN-30 | info | fixed | 25-REVIEW-FIX.md (9105e689 RED, 23a7fd26) |
| IN-31 | info | fixed | 25-REVIEW-FIX.md (20d35817) |
| IN-32 | info | fixed | 25-REVIEW-FIX.md (8ede4d33) |
| IN-33 | info | fixed | Root fixed by 26-09 (9137b77c, root `@types/node` 26.6.12); the `contracts/` half (still 22.19.15) is re-owned to Phase 30 (HH-02..HH-05). Was deferred: deferred-items.md, owner Phase 26 (needs npm install; 575603a7) |
| IN-34 | info | fixed | 25-REVIEW-FIX.md (0b210ecb) |
| IN-35 | info | fixed | 25-REVIEW-FIX.md (def41b3a) |
| IN-50 | info | fixed | 25-REVIEW-FIX.md (269227af, 1af2e1cc) |
| IN-51 | info | fixed | 25-REVIEW-FIX.md (6c60f434) |
| IN-52 | info | fixed | 25-REVIEW-FIX.md (fb674cd5) |
| IN-53 | info | fixed | 25-REVIEW-FIX.md (ca2fc56b) |
| IN-54 | info | fixed | 25-REVIEW-FIX.md (159bd7b0) |
| IN-55 | info | fixed | 25-REVIEW-FIX.md (71d155f5 RED, c932cc53) |
| IN-56 | info | fixed | 25-REVIEW-FIX.md (acdc4a59) |
| IN-70 | info | fixed | 25-REVIEW-FIX.md (4fcefcf4) |
| IN-71 | info | fixed | 25-REVIEW-FIX.md (c1d0ebfd) |
| IN-72 | info | fixed | 25-REVIEW-FIX.md (fd95b200) |
| IN-73 | info | fixed | 25-REVIEW-FIX.md (3d9b4672) |
| IN-74 | info | fixed | 25-REVIEW-FIX.md (3c857929) |
| IN-90 | info | fixed | 25-REVIEW-FIX.md (9581f5af) |
| IN-91 | info | fixed | 25-REVIEW-FIX.md (b5d36268) |
| IN-92 | info | fixed | 25-REVIEW-FIX.md (d1dadd8b) |
| IN-93 | info | fixed | 25-REVIEW-FIX.md (42a989d0) |
| IN-94 | info | fixed | 25-REVIEW-FIX.md (c4bcb7fc) |
| IN-95 | info | deferred | deferred-items.md (operator: "Leave it for later") |
