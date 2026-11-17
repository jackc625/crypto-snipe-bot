// test/realpath/buyClaim.test.ts
// Phase 24 plan 24-10 Tasks 6 and 7 (OD-28, D-13; AC-29, AC-30, TH-BUY-10): one submission per
// chain:token whatever detects it, and the risk caps hold under concurrent events.
//
// Task 6 (AUD-BUY-004, AC-29): a buy handler claims chain:token (lowercase) synchronously before its
// first await, re-checks inside the nonce lock (the token's trades row and any unresolved buy intent
// of the same chain and token), and releases the claim when it returns; each HTTP poller skips a tick
// while one runs and dispatches each pair once per tick. The cases below race two detections of one
// token while the first buy is parked inside the wallet lock at its Flashbots simulation (held on the
// relay, not a provider read, so AUD-TX-028 cannot decide them), then land every bundle and count the
// token's buys at the fake node:
//   - WS + HTTP: the WebSocket listener's PairCreated and the HTTP poller's dispatch of the same pair
//     (the poller runs on the same chain context with its WebSocket provider hidden);
//   - V2 + V3: a V3 PoolCreated for the token while its V2 buy is in flight (the harness hosts one DEX
//     type's pool per scenario, so the measure is whether the V3 handler got past its entry);
//   - Telegram + factory: the real alpha-drop route (src/alphaDrop.ts) for the token;
//   - checksummed + lowercase: the same pair handed to the handler with lowercase addresses;
//   - two chains: the same token on eth and on a second chain (the eth context with its chain named
//     base: the harness hosts one chain per scenario; the claim key is the chain name), two buys;
//   - an unresolved buy intent of eth:T (its window still open) and a new event for T: no buy, the
//     skip logged, the same after a restart;
//   - the HTTP poller: a tick held at its eth_getLogs while the next interval fires (the second tick is
//     skipped), and one tick whose range returns the same pair twice (one dispatch).
// RED runs (on the fix's parent) are recorded in the 24-10 SUMMARY; these are plain cases committed
// inside the fix commit, and the poller cases also fail under the named mutation "poller guard
// removed".
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Interface, Transaction, getAddress } from 'ethers';
import type { HoldHandle, Submitted } from './harness/chain';
import { encodeResult } from './harness/chain';
import { recordedLogs } from './harness/capture';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, stepUntilTrue, type Scenario } from './harness/world';
import { driveChain } from './triage/fixtures/AUD-API-001-dashboard-sell';
import { listen } from './triage/fixtures/AUD-EXIT-002-position';
import { settleAntiRugArming } from './triage/fixtures/AUD-TX-002-lock';

const V2_ROUTER = new Interface(['function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)']);
const CASE_TIMEOUT_MS = 120_000;

function msgCount(msg: string): number {
    return recordedLogs().filter((l) => l.msg === msg).length;
}

function opCount(op: string, from = 0): number {
    return recordedLogs()
        .slice(from)
        .filter((l) => l.obj?.op === op).length;
}

/** The wallet's V2 buys of the scenario token, decoded with real ethers, that the node mined. */
function landedBuys(sc: Scenario): Submitted[] {
    const out: Submitted[] = [];
    for (const s of sc.node.submitted) {
        const tx = Transaction.from(s.raw);
        if ((tx.from ?? '').toLowerCase() !== sc.wallet.address.toLowerCase() || !tx.to || getAddress(tx.to) !== getAddress(sc.dex.routerAddress)) continue;
        const call = V2_ROUTER.parseTransaction({ data: tx.data, value: tx.value });
        if (!call || call.name !== 'swapExactETHForTokens') continue;
        const path = (call.args[1] as string[]).map((a) => getAddress(a));
        if (path[path.length - 1] !== getAddress(sc.token)) continue;
        if (sc.node.statusOf(s.hash) === 'mined') out.push(s);
    }
    return out;
}

/** The handler entries for the scenario pair: past the claim ("New pair detected") or refused by it. */
function pairEntries(from = 0): { detected: number; claimed: number } {
    const logs = recordedLogs().slice(from);
    return { detected: logs.filter((l) => l.msg === 'New pair detected').length, claimed: logs.filter((l) => l.obj?.op === 'buy.skip.claimed').length };
}

/** Track a promise's settlement. */
function settledFlag(p: Promise<unknown>): () => boolean {
    let done = false;
    p.then(
        () => (done = true),
        () => (done = true),
    );
    return () => done;
}

