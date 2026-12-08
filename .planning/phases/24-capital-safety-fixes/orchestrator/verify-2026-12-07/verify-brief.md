# Phase 24 verification, 2026-12-07: shared brief for every slice verifier

Repo: C:\Users\jackc\WebstormProjects\crypto-snipe-bot, branch phase-24-capital-safety-fixes, HEAD d9e0ea52 (or later docs-only commits). Phase dir: .planning/phases/24-capital-safety-fixes. An EVM token-sniping bot; Phase 24 = capital-safety fixes. 30 plans (24-01..24-30), all with SUMMARYs.

**Phase goal (ROADMAP):** Every confirmed capital-safety finding is fixed on the current layout, with RED→GREEN real-path proof.
**Success criteria (ROADMAP, SC1 already reworded per D-255):**
1. Every CAP item closes with proof (D-255, the D-61/D-120/D-252 rule): a failing real-path test committed before the fix commit and passing after it, one full railed suite run at the end of each gate, no independent re-run of each proof; or NOT-A-BUG with evidence. Decision-trace changes only in `behavior:` commits that cite finding and OD IDs. The signing-site census reports `>= N` sites, all under `withNonceLock`.
2. Monitoring cannot be silently stopped, on the real lock (contained rejections + global handler alerting and shutting down; re-entrant lock throws; bounded, alerted lock waits; anti-rug gets nonce authority ahead of an in-flight buy escalation, OD-17).
3. The buy path is safe for V2 and V3 (landed buy held and armed; no minOut = 0; one chain:token one submission; strict numeric env parser; fail-closed Telegram allowlist; no untracked position after a crash; dead approve paths deleted).
4. The exit and anti-rug path is safe (OD-14 minOut with fork replay; monitors retry on a missing price; decimals-correct pricing, entry price 0 cannot disable stops; approvals fee-capped and private under the lock; Stop/reconnects leave anti-rug armed, one per-chain owner).
5. The register shows zero confirmed S0/S1 findings outside fixed/verified or an explicit operator escalation, none deferred automatically.
6. A second bot process on the same wallet is refused whatever the OS user or HOME/USERPROFILE (CAP-18).
**Requirement IDs:** CAP-01..CAP-18 (.planning/REQUIREMENTS.md).

**State of the gates (do not re-derive; cite them):**
- Full railed suite: gate run E at a090291e, 443 files, 2538/2538, 0 failed/skipped/todo/unhandled (record `proofs/wave-D/gate-run-E-a090291e/`, commit 20087c0c; per-file counts in its vitest-per-file.json). Nothing under src/, scripts/, test/ changed since a090291e. Gate run D at 5a5ab2dd (`proofs/wave-D/gate-run-D-5a5ab2dd/`). Waves A-C: `proofs/wave-A..C/GATE-RESULT.json`.
- Register: `check.ts --stage triage` and `--stage phase24 --through-wave D` PASS fail=0 (gate run E logs; slice 3 of 24-30 at 6ec834d3). SEAL-24c sealed at 6ec834d3, SEAL VALID.
- Nyquist: 24-VALIDATION.md validated, nyquist_compliant true (3571f6c3).
- Security: 24-SECURITY.md threats_open 1: T-24-11213 (critical) re-opened 2026-12-06 (a D-57 takeover refused by a budgeted lender's expired budget); operator ruling D-623: fixed in plan 24-31 after the code review, together with its findings; it is NOT yet in the audit register (it enters in 24-31's RED commit, so phase24 keeps passing meanwhile).
- Code review: 24-REVIEW.md round 2 (d9e0ea52) found 83 open findings over the 87 files the gap round changed: CR-19..CR-28 (10 critical), WR-58..WR-101 (44), IN-60..IN-88 (29); all `open` in 24-REVIEW-DISPOSITION.md; round 1's 134 are 114 fixed + 20 deferred to Phase 29. D-623: all go to plan 24-31. These are KNOWN gaps: when a must-have is broken by one of them, mark it FAILED and cite the ID; do not spend effort re-deriving them, but do report anything they do not already cover.
- R10: the operator's real-.env preflight passed after the last behaviour commit (24-R10-PREFLIGHT-GAPS.json `operator_run_24_30`, 91e7b932); the live database is still schema 7 (db:upgrade pending, operator-run; CR-27 must be fixed first).
- UI: 24-UI-REVIEW.md 18/24 code-only, warnings only.

**Rules for every slice:** READ-ONLY (never modify a file except your own output file, never run tests, builds, tools or the bot, never read .env or open data/, no git command that writes). Check each must-have against the code at HEAD (truths, artifacts, key_links from each PLAN's frontmatter) and each SUMMARY's claims against the code and the commits it names. A later plan may have superseded an earlier plan's truth (e.g. 24-30 replaced 24-27's AUD-EXIT-034 "nonce-used-by-other" decision with on-chain identification, D-599): judge the CURRENT intended behaviour, mark the earlier truth SUPERSEDED with the superseding plan/ruling, and check the current one. Do not sample: every truth of every plan in your slice gets a row. Keep a Read Log.

**Output** (your file path is in your prompt), markdown:
1. `## Truths`: table Plan | Truth (short) | Status (VERIFIED / FAILED / PARTIAL / SUPERSEDED) | Evidence (file:line at HEAD; test file :: case; commit) | Gap ref (a review/security ID, or NEW).
2. `## Artifacts and key links`: the same for each plan's artifacts/key_links (exists, substantive, wired).
3. `## Requirements`: each requirement ID your plans declare: what delivers it and whether it holds now.
4. `## NEW gaps`: anything broken that no listed review/security ID covers (file:line, failure scenario, severity).
5. `## Read Log`.
Return a short summary (counts per status, the NEW gaps verbatim, confirmation that every truth was checked).
