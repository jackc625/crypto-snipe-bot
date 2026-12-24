import { Fragment, useRef, useState, useMemo } from 'react';
import { useWs } from '../hooks/WebSocketContext';
import { useApi } from '../hooks/useApi';
import { StatCard } from '../components/StatCard';
import { PositionTable } from '../components/PositionTable';
import { EventFeed } from '../components/EventFeed';
import { ConfirmDialog } from '../components/ConfirmDialog';
// Phase 19 / Plan 19-06 — Anti-rug dashboard surfaces
import { CircuitBreakerBanner } from '../components/anti-rug/CircuitBreakerBanner';
import { CircuitBreakerResetModal } from '../components/anti-rug/CircuitBreakerResetModal';
import { AntiRugMonitorTile } from '../components/anti-rug/AntiRugMonitorTile';
import { AntiRugExitDetailModal } from '../components/anti-rug/AntiRugExitDetailModal';
import { FrontrunDistributionPanel } from '../components/anti-rug/FrontrunDistributionPanel';
import { GapDetectedBanner } from '../components/anti-rug/GapDetectedBanner';
import { ErrorBoundary } from '../components/ErrorBoundary';
import type { RiskExposure, RiskLimits, HealthResponse, AntiRugEvent } from '../types/api';
import { dailyPnLCardText, exposureCardText, totalPnLCardText } from '../lib/currencyFigures';
import { antiRugTileChains } from '../lib/antiRugSurfaces';
import { sentText } from '../utils/formatters';
import {
  FORCE_SELL_BUSY_LABEL,
  FORCE_SELL_IDLE,
  FORCE_SELL_LABEL,
  forceSellAnswered,
  forceSellFailureText,
  forceSellPressed,
  type ForceSellState,
} from '../lib/forceSellDialog';

