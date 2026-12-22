// dashboard/src/lib/antiRugSurfaces.ts
// Plan 24-28 Task 7 (D-44): what the anti-rug surfaces of the Overview say, as pure functions so a test can drive them
// without a renderer (test/unit/dashboard/pauseBanner.test.ts:5-13).
//   - antiRugView / monitorStatusSentence (AUD-DASH-016, WR-49): the Anti-Rug Monitor tile's indicator and its
//     sentence, from the chain's anti-rug state as the bot broadcasts it (chain_ws_health_change). "Active" is said
//     only for 'connected'; with no state received yet the tile says so.
//   - breakerHeadline / breakerBody (AUD-DASH-017, WR-50; AUD-DASH-024, IN-48): the circuit-breaker banner. The
//     count is the trip's own, within the trip's own window, as it was when the breaker tripped (a trip is persisted
//     across restarts); the body says "halted", the headline's word, and "these chains" for several. A trip halts
//     anti-rug exits (src/anti-rug/exitTrigger.ts gate 2) until the operator's reset.
//   - haltedBadgeTooltip (AUD-DASH-028): the position table's halted anti-rug badge tooltip, in the banner's words
//     (the exits are halted; detection keeps running).
//   - antiRugTileChains (AUD-DASH-024, IN-48): the chains the Overview shows an Anti-Rug Monitor tile and a dry-run
//     panel for: every enabled chain (GET /api/chains), then any other chain the page has heard of.
// Type imports only.

import type { CbTrippedPayload, ChainWsHealthChange } from '../types/api.ts';

export type AntiRugIndicatorState = 'connected' | 'reconnecting' | 'disconnected';
export type AntiRugView = { kind: 'armed' } | { kind: 'indicator'; state: AntiRugIndicatorState };

/**
 * Phase 24 plan 24-07 (AUD-ANTIRUG-008, OD-52, D-44): connected (protected: a live rug-log subscription for the held
 * positions, or a completed HTTP fallback poll), armed with no positions, and not connected (reconnecting or starting
 * in yellow; disconnected, or connected without a live subscription for the held positions, in red).
 */
export function antiRugView(state: ChainWsHealthChange['state']): AntiRugView {
  if (state === 'armed-no-positions') return { kind: 'armed' };
  if (state === 'connected') return { kind: 'indicator', state: 'connected' };
  if (state === 'reconnecting' || state === 'starting') return { kind: 'indicator', state: 'reconnecting' };
  return { kind: 'indicator', state: 'disconnected' };
}

/** The tile's sentence on the chain's protection, from its last reported anti-rug state (undefined: none yet). */
export function monitorStatusSentence(chain: string, wsHealth: Pick<ChainWsHealthChange, 'state'> | undefined): string {
  const upper = chain.toUpperCase();
  if (!wsHealth) return `Anti-rug status on ${upper} has not been received yet.`;
  const view = antiRugView(wsHealth.state);
  if (view.kind === 'armed') return `Anti-rug is armed on ${upper}, with no open position to watch.`;
  if (view.state === 'connected') return `Anti-rug monitoring is active on ${upper}.`;
  if (view.state === 'reconnecting') return `Anti-rug is reconnecting on ${upper}.`;
  return `Anti-rug is NOT protecting positions on ${upper}.`;
}

/** The banner headline for these tripped chains; null when none is tripped. */
export function breakerHeadline(trips: Record<string, Pick<CbTrippedPayload, 'triggerCount' | 'windowHours'>>): string | null {
  const entries = Object.entries(trips);
  const first = entries[0];
  if (first === undefined) return null;
  if (entries.length > 1) return `ANTI-RUG HALTED ON ${entries.length} CHAINS`;
  const [chain, trip] = first;
  return `ANTI-RUG HALTED ON ${chain.toUpperCase()} — ${trip.triggerCount} triggers within ${trip.windowHours} h when it tripped`;
}

/** The banner body for this many tripped chains. */
export function breakerBody(trippedCount: number): string {
  const where = trippedCount > 1 ? 'these chains' : 'this chain';
  return `Anti-rug exits are halted on ${where}: a confirmed rug signal will not sell a position until you review the triggers and reset the breaker.`;
}

/** The position table's halted anti-rug badge tooltip for this chain: what a trip stops, in breakerBody's words. */
export function haltedBadgeTooltip(chain: string): string {
  return `Circuit breaker tripped on ${chain.toUpperCase()}. Anti-rug exits are halted until you review the triggers and reset the breaker.`;
}

/**
 * The chains the Overview shows anti-rug surfaces for: the enabled chains in GET /api/chains order, then any other
 * chain seen in the positions, the anti-rug events or the anti-rug states (lower case, each once). Empty before
 * anything is known.
 */
export function antiRugTileChains(
  enabled: ReadonlyArray<{ name: string }>,
  positions: ReadonlyArray<{ chain: string }>,
  antiRugEvents: Record<string, unknown>,
  chainWsHealth: Record<string, unknown>,
): string[] {
  const out: string[] = [];
  const add = (c: string): void => {
    const name = c.toLowerCase();
    if (name !== '' && !out.includes(name)) out.push(name);
  };
  enabled.forEach((c) => {
    add(c.name);
  });
  positions.forEach((p) => {
    add(p.chain);
  });
  Object.keys(antiRugEvents).forEach(add);
  Object.keys(chainWsHealth).forEach(add);
  return out;
}
