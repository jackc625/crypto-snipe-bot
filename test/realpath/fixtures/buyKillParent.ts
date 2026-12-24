// test/realpath/fixtures/buyKillParent.ts
// Phase 24 plan 24-10 Task 3 (D-12, AUD-DB-004; AC-33): the parent side of the buy kill-point and
// shutdown-drain tests. Not a test file.
//
//   - serveThirdParty(sc): one real http server on 127.0.0.1 port 0 that answers the railed child's
//     forwarded third-party requests (test/realpath/fixtures/buyKillChild.ts installs the two seams)
//     with exactly what the in-process harness answers them with:
//       POST /fetch  an ethers FetchRequest the child made to a non-loopback URL (the Flashbots
//                    relay): the scenario node's endpoint for that URL (FakeNode.endpointOf) and
//                    FakeNode.handle on it, the same calls harness/chain.ts fetchHook makes, so the
//                    relay's records, holds and faults are the node's own; an unknown URL is a stray.
//       POST /axios  an axios request (Unicrypt, GoPlus): the scenario's routes through the same
//                    routeAxios the harness's axios mock calls (harness/world.ts), so an unmatched URL
//                    is a stray there too.
//   - startBuyChild(...): the railed child (spawnRailedChildAsync, the only sanctioned spawner), with
//     its output, liveness, end and the sanctioned force-kill (killProcessTree); a child still
//     running at teardown is killed there, and both servers are closed by the harness disposers.
//   - childOp / untilReal: the child's log ops, and a real-time wait that fails with the child's
//     output tail.

import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { harnessState, isRelayHttpReply, nextSeq } from '../harness/chain.ts';
import type { Scenario } from '../harness/world.ts';
import { killProcessTree, spawnRailedChildAsync } from '../../rails/spawnRailedChild.ts';
import { must } from '../../helpers/must.ts';

// Real timers, captured when this module loads (before any scenario installs the fake clock).
const REAL_SET_TIMEOUT: (cb: () => void, ms: number) => unknown = globalThis.setTimeout;
const REAL_DATE_NOW: () => number = Date.now;
export const realSleep = (ms: number): Promise<void> => new Promise<void>((resolve) => REAL_SET_TIMEOUT(resolve, ms));
export const realNowMs = (): number => REAL_DATE_NOW();

const BUY_CHILD_FIXTURE = 'test/realpath/fixtures/buyKillChild.ts';

interface Forwarded {
    readonly url: string;
    readonly route: 'fetch' | 'axios';
}

export interface ThirdParty {
    readonly url: string;
    /** Every forwarded request, in arrival order. */
    readonly forwarded: readonly Forwarded[];
    close(): Promise<void>;
}

function readBody(req: http.IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
            resolve(Buffer.concat(chunks).toString('utf8'));
        });
        req.on('error', reject);
    });
}

function sendJson(res: http.ServerResponse, payload: unknown): void {
    const text = JSON.stringify(payload);
    res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text), connection: 'close' });
    res.end(text);
}

