// test/realpath/triage/AUD-DB-014.test.ts
// Phase 24 plan 24-09 Task 10 (AUD-DB-014, OD-58, D-21): the per-chain max capital
// (<PREFIX>_MAX_CAPITAL, documented "Max ETH deployment") is never enforced as a cap: src/riskManager.ts
// canSnipe uses maxCapitalNative only to scale the daily-loss threshold, so a chain can hold any
// amount of capital.
//
// Proof on the real path. ETH_MAX_CAPITAL 0.02 and ETH_SNIPE_AMOUNT 0.01, set before the graph loads.
// One eth position is bought and armed by the real ETH V2 snipe (fixtures/AUD-DB-001-limits.ts
// openPosition); a second open eth position of another token is a pending buy row as the V2 snipe
// handler writes it (insertTrade with the snipe amount in wei; the scenario's chain has one launch
// token, and the snipe path never buys a token twice). With 0.02 deployed on eth, the real canSnipe is
// asked for the next qualifying 0.01 ETH buy exactly as src/bot.ts asks it
// (fixtures/AUD-DB-002-risk.ts canSnipeNow, the chain's own snipeAmount and maxCapital). Every other
// rule is clear: no MAX_POSITION_SIZE, no loss today, 2 open positions against the default 10, no
// cooldown (SNIPE_COOLDOWN_MS 0), 0.02 + 0.01 ETH far below MAX_TOTAL_EXPOSURE's default 10.
//   - max-capital-not-enforced: correct: the third buy is refused by the chain's capital cap
//     (0.02 deployed + 0.01 > 0.02); observed: allowed.
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { parseEther } from 'ethers';
import { labelAddress } from '../harness/chain';
import { knownBug } from '../harness/knownBug';
import { createScenario } from '../harness/world';
import { openPosition } from './fixtures/AUD-DB-001-limits';
import { canSnipeNow, tradeRows } from './fixtures/AUD-DB-002-risk';
import { riskWeiReaders } from './fixtures/AUD-DB-013-shares';

describe('AUD-DB-014: the per-chain max capital is never enforced as a deployment cap', () => {
    it('max-capital-not-enforced: with 0.02 ETH deployed on eth and ETH_MAX_CAPITAL 0.02, canSnipe allows a third 0.01 ETH buy', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_MAX_CAPITAL: '0.02', ETH_SNIPE_AMOUNT: '0.01', SNIPE_COOLDOWN_MS: '0' } });
        await openPosition(sc);
        // A second open eth position, as the V2 snipe handler writes its buy row.
        sc.graph.dbModule.insertTrade.run({
            token: labelAddress('realpath.plan-24-09.second-eth-position').toLowerCase(),
            chain: 'eth',
            action: 'buy',
            txHash: `0x${'f6'.repeat(32)}`,
            block: null,
            timestamp: Math.floor(Date.now() / 1000),
            amountIn: parseEther('0.01').toString(),
            amountOut: null,
            gasCost: null,
            priceAtAction: null,
            status: 'pending',
            poolType: 'v2',
            feeTier: null,
            dexName: sc.dex.name,
        });
        // Setup facts, true under the bug and every fix: two open eth positions of 0.01 each (0.02
        // deployed, the cap), the configured snipe amount and cap, and no other rule in the way.
        expect(sc.ctx.chain.maxCapital).toBe('0.02');
        expect(sc.ctx.chain.snipeAmount).toBe('0.01');
        expect(tradeRows(sc).filter((r) => r.action === 'buy' && r.status === 'pending').map((r) => r.amount_in)).toEqual([parseEther('0.01').toString(), parseEther('0.01').toString()]);
        expect((await riskWeiReaders(sc)).exposureWeiByChain().eth).toBe(parseEther('0.02'));
        const result = await canSnipeNow(sc);

        knownBug(ctx, 'AUD-DB-014', {
            claim: 'max-capital-not-enforced',
            correct: { thirdBuyRefused: true },
            observed: { thirdBuyRefused: false },
            actual: { thirdBuyRefused: result.allowed === false },
            expectedPlain: 'With 0.02 ETH already deployed on eth and ETH_MAX_CAPITAL 0.02 (documented as the maximum ETH deployment), the next 0.01 ETH buy is refused by the capital cap.',
            actualPlain: 'canSnipe uses the max capital only to scale the daily-loss threshold, so it allows the third buy and the chain ends with 0.03 ETH deployed against a 0.02 cap.',
        });
        expect(result).toEqual({ allowed: true });
    });
});
