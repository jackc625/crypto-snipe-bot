// test/helpers/dashboardServer.ts
//
// Plan 28-32 (D-20): the bot's side of the dashboard for the render tests in test/unit/dashboard. A real HTTP
// server on 127.0.0.1, port 0, answers the dashboard's REST requests and serves its WebSocket at /ws, and the
// rendered page is pointed at it, so a component reaches it through its normal request path: fetch('/api/...')
// and new WebSocket(`ws://${window.location.host}/ws`). Every answer comes from this server.
//
// pointPageAt sets up the page, and the function it returns undoes it:
//   - the jsdom page URL (jsdom's reconfigure), so window.location.host names the server;
//   - the base address Node's fetch resolves a relative URL against (undici's global origin, the
//     Symbol.for('undici.globalOrigin.1') slot that undici's setGlobalOrigin writes). In a browser a relative
//     fetch resolves against the page; Node's fetch has no page, and without this '/api/...' fails to parse.
//     Node's fetch itself is not replaced;
//   - the page's WebSocket opens a ws client (the ws package, a real WebSocket client) instead of jsdom's. jsdom's
//     WebSocket cannot open under Vitest: it runs on undici, which builds its 'open' event with the global Event,
//     and the jsdom environment has made that jsdom's Event, which Node's EventTarget refuses
//     (ERR_INVALID_ARG_TYPE; Node's own WebSocket fails the same way). A spy on the page's WebSocket constructor
//     opens the ws client on the same URL: same server, same frames. dashboard/src/lib/socketLoop.ts names the ws
//     client as a socket its loop runs on (AUD-DASH-020's real-path test drives the loop with it).

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { vi } from 'vitest';
import { WebSocket as WsClient, WebSocketServer, type WebSocket } from 'ws';

export interface Answer {
    status: number;
    body: unknown;
}

/** One request the server received, in arrival order. */
export interface Received {
    method: string;
    path: string;
    body: string;
}

export interface DashboardServer {
    /** http://127.0.0.1:<port>/ */
    url: string;
    requests: Received[];
    /** Sets the answer for `method path`; a function may hold the answer (it is awaited per request). */
    answer(method: string, path: string, answer: Answer | (() => Promise<Answer>)): void;
    /** Sends one WsEvent ({ type, data, timestamp }) to every open socket. */
    push(type: string, data: unknown): void;
    /** How many sockets are open. */
    sockets(): number;
    close(): Promise<void>;
}

/** What the dashboard's REST hydration reads on connect, answered as an idle, unpaused bot. */
const DEFAULT_ANSWERS: [string, Answer][] = [
    ['GET /api/positions', { status: 200, body: { positions: [] } }],
    ['GET /api/chains', { status: 200, body: { chains: [] } }],
    ['GET /api/controls/pause', { status: 200, body: { paused: false, pausedAt: null, pausedBy: null, reason: null } }],
    ['GET /api/anti-rug/circuit-breaker', { status: 200, body: { trips: {} } }],
];

function readBody(req: IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
            resolve(Buffer.concat(chunks).toString('utf8'));
        });
        req.on('error', reject);
    });
}

export async function startDashboardServer(): Promise<DashboardServer> {
    const answers = new Map<string, Answer | (() => Promise<Answer>)>(DEFAULT_ANSWERS);
    const requests: Received[] = [];
    const open = new Set<WebSocket>();

    const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
        const method = req.method ?? 'GET';
        const path = (req.url ?? '/').split('?')[0] ?? '/';
        requests.push({ method, path, body: await readBody(req) });
        const set = answers.get(`${method} ${path}`);
        const a: Answer = set === undefined ? { status: 404, body: { error: 'not found' } } : typeof set === 'function' ? await set() : set;
        res.writeHead(a.status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(a.body));
    };
    const server = createServer((req, res) => {
        handle(req, res).catch((err: unknown) => {
            res.writeHead(500);
            res.end(String(err));
        });
    });
    const wss = new WebSocketServer({ server, path: '/ws' });
    wss.on('connection', (ws) => {
        open.add(ws);
        ws.on('close', () => open.delete(ws));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;

    return {
        url: `http://127.0.0.1:${port}/`,
        requests,
        answer(method, path, answer) {
            answers.set(`${method} ${path}`, answer);
        },
        push(type, data) {
            const text = JSON.stringify({ type, data, timestamp: Date.now() });
            for (const ws of open) ws.send(text);
        },
        sockets: () => open.size,
        async close() {
            for (const ws of open) ws.terminate();
            await new Promise<void>((resolve) => {
                wss.close(() => {
                    resolve();
                });
            });
            server.closeAllConnections();
            await new Promise<void>((resolve) => {
                server.close(() => {
                    resolve();
                });
            });
        },
    };
}

const UNDICI_ORIGIN = Symbol.for('undici.globalOrigin.1');

interface JsdomPage {
    reconfigure(settings: { url: string }): void;
    window: { location: { href: string }; WebSocket: (url: string) => object };
}

function isJsdomPage(dom: unknown): dom is JsdomPage {
    if (typeof dom !== 'object' || dom === null || !('reconfigure' in dom) || typeof dom.reconfigure !== 'function') return false;
    if (!('window' in dom) || typeof dom.window !== 'object' || dom.window === null) return false;
    return 'WebSocket' in dom.window && typeof dom.window.WebSocket === 'function';
}

/** Points the rendered page (window.location, relative fetch and WebSocket) at `url`; returns the undo. */
export function pointPageAt(url: string): () => void {
    const dom: unknown = Reflect.get(globalThis, 'jsdom');
    if (!isJsdomPage(dom)) throw new Error('pointPageAt needs the jsdom test environment (// @vitest-environment jsdom)');
    const pageBefore = dom.window.location.href;
    const hadOrigin = Object.hasOwn(globalThis, UNDICI_ORIGIN);
    const originBefore: unknown = Reflect.get(globalThis, UNDICI_ORIGIN);
    dom.reconfigure({ url });
    Reflect.set(globalThis, UNDICI_ORIGIN, new URL(url));
    const socket = vi.spyOn(dom.window, 'WebSocket').mockImplementation(function openWsClient(socketUrl: string) {
        return new WsClient(socketUrl);
    });
    return () => {
        socket.mockRestore();
        dom.reconfigure({ url: pageBefore });
        if (hadOrigin) Reflect.set(globalThis, UNDICI_ORIGIN, originBefore);
        else Reflect.deleteProperty(globalThis, UNDICI_ORIGIN);
    };
}
