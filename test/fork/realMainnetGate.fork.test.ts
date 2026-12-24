// test/fork/realMainnetGate.fork.test.ts
// Phase 21 plan 21-02 Task 1 — meta-test for the EXIT-LIVE-08 test-safety gate.
//
// Proves the per-test decorator `requireRealMainnetGate` behaves correctly at the trust boundary
// (D-GATE-BOTH-LAYERS layer b). Plan 25-06 deleted the boolean predicate isHardhatFork and its cases here: every
// fork file now uses the throwing gate (test/unit/forkHarnessGuards.test.ts also drives the gate against a loopback
// chainId-1 node). The observable effect (D-04) is a thrown Error vs a resolved promise.
//
// The providers are real ethers JsonRpcProviders with a fixed network (helpers/forkChain.ts offlineProvider, plan
// 28-30): getNetwork() answers the chosen chainId without a request, and nothing is sent, so this file connects to
// no node (it lives in the `fork` project, whose globalSetup starts the Hardhat node for the other fork files).
// ALLOW_REAL_MAINNET is stubbed per case and restored after each (vi.stubEnv / vi.unstubAllEnvs).

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ethers } from 'ethers';
import { requireRealMainnetGate, FORK_ONLY_TEST_KEY } from './helpers/realMainnetGate.ts';
import { offlineProvider } from './helpers/forkChain.ts';

describe('Phase 21 plan 21-02 — EXIT-LIVE-08 real-mainnet gate (D-GATE-BOTH-LAYERS layer b)', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    describe('requireRealMainnetGate (the per-test decorator)', () => {
        it('THROWS when chainId === 1 and ALLOW_REAL_MAINNET is unset', async () => {
            vi.stubEnv('ALLOW_REAL_MAINNET', undefined);
            await expect(requireRealMainnetGate(offlineProvider(1))).rejects.toThrow(/chainId 1 \(mainnet\) without ALLOW_REAL_MAINNET=1/);
        });

        it('does NOT throw when chainId is 31337 (the local fork) — gate unset', async () => {
            vi.stubEnv('ALLOW_REAL_MAINNET', undefined);
            await expect(requireRealMainnetGate(offlineProvider(31337))).resolves.toBeUndefined();
        });

        it('does NOT throw when chainId === 1 but ALLOW_REAL_MAINNET === "1" (explicit opt-in)', async () => {
            vi.stubEnv('ALLOW_REAL_MAINNET', '1');
            await expect(requireRealMainnetGate(offlineProvider(1))).resolves.toBeUndefined();
        });

        it('STILL throws when chainId === 1 and ALLOW_REAL_MAINNET is set to a non-"1" value', async () => {
            // Only an exact '1' opts in; '0'/'true'/etc. must NOT bypass the guard.
            vi.stubEnv('ALLOW_REAL_MAINNET', '0');
            await expect(requireRealMainnetGate(offlineProvider(1))).rejects.toThrow(/ALLOW_REAL_MAINNET=1/);
        });
    });

    describe('FORK_ONLY_TEST_KEY (D-TEST-WALLET-FORKONLY)', () => {
        it('is the Hardhat default account #0 throwaway key (never the prod wallet)', () => {
            // Checked by the account it signs as (the public Hardhat #0 address), so the key is written only in
            // helpers/realMainnetGate.ts (AUD-TESTI-018).
            expect(new ethers.Wallet(FORK_ONLY_TEST_KEY).address).toBe('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
        });
    });
});
