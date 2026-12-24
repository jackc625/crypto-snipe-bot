// test/realpath/buyIntentKillPoints.test.ts
// Phase 24 plan 24-10 Task 3 (D-12, OD-18, OD-27; AUD-DB-004; CAP-14, AC-33): a buy killed at each
// point of its life restarts with exactly one tracked position, or none when nothing was broadcast,
// and never an untracked landed buy.
//
// How each case runs:
//   - The chain is the PARENT's: this process's scenario node (eth; the Flashbots relay and the V2
//     Unicrypt lock check are served by the node and the scenario's routes), served to the child on
//     real loopback ports (harness/loopback.ts serveLoopback for JSON-RPC; the third-party
//     forwarding server of fixtures/buyKillParent.ts for the relay and Unicrypt). So a broadcast
//     buy, mined or held unmined, survives the child's death.
//   - The bot is a railed child process (fixtures/buyKillChild.ts) on the parent's temp-file
//     database, calling the bot's OWN exported buy handler: handleNewPairForChain for a V2 pair,
//     handleNewV3PoolForChain for a V3 pool (the launch was mined here first, as the factory event
//     the handler is given says).
//   - Every kill is placed by this process on a request it HOLDS at its node (FakeNode.hold): when
//     the held request arrives the child is killed (killProcessTree, taskkill /F /T on Windows), a
//     real process death. No seam in src/.
//       KP1  before the intent row: the handler's first V2 quote read (getAmountsOut).
//       KP2  after the intent row, before broadcast: the relay's eth_sendBundle, held and never
//            accepted (V2 and V3).
//       KP3  after broadcast, before the trades row: the relay accepted the bundle, this process
//            mined it, and the child's receipt read of its hash is held (V2 and V3).
//       KP3-late  the relay accepted the bundle and nothing is mined: the child's next head read
//            is held; the buy is mined only after the restart, inside its window.
//       KP3-receipt-lag  mined before the restart, but the node's receipt index lags
//            (FakeNode.hideReceipt): the receipt reads answer null through the boot reconciliation,
//            while the wallet's nonce is consumed (a token balance held, and a zero-balance variant).
//       KP4  after the trades row: the arming step's first read after it, the token balanceOf (plan
//            24-10 Task 5, AUD-BUY-020 and AUD-ANTIRUG-027, D-66: the LP baseline is now read before
//            the row and stored in the row's own transaction, so the arming's first read after the
//            row is the balance; before, it was the baseline's getReserves).
//   - The restart goes through the REAL startMultiChainBot in this process (restartGraph on the same
//     database file, then the boot as test/realpath/ordering/boot.test.ts runs it), which exists
//     before and after the fix (Pitfall 6).
// Four cases are labelled claims of AUD-DB-004, each in its own test, so the R2 proof runs them:
// kp3-landed-buy-untracked, v3-kp3-landed-buy-untracked, kp3-late-landing-untracked and
// kp3-receipt-lag-buy-dropped. With AUD-DB-004's fix reversed there is no intent row and no boot
// reconciliation: the restarted bot tracks nothing, so each reads trackedPositions 0 and fails on its
// label. Every assertion before a claim holds both before and after the fix (it reads the chain, the
// trades table and the child, never buy_intents); the intent details follow the claim.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import * as dc from 'node:diagnostics_channel';
import type * as net from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { recordedAlerts, recordedLogs } from './harness/capture.ts';
import { encodeResult, harnessState } from './harness/chain.ts';
import { fixedBug } from './harness/fixedBug.ts';
import { serveLoopback } from './harness/loopback.ts';
import { v2Dex } from './harness/v2Dex.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, stepUntilTrue, type Scenario } from './harness/world.ts';
import { expectRailedLoopbackOnly, newCaseId } from './triage/fixtures/crashRun.ts';
import { childMarker, childOp, realNowMs, realSleep, serveThirdParty, startBuyChild, untilReal, type BuyChild } from './fixtures/buyKillParent.ts';
import { decodeSellRaw, foreignTrade, installSellPath, sellRouterOf } from './triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { must } from '../helpers/must.ts';
import { mayBeMissing } from '../../src/infra/guardReads.ts';

const DEAD = '0x000000000000000000000000000000000000dead';
/** Runtime code for a deployed contract (the checker and the allowlist lockers are contracts). */
const CONTRACT_CODE = '0x608060405234801561001057600080fd5b50600436106100365760003560e01c8063';
/** The boot's dashboard settings (preflight cross-env rule 5 needs a key of 16 or more characters). */
const BOOT_ENV = { DASHBOARD_HOST: '127.0.0.1', DASHBOARD_PORT: '0', DASHBOARD_API_KEY: 'realpath-buy-kill-points-key' };
const LISTEN_END = 'tracing:net.server.listen:asyncEnd';
const CHILD_TIMEOUT_MS = 150_000;
const CASE_TIMEOUT_MS = 240_000;
/** MEV_BUY_TARGET_BLOCKS in test/.env.test: the relay gets the library send plus one fan-out per target. */
const TARGET_BLOCKS = 3;

type Kind = 'v2' | 'v3';

interface Launched {
    sc: Scenario;
    file: string;
    kind: Kind;
    launchBlock: number;
}

/** Give the checker and every anti-rug allowlist address contract code, as on mainnet. */
function deployContracts(sc: Scenario): void {
    sc.node.setCode(sc.checker, CONTRACT_CODE);
    for (const e of [...sc.ctx.chain.antiRug.allowlistV2, ...sc.ctx.chain.antiRug.allowlistV3])
        if (e.address.toLowerCase() !== DEAD) sc.node.setCode(e.address, CONTRACT_CODE);
}

/** An eth scenario on a temp-file database with its launch mined (no listener: the child gets the event). */
async function launched(kind: Kind): Promise<Launched> {
    const file = createTempDbFile();
    const sc = await createScenario({ chain: 'eth', dexType: kind, overrides: BOOT_ENV, db: { file } });
    deployContracts(sc);
    // The child runs on real time and stamps its swap deadline from it; the node stamps blocks from
    // this process's fixed clock, set to the real time first so both processes see one timeline.
    vi.setSystemTime(realNowMs());
    const launchBlock = kind === 'v2' ? (await sc.fireNewPair()).block : (await sc.fireNewPool()).block;
    return { sc, file, kind, launchBlock };
}

