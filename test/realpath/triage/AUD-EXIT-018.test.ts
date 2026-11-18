// test/realpath/triage/AUD-EXIT-018.test.ts
// Fixed in plan 24-10 Task 8 (OD-28, D-13): the exit-monitor intervals are kept per position
// (src/utils/exitManager.ts registerExitMonitor with the position key), so a second open trade of a
// token no longer replaces the first trade's monitor; the claim is converted below.
//
// Phase 24 plan 24-03 Task 10 (R3, AC-16; card OD-28 / D-13): AUD-EXIT-018, exit monitors are keyed
// by chain and token, so a second open trade of the same token replaces the first trade's monitor
// and baseline.
//
// The sites (re-read at HEAD): src/utils/exitManager.ts registerExitMonitor clears every timer
// registered under `<chain>:<token>` and keeps only the new interval; src/exitEngine.ts
// startExitMonitor registers per chain:token, not per trade; each poll persists only its own
// trade's state (upsertExitState at step 8).
//
// How two open trades of one token arise today (path by path): a second snipe of the same token
// is refused by the sniped check (src/bot.ts handleNewPairForChain / handleNewV3PoolForChain,
// db.ts isTokenSniped, any row of the token on the chain); the double-buy race of two detection
// events before either writes a row (AUD-BUY-004, proven separately); and a deliberate buy
// (src/bot.ts executeDeliberateBuy) of a token already held, which runs no sniped check at all.
// The last is used here, so this file asserts nothing of AUD-BUY-004's detail.
//
// Proof on the real path, claim second-trade-replaces-first-monitor: a real ETH V2 snipe is bought
// and armed (trade 1, its exit monitor polling every 5 s); then a real deliberate buy of the same
// token (executeDeliberateBuy in this process, its Flashbots bundle landed in its target block) is
// recorded and armed (trade 2). Over the next 30 s of fake time (six poll intervals) the database
// writes of exit_state (the step every poll ends with) are read from the harness's DB capture.
// Correct: every open trade of the token keeps its own monitor and baseline, so each is polled
// (and a fix that refuses the second buy leaves only trade 1, still polled). Today: only trade 2 is
// polled; trade 1's interval was cleared by the second registration and its state frozen.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { parseEther } from 'ethers';
import { encodeResult } from '../harness/chain';
import { fixedBug } from '../harness/fixedBug';
import { createScenario, stepFor, stepUntil, type Scenario } from '../harness/world';
import { driveChain } from './fixtures/AUD-API-001-dashboard-sell';
import { settleAntiRugArming } from './fixtures/AUD-TX-002-lock';
import { buyAndMine, exitStateRow, listen, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position';

function openBuyIds(sc: Scenario): number[] {
    return (sc.graph.db.prepare("SELECT id FROM trades WHERE token = ? AND chain = ? AND action = 'buy' AND status = 'pending' ORDER BY id").all(sc.token.toLowerCase(), sc.chain) as Array<{ id: number }>).map((r) => r.id);
}

/** Trade ids whose exit_state the bot wrote since timeline entry `from` (the poll's step-8 persist). */
function exitStateWrites(sc: Scenario, from: number): number[] {
    return sc.timeline.entries
        .slice(from)
        .filter((e) => e.kind === 'db' && e.table === 'exit_state' && (e.op === 'insert' || e.op === 'update'))
        .map((e) => Number((e as { row: Record<string, unknown> }).row.trade_id));
}

describe('AUD-EXIT-018: one exit monitor per chain:token', () => {
    it('second-trade-replaces-first-monitor: a deliberate buy of a token already held replaces the first trade\'s exit monitor, which is then never polled', { timeout: 60_000 }, async (ctx) => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2' })) as Scenario<'v2'>;
        await listen(sc);
        await buyAndMine(sc);
        await waitAntiRugArmed(sc);
        // Plan 24-13 Task 2 (AUD-SCRIPTS-004, D-26): the deliberate buy runs the bot's buy guards, the snipe
        // cooldown among them; past SNIPE_COOLDOWN_MS (30 s in test/.env.test) since the snipe (setup only).
        await stepFor(31_000);
        const [first] = openBuyIds(sc);
        const firstState = exitStateRow(sc, first);
        expect(firstState).toBeDefined();

        // A deliberate buy of the same token on the live pair (the factory answers getPair for it).
        sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
        let settled = false;
        const deliberate = sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, parseEther('0.01'), sc.dex);
        deliberate.then(
            () => (settled = true),
            () => (settled = true),
        );
        await driveChain(sc, { mode: 'land', until: () => settled, what: 'the deliberate buy landing', maxVirtualMs: 300_000 });
        await stepUntil(deliberate);
        // Both positions registered with anti-rug, their backfills run and the subscription settled.
        await settleAntiRugArming(sc, 2);
        const open = openBuyIds(sc);

        const fromTimeline = sc.timeline.entries.length;
        await stepFor(30_000);
        const polled = new Set(exitStateWrites(sc, fromTimeline));

        // closes-finding: AUD-EXIT-018
        fixedBug(ctx, 'AUD-EXIT-018', {
            claim: 'second-trade-replaces-first-monitor',
            correct: { everyOpenTradePolled: true },
            actual: { everyOpenTradePolled: open.length > 0 && open.every((id) => polled.has(id)) },
        });
        // Counterparts (old -> new): two open trades, only the second polled and the first's state
        // frozen -> two open trades, each polled by its own monitor (its own exit_state rows written).
        expect(open).toHaveLength(2);
        expect([...polled].sort((a, b) => a - b)).toEqual(open);
        expect(firstState).toBeDefined();
    });
});
