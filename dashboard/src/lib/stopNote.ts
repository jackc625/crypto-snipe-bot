// dashboard/src/lib/stopNote.ts
// Phase 24 plan 24-28 Task 6 (AUD-DASH-013, 24-REVIEW.md WR-42; D-44, D-46): the note a stopped chain's card shows on
// Chain Controls, as a pure module (no React, no DOM, no imports) so it has evidence without a renderer
// (test/realpath/triage/AUD-DASH-013.test.ts).
//
// A stopped chain buys nothing; anti-rug and the exit engine keep watching what it holds. The note claims that
// protection only while the chain's anti-rug state, as the bot last reported it (chain_ws_health_change), is
// 'connected' (a live rug-log subscription for the held positions, D-44). Before the positions have loaded it shows
// no count; one position reads "1 held position".

export interface NotePosition {
  chain: string;
}

/** The chain's anti-rug state as the dashboard last received it (absent: not reported to this page yet). */
export interface NoteHealth {
  state: string;
}

export function stopNote(
  chainName: string,
  positions: readonly NotePosition[],
  positionsLoaded: boolean,
  chainWsHealth: Readonly<Record<string, NoteHealth | undefined>>,
): string {
  if (!positionsLoaded) return 'Stopped: no new buys.';
  const n = positions.filter((p) => p.chain === chainName).length;
  if (n === 0) return 'Stopped: no new buys. No positions held on this chain.';
  const noun = n === 1 ? 'position' : 'positions';
  const state = chainWsHealth[chainName]?.state;
  if (state === 'connected') return `Stopped: no new buys. Anti-rug still protects ${n} held ${noun}.`;
  return `Stopped: no new buys. ${n} held ${noun}; anti-rug is ${state ?? 'not reported yet'} on this chain: check the Anti-Rug Monitor.`;
}
