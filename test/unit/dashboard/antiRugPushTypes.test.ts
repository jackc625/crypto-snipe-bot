// test/unit/dashboard/antiRugPushTypes.test.ts
// Phase 19 / Plan 19-06 Task 1: the dashboard types and the WS dispatch of the anti-rug pushes.
//
// Phase 28 plan 28-24: moved unchanged from test/unit/api/antiRug.test.ts (Tests 7 to 13 and the
// UseWebSocketResult case), whose API cases went to test/realpath/modules/api/antiRug.test.ts. These cases read
// the dashboard source (no src/ or scripts/ file) and fake nothing.
//
// Dashboard-types + useWebSocket source-text guards:
//   Test 7: dashboard/src/types/api.ts Position interface includes
//           `antiRugState?: AntiRugMonitorState` (union of 6 states).
//   Test 8: dashboard/src/types/api.ts exports AntiRugEvent type union covering
//           `kind: 'trigger' | 'allowlist-suppression' | 'gap-detected'`.
//   Test 9: dashboard/src/hooks/useWebSocket.ts switch handles
//           `antirug_state_update`.
//   Test 10: dashboard/src/hooks/useWebSocket.ts switch handles `antirug_event`.
//   Test 11: dashboard/src/hooks/useWebSocket.ts switch handles
//            `chain_ws_health_change`.
//   Test 12: dashboard/src/hooks/useWebSocket.ts switch handles `cb_tripped`.
//   Test 13: dashboard/src/hooks/useWebSocket.ts switch handles `cb_reset`.

import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('Phase 19 — dashboard/src/types/api.ts extensions', () => {
    let typesSrc: string;
    beforeEach(() => {
        typesSrc = readFileSync(resolve(import.meta.dirname, '../../../dashboard/src/types/api.ts'), 'utf-8').replace(/\r\n/g, '\n');
    });

    it('Test 7: Position interface includes antiRugState?: AntiRugMonitorState', () => {
        // 6-state union must be exported as type AntiRugMonitorState
        expect(typesSrc).toMatch(/export\s+type\s+AntiRugMonitorState\s*=/);
        for (const state of ['live', 'dry-run', 'would-have-sold', 'exit-fired', 'halted', 'unmonitored']) {
            expect(typesSrc).toContain(`'${state}'`);
        }
        // Position field
        expect(typesSrc).toMatch(/antiRugState\?\s*:\s*AntiRugMonitorState/);
    });

    it('Test 8: exports AntiRugEvent with kind union (trigger | allowlist-suppression | gap-detected)', () => {
        expect(typesSrc).toMatch(/export\s+interface\s+AntiRugEvent/);
        expect(typesSrc).toContain("'trigger'");
        expect(typesSrc).toContain("'allowlist-suppression'");
        expect(typesSrc).toContain("'gap-detected'");
        // Other expected exported types per UI-SPEC Realtime Push Contract
        expect(typesSrc).toMatch(/export\s+interface\s+ChainWsHealthChange/);
        expect(typesSrc).toMatch(/export\s+interface\s+CbTrippedPayload/);
        expect(typesSrc).toMatch(/export\s+interface\s+CbResetPayload/);
        expect(typesSrc).toMatch(/export\s+interface\s+RugSignals/);
        expect(typesSrc).toMatch(/export\s+interface\s+TriggerEvent/);
    });
});

describe('Phase 19 — dashboard/src/hooks/useWebSocket.ts switch dispatch', () => {
    let hookSrc: string;
    beforeEach(() => {
        hookSrc = readFileSync(resolve(import.meta.dirname, '../../../dashboard/src/hooks/useWebSocket.ts'), 'utf-8').replace(/\r\n/g, '\n');
    });

    it('Test 9: handles antirug_state_update case', () => {
        expect(hookSrc).toMatch(/case\s+['"]antirug_state_update['"]/);
        // Updates positions by tradeId
        expect(hookSrc).toMatch(/setPositions/);
    });

    it('Test 10: handles antirug_event case', () => {
        expect(hookSrc).toMatch(/case\s+['"]antirug_event['"]/);
        // Updates a per-chain events map
        expect(hookSrc).toMatch(/setAntiRugEvents/);
    });

    it('Test 11: handles chain_ws_health_change case', () => {
        expect(hookSrc).toMatch(/case\s+['"]chain_ws_health_change['"]/);
        expect(hookSrc).toMatch(/setChainWsHealth/);
    });

    it('Test 12: handles cb_tripped case', () => {
        expect(hookSrc).toMatch(/case\s+['"]cb_tripped['"]/);
        expect(hookSrc).toMatch(/setCircuitBreakerTrips/);
    });

    it('Test 13: handles cb_reset case', () => {
        expect(hookSrc).toMatch(/case\s+['"]cb_reset['"]/);
        // cb_reset removes a chain key from the trips map — must touch that setter
        expect(hookSrc).toMatch(/setCircuitBreakerTrips/);
    });

    it('UseWebSocketResult interface exposes the new state', () => {
        expect(hookSrc).toMatch(/antiRugEvents\s*:/);
        expect(hookSrc).toMatch(/chainWsHealth\s*:/);
        expect(hookSrc).toMatch(/circuitBreakerTrips\s*:/);
    });
});