/** The first buy (the listener's) parked inside the wallet lock at its Flashbots simulation. */
async function firstBuyParked(sc: Scenario<'v2'>): Promise<{ sim: HoldHandle; tokens: [string, string] }> {
    const sim = sc.node.hold('eth_callBundle');
    await listen(sc);
    const launch = await sc.fireNewPair();
    await stepUntilTrue(() => sim.parkedNow === 1, { what: "the first buy's Flashbots simulation being held", maxSteps: 20_000 });
    const tokens = [launch.log.topics[1], launch.log.topics[2]].map((t) => getAddress('0x' + t.slice(26))) as [string, string];
    return { sim, tokens };
}

/** Release the simulation, land every bundle, and return the token's landed buys once `settled` holds. */
async function landAll(sc: Scenario, sim: HoldHandle, settled: () => boolean): Promise<number> {
    sim.release();
    const finished = (): number => msgCount('MEV bundle submitted') + opCount('buy.snipe.fail-clean');
    await driveChain(sc, { mode: 'land', until: () => settled() && finished() >= 1, what: 'the second detection settling and a buy finishing' });
    await settleAntiRugArming(sc, msgCount('MEV bundle submitted'));
    return landedBuys(sc).length;
}

describe('AC-29: one submission per chain:token whatever detects it (AUD-BUY-004, D-13)', () => {
    it('WS + HTTP: the listener and the HTTP poller dispatch the same pair concurrently, one buy lands', { timeout: CASE_TIMEOUT_MS }, async () => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2' })) as Scenario<'v2'>;
        // The HTTP poller of the same chain, started before the launch so its next tick finds it.
        const httpCtx = Object.create(sc.ctx, { wsProvider: { value: null } }) as typeof sc.ctx;
        await sc.graph.bot.startDexListener(httpCtx, sc.dex, sc.registry);
        await stepUntilTrue(() => msgCount('Listening for PairCreated events via HTTP polling') === 1, { what: 'the HTTP poller starting' });
        const from = recordedLogs().length;
        const { sim } = await firstBuyParked(sc);
        // Two poll intervals pass: the poller's tick reads the launch block and dispatches the pair.
        await stepUntilTrue(() => pairEntries(from).detected + pairEntries(from).claimed >= 2, { what: 'the HTTP poller dispatching the same pair', maxSteps: 20_000 });
        // Done once every handler that got past its entry has finished its buy (or failed clean).
        const landed = await landAll(sc, sim, () => msgCount('MEV bundle submitted') + opCount('buy.snipe.fail-clean') >= pairEntries(from).detected);
        expect({ landed, entries: pairEntries(from) }).toEqual({ landed: 1, entries: { detected: 1, claimed: 1 } });
    });

    it('V2 + V3: a V3 PoolCreated for the token while its V2 buy is in flight is refused at the V3 handler entry, one buy lands', { timeout: CASE_TIMEOUT_MS }, async () => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2' })) as Scenario<'v2'>;
        const { sim } = await firstBuyParked(sc);
        const v3 = sc.ctx.chain.dexes.find((d) => d.dexType === 'v3');
        expect(v3).toBeDefined();
        const from = recordedLogs().length;
        const second = sc.graph.bot.handleNewV3PoolForChain(sc.ctx, v3 as never, sc.weth, sc.token, 3000, '0x00000000000000000000000000000000000c0ffe', sc.node.head);
        const settled = settledFlag(second);
        await stepUntilTrue(() => settled() || msgCount('New V3 pool detected') > 0, { what: 'the V3 handler passing or refusing its entry', maxSteps: 20_000 });
        const v3PassedEntry = recordedLogs().slice(from).some((l) => l.msg === 'New V3 pool detected');
        const landed = await landAll(sc, sim, settled);
        await stepUntil(second, { maxSteps: 40_000 });
        expect({ landed, v3PassedEntry, claimedSkips: opCount('buy.skip.claimed', from) }).toEqual({ landed: 1, v3PassedEntry: false, claimedSkips: 1 });
    });

    it('Telegram + factory: the alpha-drop route for the token while its factory buy is in flight, one buy lands', { timeout: CASE_TIMEOUT_MS }, async () => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2' })) as Scenario<'v2'>;
        const { sim } = await firstBuyParked(sc);
        // The alpha drop finds the pair through the factory, then hands it to the same handler.
        sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
        const from = recordedLogs().length;
        // The graph's own module instance (the graph loaded src/telegramListener, which imports it).
        const { handleAlphaDropForChain } = await import('../../src/alphaDrop');
        const drop = handleAlphaDropForChain(sc.ctx, sc.token);
        const settled = settledFlag(drop);
        await stepUntilTrue(() => pairEntries(from).detected + pairEntries(from).claimed >= 1, { what: 'the alpha drop reaching the handler', maxSteps: 20_000 });
        const landed = await landAll(sc, sim, settled);
        expect({ landed, entries: pairEntries(from) }).toEqual({ landed: 1, entries: { detected: 0, claimed: 1 } });
    });

    it('checksummed + lowercase: the same pair handed to the handler with lowercase addresses while the first buy is in flight, one buy lands', { timeout: CASE_TIMEOUT_MS }, async () => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2' })) as Scenario<'v2'>;
        const { sim, tokens } = await firstBuyParked(sc);
        const from = recordedLogs().length;
        const second = sc.graph.bot.handleNewPairForChain(sc.ctx, sc.dex, tokens[0].toLowerCase(), tokens[1].toLowerCase(), sc.pair.toLowerCase());
        const settled = settledFlag(second);
        await stepUntilTrue(() => settled() || pairEntries(from).detected > 0, { what: 'the lowercase call passing or refusing its entry', maxSteps: 20_000 });
        const landed = await landAll(sc, sim, settled);
        expect({ landed, entries: pairEntries(from) }).toEqual({ landed: 1, entries: { detected: 0, claimed: 1 } });
    });

    it('two chains: the same token on eth and on a second chain buys once on each', { timeout: CASE_TIMEOUT_MS }, async () => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2' })) as Scenario<'v2'>;
        const { sim, tokens } = await firstBuyParked(sc);
        // The second chain: the eth context with its chain named base (one chain per scenario; the claim
        // key and the in-lock re-checks are by chain name).
        const baseCtx = Object.create(sc.ctx, { chain: { value: { ...sc.ctx.chain, name: 'base' } } }) as typeof sc.ctx;
        const from = recordedLogs().length;
        const second = sc.graph.bot.handleNewPairForChain(baseCtx, sc.dex, tokens[0], tokens[1], sc.pair);
        const settled = settledFlag(second);
        await stepUntilTrue(() => pairEntries(from).detected > 0 || settled(), { what: 'the second chain passing its entry', maxSteps: 20_000 });
        sim.release();
        await driveChain(sc, { mode: 'land', until: () => settled() && msgCount('MEV bundle submitted') >= 2, what: 'both chains buying' });
        await settleAntiRugArming(sc, msgCount('MEV bundle submitted'));
        const rows = sc.graph.db.prepare("SELECT chain FROM trades WHERE token = ? AND action = 'buy' ORDER BY id").all(sc.token.toLowerCase()) as Array<{ chain: string }>;
        expect({ landed: landedBuys(sc).length, chains: rows.map((r) => r.chain), claimedSkips: opCount('buy.skip.claimed', from) }).toEqual({ landed: 2, chains: ['eth', 'base'], claimedSkips: 0 });
    });
});

