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
// Plan 24-12 Task 5 fixed it (OD-55, D-17): <PREFIX>_MAX_GAS_PRICE_GWEI (ETH 100) and
// <PREFIX>_ANTIRUG_MAX_GAS_PRICE_GWEI (ETH 300) are the total ceilings; every fee field of a send is
// clamped to its leg's ceiling, and a send whose base fee is above it is not sent (op
// mev.fee.total-ceiling, alerted naming the knob). Both claims are converted to fixedBug. The boot
// cases (plain, written in the fix commit) pin the cross-key rule: the anti-rug ceiling must be at
// least 1.125 x the routine one (D-57's takeover margin), so 89 with 80 and 80 with 80 refuse the
// in-process boot naming both keys and the margin, and exactly 1.125 x (90 with 80) boots.
//
// Hold points (AUD-TX-028): nothing here holds a call. Only the harness mocks are in use.

import { describe, it, expect } from 'vitest';
import { Transaction, parseEther } from 'ethers';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { seamBuyIntent } from './fixtures/AUD-BUY-053-intent.ts';
import { bootRefusal } from './fixtures/AUD-DB-001-limits.ts';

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
    const txManager = await import('../../../src/submission/txManager.ts');
    const nonceAuthority = await import('../../../src/infra/concurrency/nonceAuthority.ts');
    const before = simulatedTxs(sc).length;
    let settled = false;
    void nonceAuthority
        .withNonceLock(
            sc.ctx.chain.name,
            sc.wallet.address,
            () =>
                txManager.escalatePrivateSell(
                    async () => ({ to: DEAD, value: 0n, data: '0x', gasLimit: SELL_GAS }),
                    sc.ctx,
                    1,
                    gasMultiplier,
                    undefined,
                    undefined,
                    leg,
                ),
            { op: 'exit.sell' },
        )
        .then(
            () => void (settled = true),
            () => void (settled = true),
        );
    await stepUntilTrue(() => settled || simulatedTxs(sc).length > before, { what: 'the private sell deciding', maxSteps: 20_000 });
    await stepFor(1_000);
}

/**
 * The scenario's build: the refusal message, or null when it booted. Plan 27-21 (OD-63): since 27-17
 * the cross-key rule refuses at the boot's settings validation (one fatal 'Invalid environment
 * variables' line naming both keys, then exit 1), so the refusal is that line's text, recognised by the
 * AUD-DB-001 fixture's bootRefusal; any other failure or exit is rethrown.
 */
async function bootWith(overrides: Record<string, string>): Promise<string | null> {
    return bootRefusal(() => createScenario({ chain: 'eth', dexType: 'v2', overrides }), ['ETH_ANTIRUG_MAX_GAS_PRICE_GWEI', 'ETH_MAX_GAS_PRICE_GWEI']);
}

describe('AUD-TX-019: no total ceiling on the gas price (OD-55, D-17)', () => {
    it(
        'base-fee-spike-uncapped: at a 400 gwei base fee a buy and a routine sell are sent, though the routine ceiling is 100 gwei',
        { timeout: 300_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            sc.node.mine({ include: [], baseFeePerGas: 400n * GWEI });
            sc.node.setBalance(sc.wallet.address, parseEther('10'));
            await stepFor(1_000);
            // A buy through the real buy seam, run until it settles. Plan 24-25 Task 2 (AUD-BUY-053): with its
            // write-ahead intent (was: no intent row, the seam's plain path, now deleted).
            let buySettled = false;
            void sc.graph.bot
                .submitBuyTx(sc.ctx, async () => ({ to: DEAD, value: BUY_VALUE, data: '0x', gasLimit: 100_000n }), undefined, seamBuyIntent(sc, BUY_VALUE))
                .then(
                    () => void (buySettled = true),
                    () => void (buySettled = true),
                );
            await stepUntilTrue(() => buySettled, { what: 'the buy settling', maxSteps: 60_000 });
            await privateSell(sc, 'sell');
            // closes-finding: AUD-TX-019
            fixedBug(ctx, 'AUD-TX-019', {
                claim: 'base-fee-spike-uncapped',
                correct: { sentLegs: [], ceilingRefusals: ['buy', 'sell'], alertsNamingKnob: 2 },
                actual: { sentLegs: sentLegs(sc), ceilingRefusals: ceilingRefusals(), alertsNamingKnob: alertsNaming('ETH_MAX_GAS_PRICE_GWEI') },
            });
        },
    );

    it(
        'antirug-capped-by-routine-ceiling: at a 200 gwei base fee an anti-rug sell is sent above its own 300 gwei ceiling',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            sc.node.mine({ include: [], baseFeePerGas: 200n * GWEI });
            sc.node.setBalance(sc.wallet.address, parseEther('10'));
            await stepFor(1_000);
            // The anti-rug exit's multiplier (ETH_ANTIRUG_GAS_MULTIPLIER default 2) on the anti-rug leg.
            await privateSell(sc, 'antirug-sell', sc.ctx.chain.antiRug.gasMultiplier);
            const tx = simulatedTxs(sc)[0];
            // closes-finding: AUD-TX-019
            fixedBug(ctx, 'AUD-TX-019', {
                claim: 'antirug-capped-by-routine-ceiling',
                correct: { sent: true, maxFeeAtMostAntiRugCeiling: true },
                actual: { sent: tx !== undefined, maxFeeAtMostAntiRugCeiling: tx?.maxFeePerGas != null && tx.maxFeePerGas <= ETH_ANTIRUG_CEILING_WEI },
            });
            // Counterpart (plan 24-12 Task 5): the bid is clamped to the anti-rug ceiling exactly (2 x 200
            // gwei + the tip is above it), its tip still within it, and no refusal line.
            expect([tx?.maxFeePerGas, (tx?.maxPriorityFeePerGas ?? 0n) <= ETH_ANTIRUG_CEILING_WEI, ceilingRefusals()]).toEqual([
                ETH_ANTIRUG_CEILING_WEI,
                true,
                [],
            ]);
        },
    );

    // Plain cases (plan 24-12 Task 5): the cross-key rule, defined once in src/utils/envNumber.ts
    // CROSS_KEY_RULES and evaluated by buildChainRegistry for every chain it builds.
    it(
        'the boot refuses an anti-rug ceiling below 1.125 x the routine one (89 with 80, and 80 with 80), naming both keys and the margin',
        { timeout: 60_000 },
        async () => {
            for (const antiRug of ['89', '80']) {
                const refused = await bootWith({ ETH_MAX_GAS_PRICE_GWEI: '80', ETH_ANTIRUG_MAX_GAS_PRICE_GWEI: antiRug });
                expect({ antiRug, booted: refused === null }).toEqual({ antiRug, booted: false });
                expect(refused).toContain(
                    `ETH_ANTIRUG_MAX_GAS_PRICE_GWEI (${antiRug} gwei) must be at least 1.125 x ETH_MAX_GAS_PRICE_GWEI (80 gwei), that is at least 90 gwei`,
                );
                expect(refused).toContain('12.5%');
            }
        },
    );

    it('the boot accepts an anti-rug ceiling of exactly 1.125 x the routine one (90 with 80)', { timeout: 60_000 }, async () => {
        expect(await bootWith({ ETH_MAX_GAS_PRICE_GWEI: '80', ETH_ANTIRUG_MAX_GAS_PRICE_GWEI: '90' })).toBeNull();
    });
});
