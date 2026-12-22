// test/realpath/modules/exit/sellFloor.test.ts
// Phase 28 plan 28-49 (TEST-09, AC-33): src/exit/sellFloor.ts called directly on a scenario's real chain context, for the
// results the whole-exit cases do not separate: which amount the sell quote is taken of, the refused floors, the exact
// alert texts, the end of a streak, and when a public fallback takes the anti-rug floor. The router and the quoter are
// answered by the fake node; alerts and logs are read from the recorded notifier and logger.
//
// Only the harness mocks are in use (harness/setup.ts).

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SellQuotePosition } from '../../../../src/exit/sellFloor.ts';
import { must } from '../../../helpers/must.ts';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { encodeResult } from '../../harness/chain.ts';
import { v2Dex } from '../../harness/v2Dex.ts';
import { createScenario, stepUntil } from '../../harness/world.ts';
import { opEntries } from '../../triage/fixtures/AUD-EXIT-002-position.ts';

const NO_QUOTE = { ok: false, cause: 'the sell quote for the amount being sold failed or was 0' };

afterEach(() => {
    vi.unstubAllEnvs();
});

/** An eth scenario whose V2 router quotes 1 wei per token unit (5 wei for none), its module, and positions of its token. */
async function start(overrides: Record<string, string> = {}) {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides });
    sc.node.setRead(v2Dex(sc.dex).routerAddress, 'getAmountsOut(uint256,address[])', ({ args }) => {
        const amountIn = args[0] as bigint;
        return encodeResult(['uint256[]'], [[amountIn, amountIn === 0n ? 5n : amountIn]]);
    });
    const floor = await import('../../../../src/exit/sellFloor.ts');
    const ref = (tradeId: number) => ({ kind: 'trade' as const, tradeId });
    const position = (tradeId: number, sellTaxBps?: number): SellQuotePosition => ({
        dex: sc.dex,
        tokenAddress: sc.token,
        feeTier: null,
        ref: ref(tradeId),
        ...(sellTaxBps === undefined ? {} : { sellTaxBps }),
    });
    const quote = (p: SellQuotePosition, amount: bigint) => stepUntil(floor.sellQuoteForFloor(sc.ctx, p, amount));
    return { sc, floor, ref, position, quote, fromLog: recordedLogs().length, fromAlert: recordedAlerts().length };
}

const alertsFrom = (from: number): string[] =>
    recordedAlerts()
        .slice(from)
        .map((a) => a.message);

