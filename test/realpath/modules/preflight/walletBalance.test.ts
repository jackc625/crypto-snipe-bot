// test/realpath/modules/preflight/walletBalance.test.ts
// The preflight wallet balance check (src/risk/walletFloor.ts checkWalletBalance, exported through
// src/ops/preflight/index.ts; OPS-LIVE-02, D-BALANCE-FLOOR): the wallet must hold at least
//   snipeAmount x MAX_OPEN_POSITIONS + gasBuffer
// in the chain's native currency, all in exact wei.
//
// Phase 28 plan 28-28 Task 3 (TEST-06, D-07, D-10): moved here from test/unit/preflight/walletBalance.test.ts,
// which faked the database module, the transaction manager, the notifier and the logger, cast a hand-built chain
// with a getBalance fake to the chain type, and wrote process.env directly. Here the real check runs on the
// scenario's ETH chain context: the balance is the fake node's eth_getBalance answer for the bot's wallet, the snipe
// amount and gas buffer are the chain registry's values from ETH_SNIPE_AMOUNT and ETH_GAS_BUFFER, and
// MAX_OPEN_POSITIONS is read by the check; all three through the scenario overrides.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { parseEther } from 'ethers';
import { createScenario, stepFor, stepUntil, type Scenario } from '../../harness/world.ts';
import type { PreflightChain, PreflightResult } from '../../../../src/ops/preflight/index.ts';

const TEST_TIMEOUT_MS = 60_000;

interface WalletWorld {
    sc: Scenario;
    /** The real check on the scenario's chain, under virtual time. */
    check: () => Promise<PreflightResult>;
    /** Set the wallet's balance on the node, then let ethers' 250 ms request cache of an earlier read expire. */
    fund: (wei: bigint) => Promise<void>;
}

/** An ETH scenario with the old file's settings (snipe 0.003, gas buffer 0.005, one open position) unless overridden. */
async function walletWorld(overrides: Record<string, string> = {}): Promise<WalletWorld> {
    const sc = await createScenario({
        chain: 'eth',
        dexType: 'v2',
        overrides: { ETH_SNIPE_AMOUNT: '0.003', ETH_GAS_BUFFER: '0.005', MAX_OPEN_POSITIONS: '1', ...overrides },
    });
    const { checkWalletBalance } = await import('../../../../src/ops/preflight/index.ts');
    const chain: PreflightChain = { ...sc.ctx.chain, httpProvider: sc.ctx.httpProvider, wallet: sc.ctx.wallet };
    return {
        sc,
        check: () => stepUntil(checkWalletBalance(chain)),
        fund: async (wei) => {
            sc.node.setBalance(sc.wallet.address, wei);
            await stepFor(1_000);
        },
    };
}

/** The node's eth_getBalance reads of the bot's wallet. */
function walletReads(sc: Scenario): number {
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.callLog.filter((c) => c.method === 'eth_getBalance' && String((c.params as unknown[])[0]).toLowerCase() === wallet).length;
}

describe('checkWalletBalance on the real path', () => {
    it('passes (passed: true) when balance > floor (eth 0.01 > 0.008 ETH floor at MAX_OPEN_POSITIONS=1)', { timeout: TEST_TIMEOUT_MS }, async () => {
        const w = await walletWorld();
        await w.fund(parseEther('0.01'));
        const result = await w.check();
        expect(result.passed).toBe(true);
        expect(result.check).toBe('wallet-balance');
        expect(result.reason).toBeUndefined();
        expect(result.details).toMatchObject({ balance: '0.01', floor: '0.008' });
        expect(walletReads(w.sc), 'the balance was read from the node').toBe(1);
    });

    it('fails (passed: false) when balance < floor and emits structured payload + reason', { timeout: TEST_TIMEOUT_MS }, async () => {
        const w = await walletWorld();
        await w.fund(parseEther('0.001'));
        const result = await w.check();
        expect(result).toEqual({
            chain: 'eth',
            check: 'wallet-balance',
            passed: false,
            reason: 'wallet balance below floor: 0.001 < 0.008 ETH',
            details: {
                balance: '0.001',
                floor: '0.008',
                snipeAmount: '0.003',
                maxOpenPositions: 1,
                gasBuffer: '0.005',
                chainNativeCurrency: 'ETH',
            },
        });
    });

    it('passes at boundary (balance === floor exactly, e.g. eth 0.008 === 0.008 ETH at MAX=1)', { timeout: TEST_TIMEOUT_MS }, async () => {
        const w = await walletWorld();
        await w.fund(parseEther('0.008'));
        expect((await w.check()).passed).toBe(true);
    });

    it('consumes gasBuffer override (ETH_GAS_BUFFER=0.010 → chain.gasBuffer is read into floor)', { timeout: TEST_TIMEOUT_MS }, async () => {
        const w = await walletWorld({ ETH_GAS_BUFFER: '0.010' });
        // floor = 0.003 x 1 + 0.010 = 0.013 ETH: just under it fails, at it passes.
        await w.fund(parseEther('0.012'));
        const result = await w.check();
        expect(result.passed).toBe(false);
        expect(result.details).toMatchObject({ gasBuffer: '0.010', floor: '0.013' });
        await w.fund(parseEther('0.013'));
        expect((await w.check()).passed).toBe(true);
    });

    it('consumes MAX_OPEN_POSITIONS env (MAX=3 → floor = 0.003 × 3 + 0.005 = 0.014 ETH)', { timeout: TEST_TIMEOUT_MS }, async () => {
        const w = await walletWorld({ MAX_OPEN_POSITIONS: '3' });
        await w.fund(parseEther('0.013'));
        const result = await w.check();
        expect(result.passed).toBe(false);
        expect(result.details).toMatchObject({ maxOpenPositions: 3, floor: '0.014' });
        await w.fund(parseEther('0.014'));
        expect((await w.check()).passed).toBe(true);
    });

    it('uses ethers.parseEther precision (0.003 + 0.005 → exact 8e15 wei BigInt, not 0.00799999...)', { timeout: TEST_TIMEOUT_MS }, async () => {
        const w = await walletWorld();
        const exactFloorWei = 8_000_000_000_000_000n;
        await w.fund(exactFloorWei);
        expect((await w.check()).passed).toBe(true);
        await w.fund(exactFloorWei - 1n);
        expect((await w.check()).passed).toBe(false);
    });
});
