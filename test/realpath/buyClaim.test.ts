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
//     base and its own nonce space, see the case: the harness hosts one chain per scenario; the claim
//     key is the chain name), two buys;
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
import { Interface, Transaction, Wallet, getAddress, id, parseEther } from 'ethers';
import type { HoldHandle, Submitted } from './harness/chain.ts';
import { encodeResult } from './harness/chain.ts';
import { recordedLogs } from './harness/capture.ts';
import { v2Dex } from './harness/v2Dex.ts';
import {
    BASE_L1_FEE_ORACLE,
    BASE_SCENARIO_L1_FEE,
    createScenario,
    createTempDbFile,
    restartGraph,
    stepFor,
    stepUntil,
    stepUntilTrue,
    v2AmountOut,
    type Scenario,
} from './harness/world.ts';
import { botAlphaDropHandlers } from './harness/telegram.ts';
import { driveChain, heldPosition, stepUntilOrFor } from './triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { exitQuotes, listen, subscribedTo } from './triage/fixtures/AUD-EXIT-002-position.ts';
import { pullLiquidity } from './triage/fixtures/AUD-EXIT-014-rug.ts';
import { secondLaunch } from './triage/fixtures/AUD-TX-003-second-launch.ts';
import { missBundlesUntil, settleAntiRugArming } from './triage/fixtures/AUD-TX-002-lock.ts';
import { must } from '../helpers/must.ts';

const V2_ROUTER = new Interface([
    'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
]);
const CASE_TIMEOUT_MS = 120_000;

function msgCount(msg: string): number {
    return recordedLogs().filter((l) => l.msg === msg).length;
}

function opCount(op: string, from = 0): number {
    return recordedLogs()
        .slice(from)
        .filter((l) => l.obj?.op === op).length;
}

