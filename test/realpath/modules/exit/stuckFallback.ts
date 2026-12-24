// test/realpath/modules/exit/stuckFallback.ts
// Phase 28 plan 28-16 (TEST-06, AUD-TESTU-002): helpers for the exit liveness tests of this folder (watchdog.test.ts,
// antiRugBounded.test.ts). They add no behavior to the simulated node.
//
// - heldForStuckExit: a real ETH V2 snipe, bought and armed by the running bot, its sell side installed, its router
//   allowance in place (so the exit signs no approval), its exit poll stopped so only the test sells.
// - driveStuck: the chain as a network that never includes the wallet's transactions. A block with nothing of the
//   wallet is mined every 12 s of fake time, so every private bundle misses its target blocks and every public
//   transaction of the wallet (the fallback sell and each replacement) stays pending: its receipt never arrives, and
//   the settle helper keeps the wallet nonce lock while the nonce is unsettled (src/submission/txSettle.ts).
// - lockHolder: the op holding the wallet's real nonce lock (the graph's own nonceAuthority instance).

import { MaxUint256 } from 'ethers';
import { vi } from 'vitest';
import { encodeResult } from '../../harness/chain.ts';
import { createScenario, type Scenario } from '../../harness/world.ts';
import { heldPosition, type HeldPosition } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';

export async function heldForStuckExit(overrides?: Record<string, string>): Promise<{ sc: Scenario<'v2'>; pos: HeldPosition }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides });
    const pos = await heldPosition(sc);
    sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    return { sc, pos };
}

/**
 * Step the fake clock 200 ms at a time until `until()` holds, mining a block with none of the wallet's transactions
 * every 12 s. Throws if `until()` does not hold within `maxVirtualMs`.
 */
export async function driveStuck(sc: Scenario, opts: { until: () => boolean; what: string; maxVirtualMs: number }): Promise<void> {
    const end = Date.now() + opts.maxVirtualMs;
    let lastBlockAt = Date.now();
    while (!opts.until()) {
        if (Date.now() >= end) throw new Error(`driveStuck: ${opts.what} did not happen within ${opts.maxVirtualMs} virtual ms`);
        await vi.advanceTimersByTimeAsync(200);
        if (Date.now() - lastBlockAt >= 12_000) {
            sc.node.mine({ include: [] });
            lastBlockAt = Date.now();
        }
    }
}

export async function lockHolder(sc: Scenario): Promise<string | null> {
    const { nonceLockHolderOp } = await import('../../../../src/infra/concurrency/nonceAuthority.ts');
    return nonceLockHolderOp(sc.chain, sc.wallet.address);
}
