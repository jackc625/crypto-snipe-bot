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
// How two open trades of one token arise (path by path). A second snipe of the same token is refused
// by the sniped check (src/bot.ts handleNewPairForChain / handleNewV3PoolForChain, db.ts
// isTokenSniped, any row of the token on the chain). The double-buy race of two detection events
// before either writes a row (AUD-BUY-004) is closed by the chain:token claim (24-10). A deliberate
// buy of a token the chain still holds is refused since operator ruling D-70 (24-13: an open buy row
// of the token refuses it, before the typed confirmation and inside the nonce lock). What remains is
// a database that already holds two open trades of one token when the bot starts: an older build
// wrote them (a deliberate buy of a held token, allowed from 21.3-06 WR-02 until D-70; or the
// AUD-BUY-004 race before 24-10), and the boot's resume arms every open trade.
//
// Plan 24-13 continuation (operator ruling D-70): this file used to make the second trade with a
// deliberate buy of the held token in this process; D-70 refuses that buy, so the setup moved to the
// resume path above (a recorded non-weakening edit: the claim, its correct and actual texts and the
// counterparts are unchanged; the trades reach the same per-position registration through the
// resume's startExitMonitor/resumeExitMonitor calls instead of the buy's).
//
// Proof on the real path, claim second-trade-replaces-first-monitor: a real ETH V2 snipe is bought
// and armed (trade 1, its exit monitor polling every 5 s), and the database file also holds a second
// open buy row of the same token with its own exit_state and LP-baseline rows (trade 2, written as an
// older build left it). The bot restarts on the same file and runs the boot's own steps (intent
// reconciliation, the exit-monitor resume, the anti-rug resume). Over the next 30 s of fake time (six
// poll intervals) the database writes of exit_state (the step every poll ends with) are read from the
// harness's DB capture. Correct: every open trade of the token keeps its own monitor and baseline, so
// each is polled. With the fix reversed: only the trade resumed last is polled; the other's interval
// was cleared by the second registration and its state frozen.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { settleAntiRugArming } from './fixtures/AUD-TX-002-lock.ts';
import { buyAndMine, exitStateRow, listen, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

const DEAD = '0x000000000000000000000000000000000000dead';
/** Contract code for the anti-rug allowlist entries, so the resume's allowlist check passes as on mainnet. */
const LOCKER_CODE = '0x608060405234801561001057600080fd5b50600436106100365760003560e01c8063';

function openBuyIds(sc: Scenario): number[] {
    return (
        sc.graph.db
            .prepare("SELECT id FROM trades WHERE token = ? AND chain = ? AND action = 'buy' AND status = 'pending' ORDER BY id")
            .all(sc.token.toLowerCase(), sc.chain) as Array<{ id: number }>
    ).map((r) => r.id);
}

/** Trade ids whose exit_state the bot wrote since timeline entry `from` (the poll's step-8 persist). */
function exitStateWrites(sc: Scenario, from: number): number[] {
    return sc.timeline.entries
        .slice(from)
        .filter((e) => e.kind === 'db' && e.table === 'exit_state' && (e.op === 'insert' || e.op === 'update'))
        .map((e) => Number((e as { row: Record<string, unknown> }).row.trade_id));
}

/** Copy one row of `table` (selected by `where`), with `set` applied and `drop` columns left to their defaults; returns the new rowid. */
function copyRow(sc: Scenario, table: string, where: string, arg: number, set: Record<string, unknown>, drop: string[] = []): number {
    const row = sc.graph.db.prepare(`SELECT * FROM ${table} WHERE ${where}`).get(arg) as Record<string, unknown> | undefined;
    if (!row) throw new Error(`copyRow: no ${table} row where ${where} (${arg})`);
    for (const c of drop) Reflect.deleteProperty(row, c);
    Object.assign(row, set);
    const cols = Object.keys(row);
    return Number(sc.graph.db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((c) => `@${c}`).join(', ')})`).run(row).lastInsertRowid);
}

describe('AUD-EXIT-018: one exit monitor per chain:token', () => {
    it(
        "second-trade-replaces-first-monitor: with two open trades of one token resumed at boot, the second trade's exit monitor replaces the first one's, which is then never polled",
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
            for (const e of [...sc.ctx.chain.antiRug.allowlistV2, ...sc.ctx.chain.antiRug.allowlistV3])
                if (e.address.toLowerCase() !== DEAD) sc.node.setCode(e.address, LOCKER_CODE);
            await listen(sc);
            await buyAndMine(sc);
            await waitAntiRugArmed(sc);
            const first = must(openBuyIds(sc)[0], 'the first open buy id');
            const firstState = exitStateRow(sc, first);
            expect(firstState).toBeDefined();

            // Trade 2: a second open buy row of the same token, as an older build left it (a deliberate buy
            // of the held token before D-70), with its own exit_state and LP-baseline rows.
            const second = copyRow(
                sc,
                'trades',
                'id = ?',
                first,
                {
                    tx_hash: `0x${'2b'.repeat(32)}`,
                    timestamp: (sc.graph.db.prepare('SELECT timestamp FROM trades WHERE id = ?').get(first) as { timestamp: number }).timestamp + 60,
                },
                ['id'],
            );
            copyRow(sc, 'exit_state', 'trade_id = ?', first, { trade_id: second });
            copyRow(sc, 'lp_baseline', 'trade_id = ?', first, { trade_id: second });
            expect(openBuyIds(sc)).toEqual([first, second]);

            // The bot stops; the next start runs on the same database file and runs the boot's own steps.
            await restartGraph(sc);
            await stepUntil(sc.graph.bot.reconcileBuyIntents([sc.ctx]), { maxSteps: 20_000 });
            await stepUntil(sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]), { maxSteps: 20_000 });
            await stepUntil(sc.graph.bot.resumeAntiRugMonitoring([sc.ctx]), { maxSteps: 20_000 });
            // Both positions registered with anti-rug by the resume and the subscription settled (the
            // fixture's op counts span both sides of the restart, so the registrations are read from the
            // restarted detector itself; the fixture's count of 1 is then the settle step alone).
            await stepUntilTrue(() => [first, second].every((id) => sc.graph.registry.getRegisteredPositions('eth').some((p) => p.tradeId === id)), {
                what: 'both resumed positions registered with anti-rug',
                maxSteps: 20_000,
            });
            await settleAntiRugArming(sc, 1);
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
        },
    );
});
