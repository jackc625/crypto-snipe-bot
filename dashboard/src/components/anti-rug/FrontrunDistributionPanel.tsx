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
import { formatAddress } from '../../utils/formatters';
import { outcomeCellText, outcomeKind, signalLines } from '../../lib/dryRunRows';
import { copyText, type CopyResult } from '../../lib/copyText';

interface FrontrunDistributionPanelProps {
  chain: string;
}

interface DryRunEvent {
  id: number;
  chain: string;
  token: string;
  pool: string | null;
  block: number | null;
  detectedAt: number;
  // Plan 24-28 (AUD-DASH-022): as the route answers it, so possibly { unparsed: <text> }; read by dashboard/src/lib/dryRunRows.ts.
  signals: unknown;
  verdict: string;
  tradeId: number | null;
  priceAtDetection: string | null;
  outcome: unknown;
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

function OutcomeCell({ e }: { e: DryRunEvent }) {
  // Plan 24-28 (AUD-DASH-022): the text comes from dashboard/src/lib/dryRunRows.ts, which never trusts the stored shape.
  const cell = outcomeCellText(e.outcome, LATE_SHOWN_MS);
  return (
    <span className={cell.text === 'pending' ? 'text-text-muted' : undefined} title={cell.title}>
      {cell.text}
    </span>
  );
}

function CopyAddress({ address }: { address: string }) {
  // Plan 24-28 (AUD-DASH-023): the write is awaited (dashboard/src/lib/copyText.ts); "copied" only when it succeeded.
  const [copyState, setCopyState] = useState<CopyResult | 'idle'>('idle');
  const copy = async () => {
    // Plan 28-12 (D-11): an insecure context has no navigator.clipboard, whatever the DOM types say.
    const clipboard = navigator.clipboard as Clipboard | undefined;
    const result = await copyText(clipboard?.writeText.bind(clipboard), address);
    setCopyState(result);
    setTimeout(() => {
      setCopyState('idle');
    }, 2000);
  };
  return (
    <span className="whitespace-nowrap">
      <span title={address}>{formatAddress(address)}</span>{' '}
      <button
        type="button"
        onClick={() => {
          void copy();
        }}
        className="text-xs text-text-muted underline hover:text-text"
      >
        {copyState === 'copied' ? 'copied' : copyState === 'failed' ? 'copy failed' : 'copy'}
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
    return () => {
      clearInterval(t);
    };
  }, [refetch]);

  const events = useMemo(() => (data && data.chain === chain ? data.events : []), [data, chain]);
  const counts = useMemo(() => {
    const c = { total: events.length, pending: 0, held: 0, sold: 0, unavailable: 0 };
    for (const e of events) {
      const k = outcomeKind(e.outcome);
      if (k === 'pending') c.pending++;
      else if (k === 'held') c.held++;
      else if (k === 'sold') c.sold++;
      else if (k === 'price-unavailable') c.unavailable++;
    }
    return c;
  }, [events]);

  const upper = chain.toUpperCase();

  return (
    <div className="rounded-lg border border-border bg-surface-light p-4">
      <div className="mb-4">
        <h3 className="text-xl leading-[1.2] font-bold">Anti-Rug Dry-Run Review</h3>
        <p className="mt-1 text-xs text-text-muted">Dry-run detections recorded by the bot on {upper} (nothing was sold), and what happened an hour later.</p>
      </div>

      {error && !data ? (
        <p className="py-4 text-sm text-red-400">{error}</p>
      ) : loading && !data ? (
        <p className="py-4 text-sm text-text-muted">Loading dry-run detections...</p>
      ) : events.length === 0 ? (
        <p className="py-6 text-center text-sm text-text-muted">No dry-run detections recorded yet.</p>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap gap-4 text-xs">
            <span>
              Total: <strong>{counts.total}</strong>
            </span>
            <span>
              Pending: <strong>{counts.pending}</strong>
            </span>
            <span>
              Held: <strong>{counts.held}</strong>
            </span>
            <span>
              Sold: <strong>{counts.sold}</strong>
            </span>
            <span>
              Price unavailable: <strong>{counts.unavailable}</strong>
            </span>
          </div>
          {error && <p className="mb-2 text-xs text-red-400">Refresh failed: {error}</p>}
          <div className="max-h-[400px] overflow-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-text-muted">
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
                    <td className="px-2 py-1">
                      <CopyAddress address={e.token} />
                    </td>
                    <td className="px-2 py-1">{e.pool ? <span title={e.pool}>{formatAddress(e.pool)}</span> : '--'}</td>
                    <td className="px-2 py-1">{e.block ?? '--'}</td>
                    <td className="px-2 py-1">
                      {signalLines(e.signals)?.map((line, i) => (
                        <div key={i} className="whitespace-nowrap">
                          {line}
                        </div>
                      )) ?? '--'}
                    </td>
                    <td className="px-2 py-1">{e.verdict}</td>
                    <td className="px-2 py-1">
                      <OutcomeCell e={e} />
                    </td>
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
