interface RiskGaugeProps {
  label: string;
  used: number;
  max: number;
  format?: (used: number, max: number) => string;
  /** Percent of max from which the bar is amber (default 70). */
  warnAt?: number;
  /** Percent of max from which the bar is red (default 90). */
  alertAt?: number;
}

export function RiskGauge({ label, used, max, format, warnAt = 70, alertAt = 90 }: RiskGaugeProps) {
  const pct = max > 0 ? Math.min((used / max) * 100, 100) : 0;

  // Color transitions: accent below warnAt, warning from warnAt, loss from alertAt (defaults 70 / 90)
  let barColor: string;
  if (pct >= alertAt) {
    barColor = 'bg-loss';
  } else if (pct >= warnAt) {
    barColor = 'bg-warning';
  } else {
    barColor = 'bg-accent';
  }

  const displayValue = format
    ? format(used, max)
    : `${used} / ${max}`;

  return (
    <div className="mb-4">
      <div className="flex items-center justify-between mb-1">
        <span className="text-xs text-text-muted">{label}</span>
        <span className="text-xs font-mono text-text">{displayValue}</span>
      </div>
      <div className="w-full h-2 bg-surface-lighter rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-300 ${barColor}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
