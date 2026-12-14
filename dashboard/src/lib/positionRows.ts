// dashboard/src/lib/positionRows.ts
// Plan 24-28 Task 8: what the position table shows for each row, as pure functions a test drives without a renderer.
//   - pnlCellText / comparePositionsByPnl (AUD-DASH-015, 24-REVIEW.md WR-48): a position with no live value (the quote
//     failed or the amount is unknown, so unrealizedPnl is null, D-21) shows "P&L unavailable", never its realized
//     P&L, which for an unsold position is the whole cost as a loss; such positions sort after every position that
//     has a P&L.
//   - positionRowKey / failedHeldBadge (AUD-DASH-025, IN-49): each row is keyed by its trade id (two positions in one
//     token are two rows), and the failed-held badge shows a count only when there is one.
// The formatters module has no imports, so this stays pure.

import { formatPnL } from '../utils/formatters.ts';

/** What the P&L column shows. */
export function pnlCellText(pos: { unrealizedPnl: number | null }): string {
  return pos.unrealizedPnl === null || pos.unrealizedPnl === undefined ? 'P&L unavailable' : formatPnL(pos.unrealizedPnl);
}

/** The table's order: unrealized P&L, highest first; positions with no P&L last, in their given order. */
export function comparePositionsByPnl(a: { unrealizedPnl: number | null }, b: { unrealizedPnl: number | null }): number {
  const an = a.unrealizedPnl === null || a.unrealizedPnl === undefined;
  const bn = b.unrealizedPnl === null || b.unrealizedPnl === undefined;
  if (an || bn) return an === bn ? 0 : an ? 1 : -1;
  return (b.unrealizedPnl as number) - (a.unrealizedPnl as number);
}

/** The row's React key: its trade id; a position the server sent with no trade id is keyed by its place. */
export function positionRowKey(pos: { tradeId: number | null; token: string; chain: string }, index: number): string {
  return pos.tradeId !== null && pos.tradeId !== undefined ? `trade-${pos.tradeId}` : `untracked-${pos.chain}-${pos.token}-${index}`;
}

/** The failed-held badge: no count when none was recorded (an uncounted outcome such as no-sell-quote). */
export function failedHeldBadge(exitFailureCount: number): string {
  if (!(exitFailureCount > 0)) return 'Exit failed — still held';
  return `Exit failed — still held (${exitFailureCount} ${exitFailureCount === 1 ? 'attempt' : 'attempts'})`;
}
