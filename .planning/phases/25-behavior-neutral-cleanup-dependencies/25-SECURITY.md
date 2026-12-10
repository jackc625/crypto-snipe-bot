---
phase: "25"
slug: "behavior-neutral-cleanup-dependencies"
status: verified
# threats_open = count of OPEN threats at or above workflow.security_block_on severity (the blocking gate)
threats_open: 0
asvs_level: 1
created: "2026-12-10"
---

# Phase 25 — Security

> Per-phase security contract: threat register, accepted risks, and audit trail.

All 26 plans had a `<threat_model>` block at plan time, so this register comes from the plans: 71 rows, of which 1 is critical, 32 high, 30 medium and 8 low; 70 are mitigate and 1 is accept (T-25-66). `T-25-SC` appears once per plan that adds packages (25-09, 25-12, 25-22, 25-23). Each row was checked against the code at HEAD `1d376450` (branch phase-25-behavior-neutral-cleanup-dependencies), ASVS level 1, block_on high.

How each row was checked: three gsd-security-auditor agents read the code in parallel slices, S1 (25-01..25-09, 24 rows), S2 (25-10..25-18, 23 rows) and S3 (25-19..25-26, 24 rows). Each returned file:line, test or record evidence for every row and a read log. They cite the post-merge railed suite at HEAD (run vpu-20261210T061814-18500-6dd56e: 2656/2656, verdict untouched, ledger ok) and fork run 4 (19 files, 65 passed, 1 labelled skip, verdict untouched) only after confirming the named test exists and asserts the mitigation.

