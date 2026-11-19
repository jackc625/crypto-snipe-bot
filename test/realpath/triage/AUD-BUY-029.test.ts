// test/realpath/triage/AUD-BUY-029.test.ts
// Phase 24 plan 24-16 Task 5 (AUD-BUY-029, card OD-37, rulings D-17 and D-31): the deliberate buy's
// public leg (src/bot.ts executeDeliberateBuy, the public send after the private attempts did not
// land) prices its fees from the node's suggestion. Since 24-12 (AUD-TX-019) its total is clamped to
// the buy leg's total gas-price ceiling (ETH_MAX_GAS_PRICE_GWEI) and refused when the base fee alone is
// above it, but its priority fee is whatever the node suggests, with no cap at the buy leg's tip
// ceiling (MEV_BUY_MAX_PRIORITY_FEE_GWEI), which every private buy attempt honours.
//
// Claim deliberate-public-buy-default-fees, on the real path: a real ETH deliberate buy of the
// scenario token (executeDeliberateBuy, the entry point the main bot runs, 24-13) whose private
// bundles no builder includes, so it reaches its public leg, while the node suggests a 50 gwei
// priority fee (a busy block; base fee 10 gwei, so 2 x base + tip = 70 gwei sits under the 100 gwei
// total ceiling). Correct: the public buy's priority fee is at most the buy leg's 25 gwei tip ceiling
// and its maxFeePerGas at most the 100 gwei total ceiling. Today: the priority fee is the node's
// 50 gwei.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { parseEther } from 'ethers';
import { encodeResult, type Submitted } from '../harness/chain';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepUntilTrue, type Scenario } from '../harness/world';
import { waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position';
import { missBundlesUntil } from './fixtures/AUD-TX-002-lock';

const GWEI = 10n ** 9n;

describe('AUD-BUY-029: the deliberate public buy pays the node\'s priority fee, outside the buy leg\'s tip ceiling', () => {
    it('deliberate-public-buy-default-fees: with the node suggesting a 50 gwei priority fee, the deliberate buy\'s public leg pays at most the buy leg\'s 25 gwei tip ceiling within the 100 gwei total ceiling', { timeout: 60_000 }, async (ctx) => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2' })) as Scenario<'v2'>;
        const { node } = sc;
        const tipCeiling = BigInt(process.env.MEV_BUY_MAX_PRIORITY_FEE_GWEI!) * GWEI;
        const totalCeiling = BigInt(process.env.ETH_MAX_GAS_PRICE_GWEI!) * GWEI;
        // Setup facts: the suggested tip is above the tip ceiling, and 2 x base + tip under the total one.
        node.setFees({ maxPriorityFeePerGas: 50n * GWEI });
        expect(tipCeiling).toBe(25n * GWEI);
        expect(totalCeiling).toBe(100n * GWEI);
        // A deliberate buy is made on a live pair: the factory answers getPair for it.
        node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
        const wallet = sc.wallet.address.toLowerCase();
        const publicSends = (): Submitted[] => node.submitted.filter((s) => s.route === 'public' && (s.tx.from ?? '').toLowerCase() === wallet);
        let settled = false;
        sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, parseEther(sc.ctx.chain.snipeAmount), sc.dex).then(
            () => (settled = true),
            () => (settled = true),
        );
        await missBundlesUntil(sc, { until: () => publicSends().length > 0 || settled, what: 'the deliberate buy reaching its public send' });
        expect(publicSends().length).toBe(1);
        const tx = publicSends()[0].tx;
        const tip = tx.maxPriorityFeePerGas ?? tx.gasPrice ?? 0n;
        const total = tx.maxFeePerGas ?? tx.gasPrice ?? 0n;

        knownBug(ctx, 'AUD-BUY-029', {
            claim: 'deliberate-public-buy-default-fees',
            correct: { tipWithinBuyTipCeiling: true, totalWithinBuyCeiling: true },
            observed: { tipWithinBuyTipCeiling: false, totalWithinBuyCeiling: true },
            actual: { tipWithinBuyTipCeiling: tip <= tipCeiling, totalWithinBuyCeiling: total <= totalCeiling },
            expectedPlain: "The deliberate buy's public transaction pays at most the buy leg's 25 gwei tip ceiling (MEV_BUY_MAX_PRIORITY_FEE_GWEI) and at most the 100 gwei total ceiling.",
            actualPlain: "The deliberate buy's public transaction pays the node's suggested 50 gwei priority fee, twice the buy leg's tip ceiling; only its total is capped.",
        });
        // Bug detail, after the marker: the tip is the node's suggestion.
        expect(tip).toBe(50n * GWEI);
        // Let the buy land and be armed before teardown.
        node.mine({ include: [publicSends()[0].hash] });
        node.mine({ include: [] });
        node.mine({ include: [] });
        await stepUntilTrue(() => settled, { what: 'the deliberate buy ending', maxSteps: 20_000 });
        await waitAntiRugArmed(sc);
    });
});
