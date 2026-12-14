// dashboard/src/lib/dryRunRows.ts
// Plan 24-28 Task 7 (AUD-DASH-022, 24-REVIEW.md IN-43): what one row of the anti-rug dry-run review shows, from the
// row as GET /api/anti-rug/dry-run-events/:chain answers it. The route returns each stored JSON column parsed, or
// { unparsed: <text> } when it does not parse (src/api/routes/antiRug.ts parseStored), so nothing here trusts the
// shape: signals that are not an array show "--", an outcome without a known position shows "outcome unreadable",
// and nothing here throws. Pure (the formatters module has no imports), so a test drives it without a renderer.

import { formatAddress, formatDuration } from '../utils/formatters.ts';

/** One fired signal as the detector recorded it: its name and the value it measured. */
export interface DryRunSignal {
  name: string;
  value: number | string;
}

export type OutcomeKind = 'pending' | 'held' | 'sold' | 'price-unavailable' | 'unknown' | 'unreadable';

const POSITIONS: ReadonlySet<string> = new Set(['held', 'sold', 'unknown']);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isSignal(v: unknown): v is DryRunSignal {
  return isRecord(v) && typeof v.name === 'string' && (typeof v.value === 'number' || typeof v.value === 'string');
}

export function formatSignalValue(s: DryRunSignal): string {
  if (typeof s.value === 'number') return s.name.endsWith('-pct') ? `${s.value.toFixed(2)}%` : String(s.value);
  return /^0x[0-9a-fA-F]{40}$/.test(s.value) ? formatAddress(s.value) : s.value;
}

/** The signals cell's lines ("<name>: <value>"), or null to show "--" (none, or not an array of signals). */
export function signalLines(signals: unknown): string[] | null {
  if (!Array.isArray(signals)) return null;
  const lines = signals.filter(isSignal).map((s) => `${s.name}: ${formatSignalValue(s)}`);
  return lines.length === 0 ? null : lines;
}

/** What the outcome after an hour is: pending before it is measured, unreadable when its shape is not known. */
export function outcomeKind(outcome: unknown): OutcomeKind {
  if (outcome === null || outcome === undefined) return 'pending';
  if (!isRecord(outcome) || typeof outcome.position !== 'string' || !POSITIONS.has(outcome.position)) return 'unreadable';
  if (outcome.status === 'price-unavailable') return 'price-unavailable';
  return outcome.position as OutcomeKind;
}

function formatChange(o: Record<string, unknown>): string {
  if (typeof o.change_pct === 'number') return `${o.change_pct >= 0 ? '+' : ''}${o.change_pct.toFixed(2)}%`;
  return o.change_reason === 'no-price-at-detection' ? 'change unknown (no price at detection)' : 'change unknown';
}

/** The outcome cell's text (and its tooltip, the reason a price was unavailable). */
export function outcomeCellText(outcome: unknown, lateShownMs: number): { text: string; title?: string } {
  const kind = outcomeKind(outcome);
  if (kind === 'pending') return { text: 'pending' };
  if (kind === 'unreadable' || !isRecord(outcome)) return { text: 'outcome unreadable' };
  const lateMs = typeof outcome.late_ms === 'number' ? outcome.late_ms : 0;
  const late = lateMs > lateShownMs ? ` (late by ${formatDuration(Math.floor(lateMs / 1000))})` : '';
  const position = String(outcome.position);
  if (kind === 'price-unavailable') {
    return {
      text: `${position === 'unknown' ? '' : `${position}, `}price unavailable${late}`,
      title: typeof outcome.reason === 'string' ? outcome.reason : undefined,
    };
  }
  return { text: `${position === 'unknown' ? 'position unknown' : position}, ${formatChange(outcome)}${late}` };
}
