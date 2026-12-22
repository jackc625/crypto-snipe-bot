// test/integration/api/auth.test.ts
// Auth login + middleware tests: valid/invalid key, session cookie flow.
//
// Phase 28 plan 28-23 (TEST-06, D-07): rewritten in place on the real modules. The database and risk manager
// mocks are gone (the auth routes read neither: the sessions are the middleware's own store, the key is
// DASHBOARD_API_KEY read at each login); the key is set with vi.stubEnv and restored after each case. Each case
// drives the real login route and the real auth middleware over loopback HTTP. Nothing here is mocked.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { MOCK_API_KEY } from '../../fixtures/api.fixtures.ts';
import { must } from '../../helpers/must.ts';
import { authMiddleware, sessions } from '../../../src/api/middleware/auth.ts';
import { authRoutes } from '../../../src/api/routes/auth.ts';

/**
 * Helper: make an HTTP request to a test server.
 */
function makeRequest(
    server: http.Server,
    options: { method: string; path: string; body?: unknown; headers?: Record<string, string> },
): Promise<{ status: number; body: Record<string, unknown>; headers: http.IncomingHttpHeaders }> {
    return new Promise((resolve, reject) => {
        const addr = server.address() as AddressInfo;
        const bodyStr = options.body === undefined ? undefined : JSON.stringify(options.body);
        const req = http.request(
            {
                hostname: '127.0.0.1',
                port: addr.port,
                path: options.path,
                method: options.method,
                headers: {
                    'Content-Type': 'application/json',
                    ...(options.headers ?? {}),
                },
            },
            (res) => {
                const chunks: Buffer[] = [];
                res.on('data', (chunk: Buffer) => {
                    chunks.push(chunk);
                });
                res.on('end', () => {
                    const data = Buffer.concat(chunks).toString('utf8');
                    let parsed: Record<string, unknown>;
                    try {
                        const value: unknown = JSON.parse(data);
                        parsed = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : { raw: data };
                    } catch {
                        parsed = { raw: data };
                    }
                    resolve({ status: must(res.statusCode, 'the response status'), body: parsed, headers: res.headers });
                });
            },
        );
        req.on('error', reject);
        if (bodyStr !== undefined) req.write(bodyStr);
        req.end();
    });
}

describe('POST /api/auth/login', () => {
    let server: http.Server;
    let app: express.Express;

    beforeEach(() => {
        vi.stubEnv('DASHBOARD_API_KEY', MOCK_API_KEY);
        sessions.clear();

        app = express();
        app.use(express.json());
        app.use(cookieParser());
        app.use('/api/auth', authRoutes());

        // Protected test endpoint
        app.use('/api', authMiddleware, (_req, res) => {
            res.json({ ok: true });
        });

        return new Promise<void>((resolve) => {
            server = http.createServer(app).listen(0, '127.0.0.1', () => {
                resolve();
            });
        });
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        sessions.clear();
        return new Promise<void>((resolve) => {
            server.close(() => {
                resolve();
            });
        });
    });

    it('with valid key returns 200 and sets cookie', async () => {
        const { status, body, headers } = await makeRequest(server, {
            method: 'POST',
            path: '/api/auth/login',
            body: { apiKey: MOCK_API_KEY },
        });

        expect(status).toBe(200);
        expect(body.ok).toBe(true);
        const setCookie = must(headers['set-cookie'], 'the Set-Cookie header');
        expect(setCookie[0]).toContain('session=');
        // The session the cookie names is in the middleware's own store.
        expect(sessions.size).toBe(1);
    });

    it('with invalid key returns 401', async () => {
        const { status, body } = await makeRequest(server, {
            method: 'POST',
            path: '/api/auth/login',
            body: { apiKey: 'wrong-key' },
        });

        expect(status).toBe(401);
        expect(body.error as string).toContain('Invalid');
    });

    // 25-REVIEW pre-existing Slice A item PRE-A1 (OD-78, D-14): a malformed login body is answered with
    // a 4xx, never an unhandled 500. A present apiKey that is not a string gets 400; a missing or wrong
    // key gets 401, compared as UTF-8 bytes.
    it('PRE-A1: a non-ASCII key with the right UTF-16 length but another byte length returns 401, not 500', async () => {
        const apiKey = 'é'.repeat(MOCK_API_KEY.length);
        expect(apiKey.length).toBe(MOCK_API_KEY.length);
        expect(Buffer.byteLength(apiKey)).not.toBe(Buffer.byteLength(MOCK_API_KEY));
        const { status, body } = await makeRequest(server, { method: 'POST', path: '/api/auth/login', body: { apiKey } });
        expect(status).toBe(401);
        expect(body.error as string).toContain('Invalid');
    });

    it('PRE-A1: an apiKey that is not a string returns 400 and sets no cookie', async () => {
        const bytesOfKey = Array.from(Buffer.from(MOCK_API_KEY));
        for (const apiKey of [12345, true, { length: MOCK_API_KEY.length }, bytesOfKey]) {
            const { status, body, headers } = await makeRequest(server, { method: 'POST', path: '/api/auth/login', body: { apiKey } });
            expect(status, `apiKey ${JSON.stringify(apiKey)}`).toBe(400);
            expect(body.error as string, `apiKey ${JSON.stringify(apiKey)}`).toBe('apiKey must be a string');
            expect(headers['set-cookie'], `apiKey ${JSON.stringify(apiKey)}`).toBeUndefined();
        }
        expect(sessions.size).toBe(0);
    });

    it('PRE-A1: a login whose body is not JSON (no parsed body) returns 401, not 500', async () => {
        const { status, body } = await makeRequest(server, {
            method: 'POST',
            path: '/api/auth/login',
            body: { apiKey: MOCK_API_KEY },
            headers: { 'Content-Type': 'text/plain' },
        });
        expect(status).toBe(401);
        expect(body.error as string).toContain('Invalid');
    });

    it('GET /api/* without session returns 401', async () => {
        const { status } = await makeRequest(server, {
            method: 'GET',
            path: '/api/test',
        });

        expect(status).toBe(401);
    });

    it('GET /api/* with valid session returns 200', async () => {
        // First login to get session cookie
        const loginRes = await makeRequest(server, {
            method: 'POST',
            path: '/api/auth/login',
            body: { apiKey: MOCK_API_KEY },
        });

        const setCookie = must(loginRes.headers['set-cookie'], 'the Set-Cookie header');
        // Extract the cookie value from Set-Cookie header
        const cookieStr = must(must(setCookie[0], 'the session cookie').split(';')[0], 'the cookie value');

        // Now request a protected endpoint with the cookie
        const { status, body } = await makeRequest(server, {
            method: 'GET',
            path: '/api/test',
            headers: { Cookie: cookieStr },
        });

        expect(status).toBe(200);
        expect(body.ok).toBe(true);
    });
});
