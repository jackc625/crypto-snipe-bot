// test/realpath/triage/AUD-BUY-049.test.ts
// Phase 24 plan 24-25 Task 4 (D-120): AUD-BUY-049 (24-REVIEW.md WR-04).
//
// The finding: a deliberate buy whose V2 pair read failed (resolveDeliberatePair returns '') stores its
// buy intent with pair_or_pool NULL. Every intent-based arming path then stops at
// `if (!dex || !row.pair_or_pool) { escalate(...); return; }` before startExitMonitor (src/bot.ts
// ensureArmedWithRetry, armUnderIntent), although the exit monitor does not need the pool. So the held
// position stays recorded 'pending' with no exit monitor and no anti-rug until the next restart, and
// the arming retry stops too (it returns rather than throws).
//
// How (on the real mechanism): the real executeDeliberateBuy on the ETH harness chain. The node fails
// the factory's getPair read (a lagging node) for the whole case, so the intent records no pool. The
// buy's private attempt lands, and the token's first balanceOf(wallet) read after it mined fails once
// (as test/realpath/triage/AUD-BUY-002.test.ts faults it), so recordAndArmDeliberateBuy throws after the
// trades row was written and the outcome is decided from chain truth (deliberateOutcomeAfterError),
// which arms the position through ensureArmedWithRetry.
//   - no-pool-no-exit-monitor: correct: the landed position's exit monitor runs. Observed before the
//     fix: no exit monitor (the arming escalated "LANDED BUY NOT ARMED" and stopped). Since the fix the
//     exit monitor starts whenever the DEX is known, and anti-rug resolves the pair from the factory
//     (poolForTrade), alerting once while it cannot and retrying each block.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { parseEther } from 'ethers';
import { fixedBug } from '../harness/fixedBug.ts';
import { encodeResult } from '../harness/chain.ts';
import { recordedAlerts } from '../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { driveChain } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { opLogged, subscribedTo } from './fixtures/AUD-EXIT-002-position.ts';

function pendingBuy(sc: Scenario): { id: number } | undefined {
    return sc.graph.db
        .prepare("SELECT id FROM trades WHERE token = ? AND chain = ? AND action = 'buy' AND status = 'pending'")
        .get(sc.token.toLowerCase(), sc.chain) as { id: number } | undefined;
}

describe('AUD-BUY-049: arming a landed buy skips the exit monitor when its intent recorded no pool', () => {
    it('no-pool-no-exit-monitor: a landed deliberate buy whose pair read failed is never given an exit monitor', { timeout: 120_000 }, async (ctx) => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2' })) as Scenario<'v2'>;
        const { node } = sc;
        // The factory knows the pair (as AUD-BUY-047 answers it); the fault below fails its read meanwhile.
        node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
        let pairReadFails = true;
        const pairFault = node.failNext('eth_call', {
            selector: 'getPair(address,address)',
            to: sc.dex.factoryAddress,
            after: () => pairReadFails,
            times: 1_000,
            error: { code: -32000, message: 'header not found' },
        });
        let mined = false;
        const balanceFault = node.failNext('eth_call', {
            selector: 'balanceOf(address)',
            to: sc.token,
            after: () => mined,
            times: 1,
            error: { code: -32000, message: 'header not found' },
        });
        let settled = false;
        sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, parseEther('0.01'), sc.dex).then(
            () => (settled = true),
            () => (settled = true),
        );
        await driveChain(sc, {
            mode: 'land',
            until: () => {
                if (!mined && node.submitted.some((s) => node.isMined(s.hash))) mined = true;
                return settled;
            },
            what: 'the deliberate buy settling',
            maxVirtualMs: 300_000,
        });
        await stepFor(30_000);
        expect(pairFault.fired).toBeGreaterThanOrEqual(1);
        expect(balanceFault.fired).toBe(1);
        // Setup facts: the buy landed and is one held, pending position; its intent recorded no pool.
        expect(pendingBuy(sc)).toBeDefined();
        expect(sc.graph.db.prepare('SELECT pair_or_pool FROM buy_intents').all()).toEqual([{ pair_or_pool: null }]);

        // closes-finding: AUD-BUY-049
        fixedBug(ctx, 'AUD-BUY-049', {
            claim: 'no-pool-no-exit-monitor',
            correct: { exitMonitor: true, armFailedEscalated: false },
            actual: {
                exitMonitor: sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token.toLowerCase()),
                armFailedEscalated: opLogged('buy.intent.arm-failed'),
            },
        });
        // Anti-rug waits for the pool: one alert says the position has none yet; once the factory answers
        // again, a later block's retry resolves the pair and registers the position.
        expect(
            recordedAlerts().filter(
                (a) => String(a.message).includes('[ANTI-RUG NOT ARMED]') && String(a.message).toLowerCase().includes(sc.token.toLowerCase()),
            ),
        ).toHaveLength(1);
        expect(sc.graph.registry.getRegisteredPositions(sc.chain)).toEqual([]);
        pairReadFails = false;
        await stepUntilTrue(() => sc.graph.registry.getRegisteredPositions(sc.chain).some((p) => p.pairOrPoolAddress === sc.pair.toLowerCase()), {
            what: 'the retried arming registering the position with anti-rug',
            maxSteps: 20_000,
        });
        await stepUntilTrue(() => subscribedTo(sc, sc.pair), { what: 'the late registration subscribing to the pair', maxSteps: 20_000 });
        await stepFor(3_000);
    });
});
