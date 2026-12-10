// test/realpath/newTokenAlertAfterSafety.test.ts
// Phase 25 review PRE-A2 (card OD-78, operator ruling 2026-12-10: "Fix v2 and v3"): both snipe
// handlers in src/bot.ts sent the New-Token alert before the safety bank's verdict, so a launch the
// bank then refused still produced a "New Token Detected" alert (with its honeypot line reading
// `passed (...)`) followed by "Safety checks failed, skipping". The alert is now sent only when the
// bank passes, on the V2 and the V3 handler alike.
//
// Proof on the real path: an ordinary ETH launch through the real listener and the real safety
// bank, with one gate failing: the token's own code carries a listed setter selector (setTax), so
// the mutable-token bytecode scan (src/utils/honeypot/bytecodeScan.ts) refuses it. The scenario's
// HoneypotChecker still answers a clean roundtrip, so the honeypot gate passes and the handler
// reaches the bank. Measured: the bank's skip line was logged with mutable: true, no buy was sent,
// and no New-Token alert reached the real sendCtxAlert (recordedAlerts()).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from './harness/capture';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from './harness/world';

/** The scenario's plain ERC-20 dispatcher prefix and its implemented selectors (harness/world.ts), plus setTax. */
const DISPATCHER_PREFIX = '0x608060405234801561001057600080fd5b50600436106100a95760003560e01c';
const ERC20_SELECTORS = ['06fdde03', '95d89b41', '313ce567', '18160ddd', '70a08231', 'a9059cbb', '095ea7b3', 'dd62ed3e', '23b872dd'];
const SET_TAX = '2e5bb6ff';
const MUTABLE_TOKEN_CODE = DISPATCHER_PREFIX + [...ERC20_SELECTORS, SET_TAX].map((s) => `8063${s}14`).join('');

/** Start the real listener and wait for its factory subscription. */
async function listen(sc: Scenario): Promise<void> {
    await sc.graph.bot.startDexListener(sc.ctx, sc.dex, sc.registry);
    await stepUntilTrue(
        () =>
            sc.node.subscriptions.some(
                (s) => s.kind === 'logs' && String((s.filter as { address?: string }).address).toLowerCase() === sc.dex.factoryAddress.toLowerCase(),
            ),
        { what: 'the listener subscribing to the factory' },
    );
}

function skipLine(msg: string): { checks?: Record<string, unknown> } | undefined {
    return recordedLogs().find((l) => l.msg === msg)?.obj as { checks?: Record<string, unknown> } | undefined;
}

function newTokenAlerts(header: string): unknown[] {
    return recordedAlerts().filter((a) => String(a.message).startsWith(header));
}

describe('PRE-A2: the New-Token alert is sent only after the safety bank passes', () => {
    it('v2: a launch the safety bank refuses (mutable token) sends no New Token alert', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        sc.node.setCode(sc.token, MUTABLE_TOKEN_CODE);
        await listen(sc);
        await sc.fireNewPair();
        await stepUntilTrue(() => skipLine('Safety checks failed, skipping') !== undefined, {
            what: 'the V2 safety bank refusing the launch',
            maxSteps: 20_000,
        });
        await stepFor(5_000);
        expect(skipLine('Safety checks failed, skipping')?.checks, 'the bank refused on the mutable gate').toEqual(
            expect.objectContaining({ mutable: true }),
        );
        expect(sc.node.submitted, 'no buy was sent').toHaveLength(0);
        expect(newTokenAlerts('*New Token Detected!*'), 'no New Token alert for a refused launch').toEqual([]);
    });

    it('v3: a launch the safety bank refuses (mutable token) sends no New V3 Token alert', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
        sc.node.setCode(sc.token, MUTABLE_TOKEN_CODE);
        await listen(sc);
        await sc.fireNewPool();
        await stepUntilTrue(() => skipLine('Safety checks failed, skipping V3 snipe') !== undefined, {
            what: 'the V3 safety bank refusing the launch',
            maxSteps: 20_000,
        });
        await stepFor(5_000);
        expect(skipLine('Safety checks failed, skipping V3 snipe')?.checks, 'the bank refused on the mutable gate').toEqual(
            expect.objectContaining({ mutable: true }),
        );
        expect(sc.node.submitted, 'no buy was sent').toHaveLength(0);
        expect(newTokenAlerts('*New V3 Token Detected!*'), 'no New V3 Token alert for a refused launch').toEqual([]);
    });
});
