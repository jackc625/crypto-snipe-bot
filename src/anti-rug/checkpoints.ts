import { upsertChainState, getChainState } from '../infra/db/index.ts';
import { pendingEscapes, rugEvents } from './registry.ts';
import { pendingV3Burn, pendingGates } from './eventState.ts';

// ---------------------------------------------------------------------------
// Phase 24 plan 24-19 Task 4 (AUD-ANTIRUG-005, OD-48, D-41): the processed checkpoint
// ---------------------------------------------------------------------------

/**
 * Two block markers, never one. The chain WebSocket owner's last live block (`lastLiveBlock`, the
 * OBSERVED head of the socket's newHeads stream, in memory, 24-07) only bounds a range.
 * `chain_state.last_seen_block` is the PROCESSED checkpoint: block B is written only when (a) every
 * matched log of every block up to B has been fully evaluated (no live evaluation of a block at or
 * below B still running, no rug event of such a block still open, no V3 Burn of one still waiting
 * for its Collect, and, plan 24-24 Task 3, no confirm gate or escape of such a block still pending)
 * and (b) no backfill range starting at or below B is pending or has failed.
 *
 * On the WebSocket path the live stream advances it on each healthy heartbeat (every 30 s) to the
 * last live block - 1 (one block of margin: a block's logs are complete once the next head came over
 * the same socket), held below anything still being evaluated. A disconnect opens a gap: from then
 * until a backfill has read the whole gap, live blocks are evaluated as they come but held above the
 * checkpoint. The backfill reads [checkpoint + 1, head] in chunks of backfillCapBlocks and advances
 * the checkpoint chunk by chunk as each chunk is fully evaluated; a backfill that fails leaves the
 * checkpoint at its last fully evaluated chunk, alerts once, and is retried on the next heartbeat,
 * the next reconnect and the next registration. One backfill runs per chain at a time.
 *
 * Before, only the backfill wrote the block (live dispatches never moved it, so every registration
 * replayed windows already handled live and a long healthy session pushed any reconnect over
 * maxBackfillBlocks), and a failed backfill was never retried.
 */
export interface CheckpointState {
    /**
     * A gap is open: a disconnect, or a backfill that has not yet read the whole gap. Plan 24-24 Task 3
     * (AUD-ANTIRUG-034, WR-21): open from the state's creation, so the first completed backfill is what
     * opens the live advance (before, it started closed and a heartbeat that came before the first
     * backfill wrote the last live block - 1 over the stored checkpoint, skipping the whole downtime).
     */
    gap: boolean;
    /** The last backfill failed (retried on the next heartbeat, reconnect or registration). */
    failed: boolean;
    /** The "[ANTI-RUG BACKFILL FAILED]" alert of the current failure streak was sent. */
    alertedFailure: boolean;
    /** The backfill running now (one per chain), with a request for one more run after it. */
    running: Promise<void> | null;
    again: boolean;
    /** Live evaluations in flight, per block number. */
    inFlight: Map<number, number>;
    /**
     * Plan 24-24 Task 1 (AUD-ANTIRUG-028, CR-10): the stored checkpoint this process found before its
     * first write (null: the chain had no row); undefined until read.
     */
    bootCheckpoint: number | null | undefined;
    /**
     * The restart resume's start point (the boot checkpoint, set by startChainAntiRugListener with
     * resume): the next backfill reads from the lower of it and the stored checkpoint, and clears it
     * once that read completed. null when no resume read is owed.
     */
    resumeFrom: number | null;
    /**
     * Plan 24-24 Task 3 (AUD-ANTIRUG-032, WR-19): a new acknowledged rug-log subscription owes one backfill
     * that proves the blocks before it went live were read, before the live stream may advance again. The
     * backfill must start after the acknowledgement, read from COVERAGE_OVERLAP_BLOCKS below the checkpoint,
     * and reach `mustReach`: the newest block the subscription's own connection had delivered (null until
     * that connection delivers one: after a reconnect, the last live block is the old connection's).
     */
    proof: { seq: number; mustReach: number | null } | null;
    proofSeq: number;
}

/** Plan 24-24 Task 3 (AUD-ANTIRUG-032, WR-19): the blocks a coverage-proving backfill re-reads below the checkpoint. */
export const COVERAGE_OVERLAP_BLOCKS = 3;

export const checkpoints = new Map<string, CheckpointState>();

export function checkpointFor(chainName: string): CheckpointState {
    let cp = checkpoints.get(chainName);
    if (!cp) {
        cp = {
            gap: true,
            failed: false,
            alertedFailure: false,
            running: null,
            again: false,
            inFlight: new Map(),
            bootCheckpoint: undefined,
            resumeFrom: null,
            proof: null,
            proofSeq: 0,
        };
        checkpoints.set(chainName, cp);
    }
    return cp;
}

/** The persisted processed checkpoint, or null before the chain has a chain_state row. */
export function persistedCheckpoint(chainName: string): number | null {
    const row = getChainState.get(chainName) as { last_seen_block: number } | undefined;
    return row ? row.last_seen_block : null;
}

/** Record the stored checkpoint read before this process's first write of it (once per chain). */
export function noteBootCheckpoint(chainName: string, stored: number | null): void {
    const cp = checkpointFor(chainName);
    if (cp.bootCheckpoint === undefined) cp.bootCheckpoint = stored;
}

export function writeCheckpoint(chainName: string, block: number): void {
    upsertChainState.run(chainName, block, Math.floor(Date.now() / 1000));
}

/** The highest block whose matched logs are all fully evaluated, at most `bound`. */
export function fullyEvaluatedThrough(chainName: string, bound: number): number {
    let through = bound;
    const cp = checkpointFor(chainName);
    for (const block of cp.inFlight.keys()) through = Math.min(through, block - 1);
    for (const perPosition of rugEvents.get(chainName)?.values() ?? []) {
        for (const ev of perPosition.values()) if (ev.status === 'open') through = Math.min(through, ev.blockNumber - 1);
    }
    for (const p of pendingV3Burn.values()) if (p.position.chain === chainName) through = Math.min(through, p.firstBurnBlockNumber - 1);
    // Plan 24-24 Task 3 (AUD-ANTIRUG-033, WR-20): a claimed event's armed confirm gate and its pending
    // escape hold it too (both live only in memory; see pendingGates).
    for (const block of pendingGates.get(chainName)?.values() ?? []) through = Math.min(through, block - 1);
    for (const p of pendingEscapes.get(chainName)?.values() ?? []) if (p.eventBlock !== undefined) through = Math.min(through, p.eventBlock - 1);
    return through;
}

/** A live evaluation of a log of `block` starts (true) or ends (false). */
export function markInFlight(chainName: string, block: number, starting: boolean): void {
    const inFlight = checkpointFor(chainName).inFlight;
    const n = (inFlight.get(block) ?? 0) + (starting ? 1 : -1);
    if (n > 0) inFlight.set(block, n);
    else inFlight.delete(block);
}
