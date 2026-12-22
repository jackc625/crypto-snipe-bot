// @vitest-environment jsdom
// test/unit/dashboard/antiRugPushTypes.test.ts
// Phase 19 / Plan 19-06 Task 1: the dashboard types and the WS dispatch of the anti-rug pushes.
//
// Phase 28 plan 28-33 (D-20, AC-26): these were source-text checks that read dashboard/src/types/api.ts and
// dashboard/src/hooks/useWebSocket.ts. Now:
//   Tests 7 and 8: type-level checks of the same contract, compiled by `npm run typecheck` (this file is in
//     test/unit/dashboard/tsconfig.json): each union is pinned exactly (a Record over it with every key, so a
//     missing or an added member is a type error) and each push payload type is imported by name.
//   Tests 9 to 13: the real WebSocketProvider (useWebSocket) connects to a test HTTP and WebSocket server on
//     127.0.0.1 (test/helpers/dashboardServer.ts), the server pushes each anti-rug event, and a probe rendered
//     inside the provider reads the state useWs() exposes after it.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { cleanup, render, waitFor } from '@testing-library/react';
import { WebSocketProvider, useWs } from '../../../dashboard/src/hooks/WebSocketContext.tsx';
import type {
    AntiRugEvent,
    AntiRugMonitorState,
    AntiRugStateUpdate,
    CbResetPayload,
    CbTrippedPayload,
    ChainWsHealthChange,
    Position,
    RugSignals,
    TriggerEvent,
} from '../../../dashboard/src/types/api.ts';
import { pointPageAt, startDashboardServer, type DashboardServer } from '../../helpers/dashboardServer.ts';
import { must } from '../../helpers/must.ts';

/** True only when A and B are the same type (each assignable to the other; the brackets stop a union distributing). */
type Equal<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

describe('Phase 19 — dashboard/src/types/api.ts extensions (type-level)', () => {
    it('Test 7: AntiRugMonitorState is exactly the six UI-SPEC states, and Position.antiRugState is that union (optional)', () => {
        const states: Record<AntiRugMonitorState, true> = {
            live: true,
            'dry-run': true,
            'would-have-sold': true,
            'exit-fired': true,
            halted: true,
            unmonitored: true,
        };
        const positionField: Equal<Position['antiRugState'], AntiRugMonitorState | undefined> = true;
        expect(Object.keys(states)).toEqual(['live', 'dry-run', 'would-have-sold', 'exit-fired', 'halted', 'unmonitored']);
        expect(positionField).toBe(true);
    });

    it('Test 8: AntiRugEvent.kind is exactly trigger | allowlist-suppression | gap-detected, and the push payload types are exported', () => {
        const kinds: Record<AntiRugEvent['kind'], true> = { trigger: true, 'allowlist-suppression': true, 'gap-detected': true };
        // Each named payload type is exported (the imports above), and each push carries its chain.
        const chainFields: [Equal<ChainWsHealthChange['chain'], string>, Equal<CbTrippedPayload['chain'], string>, Equal<CbResetPayload['chain'], string>] = [
            true,
            true,
            true,
        ];
        const triggerSignals: Equal<TriggerEvent['signals'], RugSignals> = true;
        expect(Object.keys(kinds)).toEqual(['trigger', 'allowlist-suppression', 'gap-detected']);
        expect(chainFields).toEqual([true, true, true]);
        expect(triggerSignals).toBe(true);
    });
});

const SIGNALS: RugSignals = {
    lpRemovedPct: 92,
    destination: '0x3333333333333333333333333333333333333333',
    allowlistHit: 'unsafe',
    sellSimSlippagePct: 48,
    v2ReservePctBelow: null,
};

const POSITION: Position = {
    tradeId: 7,
    token: '0x7777777777777777777777777777777777777777',
    chain: 'eth',
    currency: 'ETH',
    entryPrice: 1,
    currentPrice: 1,
    priceStale: false,
    unrealizedPnl: 0,
    pnl: null,
    buyCost: '1000000000000000',
    buyGas: null,
    buyTime: 1_700_000_000,
    poolType: 'v2',
    feeTier: null,
    sellRevenue: 0,
    exitStatus: null,
    exitFailureCount: 0,
    exitState: null,
};

