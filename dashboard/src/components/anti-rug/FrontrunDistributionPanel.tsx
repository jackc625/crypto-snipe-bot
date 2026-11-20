// dashboard/src/components/anti-rug/FrontrunDistributionPanel.tsx
// Phase 24 / Plan 24-19 Task 10 (AUD-DASH-003, OD-67, D-45): the anti-rug dry-run review, read from the
// server.
//
// Before, this panel listed only the anti-rug events one browser tab had received since it opened (a
// reload showed nothing), drew two charts of hard-coded zeros, offered a signal-source filter that
// filtered nothing, and advised switching the chain to live selling after a week without false
// positives, which nothing it showed could support.
//
// Now it loads GET /api/anti-rug/dry-run-events/:chain (every dry-run detection the bot recorded, with
// what happened an hour later) on load, on each anti-rug push and each reconnect (useWs().antiRugActivity,
// a refresh signal only: the list always comes from the server), and once a minute so outcomes written
// by the server's hourly job appear. One row per detection: when, token, pool, block, the fired signals
// with their measured values, the verdict, and the outcome after an hour (held or sold with the price
// change, pending before it is measured, late by how long when measured more than 5 minutes after the
// hour, or price unavailable). Counts above the table: total, pending, held, sold, price unavailable.
// The decision to switch a chain to live selling is the operator's (OD-19, Phase 32); this panel only
// shows the evidence.

import { useEffect, useMemo, useState } from 'react';
import { useApi } from '../../hooks/useApi';
import { useWs } from '../../hooks/WebSocketContext';
import { formatAddress, formatDuration } from '../../utils/formatters';

interface FrontrunDistributionPanelProps {
  chain: string;
}

/** One fired signal: its name and the value the detector measured. */
interface DryRunSignal {
  name: string;
  value: number | string;
}

/** What happened an hour after the detection (src/anti-rug/dryRunOutcomes.ts). */
interface DryRunOutcome {
  position: 'held' | 'sold' | 'unknown';
  sold_at?: number | null;
  price_1h_wei?: string;
  change_pct?: number | null;
  change_reason?: string;
  status?: 'price-unavailable';
  reason?: string;
  measured_at: number;
  late_ms: number;
}

interface DryRunEvent {
  id: number;
  chain: string;
  token: string;
  pool: string | null;
  block: number | null;
  detectedAt: number;
  signals: DryRunSignal[] | null;
  verdict: string;
  tradeId: number | null;
  priceAtDetection: string | null;
  outcome: DryRunOutcome | null;
  outcomeAt: number | null;
}

interface DryRunEventsResponse {
  chain: string;
  events: DryRunEvent[];
}

/** An outcome measured later than this after the hour is shown as late. */
const LATE_SHOWN_MS = 5 * 60 * 1000;
/** How often the panel refetches, so outcomes the server writes later appear. */
const REFRESH_MS = 60 * 1000;

type OutcomeKind = 'pending' | 'held' | 'sold' | 'price-unavailable' | 'unknown';

function outcomeKind(e: DryRunEvent): OutcomeKind {
  if (!e.outcome) return 'pending';
  if (e.outcome.status === 'price-unavailable') return 'price-unavailable';
  return e.outcome.position;
}

function formatSignalValue(s: DryRunSignal): string {
  if (typeof s.value === 'number') return s.name.endsWith('-pct') ? `${s.value.toFixed(2)}%` : String(s.value);
  return /^0x[0-9a-fA-F]{40}$/.test(s.value) ? formatAddress(s.value) : s.value;
}

function formatChange(o: DryRunOutcome): string {
  if (typeof o.change_pct === 'number') return `${o.change_pct >= 0 ? '+' : ''}${o.change_pct.toFixed(2)}%`;
  return o.change_reason === 'no-price-at-detection' ? 'change unknown (no price at detection)' : 'change unknown';
}

function OutcomeCell({ e }: { e: DryRunEvent }) {
  const o = e.outcome;
  if (!o) return <span className="text-text-muted">pending</span>;
  const late = o.late_ms > LATE_SHOWN_MS ? ` (late by ${formatDuration(Math.floor(o.late_ms / 1000))})` : '';
  if (o.status === 'price-unavailable') {
    return (
      <span title={o.reason}>
        {o.position === 'unknown' ? '' : `${o.position}, `}price unavailable{late}
      </span>
    );
  }
  const where = o.position === 'unknown' ? 'position unknown' : o.position;
  return (
    <span>
      {where}, {formatChange(o)}
      {late}
    </span>
  );
}

