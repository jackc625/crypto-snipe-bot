// test/unit/anti-rug/registryArm.test.ts
// Phase 25 plan 25-17 Task 2 (CLEAN-03, T-25-39): the anti-rug registry's late-bound arm.
//
// src/anti-rug/registry.ts is the state leaf the exit engine imports instead of the detector (import
// cycle 1). The reorg restore's re-registration must also arm the rug-log listener, which only the
// detector can do, so it goes through armAntiRugPosition, calling the registerAntiRugPosition the
// detector binds with bindAntiRugArm when it loads. These cases pin that the arm never fails silently:
// with nothing bound it rejects with code ANTIRUG_ARM_UNBOUND (the restore's catch turns that into the
// "anti-rug NOT re-armed" alert, pinned on the real path by test/realpath/antiRugArmUnbound.test.ts),
// and once bound it hands back the bound function's own promise with the caller's arguments.
//
// The registry is imported fresh after vi.resetModules, without the detector, so nothing is bound.

import { describe, expect, it, vi } from 'vitest';
import { initForTest } from '../../rails/initSetup.ts';

const ARGS = [{ chain: { name: 'eth' } }, { dexType: 'v2' }, '0xtoken', '0xpair', { kind: 'trade', tradeId: 7 }, null] as const;

async function freshRegistry(): Promise<typeof import('../../../src/anti-rug/registry.ts')> {
    vi.resetModules();
    await initForTest();
    return import('../../../src/anti-rug/registry.ts');
}

describe('anti-rug registry arm (plan 25-17)', () => {
    it('armAntiRugPosition with nothing bound rejects with an Error whose code is ANTIRUG_ARM_UNBOUND', async () => {
        const registry = await freshRegistry();
        const call = registry.armAntiRugPosition(...(ARGS as unknown as Parameters<typeof registry.armAntiRugPosition>));
        await expect(call).rejects.toBeInstanceOf(Error);
        await expect(call).rejects.toMatchObject({ code: 'ANTIRUG_ARM_UNBOUND' });
    });

    it('a bound arm is called with the caller arguments and its own promise is returned', async () => {
        const registry = await freshRegistry();
        const done = Promise.resolve();
        const arm = vi.fn<(...args: unknown[]) => Promise<void>>(() => done);
        registry.bindAntiRugArm(arm);
        const args = ARGS as unknown as Parameters<typeof registry.armAntiRugPosition>;
        expect(registry.armAntiRugPosition(...args)).toBe(done);
        expect(arm).toHaveBeenCalledTimes(1);
        expect(arm).toHaveBeenCalledWith(...args);
    });
});
