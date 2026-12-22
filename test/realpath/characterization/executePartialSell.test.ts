// test/realpath/characterization/executePartialSell.test.ts
// Phase 27 plan 27-24 Task 3 (STRUCT-06, AC-16): characterization pins for executePartialSell
// (src/exit/partialSell.ts 55-559), the take-profit partial sell, written before its break-up (27-30). Each test runs
// the real partial sell on the real-path harness: dispatched by the running bot's own exit poll when another
// wallet's real router buy lifts the price past the 2x tier (or, where named, a direct call of the exported function
// with what the poll would pass), driven through its real approval, its real Flashbots sell (sendTxWithRetry inside
// the real withNonceLock), its real sell lock and its real finality re-check, and asserts what today's code does:
// the sell it signs, the partial_sell row and the tiers it completes (exit_state and memory), the close, the
// reorg repairs, the yields to an anti-rug exit, its alerts and log ops.
//
// Branch lines pinned here (ids of src/exit/partialSell.ts at the 27-23 measurement): 110:12, 126:8, 126:36, 138:8,
// 138:12, 138:26, 143:8, 151:8, 161:8 (both arms), 175:8, 177:12 (true arm), 184:27, 192:8 (implicit else), 194:8
// (true arm), 202:108, 203:8, 238:8, 248:8, 252:8, 254:8, 289:20, 327:8, 329:12, 374:16, 389:8, 432:8, 435:16,
// 447:189, 488:19, 522:8, 536:12 (implicit else), 536:16; and, so the pin set stays this one file, every other arm
// and nested function of the span the rest of the suite reached (the V2 and V3 approval and sell bodies, 307, 324,
// 404, 458, 460, 483, 484, 511, 516, 547-557). Not pinned (not-reachable candidates for the operator, see the 27-24
// notes): 159:50, 177:12 (implicit else), 184:45, 192:8 (true arm), 194:8 (implicit else), 217:8, 319:15, 379:16,
// 383:45, 384:44, 404:8 (implicit else), 413:30, 436:21, 438:20, 460:22 (implicit else), 462:18, 465:12, 511:8
// (implicit else), 516:51, 536:12 (true arm), 536:39, 536:77; and the approved 447:208.
//
// The worlds: a real ETH position (V2 unless named) with one 2x:50 take-profit tier, bought and armed by the running
// bot (heldPosition). The token's wallet balance answer is the bought amount less every mined sell of the wallet
// (the sell path), scaled when a test needs the tier clamped to the whole balance (a token that took holders'
// tokens, AUD-EXIT-040). Reorgs are the node's own (FakeNode.reorg); the yields are the real anti-rug exit
// (triggerAntiRugExit) of the same token promoting the partial's nonce-lock ticket, the partial queued behind a test
// op holding the wallet lock (the real withNonceLock, fixtures/AUD-TX-002-lock.ts) or with one of its reads held.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything. Faults are the node's own
// answers (a failed or held read, a reverting quote) and real SQLite write errors raised by a trigger.

import { describe, expect, it } from 'vitest';
import { Interface, getAddress } from 'ethers';
import { encodeResult, REVERT_EMPTY, type HoldHandle, type Submitted } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, v2AmountOut, type Scenario } from '../harness/world.ts';
import { driveChain, heldPosition, type HeldPosition } from '../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { approvalsSubmitted, decodeSellRaw, foreignTrade, installSellPath, sellRouterOf, sellsSubmitted } from '../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { buyAndMine, buyRow, listen, opEntries, opLogged, waitAntiRugArmed } from '../triage/fixtures/AUD-EXIT-002-position.ts';
import { graphWithNonceLock } from '../triage/fixtures/AUD-TX-002-lock.ts';
import { dispatchExit, driveWallet, heldT, heldU, TAKEOVER_WINDOW_MS } from '../triage/fixtures/AUD-TX-036-takeover.ts';
import { must } from '../../helpers/must.ts';

const ERC20 = new Interface(['function approve(address spender, uint256 amount) returns (bool)']);
const APPROVE = must(ERC20.getFunction('approve'), "ERC20.getFunction('approve')").selector;

/** A real ETH position with one 2x:50 tier, bought and armed by the running bot (its exit poll running). */
async function held<D extends 'v2' | 'v3'>(dexType: D, overrides: Record<string, string> = {}): Promise<{ sc: Scenario<D>; pos: HeldPosition }> {
    const sc = await createScenario({
        chain: 'eth',
        dexType,
        overrides: { PARTIAL_SELL_TARGETS: '2x:50', ETH_ANTIRUG_LIVE_EXECUTE: 'true', ...overrides },
    });
    const pos = await heldPosition(sc);
    return { sc, pos };
}

/** The wallet's mined sells of the token (through the scenario's sell router), summed. */
function soldMined(sc: Scenario): bigint {
    const w = sc.wallet.address.toLowerCase();
    const router = sellRouterOf(sc);
    return sc.node.submitted
        .filter((s) => s.status === 'mined' && (s.tx.from ?? '').toLowerCase() === w)
        .map((s) => decodeSellRaw(s.raw, router, sc.token))
        .reduce((a, d) => a + (d?.amountIn ?? 0n), 0n);
}

