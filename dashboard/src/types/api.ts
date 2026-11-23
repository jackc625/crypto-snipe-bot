// TypeScript interfaces for API responses

// ---------------------------------------------------------------------------
// Phase 19 / Plan 19-06 — Anti-Rug runtime monitoring types
// ---------------------------------------------------------------------------

/**
 * UI-SPEC §"Anti-Rug column header and badges" — 6 semantic badge states for
 * the Anti-Rug positions-table column. Mirrors the backend
 * `AntiRugMonitorState` union in src/anti-rug/types.ts; declared locally so
 * the dashboard tsconfig (separate ts root) is self-contained.
 */
export type AntiRugMonitorState =
  | 'live'
  | 'dry-run'
  | 'would-have-sold'
  | 'exit-fired'
  | 'halted'
  | 'unmonitored';

/**
 * Per-signal evidence payload from the multi-signal AND-chain evaluator.
 * Matches the backend `RugSignals` interface in src/anti-rug/types.ts.
 */
export interface RugSignals {
  lpRemovedPct: number;
  destination: string;
  allowlistHit: 'safe' | 'unsafe' | 'unknown';
  sellSimSlippagePct: number | null;
  v2ReservePctBelow: number | null;
}

/**
 * Single trigger event payload. Backend `TriggerEvent` mirror — consumed by
 * the CB-reset modal + Anti-Rug Monitor tile.
 */
export interface TriggerEvent {
  token: string;
  pair: string;
  signals: RugSignals;
  outcome: string;
  timestamp: number;
  chain: string;
}

/**
 * WS event payload for `antirug_event` per UI-SPEC §"Realtime Push Contract".
 * Discriminated by `kind`:
 *   - 'trigger'              — confirmed rug signal evaluated (dry-run or live)
 *   - 'allowlist-suppression' — destination matched a known locker; no trigger
 *   - 'gap-detected'         — backfill window exceeded maxBackfillBlocks
 *
 * WR-09: `pair` is OPTIONAL because the 'gap-detected' kind is a
 * chain-level event with no pair anchor. Consumers that destructure
 * `pair` must guard for undefined (use `pair ?? ''` or branch on
 * `kind`). Previously declared required, which silently mismatched the
 * backend's gap-detected broadcast that omitted the field.
 */
export interface AntiRugEvent {
  chain: string;
  kind: 'trigger' | 'allowlist-suppression' | 'gap-detected';
  token?: string;
  pair?: string;
  signals?: RugSignals;
  outcome?: 'live-exit' | 'dry-run-would-have-sold' | 'too-late' | 'would-have-saved-X-ETH';
  timestamp: number;
  lockerName?: string;
  gapBlocks?: number;
  fromBlock?: number;
  toBlock?: number;
}

/**
 * WS event payload for `chain_ws_health_change` per UI-SPEC §"Realtime Push
 * Contract". Drives the per-chain 🟢/🟡/🔴 indicator + sidebar dot.
 */
export interface ChainWsHealthChange {
  chain: string;
  /**
   * The chain's anti-rug protection state (Phase 24 plan 24-07, D-44): 'connected' only with a
   * live rug-log subscription for the held positions (or a completed HTTP fallback poll);
   * 'armed-no-positions' with none to watch; 'unprotected' when connected without that
   * subscription; 'starting' before the first arm or poll.
   */
  state: 'connected' | 'reconnecting' | 'disconnected' | 'armed-no-positions' | 'unprotected' | 'starting';
  lastPongTs?: number;
  disconnectedDurationSec?: number;
}

/**
 * WS event payload for `cb_tripped` per UI-SPEC §"Realtime Push Contract".
 * Pre-populates the CircuitBreakerResetModal triggers list per Warning 11.
 */
export interface CbTrippedPayload {
  chain: string;
  triggers: TriggerEvent[];
  windowHours: number;
  triggerCount: number;
  /**
   * Plan 24-19 Task 9 (AUD-ANTIRUG-010): when the breaker tripped (ms since the epoch). The trip is
   * persisted, so it can predate the bot's current run; null when the time is unknown.
   */
  trippedAt?: number | null;
}

/**
 * WS event payload for `cb_reset` per UI-SPEC §"Realtime Push Contract".
 */
export interface CbResetPayload {
  chain: string;
  resetByOperatorTs: number;
}

// ---------------------------------------------------------------------------
// Phase 20 / Plan 20-06 — Global pause-state surfaces (D-PAUSE-UI)
// ---------------------------------------------------------------------------