/** What useWs() exposed at the probe's last render (the provider re-renders it on every state change). */
let latest: ReturnType<typeof useWs> | undefined;

function StateProbe() {
    latest = useWs();
    return null;
}

function probe(): ReturnType<typeof useWs> {
    return must(latest, 'the state the provider exposed');
}

/** [tradeId, antiRugState, antiRugLastSuccess] of each position, null for a field not set. */
const antiRugStates = (): [number | null, AntiRugMonitorState | null, boolean | null][] =>
    probe().positions.map((p) => [p.tradeId, p.antiRugState ?? null, p.antiRugLastSuccess ?? null]);

describe('Phase 19 — the anti-rug pushes through the real WebSocketProvider', () => {
    let server: DashboardServer;
    let restorePage: () => void;

    beforeEach(async () => {
        latest = undefined;
        server = await startDashboardServer();
        restorePage = pointPageAt(server.url);
    });

    afterEach(async () => {
        cleanup();
        restorePage();
        await server.close();
    });

    /** Renders the probe in the provider and waits for the socket and the REST hydration. */
    async function connect(): Promise<void> {
        render(createElement(WebSocketProvider, { children: createElement(StateProbe) }));
        await waitFor(() => {
            expect(probe().connected).toBe(true);
            expect(server.sockets()).toBe(1);
        });
    }

    it('Test 9: antirug_state_update sets the state (and the exit result) on the position with that tradeId', async () => {
        server.answer('GET', '/api/positions', { status: 200, body: { positions: [POSITION] } });
        await connect();
        await waitFor(() => {
            expect(antiRugStates()).toEqual([[7, null, null]]);
        });
        const update: AntiRugStateUpdate = {
            tradeId: 7,
            chain: 'eth',
            state: 'exit-fired',
            lastEventTs: 1_700_000_100_000,
            lastSignals: SIGNALS,
            success: true,
        };
        server.push('antirug_state_update', update);
        await waitFor(() => {
            expect(antiRugStates()).toEqual([[7, 'exit-fired', true]]);
        });
    });

    it('Test 10: antirug_event is added to the events of its chain, newest first', async () => {
        await connect();
        const first: AntiRugEvent = { chain: 'eth', kind: 'trigger', timestamp: 1_700_000_000_000 };
        const second: AntiRugEvent = { chain: 'eth', kind: 'gap-detected', gapBlocks: 120, fromBlock: 100, toBlock: 220, timestamp: 1_700_000_060_000 };
        server.push('antirug_event', first);
        await waitFor(() => {
            expect(probe().antiRugEvents).toEqual({ eth: [first] });
        });
        server.push('antirug_event', second);
        await waitFor(() => {
            expect(probe().antiRugEvents).toEqual({ eth: [second, first] });
        });
    });

    it('Test 11: chain_ws_health_change sets the health of its chain', async () => {
        await connect();
        const health: ChainWsHealthChange = { chain: 'eth', state: 'unprotected', lastPongTs: 1_700_000_000_000 };
        server.push('chain_ws_health_change', health);
        await waitFor(() => {
            expect(probe().chainWsHealth).toEqual({ eth: health });
        });
    });

    it('Test 12/13: cb_tripped adds the trip of its chain and cb_reset removes it', async () => {
        await connect();
        const trigger: TriggerEvent = {
            token: '0x1111111111111111111111111111111111111111',
            pair: '0x5555555555555555555555555555555555555555',
            signals: SIGNALS,
            outcome: 'dry-run-would-have-sold',
            timestamp: 1_700_000_000_000,
            chain: 'eth',
        };
        const trip: CbTrippedPayload = { chain: 'eth', triggers: [trigger], windowHours: 1, triggerCount: 1, trippedAt: 1_700_000_000_000 };
        server.push('cb_tripped', trip);
        await waitFor(() => {
            expect(probe().circuitBreakerTrips).toEqual({ eth: trip });
        });
        const reset: CbResetPayload = { chain: 'eth', resetByOperatorTs: 1_700_000_100_000 };
        server.push('cb_reset', reset);
        await waitFor(() => {
            expect(probe().circuitBreakerTrips).toEqual({});
        });
    });
});
