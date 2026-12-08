# Verifier slices 2026-12-07 (phase 24, HEAD d9e0ea52): index for the consolidating verifier and plan 24-31

| Slice | Plans | Truths | Verified | Partial | Superseded | Failed |
|---|---|---|---|---|---|---|
| V1 | 24-01..08 | ~140 | rest | 12 | 8 | 0 |
| V2 | 24-09..15 | 107 | 94 | 12 | 1 | 0 |
| V3 | 24-16..21 | 113 | 96 | 7 | 10 | 0 |
| V4 | 24-22..25 | 72 | 57 | 15 | 0 | 0 |
| V5 | 24-26..30 | 81 | 63 | 17 | 1 | 0 |
| V6 | phase level | SC1-5 PARTIAL, SC6 VERIFIED; CAP-05/10/11/13/17 Complete marks no longer true; CAP-18 flagged (CR-27); recommended status gaps_found | | | | |

Every PARTIAL cites a round-2 review ID (CR-19..CR-28, WR-58..WR-101, IN-60..IN-88) or T-24-11213. NEW items no review/security ID covers (for 24-31 unless the operator rules otherwise):
- V3 NEW-1 (S3): Emergency Sell All and force-sell select trades rows only (controls.ts:90-95; emergencyJob.ts:44-51, :212), so a position monitored under its buy-intent identity (AUD-BUY-002, no trades row after a persistent write fault) is silently omitted.
- V3 NEW-2 (S4): force-sell runs executeFullSell with no budget (controls.ts:137-150), D-148 executor decision, no operator ruling (24-18 truth "force-sell is bounded the same way" unmet).
- V1 NEW-1 / V2 NEW-3 / V3 NEW-3 (S4): census floor 24 vs 27-28 measured sites (signing-census-exceptions.json); raise in 24-31's final gate.
- V4 NEW-1 (low): D-380 (one bounded attempt per GoPlus/Mudra/Unicrypt lock read; refuses more launches on a flaky API) has no operator ruling (D-569 covers only D-376); D-385 is recorded only in the old VERIFICATION.md.
- V5 NEW-1 (low/medium, BSC): the exit-attempt side of the D-600 cancel tagging is untested (D-609); planned for 24-31.
- V5 NEW-2 (info): AUD-API-021 has no failing-first proof (test after fix 248eab01; empty closing commit 84dbf255, D-507).
- V6 NEW-2 (low): ROADMAP SC1 wording ("all under withNonceLock"; "cite finding and OD IDs") no longer matches the applied rules (12 escalated scripts sites, AUD-SCRIPTS-002; one ID per behavior commit).
- V6 NEW-3 / V5 NEW-3 (warning/info): 24-FORK-GAPFIX.json (2026-11-21) predates later sell-path edits; V5 found none changes calldata, floors or quotes; a fresh operator fork replay after 24-31 if 24-31 touches them.
- V2 NEW-1 (low, docs): docs/CONFIGURATION.md:99-100 still says empty Telegram allowlists "allow all" and omits TELEGRAM_ALLOW_MODE.
- V2 NEW-2 (info): src/utils/db.ts:896/:1552 still export the unused getTradeIdForPendingToken (eleven test mocks list it).
- V1 NEW-2 (info): the V3 half of D-34 (taxed V3 token) was never exercised on a real taxed V3 token (24-04 disclosed).
- V4 NEW-2/NEW-3, V6 NEW-1/NEW-4, V1 NEW-3, V3 NEW-4: info only (loose SPEC mappings, stale SUMMARY wording, proof standard relaxed under D-61/D-120, test/.env.test unread by the verifiers' secret guard, minOut-0 guarantee lives at the call sites).
Human items pending: live db:upgrade (after CR-27 and WR-101), R10 after 24-31's last behaviour commit, the DASHBOARD_PORT/Docker 8080 collision (WR-65), a fresh fork replay if 24-31 touches sell calldata/floors, a dashboard re-check if 24-31 touches the dashboard.
