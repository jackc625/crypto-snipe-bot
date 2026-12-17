// src/api/middleware/auth.ts
// Session cookie auth middleware and login handler.
// In-memory session store with TTL-based expiry.

import type { Request, Response, NextFunction } from 'express';
import { randomUUID, timingSafeEqual } from 'crypto';
import { logger } from '../../infra/logger.ts';
import { readEnvText } from '../../config/envNumber.ts';

const log = logger.child({ module: 'api:auth' });

// --- Session State ---

export const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

/** In-memory session store: token -> metadata */
export const sessions = new Map<string, { createdAt: number }>();

// Periodic cleanup of expired sessions to prevent unbounded memory growth.
// Runs every hour; removes sessions older than SESSION_TTL_MS.
const SESSION_CLEANUP_INTERVAL_MS = 60 * 60 * 1000; // 1 hour
export const _sessionCleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [token, session] of sessions) {
        if (now - session.createdAt > SESSION_TTL_MS) {
            sessions.delete(token);
        }
    }
}, SESSION_CLEANUP_INTERVAL_MS);
_sessionCleanupTimer.unref(); // Do not block process exit

// --- Login Handler ---

/**
 * POST /api/auth/login
 * Validates req.body.apiKey against the DASHBOARD_API_KEY setting, read on every login.
 * On match: generates UUID session, sets httpOnly cookie, returns { ok: true }.
 * On mismatch: returns 401 with descriptive error.
 * 25-REVIEW PRE-A1 (OD-78, D-14): a malformed body never throws into a 500. A present apiKey that is
 * not a string gets 400; no parsed body (not JSON), no apiKey or a null one is a missing key (401); the key is
 * compared as UTF-8 bytes of equal length, so a non-ASCII key never reaches timingSafeEqual with
 * buffers of different lengths.
 */
export function loginHandler(req: Request, res: Response): void {
    const body: unknown = req.body;
    const apiKey: unknown = typeof body === 'object' && body !== null ? (body as { apiKey?: unknown }).apiKey : undefined;
    const expected = readEnvText('DASHBOARD_API_KEY');

    // Defense-in-depth: the boot's presence check (the schema's required settings) makes this branch unreachable in normal lifecycle, but it protects against test harnesses, hot-reload, and direct module imports where DASHBOARD_API_KEY can be changed after startup. See Phase 15 D-09.
    if (!expected) {
        log.error('DASHBOARD_API_KEY not set -- login will always fail');
        res.status(500).json({ error: 'Server misconfigured: DASHBOARD_API_KEY not set' });
        return;
    }

    if (apiKey !== undefined && apiKey !== null && typeof apiKey !== 'string') {
        log.warn('Failed login attempt: apiKey is not a string');
        res.status(400).json({ error: 'apiKey must be a string' });
        return;
    }

    const given = Buffer.from(typeof apiKey === 'string' ? apiKey : '', 'utf8');
    const wanted = Buffer.from(expected, 'utf8');
    if (given.length === 0 || given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
        log.warn('Failed login attempt');
        res.status(401).json({ error: 'Invalid API key. Check DASHBOARD_API_KEY in your .env file.' });
        return;
    }

    // crypto.randomUUID(): an RFC 4122 v4 UUID from the CSPRNG, the same format uuid's v4() gave.
    const token = randomUUID();
    sessions.set(token, { createdAt: Date.now() });

    const isProduction = readEnvText('NODE_ENV') === 'production';

    res.cookie('session', token, {
        httpOnly: true,
        sameSite: 'strict',
        secure: isProduction,
        maxAge: SESSION_TTL_MS,
    });

    log.info('Successful login');
    res.json({ ok: true });
}

// --- Session Validation ---

/**
 * Check if a session token is valid and not expired.
 * Exported for WebSocket handler reuse.
 */
export function validateSession(token: string): boolean {
    const session = sessions.get(token);
    if (!session) return false;

    if (Date.now() - session.createdAt > SESSION_TTL_MS) {
        sessions.delete(token);
        return false;
    }

    return true;
}

// --- Auth Middleware ---

/**
 * Express middleware: validates the 'session' cookie.
 * If invalid or expired, returns 401. Otherwise calls next().
 */
export function authMiddleware(req: Request, res: Response, next: NextFunction): void {
    const token = req.cookies?.session as string | undefined;

    if (!token || !validateSession(token)) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
    }

    next();
}