/** Start the railed child on the launch; it calls the real handler at once. */
async function startChild(l: Launched, label: string, mode: 'kill' | 'end' = 'kill'): Promise<{ child: BuyChild; runId: string }> {
    const third = await serveThirdParty(l.sc);
    const lb = await serveLoopback(l.sc.node);
    const runId = newCaseId('AUD-DB-004', label);
    const args = [
        `kind=${l.kind}`,
        `mode=${mode}`,
        `third=${third.url}`,
        `dex=${l.sc.dex.name}`,
        `token0=${l.sc.token}`,
        `token1=${l.sc.weth}`,
        `pair=${l.sc.pair}`,
    ];
    if (l.kind === 'v3') args.push(`fee=${String(l.sc.feeTier)}`, `block=${l.launchBlock}`);
    const child = startBuyChild(
        args,
        { DB_PATH: l.file, ENABLED_CHAINS: 'eth', ETH_RPC_URL: lb.httpUrl, ETH_WS_URL: '', ETH_HONEYPOT_CHECKER_ADDRESS: l.sc.checker },
        runId,
        CHILD_TIMEOUT_MS,
    );
    return { child, runId };
}

/** Kill the child at its held request and check it died there (not by itself) on loopback only. */
async function killAt(l: Launched, child: BuyChild, runId: string): Promise<void> {
    expect(childMarker(child, 'CHILD_READY'), 'the child called the real handler').toBeDefined();
    child.kill();
    const end = await child.ended;
    expect(end.status === 0 && end.signal === null, 'the child was killed, not ended by itself').toBe(false);
    expect(childMarker(child, 'HANDLER_RETURNED')).toBeUndefined();
    expect(childMarker(child, 'CHILD_NOT_KILLED')).toBeUndefined();
    expect(childMarker(child, 'CHILD_ERROR')).toBeUndefined();
    // The parked call is answered with an error now (its client is gone); later calls pass.
    l.sc.node.releaseAll();
    expectRailedLoopbackOnly(runId);
}

/** The wallet's buys of the scenario token as the node saw them (relay or public). */
function walletBuys(sc: Scenario): Array<{ hash: string; mined: boolean; route: string }> {
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.submitted
        .filter((s) => (s.tx.from ?? '').toLowerCase() === wallet)
        .map((s) => ({ hash: s.hash, mined: sc.node.isMined(s.hash), route: s.route }));
}

/** eth_sendBundle calls the relay received (the library send and the per-target fan-out). */
function relaySends(sc: Scenario): number {
    return sc.node.relay.filter((r) => r.method === 'eth_sendBundle').length;
}

function buyRows(sc: Scenario): Array<{ id: number; status: string; tx_hash: string | null }> {
    return sc.graph.db.prepare("SELECT id, status, tx_hash FROM trades WHERE token = ? AND action = 'buy' ORDER BY id").all(sc.token.toLowerCase()) as Array<{
        id: number;
        status: string;
        tx_hash: string | null;
    }>;
}

function intents(sc: Scenario): Array<{
    id: number;
    state: string;
    resolution_reason: string | null;
    trade_id: number | null;
    nonce: number | null;
    signed_hashes: string;
    valid_until_block: number | null;
    created_block: number;
}> {
    return sc.graph.db
        .prepare('SELECT id, state, resolution_reason, trade_id, nonce, signed_hashes, valid_until_block, created_block FROM buy_intents ORDER BY id')
        .all() as never;
}

function alertsWith(text: string, from = 0): string[] {
    return recordedAlerts()
        .slice(from)
        .map((a) => a.message)
        .filter((m) => m.includes(text));
}

/** What a restarted bot holds for the scenario token: the AC-33 facts every case reads. */
/** The trade ids that have an LP-baseline row. */
function lpBaselineTradeIds(sc: Scenario): number[] {
    return (sc.graph.db.prepare('SELECT trade_id FROM lp_baseline ORDER BY trade_id').all() as Array<{ trade_id: number }>).map((r) => r.trade_id);
}

function tracked(sc: Scenario, fromAlert: number): { trackedPositions: number; monitorArmed: boolean; antiRugRegistered: boolean; recoveryAlerts: number } {
    return {
        trackedPositions: buyRows(sc).filter((r) => r.status === 'pending').length,
        monitorArmed: sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token.toLowerCase()),
        antiRugRegistered: sc.graph.registry.getRegisteredPositions('eth').some((p) => p.pairOrPoolAddress === sc.pair.toLowerCase()),
        recoveryAlerts: alertsWith('[BUY RECOVERED]', fromAlert).length,
    };
}

/**
 * The restart: this bot process is replaced (restartGraph on the same database file, as a process
 * death and a new start would leave it), then the real startMultiChainBot runs here. The boot's
 * signal listeners, its API server and the process.exit spy are undone by a disposer.
 */
async function restartAndBoot(sc: Scenario): Promise<{ fromLog: number; fromAlert: number }> {
    await restartGraph(sc);
    // AUD-TESTI-034 (S3, Phase 29): a harness restart winds the fake clock back to the scenario
    // start; the child ran on real time, so the clock is moved to the real time again.
    vi.setSystemTime(realNowMs());
    const sigintBefore = process.listeners('SIGINT');
    const sigtermBefore = process.listeners('SIGTERM');
    const bound: net.Server[] = [];
    const onEnd = (m: unknown): void => void bound.push((m as { server: net.Server }).server);
    dc.subscribe(LISTEN_END, onEnd);
    const exitCalls: unknown[] = [];
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((code?: unknown) => {
        exitCalls.push(code);
        return undefined as never;
    });
    harnessState().disposers.push(async () => {
        for (const l of process.listeners('SIGINT').filter((x) => !sigintBefore.includes(x))) process.removeListener('SIGINT', l);
        for (const l of process.listeners('SIGTERM').filter((x) => !sigtermBefore.includes(x))) process.removeListener('SIGTERM', l);
        dc.unsubscribe(LISTEN_END, onEnd);
        exitSpy.mockRestore();
        for (const s of bound)
            if (s.listening)
                await new Promise<void>((resolve) =>
                    s.close(() => {
                        resolve();
                    }),
                );
    });
    const fromLog = recordedLogs().length;
    const fromAlert = recordedAlerts().length;
    await stepUntil(sc.graph.bot.startMultiChainBot(), { maxSteps: 20_000 });
    await stepUntilTrue(
        () =>
            recordedLogs()
                .slice(fromLog)
                .some((l) => l.msg === 'Dashboard API server started'),
        { what: "the API server's listen callback" },
    );
    expect(exitCalls, 'process.exit calls during the boot').toEqual([]);
    return { fromLog, fromAlert };
}

/** Mine one empty block and let the bot's per-block re-check run (one chain block time, 12 s on eth, and 1 s of slack). */
async function nextBlock(sc: Scenario): Promise<void> {
    sc.node.mine({ include: [] });
    await stepFor(13_000);
}