/** The V2 buys of the scenario token by `wallets` (default: the scenario wallet), decoded with real ethers, that the node mined. */
function landedBuys(sc: Scenario, wallets: string[] = [sc.wallet.address]): Submitted[] {
    const out: Submitted[] = [];
    const senders = new Set(wallets.map((w) => w.toLowerCase()));
    for (const s of sc.node.submitted) {
        const tx = Transaction.from(s.raw);
        if (!senders.has((tx.from ?? '').toLowerCase()) || !tx.to || getAddress(tx.to) !== getAddress(v2Dex(sc.dex).routerAddress)) continue;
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
    const tokens = [launch.log.topics[1], launch.log.topics[2]].map((t) => getAddress('0x' + must(t, 't').slice(26))) as [string, string];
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
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        // The HTTP poller of the same chain, started before the launch so its next tick finds it.
        const httpCtx = Object.create(sc.ctx, { wsProvider: { value: null } }) as typeof sc.ctx;
        await sc.graph.bot.startDexListener(httpCtx, sc.dex);
        await stepUntilTrue(() => msgCount('Listening for PairCreated events via HTTP polling') === 1, { what: 'the HTTP poller starting' });
        const from = recordedLogs().length;
        const { sim } = await firstBuyParked(sc);
        // Two poll intervals pass: the poller's tick reads the launch block and dispatches the pair.
        await stepUntilTrue(() => pairEntries(from).detected + pairEntries(from).claimed >= 2, {
            what: 'the HTTP poller dispatching the same pair',
            maxSteps: 20_000,
        });
        // Done once every handler that got past its entry has finished its buy (or failed clean).
        const landed = await landAll(sc, sim, () => msgCount('MEV bundle submitted') + opCount('buy.snipe.fail-clean') >= pairEntries(from).detected);
        expect({ landed, entries: pairEntries(from) }).toEqual({ landed: 1, entries: { detected: 1, claimed: 1 } });
    });

    it(
        'V2 + V3: a V3 PoolCreated for the token while its V2 buy is in flight is refused at the V3 handler entry, one buy lands',
        { timeout: CASE_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { sim } = await firstBuyParked(sc);
            const v3 = sc.ctx.chain.dexes.find((d) => d.dexType === 'v3');
            expect(v3).toBeDefined();
            const from = recordedLogs().length;
            const second = sc.graph.bot.handleNewV3PoolForChain(
                sc.ctx,
                v3 as never,
                sc.weth,
                sc.token,
                3000,
                '0x00000000000000000000000000000000000c0ffe',
                sc.node.head,
            );
            const settled = settledFlag(second);
            await stepUntilTrue(() => settled() || msgCount('New V3 pool detected') > 0, {
                what: 'the V3 handler passing or refusing its entry',
                maxSteps: 20_000,
            });
            const v3PassedEntry = recordedLogs()
                .slice(from)
                .some((l) => l.msg === 'New V3 pool detected');
            const landed = await landAll(sc, sim, settled);
            await stepUntil(second, { maxSteps: 40_000 });
            expect({ landed, v3PassedEntry, claimedSkips: opCount('buy.skip.claimed', from) }).toEqual({ landed: 1, v3PassedEntry: false, claimedSkips: 1 });
        },
    );

    it('Telegram + factory: the alpha-drop route for the token while its factory buy is in flight, one buy lands', { timeout: CASE_TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { sim } = await firstBuyParked(sc);
        // The alpha drop finds the pair through the factory, then hands it to the same handler.
        sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
        const from = recordedLogs().length;
        // The graph's own module instance (the graph loaded src/telegramListener, which imports it).
        const { handleAlphaDropForChain } = await import('../../src/detection/alphaDrop.ts');
        // The real bot's handlers on the graph, as src/bot.ts passes them to the listener (plan 25-18).
        const drop = handleAlphaDropForChain(sc.ctx, sc.token, botAlphaDropHandlers(sc.graph));
        const settled = settledFlag(drop);
        await stepUntilTrue(() => pairEntries(from).detected + pairEntries(from).claimed >= 1, {
            what: 'the alpha drop reaching the handler',
            maxSteps: 20_000,
        });
        const landed = await landAll(sc, sim, settled);
        expect({ landed, entries: pairEntries(from) }).toEqual({ landed: 1, entries: { detected: 0, claimed: 1 } });
    });

    it(
        'checksummed + lowercase: the same pair handed to the handler with lowercase addresses while the first buy is in flight, one buy lands',
        { timeout: CASE_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { sim, tokens } = await firstBuyParked(sc);
            const from = recordedLogs().length;
            const second = sc.graph.bot.handleNewPairForChain(sc.ctx, sc.dex, tokens[0].toLowerCase(), tokens[1].toLowerCase(), sc.pair.toLowerCase());
            const settled = settledFlag(second);
            await stepUntilTrue(() => settled() || pairEntries(from).detected > 0, {
                what: 'the lowercase call passing or refusing its entry',
                maxSteps: 20_000,
            });
            const landed = await landAll(sc, sim, settled);
            expect({ landed, entries: pairEntries(from) }).toEqual({ landed: 1, entries: { detected: 0, claimed: 1 } });
        },
    );

    it('two chains: the same token on eth and on a second chain buys once on each', { timeout: CASE_TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { sim, tokens } = await firstBuyParked(sc);
        // The second chain: the eth context with its chain named base (one chain per scenario; the claim
        // key and the in-lock re-checks are by chain name). Since 248eab01 (AUD-TX-037, D-257) the wallet
        // lock is one per chain, so the second chain's buy signs while the first is still parked. A real
        // second chain has its own nonce space; this stand-in shares the eth node, so the second chain
        // signs with its own key on it (its own nonce space). With the eth key both chains signed the
        // byte-identical buy at nonce 0 (same chain id, nonce and calldata) and one transaction landed for
        // two trades rows, which only the old shared lock had kept apart.
        const secondWallet = new Wallet(id('realpath.buyClaim.second-chain'), sc.ctx.httpProvider);
        sc.node.setBalance(secondWallet.address, parseEther('10'));
        // Token balances for both keys (the scenario's own balanceOf answer covers the scenario wallet
        // only): what each key's mined buys through the router bought at the scenario's reserves, as the
        // scenario computes it. Set before any buy is mined; this case sells nothing.
        const boughtBy = new Map<string, bigint>([sc.wallet.address, secondWallet.address].map((a) => [a.toLowerCase(), 0n]));
        sc.node.onMined((tx, executed) => {
            const who = (tx.from ?? '').toLowerCase();
            if (!executed || !boughtBy.has(who) || !tx.to || getAddress(tx.to) !== getAddress(sc.dex.routerAddress) || tx.value === 0n) return;
            boughtBy.set(who, must(boughtBy.get(who), 'boughtBy.get(who)') + v2AmountOut(tx.value, sc.reserves.weth, sc.reserves.token));
        });
        sc.node.setRead(sc.token, 'balanceOf(address)', ({ args }) => {
            const who = String(args[0]).toLowerCase();
            if (who === sc.pair.toLowerCase()) return encodeResult(['uint256'], [sc.reserves.token]);
            return encodeResult(['uint256'], [boughtBy.get(who) ?? 0n]);
        });
        const baseCtx = Object.create(sc.ctx, { chain: { value: { ...sc.ctx.chain, name: 'base' } }, wallet: { value: secondWallet } }) as typeof sc.ctx;
        // Plan 24-12 (AUD-TX-021): a strategy on a chain named base reads the exit's L1 data fee from the
        // Base GasPriceOracle; this scenario's node answers it as a base scenario's does.
        sc.node.setRead(BASE_L1_FEE_ORACLE, 'getL1Fee(bytes)', encodeResult(['uint256'], [BASE_SCENARIO_L1_FEE]));
        const from = recordedLogs().length;
        const second = sc.graph.bot.handleNewPairForChain(baseCtx, sc.dex, tokens[0], tokens[1], sc.pair);
        const settled = settledFlag(second);
        await stepUntilTrue(() => pairEntries(from).detected > 0 || settled(), { what: 'the second chain passing its entry', maxSteps: 20_000 });
        sim.release();
        await driveChain(sc, {
            mode: 'land',
            until: () => settled() && msgCount('MEV bundle submitted') >= 2,
            what: 'both chains buying',
            senders: [sc.wallet.address, secondWallet.address],
        });
        await settleAntiRugArming(sc, msgCount('MEV bundle submitted'));
        const rows = sc.graph.db.prepare("SELECT chain FROM trades WHERE token = ? AND action = 'buy' ORDER BY id").all(sc.token.toLowerCase()) as Array<{
            chain: string;
        }>;
        expect({
            landed: landedBuys(sc, [sc.wallet.address, secondWallet.address])
                .map((s) => getAddress(must(s.tx.from, 's.tx.from')))
                .sort(),
            chains: rows.map((r) => r.chain),
            claimedSkips: opCount('buy.skip.claimed', from),
        }).toEqual({ landed: [getAddress(sc.wallet.address), getAddress(secondWallet.address)].sort(), chains: ['eth', 'base'], claimedSkips: 0 });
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
        .run(
            sc.token.toLowerCase(),
            sc.wallet.address,
            sc.dex.name,
            sc.pair.toLowerCase(),
            JSON.stringify([{ hash: '0x' + 'ab'.repeat(32), nonce: 0, lastTargetBlock: head + 10_000 }]),
            head,
            head + 10_000,
            Math.floor(Date.now() / 1000),
        );
}

describe('AC-29: an unresolved buy intent of the same chain:token holds the token (AUD-BUY-004, D-13)', () => {
    // The cooldown is off in these two cases: with it on, the risk gate refuses first (an unresolved
    // intent is a buy in flight and holds the chain's cooldown, Task 7), so the in-lock re-check would
    // not be reached.
    it('an unresolved intent for eth:T and a new event for T: no buy, the skip logged', { timeout: CASE_TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { SNIPE_COOLDOWN_MS: '0' } });
        insertOpenIntent(sc);
        await listen(sc);
        const from = recordedLogs().length;
        await sc.fireNewPair();
        await stepUntilTrue(() => opCount('buy.skip.intent-unresolved', from) > 0 || sc.node.submitted.length > 0, {
            what: 'the handler skipping or submitting',
            maxSteps: 20_000,
        });
        await stepFor(24_000);
        expect({ submitted: sc.node.submitted.length, skips: opCount('buy.skip.intent-unresolved', from) }).toEqual({ submitted: 0, skips: 1 });
    });

    it('the same after a restart: the unresolved intent on disk holds the token for the next start', { timeout: CASE_TIMEOUT_MS }, async () => {
        const sc = await createScenario({
            chain: 'eth',
            dexType: 'v2',
            db: { file: createTempDbFile() },
            overrides: { SNIPE_COOLDOWN_MS: '0' },
        });
        insertOpenIntent(sc);
        await restartGraph(sc);
        // The boot's reconciliation leaves the intent open (its window has not passed).
        await stepUntil(sc.graph.bot.reconcileBuyIntents([sc.ctx]), { maxSteps: 20_000 });
        expect(sc.graph.db.prepare('SELECT state FROM buy_intents').all()).toEqual([{ state: 'signed' }]);
        await listen(sc);
        const from = recordedLogs().length;
        await sc.fireNewPair();
        await stepUntilTrue(() => opCount('buy.skip.intent-unresolved', from) > 0 || sc.node.submitted.length > 0, {
            what: 'the handler skipping or submitting',
            maxSteps: 20_000,
        });
        await stepFor(24_000);
        expect({ submitted: sc.node.submitted.length, skips: opCount('buy.skip.intent-unresolved', from) }).toEqual({ submitted: 0, skips: 1 });
    });
});