/** An unresolved buy intent of the scenario token (signed, its window still open, its nonce unused). */
function insertOpenIntent(sc: Scenario): void {
    const head = sc.node.head;
    sc.graph.db
        .prepare(
            `INSERT INTO buy_intents (chain, token, wallet, source, pool_type, dex_name, fee_tier, pair_or_pool, amount_in_wei, nonce, signed_hashes, state, created_block, valid_until_block, created_ts)
             VALUES ('eth', ?, ?, 'snipe-v2', 'v2', ?, NULL, ?, '10000000000000000', 0, ?, 'signed', ?, ?, ?)`,
        )
        .run(sc.token.toLowerCase(), sc.wallet.address, sc.dex.name, sc.pair.toLowerCase(), JSON.stringify([{ hash: '0x' + 'ab'.repeat(32), nonce: 0, lastTargetBlock: head + 10_000 }]), head, head + 10_000, Math.floor(Date.now() / 1000));
}

describe('AC-29: an unresolved buy intent of the same chain:token holds the token (AUD-BUY-004, D-13)', () => {
    it('an unresolved intent for eth:T and a new event for T: no buy, the skip logged', { timeout: CASE_TIMEOUT_MS }, async () => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2' })) as Scenario<'v2'>;
        insertOpenIntent(sc);
        await listen(sc);
        const from = recordedLogs().length;
        await sc.fireNewPair();
        await stepUntilTrue(() => opCount('buy.skip.intent-unresolved', from) > 0 || sc.node.submitted.length > 0, { what: 'the handler skipping or submitting', maxSteps: 20_000 });
        await stepFor(24_000);
        expect({ submitted: sc.node.submitted.length, skips: opCount('buy.skip.intent-unresolved', from) }).toEqual({ submitted: 0, skips: 1 });
    });

    it('the same after a restart: the unresolved intent on disk holds the token for the next start', { timeout: CASE_TIMEOUT_MS }, async () => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } })) as Scenario<'v2'>;
        insertOpenIntent(sc);
        await restartGraph(sc);
        // The boot's reconciliation leaves the intent open (its window has not passed).
        await stepUntil(sc.graph.bot.reconcileBuyIntents([sc.ctx]), { maxSteps: 20_000 });
        expect(sc.graph.db.prepare('SELECT state FROM buy_intents').all()).toEqual([{ state: 'signed' }]);
        await listen(sc);
        const from = recordedLogs().length;
        await sc.fireNewPair();
        await stepUntilTrue(() => opCount('buy.skip.intent-unresolved', from) > 0 || sc.node.submitted.length > 0, { what: 'the handler skipping or submitting', maxSteps: 20_000 });
        await stepFor(24_000);
        expect({ submitted: sc.node.submitted.length, skips: opCount('buy.skip.intent-unresolved', from) }).toEqual({ submitted: 0, skips: 1 });
    });
});