describe('sellFloor', () => {
    it('the V2 sell quote is of the amount net of the measured sell tax, or of the chain maximum, logged once per position', { timeout: 60_000 }, async () => {
        const { sc, position, quote, fromLog } = await start();
        expect(sc.ctx.chain.honeypotChecker.maxSellTaxBps).toBe(1_000);
        expect(await quote(position(1, 500), 1_000_000n)).toBe(950_000n);
        // No measured tax, or a value that is none (negative, a fraction, 100% or more): the chain maximum.
        const unmeasured = [position(2), position(2), position(3, -1), position(4, 2.5), position(5, 10_000)];
        for (const p of unmeasured) expect(await quote(p, 1_000_000n)).toBe(900_000n);
        expect(opEntries('exit.sell-tax.assumed-max', fromLog).map((e) => [e.tradeId, e.measured])).toEqual([
            [2, null],
            [3, -1],
            [4, 2.5],
            [5, 10_000],
        ]);
    });

    it(
        'no sell quote is taken of nothing or for a V3 position without a fee tier, and a fee tier on a V2 position changes nothing',
        { timeout: 60_000 },
        async () => {
            const { sc, position, quote, fromLog } = await start();
            const v3 = must(
                sc.ctx.chain.dexes.find((d) => d.dexType === 'v3'),
                'the V3 DEX of eth',
            );
            sc.node.setRead(
                v3.quoterAddress,
                'quoteExactInputSingle((address,address,uint256,uint24,uint160))',
                encodeResult(['uint256', 'uint160', 'uint32', 'uint256'], [123n, 0n, 0n, 0n]),
            );
            expect(await quote({ ...position(1), dex: v3, feeTier: 3000 }, 10n)).toBe(123n);
            expect(await quote({ ...position(1), dex: v3, feeTier: 3000 }, 0n)).toBeNull();
            expect(await quote({ ...position(1), dex: v3 }, 10n)).toBeNull();
            expect(await quote({ ...position(1, 0), feeTier: 3000 }, 10n)).toBe(10n);
            // 1 unit less a 5% tax is no unit.
            expect(await quote(position(1, 500), 1n)).toBeNull();
            expect([...opEntries('exit.sell-quote.failed', fromLog), ...opEntries('exit.sell-tax.assumed-max', fromLog)]).toEqual([]);
        },
    );

    it(
        'a routine or Emergency floor is refused with its cause without a quote or when it rounds down to 0; an unreadable setting throws',
        { timeout: 60_000 },
        async () => {
            const { sc, floor, position } = await start();
            const routine = (amount: bigint) => stepUntil(floor.routineSellFloor(sc.ctx, position(1, 0), amount));
            const emergency = (amount: bigint) => stepUntil(floor.emergencySellFloor(sc.ctx, position(1, 0), amount));
            expect([await routine(0n), await emergency(0n)]).toEqual([NO_QUOTE, NO_QUOTE]);
            expect(await routine(1n)).toEqual({ ok: false, cause: 'no floor: quote 1 less 500 bps rounds down to 0' });
            expect(await emergency(1n)).toEqual({ ok: false, cause: 'no floor: quote 1 less 1500 bps rounds down to 0' });
            vi.stubEnv('MEV_SELL_ANTIRUG_SLIPPAGE_PCT', 'abc');
            await expect(emergency(1n)).rejects.toThrow('MEV_SELL_ANTIRUG_SLIPPAGE_PCT');
        },
    );

    it(
        'the alerts of a sell not sent say whether anti-rug is live, and at the streak limit that the sell is retried; a good quote ends the streak once',
        { timeout: 60_000 },
        async () => {
            const { sc, floor, ref, fromLog, fromAlert } = await start({ EXIT_NULL_QUOTE_ALERT_COUNT: '2' });
            const live = { ...sc.ctx, chain: { ...sc.ctx.chain, antiRug: { ...sc.ctx.chain.antiRug, liveExecute: true } } };
            const notSent = (ctx: typeof sc.ctx, tradeId: number) =>
                floor.routineSellNotSent(ctx, sc.token, ref(tradeId), 'stop-loss', 10n, 'the sell quote failed');
            await notSent(sc.ctx, 1);
            await notSent(sc.ctx, 1);
            await notSent(live, 2);
            const first = (state: string) =>
                `*[EXIT NOT SENT]* \`${sc.token}\` (stop-loss): sell not sent: the sell quote failed; a routine sell never uses a 0 floor (D-28); ` +
                `retrying every poll; only anti-rug may sell at 0 (anti-rug is ${state} on eth)`;
            expect(alertsFrom(fromAlert)).toEqual([
                first('dry-run'),
                `*[EXIT SELL QUOTE]* \`${sc.token}\` (stop-loss): 2 consecutive exit polls without a usable sell quote (EXIT_NULL_QUOTE_ALERT_COUNT 2). ` +
                    "The sell is still not sent and is retried every poll; a routine sell never uses a 0 floor (D-28). Check the chain RPC and the token's pool.",
                first('live'),
            ]);
            for (const tradeId of [1, 1, 3]) floor.sellQuoteUsable(sc.ctx, sc.token, ref(tradeId));
            expect(opEntries('exit.sell-quote.recovered', fromLog).map((e) => [e.tradeId, e.afterPolls])).toEqual([[1, 2]]);
        },
    );

    it('the price alert says whether the position has a baseline, and a good price ends the streak once', { timeout: 60_000 }, async () => {
        const { sc, floor, ref, fromLog, fromAlert } = await start({ EXIT_NULL_QUOTE_ALERT_COUNT: '2' });
        for (const [tradeId, baselined] of [
            [1, true],
            [1, true],
            [2, false],
            [2, false],
        ] as const)
            await floor.probeQuoteNull(sc.ctx, sc.token, ref(tradeId), baselined);
        expect(opEntries('exit.quote.null', fromLog)[0]).toEqual({ token: sc.token, tradeId: 1, streak: 1, baselined: true, op: 'exit.quote.null' });
        const head = `*[EXIT PRICE]* \`${sc.token}\` on eth: 2 consecutive exit polls without a price quote (EXIT_NULL_QUOTE_ALERT_COUNT 2). `;
        expect(alertsFrom(fromAlert)).toEqual([
            `${head}Stop-loss, trailing and partial take-profit cannot trigger until a quote succeeds; the monitor stays armed. Check the chain RPC and the token's pool.`,
            `${head}The position has NO price baseline yet, so stop-loss, trailing and partial take-profit are not active until a quote succeeds; ` +
                "the monitor stays armed and the 30-minute exit counts from the buy. Check the chain RPC and the token's pool.",
        ]);
        for (const tradeId of [1, 1, 3]) floor.probeQuoteOk(sc.ctx, sc.token, ref(tradeId));
        expect(opEntries('exit.quote.recovered', fromLog)).toEqual([{ token: sc.token, tradeId: 1, afterPolls: 2, op: 'exit.quote.recovered' }]);
    });

    it('a position whose monitoring ended starts over: its streaks and its logged tax assumption are forgotten', { timeout: 60_000 }, async () => {
        const { sc, floor, ref, position, quote, fromLog, fromAlert } = await start();
        for (const teardown of [false, true]) {
            if (teardown) floor.forgetFloorState('eth', ref(1));
            floor.probeQuoteOk(sc.ctx, sc.token, ref(1));
            await floor.routineSellNotSent(sc.ctx, sc.token, ref(1), 'stop-loss', 10n, 'the sell quote failed');
            await quote(position(1), 10n);
            await floor.probeQuoteNull(sc.ctx, sc.token, ref(1), true);
        }
        expect(alertsFrom(fromAlert)).toHaveLength(2);
        expect(opEntries('exit.sell-tax.assumed-max', fromLog)).toHaveLength(2);
        expect(opEntries('exit.quote.recovered', fromLog)).toEqual([]);
    });

    it(
        'a public fallback takes the anti-rug floor only for a promoted routine exit with a narrower slippage, and keeps its own floor when the requote fails',
        { timeout: 60_000 },
        async () => {
            const { sc, floor, ref, fromLog } = await start();
            const { createNonceLockTicket } = await import('../../../../src/infra/concurrency/nonceAuthority.ts');
            const ticket = createNonceLockTicket();
            ticket.promote();
            const routine = { reason: 'stop-loss' as const, ticket, tokenAddress: sc.token, ref: ref(1), slippagePct: 5 };
            const asked: number[] = [];
            const floorAt = async (pct: number) => {
                asked.push(pct);
                return { ok: true as const, quote: 100n, floor: 85n };
            };
            const unchanged = [
                { ...routine, reason: 'anti-rug' as const },
                { reason: routine.reason, tokenAddress: sc.token, ref: ref(1), slippagePct: 5 },
                { ...routine, slippagePct: 15 },
            ];
            for (const o of unchanged) expect(await floor.adoptFallbackUpgrade(sc.ctx, o, floorAt)).toBeNull();
            expect(asked).toEqual([]);
            expect(await floor.adoptFallbackUpgrade(sc.ctx, routine, floorAt)).toEqual({ floor: 85n, slippagePct: 15 });

            expect(await floor.adoptFallbackUpgrade(sc.ctx, routine, async () => ({ ok: false, cause: 'no quote' }))).toBeNull();
            expect(opEntries('exit.fallback.public.upgrade-requote-failed', fromLog)).toEqual([
                { token: sc.token, tradeId: 1, from: 'stop-loss', cause: 'no quote', op: 'exit.fallback.public.upgrade-requote-failed' },
            ]);
        },
    );
});