describe('TH-BUY-10: each HTTP poller skips a tick while one runs and dispatches a pair once per tick (AUD-BUY-004, D-13)', () => {
    it(
        'a tick held at its eth_getLogs while the next interval fires: the second tick is skipped and the pair is dispatched once',
        { timeout: CASE_TIMEOUT_MS },
        async () => {
            // MAX_OPEN_POSITIONS=0 stops a dispatched pair at the risk gate, so no buy is left in flight.
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_WS_URL: '', MAX_OPEN_POSITIONS: '0' } });
            await sc.graph.bot.startDexListener(sc.ctx, sc.dex);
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
            expect({ parkedWhileHeld, dispatches: entries.detected + entries.claimed, skippedTicks: opCount('dex.poll.skip-in-flight', 0) >= 1 }).toEqual({
                parkedWhileHeld: 1,
                dispatches: 1,
                skippedTicks: true,
            });
        },
    );

    it('one tick whose range returns the same pair twice dispatches it once', { timeout: CASE_TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_WS_URL: '', MAX_OPEN_POSITIONS: '0' } });
        await sc.graph.bot.startDexListener(sc.ctx, sc.dex);
        await stepUntilTrue(() => msgCount('Listening for PairCreated events via HTTP polling') === 1, { what: 'the HTTP poller starting' });
        // The launch's PairCreated is held until a second copy of it is stored in the same block, so
        // the next tick's range returns the pair twice.
        const logsHeld = sc.node.hold('eth_getLogs');
        const launch = await sc.fireNewPair();
        sc.node.emitLogs([{ address: launch.log.address, topics: launch.log.topics, data: launch.log.data, blockNumber: launch.log.blockNumber }]);
        const from = recordedLogs().length;
        await stepUntilTrue(() => logsHeld.parkedNow >= 1, { what: 'a tick reaching its eth_getLogs', maxSteps: 20_000 });
        logsHeld.release();
        await stepUntilTrue(() => pairEntries(from).detected >= 1, { what: 'the tick dispatching the pair', maxSteps: 20_000 });
        await stepFor(6_000);
        const entries = pairEntries(from);
        expect({ dispatches: entries.detected + entries.claimed }).toEqual({ dispatches: 1 });
    });
});

