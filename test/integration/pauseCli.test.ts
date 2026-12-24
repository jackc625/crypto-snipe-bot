// Phase 20 / Plan 20-05 / OPS-LIVE-11 — `npm run pause` + `npm run resume`
// operator CLI tests.
//
// Both CLIs wrap dashboard endpoints (POST /api/auth/login → POST /api/controls/
// {pause,resume}) using DASHBOARD_API_KEY from .env. Both scripts NEVER log the
// apiKey value (T-20-05 mitigation).
//
// Phase 28 plan 28-25 (TEST-06, D-07; AUD-TESTI-014, AUD-TESTI-015): every case runs the real script as a
// railed child (test/rails/spawnRailedChild.ts through fixtures/cliDefaultUrl.ts runCliScript). The pause and
// resume cases dial a dashboard on loopback built of the bot's own login route, auth middleware and control
// routes, on the file's temporary database (test/rails/initSetup.ts); the case reads the script's own output
// lines, the requests the dashboard received (login first, then the action carrying the session cookie the
// login set) and the pause row. Before 28-25 those cases re-implemented the script's HTTP calls with axios in
// the test, over mocked pause statements (AUD-TESTI-014). DASHBOARD_API_KEY is set with vi.stubEnv and
// restored after each case (AUD-TESTI-015). The pause_state_change broadcast of both routes is
// test/realpath/wiring/pauseFlow.test.ts (28-PRUNE-LIST.md).
//
//   * T-20-05 and 20-09 (plan 23-31, CHAR-06): each script runs against a closed loopback port or a
//     loopback dashboard that refuses the login; the tests check the key value never reaches either output
//     stream, an empty key refuses even with --api-key on the command line, and the address the script
//     dials. These used to be greps of the scripts' text.
//
// Nothing here is mocked.

