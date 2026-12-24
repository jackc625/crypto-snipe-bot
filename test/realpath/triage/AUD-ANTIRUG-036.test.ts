// test/realpath/triage/AUD-ANTIRUG-036.test.ts
// Phase 24 plan 24-24 Task 6 (D-120): AUD-ANTIRUG-036 (24-REVIEW.md IN-15, S3).
//
// The finding: src/anti-rug/exitTrigger.ts dispatchAntiRugExit passes the rug evaluation's
// signals.destination (where the removed liquidity went) as `pair` into the circuit breaker's trigger
// event. Those events are persisted with a trip (D-43) and shown in the CB-reset modal under "pair",
// so the operator reviewing a trip sees the withdrawal destination labelled as the pair.
//
// How (on the real mechanism): an ETH V2 position bought and armed with anti-rug live
// (ETH_ANTIRUG_LIVE_EXECUTE=true) and a breaker that trips on one trigger
// (ETH_ANTIRUG_CIRCUIT_BREAKER_TRIGGERS=1). The deployer pulls 95 percent of the liquidity through the
// real router (fixtures/AUD-EXIT-014-rug.ts); the real detector confirms the rug and dispatches the
// exit, which records its trigger and trips the breaker.
//   Correct:  the trigger's pair is the registered pair.
//   Observed before the 24-24 fix: the trigger's pair is the Burn's destination (the V2 router, which removeLiquidityETH burns to).
// Since the fix the trigger's pair is the registered pool the detector passes and its destination is
// its own field; the claim below is a fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { getAddress } from 'ethers';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario } from '../harness/world.ts';
import { driveChain, heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug.ts';
import { must } from '../../helpers/must.ts';

describe("AUD-ANTIRUG-036: a circuit-breaker trigger event's pair is the removal's destination", () => {
    it(
        'trigger-pair-is-destination: after a live anti-rug exit trips the breaker, the recorded trigger names the Burn destination as its pair',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({
                chain: 'eth',
                dexType: 'v2',
                overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true', ETH_ANTIRUG_CIRCUIT_BREAKER_TRIGGERS: '1' },
            });
            expect(sc.ctx.chain.antiRug.liveExecute).toBe(true);
            expect(sc.ctx.chain.antiRug.circuitBreakerTriggers).toBe(1);
            const cb = await import('../../../src/anti-rug/circuitBreaker.ts');
            await heldPosition(sc);

            const fromLog = recordedLogs().length;
            await pullLiquidity(sc, { removeBps: 9_500n });
            await driveChain(sc, {
                mode: 'land',
                until: () => cb.getRecentTriggers('eth').length > 0,
                what: 'the anti-rug exit recording its trigger',
                maxVirtualMs: 120_000,
            });
            expect(opLogged('antirug.cb-tripped', fromLog)).toBe(true);
            const trigger = must(cb.getRecentTriggers('eth')[0], 'trigger');
            expect(trigger.signals.destination.toLowerCase()).not.toBe(sc.pair.toLowerCase());
            // Setup fact: removeLiquidityETH burns to the router, which is the Burn's destination.
            expect(getAddress(trigger.signals.destination)).toBe(getAddress(sc.dex.routerAddress));

            // closes-finding: AUD-ANTIRUG-036
            fixedBug(ctx, 'AUD-ANTIRUG-036', {
                claim: 'trigger-pair-is-destination',
                correct: { pair: getAddress(sc.pair) },
                actual: { pair: getAddress(trigger.pair) },
            });
            // Detail: the destination is the trigger's own field.
            expect(getAddress(must(trigger.destination, 'trigger.destination'))).toBe(getAddress(sc.dex.routerAddress));
        },
    );
});