// ---------------------------------------------------------------------------------------------
// Task 7 (AUD-BUY-010, AC-30, D-13): the risk budget is reserved before a handler's first await,
// handed to the buy's intent row in the same synchronous step that inserts it, and carried by the
// trades row once the intent is linked, so canSnipe counts each buy exactly once at every moment.
// The harness hosts two tokens on one chain (the scenario's and secondLaunch's on sushiswap), so the
// k + 1 events are 2 at a cap of 1 (AC-30's k = 1).
// ---------------------------------------------------------------------------------------------

function tokenMsgCount(msg: string, token: string): number {
    // eslint-disable-next-line @typescript-eslint/no-base-to-string -- a log field of any type: String() keeps the text the bot logged
    return recordedLogs().filter((l) => l.msg === msg && String(l.obj?.token ?? '').toLowerCase() === token.toLowerCase()).length;
}

/** Every swapExactETHForTokens the wallet sent that the node mined, any router, any token. */
function minedWalletBuys(sc: Scenario): Array<{ token: string; hash: string }> {
    const out: Array<{ token: string; hash: string }> = [];
    for (const s of sc.node.submitted) {
        const tx = Transaction.from(s.raw);
        if ((tx.from ?? '').toLowerCase() !== sc.wallet.address.toLowerCase() || !tx.to) continue;
        let call;
        try {
            call = V2_ROUTER.parseTransaction({ data: tx.data, value: tx.value });
        } catch {
            continue;
        }
        if (!call || call.name !== 'swapExactETHForTokens') continue;
        const path = call.args[1] as string[];
        if (sc.node.statusOf(s.hash) === 'mined') out.push({ token: getAddress(must(path[path.length - 1], 'path[path.length - 1]')), hash: s.hash });
    }
    return out;
}