**Result:** 70 rows closed on evidence. One row was OPEN at the block threshold: `T-25-SC` of 25-09 (the contracts package's transitive versions). The operator accepted it on record on 2026-12-10 (AR-25-01), so `threats_open: 0`.

---

## Trust Boundaries

| Boundary | Description | Plans |
|----------|-------------|-------|
| git history → register check | commit messages are untrusted text read by check.ts | 25-01 |
| gate → live data/ | the suite must leave data/ byte-identical | 25-02 |
| agent → protected files | data/, .env* and the Ignition record must stay byte-identical | 25-03 |
| staged file names → shell | names are untrusted text in a bash loop | 25-04 |
| operator shell → Hardhat child | the parent may hold real keys and RPC URLs | 25-05 |
| fork tests → node on 127.0.0.1:8545 | the node may not be the harness's own | 25-06 |
| operator scripts → trading wallet | the deleted scripts signed with the bot's key | 25-07 |
| register records → closure claims | a closure must name a real fix commit | 25-08 |
| npm registry → contracts/node_modules | packages enter a new lockfile | 25-09 |
| Hardhat compile → real .env | the config could load the deploy key | 25-09 |
| CI → contracts toolchain | Slither/Mythril must scan the moved source | 25-10 |
| real .env → .env.example | real secrets must never be copied | 25-11 |
| npm registry → root devDependencies | four new dev tools | 25-12 |
| gate → data/ | the suite must leave data/ byte-identical | 25-13, 25-21 |
| module graph → bot boot order | deletions must not move side-effecting modules | 25-14 |
| .env file → process.env | secrets enter the process once, at the entry point | 25-15 |
| shell env → loader | DOTENV_* or shell values must not redirect or be overridden | 25-15 |
| .env → operator scripts | scripts that hold the wallet or dashboard key read .env | 25-16 |
| exit engine → anti-rug detector | position teardown and reorg re-arm cross it | 25-17 |
| Telegram alpha message → buy handlers | untrusted message routes to the snipe handlers | 25-18 |
| gating result → operator alert | what the operator is told about a token | 25-19 |
| static analysis → deletions | knip's view must not hide a dynamic caller | 25-20 |
| agent → production database | only the operator touches data/; the agent opens copies | 25-22 |
| npm registry → native driver | a new major of the DB driver | 25-22 |
| npm registry → root runtime dependencies | submission-path libraries change versions | 25-23 |
| operator machine → Node runtime | a machine-wide switch would affect other projects | 25-24 |
| gate tools → runtime | tools must refuse an unsupported Node | 25-24 |
| npm resolver → lockfile | peer checks back on for every package | 25-25 |
| operator shell → fork harness | the archive RPC URL is a secret | 25-26 |
| operator real .env → preflight | read-only check on real settings | 25-26 |

---

## Threat Register

| Threat ID | Plan | Category | Component | Severity | Disposition | Mitigation (plan) | Evidence at HEAD 1d376450 | Status |
|-----------|------|----------|-----------|----------|-------------|-------------------|---------------------------|--------|
| T-25-01 | 25-01 | Tampering | ignition/deployments/** under core.autocrlf=true | high | mitigate | `-text` rule plus sha256 against the 2026-12-08-2 manifest (Task 1); any mismatch is D-STOP-THE-LINE | `.gitattributes:5` `contracts/ignition/deployments/** -text`; `git ls-files --eol` attr/-text on all 10; `IGNITION OK 10` re-run at HEAD vs the 2026-12-08-2 manifest | closed |
| T-25-02 | 25-01 | Repudiation | phase-25 closure records | medium | mitigate | fix_commit must be in HEAD's history and carry `Fixes: <ID>`; self-test cases prove the refusals | `d120.ts:136-142` judgePhase25Fix, called at `check.ts:486-490,934-940`; self-tests 147-149 (`check.ts:4812-4922`) cover the refusals | closed |
| T-25-03 | 25-01 | Tampering | commit messages parsed by check.ts | low | mitigate | reuse d120.ts's argument-array git reading; exact-line match, no shell | `lib.ts:319-326` execFileSync git argument array, no shell; `revert-proof.ts:179-184` exact `^Fixes:` line; `d120.ts:149` reuses it | closed |
| T-25-65 | 25-01 | Repudiation | AC-14 consecutive-fix rule after the merge-aware chain | high | mitigate | only the chain's construction changes (merged branches expanded in their own first-parent order); separations by a commit, a merge or a non-based junction stay failures, each pinned by an `AC-14 merge:` self-test case shown failing first; the frozen_at_sha anchor is unchanged | `revert-proof.ts:642-666` mergeAwareChain; `consecutiveProblem` 416-432 keeps adjacency; six `AC-14 merge:` cases 1875-1965; RED c746349 before fix 09200b7; frozen_at_sha unchanged | closed |
| T-25-04 | 25-02 | Tampering | data/ during the full suite | high | mitigate | verify-prod-untouched wraps the suite (raw-byte before/after compare, never opens the DB) | `wave-gate.sh:113` wraps the suite in verify-prod-untouched (raw-byte sha256 of data/, exit 1 on any diff, `verify-prod-untouched.ts:201-204,895`); suite step exit 0 in W1-W4 | closed |
| T-25-05 | 25-02 | Repudiation | a gate that passes a skipped recording | medium | mitigate | check-recordings-compared --run-log on the same run (AC-51) | `wave-gate.sh:118` check-recordings-compared on the same run log; every tracked recording must `match` (`check-recordings-compared.ts:29-33`); exit 0 in W1-W4 | closed |
| T-25-06 | 25-03 | Tampering | data/ and .env* during the sweep | high | mitigate | operator before/after sha256 (Task 1, Task 3); the agent never names those paths | `25-HYG01-SWEEP.json:50-55` SWEEP-UNTOUCHED; protected before/after hash files `cmp -s` identical (re-checked 2026-12-10); after-hash run by the orchestrator at the operator's request | closed |
| T-25-07 | 25-03 | Information disclosure | cookies.txt | medium | mitigate | copied by bytes, hashed, never printed; lands only in the operator's backups folder | `25-HYG01-SWEEP.json:16-22` name, size and sha256 only; cookies.txt never tracked on any ref, ignored (`.gitignore:25`) | closed |
| T-25-08 | 25-03 | Denial of service | backup-state / db-upgrade refusing after the .bak is gone | medium | mitigate | .bak made optional in the same plan; self-test and dbUpgrade tests | `backup-state.ts:202-209,581-583` (.bak allowed absent, copied as a regular file); self-check m/n/o 1311-1337; `backupState.test.ts` 15/15 | closed |
| T-25-09 | 25-04 | Tampering | names with spaces or newlines in check-empty-files.sh | low | mitigate | NUL-delimited names, quoted `":$f"`, no eval | `check-empty-files.sh:41,47,54` NUL-delimited names, `git cat-file -s`, no eval; self-test case (f) `odd dir/café note.txt` | closed |
| T-25-10 | 25-04 | Tampering | self-test touching the real repo | low | mitigate | temp repo under os.tmpdir() only, removed in finally | `check-empty-files-selftest.ts:198,228-229` mkdtemp under tmpdir, rmSync in finally; `:40-44` strips GIT_*; `:92` `git -C` | closed |
| T-25-11 | 25-05 | Information disclosure | buildHardhatChildEnv | high | mitigate | the three keys deleted from the built env; flipped unit test with planted parent values | `test/fork/helpers/hardhatChildEnv.ts:51,58` drops PRIVATE_KEY, DEPLOY_PRIVATE_KEY, ALCHEMY_URL; `hardhatChildEnv.test.ts:24-55` plants all three and checks sentinels | closed |
| T-25-12 | 25-05 | Information disclosure | hardhat.config.ts dotenv under the harness | high | mitigate | dotenv skipped when the rails state is present; rails also block the .env read (unchanged) | `contracts/hardhat.config.ts:10-12` dotenv only outside the rails; `hardhatConfigIsolation.test.ts:16,152`; `core.cjs:22-23,56,788` blocks .env reads | closed |
| T-25-13 | 25-05 | Elevation of privilege | implicit mainnet fork through ALCHEMY_URL | medium | mitigate | fallback removed; ETH_FORK_RPC_URL only | `contracts/hardhat.config.ts:101-102` forks from ETH_FORK_RPC_URL only; 0 ALCHEMY_URL in tracked contracts/; root hardhat.config.ts gone | closed |
| T-25-14 | 25-06 | Elevation of privilege | a fork test signing against a chainId-1 node | high | mitigate | requireRealMainnetGate in every node-talking file; throws; loopback chainId-1 test | `realMainnetGate.ts:51-55` throws; all 19 node-talking fork files call it directly or via `forkKit.ts:95-96`; static rules `forkHarnessGuards.test.ts:302-321`, loopback chainId check 440-450; fork run 4 passed | closed |
| T-25-15 | 25-06 | Repudiation | a fork pass with nothing executed | high | mitigate | run-fork-suite.ts zero-executed check counts node-talking files only (the node-free files cannot satisfy it); mandatory preconditions throw | `run-fork-suite.ts:58-71,91-101` zero-executed and missing-report failures; `forkRpcUrl.ts:18-21` throws on a missing URL; tests `forkHarnessGuards.test.ts:350-402` | closed |
| T-25-16 | 25-07 | Elevation of privilege | addLiquidity.ts / deploySepoliaTest.ts signing with PRIVATE_KEY | medium | mitigate | deleted (D-07); census proves the sites are gone | both scripts and AUD-SCRIPTS-001.test.ts deleted, 0 references; census floor 17 with no rows for them; W4 census 17 sites (15 locked, 2 unlocked), 0 problems | closed |
| T-25-17 | 25-07 | Repudiation | census floor lowered without cause | medium | mitigate | --check-floor-history requires the registered finding IDs in the lowering commit | `check-signing-census.ts:2978-3046` floor-lowering commit must name a registered AUD- ID; 3653e509 (24 to 17) names AUD-SCRIPTS-001/-002; floor-history exit 0 in W1-W4 | closed |
| T-25-18 | 25-08 | Repudiation | phase-25 fixed records | medium | mitigate | check.ts phase-25 rule (fix commit in history with its Fixes line) | same rule (`d120.ts:136-142`, `check.ts:934-940`); all 7 phase-25 fixed records name HEAD-ancestor commits with the exact `Fixes:` line; triage exit 0 W1-W4 | closed |
| T-25-19 | 25-08 | Tampering | data/ during the gate suite | high | mitigate | verify-prod-untouched wraps the suite (unchanged rail) | `gate/W1-GATE-RESULT.json` run 3 @01aac6ac: railed suite under verify-prod-untouched exit 0, 2605/2605 | closed |
| T-25-SC | 25-09 | Tampering | npm installs in contracts/ | high | mitigate | exact pins equal to today's root lock (no new versions); D-12 recorded the operator's approval of the flagged list; no install scripts added | Direct pins 23/23 equal the pre-25-09 root lock, no lifecycle scripts, all 587 entries registry-resolved with integrity; **51 transitive versions are new and unreviewed: accepted by the operator 2026-12-10 (AR-25-01); toolchain advisories registered as AUD-CONTRACTS-007 (Phase 30)** | closed (accepted, AR-25-01) |
| T-25-20 | 25-09 | Tampering | Ignition record during the move | high | mitigate | git mv only (100% renames), -text rule moved in the same commit, sha256 against the manifest; mismatch is D-STOP-THE-LINE | 67607944: 18 renames all 100%, `.gitattributes` rule moved in the same commit; `IGNITION OK 10` at HEAD; `25-HH01-EVIDENCE.json` ignition_all_equal true | closed |
| T-25-21 | 25-09 | Tampering | contract bytecode drift through a Hardhat version change | high | mitigate | Hardhat pinned 2.26.0 (evmVersion default paris for 0.8.28); pre/post table cmp; mismatch is D-STOP-THE-LINE | `contracts/package.json` hardhat `2.26.0` exact (lock 2.26.0); `25-HH01-EVIDENCE.json` 18/18 contracts bytecode and deployedBytecode equal (solc 0.8.28, paris); no contracts/ commit after 2c2cfe5b | closed |
| T-25-22 | 25-09 | Information disclosure | compile reading the real .env | high | mitigate | compiles run with buildHardhatChildEnv (sentinels, rails preload); the unchanged 25-05 guard skips dotenv when the rails state is present, and the rails preload blocks any .env read | compile env = buildHardhatChildEnv (`25-HH01-EVIDENCE.json`); `setup.ts:25-38` both Hardhat launches use it with cwd contracts/ (`hardhatChildEnv.test.ts:95-131`); CI compile has no .env or secrets | closed |
| T-25-23 | 25-10 | Tampering | backup-state record path | high | mitigate | new path plus --self-check; old archives still verify (A8); repo-wide grep for readers of the old path | `backup-state.ts:200,208` use contracts/ignition/deployments; verifyFolder reads only the archive MANIFEST; `backupState.test.ts` SELF-CHECK 15/15; 2026-12-08-2 VERIFY OK; old-path grep empty | closed |
| T-25-24 | 25-10 | Repudiation | CI audit gate silently scanning nothing | medium | mitigate | jobs keep the contracts/** trigger and scan contracts/contracts/honeypot/HoneypotChecker.sol from the package | `.github/workflows/test.yml:149-154` `contracts/**` filter; Slither 204-215 and Mythril 257-265 on contracts/honeypot/HoneypotChecker.sol from `working-directory: contracts`; Linux run visible at push | closed |
| T-25-25 | 25-10 | Elevation of privilege | stale root artifacts/ letting deleted scripts or old paths load | low | mitigate | root artifacts/, cache/, typechain-types/ deleted; no shim (D-ROLLBACK) | root artifacts/, cache/, typechain-types/, ignition/, hardhat.config.ts absent and untracked; no alias or shim in package.json/tsconfig; root build-output grep empty | closed |
| T-25-26 | 25-11 | Information disclosure | .env.example defaults | high | mitigate | hand-written defaults; the agent never reads .env (P11, judgment at review) | every secret key in `.env.example` is a placeholder or empty; secret-shape scan finds only the public checker address (matches `deployed_addresses.json`); 144c019d "defaults taken from the code, never from a real .env" | closed |
| T-25-27 | 25-11 | Tampering | rails scrub list after key removals | medium | mitigate | scrub set is example keys + sentinel keys; test-only keys stay in test/.env.test; envExampleSync lock-step test | `test/rails/core.cjs:1360` scrub set from example keys + sentinels + static + extra keys, prefix regex :137; `envExampleSync.test.ts:46-58` lock-step | closed |
| T-25-SC | 25-12 | Tampering | prettier, prettier-plugin-tailwindcss, knip, dependency-cruiser installs | high | mitigate | package-legitimacy audit in 25-RESEARCH.md (official repos, millions of weekly downloads, no install scripts); operator approved the flagged list (D-12, recorded in the commit body); exact pins | legitimacy audit `25-RESEARCH.md:171-187`; D-12 (`25-CONTEXT.md:112`, aee2721c body); exact pins `package.json:66-70` (prettier 3.10.2, plugin-tailwindcss 0.8.1, knip 6.55.0, dependency-cruiser 18.9.1); no hasInstallScript | closed |
| T-25-28 | 25-12 | Tampering | formatting changing semantics or recordings | medium | mitigate | Prettier is semantics-preserving for TS; recordings excluded; tsc x3 and the source-text tests run; the W2 gate's realpath run compares every recording | `.prettierignore` excludes recordings, fixtures, contracts/, data/; fmt commit 20a90da8 touches 0 excluded paths of 651; W2 gate recordings compared exit 0 | closed |
| T-25-29 | 25-13 | Repudiation | commit order claims (AC-53) | medium | mitigate | merge-base ancestry checks recorded in the gate record | W2-GATE-RESULT order_checks pass; merge-base re-verified (1fb65810, 113160f4 ancestors of 67607944; 6cb4be82 of 20a90da8) | closed |
| T-25-30 | 25-13 | Tampering | data/ during the gate suite | high | mitigate | verify-prod-untouched wraps the suite (unchanged rail) | `wave-gate.sh:113` suite under verify-prod-untouched (data/ snapshot diff, `:17-25,206-244`); exit 0 in W2, W3, W4 (2656/2656 on Node 26) | closed |
| T-25-31 | 25-14 | Tampering | boot evaluation order after import removals | medium | mitigate | only TypeScript-elided imports removed; realpath ordering tests; recordings compared at the W3 gate | bot.ts removals were type-elided imports, `bot.ts:5-22` keeps ./utils/tokenSafety at the same point; ordering tests pass; W3 recordings 158/158 (tokenSafety runtime-import drops recorded in 25-14-SUMMARY) | closed |
| T-25-32 | 25-14 | Denial of service | sell lock keyed two ways (AUD-EXIT-012) | low | mitigate | one-argument key space removed; two-argument callers unchanged | `exitManager.ts:65-67` sellLockKey only `${chain}:${token}`; tryAcquireSellLock :69, releaseSellLock :89, clearAllTimersForToken :370 two-argument only; all callers pass two | closed |
| T-25-33 | 25-14 | Elevation of privilege | a deleted signing site hiding a live caller | medium | mitigate | AC-11 search incl. vi.mock and dynamic imports; check:census after each deletion | no caller of the deleted modules or functions in src/, test/, dashboard/; W3 check-vi-mock and census exit 0 (17/17) | closed |
| T-25-34 | 25-15 | Information disclosure | real .env under tests | high | mitigate | VITEST gate identical to config.ts:6; SAFE-02 rails block the read independently; dotenvSrcSkip | `src/env/loadEnv.ts:41` skips under VITEST; rails block .env by basename (`core.cjs:414-434`); `dotenvSrcSkip.test.ts:103-136,187` | closed |
| T-25-35 | 25-15 | Tampering | DOTENV_PATH / DOTENV_OVERRIDE in a shell (dotenv 18 honors them when options are absent) | medium | mitigate | explicit path, override false and quiet in every call | `loadEnv.ts:43` explicit path, override:false, quiet:true; `entryEnvFirst.test.ts:315-324` the only dotenv user in src/ and scripts/ (contracts calls are T-25-66) | closed |
| T-25-36 | 25-15 | Tampering | load-order change moving a value the bot reads at load | high | mitigate | D-03 inventory: only LOG_LEVEL changes, held back for main; env matrix and AUD-DB-005 byte/claim checks; recordings compared at the W3 gate | `src/main.ts:30` first import loadLegacyLogOrder (holds LOG_LEVEL back, `:12`); `AUD-DB-005.test.ts:80-116`; `envMatrix.test.ts:734`; W3 recordings 158/158 | closed |
| T-25-37 | 25-16 | Information disclosure | env-free tools starting to read .env | medium | mitigate | D-11 named list; the partition test fails on any loader import there | `entryEnvFirst.test.ts:50-75` ENV_FREE_SCRIPTS (24); case (b) 285-303 walks each import closure; case (c) 305-313 fails on an unclassified script (33 = 9 + 24) | closed |
| T-25-38 | 25-16 | Tampering | preflight LOG_LEVEL behavior | low | mitigate | plain variant pinned for preflight (D-03 table) | `entryEnvFirst.test.ts:43` pins preflight `plain`, case (a) 267-283; `scripts/preflight.ts:37` imports ../src/env/load | closed |
| T-25-66 | 25-16 | Information disclosure | contracts/ env entries reading the root .env outside the shared loader | medium | accept | named D-11 exception in entryEnvFirst.test.ts (exactly the two files; a new dotenv caller under contracts/ fails the test); the config skip under the rails is unchanged (25-05); the deploy-key path is Phase 30 (AUD-CONTRACTS-001) | accepted at plan time: `entryEnvFirst.test.ts:77-86` CONTRACTS_REASON and case (e) 326-341 (exactly two files, explicit path); 25-16 must_haves and SUMMARY; Phase 30 owns it (AUD-CONTRACTS-001); see AR-25-02 | closed (accepted, AR-25-02) |
| T-25-39 | 25-17 | Denial of service | reorg-restore re-arm without a bound detector | high | mitigate | the bot imports the detector statically, so it binds at load; an unbound call throws into the existing not-re-armed alert (never silent); a unit case and a real-path restore case pin it | `bot.ts:152` static detector import; `detector.ts:3571` bindAntiRugArm; `registry.ts:335-345` ANTIRUG_ARM_UNBOUND; `exitEngine.ts:2764-2779` alert "NOT re-armed"; `registryArm.test.ts`, `antiRugArmUnbound.test.ts:42-79` | closed |
| T-25-40 | 25-17 | Tampering | duplicate module instance splitting the registry state | high | mitigate | registerSingleton('antiRugRegistry') on the new state module; identity test lists it | `src/anti-rug/registry.ts:153` registerSingleton; `test/realpath/ordering/identity.test.ts:74-81,122-141` SINGLETON_DUPLICATE and graph identity | closed |
| T-25-41 | 25-17 | Tampering | boot evaluation order change after exitEngine stops importing the detector | medium | mitigate | realpath ordering tests; recordings compared at the W3 gate; any difference is D-STOP-THE-LINE | ordering boot and identity pass; W3 recordings 158/158 and suite 2644/2644 with the 25-17 commits as ancestors; W4 repeats at 36da6799 | closed |
| T-25-42 | 25-18 | Denial of service | alpha drops silently unrouted when wiring is missing | medium | mitigate | handlers are a required option (compile error when missing) | `telegramListener.ts:98,143` required alphaDropHandlers, no default; `alphaDrop.ts:74` required handlers; `bot.ts:4766` passes all three; `preflightInvocation.test.ts:341-345` (toBe) | closed |
| T-25-43 | 25-18 | Tampering | scheduling change in the alpha-drop path | medium | mitigate | telegram realpath tests and the W3 gate's recording comparison; a difference is D-STOP-THE-LINE | telegram realpath tests (harnessTelegram, buyClaim, AUD-BUY-006/011/015/017/021/052/056) pass in W3 and W4; W3 recordings 158/158 (no alpha-drop-specific recording) | closed |
| T-25-44 | 25-19 | Spoofing | alert overstating safety | medium | mitigate | wording is the verdict word and method only (P8); exact-string tests | `src/newTokenAlert.ts:16-35` verdict word and evidence.method only; `newTokenAlert.test.ts:89-94` no "Verified"/"safe", exact text 101-173; `AUD-BUY-009.test.ts:64-114`, `harnessCapture.test.ts:463` | closed |
| T-25-45 | 25-19 | Tampering | a trading decision moving with the alert change | high | mitigate | the dead constant term is always false, so the skip decision is unchanged; recordings compared at the W3 gate; a difference is D-STOP-THE-LINE | 46011787 removes only `const isHoneypot = false` and the `isHoneypot \|\|` term; skip conditions `bot.ts:2679,3137`; W3/W4 recordings 158 match, 0 differ | closed |
| T-25-46 | 25-19 | Repudiation | behavior: commit without a decision | medium | mitigate | card OD-76 committed first; check:commits verifies the cited IDs in the commit's own tree | card OD-76 (17d8dc33) ancestor of 46011787 and in its own tree; own-tree rule `check-commit-taxonomy.ts:16-18,482-501`; taxonomy 0 in W3/W4; the only behavior( commit | closed |
| T-25-47 | 25-20 | Denial of service | deleting a symbol reached by string or vi.mock | medium | mitigate | AC-11 search incl. vi.mock strings before each deletion; check:vi-mock; touched modules' tests | files deleted in 15dfae8a have no string or vi.mock reference at HEAD; check-vi-mock-paths (AST resolver) exit 0 in W3/W4; suite 2644 and 2656 | closed |
| T-25-48 | 25-20 | Repudiation | knip zero reached by ignores | low | mitigate | knip.json keys pinned to entry/project (AC-56) by the verify | `knip.json:1-20` only $schema, entry, project: no ignore key, no negated pattern; `npm run knip` exit 0 in W3/W4 | closed |
| T-25-49 | 25-21 | Tampering | trace changes from the W3 refactors | high | mitigate | full realpath run with check:recordings-compared; any difference is D-STOP-THE-LINE | W3 railed run and `check-recordings-compared --run-log` exit 0, match 158, written 0, differs 0; 0 Phase 25 commits touch recordings | closed |
| T-25-50 | 25-21 | Tampering | data/ during the gate suite | high | mitigate | verify-prod-untouched wraps the suite (unchanged rail) | `wave-gate.sh:113` suite under `verify-prod-untouched --require-ledger`; exits 1 on any data/ difference (`:872-901`); W3 step exit 0 | closed |
| T-25-SC | 25-22 | Tampering | better-sqlite3 13.2.0 install | high | mitigate | legitimacy audit (official repo, 18.7M weekly, no install script); operator approved by name (D-12); one-major deps: commit | `25-RESEARCH.md:179,184` (WiseLibs, no install script); D-12 names better-sqlite3; 5fd187c8 touches only package.json and the lock; registry entry, hasInstallScript false | closed |
| T-25-51 | 25-22 | Tampering | live data/bot.db | critical | mitigate | operator-only backup and before/after fingerprints (AC-49); agent works on scratch copies under $TEMP and the backup root (P9) | `25-DEPS06-EVIDENCE.json` LIVE-DB-UNCHANGED; deps06-live-before/after `cmp -s` identical (re-checked); R9 tool works on copies only (`check-real-db-migration.ts:13-16,51-53`); fingerprint lines run by the orchestrator at the operator's request | closed |
| T-25-52 | 25-22 | Denial of service | driver behaviour change on real data | high | mitigate | 12 vs 13 comparison on the same copy (schema, WAL, kill switch, chain stop) plus the R9 migration report | DEPS06-EVIDENCE probe_12 = probe_13 (user_version 18, wal, pause_state, chain_stop); r9_12 and r9_13 pass with the same report sha; installed 13.2.0 | closed |
| T-25-SC | 25-23 | Tampering | axios, helmet, ws, ethers, express, pino, dotenv installs | high | mitigate | legitimacy audit in 25-RESEARCH.md; flagged axios/helmet/ws approved by name at latest (D-12; helmet 9.0.0 postdates the audit and is covered by that approval); overrides only to versions already in the tree ($ethers, $ws) | `25-RESEARCH.md:180-181`; D-12 names axios, helmet, ws; `25-DEPS-LATEST.json` legitimacy_checks; overrides only `{ethers:"$ethers"}`, `ws:"$ws"`; lock has one ethers 6.17.0, one ws 8.23.2 | closed |
| T-25-67 | 25-23 | Tampering | helmet 9 changing API response headers | medium | mitigate | own deps: commit; changelog items checked against the one call (contentSecurityPolicy: false); before/after header capture must be identical, else STOP to the operator | cea738a7 touches only package.json and the lock, body maps the 9.0.0 changes to `src/api/server.ts:51`; helmet header captures before/after identical (in $TEMP and the commit body; no committed pin) | closed |
| T-25-53 | 25-23 | Tampering | ethers bump changing signing | high | mitigate | check:census unchanged (AC-60); recordings compared at the final gate; D-EVIDENCE-BAR: live proof in Phase 32 | census 17, floor 17, 0 problems in W3 (before) and W4 (after); W4 recordings 158/158; ac79bd60 body defers live proof to Phase 32 (D-EVIDENCE-BAR) | closed |
| T-25-54 | 25-23 | Spoofing | session token generation | medium | mitigate | crypto.randomUUID (CSPRNG, same format); auth integration test | `src/api/middleware/auth.ts:6,57` randomUUID from node:crypto; uuid gone from imports, package.json and lock root; `test/integration/api/auth.test.ts:99-154` login and session | closed |
| T-25-55 | 25-23 | Repudiation | audit 0 by suppression | medium | mitigate | no audit-level or ignore list (P7), checked by the verify | no .npmrc in root, contracts/ or dashboard/; no audit-level or audit=false; W4 `npm audit --omit=dev` 0 | closed |
| T-25-56 | 25-24 | Denial of service | nvm use switching Node machine-wide | medium | mitigate | operator runs only nvm install (D-10, P10); default node -v checked unchanged | default `node -v` still v24.18.0 with v26.15.0 alongside (re-checked 2026-12-10); 25-24-SUMMARY records the default unchanged | closed |
| T-25-57 | 25-24 | Tampering | db-upgrade running on an unsupported Node | high | mitigate | shared floor helper with the same refusal code; AC-41 test | `scripts/lib/nodeFloor.ts:19-52`; `db-upgrade.ts:84-86` assertNodeFloor right after the env loader; `dbUpgradeNodeFloor.test.ts:46` accepts 26, `:72-92` Node 24.21.0 refused with exit 1 | closed |
| T-25-58 | 25-24 | Denial of service | gate tools refusing Node 26 mid-phase | medium | mitigate | all 32 guards switched in one commit (Pitfall 10) | 1bfb61e2 adds assertNodeFloor to the plan's 21 scripts and 11 audit tools; no process.versions.modules guard left; W4 ran every tool on v26.15.0 | closed |
| T-25-59 | 25-25 | Tampering | lock regeneration pulling new transitive versions | medium | mitigate | npm install over the existing lock (adds peers, keeps resolutions); audit 0 and one ethers re-checked; the final gate runs the suite | lock diff 456a8b73~1..456a8b73: 0 non-dev entries changed, 57 dev, no new hasInstallScript; W4 audit 0, one ethers 6.17.0, suite 2656/2656 | closed |
| T-25-60 | 25-25 | Repudiation | OD-13 recorded without an operator ruling | low | mitigate | card decided through set-ruling from D-10's verbatim text with sha256; check.ts verifies | OD-13 decided node-26 by D-10; ruling text verbatim in 25-CONTEXT.md, sha256 matches ruling_sha256; `check.ts:1856-1859,2380-2390` re-check each run; W4 triage and phase24 PASS | closed |
| T-25-61 | 25-26 | Information disclosure | fork RPC URL in output or records | high | mitigate | read -rs prompt (no history), --redact-fork-url on every line, record checked for URLs | `verify-prod-untouched.ts:1416-1423` refuses the flag without a URL; `:759-773,850-851` redact every child and wrapper line; read -rs + unset in the command; run-4 log 0 URL-shaped strings | closed |
| T-25-62 | 25-26 | Elevation of privilege | fork tests against a real network | high | mitigate | shared chainId tripwire in every fork file; Hardhat child env without keys (AC-27); P4 | `realMainnetGate.ts:51-58` in `setup.ts:70-83` and every node-talking fork file (direct or via forkKit); `forkHarnessGuards.test.ts:221-238,302-321`; hardhatChildEnv drops the three keys for both launches | closed |
| T-25-63 | 25-26 | Tampering | data/ during the fork run and preflight | high | mitigate | both runs wrapped by verify-prod-untouched (verdict untouched required) | `25-OPERATOR-RUNS.json`: fork verdict untouched (vpu-20261210T054232-1676-9a4b82), preflight verdict untouched (vpu-20261210T060655-2700-57b1a4); data/ snapshot diff `verify-prod-untouched.ts:872,901` | closed |
| T-25-64 | 25-26 | Repudiation | phase claims without evidence | medium | mitigate | gate records W1..W4, order checks, operator run record, check.ts | gate W1-W4 results all gate_fail 0; W4 order_checks 3/3 (re-run with merge-base); 25-OPERATOR-RUNS.json present; check.ts triage and phase24 exit 0 | closed |

*Status: open · closed · open — below high threshold (non-blocking)*
*Severity: critical > high > medium > low — only open threats at or above workflow.security_block_on count toward threats_open*
*Disposition: mitigate (implementation required) · accept (documented risk) · transfer (third-party)*

---

## Accepted Risks Log

| Risk ID | Threat Ref | Rationale | Accepted By | Date |
|---------|------------|-----------|-------------|------|
| AR-25-01 | T-25-SC (25-09) | The 25-09 relocation's `npm install` in contracts/ resolved 51 transitive name@version entries that no root lock held (33 patch and 14 minor bumps of root-held packages, among them @noble/curves 1.9.7, @noble/hashes 1.8.2, pbkdf2 3.1.7, secp256k1 4.0.5, viem 2.58.10, ws 8.23.1; plus readable-stream 2.3.8, isarray 1.0.0, core-util-is 1.0.3 and process-nextick-args 2.0.1 pulled by hash-base 3.1.2). All are registry-resolved with integrity hashes; several newer versions sit outside npm's vulnerable ranges where the old root versions were inside (ws, bn.js), so reverting would not reduce exposure. The direct pins equal the pre-25-09 root lock and the bytecode is byte-identical (18/18). The tree's 44 known advisories (12 high, 0 critical; npm audit 2026-12-10), almost all from the pinned Hardhat 2.26.0 toolchain, are registered as AUD-CONTRACTS-007 (S2, owner Phase 30, which rebuilds the package on Hardhat 3 with a keystore deployer). Interim rule: run no contract deploy (the only process that loads DEPLOY_PRIVATE_KEY) before Phase 30. 25-09-SUMMARY.md's "no new versions" claim is corrected. | operator (security gate choice "Accept on record") | 2026-12-10 |
| AR-25-02 | T-25-66 (25-16) | Accepted at plan time: contracts/hardhat.config.ts:11 and contracts/scripts/deploy-honeypot-checker.ts:39 load the root .env with an explicit path but without `override: false`/`quiet` (contracts uses dotenv 17.2.0), and the deploy script has no rails guard (the config has one). Pinned to exactly these two files by entryEnvFirst.test.ts case (e); owned by Phase 30 (AUD-CONTRACTS-001). | plan-time disposition in the approved 25-16 plan (Phase 30 ownership: 25-CONTEXT.md:45, 25-SPEC.md:192) | 2026-12-08 (planning) |

*Accepted risks do not resurface in future audit runs.*

---

## Unregistered Threat Flags

| Source | Flag | Disposition |
|--------|------|-------------|
| 25-08-SUMMARY.md Threat Flags | `test-process-spawn`: test/rails/spawnRailedChild.ts:629-636 starts System32 powershell.exe with a fixed `-EncodedCommand` script (local Win32_Process read and process handles, 600000 ms cap, integer pid check at :575) | Informational, non-blocking (test harness only, fixed script, no input from outside). Two corrections to the flag text: the gate does **not** run verify-prod-untouched's net watch (wave-gate.sh:113 passes no `--net-watch`; the verdict is the data/ byte compare only), and the flag omits the `-ExecutionPolicy Bypass` argument. |

The other SUMMARY Threat Flags sections (25-06, 25-10, 25-14..25-18) map to registered rows or say "None".

---

## Notes on Closed Rows

- **T-25-06, T-25-51 (who ran the data/ lines):** the plans said the operator takes the before/after fingerprints. The orchestrator ran those read-only sha256/stat lines at the operator's request with the bot confirmed off, output to files (25-03-SUMMARY deviation 3, 25-22-SUMMARY deviation 2). The before/after files still match today.
- **T-25-31:** src/utils/tokenSafety.ts dropped six runtime imports that TypeScript does not elide (axios, ../config, ./retry, ./provider, ./boundedRequest, ./withTimeout), recorded in 25-14-SUMMARY; they still load through goplus.ts:7-10 and bot.ts:4, and the ordering tests plus W3 recordings cover the rest.
- **T-25-27:** the removed BSCSCAN/BASESCAN/ARBISCAN keys are no longer scrubbed by name and the prefix regex does not match them; no code reads them (25-11-SUMMARY).
- **T-25-24:** the workflow is verified as written; the Linux CI run of the three contracts jobs is visible only at the phase push.
- **T-25-43:** no recording covers the alpha-drop path specifically; the evidence is the telegram realpath tests plus all 158 recordings.
- **T-25-54:** auth.test.ts proves the login and session flow, not the token's format or uniqueness; the CSPRNG claim rests on auth.ts:57.
- **T-25-57:** the floor checks the Node major only (26+), while engines and .nvmrc say 26.15.0+, so db-upgrade would accept 26.0-26.14; this is what the plan specified (NODE_FLOOR_MAJOR = 26).
- **T-25-67:** the helmet header-capture proof lives in $TEMP and the cea738a7 commit body; no committed test pins the header set.
- **T-25-35 / T-25-66:** the two contracts dotenv calls are the accepted T-25-66 scope (AR-25-02), not a T-25-35 gap.

---

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-12-10 | 71 | 71 | 0 | three gsd-security-auditor slices (S1 24, S2 23, S3 24); orchestrator; T-25-SC (25-09) accepted by the operator (AR-25-01) |

---

## Sign-Off

- [x] All threats have a disposition (mitigate / accept / transfer)
- [x] Accepted risks documented in Accepted Risks Log
- [x] `threats_open: 0` confirmed
- [x] `status: verified` set in frontmatter

**Approval:** verified 2026-12-10
