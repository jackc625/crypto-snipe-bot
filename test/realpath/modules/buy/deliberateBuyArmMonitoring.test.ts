// test/realpath/modules/buy/deliberateBuyArmMonitoring.test.ts
// Phase 28 plan 28-18 (TEST-06, D-07, D-08; AUD-TESTU-006): a landed deliberate buy is armed and monitored by the
// running bot that bought it. Since Phase 24 (plan 24-13, OD-26, D-24) the deliberate buy runs inside the main bot:
// its startup step runDeliberateBuy (src/execution/deliberateConfirm.ts) checks the guards, asks for the typed
// confirmation and buys through executeDeliberateBuy, which records the landing and arms it (exit monitor, LP
// baseline, anti-rug registration) in the same long-lived process. Rewritten from
// test/unit/bot/deliberateBuyArmMonitoring.test.ts, which spied the three arming calls (startExitMonitor,
// snapshotLpBaseline, registerAntiRugPosition) as stubs that resolved at once, so nothing observed a running monitor
// (AUD-TESTU-006: the S0 AUD-BUY-001 and a monitor that never started both passed it green).
//
// Each case drives that startup step on the real-path harness (the operator's confirmation line given through the
// step's io parameter) and reads what the running bot holds: the buy row, the live exit-monitor timer, its exit_state
// row and the poll that rewrites it, the stored LP baseline, the anti-rug registration and its live log subscription
// on the pair, and the restart scan's resume set. The world: an ETH uniswap-v2 scenario (Flashbots) whose factory
// answers getPair, one private attempt and a 5 s confirm window (as characterization/deliberateBuyBody.test.ts).
// Faults only at the IO edge (a gas estimate, a hidden receipt, a token balance answer, a held nonce read, another
// transaction of the wallet signed with its key, the pair's reserve read).
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { getAddress, parseEther } from 'ethers';
import type { DeliberateBuyIo } from '../../../../src/execution/deliberateConfirm.ts';
import { encodeResult, labelAddress, type Submitted } from '../../harness/chain.ts';
import { recordedLogs, type DbEntry } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, v2AmountOut, type Scenario } from '../../harness/world.ts';
import { driveChain } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { exitStateRow, opEntries, opLogged, settleApproveAtBuy, waitAntiRugArmed } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { missBundlesUntil } from '../../triage/fixtures/AUD-TX-002-lock.ts';
import { must } from '../../../helpers/must.ts';

const GWEI = 1_000_000_000n;
const AMOUNT = parseEther('0.01');
const PRIV_SWAP = 'swapExactETHForTokens(uint256,address[],address,uint256)';
const NOT_LANDED = 'buy.private.not-landed';

async function world(): Promise<Scenario<'v2'>> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { MEV_CONFIRM_WINDOW_MS: '5000', DELIBERATE_BUY_PRIVATE_ATTEMPTS: '1' } });
    sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
    return sc;
}

/** The bot's deliberate-buy startup step for 0.01 ETH of the scenario token, the operator typing the exact confirmation line. */
function inBotBuy(sc: Scenario<'v2'>): () => boolean {
    const token = getAddress(sc.token);
    const lines = [`BUY 0.01 eth ${token}`];
    const io: DeliberateBuyIo = { write: () => undefined, readLine: () => Promise.resolve(lines.shift() ?? null) };
    let done = false;
    sc.graph.bot.runDeliberateBuy([sc.ctx], { chain: 'eth', token, amountWei: AMOUNT, amountText: '0.01' }, io).then(
        () => (done = true),
        () => (done = true),
    );
    return () => done;
}

function walletSends(sc: Scenario, route: Submitted['route']): Submitted[] {
    const w = sc.wallet.address.toLowerCase();
    return sc.node.submitted.filter((s) => s.route === route && (s.tx.from ?? '').toLowerCase() === w && (s.tx.to ?? '').toLowerCase() !== w);
}

