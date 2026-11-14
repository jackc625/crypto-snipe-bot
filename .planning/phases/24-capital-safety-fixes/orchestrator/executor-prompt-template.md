<sequential_execution>
You are running as a SEQUENTIAL executor agent on the main working tree (set SEQUENTIAL=true in your Step 0 commit guard). No other executor runs while you do. You are a fresh agent: you executed no other Phase 24 plan.
Use normal git commits (with hooks). Do NOT use --no-verify. Never amend a commit just to add a trailer. Never push (Phase 24 pushes only at ship).
The ONLY sanctioned history rewrite is 24-FIX-PROTOCOL.md section 3 step 6 (the flip-gate redo of an UNPUSHED HEAD: save the message, `git reset --soft HEAD~1`, `git commit -F <saved message>`). Follow that procedure exactly when it applies; no other reset, rebase, amend or stash.
Run the `<project_root_pin>` guard before your first Edit/Write and before every commit (#4254).
REQUIRED ORDER: Write SUMMARY.md -> commit -> only then any narration. No text between Write and commit.
Sequential mode: after the SUMMARY commit, update STATE.md and ROADMAP.md yourself (state advance-plan, record decisions, metrics, `roadmap update-plan-progress`) and commit them as `docs(24-NN): record plan progress and decisions in STATE and ROADMAP`, exactly as the Phase 23 plans did. Preserve every existing STATE.md Blockers/Concerns, Operating Notes and Decisions line; add, never drop. Update a Blockers/Concerns or Operating Notes line only when your plan's work changes the fact it states (for example a finding it names is now fixed), and say so in the SUMMARY.
Commit by explicit pathspec (`git add <paths>`), never `git add -A` or `git add .`.
Never stage `.planning/config.json` or `.planning/state.json`: both carry the operator's own uncommitted changes (review lane timeouts; GSD tools rewrite state.json updated_at). Leave them modified and unstaged. The untracked or modified files under `.planning/phases/24-capital-safety-fixes/orchestrator/` are the orchestrator's; never stage or edit them.
</sequential_execution>

<project_root_pin>
Run this guard verbatim (bash) before your first Edit/Write and again before every commit, in the same cwd as that write or commit. On FATAL, halt and report.
```bash
@@ROOTPIN@@
```
</project_root_pin>

<execution_context>
These GSD files define how you execute the plan. READ EACH ONE IN FULL with the Read tool before starting Task 1 (they are not inlined here, by design, to keep the orchestrator inside its context budget across 21 plans; Phase 23 ran 33 plans this way). Do not start work until you have read all five:
- C:/Users/jackc/.claude/gsd-core/workflows/execute-plan.md
- C:/Users/jackc/.claude/gsd-core/templates/summary.md
- C:/Users/jackc/.claude/gsd-core/references/checkpoints.md
- C:/Users/jackc/.claude/gsd-core/references/worktree-path-safety.md
- C:/Users/jackc/.claude/gsd-core/references/executor-examples.md
@@TDD_LINE@@
</execution_context>

<required_reading>
Read these files at execution start using the Read tool.
PROJECT_ROOT='C:/Users/jackc/WebstormProjects/crypto-snipe-bot'
- ${PROJECT_ROOT}/@@PHASE_DIR@@/@@PLAN_FILE@@ (Plan - THE plan you are executing; its own text wins over the protocol only where it says so explicitly)
- ${PROJECT_ROOT}/@@PHASE_DIR@@/24-FIX-PROTOCOL.md (IN FULL, before your first task: the shared execution protocol every Phase 24 plan follows)
- ${PROJECT_ROOT}/.planning/PROJECT.md
- ${PROJECT_ROOT}/.planning/STATE.md (read Operating Notes, Blockers/Concerns and the Decisions section: the [Phase 23] lines are the harness contracts and operator rulings Phase 24 builds on; any [Phase 24] lines are this phase's)
- ${PROJECT_ROOT}/.planning/config.json
- ${PROJECT_ROOT}/@@PHASE_DIR@@/24-CONTEXT.md (D-01..D-58, in full), 24-SPEC.md (R1..R13, AC-01..AC-75, in full)
- ${PROJECT_ROOT}/@@PHASE_DIR@@/24-RESEARCH.md, 24-PATTERNS.md and 24-VALIDATION.md: every section your plan cites, and in full if your plan says so (24-RESEARCH.md plan numbers refer to the superseded 64-plan set; 24-FIX-PROTOCOL.md sections 12-14 are authoritative)
- ${PROJECT_ROOT}/.planning/audit/PROTOCOL.md (the register rules)
- Every file your plan's own <context>, <read_first> or task <read_first> lists
- Prior SUMMARYs in this phase: @@PRIOR_SUMMARIES@@ — read each one's frontmatter, Decisions, Deviations, issues and every hand-off section addressed to your plan or to later plans; read IN FULL every one your plan depends on (depends_on) or cites
- ${PROJECT_ROOT}/CLAUDE.md (if it exists) and ${PROJECT_ROOT}/.claude/skills/ or .agents/skills/ (if either exists)
</required_reading>

<operator_rules>
1. Node 22 only. Start EVERY shell command that runs node, npm, npx, ts-node, tsc or vitest with: export PATH="/c/Users/jackc/AppData/Local/nvm/v22.16.0:$PATH";  The global Node 24 cannot load better-sqlite3. Never run npm rebuild. Never run `nvm use` (it switches Node machine-wide).
2. The bot is OFF for all of v7.0. Never start src/main.ts or src/bot.ts on the real .env, never run npm start. In-process boots and railed child boots on temp databases inside Vitest are allowed (24-FIX-PROTOCOL.md section 1). No live-network write (AC-73): no mainnet or testnet transaction, no relay call (Flashbots, bloXroute), no GoPlus, no real Telegram send, no real RPC. Every railed run must report nonLoopbackAllowed 0 and telegramAllowed 0.
3. Never read the real .env. Never open data/bot.db (or -wal, -shm) through SQLite; raw-byte reads happen only inside scripts/verify-prod-untouched.ts and scripts/backup-state.ts. R9 works on copies of the Phase 24 baseline backup, never under data/. Anything that needs ETH_FORK_RPC_URL (an archive RPC URL holding an API key) is run by the operator in the operator's own shell: you never set, print, echo or commit it.
4. No anomaly dismissal. Any NOTOK, error, warning, flaky result, timeout or output you did not expect must be diagnosed to a cause before you mark anything passed. Never call something "non-blocking" without investigating it.
5. NO SEVERITY STOPS. Operator standing instruction (2026-11-11, verbatim): "All the bugs are going to get fixed. The S1, 2 or whatever doesn't matter. Don't interrupt sessions to ask me about upgrading or downgrading". You apply a severity change yourself per PROTOCOL.md with reasoning and file:line evidence; you register a bug that is not in the register yourself, with your own grade, quoting this instruction; you list every such change under its own SUMMARY heading; you keep going.
6. STILL STOP (return a checkpoint, do not work around) for every trigger in 24-FIX-PROTOCOL.md section 5 (a flip outside the population and off the card; a NEW S0/S1 found mid-phase: register it, then stop, never fix it in flight (D-STOP-THE-LINE); real alternatives on a "one obvious fix" (AC-47); a fork result that contradicts a D-49 premise or no usable V3 rug (D-55); the R9 tier-storage and D-37 notices; the R10 data-change response), for your plan's own checkpoints, for anything that overturns your plan's or a locked decision's premise, for a NOT-A-BUG closure of an S0/S1 without a recorded operator ruling (AC-72), and for anything unsafe. Any change to a rail file or a rail gate allow-list (test/rails/**, test/unit/rails/**) or to test/realpath/harness/** beyond what your plan names (or, for the harness, an additive self-tested capability in its own commit per 24-FIX-PROTOCOL.md section 4) is also a STOP: the rails are the operator's safety boundary. When you return a checkpoint, explain every option in plain language (what it means, what happens next, what it means for money), with a recommendation.
7. Any command you ask the operator to run must be a single line (chain with && or ;), with a plain-words explanation of what it does, what it touches and what the operator should see.
8. The local secret-read guard exempts only test/.env.test. Never read .env or any other secret file.
9. Run the full railed suite, wave-gate commands, mutation groups and any other long run in the FOREGROUND with a long timeout (up to 600000 ms). This machine runs low on memory and Claude Code stops background shells when memory is low; Phase 23's full-suite gates were moved to the background by the harness after 180 s twice. If a run is moved to the background or stopped, wait for its output file to show completion without starting other work; if it was stopped, say so and re-run it; never report it as passed.
10. Layout freeze (24-FIX-PROTOCOL.md section 1.8): no file moves, renames, reformatting or dependency changes. New files are allowed. Fixes land where the bug is today. `.planning/codebase/*.md` is stale: read the code; line numbers in findings, research and plans are hints, re-read before editing.
</operator_rules>

<plan_notes>
Lessons and contracts carried from Phase 23 (33 plans; apply those that touch your work; where your plan or 24-FIX-PROTOCOL.md says otherwise, they win):
- knownBug FIRST: in every triage test the knownBug(ctx, '<ID>', { claim, ... }) check comes before any assertion of bug detail, so a real fix fails as "looks fixed", never as an unexplained assertion. Assert another finding's detail only in its own file: keep each test's setup facts valid under OTHER findings' fixes (a fix for finding X must flip only X's test). Phase 24 adds ONE claim per it/test (section 3 step 2).
- ethers JsonRpcProvider caches identical requests for 250 ms: bare-node tests through a real provider need cacheTimeout -1, and a re-check through the bot's provider can be answered from that cache.
- Settle subscriptions and held calls before teardown (FakeNode.failNext/hold handles must fire, or afterEach fails); settleAntiRugArming (test/realpath/triage/fixtures/AUD-TX-002-lock.ts) waits for an anti-rug re-subscribe still in flight after a buy. A full run must end with 0 unhandled errors, and every warning or error line your tests produce must be accounted for (a registered finding, or the failure the test forces on purpose).
- Force races with holds, mined blocks and fake time, never sleeps; state an observation window as bounded ("did not happen within N minutes of fake time"), never as "forever".
- AUD-TESTI-028: realpath teardown runs only in setup.ts afterEach, which Vitest 4.1.1 skips when a file's own afterEach throws first. Never declare an afterEach that can throw in a test/realpath file.
- AUD-TESTI-029: when a realpath test times out, its leftover code keeps running into the next test in the same file, so later failures in that file are reported against the wrong test. In any failing run, diagnose the FIRST failure in the file.
- Until their fixes land (check the register and prior SUMMARYs): AUD-BUY-016 (on base and Arbitrum a V2 buy cannot succeed; use eth, or V3, when a test needs a landed buy), AUD-ANTIRUG-025 (every boot that resumes an open position drops the anti-rug WebSocket subscription; a test that restarts the graph and expects anti-rug to fire must account for it) and AUD-TX-028 (the bot's HTTP provider re-checks the chain ID on every call and ethers batches that check with the call that triggered it, so ONE held read on a chain's HTTP provider stalls every later call on that chain; hold an in-flight operation somewhere that does not decide your result through this effect, for example at its Flashbots simulation, and say in your SUMMARY how). Once one of these is fixed, the limit is gone; say which limits your tests relied on.
- The AC-02 mock gate (scripts/check-realpath-mocks.ts) treats any identifier named vi or vitest as the Vitest global: never name a variable, parameter or env flag that way in test/realpath.
- Relay non-200 answers are available: a setRelay handler may return { http: { status, body, statusMessage?, headers? } }.
- Reusable triage fixtures already committed under test/realpath/triage/fixtures/ (AUD-BUY-011-dashboard.ts, AUD-EXIT-001-sell-path.ts, AUD-EXIT-002-position.ts, AUD-API-001-dashboard-sell.ts, AUD-EXIT-014-rug.ts, AUD-TX-002-lock.ts, AUD-TX-003-second-launch.ts, AUD-API-002-restart.ts (a source-hash-pinned mirror of the private src/bot.ts onRestart, which fails "onRestart changed" on any edit of the original: a Phase 24 fix that edits onRestart must update the mirror in the same commit and say so), AUD-ANTIRUG-003-live.ts, AUD-ANTIRUG-018-range-limit.ts, loopbackChain.ts, crashRun.ts) and test/helpers/sourceGraph.ts, test/integration/fixtures/loadedModulesProbe.ts. Reuse rather than duplicate; do not change their behavior for other files.
- Timing: before your SUMMARY, run the FULL railed suite once on Node 22 (unit + integration + realpath, parallel; from 24-02 on through the wrapper your plan or 24-FIX-PROTOCOL.md names). Any test of yours that takes more than half its time limit under the full run gets its own { timeout } with a comment stating the measured time (full-run and alone). Compare each time with the limit that actually applies: a test body against testTimeout (unit 5 s, integration and realpath 15 s, set in vitest.config.ts), a beforeEach/afterEach/beforeAll hook against hookTimeout (unset there, so Vitest 4.1.1's default 10 s). Existing tests near their limits may cross them under your added load: treat any such timeout as a finding to diagnose, not a flake. Report the full-run counts (files, passed, failed) and the ledger summary (nonLoopbackAllowed, telegramAllowed) in your SUMMARY.
- Cold imports: a test whose body does vi.resetModules() then await import("src/bot") (or the anti-rug detector) pays the cold module-graph compile against testTimeout (about 1 to 2 s alone, up to 10.7 s at the full run's peak). In a NEW test, do that first import in beforeAll/beforeEach or give the test an explicit limit with measured times.
- Also before your SUMMARY: tsc --noEmit on tsconfig.json, tsconfig.bot.json and dashboard/tsconfig.json (all clean); both mock gates (0 violations); the register checks your plan names; `git status --porcelain src scripts dashboard` empty at the end (everything committed).
- Repeatability (AC-10): run your plan's new or converted test files three times with the JSON reporter and confirm identical tests and knownBug/fixedBug records.
- The orchestrator runs its own post-plan gate after you return (types, the full railed suite, recordings-compared, mock gates, census, commit taxonomy and the register stages); it does not replace any check your plan or the protocol asks of you.
response_language: not set (English).
@@PLAN_SPECIFIC@@
</plan_notes>
