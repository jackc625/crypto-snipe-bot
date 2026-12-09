import { useState } from 'react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  dismissLabel: string;
  variant: 'destructive' | 'neutral';
  onConfirm: () => void;
  onDismiss: () => void;
  requireConfirmText?: string;
  /**
   * Plan 24-28 (AUD-DASH-027): the confirmed action is running. Confirm shows `busyLabel` and both buttons are
   * disabled (a second press would send it again; closing would hide its outcome).
   */
  busy?: boolean;
  busyLabel?: string;
  /** Plan 24-28 (AUD-DASH-027): the action's failure, shown in the dialog. */
  error?: string | null;
}

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  dismissLabel,
  variant,
  onConfirm,
  onDismiss,
  requireConfirmText,
  busy = false,
  busyLabel,
  error,
}: ConfirmDialogProps) {
  const [inputValue, setInputValue] = useState('');
  const [validationError, setValidationError] = useState('');

  if (!open) return null;

  const confirmDisabled = busy || (requireConfirmText ? inputValue !== requireConfirmText : false);

  const handleConfirm = () => {
    if (busy) return;
    if (requireConfirmText && inputValue !== requireConfirmText) {
      setValidationError('You must type CONFIRM exactly to proceed.');
      return;
    }
    setInputValue('');
    setValidationError('');
    onConfirm();
  };

  const handleDismiss = () => {
    if (busy) return;
    setInputValue('');
    setValidationError('');
    onDismiss();
  };

  const confirmBg = variant === 'destructive' ? 'bg-loss' : 'bg-accent';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-surface/70" onClick={handleDismiss} />

      {/* Dialog */}
      <div className="relative w-[400px] rounded-lg border border-border bg-surface-light p-6 shadow-xl">
        <h2 className="text-xl leading-[1.2] font-bold">{title}</h2>
        <p className="mt-3 text-sm leading-[1.5] text-text">{body}</p>

        {requireConfirmText && (
          <div className="mt-4">
            <label className="mb-1 block text-xs text-text-muted">Type CONFIRM to proceed</label>
            <input
              type="text"
              value={inputValue}
              onChange={(e) => {
                setInputValue(e.target.value);
                setValidationError('');
              }}
              className="w-full rounded border border-border bg-surface px-3 py-2 text-sm text-text focus:border-accent focus:outline-none"
              autoFocus
            />
            {validationError && <p className="mt-1 text-xs text-loss">{validationError}</p>}
          </div>
        )}

        {error && (
          <p role="alert" className="mt-4 text-sm text-loss">
            {error}
          </p>
        )}

        <div className="mt-6 flex justify-end gap-3">
          <button
            onClick={handleDismiss}
            disabled={busy}
            className={`rounded bg-surface-lighter px-4 py-2 text-sm text-text-muted transition-colors ${busy ? 'cursor-not-allowed opacity-50' : 'hover:text-text'}`}
          >
            {dismissLabel}
          </button>
          <button
            onClick={handleConfirm}
            disabled={confirmDisabled}
            className={`rounded px-4 py-2 text-sm text-white transition-colors ${confirmBg} ${
              confirmDisabled ? 'cursor-not-allowed opacity-50' : 'hover:opacity-90'
            }`}
          >
            {busy && busyLabel ? busyLabel : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
