// test/realpath/triage/AUD-EXIT-044.test.ts
// Phase 24 plan 24-27 Task 1 (AUD-EXIT-044, 24-REVIEW.md IN-11; ruling D-258, enforcing D-28's deferred note):
// on a chain whose MEV strategy is passthrough (Base and Arbitrum in src/chainRegistry.ts; BSC uses the
// bloXroute relay), the anti-rug "private" sell (ANTIRUG_PRIVATE_MIN_OUT, amountOutMin 0) goes through that
// strategy, which is a public submission at amountOutMin 0. D-28 deferred that until those chains are
// revisited, but no code gate enforces it: a boot with such a chain enabled starts.
//
// Claims, on the real path: the real in-process boot (fixtures/AUD-ANTIRUG-017-boot.ts bootOnce, the
// src/bot.ts startMultiChainBot of the scenario's graph) with the scenario's chain enabled.
//   - passthrough-chain-boots-base (the reviewer's case): a Base scenario. Correct (D-258): the boot is
//     refused, naming the chain and D-28. Observed: the bot starts.
//   - passthrough-chain-boots-arb: the same on Arbitrum.
// Only the code change that implements the D-28 revisit lifts the refusal, never a setting (D-258).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything (bootOnce's
// process.exit recorder is the AC-02 mock gate's permitted spy).

import { describe, expect, it } from 'vitest';
import { knownBug } from '../harness/knownBug';
import { createScenario } from '../harness/world';
import { BOOT_OVERRIDES, deployBootContracts } from './fixtures/AUD-API-002-restart';
import { bootOnce } from './fixtures/AUD-ANTIRUG-017-boot';

describe('AUD-EXIT-044: a boot with a passthrough chain enabled starts, and that chain\'s anti-rug private sell is a public 0-floor send', () => {
    it('passthrough-chain-boots-base: a boot with Base enabled is refused, naming the chain and D-28', { timeout: 120_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'base', dexType: 'v2', overrides: { ...BOOT_OVERRIDES } });
        expect(sc.ctx.chain.mevStrategy).toBe('passthrough');
        deployBootContracts(sc);
        const boot = await bootOnce(sc);

        // closes-finding: AUD-EXIT-044
        knownBug(ctx, 'AUD-EXIT-044', {
            claim: 'passthrough-chain-boots-base',
            correct: { refused: true, namesChain: true, namesD28: true },
            observed: { refused: false, namesChain: false, namesD28: false },
            actual: { refused: boot.refused !== null, namesChain: /\bbase\b/.test(boot.refused ?? ''), namesD28: (boot.refused ?? '').includes('D-28') },
            expectedPlain: 'The boot is refused while Base is enabled: its anti-rug private sell would be a public send at amountOutMin 0 (D-28, D-258).',
            actualPlain: 'The bot starts with Base enabled, so a Base anti-rug exit sends a public sell with no floor.',
        });
        expect(boot.exitCalls).toEqual([]);
    });

    it('passthrough-chain-boots-arb: a boot with Arbitrum enabled is refused, naming the chain and D-28', { timeout: 120_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'arb', dexType: 'v2', overrides: { ...BOOT_OVERRIDES } });
        expect(sc.ctx.chain.mevStrategy).toBe('passthrough');
        deployBootContracts(sc);
        const boot = await bootOnce(sc);

        // closes-finding: AUD-EXIT-044
        knownBug(ctx, 'AUD-EXIT-044', {
            claim: 'passthrough-chain-boots-arb',
            correct: { refused: true, namesChain: true, namesD28: true },
            observed: { refused: false, namesChain: false, namesD28: false },
            actual: { refused: boot.refused !== null, namesChain: /\barb\b/.test(boot.refused ?? ''), namesD28: (boot.refused ?? '').includes('D-28') },
            expectedPlain: 'The boot is refused while Arbitrum is enabled: its anti-rug private sell would be a public send at amountOutMin 0 (D-28, D-258).',
            actualPlain: 'The bot starts with Arbitrum enabled, so an Arbitrum anti-rug exit sends a public sell with no floor.',
        });
        expect(boot.exitCalls).toEqual([]);
    });
});