function CopyAddress({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    try {
      void navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard unavailable -- best-effort
    }
  };
  return (
    <span className="whitespace-nowrap">
      <span title={address}>{formatAddress(address)}</span>{' '}
      <button type="button" onClick={copy} className="text-xs text-text-muted hover:text-text underline">
        {copied ? 'copied' : 'copy'}
      </button>
    </span>
  );
}

export function FrontrunDistributionPanel({ chain }: FrontrunDistributionPanelProps) {
  const { antiRugActivity } = useWs();
  const { data, loading, error, refetch } = useApi<DryRunEventsResponse>(`/api/anti-rug/dry-run-events/${encodeURIComponent(chain)}`);

  // Each anti-rug push or reconnect is a refresh signal; the list itself always comes from the server.
  useEffect(() => {
    if (antiRugActivity > 0) refetch();
  }, [antiRugActivity, refetch]);

  // Outcomes are written by the server an hour after each detection, with no push.
  useEffect(() => {
    const t = setInterval(refetch, REFRESH_MS);
    return () => clearInterval(t);
  }, [refetch]);

  const events = useMemo(() => (data && data.chain === chain ? data.events : []), [data, chain]);
  const counts = useMemo(() => {
    const c = { total: events.length, pending: 0, held: 0, sold: 0, unavailable: 0 };
    for (const e of events) {
      const k = outcomeKind(e);
      if (k === 'pending') c.pending++;
      else if (k === 'held') c.held++;
      else if (k === 'sold') c.sold++;
      else if (k === 'price-unavailable') c.unavailable++;
    }
    return c;
  }, [events]);

  const upper = chain.toUpperCase();

  return (
    <div className="bg-surface-light border border-border rounded-lg p-4">
      <div className="mb-4">
        <h3 className="text-xl font-bold leading-[1.2]">Anti-Rug Dry-Run Review</h3>
        <p className="text-xs text-text-muted mt-1">
          Dry-run detections recorded by the bot on {upper} (nothing was sold), and what happened an hour later.
        </p>
      </div>

      {error && !data ? (
        <p className="text-sm text-red-400 py-4">{error}</p>
      ) : loading && !data ? (
        <p className="text-sm text-text-muted py-4">Loading dry-run detections...</p>
      ) : events.length === 0 ? (
        <p className="text-sm text-text-muted py-6 text-center">No dry-run detections recorded yet.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-4 mb-3 text-xs">
            <span>Total: <strong>{counts.total}</strong></span>
            <span>Pending: <strong>{counts.pending}</strong></span>
            <span>Held: <strong>{counts.held}</strong></span>
            <span>Sold: <strong>{counts.sold}</strong></span>
            <span>Price unavailable: <strong>{counts.unavailable}</strong></span>
          </div>
          {error && <p className="text-xs text-red-400 mb-2">Refresh failed: {error}</p>}
          <div className="max-h-[400px] overflow-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-text-muted text-left">
                <tr>
                  <th className="px-2 py-1">Detected</th>
                  <th className="px-2 py-1">Token</th>
                  <th className="px-2 py-1">Pool</th>
                  <th className="px-2 py-1">Block</th>
                  <th className="px-2 py-1">Signals</th>
                  <th className="px-2 py-1">Verdict</th>
                  <th className="px-2 py-1">Outcome after 1 h</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.id} className="border-t border-border align-top">
                    <td className="px-2 py-1 whitespace-nowrap">{new Date(e.detectedAt).toLocaleString()}</td>
                    <td className="px-2 py-1"><CopyAddress address={e.token} /></td>
                    <td className="px-2 py-1">{e.pool ? <span title={e.pool}>{formatAddress(e.pool)}</span> : '--'}</td>
                    <td className="px-2 py-1">{e.block ?? '--'}</td>
                    <td className="px-2 py-1">
                      {(e.signals ?? []).length === 0
                        ? '--'
                        : (e.signals ?? []).map((s) => (
                            <div key={s.name} className="whitespace-nowrap">
                              {s.name}: {formatSignalValue(s)}
                            </div>
                          ))}
                    </td>
                    <td className="px-2 py-1">{e.verdict}</td>
                    <td className="px-2 py-1"><OutcomeCell e={e} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