/** The relay accepted the child's bundle: the library send and every fan-out target, one buy. */
async function bundleAccepted(l: Launched, child: BuyChild): Promise<string> {
    await untilReal(
        () => relaySends(l.sc) >= 1 + TARGET_BLOCKS && walletBuys(l.sc).length === 1,
        90_000,
        'the relay accepting the bundle for every target block',
        child,
    );
    const [buy] = walletBuys(l.sc);
    expect(buy).toMatchObject({ route: 'bundle', mined: false });
    return must(buy, 'buy').hash;
}

/**
 * KP3's kill: the relay accepted the bundle, this process mines it at its first target block, and
 * the child is killed at its receipt read of that hash (the read that would tell it the buy landed).
 */
async function killAfterMinedBeforeRow(l: Launched, label: string): Promise<string> {
    const { child, runId } = await startChild(l, label);
    const hash = await bundleAccepted(l, child);
    const hold = l.sc.node.hold('eth_getTransactionReceipt', { after: () => l.sc.node.isMined(hash) });
    l.sc.node.mine({ include: [hash] });
    await untilReal(() => hold.parkedNow === 1, 90_000, "the child reading its landed buy's receipt", child);
    await killAt(l, child, runId);
    // The buy landed and nothing recorded it: no trades row (a fact before and after the fix).
    expect(l.sc.node.succeeded(hash)).toBe(true);
    expect(buyRows(l.sc)).toEqual([]);
    return hash;
}

/** The token balance the node reports for the wallet now (the bought amount after a landed buy). */
async function walletTokenBalance(sc: Scenario): Promise<bigint> {
    const data = `0x70a08231${sc.wallet.address.slice(2).toLowerCase().padStart(64, '0')}`;
    const reply = (await sc.node.handle({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: sc.token, data }, 'latest'] })) as { result: string };
    return BigInt(reply.result);
}

/** Replace the token's balanceOf: the pair keeps its reserve, the wallet reads `held()`, others 0. */
function programTokenBalance(sc: Scenario, held: () => bigint): void {
    sc.node.setRead(sc.token, 'balanceOf(address)', ({ args }) => {
        const who = String(args[0]).toLowerCase();
        if (who === sc.pair.toLowerCase()) return encodeResult(['uint256'], [sc.reserves.token]);
        if (who === sc.wallet.address.toLowerCase()) return encodeResult(['uint256'], [held()]);
        return encodeResult(['uint256'], [0n]);
    });
}

/**
 * Let the anti-rug subscription traffic of the restarted bot settle (no eth_subscribe or
 * eth_unsubscribe for one second of fake time) before the teardown destroys its provider, so a
 * re-subscribe still in flight is never cancelled into an unhandled rejection (the Phase 23 lesson).
 */
async function settleTraffic(sc: Scenario): Promise<void> {
    const traffic = (): number => sc.node.callLog.filter((c) => c.method === 'eth_subscribe' || c.method === 'eth_unsubscribe').length;
    let last = traffic();
    let since = Date.now();
    await stepUntilTrue(
        () => {
            const n = traffic();
            if (n !== last) {
                last = n;
                since = Date.now();
            }
            return Date.now() - since >= 1_000;
        },
        { what: 'the subscription traffic settling', maxSteps: 20_000 },
    );
}

const NOTHING_TRACKED = { trackedPositions: 0, monitorArmed: false, antiRugRegistered: false, recoveryAlerts: 0 };
const ONE_RECOVERED = { trackedPositions: 1, monitorArmed: true, antiRugRegistered: true, recoveryAlerts: 1 };

