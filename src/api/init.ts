// src/api/init.ts
//
// Phase 27 plan 27-19 (STRUCT-04, AC-21 to AC-24; CONTEXT D-08): the dashboard API's explicit init. The two
// actions its modules took when they loaded now run here, once, when the boot calls initApi() (after the
// database and the risk and exit inits, before the API server starts):
//   - the package version the health route reports, read from the repository's package.json found by
//     the repo-root resolver (src/infra/repoRoot.ts findRepoRoot), not by a path relative to this
//     module's folder (AUD-API-011: health.ts read '../../../package.json' from its own folder, so a
//     change of the folder depth broke the load);
//   - the hourly sweep of expired dashboard sessions (it was api/middleware/auth.ts's exported
//     _sessionCleanupTimer), with today's interval, unref'd so it never keeps the process alive.
// Importing this module does nothing. A second initApi() throws AlreadyInitializedError; the version read
// before initApi() throws NotInitializedError.

import { readFileSync } from 'fs';
import { join } from 'path';
import { AlreadyInitializedError, NotInitializedError } from '../config/initErrors.ts';
import { findRepoRoot } from '../infra/repoRoot.ts';
import { every } from '../infra/timers.ts';
import { SESSION_TTL_MS, sessions } from './middleware/auth.ts';

const MODULE_NAME = 'api';

// Periodic cleanup of expired sessions to prevent unbounded memory growth.
// Runs every hour; removes sessions older than SESSION_TTL_MS.
const SESSION_CLEANUP_INTERVAL_MS = 60 * 60 * 1000; // 1 hour

let initialized = false;
/** package.json's version field, as the health route reported it (pkg.version). */
let version: unknown;

/** The dashboard API's init: the package version, then the session sweep. A second call throws AlreadyInitializedError. */
export function initApi(): void {
    if (initialized) throw new AlreadyInitializedError(MODULE_NAME);
    const pkg: unknown = JSON.parse(readFileSync(join(findRepoRoot(import.meta.filename), 'package.json'), 'utf-8'));
    // unref: the sweep never blocks the process exit.
    every(
        'api.session-sweep',
        SESSION_CLEANUP_INTERVAL_MS,
        () => {
            const now = Date.now();
            for (const [token, session] of sessions) {
                if (now - session.createdAt > SESSION_TTL_MS) {
                    sessions.delete(token);
                }
            }
        },
        { unref: true },
    );
    version = pkg !== null && typeof pkg === 'object' && 'version' in pkg ? pkg.version : undefined;
    initialized = true;
}

/** Whether initApi has run in this module instance. */
export function isApiInitialized(): boolean {
    return initialized;
}

/** The version in the repository's package.json, read by initApi. Throws NotInitializedError before it (AC-23). */
export function packageVersion(): unknown {
    if (!initialized) throw new NotInitializedError(MODULE_NAME, 'the package version was read');
    return version;
}
