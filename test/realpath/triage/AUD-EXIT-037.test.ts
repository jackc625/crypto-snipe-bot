// test/realpath/triage/AUD-EXIT-037.test.ts
// Phase 24 plan 24-27 Task 5 (AUD-EXIT-037, 24-REVIEW.md WR-12): an anti-rug promotion that arrives after the private
// leg leaves the public fallback priced and floored as a routine sell.
//
// The sites: src/exitEngine.ts fullSellLocked adopts an upgrade (adoptUpgrade, `reason` becomes 'anti-rug') before
// the ladder and right after submitPrivateSell, and passes `reason` to executePublicFallbackSell (and its V3
// counterpart), which fix their slippage (fallbackSlippagePct(reason)) at entry and price the swap on
// exitLegForReason(reason): the routine sell leg and its total gas-price ceiling (ETH_MAX_GAS_PRICE_GWEI, 100 in
// test/.env.test). Only the settle after the send reads the ticket's promotion (exitSettleLeg). A promotion during
// the fallback (its quote, its allowance read, its approval settle or its wallet-lock wait) is never adopted, so
// in a base-fee spike between the routine and the anti-rug ceilings (ETH_ANTIRUG_MAX_GAS_PRICE_GWEI, 300) the
// upgraded exit's fallback is refused (mev.fee.total-ceiling, leg 'sell') and counted as a failed exit.
//
// Proof on the real path, claim promotion-during-fallback-priced-routine: a real ETH V2 position, bought and armed by
// the running bot, its router allowance in place; then the base fee rises to 150 gwei (a mined block). A routine
// stop-loss exit (executeFullSell) runs; every private bundle misses. When its public fallback reads the router
// allowance (after exit.fallback.public.submit), an anti-rug exit of the same token is dispatched there and then
// (the real executeFullSell with reason 'anti-rug', which promotes the routine exit's ticket before its first await).
// The chain is driven until both exits return. Correct: the routine exit's fallback is priced on the anti-rug leg:
// no refusal on the routine sell ceiling, no failed exit counted, the position sold by that fallback.
//
// Converted to fixedBug with the fix: the fallback's swap body adopts a promotion (adoptFallbackUpgrade: the floor
// taken again at the anti-rug slippage) and prices the swap on exitSettleLeg (the anti-rug leg once promoted), and
// fullSellLocked adopts an upgrade again right before the fallback.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256 } from 'ethers';
import { encodeResult } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario } from '../harness/world.ts';
import { driveChain, exitStatusOf, heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { opEntries, opLogged } from './fixtures/AUD-EXIT-002-position.ts';

const GWEI = 1_000_000_000n;

describe('AUD-EXIT-037: a promotion that arrives during the public fallback leaves it priced as a routine sell', () => {
    it(
        'promotion-during-fallback-priced-routine: an anti-rug exit that promotes the routine exit while its fallback runs, in a base-fee spike between the ceilings, gets the fallback refused on the routine ceiling',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true' } });
            const { node } = sc;
            const pos = await heldPosition(sc);
            const ref = { kind: 'trade' as const, tradeId: pos.tradeId };
            const fromLog = recordedLogs().length;
            let antiRug: Promise<boolean> | null = null;
            let antiRugResult: boolean | 'threw' | undefined;
            // The router allowance is in place. The first read of it by the public fallback dispatches the anti-rug exit.
            node.setRead(sc.token, 'allowance(address,address)', () => {
                if (antiRug === null && opLogged('exit.fallback.public.submit', fromLog)) {
                    antiRug = sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, null, 'anti-rug', ref, 'triage AUD-EXIT-037 rug');
                    antiRug.then(
                        (v) => (antiRugResult = v),
                        () => (antiRugResult = 'threw'),
                    );
                }
                return encodeResult(['uint256'], [MaxUint256]);
            });
            // A base-fee spike between the routine sell ceiling (100 gwei) and the anti-rug one (300 gwei).
            node.mine({ include: [], baseFeePerGas: 150n * GWEI });
            let result: boolean | 'threw' | undefined;
            sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, null, 'stop-loss', ref, 'triage AUD-EXIT-037').then(
                (v) => (result = v),
                () => (result = 'threw'),
            );
            await driveChain(sc, {
                mode: 'miss',
                until: () => result !== undefined && (antiRug === null || antiRugResult !== undefined),
                what: 'both exits returning',
            });

            // Precondition: the anti-rug exit was dispatched during the fallback and promoted the routine exit.
            expect(antiRug).not.toBeNull();
            expect(opLogged('exit.antirug.upgrade-requested', fromLog)).toBe(true);
            // The refusals of the fallback (the private leg's own refusal on the sell ceiling comes before it).
            const fallbackAt = recordedLogs().findIndex((l, i) => i >= fromLog && l.obj?.op === 'exit.fallback.public.submit');
            expect(fallbackAt).toBeGreaterThanOrEqual(0);
            const routineCeilingRefusals = opEntries('mev.fee.total-ceiling', fallbackAt).filter((e) => e.leg === 'sell').length;

            // closes-finding: AUD-EXIT-037
            fixedBug(ctx, 'AUD-EXIT-037', {
                claim: 'promotion-during-fallback-priced-routine',
                correct: { routineCeilingRefusals: 0, routineExitSold: true, failureCount: 0 },
                actual: {
                    routineCeilingRefusals,
                    routineExitSold: result,
                    failureCount: exitStatusOf(sc, pos.tradeId)?.exit_failure_count ?? 0,
                },
            });
            // The swap adopted the promotion: floored again at the anti-rug slippage, and the anti-rug dispatch reports the sale.
            expect(opLogged('exit.fallback.public.upgraded', fallbackAt)).toBe(true);
            expect(antiRugResult).toBe(true);
        },
    );
});
