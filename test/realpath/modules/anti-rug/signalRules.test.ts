// test/realpath/modules/anti-rug/signalRules.test.ts
// Phase 28 plan 28-53 (TEST-10): what the anti-rug signals (src/anti-rug/signals/rules.ts) make of a rug when the stored
// baseline is old or was read as 0, when the wallet holds next to nothing, and when the price quote cannot be read.
//
// Each case is a real position bought and armed by the bot. An old or zero baseline is the stored lp_baseline row of an
// earlier run, changed on the database file while the bot is stopped and loaded by the bot's own resume. The verdict is
// the real evaluateRugSignals on a log of the position's pair or pool; the plain verdicts are detectorEvaluator.test.ts.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Log, ethers } from 'ethers';
import { encodeResult } from '../../harness/chain.ts';
import { recordedLogs } from '../../harness/capture.ts';
import { createTempDbFile, stepUntil } from '../../harness/world.ts';
import { opEntries } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { QUOTE_EXACT_INPUT_SINGLE, RUGGER, armed, restartAntiRug, setPair, setPool, v2Burn, v3Collect, type Armed, type Verdict } from './antiRugWorld.ts';

const TIMEOUT_MS = 120_000;

/** The scenario's position after a restart on a baseline row (or trades row) that `sql` changed while the bot was stopped. */
async function resumedOn<D extends 'v2' | 'v3'>(dexType: D, sql: string): Promise<Armed<D>> {
    const a = await armed(dexType, { db: { file: createTempDbFile() } });
    await restartAntiRug(a, () => {
        expect(a.sc.graph.db.prepare(sql).run(a.tradeId).changes).toBe(1);
    });
    return a;
}

/** The verdict on a rug log of the position's own pair or pool at the head (the direct call the subscription's dispatch makes). */
async function verdictOf(a: Armed): Promise<Verdict> {
    const { sc } = a;
    const event = sc.dex.dexType === 'v2' ? v2Burn(RUGGER.address) : v3Collect(RUGGER.address);
    const blockNumber = sc.node.head;
    const log = new Log(
        {
            transactionHash: ethers.id(`realpath.28-53.rug.${String(Date.now())}`),
            blockHash: sc.node.blockHash(blockNumber),
            blockNumber,
            removed: false,
            address: sc.pair,
            data: event.data,
            topics: event.topics,
            index: 0,
            transactionIndex: 0,
        },
        sc.ctx.httpProvider,
    );
    return stepUntil(sc.graph.detector.evaluateRugSignals(sc.ctx, a.position, log));
}

describe('a V2 rug judged on an old or zero baseline', () => {
    it('a baseline row without its second reserve: the rug is still unsafe, on the first reserve alone', { timeout: TIMEOUT_MS }, async () => {
        const a = await armed('v2', { db: { file: createTempDbFile() } });
        setPair(a, 10n);
        await restartAntiRug(a, () => {
            a.sc.graph.db.prepare('UPDATE lp_baseline SET v2_token1_reserve = NULL WHERE trade_id = ?').run(a.tradeId);
        });
        expect(a.position.baseline.v2Token1Reserve).toBeNull();
        expect(await verdictOf(a)).toMatchObject({ verdict: 'unsafe', signals: { v2ReservePctBelow: 90 } });
    });

    it(
        'a baseline read as 0 has nothing to measure a removal against: the same rug reads as no removal and is not unsafe',
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await armed('v2', { db: { file: createTempDbFile() } });
            setPair(a, 10n);
            await restartAntiRug(a, () => {
                a.sc.graph.db
                    .prepare("UPDATE lp_baseline SET v2_lp_total_supply = '0', v2_token0_reserve = '0', v2_token1_reserve = '0' WHERE trade_id = ?")
                    .run(a.tradeId);
            });
            expect(await verdictOf(a)).toMatchObject({ verdict: 'safe', reason: 'partial-signal', signals: { lpRemovedPct: 0, v2ReservePctBelow: 0 } });
        },
    );
});

