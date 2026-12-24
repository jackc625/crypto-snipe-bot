// test/unit/mevStrategies/gasMath.test.ts
// Phase 28 plan 28-49 (TEST-09, AC-33): src/submission/mev/gasMath.ts on the values and node answers the real-path cases do
// not reach: a chain with no gas-price ceiling, the tip clamp, and the fee-market reads a node answers with no usable
// price. The reads go through a real JsonRpcProvider on a loopback node (test/helpers/loopbackRpc.ts), because the
// real-path fake node cannot answer a malformed gas price or no head block. The log sink and the alert are the
// function's own injected ones.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { computeAffordablePriorityFee, gasPriceCeiling, latestFeeMarket } from '../../../src/submission/mev/gasMath.ts';
import { startLoopbackRpc, type LoopbackRpc, type RpcReply } from '../../helpers/loopbackRpc.ts';
import { STRATEGY_CHAIN } from '../../helpers/strategyChain.ts';

const G = 1_000_000_000n;

let node: LoopbackRpc;
let answer: RpcReply = { result: null };

beforeAll(async () => {
    node = await startLoopbackRpc(() => answer);
});

afterAll(async () => {
    await node.close();
});

function sink() {
    return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

describe('gasPriceCeiling', () => {
    it('refuses a chain whose ceiling is missing or 0, naming the key of the leg', () => {
        const none = structuredClone(STRATEGY_CHAIN.eth);
        Reflect.deleteProperty(none.gas, 'maxGasPriceWei');
        none.gas.antiRugMaxGasPriceWei = 0n;
        expect(() => gasPriceCeiling(none, 'buy')).toThrow('The total gas-price ceiling ETH_MAX_GAS_PRICE_GWEI is not configured on eth');
        expect(() => gasPriceCeiling(none, 'antirug-sell')).toThrow('The total gas-price ceiling ETH_ANTIRUG_MAX_GAS_PRICE_GWEI is not configured on eth');
    });
});

describe('computeAffordablePriorityFee', () => {
    it('holds the tip at the ceiling when the wallet could pay more, and refuses a buy with a gas limit of 0', () => {
        const inputs = {
            desiredPriorityFeeWei: 40n * G,
            ceilingWei: 25n * G,
            walletBalanceWei: 10n ** 18n,
            snipeValueWei: 0n,
            baseFeeWei: 2n * G,
            buyGasLimit: 200_000n,
            sellGasLimit: 300_000n,
            reserveSellGas: false,
            sellPriorityReserveWei: 0n,
            l1ExitFeeWei: 0n,
        };
        expect(computeAffordablePriorityFee(inputs)).toMatchObject({ affordable: true, priorityFeeWei: 25n * G });
        expect(computeAffordablePriorityFee({ ...inputs, buyGasLimit: 0n })).toEqual({ affordable: false, priorityFeeWei: 0n, affordabilityBoundWei: 0n });
    });
});

describe('latestFeeMarket', () => {
    it('legacy: refuses and alerts when eth_gasPrice fails, is no number or is negative; a gas price of 0 is a price', async () => {
        const read = (alert: (msg: string) => Promise<void>) =>
            latestFeeMarket({ chain: STRATEGY_CHAIN.bsc, httpProvider: node.provider(56) }, { alert, logSink: sink() });
        const refusals: [RpcReply, RegExp][] = [
            [{ error: { code: -32000, message: 'node busy' } }, /^Fee read refused on bsc: eth_gasPrice failed \(.*node busy.*\)\. Nothing is priced/s],
            [{ result: 'cheap' }, /^Fee read refused on bsc: eth_gasPrice answered a non-number \(cheap\)\. Nothing is priced/],
            [{ result: '-5' }, /^Fee read refused on bsc: eth_gasPrice answered a negative value \(-5\)\. Nothing is priced/],
        ];
        for (const [reply, text] of refusals) {
            answer = reply;
            const alert = vi.fn<(msg: string) => Promise<void>>(async () => undefined);
            await expect(read(alert)).rejects.toMatchObject({ op: 'mev.fee.gasprice-unavailable', message: expect.stringMatching(text) as string });
            expect(alert.mock.calls).toEqual([[expect.stringMatching(text)]]);
            expect(alert.mock.calls).toEqual([[expect.stringMatching(/check the chain's RPC \(eth_gasPrice must answer\)\.$/)]]);
        }
        answer = { result: '0x0' };
        expect(await read(async () => undefined)).toEqual({ kind: 'legacy', gasPriceWei: 0n });
        expect(node.calls.filter((c) => c.method === 'eth_gasPrice').map((c) => c.params)).toEqual([[], [], [], []]);
    });

    it('eip1559: refuses when the node has no latest block, with or without an alert, also when the alert cannot be sent', async () => {
        answer = { result: null };
        const refusal = {
            op: 'mev.fee.basefee-unavailable',
            message:
                'Fee read refused on eth: the node answered no latest block. Nothing is priced or sent this attempt (fail closed); ' +
                "check the chain's RPC (an EIP-1559 chain must serve blocks with baseFeePerGas).",
        };
        const quiet = sink();
        await expect(latestFeeMarket({ chain: STRATEGY_CHAIN.eth, httpProvider: node.provider() }, { logSink: quiet })).rejects.toMatchObject(refusal);
        expect(quiet.error).toHaveBeenCalledTimes(1);

        const log = sink();
        const err = new Error('alert channel down');
        const alert = async () => Promise.reject(err);
        await expect(latestFeeMarket({ chain: STRATEGY_CHAIN.eth, httpProvider: node.provider() }, { alert, logSink: log })).rejects.toMatchObject(refusal);
        expect(log.error.mock.calls.map(([fields]: unknown[]) => fields).slice(1)).toEqual([{ op: 'mev.fee.basefee-unavailable', chain: 'eth', err }]);
    });
});
