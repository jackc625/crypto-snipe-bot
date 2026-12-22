// test/realpath/modules/submission/gasMultiplier.test.ts
// Phase 28 plan 28-40 (D-07, D-10): the gasMultiplier argument of MevStrategy.sendTransaction reaches the signed
// transaction, elevating the bid toward the leg's tip ceiling and never past it (Phase 19 Gap-1; CR-01: the clamp
// min(ceiling, affordability bound) is the final authority). Moved from test/unit/mevStrategies/gasMultiplier.test.ts
// (Tests 7 to 10), whose cases gave the strategies a hand-built provider and wallet cast to JsonRpcProvider and
// Wallet. Here each strategy is the bot's own (createMevStrategy on the scenario's chain), it signs with the
// scenario's real wallet and reads the fees from the fake node through the real provider; the signed transaction is
// read where the node received it. The pure applyGasMultiplier cases stay in the unit file.
//
// As in the unit cases: MEV_BUY_MAX_PRIORITY_FEE_GWEI is 5 (the buy-leg tip ceiling these sends clamp to) and the
// chain's total gas-price ceilings are non-binding (test/helpers/strategyChain.ts NON_BINDING_GAS_CEILINGS), so the
// tip ceiling is the clamp under test. The fee market each case names is the node's: an EIP-1559 case mines a block
// with the base fee and answers the priority fee; a legacy case answers the gas price.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { Interface, parseEther, type Transaction } from 'ethers';
import { must } from '../../../helpers/must.ts';
import { NON_BINDING_GAS_CEILINGS } from '../../../helpers/strategyChain.ts';
import { encodeResult, labelAddress } from '../../harness/chain.ts';
import { createScenario, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { drive, graphModules, publicSends, underLock } from './sendRun.ts';

const G = 1_000_000_000n;
const DEAD = '0x000000000000000000000000000000000000dEaD';
const TARGET = labelAddress('submission-gas-multiplier.target');
// An approve the target answers `true` to (the strategies simulate before they send).
const SEND = { to: TARGET, data: new Interface(['function approve(address,uint256)']).encodeFunctionData('approve', [DEAD, 1n]), gasLimit: 200_000n };

/** A funded scenario on `chain` with the buy-leg tip ceiling at 5 gwei and non-binding total gas-price ceilings. */
async function scenario(chain: 'base' | 'bsc', gasType?: 'legacy'): Promise<Scenario> {
    const sc = await createScenario({ chain, dexType: 'v2', overrides: { MEV_BUY_MAX_PRIORITY_FEE_GWEI: '5' } });
    sc.node.setBalance(sc.wallet.address, parseEther('10'));
    sc.node.setRead(TARGET, 'approve(address,uint256)', () => encodeResult(['bool'], [true]));
    sc.ctx.chain.gas = { ...sc.ctx.chain.gas, ...NON_BINDING_GAS_CEILINGS, ...(gasType ? { type: gasType } : {}) };
    return sc;
}

/** Send SEND through the chain's own strategy with `gasMultiplier`; the transaction the node received, the send then mined and ended. */
async function sendAndRead(sc: Scenario, route: 'public' | 'bloxroute', gasMultiplier?: number): Promise<Transaction> {
    const { tx } = await graphModules();
    const strategy = tx.createMevStrategy(sc.ctx.chain);
    const send = await underLock(sc, () => strategy.sendTransaction({ ...SEND }, sc.ctx.wallet, sc.ctx.httpProvider, 0, gasMultiplier));
    const received = (): string[] => (route === 'public' ? publicSends(sc) : sc.node.submitted.filter((s) => s.route === 'bloxroute').map((s) => s.hash));
    await stepUntilTrue(() => received().length === 1, { what: 'the signed transaction reaching the node', maxSteps: 20_000 });
    const h = must(received()[0], 'the signed transaction');
    const signed = must(
        sc.node.submitted.find((s) => s.hash === h),
        'the received transaction',
    ).tx;
    sc.node.mine({ include: [h] });
    await drive(sc, () => send.done(), 'the send ending');
    expect(send.value()).toBe(h);
    return signed;
}

describe('PassthroughMevStrategy applies gasMultiplier (Base)', () => {
    it('Test 7: gasMultiplier=2.0 elevates the bid toward, but never past, the 5-gwei ceiling on an EIP-1559 chain', { timeout: 60_000 }, async () => {
        // The node's fee data: base fee 23.5 gwei and priority 3 gwei (maxFeePerGas 50 = 2 x base + priority).
        const sc = await scenario('base');
        sc.node.mine({ baseFeePerGas: 23_500_000_000n });
        sc.node.setFees({ maxPriorityFeePerGas: 3n * G });
        const t = await sendAndRead(sc, 'public', 2.0);
        // desired = 3 gwei x 2 = 6 gwei, clamped to the 5-gwei ceiling (CR-01: pre-fix this was 6 gwei).
        expect(t.maxPriorityFeePerGas).toBe(5n * G);
        // maxFee = 2 x base 23.5 (47) + the clamped priority 5 = 52 gwei (pre-fix 100 gwei).
        expect(t.maxFeePerGas).toBe(52n * G);
        expect(must(t.maxPriorityFeePerGas, 'the priority fee') <= must(t.maxFeePerGas, 'the max fee')).toBe(true);
        expect(must(t.maxPriorityFeePerGas, 'the priority fee') <= 5n * G).toBe(true);
    });

    it('Test 8: gasMultiplier=undefined uses the raw chain priority when it is below the ceiling', { timeout: 60_000 }, async () => {
        const sc = await scenario('base');
        sc.node.mine({ baseFeePerGas: 23_500_000_000n });
        sc.node.setFees({ maxPriorityFeePerGas: 3n * G });
        const t = await sendAndRead(sc, 'public');
        expect(t.maxPriorityFeePerGas).toBe(3n * G);
        expect(t.maxFeePerGas).toBe(50n * G);
    });

    // Plan 24-12 (AUD-TX-007): a legacy fee market is the chain's configured gas type; it prices from eth_gasPrice.
    it('Test 9: gasMultiplier=2.0 on a legacy fee market bids the gas price + the ceiling-clamped priority', { timeout: 60_000 }, async () => {
        // gasPrice 4 gwei x 2 = 8; the competitive floor 8 - 4 = 4 gwei is below the 5-gwei ceiling: 4 + 4 = 8 gwei.
        const sc = await scenario('base', 'legacy');
        sc.node.setFees({ legacy: true, gasPrice: 4n * G });
        const t = await sendAndRead(sc, 'public', 2.0);
        expect(t.gasPrice).toBe(8n * G);
    });

    it('Test 9b (CR-01): a legacy fee market CLAMPS the bid to the ceiling when the 2x chain rate exceeds it', { timeout: 60_000 }, async () => {
        // gasPrice 50 gwei x 2 = 100; the floor 100 - 50 = 50 gwei is clamped to 5: 50 + 5 = 55 gwei, not 100.
        const sc = await scenario('base', 'legacy');
        sc.node.setFees({ legacy: true, gasPrice: 50n * G });
        const t = await sendAndRead(sc, 'public', 2.0);
        expect(t.gasPrice).toBe(55n * G);
        expect(must(t.gasPrice, 'the gas price') - 50n * G <= 5n * G).toBe(true);
    });
});

describe('BloxrouteMevStrategy applies gasMultiplier (BSC)', () => {
    it('Test 10: gasMultiplier=2.0 elevates the BSC gas price toward the bid but CLAMPS to the 5-gwei ceiling (CR-01)', { timeout: 60_000 }, async () => {
        // gasPrice 50 gwei x 2 = 100; the floor 50 gwei is clamped to 5: 50 + 5 = 55 gwei (pre-fix 100 gwei).
        const sc = await scenario('bsc');
        sc.node.setFees({ legacy: true, gasPrice: 50n * G });
        const t = await sendAndRead(sc, 'bloxroute', 2.0);
        expect(t.gasPrice).toBe(55n * G);
        expect(must(t.gasPrice, 'the gas price') - 50n * G <= 5n * G).toBe(true);
    });
});
