import type { ChainStatus } from '../types/api';
import { StatusDot } from './StatusDot';

interface ChainStatusCardProps {
  chain: ChainStatus;
  onStop: () => void;
  onStart: () => void;
  warnings?: string[]; // D-12: restart warnings from backend
  onDismissWarnings?: () => void; // Dismiss handler for warning banner
  stoppedNote?: string; // Plan 24-18 (AUD-BUY-011, D-46): what Stop means, shown while stopped
}

const statusLabels: Record<string, string> = {
  running: 'Running',
  stopped: 'Stopped',
  disconnected: 'Disconnected',
};

export function ChainStatusCard({ chain, onStop, onStart, warnings, onDismissWarnings, stoppedNote }: ChainStatusCardProps) {
  const status = chain.status;

  return (
    <div className="rounded-lg border border-border bg-surface-light p-4">
      {/* Header */}
      <div className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <StatusDot status={status} />
          <h3 className="text-xl leading-[1.2] font-bold">{chain.displayName}</h3>
        </div>
        <span className="text-xs text-text-muted">{statusLabels[status] || status}</span>
      </div>

      {/* Action button */}
      <div className="mb-4">
        {status === 'running' && (
          <button onClick={onStop} className="w-full rounded bg-loss px-4 py-2 text-sm text-white transition-colors hover:opacity-90">
            Stop Listening
          </button>
        )}
        {status === 'stopped' && (
          <button onClick={onStart} className="w-full rounded bg-accent px-4 py-2 text-sm text-white transition-colors hover:opacity-90">
            Start Listening
          </button>
        )}
        {status === 'disconnected' && (
          <button disabled className="w-full cursor-not-allowed rounded bg-surface-lighter px-4 py-2 text-sm text-text-disabled">
            Disconnected
          </button>
        )}
      </div>

      {/* What a stopped chain does (plan 24-18, D-46) */}
      {status === 'stopped' && stoppedNote && (
        <div className="mb-4 rounded-r-lg border-l-2 border-accent bg-surface px-4 py-3">
          <p className="text-sm text-text">{stoppedNote}</p>
        </div>
      )}

      {/* Restart warnings banner (D-12) */}
      {warnings && warnings.length > 0 && (
        <div className="relative mb-4 rounded-r-lg border-l-2 border-warning bg-surface px-4 py-3">
          {onDismissWarnings && (
            <button
              onClick={onDismissWarnings}
              className="absolute top-2 right-2 text-text-muted transition-colors hover:text-text"
              aria-label="Dismiss warnings"
            >
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          )}
          {warnings.map((w, i) => (
            <p key={i} className="text-sm text-warning">
              {w}
            </p>
          ))}
        </div>
      )}

      {/* Config sections */}
      <div className="space-y-3 text-sm">
        {/* Snipe Parameters */}
        <div>
          <h4 className="mb-1 text-xs font-bold text-text-muted">Snipe Parameters</h4>
          <div className="space-y-0.5">
            <ConfigRow label="Snipe Amount" value={chain.snipeParams.snipeAmount} />
            <ConfigRow label="Max Capital" value={chain.snipeParams.maxCapital} />
            <ConfigRow label="Min Liquidity" value={chain.snipeParams.minLiquidity} />
          </div>
        </div>

        {/* Risk Limits */}
        <div>
          <h4 className="mb-1 text-xs font-bold text-text-muted">Risk Limits</h4>
          <div className="space-y-0.5">
            <ConfigRow label="Max Open Positions" value={chain.riskLimits.maxOpenPositions} />
            <ConfigRow label="Max Exposure" value={chain.riskLimits.maxTotalExposure} />
            <ConfigRow label="Daily Loss %" value={chain.riskLimits.dailyLossPct} />
          </div>
        </div>

        {/* Exit Strategy */}
        <div>
          <h4 className="mb-1 text-xs font-bold text-text-muted">Exit Strategy</h4>
          <div className="space-y-0.5">
            <ConfigRow label="Trailing Stop" value={`${chain.exitStrategy.trailingStopPct}%`} />
            <ConfigRow label="Stop Loss" value={`${chain.exitStrategy.stopLossPct}%`} />
          </div>
        </div>

        {/* Connection Status */}
        <div>
          <h4 className="mb-1 text-xs font-bold text-text-muted">Connection Status</h4>
          <div className="space-y-0.5">
            <ConfigRow label="RPC" value={`RPC: ${chain.connection.rpcUrl}`} />
            <ConfigRow label="WebSocket" value={chain.wsConnected ? 'Connected' : 'Disconnected'} />
            <ConfigRow label="Latest Block" value={chain.connection.lastBlock !== null ? String(chain.connection.lastBlock) : '--'} />
            <ConfigRow label="Chain ID" value={String(chain.connection.chainId)} />
          </div>
        </div>

        {/* DEXes */}
        <div>
          <h4 className="mb-1 text-xs font-bold text-text-muted">DEXes</h4>
          <div className="space-y-0.5">
            <ConfigRow label="Active" value={chain.dexes.join(', ') || '--'} />
          </div>
        </div>
      </div>
    </div>
  );
}

function ConfigRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-text-muted">{label}</span>
      <span className="font-mono text-text">{value}</span>
    </div>
  );
}