describe('AC-33: a buy killed at each point restarts with exactly one tracked position, or none', () => {
    it(
        'KP1 (before the intent row): killed at the first quote read, the restart holds no position and no intent',
        async () => {
            const l = await launched('v2');
            const hold = l.sc.node.hold('eth_call', { to: v2Dex(l.sc.dex).routerAddress, selector: 'getAmountsOut(uint256,address[])' });
            const { child, runId } = await startChild(l, 'kp1');
            await untilReal(() => hold.parkedNow === 1, 90_000, 'the handler reading its first quote', child);
            await killAt(l, child, runId);
            expect(walletBuys(l.sc)).toEqual([]);
            const r = await restartAndBoot(l.sc);
            expect(tracked(l.sc, r.fromAlert)).toEqual({ trackedPositions: 0, monitorArmed: false, antiRugRegistered: false, recoveryAlerts: 0 });
            expect(buyRows(l.sc)).toEqual([]);
            expect(intents(l.sc)).toEqual([]);
            await settleTraffic(l.sc);
        },
        CASE_TIMEOUT_MS,
    );

    it(
        'KP2 (after the intent row, before broadcast): the intent stays open while its window is open and resolves not-landed once the chain passes it; no position',
        async () => {
            const l = await launched('v2');
            const hold = l.sc.node.hold('eth_sendBundle');
            const { child, runId } = await startChild(l, 'kp2');
            await untilReal(() => hold.parkedNow === 1, 90_000, 'the bundle reaching the relay', child);
            await killAt(l, child, runId);
            // Nothing was accepted: the held send was answered with an error after the kill.
            expect(walletBuys(l.sc)).toEqual([]);
            const before = intents(l.sc);
            expect(before).toHaveLength(1);
            expect(before[0]).toMatchObject({
                state: 'signed',
                nonce: 0,
                trade_id: null,
                created_block: l.launchBlock,
                valid_until_block: l.launchBlock + TARGET_BLOCKS,
            });
            expect(JSON.parse(must(before[0], 'before[0]').signed_hashes)).toEqual([
                { hash: expect.stringMatching(/^0x[0-9a-f]{64}$/) as unknown, nonce: 0, lastTargetBlock: l.launchBlock + TARGET_BLOCKS },
            ]);

            const r = await restartAndBoot(l.sc);
            // The window is open at the boot (head <= lastTargetBlock): left open and alerted once.
            expect(intents(l.sc)[0]).toMatchObject({ state: 'signed', resolution_reason: null });
            expect(alertsWith('[BUY MAY STILL LAND]', r.fromAlert)).toHaveLength(1);
            expect(tracked(l.sc, r.fromAlert)).toEqual({ trackedPositions: 0, monitorArmed: false, antiRugRegistered: false, recoveryAlerts: 0 });
            // The chain moves past the last target block; the per-block re-check resolves it.
            while (l.sc.node.head <= l.launchBlock + TARGET_BLOCKS) await nextBlock(l.sc);
            await nextBlock(l.sc);
            expect(intents(l.sc)[0]).toMatchObject({ state: 'not-landed', resolution_reason: 'window-passed', trade_id: null });
            expect(alertsWith('[BUY MAY STILL LAND]', r.fromAlert)).toHaveLength(1);
            expect(tracked(l.sc, r.fromAlert)).toEqual({ trackedPositions: 0, monitorArmed: false, antiRugRegistered: false, recoveryAlerts: 0 });
            expect(buyRows(l.sc)).toEqual([]);
            await settleTraffic(l.sc);
        },
        CASE_TIMEOUT_MS,
    );
    it(
        'kp3-landed-buy-untracked: a V2 buy killed after it landed and before its trades row restarts as exactly one tracked, armed position with one recovery alert',
        async (ctx) => {
            const l = await launched('v2');
            const hash = await killAfterMinedBeforeRow(l, 'kp3');
            const r = await restartAndBoot(l.sc);
            // closes-finding: AUD-DB-004
            // The intent row written before the send and the boot reconciliation read the landed buy
            // from the chain; with the fix reversed nothing records it and the restart tracks nothing.
            fixedBug(ctx, 'AUD-DB-004', {
                claim: 'kp3-landed-buy-untracked',
                correct: { trackedPositions: 1, monitorArmed: true, antiRugRegistered: true, recoveryAlerts: 1 },
                actual: tracked(l.sc, r.fromAlert),
            });
            const rows = buyRows(l.sc);
            expect(rows).toEqual([{ id: must(rows[0], 'rows[0]').id, status: 'pending', tx_hash: hash }]);
            expect(intents(l.sc)).toMatchObject([{ state: 'landed', trade_id: must(rows[0], 'rows[0]').id, nonce: 0 }]);
            expect(alertsWith(hash, r.fromAlert).filter((m) => m.includes('[BUY RECOVERED]'))).toHaveLength(1);
            await settleTraffic(l.sc);
        },
        CASE_TIMEOUT_MS,
    );

    it(
        'v3-kp3-landed-buy-untracked: a V3 buy killed after it landed and before its trades row restarts as exactly one tracked, armed position with one recovery alert',
        async (ctx) => {
            const l = await launched('v3');
            const hash = await killAfterMinedBeforeRow(l, 'v3-kp3');
            const r = await restartAndBoot(l.sc);
            // closes-finding: AUD-DB-004
            fixedBug(ctx, 'AUD-DB-004', {
                claim: 'v3-kp3-landed-buy-untracked',
                correct: { trackedPositions: 1, monitorArmed: true, antiRugRegistered: true, recoveryAlerts: 1 },
                actual: tracked(l.sc, r.fromAlert),
            });
            const rows = buyRows(l.sc);
            expect(rows).toEqual([{ id: must(rows[0], 'rows[0]').id, status: 'pending', tx_hash: hash }]);
            expect(intents(l.sc)).toMatchObject([{ state: 'landed', trade_id: must(rows[0], 'rows[0]').id }]);
            await settleTraffic(l.sc);
        },
        CASE_TIMEOUT_MS,
    );

    it(
        'kp3-late-landing-untracked: a buy whose bundle is mined only after the restart, inside its window, is left open at the boot and then tracked and armed once, with one recovery alert',
        async (ctx) => {
            const l = await launched('v2');
            const { child, runId } = await startChild(l, 'kp3-late');
            const hash = await bundleAccepted(l, child);
            // The kill: the child's next head read (its wait for the first target block); nothing is mined.
            const hold = l.sc.node.hold('eth_blockNumber');
            await untilReal(() => hold.parkedNow >= 1, 90_000, 'the child waiting for its first target block', child);
            await killAt(l, child, runId);
            expect(l.sc.node.isMined(hash)).toBe(false);
            expect(buyRows(l.sc)).toEqual([]);

            const r = await restartAndBoot(l.sc);
            // The buy is mined now, at its first target block (inside its window), and the bot runs
            // for five block times of fake time.
            l.sc.node.mine({ include: [hash] });
            expect(l.sc.node.succeeded(hash)).toBe(true);
            await stepFor(60_000);
            // closes-finding: AUD-DB-004
            fixedBug(ctx, 'AUD-DB-004', {
                claim: 'kp3-late-landing-untracked',
                correct: { trackedPositions: 1, monitorArmed: true, antiRugRegistered: true, recoveryAlerts: 1 },
                actual: tracked(l.sc, r.fromAlert),
            });
            // At the boot the intent was NOT resolved: one "may still land" alert, then the recovery.
            expect(alertsWith('[BUY MAY STILL LAND]', r.fromAlert)).toHaveLength(1);
            const rows = buyRows(l.sc);
            expect(rows).toEqual([{ id: must(rows[0], 'rows[0]').id, status: 'pending', tx_hash: hash }]);
            expect(intents(l.sc)).toMatchObject([{ state: 'landed', trade_id: must(rows[0], 'rows[0]').id }]);
            await settleTraffic(l.sc);
        },
        CASE_TIMEOUT_MS,
    );

    it(
        "kp3-receipt-lag-buy-dropped: a landed buy whose receipt the node does not serve yet at the boot (nonce consumed, token held) is tracked and armed at the boot, then confirmed by its receipt, never resolved as someone else's",
        async (ctx) => {
            const l = await launched('v2');
            const hash = await killAfterMinedBeforeRow(l, 'kp3-receipt-lag');
            // The node's receipt index lags: the boot's read and the first per-block re-check answer null.
            const lag = l.sc.node.hideReceipt(hash, 2);
            const held = await walletTokenBalance(l.sc);
            expect(held).toBeGreaterThan(0n);
            const r = await restartAndBoot(l.sc);
            await stepFor(36_000);
            // closes-finding: AUD-DB-004
            fixedBug(ctx, 'AUD-DB-004', {
                claim: 'kp3-receipt-lag-buy-dropped',
                correct: { trackedPositions: 1, monitorArmed: true, antiRugRegistered: true, recoveryAlerts: 1 },
                actual: tracked(l.sc, r.fromAlert),
            });
            expect(lag.hidden).toBe(2);
            const rows = buyRows(l.sc);
            expect(rows).toEqual([{ id: must(rows[0], 'rows[0]').id, status: 'pending', tx_hash: hash }]);
            // Tracked at the boot from chain truth (held-receipt-pending), then resolved landed by its receipt.
            expect(
                recordedLogs()
                    .slice(r.fromLog)
                    .some((x) => x.obj?.op === 'buy.intent.held-receipt-pending'),
            ).toBe(true);
            expect(intents(l.sc)).toMatchObject([{ state: 'landed', trade_id: must(rows[0], 'rows[0]').id }]);
            expect(
                recordedLogs()
                    .slice(r.fromLog)
                    .some((x) => x.obj?.op === 'buy.intent.landed-not-ours'),
            ).toBe(false);
            await settleTraffic(l.sc);
        },
        CASE_TIMEOUT_MS,
    );

    it(
        'KP3-receipt-lag, zero balance: with the nonce consumed, no receipt visible and no token held, the intent stays open (re-checked each block, never landed-not-ours) until the receipt appears, then the buy is tracked once',
        async () => {
            const l = await launched('v2');
            const hash = await killAfterMinedBeforeRow(l, 'kp3-receipt-lag-zero');
            const bought = await walletTokenBalance(l.sc);
            let balance = 0n;
            programTokenBalance(l.sc, () => balance);
            const lag = l.sc.node.hideReceipt(hash, 3);
            const r = await restartAndBoot(l.sc);
            // At the boot and the next block: no receipt, no balance; the nonce-identity scan finds the
            // wallet's transaction at that nonce with OUR hash, so it is not someone else's: still open.
            await nextBlock(l.sc);
            expect(lag.hidden).toBe(2);
            expect(intents(l.sc)).toMatchObject([{ state: 'signed', resolution_reason: null, trade_id: null }]);
            expect(tracked(l.sc, r.fromAlert)).toEqual(NOTHING_TRACKED);
            expect(
                recordedLogs()
                    .slice(r.fromLog)
                    .some((x) => x.obj?.op === 'buy.intent.landed-not-ours'),
            ).toBe(false);
            // The receipt appears (the last hidden read passes) and the token shows as held.
            balance = bought;
            await nextBlock(l.sc);
            await stepFor(36_000);
            expect(lag.hidden).toBe(3);
            expect(tracked(l.sc, r.fromAlert)).toEqual(ONE_RECOVERED);
            const rows = buyRows(l.sc);
            expect(rows).toEqual([{ id: must(rows[0], 'rows[0]').id, status: 'pending', tx_hash: hash }]);
            expect(intents(l.sc)).toMatchObject([{ state: 'landed', trade_id: must(rows[0], 'rows[0]').id }]);
            await settleTraffic(l.sc);
        },
        CASE_TIMEOUT_MS,
    );

    it(
        'KP4 (after the trades row): killed at the arming step’s first LP-baseline read, the restart tracks the one position and writes no duplicate',
        async () => {
            const l = await launched('v2');
            const { child, runId } = await startChild(l, 'kp4');
            const hash = await bundleAccepted(l, child);
            // The test title keeps its old wording (test identity follows titles); the kill is now on
            // the arming step's first read after the row, the token balance (see the header).
            const hold = l.sc.node.hold('eth_call', { to: l.sc.token, selector: 'balanceOf(address)', after: () => buyRows(l.sc).length === 1 });
            l.sc.node.mine({ include: [hash] });
            await untilReal(() => hold.parkedNow === 1, 90_000, "the arming step's first read after the trades row", child);
            await killAt(l, child, runId);
            const rows = buyRows(l.sc);
            expect(rows).toEqual([{ id: must(rows[0], 'rows[0]').id, status: 'pending', tx_hash: hash }]);
            expect(intents(l.sc)).toMatchObject([{ state: 'landed', trade_id: must(rows[0], 'rows[0]').id }]);
            const r = await restartAndBoot(l.sc);
            await stepFor(24_000);
            // One tracked position, the exit monitor armed, anti-rug re-armed, no duplicate row and no
            // recovery alert (the row was written before the kill). Plan 24-10 Task 5 (AUD-ANTIRUG-027,
            // D-66): the LP baseline was stored with the row, so the anti-rug resume re-registers the
            // position (before, the kill fell between the row and the baseline and anti-rug was not
            // re-armed, which this case found).
            expect(lpBaselineTradeIds(l.sc)).toEqual([must(rows[0], 'rows[0]').id]);
            expect(tracked(l.sc, r.fromAlert)).toEqual({ trackedPositions: 1, monitorArmed: true, antiRugRegistered: true, recoveryAlerts: 0 });
            expect(buyRows(l.sc)).toEqual(rows);
            await settleTraffic(l.sc);
        },
        CASE_TIMEOUT_MS,
    );

    it(
        'V3-KP2 (after the intent row, before broadcast): the V3 intent stays open while its window is open and resolves not-landed once the chain passes it; no position',
        async () => {
            const l = await launched('v3');
            const hold = l.sc.node.hold('eth_sendBundle');
            const { child, runId } = await startChild(l, 'v3-kp2');
            await untilReal(() => hold.parkedNow === 1, 90_000, 'the V3 bundle reaching the relay', child);
            await killAt(l, child, runId);
            expect(walletBuys(l.sc)).toEqual([]);
            expect(intents(l.sc)).toMatchObject([
                { state: 'signed', nonce: 0, trade_id: null, created_block: l.launchBlock, valid_until_block: l.launchBlock + TARGET_BLOCKS },
            ]);
            const r = await restartAndBoot(l.sc);
            expect(intents(l.sc)[0]).toMatchObject({ state: 'signed', resolution_reason: null });
            expect(alertsWith('[BUY MAY STILL LAND]', r.fromAlert)).toHaveLength(1);
            while (l.sc.node.head <= l.launchBlock + TARGET_BLOCKS) await nextBlock(l.sc);
            await nextBlock(l.sc);
            expect(intents(l.sc)[0]).toMatchObject({ state: 'not-landed', resolution_reason: 'window-passed' });
            expect(tracked(l.sc, r.fromAlert)).toEqual(NOTHING_TRACKED);
            expect(buyRows(l.sc)).toEqual([]);
            await settleTraffic(l.sc);
        },
        CASE_TIMEOUT_MS,
    );

    it(
        'KP-refused (D-13): a buy that fails before signing (its transaction build fails after the intent row) leaves its intent not-landed refused-before-sign; after a restart nothing is unresolved and a later event for the same token buys',
        async () => {
            const l = await launched('v2');
            // Once the intent row exists (the child is inside the nonce lock), the transaction build
            // fails (its gas estimate), so the buy ends before anything is signed: one of D-13's
            // pre-sign refusals (a quote or build error). A fee-data refusal is not reachable at this
            // code: the strategy reads the base fee from the block, which the node does not change
            // mid-run, and the fee ceilings of D-17 arrive with plan 24-12.
            const fault = l.sc.node.failNext('eth_estimateGas', { after: () => intents(l.sc).length === 1 });
            const { child, runId } = await startChild(l, 'kp-refused', 'end');
            const end = await child.ended;
            expect(fault.fired).toBe(1);
            expect(childMarker(child, 'HANDLER_RETURNED'), child.out().slice(-4000)).toBeDefined();
            expect(end).toEqual({ status: 0, signal: null });
            expectRailedLoopbackOnly(runId);
            expect(walletBuys(l.sc)).toEqual([]);
            const [refused] = intents(l.sc);
            expect(refused).toMatchObject({ state: 'not-landed', trade_id: null, signed_hashes: '[]' });
            expect(must(refused, 'refused').resolution_reason).toMatch(/^refused-before-sign: /);
            await restartAndBoot(l.sc);
            expect(l.sc.graph.db.prepare("SELECT count(*) AS n FROM buy_intents WHERE state IN ('claimed', 'signed', 'held-receipt-pending')").get()).toEqual({
                n: 0,
            });
            // A later event for the same token buys (in this process, the restarted bot).
            const buy = l.sc.graph.bot.handleNewPairForChain(l.sc.ctx, l.sc.dex as never, l.sc.token, l.sc.weth, l.sc.pair);
            await stepUntilTrue(() => walletBuys(l.sc).length === 1 && relaySends(l.sc) >= 1 + TARGET_BLOCKS, {
                what: 'the later buy reaching the relay',
                maxSteps: 20_000,
            });
            l.sc.node.mine({ include: [must(walletBuys(l.sc)[0], 'walletBuys(l.sc)[0]').hash] });
            await stepUntil(buy, { maxSteps: 20_000 });
            expect(buyRows(l.sc)).toMatchObject([{ status: 'pending', tx_hash: must(walletBuys(l.sc)[0], 'walletBuys(l.sc)[0]').hash }]);
            expect(intents(l.sc)).toMatchObject([{ state: 'not-landed' }, { state: 'landed', trade_id: must(buyRows(l.sc)[0], 'buyRows(l.sc)[0]').id }]);
            await settleTraffic(l.sc);
        },
        CASE_TIMEOUT_MS,
    );
});