/** The wallet's balance answer: `wallet(sold)` (sold = every mined sell of the wallet), the pool reserve for the pair. */
function holding(sc: Scenario, wallet: (sold: bigint) => bigint): void {
    const w = sc.wallet.address.toLowerCase();
    sc.node.setRead(sc.token, 'balanceOf(address)', ({ args }) => {
        const who = String(args[0]).toLowerCase();
        if (who === sc.pair.toLowerCase()) return encodeResult(['uint256'], [sc.reserves.token]);
        const left = who === w ? wallet(soldMined(sc)) : 0n;
        return encodeResult(['uint256'], [left > 0n ? left : 0n]);
    });
}

/** Another wallet buys with half the pool's ETH: the price is about 2.25x, past the 2x tier. */
async function pump(sc: Scenario): Promise<void> {
    await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
}

function partialRows(sc: Scenario): Array<{ id: number; tx_hash: string | null; block: number | null; amount_in: string; buy_trade_id: number | null }> {
    return sc.graph.db
        .prepare("SELECT id, tx_hash, block, amount_in, buy_trade_id FROM trades WHERE token = ? AND action = 'partial_sell' ORDER BY id")
        .all(sc.token.toLowerCase()) as Array<{ id: number; tx_hash: string | null; block: number | null; amount_in: string; buy_trade_id: number | null }>;
}

/** The stored completed tier targets (exit_state.partial_tiers_completed_targets), or null with no row. */
function storedTargets(sc: Scenario, tradeId: number): string[] | null {
    const r = sc.graph.db.prepare('SELECT partial_tiers_completed_targets AS v FROM exit_state WHERE trade_id = ?').get(tradeId) as
        { v: string | null } | undefined;
    return r ? (JSON.parse(r.v ?? '[]') as string[]) : null;
}

function alertsSince(from: number): string[] {
    return recordedAlerts()
        .slice(from)
        .map((a) => a.message);
}

/** Mine `n` empty blocks, one every 12 s of fake time. */
async function emptyBlocks(sc: Scenario, n: number): Promise<void> {
    for (let i = 0; i < n; i++) {
        await stepFor(12_000, 50);
        sc.node.mine({ include: [] });
    }
}

/** Drive the chain (bundles land) until the partial sell ended and released the token's sell lock. */
async function partialEnds(sc: Scenario, fromLog: number, done: () => boolean = () => opLogged('exit.partial.executed', fromLog)): Promise<void> {
    await driveChain(sc, {
        mode: 'land',
        until: () => done() && sc.graph.exitManager.sellLockHolder(sc.chain, sc.token) === null,
        what: 'the partial sell ending',
        maxVirtualMs: 300_000,
    });
}

function landedPartial(sc: Scenario, fromSubmit: number): { hash: string; block: number; targets: number[] } {
    const s = must(
        sc.node.submitted.slice(fromSubmit).find((x) => x.status === 'mined' && decodeSellRaw(x.raw, sellRouterOf(sc), sc.token) !== null),
        "sc.node.submitted.slice(fromSubmit).find((x) => x.status === 'mined...",
    );
    return { hash: s.hash, block: must(s.block, 's.block'), targets: s.targetBlocks };
}

/** A real SQLite write error on every partial_sell row insert. */
function failPartialRowWrites(sc: Scenario): void {
    sc.graph.db.exec(
        "CREATE TRIGGER csb_char_partial_row_fault BEFORE INSERT ON trades WHEN NEW.action = 'partial_sell' BEGIN SELECT RAISE(ABORT, 'characterization: partial row write fault'); END;",
    );
}

/** The wallet's router allowance: 0 until an approval of the router the wallet mines after `fromSubmit`. */
function allowanceUntilApproved(sc: Scenario, fromSubmit: number, spender: string): void {
    const router = getAddress(spender);
    sc.node.setRead(sc.token, 'allowance(address,address)', () => {
        let a = 0n;
        for (const s of sc.node.submitted.slice(fromSubmit)) {
            if (s.status !== 'mined' || !s.tx.to || getAddress(s.tx.to) !== getAddress(sc.token) || s.tx.data.slice(0, 10) !== APPROVE) continue;
            const d = ERC20.decodeFunctionData('approve', s.tx.data);
            if (getAddress(d[0] as string) === router) a = d[1] as bigint;
        }
        return encodeResult(['uint256'], [a]);
    });
}

/** The V2 router's quote on the scenario reserves; a sell of more than `probeMax` reverts while `dead()` holds. */
function v2Quote(sc: Scenario<'v2'>, dead: () => boolean, probeMax: bigint): void {
    sc.node.setRead(sc.dex.routerAddress, 'getAmountsOut(uint256,address[])', ({ args }) => {
        const amountIn = args[0] as bigint;
        const selling = String((args[1] as unknown[])[0]).toLowerCase() === sc.token.toLowerCase();
        if (selling && amountIn > probeMax && dead()) return REVERT_EMPTY;
        const out = selling ? v2AmountOut(amountIn, sc.reserves.token, sc.reserves.weth) : v2AmountOut(amountIn, sc.reserves.weth, sc.reserves.token);
        return encodeResult(['uint256[]'], [[amountIn, out]]);
    });
}

