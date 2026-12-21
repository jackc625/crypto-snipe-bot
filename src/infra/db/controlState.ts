import { preparedStatement } from './connection.ts';

// --- Pause-State Prepared Statements (Phase 20 / Plan 20-01 / OPS-LIVE-09 / D-PAUSE-STORAGE) ---
//
// Single-row pause_state table; CHECK(id=1) guarantees the row is always at id=1
// and the v6 migration seeds it on first boot (INSERT OR IGNORE), so the SELECT
// here always returns a row — readers never need to handle null.
//
// Consumers (Plans 20-02 / 20-04 / 20-05 / 20-07 / 20-08):
//   - getPauseState: kill-switch checkpoints + dashboard read + startMultiChainBot
//                    boot-time pause replay (D-PAUSED-RESTART) read.
//   - setPauseState: dashboard pause endpoint + CLI pause script + preflight wallet
//                    undercut handler (paused_by sentinel values:
//                    'dashboard' / 'cli' / 'preflight' / 'manual').
//   - clearPauseState: dashboard resume + CLI resume.
export const getPauseState = preparedStatement(`SELECT paused, paused_at, paused_by, reason FROM pause_state WHERE id = 1`);
export const setPauseState = preparedStatement(`UPDATE pause_state SET paused = 1, paused_at = ?, paused_by = ?, reason = ? WHERE id = 1`);
export const clearPauseState = preparedStatement(`UPDATE pause_state SET paused = 0, paused_at = NULL, paused_by = NULL, reason = NULL WHERE id = 1`);

// --- Per-chain Stop (Phase 24 / Plan 24-28 Task 4 / D-259, AUD-API-028) ---
//
// One chain_stop row per chain stopped from the dashboard (schema version 18), read and written only by
// src/chainStop.ts: the Stop route inserts it (stopped_at, ms), Start deletes it, and the first read of the stopped set
// after a start loads every row, so a stopped chain stays stopped across a crash or restart until Start.
export const listChainStops = preparedStatement(`SELECT chain, stopped_at FROM chain_stop ORDER BY chain`);
export const insertChainStop = preparedStatement(`INSERT OR REPLACE INTO chain_stop (chain, stopped_at) VALUES (?, ?)`);
export const deleteChainStop = preparedStatement(`DELETE FROM chain_stop WHERE chain = ?`);