// Phase 24 plan 24-25 Task 7 (threat T-24-11016; 24-10 Task 4; AC-33 KP-closed-before-row): the hard-kill
// variant of the in-process case in test/realpath/triage/AUD-BUY-002.test.ts ("a position closed before
// its trades row (killed with the fault still holding) ..."), which 24-10 left unbuilt (its deviation 5).
//   - The fault: a real SQLite trigger in the temp database file refuses every trades insert (the
//     AUD-BUY-002 fault), installed before the child starts, so it holds in the child.
//   - The child (fixtures/buyKillChild.ts, kill mode) runs the real V2 buy handler: the buy lands, its
//     trades row is refused, and the position is armed under its intent identity. This process installs
//     the sell side, another wallet dumps 30 percent of the pool's tokens (the price falls about 41
//     percent, past STOP_LOSS_PCT=25), and the child's real exit poll (real time) sells. This process
//     mines the wallet's transactions as a chain would. The sell lands, its sell row is refused too, so
//     the close resolves the intent 'landed' with reason 'closed-before-row: <sell hash>' and the
//     closed-record writer fails on the fault.
//   - The kill: once that writer failed at least once, the child is killed (killProcessTree: SIGKILL on
//     POSIX, taskkill /F /T on Windows, TerminateProcess, the same hard kill). Nothing is held; the fault
//     alone keeps the writer from succeeding before the kill.
//   - The restart: the fault is dropped (an operator fixing the disk, say), then the real
//     startMultiChainBot boots in this process on the same file, through the WR-06 boot order.
// Expected (24-10 Task 4, the design selectClosedBeforeRowIntents exists for): exactly one position on
// record for the buy, its buy row 'sold' with its sell row linked, no 'pending' row, nothing armed (the
// tokens were sold, so arming it would sell what the wallet no longer holds), the intent linked to the
// row and not counted as an open buy, the loss counted in the daily loss, and no second buy.

