// dashboard/src/lib/socketLoop.ts
// Phase 24 plan 24-28 Task 6 (AUD-DASH-020, 24-REVIEW.md WR-43): the dashboard socket's connect and reconnect loop, as
// a module with no React and no DOM (the socket and the timer are handed in) so its lifecycle has evidence on the real
// dashboard server without a renderer (test/realpath/triage/AUD-DASH-020.test.ts drives it with the ws client).
//
// One loop owns at most one socket. A socket that closes on its own (the network dropped it, the server restarted)
// is replaced after `reconnectMs`. stop() ends the loop for good: the pending reconnect is cancelled, the socket's
// handlers are detached before it is closed (so its close cannot schedule anything), and nothing opens again. The
// hook calls stop() in its effect cleanup, so leaving a page leaves no socket behind.

/** The part of a WebSocket the loop uses (the browser WebSocket and the ws client both have it). */
export interface LoopSocket {
  readonly readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  close(): void;
}

export interface SocketLoopOptions<S extends LoopSocket> {
  /** Open a new socket. */
  open: () => S;
  onOpen: (socket: S) => void;
  onMessage: (data: unknown) => void;
  /** The open socket closed (the loop reconnects unless stopped). */
  onClose: () => void;
  reconnectMs: number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
}

export interface SocketLoop {
  /** End the loop: no reconnect, the socket detached and closed. Idempotent. */
  stop(): void;
  /** True once stop() ran. */
  readonly stopped: boolean;
}

const CLOSING = 2;
const CLOSED = 3;

export function startSocketLoop<S extends LoopSocket>(opts: SocketLoopOptions<S>): SocketLoop {
  let stopped = false;
  let socket: S | null = null;
  let timer: unknown = null;

  const connect = (): void => {
    timer = null;
    if (stopped) return;
    // Never a second socket while the current one is open or still connecting.
    if (socket && socket.readyState !== CLOSED && socket.readyState !== CLOSING) return;
    const ws = opts.open();
    socket = ws;
    ws.onopen = () => {
      if (!stopped) opts.onOpen(ws);
    };
    ws.onmessage = (ev) => {
      if (!stopped) opts.onMessage(ev.data);
    };
    ws.onerror = () => {
      // onclose follows an error; it decides about the reconnect.
    };
    ws.onclose = () => {
      if (socket === ws) socket = null;
      if (stopped) return;
      opts.onClose();
      if (timer === null) timer = opts.setTimer(connect, opts.reconnectMs);
    };
  };

  connect();

  return {
    get stopped() {
      return stopped;
    },
    stop(): void {
      if (stopped) return;
      stopped = true;
      if (timer !== null) opts.clearTimer(timer);
      timer = null;
      const ws = socket;
      socket = null;
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onclose = null;
        // A no-op, not null: closing a socket that is still connecting reports an error (an EventEmitter socket such
        // as the ws client throws on an 'error' with no listener).
        ws.onerror = () => {};
        ws.close();
      }
    },
  };
}
