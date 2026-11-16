// src/anti-rug/health.ts
// Phase 24 plan 24-07 (AUD-ANTIRUG-008, OD-52, D-44): the per-chain anti-rug protection state the
// dashboard is shown (GET /health's `antiRug` field and the chain_ws_health_change broadcast).
//
// "connected" means protected: the chain WebSocket owner's current provider holds a live rug-log
// subscription covering every registered position, or (no WebSocket URL) the HTTP fallback has
// completed a poll. The anti-rug detector registers one state source per chain when it arms the
// chain (src/anti-rug/detector.ts startChainAntiRugListener); this module only holds the sources,
// so the health route reads the state without loading the detector. A chain with no source (anti-rug
// not armed yet) reads 'starting', never 'connected'.

/**
 * connected           protected: a live rug-log subscription for every position, or a completed
 *                     HTTP fallback poll.
 * armed-no-positions  the chain's anti-rug lifecycle is armed and holds no position to watch.
 * reconnecting        the WebSocket is down and the owner is reconnecting.
 * disconnected        down for more than 60 s (the "[WS DISCONNECTED >60s]" tier).
 * unprotected         connected, but no live rug-log subscription covers the held positions.
 * starting            not armed yet (or the HTTP fallback has not completed its first poll).
 */
export type AntiRugHealthState = 'connected' | 'armed-no-positions' | 'reconnecting' | 'disconnected' | 'unprotected' | 'starting';

const sources = new Map<string, () => Promise<AntiRugHealthState>>();

/** The detector's state source for `chain` (replaces an earlier one). */
export function setAntiRugHealthSource(chain: string, source: () => Promise<AntiRugHealthState>): void {
    sources.set(chain, source);
}

/** The anti-rug protection state of `chain`; a source that fails reads 'unprotected', never 'connected'. */
export async function readAntiRugHealth(chain: string): Promise<AntiRugHealthState> {
    const source = sources.get(chain);
    if (!source) return 'starting';
    try {
        return await source();
    } catch {
        return 'unprotected';
    }
}
