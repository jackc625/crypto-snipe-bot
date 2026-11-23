// test/realpath/triage/AUD-API-023.test.ts
// Phase 24 plan 24-28 Task 2 (D-01, OD-6): AUD-API-023 (24-REVIEW.md WR-46), a rejected WebSocket upgrade writes to a
// socket that has no 'error' listener.
//
// The site (src/api/ws/handler.ts handleUpgrade): Node's http server removes its own socketOnError listener before it
// emits 'upgrade'. The 400, 404 and 401 paths (reachable with no session) call socket.write(...) and then
// socket.destroy() with no 'error' listener attached. When the peer already reset the connection, the write fails,
// the stream is destroyed with that error and 'error' is emitted on the next tick with no listener: an uncaught
// exception, which the bot's handler turns into a shutdown that leaves positions unmonitored. The handler's own try
// (24-06) does not cover it, because the error is asynchronous.
//
// How: the real handler (handleUpgrade with a real ws WebSocketServer in noServer mode, as src/api/server.ts wires
// it), given a socket whose peer already reset: a Duplex whose every write fails with ECONNRESET, as a reset TCP
// socket's write does. It records how many 'error' listeners the socket has when the handler writes. Two requests
// with no session: GET /other (404) and GET /ws with no cookie (401). Right after the handler returns, the test adds
// its own catch-all listener, so the error never reaches the process here; it reads whether the handler's own listener
// took the error (its log op api.ws.upgrade-socket-error).
//   Correct: the handler attached an 'error' listener before writing (one at write time) and logs the socket error.
//   Observed: no 'error' listener at write time, nothing logged by the handler: in the bot the error is uncaught.
//
// Nothing here touches the network, data/ or any file. Only the harness mocks are in use (harness/setup.ts);
// nothing here mocks anything.

import type { IncomingMessage } from 'node:http';
import { Duplex } from 'node:stream';
import { describe, it } from 'vitest';
import { WebSocketServer } from 'ws';
import { recordedLogs } from '../harness/capture';
import { knownBug } from '../harness/knownBug';
// The harness's op-log timeline lives in world.ts: an op log (the handler's socket-error log) needs it loaded.
import '../harness/world';

/**
 * A socket whose peer already reset the connection: a write fails at once and the socket destroys itself with that
 * error, as net.Socket does when its handle's write returns ECONNRESET (lib/net.js _writeGeneric), so the 'error' is
 * emitted on the next tick.
 */
class ResetSocket extends Duplex {
    listenersAtWrite: number | null = null;
    caught: Error | null = null;

    override _read(): void {
        /* the peer sends nothing more */
    }

    override _write(_chunk: unknown, _enc: BufferEncoding, _cb: (err?: Error | null) => void): void {
        if (this.listenersAtWrite === null) this.listenersAtWrite = this.listenerCount('error');
        this.destroy(Object.assign(new Error('write ECONNRESET'), { code: 'ECONNRESET', errno: -4077, syscall: 'write' }));
    }
}

function upgradeRequest(url: string): IncomingMessage {
    return { url, headers: { host: '127.0.0.1:8080', upgrade: 'websocket', connection: 'Upgrade' }, method: 'GET' } as unknown as IncomingMessage;
}

/** The next process ticks (the stream emits its error on one). */
async function ticks(n = 3): Promise<void> {
    for (let i = 0; i < n; i++) await new Promise<void>((resolve) => process.nextTick(resolve));
}

async function rejectOnResetSocket(url: string): Promise<{ errorListenersAtWrite: number | null; handlerLogged: boolean; errorEmitted: string | null }> {
    const { handleUpgrade } = await import('../../../src/api/ws/handler');
    const wss = new WebSocketServer({ noServer: true });
    const socket = new ResetSocket();
    const from = recordedLogs().length;
    try {
        handleUpgrade(wss, new Map())(upgradeRequest(url), socket, Buffer.alloc(0));
        // The test's own catch-all, added after the handler returned: in the bot nothing would be here.
        socket.on('error', (e: Error) => (socket.caught = e));
        await ticks();
        return {
            errorListenersAtWrite: socket.listenersAtWrite,
            handlerLogged: recordedLogs().slice(from).some((l) => l.obj?.op === 'api.ws.upgrade-socket-error'),
            errorEmitted: (socket.caught as (Error & { code?: string }) | null)?.code ?? null,
        };
    } finally {
        wss.close();
    }
}

describe('AUD-API-023: a rejected WebSocket upgrade writes to a socket with no error listener', () => {
    it('rejected-upgrade-write-error-unhandled: the 404 and 401 rejections of a reset peer write with no error listener on the socket', async (ctx) => {
        const notFound = await rejectOnResetSocket('/other');
        const unauthorized = await rejectOnResetSocket('/ws');
        knownBug(ctx, 'AUD-API-023', {
            claim: 'rejected-upgrade-write-error-unhandled',
            correct: {
                notFound: { errorListenersAtWrite: 1, handlerLogged: true, errorEmitted: 'ECONNRESET' },
                unauthorized: { errorListenersAtWrite: 1, handlerLogged: true, errorEmitted: 'ECONNRESET' },
            },
            observed: {
                notFound: { errorListenersAtWrite: 0, handlerLogged: false, errorEmitted: 'ECONNRESET' },
                unauthorized: { errorListenersAtWrite: 0, handlerLogged: false, errorEmitted: 'ECONNRESET' },
            },
            actual: { notFound, unauthorized },
            expectedPlain: 'the handler listens for the socket error before it writes the rejection, and logs it',
            actualPlain: 'the rejection is written with no error listener on the socket, so a reset peer makes the error uncaught',
        });
    });
});