const TRADES_FAULT = 'injected write fault (T-24-11016 kill point)';

/** The wallet's buys as the node saw them: its transactions that send ETH (an approve or a sell sends none). */
function walletEthBuys(sc: Scenario): string[] {
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.submitted.filter((s) => (s.tx.from ?? '').toLowerCase() === wallet && (mayBeMissing(s.tx.value) ?? 0n) > 0n).map((s) => s.hash);
}

/** The wallet's sells of the scenario token through its sell router. */
function walletSellHashes(sc: Scenario): string[] {
    const wallet = sc.wallet.address.toLowerCase();
    const router = sellRouterOf(sc);
    return sc.node.submitted.filter((s) => (s.tx.from ?? '').toLowerCase() === wallet && decodeSellRaw(s.raw, router, sc.token) !== null).map((s) => s.hash);
}

/**
 * Run the chain on real time for the child (a block every 2 s): each block includes every accepted
 * transaction of the wallet, a bundle only in a block it targets. The parent's clock follows the real
 * time, so the blocks carry the time the child sees.
 */
async function driveChainReal(sc: Scenario, until: () => boolean, ms: number, what: string, child: BuyChild): Promise<void> {
    const wallet = sc.wallet.address.toLowerCase();
    const end = realNowMs() + ms;
    let lastBlock = realNowMs();
    while (!until()) {
        if (!child.alive()) throw new Error(`the child ended before ${what}:\n${child.out().slice(-6000)}`);
        if (realNowMs() > end) throw new Error(`${what} did not happen within ${ms} real ms:\n${child.out().slice(-6000)}`);
        await realSleep(100);
        if (realNowMs() - lastBlock < 2_000) continue;
        vi.setSystemTime(realNowMs());
        const next = sc.node.head + 1;
        const include = sc.node.submitted
            .filter((s) => s.status === 'accepted' && (s.tx.from ?? '').toLowerCase() === wallet && (s.route !== 'bundle' || s.targetBlocks.includes(next)))
            .sort((a, b) => a.tx.nonce - b.tx.nonce)
            .map((s) => s.hash);
        sc.node.mine({ include });
        lastBlock = realNowMs();
    }
}

