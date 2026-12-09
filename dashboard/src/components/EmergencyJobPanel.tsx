// dashboard/src/components/EmergencyJobPanel.tsx
// Phase 24 plan 24-18 Task 6 (AUD-API-004, D-48): the Emergency Sell All job's progress. Renders what
// dashboard/src/lib/emergencyJob.ts computed (rows with each position's state and reason, including waiting for
// wallet, blocked, settling and "sold (late)"; the summary only once the job is finished). No job logic here.

import type { JobView } from '../lib/emergencyJob';

interface EmergencyJobPanelProps {
  view: JobView;
  onClose: () => void;
}

function shortToken(token: string): string {
  return token.length > 12 ? `${token.slice(0, 6)}…${token.slice(-4)}` : token;
}

export function EmergencyJobPanel({ view, onClose }: EmergencyJobPanelProps) {
  const s = view.summary;
  return (
    <div className="mb-4 rounded border-l-4 border-loss bg-surface-light p-4">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-bold text-text">
          Emergency Sell All {view.keepPolling ? '— running' : view.gone ? '— no longer known to the bot' : '— finished'}
          {view.jobId ? <span className="ml-2 text-xs text-text-muted">({view.jobId})</span> : null}
        </h2>
        {/* Plan 24-28 Task 6 (AUD-DASH-019, WR-41): always closable; while the job runs, hiding the panel stops only
            the dashboard's polling, the job keeps running on the bot (a reload or a new press re-attaches). */}
        <button type="button" onClick={onClose} className="text-xs text-text-muted hover:text-text">
          {view.keepPolling ? 'Hide (the job keeps running)' : 'Close'}
        </button>
      </div>
      {view.error && <p className="mb-2 text-xs text-loss">{view.error}</p>}
      {view.rows.length === 0 ? (
        <p className="text-sm text-text-muted">
          {view.keepPolling ? 'Starting…' : view.gone ? 'Check the positions page and the bot logs.' : 'No open positions to sell.'}
        </p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-text-muted">
              <th className="pr-4">Trade</th>
              <th className="pr-4">Chain</th>
              <th className="pr-4">Token</th>
              <th className="pr-4">State</th>
              <th>Reason</th>
            </tr>
          </thead>
          <tbody>
            {view.rows.map((r) => (
              <tr key={r.tradeId}>
                <td className="pr-4">{r.tradeId}</td>
                <td className="pr-4">{r.chain}</td>
                <td className="pr-4" title={r.token}>
                  {shortToken(r.token)}
                </td>
                <td className="pr-4">{r.label}</td>
                <td className="text-text-muted">{r.reason ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {s && (
        <p className="mt-2 text-sm text-text">
          Finished: {s.sold} of {s.total} sold{s.soldLate > 0 ? ` (${s.soldLate} late)` : ''}, {s.failed} still held
          {s.skipped > 0 ? `, ${s.skipped} skipped` : ''}.{s.failed > 0 ? ' Check the positions still held and the bot logs.' : ''}
        </p>
      )}
    </div>
  );
}
