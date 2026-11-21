# Relay for 24-29 (close-out), collected by the orchestrator during 24-22..24-28

- WR-57 (AUD-SCRIPTS-015) fix SHA 5d6ce15f05a0c25ba148937045952533d7fd28db: closes T-24-12002 in 24-SECURITY.md (24-22).
- AUD-ANTIRUG-007 (registered for Phase 29: stacked anti-rug HTTP pollers) is fixed in fact by 0f8c7d91 (24-24, AUD-ANTIRUG-035), but its register entry was left untouched under D-120. The register must say truthfully what is fixed: record it (set-triage fixed with that fix commit, or the register's own closure form) in the close-out.
- User Setup / R10 re-run: settings outside the new bounds refuse boot (24-23): WATCHDOG_BUDGET_MS >= 50000 and >= MEV_CONFIRM_WINDOW_MS + RPC_TIMEOUT_MS; NONCE_LOCK_PRIORITY_WAIT_MS >= 120000; NONCE_LOCK_WAIT_MS >= 400000; MEV_BUY_TARGET_BLOCKS 1-8 (refused, no longer clamped); STALE_WARN_SEC <= STALE_ERROR_SEC; <CHAIN>_ANTIRUG_LP_REMOVAL_PCT <= 99.
- Redaction (24-23 IN-28): every secret-named key with a value of 8+ characters is masked in messages; isSecretEnvName counts every *_URL key, so DASHBOARD_URL shows as *** in any message that quotes it.
- Live `npm run db:upgrade` (schema 7 to final): every 24-23 fix it waited for is in (WR-32, IN-26, IN-27, WR-31); it still waits for 24-28's IN-39 schema step; 24-29 records when it is safe. No executor runs it.
- Untested path noted by 24-24 (D-345): on a chain without a WebSocket, a restart hands its catch-up point to the running HTTP poller instead of starting a second; no dedicated test (AUD-ANTIRUG-018 still passes).