function buyRows(sc: Scenario): Array<{ id: number; tx_hash: string; amount_in: string; status: string }> {
    return sc.graph.db.prepare("SELECT id, tx_hash, amount_in, status FROM trades WHERE action = 'buy' AND token = ?").all(sc.token.toLowerCase()) as Array<{
        id: number;
        tx_hash: string;
        amount_in: string;
        status: string;
    }>;
}

function exitStateCount(sc: Scenario): number {
    return (sc.graph.db.prepare('SELECT COUNT(*) AS n FROM exit_state').get() as { n: number }).n;
}

function lpBaselinePair(sc: Scenario, tradeId: number): string | undefined {
    const row = sc.graph.db.prepare('SELECT pair_or_pool_address AS pair FROM lp_baseline WHERE trade_id = ?').get(tradeId) as { pair: string } | undefined;
    return row?.pair.toLowerCase();
}

/** Trade ids whose exit_state the bot wrote since timeline entry `from` (each exit-monitor poll ends with that write). */
function exitStateWrites(sc: Scenario, from: number): number[] {
    return sc.timeline.entries
        .slice(from)
        .filter((e): e is DbEntry => e.kind === 'db' && e.table === 'exit_state' && (e.op === 'insert' || e.op === 'update'))
        .map((e) => Number(e.row.trade_id));
}

function registeredOnPair(sc: Scenario, tradeId: number): boolean {
    return sc.graph.registry.getRegisteredPositions(sc.chain).some((p) => p.tradeId === tradeId && p.pairOrPoolAddress === sc.pair.toLowerCase());
}

/** Mine an empty block every 12 s (public sends left as they are) until `until()` holds. */
async function blocksUntil(sc: Scenario, until: () => boolean, what: string): Promise<void> {
    const end = Date.now() + 300_000;
    let next = Date.now() + 12_000;
    while (!until()) {
        if (Date.now() >= end) throw new Error(`blocksUntil: ${what} did not happen within 300000 virtual ms`);
        await stepFor(250, 50);
        if (Date.now() >= next) {
            sc.node.mine({ include: [] });
            next = Date.now() + 12_000;
        }
    }
}

/**
 * The landed buy `hash` is recorded for 0.01 and armed by the running bot: the anti-rug subscription on the pair is
 * live, the position registered with its stored LP baseline, and the exit monitor's timer runs, its exit_state row
 * holds the tokens bought and its next poll rewrites that row. Returns the trade id.
 */
async function expectArmedAndMonitored(sc: Scenario<'v2'>, hash: string, fromLog: number): Promise<number> {
    const rows = buyRows(sc);
    expect(rows).toEqual([expect.objectContaining({ tx_hash: hash, amount_in: AMOUNT.toString(), status: 'pending' })]);
    const tradeId = must(rows[0], 'the deliberate buy row').id;
    expect(opEntries('deliberate-buy.landed', fromLog).map((e) => e.txHash)).toEqual([hash]);
    await waitAntiRugArmed(sc);
    expect(registeredOnPair(sc, tradeId)).toBe(true);
    expect(lpBaselinePair(sc, tradeId)).toBe(sc.pair.toLowerCase());
    expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(true);
    expect(exitStateRow(sc, tradeId)?.original_token_amount).toBe(v2AmountOut(AMOUNT, sc.reserves.weth, sc.reserves.token).toString());
    const fromTimeline = sc.timeline.entries.length;
    await stepFor(10_000);
    expect(exitStateWrites(sc, fromTimeline)).toContain(tradeId);
    return tradeId;
}

/** Nothing of the token is held by the bot: no buy row, no exit_state, no exit-monitor timer, no anti-rug registration. */
function expectNothingArmed(sc: Scenario, fromLog: number): void {
    expect(buyRows(sc)).toEqual([]);
    expect(exitStateCount(sc)).toBe(0);
    expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(false);
    expect(sc.graph.registry.getRegisteredPositions(sc.chain)).toEqual([]);
    expect(opEntries('deliberate-buy.no-broadcast', fromLog)).toHaveLength(1);
}

