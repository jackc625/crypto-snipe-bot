import { errText, wsLog, type WsEntry, type WsOwnerState } from './wsCommon.ts';

/**
 * The reconnect backfill: each active backfill subscriber reads [from, head], where `from` is the start
 * of a window it still owes, else the last covered block + 1.
 *
 * Plan 24-24 Task 5 (AUD-TX-035, IN-17): a window that is not read (the subscriber's backfill threw, the
 * head read failed, or a new drop cut the loop short) is owed by that subscriber (WsEntry.owedFrom) and
 * read again on the next heartbeat (#retryOwed) and by the next reconnect backfill. Before, it was only
 * logged and the owner moved past it, so a launch mined during the outage was never seen.
 */
export async function reconnectBackfill(s: WsOwnerState, gen: number, lastLive: number | null): Promise<void> {
    const backfillers = s.entries.filter((e) => e.state === 'active' && typeof e.sub.backfill === 'function');
    if (backfillers.length === 0 || !s.readHead) return;
    const fromOf = (e: WsEntry): number | null => e.owedFrom ?? (lastLive === null ? null : lastLive + 1);
    if (backfillers.every((e) => fromOf(e) === null)) {
        wsLog.info({ chain: s.network, op: 'ws.backfill.no-last-live' }, 'No block was seen live before the drop; nothing to backfill');
        return;
    }
    s.reconnectBackfilling = true;
    try {
        let head: number;
        try {
            head = await s.readHead();
        } catch (err) {
            for (const e of backfillers) owe(s, e, fromOf(e), 'head-failed');
            wsLog.warn(
                { chain: s.network, err: errText(err), op: 'ws.backfill.head-failed' },
                'Reading the head for the reconnect backfill failed; the window is owed and read on the next heartbeat',
            );
            return;
        }
        for (const e of backfillers) {
            if (gen !== s.generation || s.destroyed) {
                // A new drop cut the loop short: this and every later subscriber owes its window.
                for (const rest of backfillers.slice(backfillers.indexOf(e))) {
                    if (rest.state === 'active') owe(s, rest, fromOf(rest), 'cut-short');
                }
                return;
            }
            if (e.state !== 'active') continue;
            const from = fromOf(e);
            if (from === null || from > head) continue;
            try {
                if (!e.sub.backfill) throw new Error('the subscriber has no backfill');
                await e.sub.backfill(from, head);
                backfillDone(e, from, head);
            } catch (err) {
                wsLog.error(
                    { chain: s.network, subscriber: e.sub.name, fromBlock: from, toBlock: head, err: errText(err), op: 'ws.backfill.failed' },
                    'A subscriber backfill after the reconnect failed; the window is owed and read on the next heartbeat',
                );
                owe(s, e, from, 'failed');
            }
        }
        // Plan 24-24 Task 3 (AUD-ANTIRUG-032, WR-19): the HTTP head is recorded apart; lastLiveBlock holds only
        // blocks a socket delivered (before, it was set to this head, which no socket had delivered).
        if (s.backfilledThrough === null || s.backfilledThrough < head) s.backfilledThrough = head;
    } finally {
        s.reconnectBackfilling = false;
    }
}

/** Plan 24-24 Task 5 (AUD-TX-035): `entry` owes the window from `from` (kept at the earliest owed block). */
function owe(s: WsOwnerState, entry: WsEntry, from: number | null, why: 'failed' | 'head-failed' | 'cut-short' | 'retry-failed'): void {
    if (from === null) return;
    entry.owedFrom = entry.owedFrom === null ? from : Math.min(entry.owedFrom, from);
    wsLog.warn(
        { chain: s.network, subscriber: entry.sub.name, owedFrom: entry.owedFrom, why, op: 'ws.backfill.owed' },
        'A subscriber backfill window is owed; it is read again on the next heartbeat',
    );
}

function backfillDone(entry: WsEntry, from: number, head: number): void {
    if (entry.owedFrom !== null && entry.owedFrom >= from) entry.owedFrom = null;
    if (entry.backfilledThrough === null || entry.backfilledThrough < head) entry.backfilledThrough = head;
}

/**
 * Plan 24-24 Task 5 (AUD-TX-035, IN-17): on a heartbeat of generation `gen`, read every owed window
 * again, [owedFrom, HTTP head], one subscriber after the other. A failure keeps it owed for the next
 * heartbeat. A retry whose generation was replaced while it ran leaves the owed state to the new
 * connection's reconnect backfill. Never throws (it runs from a timer).
 */
export async function retryOwed(s: WsOwnerState, gen: number): Promise<void> {
    if (s.reconnectBackfilling || s.retryingOwed || !s.readHead) return;
    const owed = s.entries.filter((e) => e.state === 'active' && e.sub.backfill && e.owedFrom !== null);
    if (owed.length === 0) return;
    s.retryingOwed = true;
    try {
        let head: number;
        try {
            head = await s.readHead();
        } catch (err) {
            wsLog.warn(
                { chain: s.network, err: errText(err), op: 'ws.backfill.retry-head-failed' },
                'Reading the head for an owed backfill window failed; retried on the next heartbeat',
            );
            return;
        }
        for (const e of owed) {
            if (gen !== s.generation || s.destroyed) return;
            const from = e.owedFrom;
            if (e.state !== 'active' || from === null || from > head) continue;
            try {
                if (!e.sub.backfill) throw new Error('the subscriber has no backfill');
                await e.sub.backfill(from, head);
                if (gen !== s.generation) return;
                backfillDone(e, from, head);
                wsLog.info(
                    { chain: s.network, subscriber: e.sub.name, fromBlock: from, toBlock: head, op: 'ws.backfill.retried' },
                    'An owed subscriber backfill window was read',
                );
            } catch (err) {
                if (gen !== s.generation) return;
                wsLog.error(
                    { chain: s.network, subscriber: e.sub.name, fromBlock: from, toBlock: head, err: errText(err), op: 'ws.backfill.retry-failed' },
                    'Reading an owed subscriber backfill window failed; retried on the next heartbeat',
                );
                owe(s, e, from, 'retry-failed');
            }
        }
    } catch (err) {
        wsLog.error({ chain: s.network, err: errText(err), op: 'ws.backfill.retry-error' }, 'The owed backfill retry threw (caught)');
    } finally {
        s.retryingOwed = false;
    }
}
