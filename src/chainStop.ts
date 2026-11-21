// src/chainStop.ts
// Phase 24 plan 24-18 Task 2 (AUD-BUY-011, OD-29, D-46): the dashboard's per-chain Stop, one state
// every buy entry point reads.
//
// The dashboard Stop route (src/api/routes/chains.ts) marks a chain stopped here and Start clears it.
// While a chain is stopped nothing buys on it: the WebSocket factory handlers and the HTTP pollers'
// dispatches reach the buy handlers' D-13 claim step (src/bot.ts claimBuy), which refuses with
// op 'buy.skip.chain-stopped'; the Telegram routing (src/telegramListener.ts) does not route an alpha
// drop to the chain; and both buy handlers re-check the flag inside the wallet's nonce lock right
// before the intent row and the first signature (src/bot.ts submitBuyTx), so a buy that was waiting
// for the lock when Stop was pressed is dropped there (op 'buy.skip.chain-stopped-at-sign').
//
// Stop also stops the chain's HTTP pollers (a chain without a WebSocket URL): each poller registers a
// handle here keyed chain:dex, and markChainStopped calls its stop(). Start finds the same handle
// and starts it again, so a second Start never adds a second poller. Anti-rug and the exit monitors
// are not touched by any of this (D-14, D-39).

import { EPOCH } from './guards/epoch';
import { registerSingleton } from './guards/singleton';

registerSingleton('chainStop', __filename, EPOCH);

/**
 * Chain names (ChainConfig.name) stopped from the dashboard. Owned by this module: the Stop and Start
 * routes change it through markChainStopped / markChainStarted, every buy entry point reads it through
 * isChainStopped, and the status route reads it to show "stopped".
 */
const stopped = new Set<string>();

/**
 * An HTTP poller's handle (src/bot.ts): start() starts its interval (idempotent: a running or starting
 * poller is left as it is), stop() clears it (synchronous).
 */
export interface ChainPollerHandle {
    start(): Promise<void>;
    stop(): void;
}

const pollers = new Map<string, { chain: string; handle: ChainPollerHandle }>();

function pollerKey(chain: string, dex: string): string {
    return `${chain}:${dex}`;
}

/** True while the chain is stopped from the dashboard. */
export function isChainStopped(chain: string): boolean {
    return stopped.has(chain);
}

/** The chains stopped now (a copy). */
export function stoppedChainNames(): string[] {
    return [...stopped];
}

/**
 * Mark the chain stopped and stop its HTTP pollers, in one synchronous step. Returns false (and
 * changes nothing) when it was already stopped.
 */
export function markChainStopped(chain: string): boolean {
    if (stopped.has(chain)) return false;
    stopped.add(chain);
    for (const p of pollers.values()) if (p.chain === chain) p.handle.stop();
    return true;
}

/**
 * Plan 24-25 Task 2 (AUD-BUY-045, CR-04, D-63): stop every registered HTTP poller on every chain, in one
 * synchronous step, without marking any chain stopped. The shutdown cleanup (src/bot.ts
 * runShutdownCleanup) calls it before it waits for drains, so no launch is seen once a shutdown began.
 */
export function stopAllChainPollers(): void {
    for (const p of pollers.values()) p.handle.stop();
}

/** Clear the chain's stopped mark. Returns false when it was not stopped. */
export function markChainStarted(chain: string): boolean {
    return stopped.delete(chain);
}

/** The registered HTTP poller of chain:dex, or undefined. */
export function chainPoller(chain: string, dex: string): ChainPollerHandle | undefined {
    return pollers.get(pollerKey(chain, dex))?.handle;
}

/** Tests only: forget every stopped mark and poller handle (a test file's cases share this module). */
export function _resetChainStopForTesting(): void {
    stopped.clear();
    pollers.clear();
}

/** Register the HTTP poller of chain:dex (one per chain:dex; a second registration throws). */
export function registerChainPoller(chain: string, dex: string, handle: ChainPollerHandle): void {
    const key = pollerKey(chain, dex);
    if (pollers.has(key)) throw new Error(`registerChainPoller: ${key} already has a poller`);
    pollers.set(key, { chain, handle });
}
