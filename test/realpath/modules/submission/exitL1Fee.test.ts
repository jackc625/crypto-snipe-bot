// test/realpath/modules/submission/exitL1Fee.test.ts
// Phase 28 plan 28-49 (TEST-09, AC-33): the L1 data fee of the exit on Base (src/submission/mev/gasMath.ts exitL1FeeWei),
// read by the scenario's real provider from the GasPriceOracle the fake node answers: which sell it is priced for, and
// what the refusal says when the oracle reverts. That a refused read stops the buy is asserted in
// test/realpath/triage/AUD-TX-021.test.ts. The log sink and the alert are the function's own injected ones.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it, vi } from 'vitest';
import { Interface, Transaction } from 'ethers';
import { exitL1FeeWei } from '../../../../src/submission/mev/gasMath.ts';
import { encodeResult, revertReason } from '../../harness/chain.ts';
import { createScenario, stepFor, stepUntil } from '../../harness/world.ts';

/** The GasPriceOracle predeploy on Base (OP Stack). */
const L1_ORACLE = '0x420000000000000000000000000000000000000F';
const SELL = new Interface([
    'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
]);

describe('exitL1FeeWei on base', () => {
    it('is what the oracle answers for a sell of the largest size the bot can send', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'base', dexType: 'v2' });
        let priced = '';
        sc.node.setRead(L1_ORACLE, 'getL1Fee(bytes)', (call) => {
            priced = String(call.args[0]);
            return encodeResult(['uint256'], [123n]);
        });
        expect(await stepUntil(exitL1FeeWei(sc.ctx))).toBe(123n);

        const word = (1n << 255n) - 1n;
        const addr = '0x' + 'ff'.repeat(20);
        const sell = Transaction.from(priced);
        expect([sell.type, sell.chainId, sell.nonce, sell.gasLimit, sell.value]).toEqual([2, 8453n, 0xffffffff, sc.ctx.chain.gas.maxGasLimit, 0n]);
        expect([sell.maxFeePerGas, sell.maxPriorityFeePerGas]).toEqual([0xffffffffffffn, 0xffffffffffffn]);
        expect(sell.data).toBe(SELL.encodeFunctionData('swapExactTokensForETHSupportingFeeOnTransferTokens', [word, word, [addr, addr], addr, word]));
    });

    it(
        "refuses with the oracle's own reason, cut to 160 characters, with or without an alert, also when the alert cannot be sent",
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'base', dexType: 'v2' });
            const refusal = (why: string) => ({
                op: 'mev.fee.l1fee-unavailable',
                message:
                    `MEV submit unaffordable on base: the L1 data fee of the exit could not be read from the GasPriceOracle (${L1_ORACLE}: ${why}). ` +
                    'The buy is refused rather than ignoring the fee (fail closed); check the chain RPC.',
            });
            sc.node.setRead(L1_ORACLE, 'getL1Fee(bytes)', revertReason('paused'));
            const quiet = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
            await expect(stepUntil(exitL1FeeWei(sc.ctx, { logSink: quiet }))).rejects.toMatchObject(refusal('execution reverted: "paused"'));
            expect(quiet.error).toHaveBeenCalledTimes(1);

            await stepFor(1_000); // past ethers' 250 ms request cache
            const reason = 'x'.repeat(200);
            sc.node.setRead(L1_ORACLE, 'getL1Fee(bytes)', revertReason(reason));
            const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
            const err = new Error('alert channel down');
            const alert = async () => Promise.reject(err);
            await expect(stepUntil(exitL1FeeWei(sc.ctx, { alert, logSink: log }))).rejects.toMatchObject(
                refusal(`execution reverted: "${reason}"`.slice(0, 160)),
            );
            expect(log.error.mock.calls.map(([fields]: unknown[]) => fields).slice(1)).toEqual([{ op: 'mev.fee.l1fee-unavailable', chain: 'base', err }]);
        },
    );

    it('refuses when the oracle is not answered within RPC_TIMEOUT_MS, and says so', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'base', dexType: 'v2' });
        const silent = sc.node.hold('eth_call', { to: L1_ORACLE });
        await expect(stepUntil(exitL1FeeWei(sc.ctx), { stepMs: 100, maxSteps: 1_000 })).rejects.toMatchObject({
            op: 'mev.fee.l1fee-unavailable',
            message: expect.stringMatching(/GasPriceOracle \(\S+: RPC timeout after 15000ms: L1 data fee \(base\)\)/) as unknown,
        });
        expect(silent.heldCount).toBe(1);
    });
});