/** Serve the child's forwarded third-party requests from `sc` (see the header). */
export async function serveThirdParty(sc: Scenario): Promise<ThirdParty> {
    const forwarded: Forwarded[] = [];
    const server = http.createServer((req, res) => {
        void (async () => {
            const payload = JSON.parse(await readBody(req)) as Record<string, unknown>;
            if (req.url === '/fetch') {
                const url = String(payload.url);
                forwarded.push({ url, route: 'fetch' });
                const endpoint = sc.node.endpointOf(url, 'http');
                if (endpoint === undefined) {
                    sc.node.strays.push({ seq: nextSeq(), kind: 'url', url, detail: `unknown URL ${url} (forwarded FetchRequest from the railed buy child)` });
                    sendJson(res, {
                        statusCode: 404,
                        statusMessage: 'Not Found',
                        headers: { 'content-type': 'application/json' },
                        body: Buffer.from('{"error":"not found"}').toString('base64'),
                    });
                    return;
                }
                // eslint-disable-next-line @typescript-eslint/no-base-to-string -- a forwarded request field of any type: String() keeps the text the child sent
                const text = payload.body ? Buffer.from(String(payload.body), 'base64').toString('utf8') : '';
                const reply = await sc.node.handle(text, undefined, { endpoint, url });
                if (isRelayHttpReply(reply)) {
                    sendJson(res, {
                        statusCode: reply.status,
                        statusMessage: reply.statusMessage,
                        headers: { ...reply.headers },
                        body: Buffer.from(reply.body, 'utf8').toString('base64'),
                    });
                    return;
                }
                sendJson(res, {
                    statusCode: 200,
                    statusMessage: 'OK',
                    headers: { 'content-type': 'application/json' },
                    body: Buffer.from(JSON.stringify(reply), 'utf8').toString('base64'),
                });
                return;
            }
            if (req.url === '/axios') {
                const url = String(payload.url);
                forwarded.push({ url, route: 'axios' });
                const route = harnessState().routeAxios;
                if (!route) throw new Error('no axios router installed');
                const config = { ...(payload.params ? { params: payload.params } : {}), headers: payload.headers ?? {} };
                try {
                    const r = (await route(String(payload.method), url, payload.data ?? undefined, config)) as {
                        data: unknown;
                        status: number;
                        statusText: string;
                        headers: Record<string, string>;
                    };
                    sendJson(res, { data: r.data, status: r.status, statusText: r.statusText, headers: r.headers });
                } catch (e) {
                    const err = e as { message?: string; code?: string; response?: { status: number; data: unknown; headers: Record<string, string> } };
                    sendJson(res, {
                        error: { message: err.message ?? String(e), code: err.code },
                        ...(err.response ? { status: err.response.status, data: err.response.data, headers: err.response.headers } : {}),
                    });
                }
                return;
            }
            res.writeHead(404, { connection: 'close' });
            res.end();
        })().catch((e: unknown) => {
            sc.node.strays.push({
                seq: nextSeq(),
                kind: 'url',
                url: String(req.url),
                detail: `third-party forwarder error: ${e instanceof Error ? e.message : String(e)}`,
            });
            if (!res.headersSent) res.writeHead(500, { connection: 'close' });
            res.end();
        });
    });
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            server.off('error', reject);
            resolve();
        });
    });
    const port = (server.address() as AddressInfo).port;
    let closed: Promise<void> | null = null;
    const close = (): Promise<void> => {
        closed ??= new Promise<void>((resolve) => {
            server.closeAllConnections();
            server.close(() => {
                resolve();
            });
        });
        return closed;
    };
    harnessState().disposers.push(close);
    return { url: `http://127.0.0.1:${port}/`, forwarded, close };
}

export interface BuyChild {
    readonly pid: number;
    out(): string;
    alive(): boolean;
    readonly ended: Promise<{ status: number | null; signal: string | null }>;
    kill(): void;
}

/** Start the railed buy child; a child still running at teardown is killed there. */
export function startBuyChild(args: string[], envOverrides: Record<string, string>, ledgerRunId: string, timeoutMs: number): BuyChild {
    const child = spawnRailedChildAsync(process.execPath, [BUY_CHILD_FIXTURE, ...args], {
        envOverrides,
        timeoutMs,
        ledgerRunId,
    });
    let stdout = '';
    let stderr = '';
    let running = true;
    child.stdout?.on('data', (c: Buffer) => (stdout += c.toString('utf8')));
    child.stderr?.on('data', (c: Buffer) => (stderr += c.toString('utf8')));
    const ended = new Promise<{ status: number | null; signal: string | null }>((resolve, reject) => {
        child.once('error', (e) => {
            running = false;
            reject(e);
        });
        child.once('close', (status, signal) => {
            running = false;
            resolve({ status, signal });
        });
    });
    harnessState().disposers.push(async () => {
        if (running && child.pid !== undefined) killProcessTree(child.pid);
        await ended.catch(() => undefined);
    });
    return {
        pid: must(child.pid, 'child.pid'),
        out: () => `${stdout}\n--- stderr ---\n${stderr}`,
        alive: () => running,
        ended,
        kill: () => {
            if (running && child.pid !== undefined) killProcessTree(child.pid);
        },
    };
}

/** The child logged a JSON line with this op (the real logger writes one JSON object per line). */
export function childOp(c: BuyChild, op: string): boolean {
    return c
        .out()
        .split(/\r?\n/)
        .some((l) => l.includes(`"op":"${op}"`));
}

/** The child printed this marker line (exactly, or followed by a space). */
export function childMarker(c: BuyChild, marker: string): string | undefined {
    return c
        .out()
        .split(/\r?\n/)
        .find((l) => l === marker || l.startsWith(`${marker} `));
}

/** Wait on real time for `pred`; fails with the child's output tail if it ends first or the bound passes. */
export async function untilReal(pred: () => boolean, ms: number, what: string, c: BuyChild, opts: { allowEnded?: boolean } = {}): Promise<void> {
    const end = realNowMs() + ms;
    while (!pred()) {
        if (!c.alive() && !opts.allowEnded) throw new Error(`the child ended before ${what}:\n${c.out().slice(-6000)}`);
        if (realNowMs() > end) throw new Error(`${what} did not happen within ${ms} real ms:\n${c.out().slice(-6000)}`);
        await realSleep(20);
    }
}