/** Two different tokens launched together while the first buy is parked inside the wallet lock. */
async function raceTwoTokens(overrides: Record<string, string>): Promise<{ landed: number; bRefusedBy: string | null }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { SNIPE_COOLDOWN_MS: '0', ...overrides } });
    const b = secondLaunch(sc);
    const sim = sc.node.hold('eth_callBundle');
    await listen(sc);
    await sc.graph.bot.startDexListener(sc.ctx, b.dex);
    await stepUntilTrue(() => subscribedTo(sc, b.dex.factoryAddress), { what: 'the sushiswap listener subscribing to PairCreated' });
    await sc.fireNewPair();
    await stepUntilTrue(() => sim.parkedNow === 1, { what: "token A's simulation being held", maxSteps: 20_000 });
    await b.fire();
    const bPassed = (): boolean => tokenMsgCount('All safety checks passed, buying', b.token) === 1;
    const bRefused = (): boolean => tokenMsgCount('Risk check failed, skipping snipe', b.token) === 1;
    await stepUntilOrFor(() => bPassed() || bRefused(), 20_000);
    sim.release();
    const buying = (): number => 1 + (bPassed() ? 1 : 0);
    const finished = (): number => recordedLogs().filter((l) => l.msg === 'MEV bundle submitted' || l.obj?.op === 'buy.snipe.fail-clean').length;
    await driveChain(sc, { mode: 'land', until: () => (bPassed() || bRefused()) && finished() >= buying(), what: "token B's decision and the buys finishing" });
    await settleAntiRugArming(sc, buying());
    const refusal = recordedLogs().find(
        // eslint-disable-next-line @typescript-eslint/no-base-to-string -- a log field of any type: String() keeps the text the bot logged
        (l) => l.msg === 'Risk check failed, skipping snipe' && String(l.obj?.token ?? '').toLowerCase() === b.token.toLowerCase(),
    );
    return { landed: minedWalletBuys(sc).length, bRefusedBy: refusal === undefined ? null : String(refusal.obj?.reason) };
}

type RiskModule = typeof import('../../src/risk/riskManager.ts');
async function riskModule(): Promise<RiskModule> {
    // The graph's own module instance (the graph's src/bot imports it).
    return import('../../src/risk/riskManager.ts');
}