describe('executePartialSell characterization (src/exit/partialSell.ts 55-559)', () => {
    it(
        'pins the landed V2 partial: its row, the tier stored, the remaining alert (404, 458, 460, 483 false, 511, 516); final at depth it does nothing more (106, 107:16 true)',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held('v2');
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const fromAlert = recordedAlerts().length;
            await pump(sc);
            await partialEnds(sc, fromLog);
            const sale = landedPartial(sc, fromSubmit);
            expect(partialRows(sc)).toEqual([
                {
                    id: expect.any(Number) as unknown,
                    tx_hash: sale.hash,
                    block: sale.block,
                    amount_in: (pos.bought / 2n).toString(),
                    buy_trade_id: pos.tradeId,
                },
            ]);
            expect(storedTargets(sc, pos.tradeId)).toEqual(['2']);
            expect(alertsSince(fromAlert).filter((m) => m.startsWith('*Partial sell'))).toEqual([
                expect.stringMatching(/^\*Partial sell:\* 2x:50% at 2\.\d\dx$/),
                '*Partial sell confirmed:* sold 50% | Remaining: 50% trailing',
            ]);
            expect(sc.graph.db.prepare("SELECT state FROM exit_attempts WHERE trade_id = ? AND kind = 'partial'").all(pos.tradeId)).toEqual([
                { state: 'landed' },
            ]);
            await emptyBlocks(sc, sc.ctx.chain.confirmDepth + 1);
            await stepFor(2_000, 50);
            expect(opLogged('exit.partial.final-teardown', fromLog)).toBe(false);
            expect(buyRow(sc)?.status).toBe('pending');
        },
    );

    it(
        'pins 110:12 (true arm), 484:12 (true arm): a partial clamped to the whole balance closes the position pending its depth; final with the balance at or below dust, exit_state is deleted',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held('v2');
            holding(sc, (sold) => (pos.bought * 40n) / 100n - sold);
            const fromLog = recordedLogs().length;
            await pump(sc);
            await partialEnds(sc, fromLog);
            expect(opEntries('exit.partial.closed-position', fromLog).map((e) => e.closePending)).toEqual([true]);
            expect(buyRow(sc)?.status).toBe('sold');
            expect(storedTargets(sc, pos.tradeId)).not.toBeNull();
            await emptyBlocks(sc, sc.ctx.chain.confirmDepth + 1);
            await stepUntilTrue(() => opLogged('exit.partial.final-teardown', fromLog), { what: 'the final teardown', stepMs: 50 });
            expect(storedTargets(sc, pos.tradeId)).toBeNull();
        },
    );

    it(
        'pins 110:12 (implicit else): a partial that closed the position, final at its depth with the balance above dust again (tokens came back): the position is restored as held',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held('v2');
            let extra = 0n;
            holding(sc, (sold) => (pos.bought * 40n) / 100n - sold + extra);
            const fromLog = recordedLogs().length;
            await pump(sc);
            await partialEnds(sc, fromLog);
            expect(buyRow(sc)?.status).toBe('sold');
            extra = pos.bought / 4n;
            await emptyBlocks(sc, sc.ctx.chain.confirmDepth + 1);
            await stepUntilTrue(() => opLogged('exit.partial.held-at-depth', fromLog), { what: 'the held-at-depth restore', stepMs: 50 });
            expect(must(opEntries('exit.partial.held-at-depth', fromLog)[0], "opEntries('exit.partial.held-at-depth', fromLog)[0]").held).toBe(
                (pos.bought / 4n).toString(),
            );
            expect(buyRow(sc)?.status).toBe('pending');
        },
    );

    it(
        'pins 143:8 (true arm): a landed partial whose row could not be written fails (retried next cycle); a reorg of it finds no row to repair (reorged-unbound)',
        { timeout: 120_000 },
        async () => {
            const { sc } = await held('v2', { ETH_CONFIRM_DEPTH: '2', MEV_BUY_TARGET_BLOCKS: '4' });
            failPartialRowWrites(sc);
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            await pump(sc);
            await partialEnds(sc, fromLog, () => opLogged('exit.partial.failed', fromLog));
            sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
            const sale = landedPartial(sc, fromSubmit);
            sc.node.reorg({ fromBlock: sale.block, drop: [sale.hash] });
            await emptyBlocks(sc, 1);
            await stepUntilTrue(() => opLogged('exit.partial.reorged-unbound', fromLog), { what: 'the unbound reorg log', stepMs: 50, maxSteps: 2_000 });
            expect(opEntries('exit.partial.reorged-unbound', fromLog)[0]).toMatchObject({ hash: sale.hash, outcome: 'reorged-out' });
            expect(partialRows(sc)).toEqual([]);
        },
    );

    it(
        'pins 151:8 (true arm), 126:36: a partial reorged out and mined again in another block before the depth re-check is relanded: its row moves to the new block',
        { timeout: 120_000 },
        async () => {
            const { sc } = await held('v2', { ETH_CONFIRM_DEPTH: '2', MEV_BUY_TARGET_BLOCKS: '4' });
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            await pump(sc);
            await partialEnds(sc, fromLog);
            sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
            const sale = landedPartial(sc, fromSubmit);
            sc.node.reorg({ fromBlock: sale.block, drop: [sale.hash] });
            const relandedAt = sc.node.mine({ include: [sale.hash] });
            expect(relandedAt).not.toBe(sale.block);
            await emptyBlocks(sc, 2);
            await stepUntilTrue(() => opLogged('exit.partial.relanded', fromLog), { what: 'the relanded repair', stepMs: 50, maxSteps: 2_000 });
            expect(partialRows(sc).map((r) => r.block)).toEqual([relandedAt]);
        },
    );

    it(
        'pins 161:12, 175:8 and 177:12 (true arms), 184: a partial reorged out that could still land and then lands again keeps its row, moved to its new block',
        { timeout: 120_000 },
        async () => {
            const { sc } = await held('v2', { ETH_CONFIRM_DEPTH: '2', MEV_BUY_TARGET_BLOCKS: '4' });
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            await pump(sc);
            await partialEnds(sc, fromLog);
            sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
            const sale = landedPartial(sc, fromSubmit);
            sc.node.reorg({ fromBlock: sale.block, drop: [sale.hash] });
            await emptyBlocks(sc, 1);
            await stepUntilTrue(() => opLogged('exit.partial.reorged-pending', fromLog), { what: 'the reorged-pending log', stepMs: 50, maxSteps: 2_000 });
            const at = sc.node.mine({ include: [sale.hash] });
            await emptyBlocks(sc, 2);
            await stepUntilTrue(() => opLogged('exit.partial.relanded-after-reorg', fromLog), { what: 'the landed-again repair', stepMs: 50, maxSteps: 2_000 });
            expect(opEntries('exit.partial.relanded-after-reorg', fromLog)[0]).toMatchObject({ hash: sale.hash, block: at });
            expect(partialRows(sc).map((r) => r.block)).toEqual([at]);
        },
    );

    it(
        'pins 192:8 (implicit else), 194:8, 202:108 and 203:8 (true arms): a partial reorged out that can no longer land: its row removed, its attempt marked reorged out, its tier reopened in memory and in exit_state, one alert',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held('v2', { ETH_CONFIRM_DEPTH: '2', MEV_BUY_TARGET_BLOCKS: '4' });
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            await pump(sc);
            await partialEnds(sc, fromLog);
            sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
            const sale = landedPartial(sc, fromSubmit);
            const fromAlert = recordedAlerts().length;
            sc.node.reorg({ fromBlock: sale.block, drop: [sale.hash] });
            while (sc.node.head <= Math.max(...sale.targets)) await emptyBlocks(sc, 1);
            await stepUntilTrue(() => opLogged('exit.partial.reorged-tiers-reopened', fromLog), { what: 'the tiers reopened', stepMs: 50, maxSteps: 4_000 });
            expect(opEntries('exit.partial.reorged-tiers-reopened', fromLog)[0]).toMatchObject({ tiers: [0], stored: true });
            expect(partialRows(sc)).toEqual([]);
            expect(storedTargets(sc, pos.tradeId)).toEqual([]);
            expect(sc.graph.db.prepare("SELECT state FROM exit_attempts WHERE trade_id = ? AND kind = 'partial'").all(pos.tradeId)).toEqual([
                { state: 'reorged-out' },
            ]);
            expect(alertsSince(fromAlert).filter((m) => m.startsWith('*[REORG]*'))).toEqual([
                expect.stringContaining('partial sell (2x:50%) was reorged out of the chain and can no longer land'),
            ]);
        },
    );

    it(
        'pins 161:8 (implicit else): a partial reorged out when its bundle can already no longer land (no target block left at the re-check) is removed at once, with no pending wait',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held('v2', { ETH_CONFIRM_DEPTH: '2' });
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            await pump(sc);
            await partialEnds(sc, fromLog);
            sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
            const sale = landedPartial(sc, fromSubmit);
            sc.node.reorg({ fromBlock: sale.block, drop: [sale.hash] });
            while (sc.node.head <= Math.max(...sale.targets)) sc.node.mine({ include: [] });
            await emptyBlocks(sc, 1);
            await stepUntilTrue(() => opLogged('exit.partial.reorged-tiers-reopened', fromLog), { what: 'the tiers reopened', stepMs: 50, maxSteps: 4_000 });
            expect(opLogged('exit.partial.reorged-pending', fromLog)).toBe(false);
            expect(partialRows(sc)).toEqual([]);
            expect(storedTargets(sc, pos.tradeId)).toEqual([]);
        },
    );

    it(
        'pins 126:8 and 138:26 (false arm), 138:8 (implicit else): a partial that closed the position, reorged out for good with the tokens back in the wallet: the position is restored as held',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held('v2', { ETH_CONFIRM_DEPTH: '2', MEV_BUY_TARGET_BLOCKS: '4' });
            holding(sc, (sold) => (pos.bought * 40n) / 100n - sold);
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            await pump(sc);
            await partialEnds(sc, fromLog);
            expect(buyRow(sc)?.status).toBe('sold');
            const sale = landedPartial(sc, fromSubmit);
            sc.node.reorg({ fromBlock: sale.block, drop: [sale.hash] });
            while (sc.node.head <= Math.max(...sale.targets)) await emptyBlocks(sc, 1);
            await stepUntilTrue(() => buyRow(sc)?.status === 'pending', { what: 'the position restored as held', stepMs: 50, maxSteps: 4_000 });
            expect(opLogged('exit.partial.reorged-tiers-reopened', fromLog)).toBe(true);
            expect(opLogged('exit.partial.reorg-balance-failed', fromLog)).toBe(false);
        },
    );

    it(
        'pins 138:12 (false arm: the balance read failed): a partial that closed the position, reorged out for good, whose balance cannot be re-read: restored as held (fail safe)',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held('v2', { ETH_CONFIRM_DEPTH: '2', MEV_BUY_TARGET_BLOCKS: '4' });
            holding(sc, (sold) => (pos.bought * 40n) / 100n - sold);
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            await pump(sc);
            await partialEnds(sc, fromLog);
            const sale = landedPartial(sc, fromSubmit);
            sc.node.failNext('eth_call', {
                to: sc.token,
                selector: 'balanceOf(address)',
                after: () => opLogged('exit.partial.reorged-tiers-reopened', fromLog),
            });
            sc.node.reorg({ fromBlock: sale.block, drop: [sale.hash] });
            while (sc.node.head <= Math.max(...sale.targets)) await emptyBlocks(sc, 1);
            await stepUntilTrue(() => opLogged('exit.partial.reorg-balance-failed', fromLog), {
                what: 'the failed balance re-read',
                stepMs: 50,
                maxSteps: 4_000,
            });
            await stepUntilTrue(() => buyRow(sc)?.status === 'pending', { what: 'the position restored as held', stepMs: 50, maxSteps: 4_000 });
        },
    );

    it(
        'pins 138:8 (true arm): a partial that closed the position, reorged out for good, with the wallet still at 0 (its tokens gone elsewhere): the close stays pending',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held('v2', { ETH_CONFIRM_DEPTH: '2', MEV_BUY_TARGET_BLOCKS: '4' });
            let gone = false;
            holding(sc, (sold) => (gone ? 0n : (pos.bought * 40n) / 100n - sold));
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            await pump(sc);
            await partialEnds(sc, fromLog);
            gone = true;
            const sale = landedPartial(sc, fromSubmit);
            sc.node.reorg({ fromBlock: sale.block, drop: [sale.hash] });
            while (sc.node.head <= Math.max(...sale.targets)) await emptyBlocks(sc, 1);
            await stepUntilTrue(() => opLogged('exit.partial.reorged-tiers-reopened', fromLog), { what: 'the tiers reopened', stepMs: 50, maxSteps: 4_000 });
            await stepFor(5_000, 50);
            expect(buyRow(sc)?.status).toBe('sold');
            expect(opLogged('exit.partial.reorg-balance-failed', fromLog)).toBe(false);
        },
    );

    it('pins 226:12 (true arm): with an exit attempt of the position unresolved, the dispatched partial sends nothing', { timeout: 120_000 }, async () => {
        const { sc, pos } = await held('v2');
        sc.graph.db
            .prepare(
                `INSERT INTO exit_attempts (trade_id, intent_id, kind, tier_target, amount_raw, nonce, signed_hashes, state, created_block, created_at)
                     VALUES (?, NULL, 'full', NULL, '1', 99, '[]', 'signed', ?, ?)`,
            )
            .run(pos.tradeId, sc.node.head, Math.floor(Date.now() / 1000));
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;
        await pump(sc);
        await stepUntilTrue(() => opLogged('exit.partial.attempt-unresolved', fromLog), { what: 'the partial dropped', stepMs: 50, maxSteps: 2_000 });
        expect(sellsSubmitted(sc).filter((s) => sc.node.submitted.findIndex((x) => x.hash === s.hash) >= fromSubmit)).toEqual([]);
    });

    it('pins 238:8 (true arm): a wallet that holds none of the token when the partial runs sells nothing (amount 0)', { timeout: 120_000 }, async () => {
        const { sc } = await held('v2');
        holding(sc, () => 0n);
        const fromLog = recordedLogs().length;
        await pump(sc);
        await stepUntilTrue(
            () =>
                recordedLogs()
                    .slice(fromLog)
                    .some((l) => l.msg === 'Partial sell amount is 0, skipping'),
            {
                what: 'the zero-amount skip',
                stepMs: 50,
                maxSteps: 2_000,
            },
        );
        expect(opLogged('exit.partial.submitted', fromLog)).toBe(false);
    });

    it('pins 254:8 (true arm): the floor quote of the amount sold fails: nothing is signed (no floor)', { timeout: 120_000 }, async () => {
        const { sc, pos } = await held('v2');
        v2Quote(sc, () => true, pos.bought / 100n);
        const fromLog = recordedLogs().length;
        await pump(sc);
        await stepUntilTrue(() => opEntries('exit.sell.no-floor', fromLog).length > 0, { what: 'the no-floor refusal', stepMs: 50, maxSteps: 2_000 });
        expect(opEntries('exit.sell.no-floor', fromLog)[0]).toMatchObject({ reason: 'partial-sell' });
        expect(opLogged('exit.partial.submitted', fromLog)).toBe(false);
    });

    it(
        'pins 327:8 (true arm) and 329:12 (implicit else): the partial approves the router first (its exit-time approval), takes the floor again, then sells',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held('v2');
            const fromSubmit = sc.node.submitted.length;
            allowanceUntilApproved(sc, fromSubmit, sc.dex.routerAddress);
            const fromLog = recordedLogs().length;
            await pump(sc);
            await partialEnds(sc, fromLog);
            expect(
                approvalsSubmitted(sc)
                    .filter((a) => sc.node.submitted.findIndex((x) => x.hash === a.hash) >= fromSubmit)
                    .map((a) => a.amount),
            ).toEqual([pos.bought / 2n]);
            expect(opEntries('exit.sell.floor-requoted', fromLog)).toHaveLength(1);
            expect(partialRows(sc)).toHaveLength(1);
        },
    );

    it('pins 329:12 (true arm): after its exit-time approval the floor taken again has no quote: the sell is not sent', { timeout: 120_000 }, async () => {
        const { sc, pos } = await held('v2');
        const fromSubmit = sc.node.submitted.length;
        allowanceUntilApproved(sc, fromSubmit, sc.dex.routerAddress);
        const approved = (): boolean =>
            approvalsSubmitted(sc).some((a) => sc.node.submitted.findIndex((x) => x.hash === a.hash) >= fromSubmit && sc.node.isMined(a.hash));
        v2Quote(sc, approved, pos.bought / 100n);
        const fromLog = recordedLogs().length;
        await pump(sc);
        await driveChain(sc, {
            mode: 'land',
            until: () => opEntries('exit.sell.no-floor', fromLog).length > 0 && sc.graph.exitManager.sellLockHolder(sc.chain, sc.token) === null,
            what: 'the requote refusal',
        });
        expect(opLogged('exit.partial.submitted', fromLog)).toBe(false);
        expect(partialRows(sc)).toEqual([]);
    });

    it(
        'pins 252:8 (true arm): an anti-rug exit of the same token promotes the partial while it reads the balance: it yields before its floor',
        { timeout: 180_000 },
        async () => {
            const { sc, pos } = await held('v2');
            let pumped = false;
            const balance: HoldHandle = sc.node.hold('eth_call', {
                to: sc.token,
                selector: 'balanceOf(address)',
                after: () => pumped && sc.graph.exitManager.sellLockHolder(sc.chain, sc.token) !== null,
            });
            const fromLog = recordedLogs().length;
            await pump(sc);
            pumped = true;
            await stepUntilTrue(() => balance.parkedNow > 0, { what: 'the partial reading the balance', stepMs: 50, maxSteps: 2_000 });
            const d = await dispatchExit(sc, sc.dex, sc.token, null, pos.tradeId);
            await stepUntilTrue(() => opLogged('exit.antirug.upgrade-requested', fromLog), { what: 'the upgrade request', stepMs: 10, maxSteps: 2_000 });
            balance.release();
            await driveChain(sc, { mode: 'land', until: () => d.settled(), what: 'the anti-rug exit ending' });
            expect(opEntries('exit.partial.yielded-to-antirug', fromLog).map((e) => e.stage)).toEqual(['floor']);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );

    it(
        'pins 307:20 (true arm) and 324:8: the partial queued for its approval acquisition behind another op is promoted by an anti-rug exit of the same token: it yields at the approval',
        { timeout: 180_000 },
        async () => {
            const { sc, pos } = await held('v2');
            const withNonceLock = await graphWithNonceLock();
            let open!: () => void;
            const gate = new Promise<void>((resolve) => (open = resolve));
            const holder = withNonceLock(sc.ctx.chain.name, sc.wallet.address, () => gate, { op: 'test.holder' });
            const fromLog = recordedLogs().length;
            await pump(sc);
            await stepUntilTrue(() => sc.graph.exitManager.sellLockHolder(sc.chain, sc.token) !== null, {
                what: 'the partial dispatched',
                stepMs: 50,
                maxSteps: 2_000,
            });
            await stepFor(2_000, 50);
            const d = await dispatchExit(sc, sc.dex, sc.token, null, pos.tradeId);
            await stepUntilTrue(() => opLogged('nonce.lock.promoted', fromLog), { what: 'the queued approval promoted', stepMs: 10, maxSteps: 2_000 });
            open();
            await holder;
            await driveChain(sc, { mode: 'land', until: () => d.settled(), what: 'the anti-rug exit ending' });
            expect(opEntries('exit.partial.yielded-to-antirug', fromLog).map((e) => e.stage)).toEqual(['approve']);
        },
    );

    it('pins 289:20 (true arm): the same on a V3 position (its SwapRouter approval acquisition)', { timeout: 180_000 }, async () => {
        const { sc, pos } = await held('v3');
        const withNonceLock = await graphWithNonceLock();
        let open!: () => void;
        const gate = new Promise<void>((resolve) => (open = resolve));
        const holder = withNonceLock(sc.ctx.chain.name, sc.wallet.address, () => gate, { op: 'test.holder' });
        const fromLog = recordedLogs().length;
        await pump(sc);
        await stepUntilTrue(() => sc.graph.exitManager.sellLockHolder(sc.chain, sc.token) !== null, {
            what: 'the partial dispatched',
            stepMs: 50,
            maxSteps: 2_000,
        });
        await stepFor(2_000, 50);
        const d = await dispatchExit(sc, sc.dex, sc.token, sc.feeTier, pos.tradeId);
        await stepUntilTrue(() => opLogged('nonce.lock.promoted', fromLog), { what: 'the queued approval promoted', stepMs: 10, maxSteps: 2_000 });
        open();
        await holder;
        await driveChain(sc, { mode: 'land', until: () => d.settled(), what: 'the anti-rug exit ending' });
        expect(opEntries('exit.partial.yielded-to-antirug', fromLog).map((e) => e.stage)).toEqual(['approve']);
    });

    it(
        'pins 374:16 and 389:8 (true arms): the partial queued for its sell acquisition behind another op is promoted by an anti-rug exit of the same token: it yields at the sell, its attempt row unwritten',
        { timeout: 180_000 },
        async () => {
            const { sc, pos } = await held('v2');
            const withNonceLock = await graphWithNonceLock();
            let open!: () => void;
            const gate = new Promise<void>((resolve) => (open = resolve));
            let holder: Promise<unknown> | null = null;
            const fromLog = recordedLogs().length;
            // The partial's attempt-block read (after its approval step) is held while a test op takes the wallet lock.
            const headRead: HoldHandle = sc.node.hold('eth_blockNumber', { after: () => opLogged('exit.partial.submitted', fromLog) });
            await pump(sc);
            await stepUntilTrue(() => headRead.parkedNow > 0, { what: 'the partial past its approval step', stepMs: 10, maxSteps: 5_000 });
            holder = withNonceLock(sc.ctx.chain.name, sc.wallet.address, () => gate, { op: 'test.holder' });
            await stepFor(100, 10);
            headRead.release();
            await stepFor(1_000, 50);
            const d = await dispatchExit(sc, sc.dex, sc.token, null, pos.tradeId);
            await stepUntilTrue(() => opLogged('nonce.lock.promoted', fromLog), { what: 'the queued sell promoted', stepMs: 10, maxSteps: 2_000 });
            open();
            await holder;
            await driveChain(sc, { mode: 'land', until: () => d.settled(), what: 'the anti-rug exit ending' });
            expect(opEntries('exit.partial.yielded-to-antirug', fromLog).map((e) => e.stage)).toEqual(['sell']);
            expect(sc.graph.db.prepare("SELECT COUNT(*) AS n FROM exit_attempts WHERE trade_id = ? AND kind = 'partial'").get(pos.tradeId)).toEqual({ n: 0 });
        },
    );

    it(
        'pins 248:8 (true arm): a V3 partial with no fee tier (a direct call, as the poll of a V3 row with no fee tier would make it) is refused as an unknown DEX type',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held('v3');
            sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
            const state = must(
                sc.graph.exitEngine.liveExitState({ kind: 'trade', tradeId: pos.tradeId }),
                "sc.graph.exitEngine.liveExitState({ kind: 'trade', tradeId: pos.tra...",
            );
            const tier = sc.graph.exitEngine.exitConfig.partialSellTiers[0];
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const ok = await stepUntil(
                sc.graph.exitEngine.executePartialSell(sc.ctx, sc.dex, sc.token, null, pos.bought / 2n, [{ tier: must(tier, 'tier'), index: 0 }], state, 2.2),
            );
            expect(ok).toBe(false);
            expect(
                recordedLogs()
                    .slice(fromLog)
                    .some((l) => l.msg === 'Unknown DEX type for partial sell'),
            ).toBe(true);
            expect(sc.node.submitted.length).toBe(fromSubmit);
            expect(sc.graph.exitManager.sellLockHolder(sc.chain, sc.token)).toBeNull();
        },
    );

    it('pins a landed V3 partial (281:8 true, 300) with its exit-time SwapRouter approval and requote', { timeout: 120_000 }, async () => {
        const { sc, pos } = await held('v3');
        const fromSubmit = sc.node.submitted.length;
        allowanceUntilApproved(sc, fromSubmit, sc.dex.swapRouterAddress);
        const fromLog = recordedLogs().length;
        await pump(sc);
        await partialEnds(sc, fromLog);
        expect(
            approvalsSubmitted(sc)
                .filter((a) => sc.node.submitted.findIndex((x) => x.hash === a.hash) >= fromSubmit)
                .map((a) => a.spender),
        ).toEqual([getAddress(sc.dex.swapRouterAddress)]);
        const sale = landedPartial(sc, fromSubmit);
        expect(partialRows(sc).map((r) => r.tx_hash)).toEqual([sale.hash]);
        expect(storedTargets(sc, pos.tradeId)).toEqual(['2']);
    });
});