import { afterAll, afterEach, beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import * as http from 'node:http';
import * as net from 'node:net';
import express from 'express';
import cookieParser from 'cookie-parser';
import { CLI_TEST_TIMEOUT_MS, closedPort, dialed, runCliScript, runDefaultUrlCase, type CliRun, type CliScript } from './fixtures/cliDefaultUrl.ts';
import { authMiddleware } from '../../src/api/middleware/auth.ts';
import { authRoutes } from '../../src/api/routes/auth.ts';
import { controlRoutes } from '../../src/api/routes/controls.ts';
import { clearPauseState, getPauseState, setPauseState } from '../../src/infra/db/index.ts';
import { must } from '../helpers/must.ts';

// ---------------------------------------------------------------------------
// The pause and resume scripts against the bot's own dashboard routes
// ---------------------------------------------------------------------------

const DASHBOARD_API_KEY = 'cli-test-api-key-1234567890';

interface PauseRow {
    paused: number;
    paused_at: number | null;
    paused_by: string | null;
    reason: string | null;
}

/** A request the dashboard received: method, path, the session cookie it carried, and the cookie a login set. */
interface Seen {
    method: string;
    path: string;
    cookie: string | null;
    setSession: string | null;
}

function sessionOf(header: string | string[] | number | undefined): string | null {
    const all = Array.isArray(header) ? header : typeof header === 'string' ? [header] : [];
    return all.map((c) => c.split(';')[0] ?? '').find((c) => c.startsWith('session=')) ?? null;
}

/** The message of each JSON log line a script printed, in order (pino writes one JSON object per line). */
function logMessages(r: CliRun): Array<{ msg: string; fields: Record<string, unknown> }> {
    const out: Array<{ msg: string; fields: Record<string, unknown> }> = [];
    for (const line of r.output.split(/\r?\n/)) {
        if (!line.startsWith('{')) continue;
        const fields = JSON.parse(line) as Record<string, unknown>;
        if (typeof fields.msg === 'string') out.push({ msg: fields.msg, fields });
    }
    return out;
}

describe("npm run pause / resume against the bot's dashboard routes (OPS-LIVE-11)", () => {
    let server: http.Server;
    let baseUrl: string;
    const seen: Seen[] = [];

    beforeAll(async () => {
        const app = express();
        // Records each request as it arrived and the session cookie a response set; it changes nothing.
        app.use((req, res, next) => {
            const entry: Seen = { method: req.method, path: req.path, cookie: sessionOf(req.headers.cookie?.split(/;\s*/)), setSession: null };
            seen.push(entry);
            res.on('finish', () => {
                entry.setSession = sessionOf(res.getHeader('set-cookie'));
            });
            next();
        });
        app.use(express.json());
        app.use(cookieParser());
        app.use('/api/auth', authRoutes());
        const apiRouter = express.Router();
        apiRouter.use('/controls', controlRoutes([]));
        app.use('/api', authMiddleware, apiRouter);
        await new Promise<void>((resolve) => {
            server = app.listen(0, '127.0.0.1', () => {
                resolve();
            });
        });
        baseUrl = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`;
    });

    afterAll(async () => {
        await new Promise<void>((resolve) =>
            server.close(() => {
                resolve();
            }),
        );
    });

    beforeEach(() => {
        vi.stubEnv('DASHBOARD_API_KEY', DASHBOARD_API_KEY);
        seen.length = 0;
        clearPauseState.run();
    });

    afterEach(() => {
        vi.unstubAllEnvs();
    });

    /** Login first with no cookie, then the action carrying exactly the session cookie the login set. */
    function expectLoginThenAction(action: string): void {
        expect(seen.map((r) => `${r.method} ${r.path}`)).toEqual(['POST /api/auth/login', `POST ${action}`]);
        const [login, act] = [must(seen[0], 'the login request'), must(seen[1], 'the action request')];
        expect(login.cookie).toBeNull();
        expect(login.setSession).toMatch(/^session=./);
        expect(act.cookie).toBe(login.setSession);
    }

    it(
        'scripts/pause.ts logs in, then pauses with its --reason as pausedBy cli, prints "Bot paused via CLI" and exits 0; the pause row holds it',
        async () => {
            const before = Math.floor(Date.now() / 1000);
            const r = await runCliScript('pause.ts', { DASHBOARD_API_KEY, DASHBOARD_URL: baseUrl }, ['--reason', 'from the cli test']);
            expect(r.status, r.output).toBe(0);
            expectLoginThenAction('/api/controls/pause');
            const paused = logMessages(r).filter((l) => l.msg === 'Bot paused via CLI');
            expect(paused).toHaveLength(1);
            expect(must(paused[0], 'the paused line').fields).toMatchObject({
                reason: 'from the cli test',
                response: { ok: true, paused: true, pausedBy: 'cli', reason: 'from the cli test' },
            });
            const row = getPauseState.get() as PauseRow;
            expect(row).toMatchObject({ paused: 1, paused_by: 'cli', reason: 'from the cli test' });
            expect(must(row.paused_at, 'paused_at')).toBeGreaterThanOrEqual(before);
            expect(r.output).not.toContain(DASHBOARD_API_KEY);
        },
        CLI_TEST_TIMEOUT_MS,
    );

    it(
        'scripts/resume.ts logs in, then resumes, prints "Bot resumed via CLI" and exits 0; the pause row is cleared',
        async () => {
            setPauseState.run(1_700_000_000, 'dashboard', 'paused before the resume');
            const r = await runCliScript('resume.ts', { DASHBOARD_API_KEY, DASHBOARD_URL: baseUrl });
            expect(r.status, r.output).toBe(0);
            expectLoginThenAction('/api/controls/resume');
            const resumed = logMessages(r).filter((l) => l.msg === 'Bot resumed via CLI');
            expect(resumed).toHaveLength(1);
            expect(must(resumed[0], 'the resumed line').fields).toMatchObject({ response: { ok: true, paused: false } });
            expect(getPauseState.get()).toEqual({ paused: 0, paused_at: null, paused_by: null, reason: null });
            expect(r.output).not.toContain(DASHBOARD_API_KEY);
        },
        CLI_TEST_TIMEOUT_MS,
    );
});

// ---------------------------------------------------------------------------
// Plan 23-31 (CHAR-06): the T-20-05 and 20-09 tests below used to read scripts/pause.ts and
// scripts/resume.ts as text. Each now runs the real script as a railed child (the async spawner,
// so a loopback server in this process can answer it) and checks what the script does: what it
// dials, what it prints and how it exits. No source file is read. The children are started as
// `node <script>.ts`, like every other TypeScript child.
// ---------------------------------------------------------------------------

// A unique key value: if any part of it reaches either output stream, the test sees it.
const PLANTED_KEY = 'csb-23-31-dashboard-key-5f0c2e9a';

interface LoginRefuser {
    url: string;
    port: number;
    logins: unknown[];
    close(): Promise<void>;
}

/** A loopback dashboard that answers every login with 401 and records what it was sent. */
async function loginRefuser(): Promise<LoginRefuser> {
    const logins: unknown[] = [];
    const srv = http.createServer((req, res) => {
        let body = '';
        req.on('data', (c: Buffer) => {
            body += c.toString('utf8');
        });
        req.on('end', () => {
            if (req.method === 'POST' && req.url === '/api/auth/login') {
                logins.push(JSON.parse(body));
                res.writeHead(401, { 'content-type': 'application/json' });
                res.end(JSON.stringify({ error: 'Invalid API key' }));
                return;
            }
            res.writeHead(404, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: 'not found' }));
        });
    });
    await new Promise<void>((resolve) =>
        srv.listen(0, '127.0.0.1', () => {
            resolve();
        }),
    );
    const { port } = srv.address() as net.AddressInfo;
    return {
        url: `http://127.0.0.1:${port}`,
        port,
        logins,
        close: () =>
            new Promise<void>((resolve) =>
                srv.close(() => {
                    resolve();
                }),
            ),
    };
}

/** The failed login is logged, the key was really sent, and its value is in neither stream. */
async function expectKeyNeverPrintedOnRefusedLogin(script: CliScript): Promise<void> {
    const dashboard = await loginRefuser();
    try {
        const r = await runCliScript(script, {
            DASHBOARD_API_KEY: PLANTED_KEY,
            DASHBOARD_URL: dashboard.url,
            DASHBOARD_HOST: '127.0.0.1',
            DASHBOARD_PORT: String(dashboard.port),
        });
        expect(r.status, r.output).toBe(1);
        expect(r.output).toContain('Login failed');
        // The script held the key and sent it in the login body, so it had the value to leak.
        expect(dashboard.logins).toEqual([{ apiKey: PLANTED_KEY }]);
        expect(r.output).not.toContain(PLANTED_KEY);
    } finally {
        await dashboard.close();
    }
}

/** An empty key refuses before any request; a key on the command line is never a substitute. */
async function expectEmptyKeyRefusedDespiteArgv(script: CliScript): Promise<void> {
    const port = await closedPort();
    const r = await runCliScript(script, { DASHBOARD_API_KEY: '', DASHBOARD_URL: `http://127.0.0.1:${port}`, DASHBOARD_PORT: String(port) }, [
        '--api-key',
        PLANTED_KEY,
    ]);
    expect(r.status, r.output).toBe(1);
    expect(r.output).toMatch(/DASHBOARD_API_KEY not set/);
    expect(r.output).not.toContain('Could not reach the dashboard API');
}

describe('T-20-05 mitigation: apiKey never logged in CLI scripts', () => {
    // Plan 23-31: was "scripts/pause.ts contains no log call referencing apiKey" (a regex over the text).
    it(
        'scripts/pause.ts never prints the DASHBOARD_API_KEY value when the dashboard refuses the login',
        () => expectKeyNeverPrintedOnRefusedLogin('pause.ts'),
        CLI_TEST_TIMEOUT_MS,
    );

    // Plan 23-31: was "scripts/resume.ts contains no log call referencing apiKey".
    it(
        'scripts/resume.ts never prints the DASHBOARD_API_KEY value when the dashboard refuses the login',
        () => expectKeyNeverPrintedOnRefusedLogin('resume.ts'),
        CLI_TEST_TIMEOUT_MS,
    );

    // Plan 23-31: was 'scripts/pause.ts contains 1 "DASHBOARD_API_KEY not set" string + 0 CLI-arg references to apiKey'.
    it(
        'scripts/pause.ts with an empty DASHBOARD_API_KEY exits 1 with "DASHBOARD_API_KEY not set", even when --api-key is passed',
        () => expectEmptyKeyRefusedDespiteArgv('pause.ts'),
        CLI_TEST_TIMEOUT_MS,
    );

    // Plan 23-31: was 'scripts/resume.ts contains 1 "DASHBOARD_API_KEY not set" string + 0 CLI-arg references to apiKey'.
    it(
        'scripts/resume.ts with an empty DASHBOARD_API_KEY exits 1 with "DASHBOARD_API_KEY not set", even when --api-key is passed',
        () => expectEmptyKeyRefusedDespiteArgv('resume.ts'),
        CLI_TEST_TIMEOUT_MS,
    );
});

// ---------------------------------------------------------------------------
// 20-09: CLI default URL derived from DASHBOARD_HOST/DASHBOARD_PORT (the server bind), NOT the old
// hardcoded http://localhost:3000. Each test runs the script against a closed loopback port and
// reads the address it reports from its connection-error message, which names the URL it dialed.
// The default case (all three empty) runs the script through the dial probe (fixtures/cliDefaultUrl.ts
// runDefaultUrlCase, AUD-TESTI-039): its HTTP stack's connection is recorded as the host:port it asked
// for and sent to a closed loopback port, so whatever listens on the host's 127.0.0.1:8080 (Docker
// Desktop on the operator's machine) cannot answer it and the verdict does not depend on the host.
// ---------------------------------------------------------------------------

describe('20-09: CLI default URL derives from DASHBOARD_HOST/DASHBOARD_PORT', () => {
    for (const script of ['pause.ts', 'resume.ts'] as const) {
        it(
            `scripts/${script} no longer hardcodes the 'http://localhost:3000' default`,
            async () => {
                const r = await runDefaultUrlCase(script);
                expect(r.status, r.output).toBe(2);
                expect(r.dialed, r.output).toBe('http://127.0.0.1:8080');
                // The one connection the script opened (its login) asked for 127.0.0.1:8080.
                expect(r.sockets, r.output).toEqual(['127.0.0.1:8080']);
                expect(r.output).not.toContain(':3000');
            },
            CLI_TEST_TIMEOUT_MS,
        );

        it(
            `scripts/${script} derives the default from DASHBOARD_PORT with an 8080 fallback`,
            async () => {
                // 8080 when DASHBOARD_PORT is empty is the test above; here both parts are set.
                const port = await closedPort();
                const r = await runCliScript(script, { DASHBOARD_URL: '', DASHBOARD_HOST: '127.0.0.2', DASHBOARD_PORT: String(port) });
                expect(r.status, r.output).toBe(2);
                expect(dialed(r.output), r.output).toBe(`http://127.0.0.2:${port}`);
            },
            CLI_TEST_TIMEOUT_MS,
        );

        it(
            `scripts/${script} still honors an explicit DASHBOARD_URL override`,
            async () => {
                const urlPort = await closedPort();
                const otherPort = await closedPort();
                const r = await runCliScript(script, {
                    DASHBOARD_URL: `http://127.0.0.1:${urlPort}`,
                    DASHBOARD_HOST: '127.0.0.1',
                    DASHBOARD_PORT: String(otherPort),
                });
                expect(r.status, r.output).toBe(2);
                expect(dialed(r.output), r.output).toBe(`http://127.0.0.1:${urlPort}`);
            },
            CLI_TEST_TIMEOUT_MS,
        );

        it(
            `scripts/${script} connection-error catch references host:port + DASHBOARD_PORT, never apiKey`,
            async () => {
                const port = await closedPort();
                const r = await runCliScript(script, {
                    DASHBOARD_API_KEY: PLANTED_KEY,
                    DASHBOARD_URL: `http://127.0.0.1:${port}`,
                    DASHBOARD_HOST: '127.0.0.1',
                    DASHBOARD_PORT: String(port),
                });
                // The defined "could not reach" path: exit 2, a clear message naming the address
                // and the variables to check, and the key value nowhere in either stream.
                expect(r.status, r.output).toBe(2);
                expect(r.output).toContain(`Could not reach the dashboard API at http://127.0.0.1:${port} (ECONNREFUSED)`);
                expect(r.output).toContain('DASHBOARD_PORT');
                expect(r.output).not.toContain(PLANTED_KEY);
            },
            CLI_TEST_TIMEOUT_MS,
        );
    }
});