describe('T-24-11016: a hard-killed buy whose position closed before its trades row', () => {
    it(
        'KP-closed-before-row (SIGKILL): a railed child killed after its position closed under its intent identity, before its closed records were written, restarts to one sold position with its sell row linked, nothing armed, the loss counted and no duplicate buy',
        async () => {
            const l = await launched('v2');
            l.sc.graph.db.exec(`CREATE TRIGGER csb_fault_trades BEFORE INSERT ON trades BEGIN SELECT RAISE(ABORT, '${TRADES_FAULT}'); END;`);
            const { child, runId } = await startChild(l, 'kp-closed-before-row');
            const buyHash = await bundleAccepted(l, child);
            l.sc.node.mine({ include: [buyHash] });
            expect(l.sc.node.succeeded(buyHash)).toBe(true);
            // The price falls only after the exit monitor took its entry price and polled once (a dump
            // before that would become its entry price).
            await untilReal(
                () => childOp(child, 'buy.intent.armed-in-memory') && childOp(child, 'exit.monitor.started') && childOp(child, 'exit.poll.cycle'),
                90_000,
                'the landed buy armed under its intent identity while its trades row is refused, and its exit monitor polling',
                child,
            );
            expect(buyRows(l.sc)).toEqual([]);
            // The sell side, from the amount the buy really paid the wallet; then the price falls.
            installSellPath(l.sc, { bought: await walletTokenBalance(l.sc) });
            await foreignTrade(l.sc, { sellTokens: (l.sc.reserves.token * 3n) / 10n });
            const closed = (): boolean => {
                const [i] = intents(l.sc);
                return (
                    i?.state === 'landed' && (i.resolution_reason ?? '').startsWith('closed-before-row: ') && childOp(child, 'buy.intent.closed-records-retry')
                );
            };
            await driveChainReal(l.sc, closed, 120_000, 'the position closing under its intent identity and its closed-record writer failing', child);

            // The kill.
            expect(childMarker(child, 'CHILD_READY'), 'the child called the real handler').toBeDefined();
            child.kill();
            const end = await child.ended;
            expect(end.status === 0 && end.signal === null, 'the child was killed, not ended by itself').toBe(false);
            expect(childMarker(child, 'CHILD_NOT_KILLED')).toBeUndefined();
            expect(childMarker(child, 'CHILD_ERROR')).toBeUndefined();
            expect(childMarker(child, 'HANDLER_THREW')).toBeUndefined();
            l.sc.node.releaseAll();
            expectRailedLoopbackOnly(runId);

            // What the kill left: the buy and its sell landed, the intent closed-before-row naming the
            // sell, and no trades row at all.
            const sells = walletSellHashes(l.sc).filter((h) => l.sc.node.isMined(h));
            expect(sells).toHaveLength(1);
            const [sellHash] = sells;
            expect(l.sc.node.succeeded(must(sellHash, 'sellHash'))).toBe(true);
            expect(walletEthBuys(l.sc)).toEqual([buyHash]);
            const [left] = intents(l.sc);
            expect(intents(l.sc)).toHaveLength(1);
            expect(left).toMatchObject({ state: 'landed', trade_id: null });
            expect(must(left, 'left').resolution_reason).toBe(`closed-before-row: ${String(sellHash)}`);
            expect(l.sc.graph.db.prepare('SELECT count(*) AS n FROM trades').get()).toEqual({ n: 0 });

            // The fault is gone at the next start; the real boot runs on the same file.
            l.sc.graph.db.exec('DROP TRIGGER csb_fault_trades');
            const fromSubmit = l.sc.node.submitted.length;
            const r = await restartAndBoot(l.sc);
            await stepUntilTrue(() => intents(l.sc)[0]?.trade_id !== null, { what: 'the boot writing the closed records', maxSteps: 20_000 });
            await stepFor(24_000);

            const rows = l.sc.graph.db
                .prepare('SELECT id, action, status, tx_hash, buy_trade_id FROM trades WHERE token = ? ORDER BY id')
                .all(l.sc.token.toLowerCase()) as Array<{ id: number; action: string; status: string; tx_hash: string; buy_trade_id: number | null }>;
            const buyId = rows[0]?.id;
            expect(rows).toEqual([
                { id: buyId, action: 'buy', status: 'sold', tx_hash: buyHash, buy_trade_id: null },
                { id: expect.any(Number) as unknown, action: 'sell', status: 'sold', tx_hash: sellHash, buy_trade_id: buyId },
            ]);
            expect(intents(l.sc)).toMatchObject([
                { id: must(left, 'left').id, state: 'landed', trade_id: buyId, resolution_reason: `closed-before-row: ${String(sellHash)}` },
            ]);
            expect(l.sc.graph.db.prepare("SELECT count(*) AS n FROM buy_intents WHERE state IN ('claimed', 'signed', 'held-receipt-pending')").get()).toEqual({
                n: 0,
            });
            expect(tracked(l.sc, r.fromAlert)).toEqual(NOTHING_TRACKED);
            expect(
                recordedLogs()
                    .slice(r.fromLog)
                    .filter((x) => x.obj?.op === 'buy.intent.closed-before-row.boot'),
            ).toHaveLength(1);
            expect(
                recordedLogs()
                    .slice(r.fromLog)
                    .filter((x) => x.obj?.op === 'buy.intent.closed-records-written'),
            ).toHaveLength(1);
            expect(
                recordedLogs()
                    .slice(r.fromLog)
                    .some((x) => x.obj?.op === 'buy.intent.landed-not-ours'),
            ).toBe(false);
            expect(alertsWith('[CLOSED POSITION RECORDED]', r.fromAlert)).toHaveLength(1);
            // The loss of the stop-loss sale counts in the daily loss (the threat: it went missing there).
            const risk = await import('../../src/risk/riskManager.ts');
            expect(risk.dailyRealizedLossWei('eth', 0)).toBeLessThan(0n);
            // No second buy, and nothing else sent by the restarted bot.
            const wallet = l.sc.wallet.address.toLowerCase();
            expect(l.sc.node.submitted.slice(fromSubmit).filter((s) => (s.tx.from ?? '').toLowerCase() === wallet)).toEqual([]);
            expect(walletEthBuys(l.sc)).toEqual([buyHash]);
            await settleTraffic(l.sc);
        },
        CASE_TIMEOUT_MS,
    );
});

