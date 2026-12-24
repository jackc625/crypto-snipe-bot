// test/realpath/triage/AUD-TX-010.test.ts
// Phase 24 plan 24-12 Task 4 (card OD-55, ruling D-17): AUD-TX-010, the MEV strategies always run the
// buy model. buildReconcileConfig(env, sellGasLimit, maxRetries) is called by every strategy with no
// leg, so a private sell is clamped at the BUY tip ceiling (MEV_BUY_MAX_PRIORITY_FEE_GWEI) and
// MEV_SELL_MAX_PRIORITY_FEE_GWEI is never applied; a sell still reserves gas for a further sell that
// does not exist; and the ceiling-hit text tells the operator to raise a shared tip-cap key that
// nothing reads. One claim per test, each through a real seam:
//   - sell-uses-buy-tip-ceiling: a private sell through the real escalatePrivateSell (the exit's
//     private leg), with the market tip (50 gwei) above both ceilings, the buy ceiling at its default
//     25 gwei and the sell ceiling set to 3 gwei: correct, the bid is capped at the sell ceiling (3
//     gwei); observed, at the buy ceiling (25 gwei);
//   - sell-reserves-further-sell: the same private sell, with a wallet that pays the sell's own gas
//     but not a further sell's reserve on top: correct, the sell is sent; observed, it is refused as
//     unaffordable before it is signed;
//   - alert-names-dead-knob: a buy through the real submitBuyTx whose tip is clamped at the buy
//     ceiling and is not included: correct, the ceiling-hit text names exactly one knob,
//     MEV_BUY_MAX_PRIORITY_FEE_GWEI, the one that bound it; observed, the shared tip-cap key, which
//     nothing reads.
//
// Plan 24-12 Task 4 fixed it (OD-55, D-17): the strategies price each send by its leg ('buy', 'sell',
// 'antirug-sell'): sells take the sell tip ceiling and reserve no further sell; the ceiling-hit text
// names the knob that bound the bid; the dead shared tip-cap key is deleted from the code,
// .env.example and test/.env.test. The three claims are converted to fixedBug; alert-names-dead-knob's
// correct is made stricter (the text names exactly the binding knob, so the deleted key's name never
// appears under test/; 24-14's preflight stale-key flag is where it returns).
// The sends are a plain transfer to the dead address (the strategy prices and signs any transaction
// the same way; the fee and the reserve are what is asserted, read from the relay's simulation body
// and the strategy's own log lines).
//
// Hold points (AUD-TX-028): nothing here holds a call. Only the harness mocks are in use.

import { describe, it, expect } from 'vitest';
import { Transaction, parseEther } from 'ethers';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { seamBuyIntent } from './fixtures/AUD-BUY-053-intent.ts';
import { must } from '../../helpers/must.ts';

const GWEI = 1_000_000_000n;
const DEAD = '0x000000000000000000000000000000000000dEaD';
const SELL_GAS = 200_000n;

function opEntry(op: string): Record<string, unknown> | undefined {
    return recordedLogs().find((l) => l.obj?.op === op)?.obj;
}

/** The fee fields of the first transaction the relay was asked to simulate. */
function firstSimulatedTx(sc: Scenario): Transaction | null {
    const call = sc.node.relay.find((r) => r.method === 'eth_callBundle');
    const raw = (call?.params as Array<{ txs?: string[] }> | undefined)?.[0]?.txs?.[0];
    return raw ? Transaction.from(raw) : null;
}

/** A private sell through the real escalatePrivateSell (one attempt), inside the wallet lock. */
async function privateSell(sc: Scenario): Promise<void> {
    const txManager = await import('../../../src/submission/txManager.ts');
    const nonceAuthority = await import('../../../src/infra/concurrency/nonceAuthority.ts');
    let settled = false;
    void nonceAuthority
        .withNonceLock(
            sc.ctx.chain.name,
            sc.wallet.address,
            () => txManager.escalatePrivateSell(async () => ({ to: DEAD, value: 0n, data: '0x', gasLimit: SELL_GAS }), sc.ctx, 1),
            { op: 'exit.sell' },
        )
        .then(
            () => void (settled = true),
            () => void (settled = true),
        );
    await stepUntilTrue(() => opEntry('mev.escalation.unaffordable') !== undefined || sc.node.relay.some((r) => r.method === 'eth_callBundle') || settled, {
        what: 'the private sell deciding',
        maxSteps: 20_000,
    });
    await stepFor(1_000);
}

