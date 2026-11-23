import { createContext, useContext, type ReactNode } from 'react';
import { useWebSocket } from './useWebSocket';
import type {
  Position,
  NotificationEvent,
  ChainStatus,
  WsEvent,
  AntiRugEvent,
  ChainWsHealthChange,
  CbTrippedPayload,
  PauseState,
} from '../types/api';

interface WebSocketContextValue {
  connected: boolean;
  lastMessage: WsEvent<unknown> | null;
  positions: Position[];
  // Plan 24-28 Task 6 (AUD-DASH-013): false until the first positions arrive.
  positionsLoaded: boolean;
  notifications: NotificationEvent[];
  chainStatuses: ChainStatus[];
  // Phase 19 / Plan 19-06 — anti-rug push state
  antiRugEvents: Record<string, AntiRugEvent[]>;
  chainWsHealth: Record<string, ChainWsHealthChange>;
  circuitBreakerTrips: Record<string, CbTrippedPayload>;
  // Phase 20 / Plan 20-06 — global pause-state push (D-PAUSE-UI)
  // Null until the initial GET /api/controls/pause hydration completes; PauseBanner
  // treats null as "not paused" (no banner) so the dashboard does not flash empty.
  pauseState: PauseState | null;
  // Plan 24-19 Task 10 (AUD-DASH-003): moves on each anti-rug push and each connect (refresh signal).
  antiRugActivity: number;
}

const WebSocketCtx = createContext<WebSocketContextValue | null>(null);

export function WebSocketProvider({ children }: { children: ReactNode }) {
  const ws = useWebSocket();
  return <WebSocketCtx.Provider value={ws}>{children}</WebSocketCtx.Provider>;
}

export function useWs(): WebSocketContextValue {
  const ctx = useContext(WebSocketCtx);
  if (!ctx) {
    throw new Error('useWs must be used within a WebSocketProvider');
  }
  return ctx;
}
