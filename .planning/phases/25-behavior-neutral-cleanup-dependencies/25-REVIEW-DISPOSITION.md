---
phase: 25
review: 25-REVIEW.md
titles: json
findings:
  - id: WR-01
    severity: warning
    disposition: open
    title: "The env loader discards dotenv's read error and silences the only signal a .env failed to load"
  - id: WR-30
    severity: warning
    disposition: open
    title: "The single env loader removed the dotenv stdout line from seven operator CLIs; the code says the output is unchanged"
  - id: WR-31
    severity: warning
    disposition: open
    title: "The docs give Node 22 as the runtime and CI version; HEAD runs Node 26.15.0 and every gate script refuses Node 22"
  - id: WR-32
    severity: warning
    disposition: open
    title: "Docs still name files this phase deleted"
  - id: WR-33
    severity: warning
    disposition: open
    title: "Docs describe env loading, tooling and dependency versions this phase changed"
  - id: WR-34
    severity: warning
    disposition: open
    title: "CI no longer type-checks anything in the contracts package"
  - id: WR-35
    severity: warning
    disposition: open
    title: "Already defended elsewhere: the serializer record-folder source-text check repeats the runtime folder check below it"
  - id: WR-50
    severity: warning
    disposition: open
    title: "The DB tripwire does not check better-sqlite3 13's file-descriptor open route (commit 3597da58, with the 25-22 bump 5fd187c8)"
  - id: WR-51
    severity: warning
    disposition: open
    title: "Deleting keys from .env.example silently took them out of the rails' env scrub (commit 144c019d)"
  - id: WR-52
    severity: warning
    disposition: open
    title: "The legacy-package checks in ethersV6ToolboxConfig still read only the root manifest after Hardhat moved to contracts/ (commit cc232149)"
  - id: WR-70
    severity: warning
    disposition: open
    title: "captureRehearsal's stage-1 \"exit_state KEPT\" check passes only because the read falls inside the finality re-check's 12 s sleep"
  - id: WR-71
    severity: warning
    disposition: open
    title: "exitStatePersistence Test 3 still seeds the legacy, probe-less row shape, so the failed-held restart case runs the pre-schema-13 re-baseline path, not the production one"
  - id: WR-90
    severity: warning
    disposition: open
    title: "The AUD-BUY-032 fixedBug measured value changed meaning (behavioral call to file-existence check), with no assertion_edits record"
  - id: WR-91
    severity: warning
    disposition: open
    title: "fixedBug `actual` values are fed by helpers and locals that the phase edited, and the assertion-edit gate cannot see those edits (081e7eb2, 46011787)"
  - id: WR-92
    severity: warning
    disposition: open
    title: "The AUD-DB-005 knownBug and its register record name a cause that plan 25-15 made false, so the Phase 29 fix reading is now wrong"
  - id: IN-01
    severity: info
    disposition: open
    title: "The loader still honors shell DOTENV_ENCODING / DOTENV_FAST / DOTENV_DEBUG (and the DOTENV_CONFIG_* forms)"
  - id: IN-02
    severity: info
    disposition: open
    title: "\"Shell wins\" uses `in`, which also matches Object.prototype names; dotenv's populate used an own-property check"
  - id: IN-03
    severity: info
    disposition: open
    title: "tokenSafety's module logger is now unused"
  - id: IN-04
    severity: info
    disposition: open
    title: "A stale comment points at a function this phase deleted"
  - id: IN-05
    severity: info
    disposition: open
    title: "The legacy no-argument path of getProvider has no production caller left"
  - id: IN-06
    severity: info
    disposition: open
    title: "Legacy CONFIG addresses now have no src/scripts reader, and their comment names callers that do not exist"
  - id: IN-07
    severity: info
    disposition: open
    title: "A failed re-arm after a reorg restore is alerted as \"no LP baseline\", now including the new ANTIRUG_ARM_UNBOUND path"
  - id: IN-08
    severity: info
    disposition: open
    title: "Generality without instantiation: the alert's `failed` / `unknown` wording and the verdict-checking guards can never be reached at either call site"
  - id: IN-09
    severity: info
    disposition: open
    title: "Phantom requirement: the loader's once-guard covers a double load that no production process performs"
  - id: IN-30
    severity: info
    disposition: open
    title: "check-empty-files.sh uses `:$f` as the object name and silently skips any `cat-file` failure"
  - id: IN-31
    severity: info
    disposition: open
    title: "run-fork-suite trusts whatever report file sits at its pid path, and has no Node floor"
  - id: IN-32
    severity: info
    disposition: open
    title: "The Node floor is major 26 while engines and .nvmrc require 26.15.0; the comment says they are equal"
  - id: IN-33
    severity: info
    disposition: open
    title: "`@types/node` is still on 22 while the runtime is Node 26"
  - id: IN-34
    severity: info
    disposition: open
    title: "`.prettierignore` lists the removed root `ignition/` folder"
  - id: IN-35
    severity: info
    disposition: open
    title: "The \"standalone\" contracts package needs the root `node_modules` for its deploy CLI"
  - id: IN-50
    severity: info
    disposition: open
    title: "The AC-29 static check proves the gate call exists, not that it runs first; realMainnetGate.ts claims more"
  - id: IN-51
    severity: info
    disposition: open
    title: "watchProcessTree's PowerShell wait for \"GO\" has no limit, and an empty watch reports exited: true"
  - id: IN-52
    severity: info
    disposition: open
    title: "The new antiRugRegistry singleton is missing from the duplicate-load guard test"
  - id: IN-53
    severity: info
    disposition: open
    title: "Necessity: already-defended-elsewhere. Empty detector mocks guard a module nothing in these tests imports"
  - id: IN-54
    severity: info
    disposition: open
    title: "ethersV6BigIntArithmetic's header and section comment describe tests that no longer exist"
  - id: IN-55
    severity: info
    disposition: open
    title: "envExampleReadSync's call-site resolution over-matches, which can hide an unread .env.example key"
  - id: IN-56
    severity: info
    disposition: open
    title: "The .env.test lock-step rule is written three times, with different key-case handling"
  - id: IN-70
    severity: info
    disposition: open
    title: "The three replay files stop interval mining only inside the test body; the afterAll guard 25-26 added to captureRehearsal is missing from them"
  - id: IN-71
    severity: info
    disposition: open
    title: "The \".bak was created\" check in the legacy-JSON upgrade case cannot fail, because tempRepo writes `.bot-state.json.bak` before the run"
  - id: IN-72
    severity: info
    disposition: open
    title: "The honeypots README's \"Test wiring\" step contradicts the corrected header"
  - id: IN-73
    severity: info
    disposition: open
    title: "honeypotDeploy.eth.test.ts skips silently if the Ignition record path moves, which goes against the fail-closed policy 25-06 applied to the fork files"
  - id: IN-74
    severity: info
    disposition: open
    title: "Impossible-state guard: artifact re-checks in test bodies after beforeAll has already thrown"
  - id: IN-90
    severity: info
    disposition: open
    title: "The arm-unbound test does not pin the cause it claims, and the alert it accepts gives the wrong reason"
  - id: IN-91
    severity: info
    disposition: open
    title: "The identity test header says there are five guarded modules; there are six"
  - id: IN-92
    severity: info
    disposition: open
    title: "\"FakeWebSocket matches ws\" dropped its version pin, but the test still checks hardcoded expectations, not the ws library"
  - id: IN-93
    severity: info
    disposition: open
    title: "An empty section header was left behind in scriptsStatic.ts"
  - id: IN-94
    severity: info
    disposition: open
    title: "The env matrix lists loader variables under the config module, and its failure message points to the wrong file"
  - id: IN-95
    severity: info
    disposition: open
    title: "`sc.registry` and `sc.graph.registry` are two different registries"
