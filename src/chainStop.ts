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
//
// Plan 24-28 Task 4 (AUD-API-028, 24-REVIEW.md IN-39, D-259): each Stop is saved in the database (the chain_stop
// table, schema version 18) and survives a crash or restart until Start: Stop writes the chain's row, Start deletes
// it, and the first read of the stopped set in a process loads every saved row (logged, op chain.stop.restored).
// Was: in memory only, so a restart silently resumed buying on a chain the operator had stopped. Fail closed: while
// the saved stops cannot be read, isChainStopped throws that read's error (op chain.stop.read-failed; the read is
// retried at the next check), so every caller fails as on any other failed database read there: a buy handler
// rejects (contained at its dispatch, AUD-BUY-005), a deliberate buy is refused, an HTTP poll tick is skipped; a Stop
// still stops the chain in this process (its row is written when the database allows, else it says so); a Start whose
// saved stop cannot be read or deleted is refused (the chain stays stopped, in memory and on disk).

import { EPOCH } from './guards/epoch';
import { registerSingleton } from './guards/singleton';
import { deleteChainStop, insertChainStop, listChainStops } from './utils/db';
import { logger } from './utils/logger';

registerSingleton('chainStop', __filename, EPOCH);

const log = logger.child({ module: 'chainStop' });

/**
 * Chain names (ChainConfig.name) stopped from the dashboard. Owned by this module: the Stop and Start
 * routes change it through markChainStopped / markChainStarted, every buy entry point reads it through
 * isChainStopped, and the status route reads it to show "stopped". Seeded from the saved stops on first read.
 */
const stopped = new Set<string>();

/** True once the saved stops were loaded into `stopped` in this process. */
let seeded = false;

/** Load the saved stops into the set once per process; throws the read's error while they cannot be read. */
function ensureSeeded(): void {
    if (seeded) return;
    let rows: Array<{ chain: string; stopped_at: number }>;
    try {
        rows = listChainStops.all() as Array<{ chain: string; stopped_at: number }>;
    } catch (err) {
        log.error({ err, op: 'chain.stop.read-failed' }, 'The saved chain stops could not be read: no chain can be told running until they can be');
        throw err;
    }
    for (const r of rows) stopped.add(r.chain);
    seeded = true;
    if (rows.length > 0) {
        log.warn(
            { op: 'chain.stop.restored', chains: rows.map((r) => ({ chain: r.chain, stoppedAt: r.stopped_at })) },
            'Chains stopped from the dashboard before this start stay stopped: nothing buys on them until Start',
        );
    }
}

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

/** True while the chain is stopped from the dashboard. Throws while the saved stops cannot be read (fail closed). */
export function isChainStopped(chain: string): boolean {
    ensureSeeded();
    return stopped.has(chain);
}

/** The chains stopped now (a copy). */
export function stoppedChainNames(): string[] {
    ensureSeeded();
    return [...stopped];
}

/** What a Stop did: whether it changed anything, and whether the stop was saved (it survives a restart). */
export interface ChainStopResult {
    /** False when the chain was already stopped (nothing changed). */
    changed: boolean;
    /** True when the stop is saved; false with `error` when its row could not be written (stopped in this process only). */
    saved: boolean;
    error?: string;
}

/**
 * Mark the chain stopped and stop its HTTP pollers, in one synchronous step, then save the stop (its chain_stop
 * row). Changes nothing when it was already stopped. A row that cannot be written leaves the chain stopped in this
 * process (the safe direction) and is reported in the result.
 */
export function markChainStopped(chain: string): ChainStopResult {
    try {
        ensureSeeded();
    } catch {
        // The saved stops cannot be read: the chain is stopped in this process all the same (the safe direction); its
        // row is written below if the database takes it.
    }
    if (stopped.has(chain)) return { changed: false, saved: true };
    stopped.add(chain);
    for (const p of pollers.values()) if (p.chain === chain) p.handle.stop();
    try {
        insertChainStop.run(chain, Date.now());
        return { changed: true, saved: true };
    } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        log.error({ err, chain, op: 'chain.stop.save-failed' }, 'Chain stopped, but the stop could not be saved: a restart would start it again');
        return { changed: true, saved: false, error };
    }
}

/**
 * Plan 24-25 Task 2 (AUD-BUY-045, CR-04, D-63): stop every registered HTTP poller on every chain, in one
 * synchronous step, without marking any chain stopped. The shutdown cleanup (src/bot.ts
 * runShutdownCleanup) calls it before it waits for drains, so no launch is seen once a shutdown began.
 */
export function stopAllChainPollers(): void {
    for (const p of pollers.values()) p.handle.stop();
}

/** What a Start did: whether it cleared the stop, and why not when it could not. */
export interface ChainStartResult {
    /** False when the chain was not stopped, or when its saved stop could not be deleted (`error`). */
    changed: boolean;
    error?: string;
}

/**
 * Clear the chain's stopped mark: its saved stop is deleted first, and only then the mark in memory, so a Start
 * whose row cannot be deleted changes nothing (the chain stays stopped, here and after a restart).
 */
export function markChainStarted(chain: string): ChainStartResult {
    try {
        ensureSeeded();
    } catch (err) {
        return { changed: false, error: `the saved stops could not be read: ${err instanceof Error ? err.message : String(err)}` };
    }
    if (!stopped.has(chain)) return { changed: false };
    try {
        deleteChainStop.run(chain);
    } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        log.error({ err, chain, op: 'chain.start.save-failed' }, 'Start refused: the saved stop could not be deleted, so the chain stays stopped');
        return { changed: false, error };
    }
    stopped.delete(chain);
    return { changed: true };
}

/** The registered HTTP poller of chain:dex, or undefined. */
export function chainPoller(chain: string, dex: string): ChainPollerHandle | undefined {
    return pollers.get(pollerKey(chain, dex))?.handle;
}

/**
 * Tests only: forget every stopped mark and poller handle (a test file's cases share this module), and delete the
 * saved stops of the test database, so the next case starts with no chain stopped.
 */
export function _resetChainStopForTesting(): void {
    stopped.clear();
    pollers.clear();
    seeded = false;
    try {
        for (const r of listChainStops.all() as Array<{ chain: string }>) deleteChainStop.run(r.chain);
    } catch {
        // A database the test mocked or closed holds nothing to forget.
    }
}

/** Register the HTTP poller of chain:dex (one per chain:dex; a second registration throws). */
export function registerChainPoller(chain: string, dex: string, handle: ChainPollerHandle): void {
    const key = pollerKey(chain, dex);
    if (pollers.has(key)) throw new Error(`registerChainPoller: ${key} already has a poller`);
    pollers.set(key, { chain, handle });
}
