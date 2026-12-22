// test/realpath/triage/AUD-TX-077.test.ts
// Phase 28 plan 28-40 (NAC-7, AC-25; found by the receiptDecoder rewrite): src/submission/receiptDecoder.ts decodeReceipt
// records a null gas cost and warns when a receipt carries no gas price ("some chains/forks may return null gasPrice:
// record null instead of computing a wrong value"). Through real ethers that branch is never taken: a receipt with no
// effectiveGasPrice makes ethers look the transaction up for its gas price, and when that has none either, ethers'
// TransactionReceipt sets gasPrice to 0n (never null). So the decoder records gasCost "0" with no warning, the wrong
// value the guard was written to keep out. The unit case that asserted the null passed only on a hand-built provider
// that returned a receipt object with gasPrice null.
//
// The node answers the receipt with no effectiveGasPrice and the transaction with no gasPrice (FakeNode.failNext's
// whole-HTTP answers, ids 1 and 2: the first two requests of a fresh provider built as the bot builds one). Correct:
// gasCost null and the warning. Today: gasCost "0" and no warning.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, it } from 'vitest';
import { recordedLogs } from '../harness/capture.ts';
import { knownBug } from '../harness/knownBug.ts';
import { createScenario, stepUntil } from '../harness/world.ts';

const TX = '0x' + 'ab'.repeat(32);
const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
const WALLET = '0x1234567890abcdef1234567890abcdef12345678';
const WARNING = 'receipt.gasPrice is null/undefined, recording gasCost as null';

describe('AUD-TX-077: a receipt with no gas price is recorded with gas cost 0, not null', () => {
    it('missing-gas-price-recorded-as-zero: the decoder records gasCost "0" and no warning', { timeout: 60_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { buildHttpProvider } = await import('../../../src/infra/providers/index.ts');
        const { decodeReceipt } = await import('../../../src/submission/receiptDecoder.ts');
        const provider = buildHttpProvider(sc.ctx.chain.httpRpcUrl, sc.ctx.chain.chainId);
        const block = '0x' + 'b1'.repeat(32);
        const receipt = {
            transactionHash: TX,
            transactionIndex: '0x0',
            blockHash: block,
            blockNumber: '0x10',
            from: WALLET,
            to: WETH,
            contractAddress: null,
            cumulativeGasUsed: '0x249f0',
            gasUsed: '0x249f0',
            logsBloom: '0x' + '00'.repeat(256),
            type: '0x2',
            status: '0x1',
            logs: [],
        };
        sc.node.failNext('eth_getTransactionReceipt', { http: { status: 200, body: JSON.stringify({ jsonrpc: '2.0', id: 1, result: receipt }) } });
        sc.node.failNext('eth_getTransactionByHash', { http: { status: 200, body: JSON.stringify({ jsonrpc: '2.0', id: 2, result: { hash: TX } }) } });
        const before = recordedLogs().length;
        try {
            const result = await stepUntil(decodeReceipt(TX, provider, WETH, WALLET));
            const warned = recordedLogs()
                .slice(before)
                .some((l) => l.level === 'warn' && l.msg === WARNING);

            knownBug(ctx, 'AUD-TX-077', {
                claim: 'missing-gas-price-recorded-as-zero',
                correct: { gasCost: null, warned: true },
                observed: { gasCost: '0', warned: false },
                actual: { gasCost: result.gasCost, warned },
                expectedPlain: 'A receipt with no gas price is recorded with a null gas cost and a warning.',
                actualPlain: 'ethers fills the missing gas price with 0, so the gas cost is recorded as 0 with no warning.',
            });
        } finally {
            provider.destroy();
        }
    });
});