describe('a V3 rug', () => {
    it(
        'a baseline whose active liquidity was 0 has nothing to measure a removal against: it reads as no removal and is not unsafe',
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await resumedOn('v3', "UPDATE lp_baseline SET v3_active_liquidity = '0' WHERE trade_id = ?");
            a.sc.node.setRead(a.sc.pair, 'liquidity()', encodeResult(['uint128'], [0n]));
            expect(await verdictOf(a)).toMatchObject({ verdict: 'safe', reason: 'partial-signal', signals: { lpRemovedPct: 0 } });
        },
    );

    it("a position with no fee tier of its own is quoted at its baseline's fee tier, and its rug is unsafe", { timeout: TIMEOUT_MS }, async () => {
        const a = await resumedOn('v3', 'UPDATE trades SET fee_tier = NULL WHERE id = ?');
        expect([a.position.feeTier, a.position.baseline.v3FeeTier]).toEqual([null, a.sc.feeTier]);
        setPool(a, 10n, 5n);
        const fees: unknown[] = [];
        a.sc.node.setRead(a.sc.dex.quoterAddress, QUOTE_EXACT_INPUT_SINGLE, ({ args }) => {
            const [, , amountIn, fee] = args[0] as [string, string, bigint, bigint];
            fees.push(Number(fee));
            return encodeResult(['uint256', 'uint160', 'uint32', 'uint256'], [amountIn === a.bought ? amountIn / 20n : amountIn, 0n, 0, 0n]);
        });
        expect((await verdictOf(a)).verdict).toBe('unsafe');
        expect(fees).toEqual([a.sc.feeTier, a.sc.feeTier]);
    });

    it(
        'holding 999 raw units, then 1, then 0: the reference sale is 1 unit, the whole of a 1-unit holding is quoted once, and nothing held is nothing to lose',
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await armed('v3');
            setPool(a, 10n, 5n);
            const quoted: bigint[] = [];
            let held = 999n;
            a.sc.node.setRead(a.sc.token, 'balanceOf(address)', () => encodeResult(['uint256'], [held]));
            a.sc.node.setRead(a.sc.dex.quoterAddress, QUOTE_EXACT_INPUT_SINGLE, ({ args }) => {
                const amountIn = BigInt(String((args[0] as unknown[])[2]));
                quoted.push(amountIn);
                return encodeResult(['uint256', 'uint160', 'uint32', 'uint256'], [amountIn === 1n ? 1_000n : 100_000n, 0n, 0, 0n]);
            });
            const at999 = await verdictOf(a);
            expect(at999).toMatchObject({ verdict: 'unsafe' });
            expect(quoted).toEqual([1n, 999n]);

            quoted.length = 0;
            held = 1n;
            const at1 = await verdictOf(a);
            expect(at1).toMatchObject({ verdict: 'safe', signals: { sellSimSlippagePct: 0 } });
            expect(quoted).toEqual([1n]);

            quoted.length = 0;
            held = 0n;
            const at0 = await verdictOf(a);
            expect(at0).toMatchObject({ verdict: 'safe', signals: { sellSimSlippagePct: 0 } });
            expect(quoted).toEqual([]);
            const { v3Signal3ReferenceAmount } = a.sc.graph.detector;
            expect([v3Signal3ReferenceAmount(0n), v3Signal3ReferenceAmount(999n), v3Signal3ReferenceAmount(1_000n)]).toEqual([0n, 1n, 1n]);
        },
    );

    it('a price quote the node does not answer gives no verdict: unknown, never safe and never taken for a dead pool', { timeout: TIMEOUT_MS }, async () => {
        const a = await armed('v3');
        setPool(a, 10n, 5n);
        const fromLog = recordedLogs().length;
        const fault = a.sc.node.failNext('eth_call', {
            to: a.sc.dex.quoterAddress,
            http: { status: 503, body: 'upstream unavailable' },
        });
        const verdict = await verdictOf(a);
        expect(fault.fired).toBe(1);
        expect(verdict.verdict).toBe('unknown');
        expect(opEntries('antirug.v3-signal3.quoter-revert', fromLog)).toEqual([]);
        expect(opEntries('antirug.evaluator.v3-error', fromLog).length).toBeGreaterThan(0);
    });
});
