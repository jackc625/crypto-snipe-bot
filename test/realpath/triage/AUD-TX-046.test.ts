// test/realpath/triage/AUD-TX-046.test.ts
// Phase 24 plan 24-26 Task 5 (AUD-TX-046, 24-REVIEW.md IN-22): every strategy passes `undefined` as the
// alert of the shared helper src/utils/mevStrategies/reconciliation.ts submitWithReconciliation
// (flashbots.ts, passthrough.ts, bloxroute.ts), so the helper's D-ALERTS outcomes (mined-but-reverted,
// landed-not-ours, ceiling-hit, budget-exhausted, unaffordable) are only logged: the operator is never
// told.
//
// Claim landed-not-ours-never-alerted, on the real path: a BSC buy through the real strategy dispatch
// (src/utils/txManager.ts sendTxWithRetry, the call src/bot.ts submitBuyTx makes; its handle carries the
// chain's finality alert, sendCtxAlert) under the graph's real withNonceLock. Once the relay accepted the
// first attempt, another transaction of the wallet at the same nonce (a 1 wei transfer, as from another
// tool holding the key) is mined; an empty block follows every 3 s of fake time until the send ends
// (bounded at 3 minutes). Correct: the send fails, and the operator gets the helper's landed-not-ours
// alert ("was consumed by a different tx").
//
// Converted to fixedBug with the fix: every strategy hands the helper the send's finality alert, sent
// without being awaited.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, it } from 'vitest';
import { Contract, ethers } from 'ethers';
import { labelAddress } from '../harness/chain.ts';
import { recordedAlerts } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { ROUTER_ABI } from '../../../src/infra/abis.ts';
import { must } from '../../helpers/must.ts';
import { readNow } from '../../../src/infra/guardReads.ts';

const GWEI = 1_000_000_000n;
const OTHER = labelAddress('aud-tx-046.other-tool-target');

/** The snipe's V2 buy transaction builder for this scenario (60 s deadline). */
function buyBuilder(sc: Scenario<'v2'>): () => Promise<ethers.TransactionRequest> {
    const router = new Contract(sc.dex.routerAddress, ROUTER_ABI, sc.ctx.wallet);
    const amountIn = ethers.parseEther(sc.ctx.chain.snipeAmount);
    const deadline = Math.floor(Date.now() / 1000) + 60;
    return () =>
        sc.ctx.wallet.populateTransaction({
            to: sc.dex.routerAddress,
            data: router.interface.encodeFunctionData('swapExactETHForTokens', [0n, [sc.ctx.chain.wethAddress, sc.token], sc.ctx.wallet.address, deadline]),
            value: amountIn,
        });
}

describe("AUD-TX-046: the shared helper's alerts are a no-op at every strategy", () => {
    it(
        'landed-not-ours-never-alerted: a BSC buy whose nonce another transaction of the wallet consumed alerts the operator',
        { timeout: 300_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'bsc', dexType: 'v2' });
            const { node } = sc;
            const { withNonceLock } = await import('../../../src/infra/concurrency/nonceAuthority.ts');
            const { sendTxWithRetry } = await import('../../../src/submission/txManager.ts');
            let done = false;
            let value: unknown;
            withNonceLock(
                sc.ctx.chain.name,
                sc.wallet.address,
                () => sendTxWithRetry(buyBuilder(sc), sc.ctx, undefined, undefined, undefined, undefined, { leg: 'buy' }),
                { op: 'buy.snipe' },
            ).then(
                (v) => {
                    done = true;
                    value = v;
                },
                (e: unknown) => {
                    done = true;
                    value = e;
                },
            );
            await stepUntilTrue(() => node.submitted.length > 0, { what: 'the relay accepting the first attempt', maxSteps: 20_000 });
            const nonce = must(node.submitted[0], 'node.submitted[0]').tx.nonce;
            const raw = await sc.ctx.wallet.signTransaction({
                type: 0,
                chainId: BigInt(sc.ctx.chain.chainId),
                nonce,
                to: OTHER,
                value: 1n,
                data: '0x',
                gasLimit: 21_000n,
                gasPrice: 10n * GWEI,
            });
            node.mine({ include: [node.addForeignTransaction(raw)] });
            const end = Date.now() + 3 * 60_000;
            let next = Date.now() + 3_000;
            while (!readNow(() => done) && Date.now() < end) {
                await stepFor(250, 50);
                if (Date.now() >= next) {
                    node.mine({ include: [] });
                    next = Date.now() + 3_000;
                }
            }
            const alerted = recordedAlerts()
                .map((a) => a.message)
                .filter((m) => m.includes('was consumed by a different tx'));

            // closes-finding: AUD-TX-046
            fixedBug(ctx, 'AUD-TX-046', {
                claim: 'landed-not-ours-never-alerted',
                correct: { sendFailed: true, landedNotOursAlerted: true },
                // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
                actual: { sendFailed: done && value instanceof Error, landedNotOursAlerted: alerted.length > 0 },
            });
        },
    );
});
