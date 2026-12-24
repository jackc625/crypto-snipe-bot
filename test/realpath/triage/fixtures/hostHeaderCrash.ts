// test/realpath/triage/fixtures/hostHeaderCrash.ts
// Phase 23 plan 23-12 Task 3 (AUDIT-02, D-08): AUD-API-008 as a real process death.
// Started only by test/realpath/triage/AUD-API-008.test.ts through spawnRailedChild:
//   node <this file> <mode>
//
// The finding: the dashboard's WebSocket upgrade handler (src/api/ws/handler.ts) parses the Host
// header with new URL() before any check and outside any try; src/api/server.ts registers it as
// the http server's 'upgrade' listener, so a malformed Host throws out of the listener as an
// uncaught exception and the whole bot process exits. No credentials are needed.
//
// What runs: the real startApiServer([]) (src/api/server.ts), which registers the real
// handleUpgrade, bound to a free loopback port (bind port 0, read it, close it; DASHBOARD_PORT and
// DASHBOARD_HOST=127.0.0.1 are set on process.env, because startApiServer returns only close and
// cannot report a port-0 assignment). Its own log "Dashboard API server started" shows it is
// listening. Then this child itself opens a raw TCP connection with Node's net module (the parent
// is blocked inside spawnRailedChild while the child runs) and sends GET /ws with Upgrade:
// websocket and a Host header:
//   fault      Host "a b" (a raw client can send it; a browser cannot);
//   healthy    Host "127.0.0.1:<port>", which the real handler answers 401 (no session);
//   contained  fault, with process handlers registered first.
// RAW_REQUEST_SENT is printed when the request is written, RAW_RESPONSE <status line> when the
// server answers, RAW_SOCKET_CLOSED when the server ends the connection.
//
// Work under test: the request. WORK_SETTLED once the server has answered it or closed the
// connection; WORK_PENDING if it has done neither by the end of the window. Survival window:
// WINDOW_MS of real time after the send.
//
// Phase 24 plan 24-06 (AUD-API-008 fixed, D-52): UNHANDLED_LISTENERS <n> (process
// 'unhandledRejection' listeners) is printed right before the request (AC-19: 0 outside contained
// mode). In fault mode, once the first request was answered and closed, the leak check sends
// LEAK_REQUESTS more malformed upgrades (other malformed Hosts), each on a fresh connection, one at a
// time, and prints LEAK_CHECK {json}: how many were answered 400, how many the server closed, and the
// process's open TCP handles (process.getActiveResourcesInfo) with no raw connection open, before
// and after them (equal: no socket leaked).

import * as net from 'node:net';
import { finishAlive, freePort, installContainment, mark, parseMode, runFixture, setupError, sleep, startLoopbackChain, startTicker } from './loopbackChain.ts';
import { loadBotModules } from '../../../helpers/botModules.ts';
import { initChildBotConfigs, initChildDb, initChildLogger } from '../../../rails/initChild.ts';
import { must } from '../../../helpers/must.ts';
import { readNow } from '../../../../src/infra/guardReads.ts';

const WINDOW_MS = 3_000;
const LEAK_REQUESTS = 5;
const LEAK_HOSTS = ['[', 'x:99999999', 'a b', '%zz', 'host with spaces:1'];
const LEAK_REQUEST_MS = 2_000;

function activeTcp(): number {
    return process.getActiveResourcesInfo().filter((r) => r === 'TCPSocketWrap').length;
}

/** One malformed upgrade on a fresh connection: its status line (or '') and whether the server closed it. */
async function oneMalformed(port: number, host: string): Promise<{ status: string; closed: boolean }> {
    const s = await connect(port);
    let buffered = '';
    let closed = false;
    s.on('data', (chunk: Buffer) => (buffered += chunk.toString('latin1')));
    s.on('error', () => {
        /* a reset is seen as the close that follows */
    });
    const closedP = new Promise<void>((resolve) =>
        s.on('close', () => {
            closed = true;
            resolve();
        }),
    );
    s.write(
        `GET /ws HTTP/1.1\r\nHost: ${host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`,
    );
    await Promise.race([closedP, sleep(LEAK_REQUEST_MS)]);
    if (!readNow(() => closed)) s.destroy();
    return { status: buffered.includes('\r\n') ? must(buffered.split('\r\n')[0], 'the status line') : '', closed };
}

