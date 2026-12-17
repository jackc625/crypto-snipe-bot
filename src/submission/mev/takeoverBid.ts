// src/submission/mev/takeoverBid.ts
//
// Phase 27 plan 27-14 (AC-3): the one copy of the D-57 takeover bid that the Flashbots and
// passthrough strategies each defined inline with the same body. Each strategy passes its own
// logger, so the tx.takeover.below-bump line keeps the strategy's module label.

import type pino from 'pino';
import { replacementBid, type FeeBid } from './reconciliation.ts';
import type { TakeoverInput } from './types.ts';

/**
 * D-57: the takeover bid over the settling transaction (replacementBid in takeover mode, under the
 * anti-rug ceilings). Below the bump nothing is signed: it logs tx.takeover.below-bump on `log` and
 * throws.
 */
export function takeoverBidOrThrow(log: pino.Logger, tk: TakeoverInput, market: FeeBid, feeMarket: 'eip1559' | 'legacy'): FeeBid {
    const r = replacementBid(tk.previousBid, market, tk.ceilings, feeMarket, { takeover: true });
    if (r.kind === 'bid') return r.bid;
    const msg = `Anti-rug takeover NOT SENT at nonce ${tk.nonce}: the replacement bump needs ${r.field} at least ${r.neededWei} wei, above the anti-rug cap ${r.capWei} wei; nothing was signed`;
    log.error({ op: 'tx.takeover.below-bump', nonce: tk.nonce, field: r.field, neededWei: r.neededWei.toString(), capWei: r.capWei.toString() }, msg);
    throw new Error(msg);
}