describe('AUD-TX-010: the strategies always run the buy model (OD-55, D-17)', () => {
    it('sell-uses-buy-tip-ceiling: a private sell whose market tip exceeds both ceilings is bid at the buy ceiling, not the sell ceiling', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { MEV_SELL_MAX_PRIORITY_FEE_GWEI: '3' } });
        sc.node.setFees({ maxPriorityFeePerGas: 50n * GWEI });
        sc.node.mine({ include: [], baseFeePerGas: 20n * GWEI });
        sc.node.setBalance(sc.wallet.address, parseEther('10'));
        await stepFor(1_000);
        await privateSell(sc);
        const tx = firstSimulatedTx(sc);
        // closes-finding: AUD-TX-010
        fixedBug(ctx, 'AUD-TX-010', {
            claim: 'sell-uses-buy-tip-ceiling',
            correct: { sellTipWei: (3n * GWEI).toString() },
            actual: { sellTipWei: tx?.maxPriorityFeePerGas != null ? tx.maxPriorityFeePerGas.toString() : null },
        });
        expect(tx).not.toBeNull();
    });

    it('sell-reserves-further-sell: a private sell whose wallet pays its own gas but not a further sell reserve is refused as unaffordable', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        sc.node.mine({ include: [], baseFeePerGas: 20n * GWEI });
        await stepFor(1_000);
        const reconciliation = await import('../../../src/submission/mev/reconciliation.ts');
        const block = await stepUntil(sc.ctx.httpProvider.getBlock('latest'));
        const baseFee = block?.baseFeePerGas ?? 0n;
        const maxGasLimit = sc.ctx.chain.gas.maxGasLimit;
        const sellTip = reconciliation.buildReconcileConfig(process.env, maxGasLimit, 3, 'sell', sc.ctx.chain).maxPriorityFeeCeilingWei;
        // What a further sell's reserve would be (the eventual-sell reserve the buy leg keeps).
        const furtherSellReserve = reconciliation.computePublicExitReserveWei({
            baseFeeWei: baseFee,
            sellGasLimit: maxGasLimit,
            sellPriorityFeeWei: sellTip,
            l1FeeWei: 0n,
        });
        // Pays this sell's gas at the base fee, plus half a further sell's reserve.
        sc.node.setBalance(sc.wallet.address, SELL_GAS * baseFee + furtherSellReserve / 2n);
        await privateSell(sc);
        const unaffordable = opEntry('mev.escalation.unaffordable');
        // closes-finding: AUD-TX-010
        fixedBug(ctx, 'AUD-TX-010', {
            claim: 'sell-reserves-further-sell',
            correct: { refusedAsUnaffordable: false, sent: true },
            actual: { refusedAsUnaffordable: unaffordable !== undefined, sent: firstSimulatedTx(sc) !== null },
        });
        // Counterpart (old -> new, plan 24-12 Task 4): "the refusal reserved a further sell at
        // maxGasLimit" -> no refusal line, and the sell went to the relay with its own gas limit.
        expect(unaffordable).toBeUndefined();
        expect(must(firstSimulatedTx(sc), 'firstSimulatedTx(sc)').gasLimit).toBe(SELL_GAS);
    });

    it('alert-names-dead-knob: a buy not included at its tip ceiling is reported naming a shared tip-cap key that nothing reads, not the buy ceiling that bound it', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        sc.node.setFees({ maxPriorityFeePerGas: 50n * GWEI });
        sc.node.mine({ include: [], baseFeePerGas: 20n * GWEI });
        sc.node.setBalance(sc.wallet.address, parseEther('10'));
        await stepFor(1_000);
        let settled = false;
        // A buy through the real buy seam, never included. Plan 24-25 Task 2 (AUD-BUY-053): with its
        // write-ahead intent (was: no intent row, the seam's plain path, now deleted).
        void sc.graph.bot
            .submitBuyTx(
                sc.ctx,
                async () => ({ to: DEAD, value: parseEther('0.01'), data: '0x', gasLimit: 100_000n }),
                undefined,
                seamBuyIntent(sc, parseEther('0.01')),
            )
            .then(
                () => void (settled = true),
                () => void (settled = true),
            );
        await stepUntilTrue(() => settled || opEntry('mev.escalation.ceiling-hit') !== undefined, {
            what: 'the buy escalation ending at its ceiling',
            maxSteps: 60_000,
        });
        const line = recordedLogs().find((l) => l.obj?.op === 'mev.escalation.ceiling-hit');
        const text = line?.msg ?? '';
        // closes-finding: AUD-TX-010
        fixedBug(ctx, 'AUD-TX-010', {
            claim: 'alert-names-dead-knob',
            correct: { knobsNamed: ['MEV_BUY_MAX_PRIORITY_FEE_GWEI'] },
            actual: { knobsNamed: text.match(/MEV_[A-Z_]+_GWEI/g) ?? [] },
        });
        // Counterpart (plan 24-12 Task 4): the line also names its leg and what bound the bid.
        expect(line).toBeDefined();
        expect([line?.obj?.leg, line?.obj?.boundBy]).toEqual(['buy', 'MEV_BUY_MAX_PRIORITY_FEE_GWEI']);
    });
});