// The intent-identity world (a buy whose trades row could not be written is armed under its buy intent, D-12).
describe('executePartialSell characterization: an intent-identity position', () => {
    /** A real ETH V2 snipe whose buy row cannot be written (a real SQLite write error on buy-row inserts only). */
    async function intentHeld(): Promise<{ sc: Scenario<'v2'>; bought: bigint }> {
        const sc = await createScenario({
            chain: 'eth',
            dexType: 'v2',
            overrides: { PARTIAL_SELL_TARGETS: '2x:50', ETH_CONFIRM_DEPTH: '2', MEV_BUY_TARGET_BLOCKS: '4' },
        });
        await listen(sc);
        sc.graph.db.exec(
            "CREATE TRIGGER csb_char_buy_row_fault BEFORE INSERT ON trades WHEN NEW.action = 'buy' BEGIN SELECT RAISE(ABORT, 'characterization: buy row write fault'); END;",
        );
        const { buy } = await buyAndMine(sc);
        await waitAntiRugArmed(sc);
        if (!opEntries('exit.monitor.started').some((e) => typeof e.position === 'string' && e.position.startsWith('intent:')))
            throw new Error('intentHeld: the monitor did not start under the intent');
        const bought = v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token);
        installSellPath(sc, { bought });
        return { sc, bought };
    }

    it(
        'pins 432:8 and 435:16 (true arms): the landed partial of an intent-identity position marks its tier in memory and writes its row through the attempt',
        { timeout: 120_000 },
        async () => {
            const { sc, bought } = await intentHeld();
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            await pump(sc);
            await partialEnds(sc, fromLog);
            const sale = landedPartial(sc, fromSubmit);
            expect(partialRows(sc)).toEqual([
                { id: expect.any(Number) as unknown, tx_hash: sale.hash, block: sale.block, amount_in: (bought / 2n).toString(), buy_trade_id: null },
            ]);
            expect(opLogged('exit.partial.closed-position', fromLog)).toBe(false);
        },
    );

    it(
        'pins 447:189 (true arm): the landed partial of an intent-identity position whose row cannot be written is alerted with the write error and kept in memory',
        { timeout: 120_000 },
        async () => {
            const { sc } = await intentHeld();
            failPartialRowWrites(sc);
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            await pump(sc);
            await partialEnds(sc, fromLog);
            expect(opLogged('exit.partial.row-write-failed', fromLog)).toBe(true);
            expect(alertsSince(fromAlert).filter((m) => m.includes('its trades row could not be written'))).toEqual([
                expect.stringContaining('(characterization: partial row write fault); its tiers are marked sold'),
            ]);
            expect(partialRows(sc)).toEqual([]);
        },
    );

    it(
        'pins 488:19 (the else: an intent-identity close at once): a partial clamped to the whole balance of an intent-identity position closes it at once',
        { timeout: 120_000 },
        async () => {
            const { sc, bought } = await intentHeld();
            holding(sc, (sold) => (bought * 40n) / 100n - sold);
            const fromLog = recordedLogs().length;
            await pump(sc);
            await partialEnds(sc, fromLog);
            expect(opEntries('exit.partial.closed-position', fromLog).map((e) => e.closePending)).toEqual([false]);
            expect(opLogged('exit.close.intent-identity', fromLog)).toBe(true);
        },
    );

    it(
        'pins 202:108 (false arm) and 203:8 (implicit else): an intent-identity partial reorged out for good: its row removed and its tier reopened in memory only (no exit_state row)',
        { timeout: 120_000 },
        async () => {
            const { sc } = await intentHeld();
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            await pump(sc);
            await partialEnds(sc, fromLog);
            sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
            const sale = landedPartial(sc, fromSubmit);
            sc.node.reorg({ fromBlock: sale.block, drop: [sale.hash] });
            while (sc.node.head <= Math.max(...sale.targets)) await emptyBlocks(sc, 1);
            await stepUntilTrue(() => opLogged('exit.partial.reorged-tiers-reopened', fromLog), { what: 'the tiers reopened', stepMs: 50, maxSteps: 4_000 });
            expect(opEntries('exit.partial.reorged-tiers-reopened', fromLog)[0]).toMatchObject({ tiers: [0], stored: false });
            expect(partialRows(sc)).toEqual([]);
        },
    );
});

