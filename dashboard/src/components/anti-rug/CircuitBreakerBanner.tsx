// dashboard/src/components/anti-rug/CircuitBreakerBanner.tsx
// Phase 19 / Plan 19-06 — CB-tripped alert banner (card idiom as of 20-10).
//
// Renders only when at least one chain is in `circuitBreakerTrips`. For
// multi-chain trips, renders one ChainBadge chip per tripped chain inside the
// single banner; clicking a chip opens the reset modal targeted at that
// specific chain. Banner has NO dismiss — only a successful reset hides the
// associated chain chip (per UI-SPEC §"CB-banner interaction").
//
// As of Phase 20 plan 20-10 (cosmetic alignment) this banner uses the dashboard
// card idiom — a contained card (bg-surface-light + border + rounded-lg + p-4)
// with a red left-border accent (border-loss border-l-4) and text-loss
// icon + heading — rather than the original full-bleed bg-loss slab. It remains
// an unmistakable red alert; visual parity with PauseBanner.tsx is maintained
// (both moved to the card idiom together in 20-10).
//
// References:
//   - .planning/phases/19-anti-rug-runtime-monitoring/19-UI-SPEC.md
//       §"Circuit Breaker banner" + §"CB-banner interaction"
//   - dashboard/src/pages/Overview.tsx:166-170 — loss-border banner precedent
//   - dashboard/src/components/PauseBanner.tsx — visual analog (card idiom)

import { AlertOctagon } from 'lucide-react';
import type { CbTrippedPayload } from '../../types/api';
import { ChainBadge } from '../ChainBadge';
import { breakerBody, breakerHeadline } from '../../lib/antiRugSurfaces';

interface CircuitBreakerBannerProps {
  /** Per-chain map of currently-tripped circuit breakers. */
  trips: Record<string, CbTrippedPayload>;
  /** Click handler when operator clicks a chain chip / CTA — opens reset modal targeted at this chain. */
  onResetClick: (chain: string) => void;
}

export function CircuitBreakerBanner({ trips, onResetClick }: CircuitBreakerBannerProps) {
  const trippedChains = Object.keys(trips);
  if (trippedChains.length === 0) return null;

  // For single-chain trip, headline includes chain + count; for multi, aggregate. Plan 24-28 Task 7 (AUD-DASH-017,
  // AUD-DASH-024): the headline and body come from dashboard/src/lib/antiRugSurfaces.ts (the trip's own window, as it
  // was when it tripped; "halted" throughout; "these chains" for several).
  const isSingle = trippedChains.length === 1;
  const firstChain = trippedChains[0];
  const single = isSingle && firstChain !== undefined ? trips[firstChain] : null;
  // Plan 24-19 Task 9 (AUD-ANTIRUG-010): a trip is persisted, so it can predate this run of the bot.
  const since = (trip: CbTrippedPayload | undefined): string | null =>
    trip && typeof trip.trippedAt === 'number' && Number.isFinite(trip.trippedAt) ? new Date(trip.trippedAt).toLocaleString() : null;

  return (
    <div className="mb-6 rounded-lg border border-l-4 border-loss bg-surface-light p-4">
      <div className="flex items-start gap-3">
        <AlertOctagon className="mt-0.5 h-5 w-5 shrink-0 text-loss" />
        <div className="flex-1">
          <h2 className="text-xl leading-[1.2] font-bold text-loss">{breakerHeadline(trips)}</h2>
          {isSingle && single && since(single) && (
            <p className="mt-1 text-sm text-loss">Tripped since {since(single)}. It stays tripped across restarts until you reset it.</p>
          )}
          <p className="mt-1 text-sm text-text-muted">{breakerBody(trippedChains.length)}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {trippedChains.map((chain) => (
              <button
                key={chain}
                type="button"
                onClick={() => {
                  onResetClick(chain);
                }}
                className="inline-flex items-center gap-2 rounded bg-surface-lighter px-2 py-1 transition-opacity hover:opacity-80"
              >
                <ChainBadge chain={chain} />
                {!isSingle && since(trips[chain]) && <span className="text-xs text-text-muted">since {since(trips[chain])}</span>}
                <span className="text-xs text-accent">Click to review and reset</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
