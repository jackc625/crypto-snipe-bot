// test/realpath/triage/AUD-EXIT-023.test.ts
// Phase 24 plan 24-03 Task 13 (R3, AC-16; card OD-42 / D-36): AUD-EXIT-023, closing a trade does not
// cancel queued exits or in-flight polls, which can still act on or re-write state for that token.
//
// The sites (re-read at HEAD), src/exitEngine.ts: teardownGenuineClose marks the buy row 'sold',
// clears the token's timers (clearInterval), deletes exit_state and unsubscribes anti-rug, and
// nothing else: a poll whose callback already started (pollExitStrategy, awaiting its price quote)
// is not cancelled, and it ends at step 8 with upsertExitState(serializeExitState(state)) for the
// closed trade. Queued work (the ExitWorker queue, the detached partial sell) has no lifecycle check
// either.
//
// Proof on the real path, claim closed-trade-state-rewritten: a real ETH V2 position, bought and
// armed; another wallet dumps 30 percent of the pool's tokens and the real stop-loss sells the
// whole position privately. The order is forced with two holds and fake time, never sleeps:
//   1. the bot's post-sell balance read (the last call before teardown) is held once the sell is
//      mined; meanwhile another wallet buys back, so the price is above the stop-loss again;
//   2. the next 5 s exit poll starts and its price quote (getAmountsOut on the router) is held: the
//      poll is in flight. Holding the balance read first is what makes this possible: one held read
//      on the bot's HTTP provider stalls every later call that starts a network check (AUD-TX-028),
//      and while the balance read's chain-ID check is pending the poll's quote reuses it and goes
//      out alone, so the quote can be held without stalling the teardown;
//   3. the balance read is released: the bot reads 0 and tears the position down (exit_state
//      deleted, buy row 'sold');
//   4. the quote is released: the in-flight poll sees a price above the stop, so no trigger fires,
//      and it reaches its step-8 persist.
// Correct: once the trade is closed, an in-flight poll does nothing (no exit_state row is
// re-created). Before the fix: exit_state was re-written for the closed trade.
//
// Plan 24-17 Task 11 (AUD-EXIT-023, OD-42, D-36): fixed. The close marks the position's monitor closed (at
// the close pending at the sell's block, before the depth-waited teardown); the poll checks the mark once
// its quote is answered and ends with no trigger and no exit_state write. The claim is fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import type { HoldHandle } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { driveChain, heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { foreignTrade, sellsSubmitted } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, exitStateRow } from './fixtures/AUD-EXIT-002-position.ts';

describe('AUD-EXIT-023: closing a trade does not cancel in-flight exit work', () => {
    it(
        'closed-trade-state-rewritten: an exit poll in flight across the teardown re-writes exit_state for the closed trade',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = (await createScenario({ chain: 'eth', dexType: 'v2' })) as Scenario<'v2'>;
            const { node } = sc;
            const pos = await heldPosition(sc);
            const sellMined = (): boolean => sellsSubmitted(sc).some((s) => node.isMined(s.hash));
            // 1. The post-sell balance read, held once the sell is mined.
            const balanceRead: HoldHandle = node.hold('eth_call', { selector: 'balanceOf(address)', to: sc.token, after: sellMined });
            await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
            await driveChain(sc, {
                mode: 'land',
                until: () => balanceRead.parkedNow === 1,
                what: 'the stop-loss sell landing and the bot reading the post-sell balance',
            });
            expect(exitStateRow(sc, pos.tradeId)).toBeDefined();
            // Meanwhile another wallet buys back: the price is above the stop-loss again.
            await foreignTrade(sc, { buyEth: (sc.reserves.weth * 4n) / 10n });
            // 2. The next exit poll's quote, held: the poll is in flight.
            const quote: HoldHandle = node.hold('eth_call', { selector: 'getAmountsOut(uint256,address[])', to: sc.dex.routerAddress });
            await stepUntilTrue(() => quote.parkedNow === 1, { what: 'the next exit poll sending its price quote', maxSteps: 2_000 });
            // 3. The teardown. Since plan 24-05 (AUD-EXIT-020, OD-42, D-36) the close is pending at the
            // sell's block (buy row 'sold', timers cleared) and exit_state is deleted once the sell is final
            // at the confirmation depth. The two blocks it needs arrive at once, so the re-check's next head
            // poll (at most one 12 s block time later) finds the depth reached while the poll's quote is
            // still held, and inside the 15 s RPC_TIMEOUT_MS bound on that quote (AUD-TX-008).
            balanceRead.release();
            await stepUntilTrue(() => buyRow(sc)?.status === 'sold', { what: 'the bot closing the position', maxSteps: 2_000 });
            node.mine({ include: [] });
            node.mine({ include: [] });
            await stepUntilTrue(() => exitStateRow(sc, pos.tradeId) === undefined && buyRow(sc)?.status === 'sold', {
                what: 'the bot tearing the position down',
                maxSteps: 2_000,
            });
            // 4. The in-flight poll finishes.
            quote.release();
            await stepUntilTrue(() => quote.parkedNow === 0, { what: 'the held quote answered', maxSteps: 2_000 });
            // 1 s of fake time (less than one poll interval) for the poll to finish its tick.
            await stepFor(1_000);
            expect(balanceRead.heldCount).toBe(1);
            expect(quote.heldCount).toBe(1);

            // closes-finding: AUD-EXIT-023
            fixedBug(ctx, 'AUD-EXIT-023', {
                claim: 'closed-trade-state-rewritten',
                correct: { exitStateRewrittenAfterClose: false },
                actual: { exitStateRewrittenAfterClose: exitStateRow(sc, pos.tradeId) !== undefined },
            });
            // The buy row stays sold, and the in-flight poll logged that it ended on the closed position.
            expect(buyRow(sc)?.status).toBe('sold');
            expect(recordedLogs().some((l) => l.obj?.op === 'exit.poll.closed-skip')).toBe(true);
        },
    );
});
