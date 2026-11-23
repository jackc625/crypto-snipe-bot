// dashboard/src/lib/currencyFigures.ts
// Phase 24 plan 24-28 Task 3 (AUD-API-027 and AUD-API-025, 24-REVIEW.md IN-38 and WR-51, D-21): the Overview stat
// cards' per-currency figures, as a pure module (no React, no DOM; it imports nothing) so its behavior has evidence
// without a renderer (test/realpath/triage/AUD-API-027.test.ts). An amount in ETH and an amount in BNB are never added:
// each native currency is shown on its own, in currency order ("0.0100 BNB · 0.0200 ETH").

/** Amounts by native currency ('ETH', 'BNB'; a chain the bot's currency table does not know is named by itself). */
export type ByCurrency = Record<string, number>;

/** Each currency's amount, in currency order; nothing listed when the figures are missing. */
function entries(byCurrency: ByCurrency | null | undefined): Array<[string, number]> {
  if (!byCurrency) return [];
  return Object.entries(byCurrency)
    .filter(([, v]) => typeof v === 'number' && Number.isFinite(v))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/** The Total Exposure card: each currency's deployed capital, 4 decimals ("0.0000" when nothing is deployed). */
export function exposureCardText(byCurrency: ByCurrency | null | undefined): string {
  const list = entries(byCurrency);
  if (list.length === 0) return '0.0000';
  return list.map(([cur, v]) => `${v.toFixed(4)} ${cur}`).join(' · ');
}

/** The 24h P&L card: each currency's realized P&L of the last 24 h, signed, 4 decimals ("+0.0000" with none). */
export function dailyPnLCardText(byCurrency: ByCurrency | null | undefined): string {
  const list = entries(byCurrency);
  const signed = (v: number): string => `${v >= 0 ? '+' : ''}${v.toFixed(4)}`;
  if (list.length === 0) return signed(0);
  return list.map(([cur, v]) => `${signed(v)} ${cur}`).join(' · ');
}

/** The exposure donut's center lines: one per currency ("0.0000" alone when nothing is deployed). */
export function exposureCenterLines(byCurrency: ByCurrency | null | undefined): string[] {
  const list = entries(byCurrency);
  if (list.length === 0) return ['0.0000'];
  return list.map(([cur, v]) => `${v.toFixed(4)} ${cur}`);
}
