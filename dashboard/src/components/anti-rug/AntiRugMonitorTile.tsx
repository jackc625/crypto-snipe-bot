// dashboard/src/components/anti-rug/AntiRugMonitorTile.tsx
// Phase 19 / Plan 19-06 — Per-chain anti-rug stats + last-10-events tile.
//
// Surfaces:
//   - Dry-run events today  (stat number via StatCard pattern)
//   - Suppressed today      (stat number via StatCard pattern)
//   - Last 10 events        (scrollable list via EventFeed row layout)
//   - Empty state           (verbatim UI-SPEC body copy when no events)
//
// References:
//   - .planning/phases/19-anti-rug-runtime-monitoring/19-UI-SPEC.md
//       §"Anti-Rug Monitor tile" (verbatim copy + stat labels + row format)
//   - dashboard/src/components/StatCard.tsx — 28px stat-number pattern
//   - dashboard/src/components/EventFeed.tsx — last-N list pattern + severityColor
//   - dashboard/src/components/ChainBadge.tsx — per-chain badge primitive

import type { AntiRugEvent, ChainWsHealthChange } from '../../types/api';
import { ChainBadge } from '../ChainBadge';
import { WsHealthIndicator } from './WsHealthIndicator';
import { formatAddress, formatTimeAgo } from '../../utils/formatters';
import { antiRugView, monitorStatusSentence } from '../../lib/antiRugSurfaces';

interface AntiRugMonitorTileProps {
  chain: string;
  events: AntiRugEvent[];
  onEventClick?: (evt: AntiRugEvent) => void;
  wsHealth?: ChainWsHealthChange;
}

// The indicator and the protection sentence: dashboard/src/lib/antiRugSurfaces.ts (plan 24-07 D-44; plan 24-28
// AUD-DASH-016: the empty state says "active" only when anti-rug is connected).
export function AntiRugMonitorTile({ chain, events, onEventClick, wsHealth }: AntiRugMonitorTileProps) {
  const view = wsHealth ? antiRugView(wsHealth.state) : null;
  // Per-chain stats — events from today on this chain only.
  const startOfTodayMs = (() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  })();
  const todays = events.filter((e) => e.chain === chain && e.timestamp >= startOfTodayMs);
  const dryRunCount = todays.filter((e) => e.kind === 'trigger' && e.outcome === 'dry-run-would-have-sold').length;
  const suppressedCount = todays.filter((e) => e.kind === 'allowlist-suppression').length;
  const lastTen = events.filter((e) => e.chain === chain).slice(0, 10);

  return (
    <div className="rounded-lg border border-border bg-surface-light p-4">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-xl leading-[1.2] font-bold">Anti-Rug Monitor</h3>
        <div className="flex items-center gap-2">
          {wsHealth && view?.kind === 'armed' && (
            <span className="text-xs text-text-muted" title={`Anti-rug is armed on ${chain.toUpperCase()} and has no open position to watch.`}>
              Armed, no positions
            </span>
          )}
          {wsHealth && view?.kind === 'indicator' && (
            <WsHealthIndicator chain={chain} state={view.state} lastPongTs={wsHealth.lastPongTs} disconnectedDurationSec={wsHealth.disconnectedDurationSec} />
          )}
          <ChainBadge chain={chain} />
        </div>
      </div>

      {/* Per-chain stat row — uses StatCard 28px pattern inline */}
      <div className="mb-4 grid grid-cols-2 gap-4">
        <div className="rounded-lg bg-surface p-3">
          <p className="text-xs leading-[1.4] text-text-muted">Dry-run events today</p>
          <p className="mt-1 text-[28px] leading-[1.1] font-bold text-text">{dryRunCount}</p>
        </div>
        <div className="rounded-lg bg-surface p-3">
          <p className="text-xs leading-[1.4] text-text-muted">Suppressed today</p>
          <p className="mt-1 text-[28px] leading-[1.1] font-bold text-text">{suppressedCount}</p>
        </div>
      </div>

      {/* Last 10 events */}
      <h4 className="mb-2 text-xs font-bold text-text-muted">Last 10 events</h4>
      {lastTen.length === 0 ? (
        <div className="py-4 text-sm text-text-muted">
          <p className="mb-1 font-bold">No anti-rug events yet</p>
          <p>{monitorStatusSentence(chain, wsHealth)} Confirmed rug signals and allowlist suppressions will appear here as the bot operates.</p>
        </div>
      ) : (
        <div className="max-h-[300px] space-y-1 overflow-y-auto">
          {lastTen.map((evt, i) => (
            <button
              key={`${evt.timestamp}-${i}`}
              type="button"
              onClick={() => onEventClick?.(evt)}
              className={`flex w-full items-start gap-3 rounded border-l-2 bg-surface/50 px-3 py-2 text-left ${
                evt.kind === 'gap-detected'
                  ? 'border-warning'
                  : evt.kind === 'allowlist-suppression'
                    ? 'border-info'
                    : evt.outcome === 'live-exit'
                      ? 'border-loss'
                      : 'border-warning'
              }`}
            >
              <span className="shrink-0 text-xs whitespace-nowrap text-text-muted">{formatTimeAgo(evt.timestamp)}</span>
              {/* WR-09: gap-detected events have no pair (chain-level event). */}
              <span className="font-mono text-sm text-text">{evt.kind === 'gap-detected' ? '—' : formatAddress(evt.pair ?? '')}</span>
              <span className="flex-1 truncate text-sm text-text-muted">
                {evt.kind === 'allowlist-suppression'
                  ? `Allowlist hit — ${evt.lockerName ?? 'unknown locker'}`
                  : evt.kind === 'gap-detected'
                    ? `Gap detected — ${evt.gapBlocks ?? 0} blocks missed`
                    : evt.signals
                      ? `LP −${evt.signals.lpRemovedPct}% • dest ${formatAddress(evt.signals.destination)} • ${evt.outcome ?? 'pending'}`
                      : (evt.outcome ?? 'pending')}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