// The Base (passthrough) takeover world of fixtures/AUD-TX-036-takeover.ts (heldT, heldU): the partial's approval is
// a public transaction there, settled under the wallet lock, so an anti-rug op of another position can take its
// nonce over (D-57).
describe('executePartialSell characterization: a public approval taken over (Base)', () => {
    it(
        "pins 522:8 (true arm), 536:12 (implicit else) and 536:16: the partial's public approval, held unmined, is taken over by an anti-rug sell of another position: the partial ends preempted (nothing executed, nothing counted)",
        { timeout: 300_000 },
        async () => {
            const { sc, tradeId } = await heldT('base', { PARTIAL_SELL_TARGETS: '2x:50' });
            const { u, tradeId: uTradeId } = await heldU(sc);
            const fromLog = recordedLogs().length;
            const held = new Set<string>();
            const tApproval = (s: Submitted): boolean =>
                s.route === 'public' && !!s.tx.to && getAddress(s.tx.to) === getAddress(sc.token) && s.tx.data.slice(0, 10) === APPROVE;
            await pump(sc);
            await driveWallet(sc, { forMs: 60_000, held, holdIf: tApproval, until: () => held.size > 0 });
            expect(held.size).toBe(1);
            const d = await dispatchExit(sc, u.dex, u.token, null, uTradeId);
            await driveWallet(sc, {
                forMs: TAKEOVER_WINDOW_MS,
                held,
                until: () => d.settled() && sc.graph.exitManager.sellLockHolder(sc.chain, sc.token) === null && opLogged('exit.preempted-by-antirug', fromLog),
            });
            expect(opEntries('exit.preempted-by-antirug', fromLog).map((e) => [String(e.token).toLowerCase(), e.what])).toEqual([
                [sc.token.toLowerCase(), 'approval'],
            ]);
            expect(opLogged('exit.partial.submitted', fromLog)).toBe(false);
            expect(partialRows(sc)).toEqual([]);
            expect(sc.graph.db.prepare("SELECT COUNT(*) AS n FROM exit_attempts WHERE trade_id = ? AND kind = 'partial'").get(tradeId)).toEqual({ n: 0 });
            expect(sc.node.isMined(must([...held][0], '[...held][0]'))).toBe(false);
        },
    );
});
