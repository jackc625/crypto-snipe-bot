// src/api/ws/handler.ts
// WebSocket upgrade handler with session auth.
// Validates the session cookie on upgrade before allowing connection.

import type { IncomingMessage } from 'http';
import type { Duplex } from 'stream';
import type { WebSocketServer } from 'ws';
import { addClient } from '../../infra/broadcast.ts';
import { validateSession, SESSION_TTL_MS } from '../middleware/auth.ts';
import { logger } from '../../infra/logger.ts';

const log = logger.child({ module: 'api:ws' });

/**
 * Parse cookies from a raw Cookie header string.
 * cookie-parser doesn't run on upgrade requests, so we parse manually.
 */
function parseCookies(header: string | undefined): Record<string, string> {
    const cookies: Record<string, string> = {};
    if (!header) return cookies;

    for (const pair of header.split(';')) {
        const [name, ...rest] = pair.trim().split('=');
        if (name) {
            cookies[name.trim()] = rest.join('=').trim();
        }
    }
    return cookies;
}

/**
 * Create an HTTP upgrade handler that validates session cookies
 * before completing the WebSocket handshake.
 *
 * Only accepts upgrades on path '/ws'.
 *
 * Phase 24 plan 24-06 (AUD-API-008, D-52): the request line and the Host header are unauthenticated
 * client input. The URL is parsed inside a try; a request whose URL or Host does not parse is
 * answered `400 Bad Request` and its socket destroyed. The whole handler runs inside a try, so any
 * other throw destroys only that socket and is logged (op api.ws.upgrade-rejected): it never escapes
 * the http server's 'upgrade' emit, which would end the process.
 */
export function handleUpgrade(
    wss: WebSocketServer,
    sessions: Map<string, { createdAt: number }>,
): (req: IncomingMessage, socket: Duplex, head: Buffer) => void {
    return (req, socket, head) => {
        // Plan 24-28 Task 2 (AUD-API-023, 24-REVIEW.md WR-46): Node's http server removes its own socket error
        // listener before it emits 'upgrade', so a rejection written to a peer that already reset the connection
        // would emit an 'error' with no listener (an uncaught exception, which ends the bot). The handler listens
        // first; the listener is removed once the ws library owns the socket (handleUpgrade's callback).
        const onSocketError = (err: Error): void => {
            log.warn({ op: 'api.ws.upgrade-socket-error', err: err.message }, 'WebSocket upgrade socket error (the connection is closed)');
        };
        socket.on('error', onSocketError);
        try {
            // Only handle /ws path
            let pathname: string;
            try {
                pathname = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`).pathname;
            } catch (err) {
                log.warn(
                    { op: 'api.ws.upgrade-rejected', reason: 'malformed-url-or-host', err: err instanceof Error ? err.message : String(err) },
                    'WebSocket upgrade rejected: malformed request URL or Host header',
                );
                socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
                socket.destroy();
                return;
            }
            if (pathname !== '/ws') {
                socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
                socket.destroy();
                return;
            }

            // Parse cookies manually (no cookie-parser on upgrade)
            const cookies = parseCookies(req.headers.cookie);
            const token = cookies['session'];

            if (!token || !validateSession(token)) {
                log.warn('WebSocket upgrade rejected: invalid session');
                socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
                socket.destroy();
                return;
            }

            wss.handleUpgrade(req, socket, head, (ws) => {
                socket.removeListener('error', onSocketError);
                addClient(ws);
                wss.emit('connection', ws, req);
                log.info('WebSocket client connected');
            });
        } catch (err) {
            log.error({ op: 'api.ws.upgrade-rejected', reason: 'handler-error', err }, 'WebSocket upgrade handler failed; the connection was closed');
            socket.destroy();
        }
    };
}