/**
 * Global pause-state snapshot. Returned by `GET /api/controls/pause` (Plan 20-05)
 * and pushed via the `pause_state_change` WS event (Plan 20-04 mid-run
 * setInterval + Plan 20-05 POST /pause + POST /resume endpoints).
 *
 * Sentinel union for `pausedBy` mirrors the canonical paused_by set from
 * Plan 20-04 / D-PAUSE-SHAPE: 'dashboard' (Resume button), 'cli' (operator
 * `npm run pause`), 'preflight' (mid-run wallet undercut handler), 'manual'
 * (default for unattributed pauses), 'emergency-sell' (Emergency Sell All, plan 24-18 Task 5:
 * it pauses buying before it sells).
 */
export interface PauseState {
  paused: boolean;
  pausedAt: number | null;  // unix seconds
  // 'unknown': GET /api/controls/pause failed closed (503: the bot could not read its pause row), plan 24-28 Task 5
  // (AUD-DASH-014); shown as paused.
  pausedBy: 'dashboard' | 'cli' | 'preflight' | 'manual' | 'emergency-sell' | 'unknown' | null;
  reason: string | null;
}

/**
 * WS event payload for `pause_state_change` per Plan 20-04 broadcaster wiring.
 * Fields beyond `paused` are present only on the paused=true flip; the
 * paused=false flip (resume) ships just `{ paused: false }`.
 */
export interface PauseStateChangePayload {
  paused: boolean;
  pausedBy?: 'dashboard' | 'cli' | 'preflight' | 'manual' | 'emergency-sell';
  reason?: string;
  pausedAt?: number;
}

/**
 * WS event payload for `antirug_state_update` per UI-SPEC §"Realtime Push
 * Contract". Merges into the Position row matching `tradeId`.
 *
 * CR-06: `success` is set on the exit-fired path (live execute) to surface
 * whether executeFullSell returned true/false to the operator. `null` is
 * permitted on `lastSignals` because the 'unknown'-verdict variant of
 * RugEvaluation does not carry signals; consumers must treat both `null`
 * and `undefined` as 'no signals available' (do not use `typeof
 * x === 'object'` truthy checks because `null` is a truthy object).
 */
export interface AntiRugStateUpdate {
  tradeId: number;
  chain: string;
  state: AntiRugMonitorState;
  lastEventTs?: number;
  lastSignals?: RugSignals | null;
  success?: boolean;
}

export interface ExitStateInfo {
  highWaterMark: number | null;     // null while the exit monitor has no price baseline yet (plan 24-17, D-29)
  trailingActivated: boolean;
  partialTiersCompleted: number[];
  urgencyStartTs: number;
  urgencyPct: number;
  originalTokenAmount: string;
  volatilitySamples: number[];
}

export interface Position {
  // Plan 24-28 (AUD-DASH-025): as the server's LivePosition (src/api/helpers/positions.ts): null for a position the
  // server could not tie to its buy row. Such a row cannot be force-sold from the table (there is no id to send).
  tradeId: number | null;
  token: string;
  chain: string;
  // Plan 24-28 (AUD-API-033, D-21): the chain's native currency ('ETH', 'BNB'), the unit of every amount here.
  currency: string;
  entryPrice: number | null;
  currentPrice: number | null;
  priceStale: boolean;              // D-03: true when no live value (plan 24-09 Task 11: there is no fallback value)
  // Plan 24-09 Task 11 (AUD-API-016, D-21): the total liquidation value in wei of the amount still
  // held, or null with the reason ('quote-failed' | 'position-amount-unknown').
  valueWei?: string | null;
  valueReason?: 'quote-failed' | 'position-amount-unknown' | null;
  unrealizedPnl: number | null;     // D-05: live unrealized P&L with net cost basis
  pnl: number | null;
  buyCost: string | null;
  buyGas: string | null;
  buyTime: number;
  poolType: string;
  feeTier: number | null;
  sellRevenue: number;              // Aggregated sell revenue from partial sells
  // Plan 24-09 (AUD-API-001, D-23): exit lifecycle from exit_state. 'exit_failed_held' = the
  // last exit failed and the wallet still holds the tokens; the position is still OPEN.
  exitStatus: string | null;
  exitFailureCount: number;
  exitState: ExitStateInfo | null;
  // Phase 19 / Plan 19-06 — anti-rug per-position state
  antiRugState?: AntiRugMonitorState;
  antiRugLastEventTs?: number;
  antiRugLastSignals?: RugSignals;
  /**
   * CR-06-FOLLOWUP (iter-2): mirrored from `AntiRugStateUpdate.success`
   * over the wire. Only meaningful when `antiRugState === 'exit-fired'`:
   *   - `true`  : executeFullSell returned true (live exit confirmed)
   *   - `false` : executeFullSell returned false (live exit failed —
   *               position still open, trigger slot consumed, CB one
   *               step closer to tripping)
   *   - undefined: state is not 'exit-fired' (e.g., 'would-have-sold'
   *                dry-run path, where success is not applicable).
   * Drives the green-check vs red-X overlay on AntiRugStateBadge and
   * the success/failure banner inside AntiRugExitDetailModal.
   */
  antiRugLastSuccess?: boolean;
}

