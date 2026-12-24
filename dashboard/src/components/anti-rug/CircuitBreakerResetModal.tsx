// dashboard/src/components/anti-rug/CircuitBreakerResetModal.tsx
// Phase 19 / Plan 19-06 — N-acknowledge + RESET-text-gated reset confirmation.
//
// The highest-stakes operator interaction in Phase 19. Flow per UI-SPEC
// §"CB-reset modal flow":
//   1. Modal opens with N trigger sections (N = triggers.length per Warning 11)
//   2. Each section has full evidence + an unchecked `I have reviewed this
//      trigger` checkbox.
//   3. Reset button stays disabled until ALL N checkboxes are checked.
//   4. After all checked, `Type RESET to confirm` input appears.
//   5. Input must match exactly 'RESET' (case-sensitive) for button to enable.
//   6. On click, POST /api/anti-rug/circuit-breaker/{chain}/reset
//   7. Success → close modal (the cb_reset broadcast hides the banner).
//      Failure → inline error rendering, state preserved.
//
// References:
//   - .planning/phases/19-anti-rug-runtime-monitoring/19-UI-SPEC.md
//       §"CB-reset modal flow" + §"CB-reset modal" (copy table)
//   - dashboard/src/components/ConfirmDialog.tsx — requireConfirmText precedent
//   - dashboard/src/components/EmergencyConfirmDialog.tsx — composed wrapper precedent

import { useState } from 'react';
import type { TriggerEvent } from '../../types/api';
import { formatAddress, formatTimeAgo } from '../../utils/formatters';

interface CircuitBreakerResetModalProps {
  open: boolean;
  chain: string;
  triggers: TriggerEvent[];
  windowHours: number;
  onConfirmed: () => void;
  onDismiss: () => void;
}

export function CircuitBreakerResetModal({ open, chain, triggers, windowHours, onConfirmed, onDismiss }: CircuitBreakerResetModalProps) {
  const [acknowledged, setAcknowledged] = useState<Set<number>>(new Set());
  const [confirmText, setConfirmText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const allAcknowledged = acknowledged.size === triggers.length && triggers.length > 0;
  // Case-sensitive 'RESET' exact match (no trailing space, no lowercase) per UI-SPEC.
  const textConfirmed = confirmText === 'RESET';
  const confirmDisabled = !allAcknowledged || !textConfirmed || submitting;

  const toggleAcknowledge = (idx: number) => {
    setAcknowledged((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const reset = () => {
    setAcknowledged(new Set());
    setConfirmText('');
    setError(null);
    setSubmitting(false);
  };

  const handleDismiss = () => {
    reset();
    onDismiss();
  };

  const handleConfirm = async () => {
    if (confirmDisabled) return;
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch(`/api/anti-rug/circuit-breaker/${chain}/reset`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!response.ok) {
        const errData = (await response.json().catch(() => ({ error: 'Unknown error' }))) as { error?: string };
        setError(`Reset failed: ${errData.error || 'Unknown error'}. The circuit breaker is still tripped. Check the bot logs.`);
        setSubmitting(false);
        return;
      }
      // Success — the cb_reset WS broadcast hides the banner.
      reset();
      onConfirmed();
    } catch (err) {
      setError(`Reset failed: ${err instanceof Error ? err.message : 'Network error'}. The circuit breaker is still tripped. Check the bot logs.`);
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      {/* Backdrop — click closes (matches ConfirmDialog.tsx:58 precedent) */}
      <div className="absolute inset-0 bg-surface/70" onClick={handleDismiss} />

      <div className="relative max-h-[80vh] w-[640px] overflow-y-auto rounded-lg border border-border bg-surface-light p-6 shadow-xl">
        <h2 className="text-xl leading-[1.2] font-bold">Review and Reset Anti-Rug Circuit Breaker — {chain.toUpperCase()}</h2>
        <p className="mt-3 text-sm leading-[1.5] text-text">
          The anti-rug circuit breaker tripped after {triggers.length} triggers within {windowHours} hours. Review every trigger event below. Reset only if you
          have confirmed each one is a true positive or a known false positive you have decided to ignore.
        </p>

        {/* Per-trigger sections */}
        <div className="mt-4 space-y-3">
          {triggers.map((trig, i) => (
            <div key={`${trig.timestamp}-${i}`} className="rounded border border-border bg-surface p-3">
              <h3 className="mb-2 text-sm font-bold">
                Trigger {i + 1} of {triggers.length} — fired at {formatTimeAgo(trig.timestamp)}
              </h3>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <span className="text-text-muted">Token: </span>
                  <span className="font-mono">{formatAddress(trig.token)}</span>
                </div>
                <div>
                  <span className="text-text-muted">Pair: </span>
                  <span className="font-mono">{formatAddress(trig.pair)}</span>
                </div>
                <div>
                  <span className="text-text-muted">LP removed: </span>
                  <span className="font-mono">{trig.signals.lpRemovedPct}%</span>
                </div>
                <div>
                  <span className="text-text-muted">Destination: </span>
                  <span className="font-mono">{formatAddress(trig.signals.destination)}</span>
                </div>
                <div>
                  <span className="text-text-muted">Allowlist hit: </span>
                  <span>{trig.signals.allowlistHit}</span>
                </div>
                <div>
                  <span className="text-text-muted">Sell-sim slippage: </span>
                  <span className="font-mono">{trig.signals.sellSimSlippagePct ?? trig.signals.v2ReservePctBelow ?? 'n/a'}%</span>
                </div>
                <div className="col-span-2">
                  <span className="text-text-muted">Outcome: </span>
                  <span>{trig.outcome}</span>
                </div>
              </div>
              <label className="mt-3 flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={acknowledged.has(i)}
                  onChange={() => {
                    toggleAcknowledge(i);
                  }}
                  className="rounded"
                />
                <span className="text-sm">I have reviewed this trigger</span>
              </label>
            </div>
          ))}
        </div>

        {/* RESET-text input — animated reveal after all checkboxes checked */}
        {allAcknowledged && (
          <div className="mt-4">
            <label className="mb-1 block text-xs text-text-muted">Type RESET to confirm</label>
            <input
              type="text"
              value={confirmText}
              onChange={(e) => {
                setConfirmText(e.target.value);
                setError(null);
              }}
              className="w-full rounded border border-border bg-surface px-3 py-2 font-mono text-sm text-text focus:border-accent focus:outline-none"
              autoFocus
            />
            {confirmText.length > 0 && !textConfirmed && <p className="mt-1 text-xs text-loss">You must type RESET exactly to proceed.</p>}
          </div>
        )}

        {/* Inline error rendering per UI-SPEC step 7 */}
        {error && (
          <div className="mt-4 rounded-r border-l-2 border-loss bg-surface px-3 py-2">
            <p className="text-sm text-loss">{error}</p>
          </div>
        )}

        {/* Footer buttons */}
        <div className="mt-6 flex justify-end gap-3">
          <button onClick={handleDismiss} className="rounded bg-surface-lighter px-4 py-2 text-sm text-text-muted transition-colors hover:text-text">
            Close without resetting
          </button>
          <button
            onClick={() => {
              void handleConfirm();
            }}
            disabled={confirmDisabled}
            title={!allAcknowledged ? 'Acknowledge every trigger above before resetting.' : undefined}
            className={`rounded bg-accent px-4 py-2 text-sm text-white transition-colors ${
              confirmDisabled ? 'cursor-not-allowed opacity-50' : 'hover:opacity-90'
            }`}
          >
            Reset Circuit Breaker
          </button>
        </div>
      </div>
    </div>
  );
}