---

# Phase 25: Code Review Disposition

| Finding | Severity | Disposition | Source |
|---------|----------|-------------|--------|
| WR-01 | warning | open | 25-REVIEW.md |
| WR-30 | warning | open | 25-REVIEW.md |
| WR-31 | warning | open | 25-REVIEW.md |
| WR-32 | warning | open | 25-REVIEW.md |
| WR-33 | warning | open | 25-REVIEW.md |
| WR-34 | warning | open | 25-REVIEW.md |
| WR-35 | warning | open | 25-REVIEW.md |
| WR-50 | warning | open | 25-REVIEW.md |
| WR-51 | warning | open | 25-REVIEW.md |
| WR-52 | warning | open | 25-REVIEW.md |
| WR-70 | warning | open | 25-REVIEW.md |
| WR-71 | warning | open | 25-REVIEW.md |
| WR-90 | warning | open | 25-REVIEW.md |
| WR-91 | warning | open | 25-REVIEW.md |
| WR-92 | warning | open | 25-REVIEW.md |
| IN-01 | info | open | 25-REVIEW.md |
| IN-02 | info | open | 25-REVIEW.md |
| IN-03 | info | open | 25-REVIEW.md |
| IN-04 | info | open | 25-REVIEW.md |
| IN-05 | info | open | 25-REVIEW.md |
| IN-06 | info | open | 25-REVIEW.md |
| IN-07 | info | open | 25-REVIEW.md |
| IN-08 | info | open | 25-REVIEW.md |
| IN-09 | info | open | 25-REVIEW.md |
| IN-30 | info | open | 25-REVIEW.md |
| IN-31 | info | open | 25-REVIEW.md |
| IN-32 | info | open | 25-REVIEW.md |
| IN-33 | info | open | 25-REVIEW.md |
| IN-34 | info | open | 25-REVIEW.md |
| IN-35 | info | open | 25-REVIEW.md |
| IN-50 | info | open | 25-REVIEW.md |
| IN-51 | info | open | 25-REVIEW.md |
| IN-52 | info | open | 25-REVIEW.md |
| IN-53 | info | open | 25-REVIEW.md |
| IN-54 | info | open | 25-REVIEW.md |
| IN-55 | info | open | 25-REVIEW.md |
| IN-56 | info | open | 25-REVIEW.md |
| IN-70 | info | open | 25-REVIEW.md |
| IN-71 | info | open | 25-REVIEW.md |
| IN-72 | info | open | 25-REVIEW.md |
| IN-73 | info | open | 25-REVIEW.md |
| IN-74 | info | open | 25-REVIEW.md |
| IN-90 | info | open | 25-REVIEW.md |
| IN-91 | info | open | 25-REVIEW.md |
| IN-92 | info | open | 25-REVIEW.md |
| IN-93 | info | open | 25-REVIEW.md |
| IN-94 | info | open | 25-REVIEW.md |
| IN-95 | info | open | 25-REVIEW.md |