export interface Trade {
  id: number;                      // buy_id from API (React key)
  token: string;
  chain: string;
  action: 'open' | 'closed';      // Derived from buy_status, not buy/sell action
  pnl: number | null;             // Realized P&L (was: realizedPnl)
  sellCount: number;              // D-02: count of sell + partial_sell events
  buyTime: number;                // Always present (was: number | null)
  sellTime: number | null;
  durationHeld: number | null;
  buyCost: string | null;         // Buy cost in ETH/BNB (was: amount)
  buyGas: string | null;          // Buy gas cost (was: gasUsed)
  sellRevenue: number;            // Aggregated sell revenue
  sellGas: number;                // Aggregated sell gas
  poolType: string;
  feeTier: number | null;
}

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ChainStatus {
  name: string;
  displayName: string;
  status: 'running' | 'stopped' | 'disconnected';
  wsConnected: boolean;
  snipeParams: {
    snipeAmount: string;
    maxCapital: string;
    minLiquidity: string;
  };
  riskLimits: {
    maxOpenPositions: string;
    maxTotalExposure: string;
    dailyLossPct: string;
  };
  exitStrategy: {
    trailingStopPct: number;
    stopLossPct: number;
    partialSellTiers: Array<{ multiple: number; percent: number }>;
    urgencyWindowMs: number;
  };
  connection: {
    rpcUrl: string;
    wsUrl: string | null;
    chainId: number;
    lastBlock: number | null;
  };
  dexes: string[];
}

// Plan 24-28 Task 3 (AUD-API-027, D-21): exposure by chain and by native currency; no figure adds ETH and BNB (was
// `total` here and `exposureLimit.used` below). Each currency's amount is compared against the cap on its own.
export interface RiskExposure {
  byChain: Record<string, number>;
  byCurrency: Record<string, number>;
}

export interface RiskLimits {
  positionLimit: { used: number; max: number };
  exposureLimit: { usedByCurrency: Record<string, number>; max: number };
  // Plan 24-09 Task 12 (AUD-API-017, D-21): each enabled chain's daily loss against its own breaker
  // threshold (wei as integer text; pct = the loss as a percentage of the threshold, 100 = tripped).
  dailyLoss: { limitPct: number; byChain: Record<string, ChainDailyLoss> };
}

export interface ChainDailyLoss {
  lossWei: string;
  thresholdWei: string;
  pct: number;
}

export interface PnLDataPoint {
  time: number;
  value: number;
}

/**
 * GET /api/risk/pnl. Plan 24-28 (AUD-API-033, D-21): one running series per native currency (each enabled chain's
 * currency listed, empty with no sell event); ETH and BNB events are never added into one line.
 */
export interface PnLSeriesResponse {
  seriesByCurrency: Record<string, PnLDataPoint[]>;
  range: string;
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  uptime: number;
  chains: Array<{
    name: string;
    displayName: string;
    connected: boolean;
    latestBlock: number | null;
    wsConnected: boolean;
  }>;
  // Plan 24-28 Task 3 (AUD-API-025, AUD-API-027, D-21): per native currency. dailyPnLByCurrency is what the sells of
  // the last 24 h realized (was the realized P&L of the buys made in the last 24 h, ETH and BNB added).
  positions: {
    open: number;
    totalExposureByCurrency: Record<string, number>;
    dailyPnLByCurrency: Record<string, number>;
  };
  telegramConnected: boolean;       // D-19: Telegram client connection status
  telegramError: string | null;     // D-19: Error message when disconnected
  version: string;
}

export interface WsEvent<T> {
  type: string;
  data: T;
  timestamp: number;
}

export interface NotificationEvent {
  severity: 'success' | 'warning' | 'error' | 'info';
  message: string;
  chain?: string;
  category: string;
  timestamp: number;
}
