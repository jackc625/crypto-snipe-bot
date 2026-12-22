// dashboard/src/lib/restHydration.ts
// Phase 24 plan 24-28 Task 5 (AUD-DASH-026, 24-REVIEW.md IN-50): which is newer, a REST snapshot or a push, as a pure
// module (no React, no DOM, no imports) so the rule has evidence without a renderer
// (test/realpath/triage/AUD-DASH-026.test.ts).
//
// At every connect the dashboard reads its state over REST (positions, chains, the pause, the breaker trips) while
// the socket already delivers pushes. A snapshot requested before a push for the same state and answered after it is
// older than that push and must not replace it. Each push is stamped with its place in the order things were
// received (a counter, so two events in the same millisecond still have an order); a snapshot is stamped when it is
// requested, and it is applied only where no push for that state arrived since.
//
// Keys: 'positions', 'chains' and 'pause' are whole states (a push replaces all of it). The breaker trips are per
// chain (cb_tripped and cb_reset each name one chain), so their key is tripKey(chain) and a snapshot is merged chain by
// chain (mergeTrips): a chain pushed since the request keeps its pushed value, every other chain takes the snapshot's.

export interface HydrationClock {
  /** The last stamp handed out. */
  seq: number;
  /** The stamp of the last push received for each key. */
  lastPush: Record<string, number>;
}

export function newHydrationClock(): HydrationClock {
  return { seq: 0, lastPush: {} };
}

/** The key of one chain's breaker trip. */
export function tripKey(chain: string): string {
  return `circuitBreaker:${chain}`;
}

/** A push for `key` was received now. */
export function pushReceived(clock: HydrationClock, key: string): void {
  clock.seq += 1;
  clock.lastPush[key] = clock.seq;
}

/** A REST snapshot is requested now; returns its stamp. */
export function snapshotRequested(clock: HydrationClock): number {
  clock.seq += 1;
  return clock.seq;
}

/** True when the snapshot stamped `requestedAt` is still the newest word on `key` (no push for it arrived since). */
export function snapshotIsCurrent(clock: HydrationClock, key: string, requestedAt: number): boolean {
  return (clock.lastPush[key] ?? 0) < requestedAt;
}

/**
 * The breaker trips after a snapshot stamped `requestedAt`: for each chain in either, the snapshot's entry (or its
 * absence) unless a push for that chain arrived since the request, in which case the shown entry is kept.
 */
export function mergeTrips<T extends object>(
  clock: HydrationClock,
  shown: Record<string, T>,
  snapshot: Record<string, T>,
  requestedAt: number,
): Record<string, T> {
  const out: Record<string, T> = {};
  for (const chain of new Set([...Object.keys(shown), ...Object.keys(snapshot)])) {
    const source = snapshotIsCurrent(clock, tripKey(chain), requestedAt) ? snapshot : shown;
    // Plan 28-12 (QUAL-07): a trip is an object, so an own entry is never undefined; an absent one is not copied.
    const trip = Object.prototype.hasOwnProperty.call(source, chain) ? source[chain] : undefined;
    if (trip !== undefined) out[chain] = trip;
  }
  return out;
}