describe('TH-BUY-10: each HTTP poller skips a tick while one runs and dispatches a pair once per tick (AUD-BUY-004, D-13)', () => {
    it('a tick held at its eth_getLogs while the next interval fires: the second tick is skipped and the pair is dispatched once', { timeout: CASE_TIMEOUT_MS }, async () => {
        // MAX_OPEN_POSITIONS=0 stops a dispatched pair at the risk gate, so no buy is left in flight.
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_WS_URL: '', MAX_OPEN_POSITIONS: '0' } })) as Scenario<'v2'>;
        await sc.graph.bot.startDexListener(sc.ctx, sc.dex, sc.registry);
        await stepUntilTrue(() => msgCount('Listening for PairCreated events via HTTP polling') === 1, { what: 'the HTTP poller starting' });
        const logsHeld = sc.node.hold('eth_getLogs');
        await sc.fireNewPair();
        await stepUntilTrue(() => logsHeld.parkedNow >= 1, { what: 'the first tick being held at its eth_getLogs', maxSteps: 20_000 });
        const from = recordedLogs().length;
        // Three more intervals pass while the first tick is held.
        await stepFor(6_500);
        const parkedWhileHeld = logsHeld.parkedNow;
        logsHeld.release();
        await stepUntilTrue(() => pairEntries(from).detected >= 1, { what: 'the held tick dispatching the pair', maxSteps: 20_000 });
        await stepFor(6_000);
        const entries = pairEntries(from);
        expect({ parkedWhileHeld, dispatches: entries.detected + entries.claimed, skippedTicks: opCount('dex.poll.skip-in-flight', 0) >= 1 }).toEqual({ parkedWhileHeld: 1, dispatches: 1, skippedTicks: true });
    });

    it('one tick whose range returns the same pair twice dispatches it once', { timeout: CASE_TIMEOUT_MS }, async () => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_WS_URL: '', MAX_OPEN_POSITIONS: '0' } })) as Scenario<'v2'>;
        await sc.graph.bot.startDexListener(sc.ctx, sc.dex, sc.registry);
        await stepUntilTrue(() => msgCount('Listening for PairCreated events via HTTP polling') === 1, { what: 'the HTTP poller starting' });
        // The launch's PairCreated is held until a second copy of it is stored in the same block, so
        // the next tick's range returns the pair twice.
        const logsHeld = sc.node.hold('eth_getLogs');
        const launch = await sc.fireNewPair();
        sc.node.emitLogs([{ address: launch.log.address, topics: launch.log.topics, data: launch.log.data, blockNumber: launch.log.blockNumber } as never]);
        const from = recordedLogs().length;
        await stepUntilTrue(() => logsHeld.parkedNow >= 1, { what: 'a tick reaching its eth_getLogs', maxSteps: 20_000 });
        logsHeld.release();
        await stepUntilTrue(() => pairEntries(from).detected >= 1, { what: 'the tick dispatching the pair', maxSteps: 20_000 });
        await stepFor(6_000);
        const entries = pairEntries(from);
        expect({ dispatches: entries.detected + entries.claimed }).toEqual({ dispatches: 1 });
    });
});
