// test/realpath/triage/AUD-TX-019.test.ts
// Phase 24 plan 24-12 Task 5 (card OD-55, ruling D-17): AUD-TX-019, no total ceiling on the gas
// price. The configured ceilings (MEV_BUY_MAX_PRIORITY_FEE_GWEI, MEV_SELL_MAX_PRIORITY_FEE_GWEI) cap
// only the priority fee; the strategies submit maxFeePerGas = 2 x the base fee + the tip, so during a
// base-fee spike nothing but the wallet balance limits what a send may pay per gas. One claim per
// test, each through a real seam (the real submitBuyTx and escalatePrivateSell, the real strategy and
// the fake relay, whose simulation body carries the signed fee fields):
//   - base-fee-spike-uncapped: base fee 400 gwei on eth, a buy and then a routine sell: correct,
//     neither is sent (the routine total ceiling is 100 gwei), and each refusal is logged and alerted;
//     observed, both are sent;
//   - antirug-capped-by-routine-ceiling: base fee 200 gwei on eth, an anti-rug sell: correct, it is
//     sent under its own higher ceiling (300 gwei), its maxFeePerGas at most that ceiling; observed,
//     it is sent with maxFeePerGas 2 x 200 gwei + the tip, above any ceiling.
// The sends are a plain transfer to the dead address (the strategy prices and signs any transaction
// the same way; the fee fields are what is asserted).
//
// Hold points (AUD-TX-028): nothing here holds a call. Only the harness mocks are in use.

import { describe, it, expect } from 'vitest';
import { Transaction, parseEther } from 'ethers';
import { recordedAlerts, recordedLogs } from '../harness/capture';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world';

const GWEI = 1_000_000_000n;
const DEAD = '0x000000000000000000000000000000000000dEaD';
const SELL_GAS = 200_000n;
const BUY_VALUE = parseEther('0.01');
/** The anti-rug total ceiling the fix ships for ETH (ETH_ANTIRUG_MAX_GAS_PRICE_GWEI default). */
const ETH_ANTIRUG_CEILING_WEI = 300n * GWEI;

/** Every transaction the relay was asked to simulate, in order. */
function simulatedTxs(sc: Scenario): Transaction[] {
    return sc.node.relay
        .filter((r) => r.method === 'eth_callBundle')
        .map((r) => (r.params as Array<{ txs?: string[] }> | undefined)?.[0]?.txs?.[0])
        .filter((raw): raw is string => typeof raw === 'string')
        .map((raw) => Transaction.from(raw));
}

/** The legs that reached the relay: a buy carries value, the sells here carry none. */
function sentLegs(sc: Scenario): string[] {
    return [...new Set(simulatedTxs(sc).map((tx) => (tx.value > 0n ? 'buy' : 'sell')))].sort();
}

function ceilingRefusals(): string[] {
    return recordedLogs()
        .filter((l) => l.obj?.op === 'mev.fee.total-ceiling')
        .map((l) => String(l.obj?.leg));
}

function alertsNaming(knob: string): number {
    return recordedAlerts().filter((a) => String(a.message).includes(knob)).length;
}

/** A private sell through the real escalatePrivateSell (one attempt), inside the wallet lock, run until it settles. */
async function privateSell(sc: Scenario, leg: 'sell' | 'antirug-sell', gasMultiplier?: number): Promise<void> {
    const txManager = await import('../../../src/utils/txManager');
    const nonceAuthority = await import('../../../src/utils/nonceAuthority');
    const before = simulatedTxs(sc).length;
    let settled = false;
    void nonceAuthority
        .withNonceLock(sc.wallet.address, () => txManager.escalatePrivateSell(async () => ({ to: DEAD, value: 0n, data: '0x', gasLimit: SELL_GAS }), sc.ctx, 1, gasMultiplier, undefined, undefined, leg), { op: 'exit.sell' })
        .then(
            () => void (settled = true),
            () => void (settled = true),
        );
    await stepUntilTrue(() => settled || simulatedTxs(sc).length > before, { what: 'the private sell deciding', maxSteps: 20_000 });
    await stepFor(1_000);
}

describe('AUD-TX-019: no total ceiling on the gas price (OD-55, D-17)', () => {
    it('base-fee-spike-uncapped: at a 400 gwei base fee a buy and a routine sell are sent, though the routine ceiling is 100 gwei', { timeout: 300_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        sc.node.mine({ include: [], baseFeePerGas: 400n * GWEI });
        sc.node.setBalance(sc.wallet.address, parseEther('10'));
        await stepFor(1_000);
        // A buy through the real buy seam (no intent row: the seam's plain path), run until it settles.
        let buySettled = false;
        void sc.graph.bot.submitBuyTx(sc.ctx, async () => ({ to: DEAD, value: BUY_VALUE, data: '0x', gasLimit: 100_000n })).then(
            () => void (buySettled = true),
            () => void (buySettled = true),
        );
        await stepUntilTrue(() => buySettled, { what: 'the buy settling', maxSteps: 60_000 });
        await privateSell(sc, 'sell');
        knownBug(ctx, 'AUD-TX-019', {
            claim: 'base-fee-spike-uncapped',
            correct: { sentLegs: [], ceilingRefusals: ['buy', 'sell'], alertsNamingKnob: 2 },
            observed: { sentLegs: ['buy', 'sell'], ceilingRefusals: [], alertsNamingKnob: 0 },
            actual: { sentLegs: sentLegs(sc), ceilingRefusals: ceilingRefusals(), alertsNamingKnob: alertsNaming('ETH_MAX_GAS_PRICE_GWEI') },
            expectedPlain: 'Above the 100 gwei routine total ceiling a buy and a routine sell are not sent; each refusal is logged and alerted naming ETH_MAX_GAS_PRICE_GWEI.',
            actualPlain: 'Both were sent with maxFeePerGas 2 x 400 gwei + the tip: no setting caps the total gas price.',
        });
    });

    it('antirug-capped-by-routine-ceiling: at a 200 gwei base fee an anti-rug sell is sent above its own 300 gwei ceiling', { timeout: 120_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        sc.node.mine({ include: [], baseFeePerGas: 200n * GWEI });
        sc.node.setBalance(sc.wallet.address, parseEther('10'));
        await stepFor(1_000);
        // The anti-rug exit's multiplier (ETH_ANTIRUG_GAS_MULTIPLIER default 2) on the anti-rug leg.
        await privateSell(sc, 'antirug-sell', sc.ctx.chain.antiRug.gasMultiplier);
        const tx = simulatedTxs(sc)[0];
        knownBug(ctx, 'AUD-TX-019', {
            claim: 'antirug-capped-by-routine-ceiling',
            correct: { sent: true, maxFeeAtMostAntiRugCeiling: true },
            observed: { sent: true, maxFeeAtMostAntiRugCeiling: false },
            actual: { sent: tx !== undefined, maxFeeAtMostAntiRugCeiling: tx?.maxFeePerGas != null && tx.maxFeePerGas <= ETH_ANTIRUG_CEILING_WEI },
            expectedPlain: 'The anti-rug sell is sent under its own, higher total ceiling (300 gwei), not refused by the 100 gwei routine one, and never bids above 300 gwei.',
            actualPlain: 'The anti-rug sell bid maxFeePerGas 2 x 200 gwei + the tip, above any ceiling.',
        });
        expect(tx).toBeDefined();
    });
});