describe('AC-30: concurrent events for different tokens never exceed a risk cap (AUD-BUY-010, D-13)', () => {
    it(
        'MAX_OPEN_POSITIONS=1 and two concurrent launches of different tokens: one buy, the second refused by max_positions',
        { timeout: CASE_TIMEOUT_MS },
        async () => {
            expect(await raceTwoTokens({ MAX_OPEN_POSITIONS: '1' })).toEqual({ landed: 1, bRefusedBy: 'max_positions' });
        },
    );

    it(
        'MAX_TOTAL_EXPOSURE allowing one buy and two concurrent launches: one buy, the second refused by exposure_cap',
        { timeout: CASE_TIMEOUT_MS },
        async () => {
            expect(await raceTwoTokens({ MAX_TOTAL_EXPOSURE: '0.015' })).toEqual({ landed: 1, bRefusedBy: 'exposure_cap' });
        },
    );

    it('ETH_MAX_CAPITAL allowing one buy and two concurrent launches: one buy, the second refused by max-capital', { timeout: CASE_TIMEOUT_MS }, async () => {
        expect(await raceTwoTokens({ ETH_MAX_CAPITAL: '0.015' })).toEqual({ landed: 1, bRefusedBy: 'max-capital' });
    });

    it(
        'the snipe cooldown on and two concurrent launches: one buy, the second refused by cooldown (AUD-BUY-010 names the cooldown too)',
        { timeout: CASE_TIMEOUT_MS },
        async () => {
            expect(await raceTwoTokens({ SNIPE_COOLDOWN_MS: '30000' })).toEqual({ landed: 1, bRefusedBy: 'cooldown' });
        },
    );

    it(
        'hand-over: one buy is counted exactly once as a reservation, as an intent and as a trade, and a second buy reaches a cap of two',
        { timeout: CASE_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({
                chain: 'eth',
                dexType: 'v2',
                overrides: { MAX_OPEN_POSITIONS: '2', SNIPE_COOLDOWN_MS: '0' },
            });
            const risk = await riskModule();
            const one = { openPositions: 1, exposureWei: (10n ** 16n).toString(), chainDeployedWei: (10n ** 16n).toString() };
            const counted = (): { openPositions: number; exposureWei: string; chainDeployedWei: string } => {
                const r = risk.riskCountedInputs('eth');
                return { openPositions: r.openPositions, exposureWei: r.exposureWei.toString(), chainDeployedWei: r.chainDeployedWei.toString() };
            };
            const rows = (): number => (sc.graph.db.prepare("SELECT COUNT(*) AS n FROM trades WHERE action = 'buy'").get() as { n: number }).n;
            const intentStates = (): string[] =>
                (sc.graph.db.prepare('SELECT state FROM buy_intents ORDER BY id').all() as Array<{ state: string }>).map((r) => r.state);
            const b = secondLaunch(sc);
            // Stage 1: reserved, before its intent (the honeypot round trip, an await after the reservation).
            const checker = sc.node.hold('eth_call', { to: sc.checker });
            // Stage 2: intent written and signed, not landed (its Flashbots simulation).
            const sim = sc.node.hold('eth_callBundle');
            // Stage 3: landed with its trades row (the arming's balance read after the row).
            const armed = sc.node.hold('eth_call', { selector: 'balanceOf(address)', to: sc.token, after: () => rows() === 1 });
            await listen(sc);
            await sc.graph.bot.startDexListener(sc.ctx, b.dex);
            await stepUntilTrue(() => subscribedTo(sc, b.dex.factoryAddress), { what: 'the sushiswap listener subscribing to PairCreated' });
            await sc.fireNewPair();
            await stepUntilTrue(() => checker.parkedNow === 1, { what: 'the buy reserved and waiting on its honeypot check', maxSteps: 20_000 });
            const atReservation = { counted: counted(), intents: intentStates(), rows: rows() };
            checker.release();
            await stepUntilTrue(() => sim.parkedNow === 1, { what: 'the buy signed and parked at its simulation', maxSteps: 20_000 });
            const atIntent = { counted: counted(), intents: intentStates(), rows: rows() };
            sim.release();
            await driveChain(sc, { mode: 'land', until: () => armed.parkedNow === 1, what: 'the buy landing and its row written' });
            const atTrade = { counted: counted(), intents: intentStates(), rows: rows() };
            armed.release();
            await settleAntiRugArming(sc, 1);
            expect({ atReservation, atIntent, atTrade }).toEqual({
                atReservation: { counted: one, intents: [], rows: 0 },
                atIntent: { counted: one, intents: ['signed'], rows: 0 },
                atTrade: { counted: one, intents: ['landed'], rows: 1 },
            });
            // A second qualifying event for another token buys: two buys reach the cap of two.
            await b.fire();
            await stepUntilOrFor(
                () => tokenMsgCount('All safety checks passed, buying', b.token) === 1 || tokenMsgCount('Risk check failed, skipping snipe', b.token) === 1,
                20_000,
            );
            await driveChain(sc, {
                mode: 'land',
                until: () => minedWalletBuys(sc).length === 2 || tokenMsgCount('Risk check failed, skipping snipe', b.token) === 1,
                what: "token B's buy landing",
            });
            await settleAntiRugArming(sc, 2);
            expect({ landed: minedWalletBuys(sc).length, counted: risk.riskCountedInputs('eth').openPositions }).toEqual({ landed: 2, counted: 2 });
        },
    );

    it(
        'refused before sign: a buy whose build fails before signing counts nothing right after, its intent reads not-landed refused-before-sign, and the token can be bought again',
        { timeout: CASE_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({
                chain: 'eth',
                dexType: 'v2',
                overrides: { MAX_OPEN_POSITIONS: '1', SNIPE_COOLDOWN_MS: '0' },
            });
            const risk = await riskModule();
            const intentRows = (): Array<{ state: string; resolution_reason: string | null }> =>
                sc.graph.db.prepare('SELECT state, resolution_reason FROM buy_intents ORDER BY id').all() as never;
            // A build error after the intent row exists, before anything is signed (one of D-13's pre-sign refusals).
            const fault = sc.node.failNext('eth_estimateGas', {
                after: () => intentRows().length > 0,
                error: { code: -32000, message: 'execution reverted (injected build error)' },
            });
            await listen(sc);
            const launch = await sc.fireNewPair();
            await stepUntilTrue(() => opCount('buy.snipe.fail-clean') === 1, { what: 'the buy failing clean before signing', maxSteps: 40_000 });
            expect(fault.fired).toBe(1);
            const after = risk.riskCountedInputs('eth');
            const first = intentRows();
            // The same token again (the alpha-drop shape): the slot and the token are free.
            // Past ethers' 250 ms identical-request cache, which would answer the identical build's estimateGas
            // with the cached injected error.
            await stepFor(1_000);
            const [token0, token1] = [launch.log.topics[1], launch.log.topics[2]].map((t) => getAddress('0x' + must(t, 't').slice(26)));
            const again = sc.graph.bot.handleNewPairForChain(sc.ctx, sc.dex, must(token0, 'token0'), must(token1, 'token1'), sc.pair);
            const settled = settledFlag(again);
            await driveChain(sc, { mode: 'land', until: () => settled() && minedWalletBuys(sc).length >= 1, what: 'the second event buying the token' });
            await settleAntiRugArming(sc, 1);
            expect({
                countedAfterRefusal: { openPositions: after.openPositions, exposureWei: after.exposureWei.toString() },
                firstIntent: { state: first[0]?.state, refusedBeforeSign: (first[0]?.resolution_reason ?? '').startsWith('refused-before-sign') },
                landedAfter: minedWalletBuys(sc).length,
            }).toEqual({
                countedAfterRefusal: { openPositions: 0, exposureWei: '0' },
                firstIntent: { state: 'not-landed', refusedBeforeSign: true },
                landedAfter: 1,
            });
        },
    );
});