export function Overview() {
  const { positions, notifications, antiRugEvents, circuitBreakerTrips, chainWsHealth, chainStatuses } = useWs();
  const { data: exposure } = useApi<RiskExposure>('/api/risk/exposure');
  const { data: limits } = useApi<RiskLimits>('/api/risk/limits');
  const { data: health } = useApi<HealthResponse>('/health');

  // Force sell state
  const [forceSellTarget, setForceSellTarget] = useState<{
    tradeId: number;
    token: string;
    chain: string;
  } | null>(null);
  // Plan 24-28 Task 8 (AUD-DASH-027): the request's state (dashboard/src/lib/forceSellDialog.ts). The ref is read by a
  // press, so a second press in the same frame sees the first one's request; the state renders the dialog.
  const [forceSell, setForceSell] = useState<ForceSellState>(FORCE_SELL_IDLE);
  const forceSellRef = useRef<ForceSellState>(FORCE_SELL_IDLE);
  const setForceSellState = (s: ForceSellState) => {
    forceSellRef.current = s;
    setForceSell(s);
  };

  // Phase 19 / Plan 19-06 — Modal-open state lifted to Overview (single source
  // of truth across PositionTable click + AntiRugMonitorTile row click triggers).
  const [resetModalTarget, setResetModalTarget] = useState<string | null>(null);
  const [antiRugDetailTarget, setAntiRugDetailTarget] = useState<{
    tradeId: number;
    token: string;
    chain: string;
  } | null>(null);

  // Plan 24-28 Task 7 (AUD-DASH-024, 24-REVIEW.md IN-48): one Anti-Rug Monitor tile and one dry-run panel per enabled
  // chain (GET /api/chains), then any other chain the page has heard of; before, only the first chain seen was shown.
  const antiRugChains = useMemo(
    () => antiRugTileChains(chainStatuses, positions, antiRugEvents, chainWsHealth),
    [chainStatuses, positions, antiRugEvents, chainWsHealth],
  );

  // Per-chain most-recent gap-detected event (drives GapDetectedBanner).
  const gapEventByChain = useMemo(() => {
    const out: Record<string, AntiRugEvent | null> = {};
    for (const [chain, events] of Object.entries(antiRugEvents)) {
      const gap = events.find((e) => e.kind === 'gap-detected');
      out[chain] = gap ?? null;
    }
    return out;
  }, [antiRugEvents]);

  // Calculate stat card values from positions data
  const stats = useMemo(() => {
    const openCount = positions.length;

    // Plan 24-28 Task 3 (AUD-API-027 and AUD-API-025, D-21): Total Exposure and 24h P&L show each native currency on
    // its own (dashboard/src/lib/currencyFigures.ts), never ETH plus BNB; the 24h P&L is what the last 24 h's sells
    // realized (GET /health dailyPnLByCurrency). Plan 24-28 (AUD-API-033): the Total P&L card too, from each
    // position's own currency.
    return {
      totalPnL: totalPnLCardText(positions),
      openPositions: String(openCount),
      totalExposure: exposureCardText(exposure?.byCurrency),
      dailyPnL: dailyPnLCardText(health?.positions.dailyPnLByCurrency),
    };
  }, [positions, exposure, health]);

  const handleForceSell = async () => {
    if (!forceSellTarget) return;
    const pressed = forceSellPressed(forceSellRef.current);
    if (!pressed.send) return;
    setForceSellState(pressed.state);

    let next: ForceSellState;
    try {
      const response = await fetch(`/api/controls/force-sell/${forceSellTarget.tradeId}`, {
        method: 'POST',
        credentials: 'include',
      });

      if (!response.ok) {
        const errData = (await response.json().catch(() => ({ error: 'Unknown error' }))) as { error?: unknown };
        next = forceSellAnswered(pressed.state, { ok: false, error: forceSellFailureText(sentText(errData.error ?? '')) });
      } else {
        next = forceSellAnswered(pressed.state, { ok: true });
      }
    } catch {
      next = forceSellAnswered(pressed.state, { ok: false, error: forceSellFailureText(null) });
    }
    setForceSellState(next);
    if (next.error === null) setForceSellTarget(null);
  };

  // Risk gauge helper
  const gaugeColor = (pct: number): string => {
    if (pct >= 90) return 'bg-loss';
    if (pct >= 70) return 'bg-warning';
    return 'bg-accent';
  };

  const positionPct = limits ? Math.min((limits.positionLimit.used / limits.positionLimit.max) * 100, 100) : 0;
  // Plan 24-09 Task 12 (AUD-API-017, OD-58, D-21): one daily-loss gauge per enabled chain, the chain's
  // loss as a percentage of its own breaker threshold (the API's pct); amber from 75%, red from 100%.
  const dailyLossByChain = limits ? Object.entries(limits.dailyLoss.byChain) : [];
  const dailyLossColor = (pct: number): string => {
    if (pct >= 100) return 'bg-loss';
    if (pct >= 75) return 'bg-warning';
    return 'bg-accent';
  };

  // Triggers for the CB-reset modal — pulled from circuitBreakerTrips for the
  // currently-targeted chain.
  const resetModalTriggers = resetModalTarget ? (circuitBreakerTrips[resetModalTarget]?.triggers ?? []) : [];
  const resetModalWindowHours = resetModalTarget ? (circuitBreakerTrips[resetModalTarget]?.windowHours ?? 1) : 1;

  // Build detail modal props — for v6.17 the modal renders signals from the
  // position's antiRugLastSignals (the future fork test fleshes out tx
  // artifacts). Variant inferred from the position's antiRugState.
  const detailPosition = antiRugDetailTarget ? positions.find((p) => p.tradeId === antiRugDetailTarget.tradeId) : null;
  const detailVariant: 'live' | 'dry-run' | 'pending-confirm' =
    detailPosition?.antiRugState === 'exit-fired' ? 'live' : detailPosition?.antiRugState === 'would-have-sold' ? 'dry-run' : 'pending-confirm';

  return (
    <div className="space-y-8">
      {/* Phase 19 — CB-tripped banner (sticky at top when any chain tripped) */}
      <CircuitBreakerBanner
        trips={circuitBreakerTrips}
        onResetClick={(chain) => {
          setResetModalTarget(chain);
        }}
      />

      {/* Phase 19 — Per-chain gap-detected banners */}
      {Object.entries(gapEventByChain).map(([chain, evt]) => (
        <GapDetectedBanner key={chain} chain={chain} event={evt} />
      ))}

      {/* Page title */}
      <h1 className="text-xl font-bold">Overview</h1>

      {/* Stat cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Total P&L" value={stats.totalPnL} />
        <StatCard label="Open Positions" value={stats.openPositions} />
        <StatCard label="Total Exposure" value={stats.totalExposure} />
        <StatCard label="24h P&L" value={stats.dailyPnL} />
      </div>

      {/* Positions table */}
      <PositionTable
        positions={positions}
        onForceSell={(tradeId, token, chain) => {
          setForceSellState(FORCE_SELL_IDLE);
          setForceSellTarget({ tradeId, token, chain });
        }}
        onAntiRugBadgeClick={(tradeId, token, chain) => {
          setAntiRugDetailTarget({ tradeId, token, chain });
        }}
      />

      {/* Risk gauges + Event feed side-by-side */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Risk gauges */}
        <div className="rounded-lg border border-border bg-surface-light p-4">
          <h3 className="mb-4 text-xl font-bold">Risk Limits</h3>

          {/* Position Limit gauge */}
          <div className="mb-4">
            <div className="mb-1 flex justify-between text-xs text-text-muted">
              <span>Position Limit</span>
              <span>{limits ? `${limits.positionLimit.used} / ${limits.positionLimit.max}` : '-- / --'}</span>
            </div>
            <div className="h-3 overflow-hidden rounded-full bg-surface-lighter">
              <div className={`h-full rounded-full transition-all ${gaugeColor(positionPct)}`} style={{ width: `${positionPct}%` }} />
            </div>
          </div>

          {/* Daily loss gauges, one per enabled chain */}
          {dailyLossByChain.length === 0 && (
            <div className="mb-1 flex justify-between text-xs text-text-muted">
              <span>Daily loss</span>
              <span>--</span>
            </div>
          )}
          {dailyLossByChain.map(([chain, d]) => (
            <div key={chain} className="mb-3">
              <div className="mb-1 flex justify-between text-xs text-text-muted">
                <span>{`${chain} daily loss: ${d.pct}% of breaker`}</span>
              </div>
              <div className="h-3 overflow-hidden rounded-full bg-surface-lighter">
                <div className={`h-full rounded-full transition-all ${dailyLossColor(d.pct)}`} style={{ width: `${Math.min(d.pct, 100)}%` }} />
              </div>
            </div>
          ))}
        </div>

        {/* Event feed (spans 2 columns on large screens) */}
        <div className="lg:col-span-2">
          <EventFeed events={notifications} />
        </div>
      </div>

      {/* Phase 19 — Anti-Rug Monitor tile + dry-run panel, one pair per chain (plan 24-28 AUD-DASH-024); each in its
          own ErrorBoundary (AUD-DASH-022), so a panel that cannot render leaves the positions and Force Sell on screen. */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {antiRugChains.length === 0 && (
          <div className="rounded-lg border border-border bg-surface-light p-4 text-sm text-text-muted">Anti-rug: waiting for the list of enabled chains.</div>
        )}
        {antiRugChains.map((chain) => (
          <Fragment key={chain}>
            <ErrorBoundary label={`The ${chain.toUpperCase()} Anti-Rug Monitor`}>
              <AntiRugMonitorTile
                chain={chain}
                events={antiRugEvents[chain] ?? []}
                wsHealth={chainWsHealth[chain]}
                onEventClick={(evt) => {
                  // Find the matching position by pair (best-effort — fallback opens modal with empty target)
                  const matchPos = positions.find((p) => p.chain === evt.chain && p.token.toLowerCase() === (evt.token ?? '').toLowerCase());
                  if (matchPos && matchPos.tradeId !== null) {
                    setAntiRugDetailTarget({
                      tradeId: matchPos.tradeId,
                      token: matchPos.token,
                      chain: matchPos.chain,
                    });
                  }
                }}
              />
            </ErrorBoundary>
            <ErrorBoundary label={`The ${chain.toUpperCase()} dry-run review`}>
              <FrontrunDistributionPanel chain={chain} />
            </ErrorBoundary>
          </Fragment>
        ))}
      </div>

      {/* Force sell confirmation dialog */}
      <ConfirmDialog
        open={forceSellTarget !== null}
        title={`Force Sell ${forceSellTarget?.token ? forceSellTarget.token.slice(0, 10) + '...' : ''}?`}
        body={`This will immediately market sell your entire ${
          forceSellTarget?.token ? forceSellTarget.token.slice(0, 10) + '...' : 'token'
        } position on ${forceSellTarget?.chain.toUpperCase() || 'unknown chain'}. This action cannot be undone.`}
        confirmLabel={FORCE_SELL_LABEL}
        dismissLabel="Keep Position"
        variant="destructive"
        busy={forceSell.inFlight}
        busyLabel={FORCE_SELL_BUSY_LABEL}
        error={forceSell.error}
        onConfirm={() => {
          void handleForceSell();
        }}
        onDismiss={() => {
          setForceSellTarget(null);
          setForceSellState(FORCE_SELL_IDLE);
        }}
      />

      {/* Phase 19 — CB-reset modal (opens when operator clicks a banner chip) */}
      <CircuitBreakerResetModal
        open={resetModalTarget !== null}
        chain={resetModalTarget ?? ''}
        triggers={resetModalTriggers}
        windowHours={resetModalWindowHours}
        onConfirmed={() => {
          setResetModalTarget(null);
        }}
        onDismiss={() => {
          setResetModalTarget(null);
        }}
      />

      {/* Phase 19 — Anti-Rug exit detail modal
          CR-06-FOLLOWUP (iter-2): thread `antiRugLastSuccess` so the
          modal renders the green-success or red-failure banner on the
          live variant. */}
      <AntiRugExitDetailModal
        open={antiRugDetailTarget !== null}
        variant={detailVariant}
        tokenSymbol={antiRugDetailTarget?.token ? antiRugDetailTarget.token.slice(0, 10) + '...' : ''}
        chain={antiRugDetailTarget?.chain ?? ''}
        signals={detailPosition?.antiRugLastSignals}
        success={detailPosition?.antiRugLastSuccess}
        onDismiss={() => {
          setAntiRugDetailTarget(null);
        }}
      />
    </div>
  );
}