describe('AUD-TESTU-006: a landed deliberate buy is armed and monitored by the running bot that bought it', () => {
    it(
        '(a) public fallback: the private attempt misses, the public buy is mined, and the running bot arms and monitors it (exit monitor polling, anti-rug registered, in the restart scan)',
        { timeout: 180_000 },
        async () => {
            const sc = await world();
            const fromLog = recordedLogs().length;
            const done = inBotBuy(sc);
            await driveChain(sc, { mode: 'miss', until: done, what: 'the deliberate step ending', maxVirtualMs: 180_000 });
            const pub = must(walletSends(sc, 'public')[0], 'the public deliberate buy');
            expect(sc.node.statusOf(pub.hash)).toBe('mined');
            expect(opEntries(NOT_LANDED, fromLog)).toHaveLength(1);

            const tradeId = await expectArmedAndMonitored(sc, pub.hash, fromLog);
            // The restart scan would resume it too (exit monitor and anti-rug).
            expect((sc.graph.dbModule.getResumeExitMonitorTrades.all() as Array<{ id: number }>).some((t) => t.id === tradeId)).toBe(true);
            expect((sc.graph.dbModule.getResumeAntiRugTrades.all() as Array<{ id: number }>).some((t) => t.id === tradeId)).toBe(true);
        },
    );

    it('(b) private landed: the private attempt is included at its slot and the running bot arms and monitors it', { timeout: 180_000 }, async () => {
        const sc = await world();
        const fromLog = recordedLogs().length;
        const done = inBotBuy(sc);
        await driveChain(sc, { mode: 'land', until: done, what: 'the deliberate step ending', maxVirtualMs: 180_000 });
        const p1 = must(walletSends(sc, 'bundle')[0], 'the private deliberate buy');
        expect(sc.node.statusOf(p1.hash)).toBe('mined');
        expect(walletSends(sc, 'public')).toEqual([]);

        await expectArmedAndMonitored(sc, p1.hash, fromLog);
    });

    it(
        "(c) late land: the private attempt is mined but the node's receipt index lags through the strategy's reads; the guard finds it included, aborts the public buy, and the running bot arms and monitors it",
        { timeout: 240_000 },
        async () => {
            const sc = await world();
            const fromLog = recordedLogs().length;
            const done = inBotBuy(sc);
            await stepUntilTrue(() => walletSends(sc, 'bundle').length === 1, { what: 'the private attempt', maxSteps: 20_000 });
            const p1 = must(walletSends(sc, 'bundle')[0], 'the private deliberate buy');
            await stepFor(12_000);
            sc.node.mine({ include: [p1.hash] });
            sc.node.hideReceipt(p1.hash, 10_000);
            await blocksUntil(sc, () => opLogged(NOT_LANDED, fromLog) || done(), 'the private leg reporting not landed');
            sc.node.hideReceipt(p1.hash, 1);
            await blocksUntil(sc, done, 'the deliberate step ending');
            expect(opEntries('buy.fallback.aborted.late-land', fromLog).map((e) => e.txHash)).toEqual([p1.hash]);
            expect(walletSends(sc, 'public')).toEqual([]);

            await expectArmedAndMonitored(sc, p1.hash, fromLog);
        },
    );

    it(
        '(d1) chain-truth abort: nothing is signed privately and the wallet receives tokens meanwhile; the guard aborts the public buy and the bot arms nothing',
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            sc.node.failNext('eth_estimateGas', { to: sc.dex.routerAddress, selector: PRIV_SWAP });
            const wallet = sc.wallet.address.toLowerCase();
            // The token's balanceOf as world.ts serves it, plus 1000 tokens to the wallet once the private leg reported not landed.
            sc.node.setRead(sc.token, 'balanceOf(address)', ({ args }) => {
                const who = String(args[0]).toLowerCase();
                if (who === sc.pair.toLowerCase()) return encodeResult(['uint256'], [sc.reserves.token]);
                return encodeResult(['uint256'], [who === wallet && opLogged(NOT_LANDED) ? 1_000n : 0n]);
            });
            const fromLog = recordedLogs().length;
            const done = inBotBuy(sc);
            await stepUntilTrue(done, { what: 'the deliberate step ending', maxSteps: 20_000 });

            expect(opEntries('buy.fallback.aborted.chain-truth', fromLog)).toEqual([expect.objectContaining({ tokensReceived: '1000', nonceConsumed: false })]);
            expect(walletSends(sc, 'public')).toEqual([]);
            expectNothingArmed(sc, fromLog);
        },
    );

    it(
        "(d2) inconclusive: another transaction of the wallet uses the private attempt's nonce, so the guard reads landed-not-ours, fails closed, and the bot arms nothing",
        { timeout: 180_000 },
        async () => {
            const sc = await world();
            // The guard's first nonce read (after the private leg reported not landed) is held while the wallet's own app
            // sends a transaction at the private attempt's nonce, which is mined.
            const held = sc.node.hold('eth_getTransactionCount', { to: sc.wallet.address, after: () => opLogged(NOT_LANDED) });
            const fromLog = recordedLogs().length;
            const done = inBotBuy(sc);
            await missBundlesUntil(sc, { until: () => held.heldCount === 1, what: "the guard's nonce read", maxVirtualMs: 300_000 });
            const p1 = must(walletSends(sc, 'bundle')[0], 'the private deliberate buy');
            const raw = await sc.wallet.signTransaction({
                type: 2,
                chainId: sc.node.chainId,
                nonce: p1.tx.nonce,
                to: labelAddress('arm-monitoring.nonce-user'),
                data: '0x',
                value: 1n,
                gasLimit: 21_000n,
                maxFeePerGas: 60n * GWEI,
                maxPriorityFeePerGas: 3n * GWEI,
            });
            sc.node.mine({ include: [sc.node.addForeignTransaction(raw)] });
            held.release();
            await blocksUntil(sc, done, 'the deliberate step ending');

            expect(sc.node.statusOf(p1.hash)).not.toBe('mined');
            expect(opEntries('buy.fallback.failsafe.inconclusive', fromLog)).toEqual([
                expect.objectContaining({ signedTxHash: p1.hash, outcome: 'landed-not-ours' }),
            ]);
            expect(walletSends(sc, 'public')).toEqual([]);
            expectNothingArmed(sc, fromLog);
        },
    );

    it(
        "(e) the LP baseline cannot be read (the pair's reserve read fails): the landed buy's exit monitor is still armed and polling, antirug.baseline-snapshot-failed is logged, and nothing is registered with anti-rug",
        { timeout: 180_000 },
        async () => {
            const sc = await world();
            const reserves = sc.node.failNext('eth_call', {
                to: sc.pair,
                selector: 'getReserves()',
                times: 1_000,
                after: () => walletSends(sc, 'bundle').length > 0,
            });
            const fromLog = recordedLogs().length;
            const done = inBotBuy(sc);
            await driveChain(sc, { mode: 'land', until: done, what: 'the deliberate step ending', maxVirtualMs: 180_000 });
            const p1 = must(walletSends(sc, 'bundle')[0], 'the private deliberate buy');
            await settleApproveAtBuy(sc, { fromLog });
            expect(reserves.fired).toBeGreaterThan(0);

            const rows = buyRows(sc);
            expect(rows).toEqual([expect.objectContaining({ tx_hash: p1.hash, status: 'pending' })]);
            const tradeId = must(rows[0], 'the deliberate buy row').id;
            expect(opEntries('antirug.baseline-snapshot-failed', fromLog).map((e) => e.tradeId)).toContain(tradeId);
            expect(lpBaselinePair(sc, tradeId)).toBeUndefined();
            expect(registeredOnPair(sc, tradeId)).toBe(false);
            expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(true);
            expect(exitStateRow(sc, tradeId)).toBeDefined();
            const fromTimeline = sc.timeline.entries.length;
            await stepFor(10_000);
            expect(exitStateWrites(sc, fromTimeline)).toContain(tradeId);
        },
    );
});