describe('AC-30 and D-02: a buy preempted by an anti-rug sell releases its slot and its token (AUD-BUY-010, D-13)', () => {
    it(
        'a snipe that yields the wallet to an anti-rug exit (NONCE_LOCK_PREEMPTED) is no longer counted, and a later event for its token reaches its buy',
        { timeout: CASE_TIMEOUT_MS },
        async () => {
            // The AUD-TX-003 shape (test/realpath/triage/AUD-TX-003.test.ts): position A held and armed with
            // live anti-rug; token B's snipe escalates privately (its bundles miss) when A is rugged, so B's
            // escalation yields the lock to A's anti-rug exit and gives up.
            const sc = await createScenario({
                chain: 'eth',
                dexType: 'v2',
                overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true', MAX_OPEN_POSITIONS: '2' },
            });
            const b = secondLaunch(sc);
            await heldPosition(sc);
            await sc.graph.bot.startDexListener(sc.ctx, b.dex);
            await stepUntilTrue(() => subscribedTo(sc, b.dex.factoryAddress), { what: 'the sushiswap listener subscribing to PairCreated' });
            await stepFor(31_000, 100);
            const bRouter = getAddress(b.dex.routerAddress);
            const bBuys = (): string[] =>
                sc.node.submitted.filter((s) => s.route === 'bundle' && s.tx.to !== null && getAddress(s.tx.to) === bRouter).map((s) => s.hash);
            const launchB = await b.fire();
            await missBundlesUntil(sc, { until: () => bBuys().length === 1, what: "B's first private buy attempt", maxVirtualMs: 60_000 });
            const quotesBefore = exitQuotes(sc).length;
            await missBundlesUntil(sc, { until: () => exitQuotes(sc).length > quotesBefore, what: "one of A's exit-monitor polls", maxVirtualMs: 10_000 });
            const from = recordedLogs().length;
            await pullLiquidity(sc, { removeBps: 9_500n });
            await stepUntilTrue(() => opCount('antirug.confirm-gate.scheduled', from) > 0, {
                what: 'the anti-rug confirm gate being scheduled',
                maxSteps: 2_000,
            });
            sc.node.mine({ include: [] });
            await missBundlesUntil(sc, {
                until: () => opCount('buy.preempted-by-antirug', from) > 0,
                what: "B's handler reporting the yield",
                maxVirtualMs: 120_000,
            });
            // Settled: B's handler returned (its claim released by its finally).
            await stepFor(1_000);
            const risk = await riskModule();
            const bIntents = (
                sc.graph.db.prepare('SELECT state FROM buy_intents WHERE token = ? ORDER BY id').all(b.token.toLowerCase()) as Array<{ state: string }>
            ).map((r) => r.state);
            const countedAfterYield = risk.riskCountedInputs('eth').openPositions;

            // A later event for B (the alpha-drop shape on B's own pair): the token and the slot are free.
            const [token0, token1] = [launchB.log.topics[1], launchB.log.topics[2]].map((t) => getAddress('0x' + must(t, 't').slice(26)));
            const fromAgain = recordedLogs().length;
            const again = sc.graph.bot.handleNewPairForChain(sc.ctx, b.dex, must(token0, 'token0'), must(token1, 'token1'), b.pair);
            const settled = settledFlag(again);
            await missBundlesUntil(sc, {
                until: () =>
                    recordedLogs()
                        .slice(fromAgain)
                        // eslint-disable-next-line @typescript-eslint/no-base-to-string -- a log field of any type: String() keeps the text the bot logged
                        .some((l) => l.msg === 'All safety checks passed, buying' && String(l.obj?.token ?? '').toLowerCase() === b.token.toLowerCase()) ||
                    settled(),
                what: 'the later event for B passing its gates',
                maxVirtualMs: 60_000,
            });
            const laterReachedBuy = recordedLogs()
                .slice(fromAgain)
                // eslint-disable-next-line @typescript-eslint/no-base-to-string -- a log field of any type: String() keeps the text the bot logged
                .some((l) => l.msg === 'All safety checks passed, buying' && String(l.obj?.token ?? '').toLowerCase() === b.token.toLowerCase());
            const laterSkips = recordedLogs()
                .slice(fromAgain)
                .filter((l) => l.obj?.op === 'buy.skip.claimed' || l.msg === 'Risk check failed, skipping snipe').length;
            expect({ bIntents, countedAfterYield, laterReachedBuy, laterSkips }).toEqual({
                bIntents: ['not-landed'],
                countedAfterYield: 1,
                laterReachedBuy: true,
                laterSkips: 0,
            });
            // Let the later buy and A's exit run to an end before teardown.
            await driveChain(sc, { mode: 'land', until: () => settled(), what: 'the later event for B returning' });
            await settleAntiRugArming(sc, recordedLogs().filter((l) => l.obj?.op === 'antirug.register').length);
        },
    );
});