// Phase 24 plan 24-12 Task 10 (AUD-TX-002; D-57 durability, OD-17, OD-54). KP-takeover: an anti-rug
// sell takes a settling passthrough buy's nonce over, is mined, and the bot is replaced on the first
// receipt read after the takeover transaction reached the node (before the buy handler resolves its
// intent). After the restart reconcileBuyIntents resolves the intent from the database and the chain
// alone: not-landed (preempted-by-antirug: <takeover hash>), no trades row from the anti-rug
// receipt, no landed-not-ours alert, and a later event for the token buys.
// Decision (24-12, D-68 item 4): this kill point runs in process (restartGraph on the scenario's
// temp-file database: the module registry and every in-memory state are replaced, only the file
// and the chain survive), not in the eth-only child of the other kill points: the takeover needs a
// passthrough chain with a held position and an anti-rug dispatch inside the killed process, which
// fixtures/buyKillChild.ts (one eth buy through the handler) does not run. The intent row is read
// right after the restart, before the reconcile, so a teardown that resolved it would fail the case.
describe('KP-takeover (D-57): a buy whose settling nonce an anti-rug sell took over, killed before it resolves its intent', () => {
    it(
        'KP-takeover: after the restart reconcileBuyIntents resolves the intent not-landed (preempted-by-antirug), writes no trades row for it, sends no landed-not-ours alert, and a later event for the token buys',
        { timeout: 60_000 },
        async () => {
            const { secondV2Launch } = await import('./triage/fixtures/AUD-TX-002-two-tokens.ts');
            const { buyAndMine, buyRow, listen, waitAntiRugArmed } = await import('./triage/fixtures/AUD-EXIT-002-position.ts');
            const { installSellPath } = await import('./triage/fixtures/AUD-EXIT-001-sell-path.ts');
            const { v3AmountOut } = await import('./harness/world.ts');
            const sc = await createScenario({
                chain: 'base',
                dexType: 'v3',
                db: { file: createTempDbFile() },
                overrides: { BASE_ANTIRUG_LIVE_EXECUTE: 'true' },
            });
            const wallet = sc.wallet.address.toLowerCase();
            const held = new Set<string>();
            const accepted = (): string[] =>
                sc.node.submitted
                    .filter((s) => s.route === 'public' && s.status === 'accepted' && (s.tx.from ?? '').toLowerCase() === wallet && !held.has(s.hash))
                    .map((s) => s.hash);
            const drive = async (forMs: number, until?: () => boolean): Promise<void> => {
                const end = Date.now() + forMs;
                while (Date.now() < end && !(until?.() ?? false)) {
                    await stepFor(2_000, 50);
                    sc.node.mine({ include: accepted() });
                }
            };
            await listen(sc);
            const { buy: tBuy } = await buyAndMine(sc);
            await waitAntiRugArmed(sc);
            const tRow = buyRow(sc);
            if (!tRow || tRow.status !== 'pending') throw new Error(`no pending buy row for T (${JSON.stringify(tRow)})`);
            installSellPath(sc, { bought: v3AmountOut(tBuy.tx.value, sc.reserves.weth, sc.reserves.token, must(sc.feeTier, 'sc.feeTier')) });
            sc.node.setRead(sc.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
            const u = secondV2Launch(sc);
            await u.listen();
            await drive(31_000);
            const fromU = sc.node.submitted.length;
            const uSends = (): typeof sc.node.submitted =>
                sc.node.submitted
                    .slice(fromU)
                    .filter((s) => (s.tx.from ?? '').toLowerCase() === wallet && s.tx.to?.toLowerCase() === u.dex.routerAddress.toLowerCase());
            await u.fire();
            await stepUntilTrue(() => uSends().length === 1, { what: 'the snipe buy of U', maxSteps: 20_000 });
            const buy = must(uSends()[0], 'uSends()[0]');
            held.add(buy.hash);
            await drive(5_000);
            const takeoverOf = (): (typeof sc.node.submitted)[number] | undefined =>
                sc.node.submitted.find((s) => (s.tx.from ?? '').toLowerCase() === wallet && s.tx.nonce === buy.tx.nonce && s.hash !== buy.hash);
            // The kill point: the first receipt read once the takeover transaction reached the node.
            const hold = sc.node.hold('eth_getTransactionReceipt', { after: () => takeoverOf() !== undefined });
            const { triggerAntiRugExit } = await import('../../src/anti-rug/exitTrigger.ts');
            void triggerAntiRugExit(
                sc.ctx,
                sc.dex,
                sc.token,
                sc.feeTier,
                { kind: 'trade', tradeId: tRow.id },
                {
                    verdict: 'unsafe',
                    reason: 'three-signal-trigger',
                    signals: { lpRemovedPct: 80, destination: DEAD, allowlistHit: 'unsafe', sellSimSlippagePct: 90, v2ReservePctBelow: null },
                },
            ).catch(() => undefined);
            await drive(60_000, () => hold.parkedNow > 0);
            expect(hold.parkedNow).toBeGreaterThan(0);
            const takeover = must(takeoverOf(), 'takeoverOf()');
            if (sc.node.statusOf(takeover.hash) !== 'mined') sc.node.mine({ include: [takeover.hash] });
            expect(sc.node.statusOf(takeover.hash)).toBe('mined');
            // Durable before broadcast: the intent row already holds the takeover hash, tagged.
            const before = must(
                intents(sc).find((i) => i.nonce === buy.tx.nonce),
                'intents(sc).find((i) => i.nonce === buy.tx.nonce)',
            );
            expect(before.state).toBe('signed');
            expect(
                (JSON.parse(before.signed_hashes) as Array<{ hash: string; takeover?: { by: string } }>).filter((h) => h.takeover).map((h) => h.hash),
            ).toEqual([takeover.hash]);

            await restartGraph(sc);
            const atRestart = must(
                intents(sc).find((i) => i.nonce === buy.tx.nonce),
                'intents(sc).find((i) => i.nonce === buy.tx.nonce)',
            );
            expect(atRestart.state).toBe('signed');
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            await stepUntil(sc.graph.bot.reconcileBuyIntents([sc.ctx]), { maxSteps: 20_000 });
            const after = must(
                intents(sc).find((i) => i.id === atRestart.id),
                'intents(sc).find((i) => i.id === atRestart.id)',
            );
            expect({ state: after.state, reason: after.resolution_reason, trade: after.trade_id }).toEqual({
                state: 'not-landed',
                reason: `preempted-by-antirug: ${takeover.hash}`,
                trade: null,
            });
            expect(
                recordedLogs()
                    .slice(fromLog)
                    .filter((l) => l.obj?.op === 'buy.intent.preempted-by-antirug').length,
            ).toBe(1);
            expect((sc.graph.db.prepare('SELECT COUNT(*) AS n FROM trades WHERE token = ?').get(u.token) as { n: number }).n).toBe(0);
            expect(
                recordedAlerts()
                    .slice(fromAlert)
                    .filter((a) => /landed-not-ours|LANDED NOT OURS|NOT OURS/i.test(a.message)),
            ).toEqual([]);
            // A later event for U buys.
            const fromAgain = sc.node.submitted.length;
            const again = sc.graph.bot.handleNewPairForChain(sc.ctx, u.dex, u.token0, u.token1, u.pair);
            let againDone = false;
            void again.then(
                () => (againDone = true),
                () => (againDone = true),
            );
            await drive(120_000, () => againDone);
            await stepUntil(again, { maxSteps: 20_000 });
            const rebuy = sc.node.submitted
                .slice(fromAgain)
                .filter((s) => (s.tx.from ?? '').toLowerCase() === wallet && s.tx.to?.toLowerCase() === u.dex.routerAddress.toLowerCase());
            expect(rebuy.map((s) => sc.node.statusOf(s.hash))).toEqual(['mined']);
            expect((sc.graph.db.prepare("SELECT COUNT(*) AS n FROM trades WHERE token = ? AND action = 'buy'").get(u.token) as { n: number }).n).toBe(1);
        },
    );
});