function connect(port: number): Promise<net.Socket> {
    return new Promise((resolve, reject) => {
        const s = net.connect({ host: '127.0.0.1', port });
        s.once('connect', () => {
            resolve(s);
        });
        s.once('error', reject);
    });
}

async function main(): Promise<void> {
    const mode = parseMode(process.argv[2]);
    if (mode === 'contained') installContainment();

    const chain = await startLoopbackChain();
    const port = await freePort();
    process.env.ETH_RPC_URL = chain.httpUrl;
    process.env.ETH_WS_URL = '';
    process.env.DB_PATH = ':memory:';
    process.env.DASHBOARD_PORT = String(port);
    process.env.DASHBOARD_HOST = '127.0.0.1';

    await import('../../../../src/app/main.ts');
    await initChildLogger();
    await loadBotModules();
    await initChildBotConfigs();
    await initChildDb();
    const reg = await import('../../../../src/chain/index.ts');
    const cfg = reg.buildChainRegistry().get('eth');
    if (!cfg) return setupError('the real registry has no eth chain');
    const ctx = reg.createChainContext(cfg);
    const { startApiServer } = await import('../../../../src/api/server.ts');
    startApiServer([]);

    // Wait until the real server accepts connections (its listen is asynchronous).
    let sock: net.Socket | null = null;
    const end = Date.now() + 10_000;
    while (!sock) {
        try {
            sock = await connect(port);
        } catch {
            if (Date.now() > end) return setupError(`the real API server never listened on 127.0.0.1:${port}`);
            await sleep(25);
        }
    }

    const host = mode === 'healthy' ? `127.0.0.1:${port}` : 'a b';
    let answered = false;
    let closed = false;
    let buffered = '';
    sock.on('data', (chunk: Buffer) => {
        buffered += chunk.toString('latin1');
        if (!answered && buffered.includes('\r\n')) {
            answered = true;
            mark(`RAW_RESPONSE ${String(buffered.split('\r\n')[0])}`);
        }
    });
    sock.on('close', () => {
        closed = true;
        mark('RAW_SOCKET_CLOSED');
    });
    sock.on('error', () => {
        /* a reset is seen as the close that follows */
    });

    const ticker = startTicker();
    mark(`UNHANDLED_LISTENERS ${process.listenerCount('unhandledRejection')}`);
    sock.write(
        'GET /ws HTTP/1.1\r\n' +
            `Host: ${host}\r\n` +
            'Upgrade: websocket\r\n' +
            'Connection: Upgrade\r\n' +
            'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n' +
            'Sec-WebSocket-Version: 13\r\n' +
            '\r\n',
    );
    mark('RAW_REQUEST_SENT');
    await sleep(WINDOW_MS);
    if (mode === 'fault' && readNow(() => answered && closed)) {
        await sleep(50);
        const tcpBefore = activeTcp();
        let answered400 = 0;
        let closedByServer = 0;
        for (let i = 0; i < LEAK_REQUESTS; i++) {
            const r = await oneMalformed(port, must(LEAK_HOSTS[i % LEAK_HOSTS.length], 'LEAK_HOSTS[i % LEAK_HOSTS.length]'));
            if (r.status === 'HTTP/1.1 400 Bad Request') answered400 += 1;
            if (r.closed) closedByServer += 1;
        }
        await sleep(50);
        mark(`LEAK_CHECK ${JSON.stringify({ requests: LEAK_REQUESTS, answered400, closedByServer, tcpBefore, tcpAfter: activeTcp() })}`);
    }
    await finishAlive(
        ticker,
        () => ctx.httpProvider.getBlockNumber(),
        readNow(() => answered || closed),
    );
}

runFixture(main);
