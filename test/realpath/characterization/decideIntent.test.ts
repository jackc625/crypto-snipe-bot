// test/realpath/characterization/decideIntent.test.ts
// Phase 27 plan 27-24 Task 3 (STRUCT-06, AC-16): characterization pins for decideIntent
// (src/execution/intents.ts 35-220), written before its break-up (27-32). Each test runs the real boot pass
// (reconcileBuyIntents, which calls decideIntent for every unresolved buy intent) and, where named, the per-block
// re-check it starts (startBuyIntentWatchers -> watchIntent, decideIntent with live = true), on the real-path
// harness, and asserts what today's code decides: the intent row's state, reason and trade link, the trades rows,
// the alerts and the log ops. Where a decision leaves the intent open (no write, no log), the test reads the
// decision decideIntent returns by calling it directly with the arguments the boot pass passes (ctx, row, false):
// the boot pass only uses that value to queue the re-check.
//
// Branch lines pinned here (ids of src/execution/intents.ts at the 27-23 measurement): 37:4, 150:12, 150:68,
// 167:12, 179:59, 179:83, 210:214; and, so the pin set stays this one file, every other arm, operand and nested
// function of the span the rest of the suite reached (the 52, 53 and 148 hash filters, 67, 68, 70 and its
// operands, 79, 106, 127, 135, 140, 142, 143's true arm, 144's left operand, 150's false arm and first two
// operands, 165, 167's false arm, 175, 178, 179:35, 180 and its operands, 210's true arm, the 54 and 213 catches).
// Not pinned: 164:52 (approved not reachable, U2); 115:47, 137:8, 143:82 and 144:78 (not-reachable candidates for
// the operator: the bot never writes a takeover hash without `by`, a 'signed' intent without a nonce, nor a
// 'signed' intent whose only hashes are takeovers or cancels; see the 27-24 notes).
//
// The world: a fresh ETH V2 scenario (its token and pair live on the node). The intents are written with the bot's
// own statements (insertBuyIntent, then appendIntentHash for each signed hash, as submitBuyTx and the deliberate
// buy write them), for the state an earlier run left behind; the boot pass is what reads them. The transactions
// they name are real signed transactions of the bot's wallet (a buy through the router, a 0-value self transfer
// as the bloXroute nonce cancel sends, an approve as an anti-rug taker's or another transaction), broadcast through
// the bot's own provider and mined on the FakeNode; a hash the node never saw has no receipt.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { AbiCoder, Interface, ethers } from 'ethers';
import { REVERT_EMPTY, labelAddress } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { opEntries } from '../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

const ROUTER = new Interface([
    'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
]);
const ERC20 = new Interface(['function approve(address spender, uint256 amount) returns (bool)']);
const TRANSFER_TOPIC = ethers.id('Transfer(address,address,uint256)');
const BUY_VALUE = ethers.parseEther('0.01');

interface Hash {
    hash: string;
    nonce: number;
    lastTargetBlock?: number;
    deadlineTs?: number;
    takeover?: { by: string };
    cancel?: true;
}

interface IntentRow {
    state: string;
    resolution_reason: string | null;
    trade_id: number | null;
    nonce: number | null;
    valid_until_block: number | null;
    valid_until_ts: number | null;
}

async function world(): Promise<Scenario<'v2'>> {
    return await createScenario({ chain: 'eth', dexType: 'v2' });
}

/** An intent as the bot writes it: inserted claimed at `createdBlock`, then each signed hash appended before its send. */
function seedIntent(sc: Scenario<'v2'>, hashes: Hash[], createdBlock = sc.node.head): number {
    const id = Number(
        sc.graph.dbModule.insertBuyIntent.run({
            chain: sc.chain,
            token: sc.token,
            wallet: sc.wallet.address,
            source: 'snipe-v2',
            poolType: 'v2',
            dexName: sc.dex.name,
            feeTier: null,
            pairOrPool: sc.pair,
            amountInWei: BUY_VALUE.toString(),
            createdBlock,
        }).lastInsertRowid,
    );
    for (const h of hashes) sc.graph.dbModule.appendIntentHash.run(id, h);
    return id;
}

function intent(sc: Scenario, id: number): IntentRow {
    return sc.graph.db
        .prepare('SELECT state, resolution_reason, trade_id, nonce, valid_until_block, valid_until_ts FROM buy_intents WHERE id = ?')
        .get(id) as IntentRow;
}

function buyRows(sc: Scenario): Array<{ id: number; tx_hash: string; status: string }> {
    return sc.graph.db.prepare("SELECT id, tx_hash, status FROM trades WHERE action = 'buy' ORDER BY id").all() as Array<{
        id: number;
        tx_hash: string;
        status: string;
    }>;
}

/** A transaction of the bot's wallet, signed here and broadcast through the bot's own provider; returns its hash. */
async function walletTx(sc: Scenario, nonce: number, to: string, data: string, value = 0n): Promise<string> {
    const raw = await sc.wallet.signTransaction({
        type: 2,
        chainId: sc.node.chainId,
        nonce,
        to,
        data,
        value,
        gasLimit: 300_000n,
        maxFeePerGas: 200_000_000_000n,
        maxPriorityFeePerGas: 2_000_000_000n,
    });
    return (await stepUntil(sc.ctx.httpProvider.broadcastTransaction(raw))).hash;
}

/** A buy of the scenario token through the router (the harness counts its tokens in the wallet's balance once mined). */
async function buyTx(sc: Scenario<'v2'>, nonce: number): Promise<string> {
    const data = ROUTER.encodeFunctionData('swapExactETHForTokens', [
        1n,
        [sc.weth, sc.token],
        sc.wallet.address,
        BigInt(Math.floor(Date.now() / 1000) + 3_600),
    ]);
    return walletTx(sc, nonce, sc.dex.routerAddress, data, BUY_VALUE);
}

/** A transaction of the wallet that buys nothing (an approve of another token). */
async function otherTx(sc: Scenario, nonce: number, tag: string): Promise<string> {
    return walletTx(sc, nonce, labelAddress(`char-intent.${tag}`), ERC20.encodeFunctionData('approve', [sc.wallet.address, 1n]));
}

/** The token's Transfer(pair -> wallet, amount) log of a mined buy. */
function boughtLog(sc: Scenario<'v2'>, hash: string, amount: bigint): { address: string; topics: string[]; data: string; transactionHash: string } {
    return {
        address: sc.token,
        topics: [TRANSFER_TOPIC, ethers.zeroPadValue(sc.pair, 32), ethers.zeroPadValue(sc.wallet.address, 32)],
        data: AbiCoder.defaultAbiCoder().encode(['uint256'], [amount]),
        transactionHash: hash,
    };
}

function unseen(tag: string): string {
    return ethers.id(`characterization.decideIntent.${tag}`);
}

function nextNonce(sc: Scenario): number {
    return sc.node.minedCount(sc.wallet.address);
}

/** The boot pass, one second after the test's last block (past ethers' 250 ms request cache: a boot reads a fresh node). */
async function bootPass(sc: Scenario): Promise<void> {
    await stepFor(1_000, 100);
    await stepUntil(sc.graph.bot.reconcileBuyIntents([sc.ctx]), { maxSteps: 20_000 });
}

/** One 12 s ETH slot of the per-block re-check, with an empty block mined at its start. */
async function nextBlock(sc: Scenario): Promise<void> {
    sc.node.mine({ include: [] });
    await stepFor(12_000, 100);
}

/** decideIntent called as the boot pass calls it, for the decision it returns. */
async function decide(sc: Scenario, id: number): Promise<unknown> {
    await stepFor(1_000, 100);
    const row = must(sc.graph.dbModule.getBuyIntent.get(id), 'sc.graph.dbModule.getBuyIntent.get(id)');
    return stepUntil(sc.graph.bot.decideIntent(sc.ctx, row, false), { maxSteps: 20_000 });
}

function alertsSince(from: number, text: string): string[] {
    return recordedAlerts()
        .slice(from)
        .map((a) => a.message)
        .filter((m) => m.includes(text));
}

describe('decideIntent characterization (src/execution/intents.ts 35-220)', () => {
    it(
        'pins 37:4 (true arm) and the 54 catch: a claimed intent (nothing signed) is resolved not-landed (never signed); an intent whose signed hashes cannot be parsed is left open and escalated',
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            const claimed = seedIntent(sc, []);
            const broken = seedIntent(sc, []);
            sc.graph.db.prepare("UPDATE buy_intents SET signed_hashes = '{}', state = 'signed', nonce = 0 WHERE id = ?").run(broken);
            const fromLog = recordedLogs().length;
            await bootPass(sc);
            expect(intent(sc, claimed)).toMatchObject({
                state: 'not-landed',
                resolution_reason: 'never-signed: the process ended before the buy signed anything',
            });
            expect(opEntries('buy.intent.never-signed', fromLog)).toEqual([expect.objectContaining({ intentId: claimed })]);
            expect(intent(sc, broken).state).toBe('signed');
            expect(opEntries('buy.intent.unreadable', fromLog)).toEqual([expect.objectContaining({ intentId: broken })]);
            expect(buyRows(sc)).toEqual([]);
        },
    );

    it(
        'pins 67:12 (true arm), 68:16 (true arm) and 70:20 (false arm): an own hash with no receipt is passed over; the mined buy (status 1) is recorded as the landed buy from chain truth',
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            const n = nextNonce(sc);
            const buy = await buyTx(sc, n);
            const block = sc.node.mine({ include: [buy], logs: [boughtLog(sc, buy, 123n)] });
            const id = seedIntent(sc, [
                { hash: unseen('first'), nonce: n, deadlineTs: Math.floor(Date.now() / 1000) + 60 },
                { hash: buy, nonce: n, deadlineTs: Math.floor(Date.now() / 1000) + 60 },
            ]);
            await bootPass(sc);
            const rows = buyRows(sc);
            expect(rows).toEqual([expect.objectContaining({ tx_hash: buy, status: 'pending' })]);
            expect(intent(sc, id)).toMatchObject({ state: 'landed', trade_id: must(rows[0], 'rows[0]').id });
            expect(sc.graph.db.prepare('SELECT block FROM trades WHERE id = ?').get(must(rows[0], 'rows[0]').id)).toEqual({ block });
        },
    );

    it('pins 68:16 (false arm): an own hash mined with status 0 resolves the intent reverted, with one alert', { timeout: 120_000 }, async () => {
        const sc = await world();
        const n = nextNonce(sc);
        sc.node.setRead(sc.dex.routerAddress, 'swapExactETHForTokens(uint256,address[],address,uint256)', REVERT_EMPTY);
        const buy = await buyTx(sc, n);
        const block = sc.node.mine({ include: [buy] });
        expect(sc.node.succeeded(buy)).toBe(false);
        const id = seedIntent(sc, [{ hash: buy, nonce: n, deadlineTs: Math.floor(Date.now() / 1000) + 60 }]);
        const fromLog = recordedLogs().length;
        const fromAlert = recordedAlerts().length;
        await bootPass(sc);
        expect(intent(sc, id)).toMatchObject({ state: 'reverted', resolution_reason: `reverted: ${buy}` });
        expect(opEntries('buy.intent.reverted', fromLog)).toEqual([expect.objectContaining({ intentId: id, hash: buy, block })]);
        expect(alertsSince(fromAlert, '[BUY REVERTED]')).toHaveLength(1);
        expect(buyRows(sc)).toEqual([]);
    });

    it(
        'pins 106:16 (both arms) and 127:16 (both arms): a takeover hash with no receipt is passed over and the mined one preempts the intent; a cancel hash with no receipt is passed over and the mined cancel resolves another intent not-landed (cancelled)',
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            const n = nextNonce(sc);
            const take = await otherTx(sc, n, 'antirug-taker');
            const cancel = await walletTx(sc, n + 1, sc.wallet.address, '0x');
            const block = sc.node.mine({ include: [take, cancel] });
            const deadlineTs = Math.floor(Date.now() / 1000) + 60;
            const taken = seedIntent(sc, [
                { hash: unseen('own-taken'), nonce: n, deadlineTs },
                { hash: unseen('takeover-1'), nonce: n, takeover: { by: 'antirug.sell' } },
                { hash: take, nonce: n, takeover: { by: 'antirug.sell' } },
            ]);
            const cancelled = seedIntent(sc, [
                { hash: unseen('own-cancelled'), nonce: n + 1, deadlineTs },
                { hash: unseen('cancel-1'), nonce: n + 1, cancel: true },
                { hash: cancel, nonce: n + 1, cancel: true },
            ]);
            const fromLog = recordedLogs().length;
            await bootPass(sc);
            expect(intent(sc, taken)).toMatchObject({ state: 'not-landed', resolution_reason: `preempted-by-antirug: ${take}` });
            expect(opEntries('buy.intent.preempted-by-antirug', fromLog)).toEqual([
                expect.objectContaining({ intentId: taken, nonce: n, takeoverHash: take, takenBy: 'antirug.sell', block }),
            ]);
            expect(intent(sc, cancelled)).toMatchObject({ state: 'not-landed', resolution_reason: `cancelled: ${cancel}` });
            expect(opEntries('buy.intent.cancelled', fromLog)).toEqual([
                expect.objectContaining({ intentId: cancelled, nonce: n + 1, cancelHash: cancel, block }),
            ]);
            expect(buyRows(sc)).toEqual([]);
        },
    );

    it(
        'pins 140:12 (true arm), 142:16 (true arm), 143:40 (true arm), 144:69 (left operand), 135:12 (true arm), 70:20 (true arm, both operands) and 79:42 (left operand): a used nonce whose buy receipt is not visible yet, with the token held, is recorded held; the per-block re-check keeps it open while the receipt is still hidden, then confirms it landed with the received amount',
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            const n = nextNonce(sc);
            const buy = await buyTx(sc, n);
            sc.node.mine({ include: [buy], logs: [boughtLog(sc, buy, 456n)] });
            const hidden = sc.node.hideReceipt(buy, 1);
            const id = seedIntent(sc, [{ hash: buy, nonce: n, deadlineTs: Math.floor(Date.now() / 1000) + 60 }]);
            const fromLog = recordedLogs().length;
            await bootPass(sc);
            expect(hidden.hidden).toBe(1);
            const rows = buyRows(sc);
            expect(rows).toEqual([expect.objectContaining({ tx_hash: buy })]);
            expect(intent(sc, id)).toMatchObject({ state: 'held-receipt-pending', trade_id: must(rows[0], 'rows[0]').id });
            expect(opEntries('buy.intent.held-receipt-pending', fromLog)).toHaveLength(1);
            // The first re-check still finds no receipt: the intent stays held (no resolution).
            const again = sc.node.hideReceipt(buy, 1);
            sc.graph.bot.startBuyIntentWatchers();
            sc.node.mine({ include: [] });
            await stepUntilTrue(() => again.hidden === 1, { what: 'the first re-check reading the hidden receipt', stepMs: 100, maxSteps: 200 });
            await stepFor(1_000, 100);
            expect(intent(sc, id).state).toBe('held-receipt-pending');
            expect(opEntries('buy.intent.receipt-confirmed', fromLog)).toEqual([]);
            // The next one sees the receipt: landed, the position already tracked.
            sc.node.mine({ include: [] });
            await stepUntilTrue(() => intent(sc, id).state === 'landed', { what: 'the re-check confirming the receipt', stepMs: 100, maxSteps: 200 });
            expect(intent(sc, id)).toMatchObject({ state: 'landed', trade_id: must(rows[0], 'rows[0]').id });
            expect(opEntries('buy.intent.receipt-confirmed', fromLog)).toEqual([
                expect.objectContaining({ intentId: id, tradeId: must(rows[0], 'rows[0]').id, hash: buy, received: '456' }),
            ]);
            expect(buyRows(sc)).toHaveLength(1);
        },
    );

    it(
        "pins 79:42 (right operand): a held intent's receipt with no Transfer of the token to the wallet is confirmed with no received amount",
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            const n = nextNonce(sc);
            const buy = await buyTx(sc, n);
            sc.node.mine({ include: [buy] });
            sc.node.hideReceipt(buy, 1);
            const id = seedIntent(sc, [{ hash: buy, nonce: n, deadlineTs: Math.floor(Date.now() / 1000) + 60 }]);
            const fromLog = recordedLogs().length;
            await bootPass(sc);
            expect(intent(sc, id).state).toBe('held-receipt-pending');
            sc.graph.bot.startBuyIntentWatchers();
            sc.node.mine({ include: [] });
            await stepUntilTrue(() => intent(sc, id).state === 'landed', { what: 'the re-check confirming the receipt', stepMs: 100, maxSteps: 200 });
            expect(opEntries('buy.intent.receipt-confirmed', fromLog)).toEqual([expect.objectContaining({ intentId: id, hash: buy, received: null })]);
        },
    );

    it(
        'pins 150:12 (true arm) and 150:68: the nonce-identity scan finds a transaction that is none of the intent hashes and the token is not held: landed-not-ours, with one alert',
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            const n = nextNonce(sc);
            const createdBlock = sc.node.head;
            const foreign = await otherTx(sc, n, 'foreign');
            sc.node.mine({ include: [foreign] });
            const id = seedIntent(sc, [{ hash: unseen('own'), nonce: n, deadlineTs: Math.floor(Date.now() / 1000) + 60 }], createdBlock);
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            await bootPass(sc);
            expect(intent(sc, id)).toMatchObject({ state: 'landed-not-ours', resolution_reason: `landed-not-ours: ${foreign}` });
            expect(opEntries('buy.intent.landed-not-ours', fromLog)).toEqual([expect.objectContaining({ intentId: id, nonce: n, foreignHash: foreign })]);
            expect(alertsSince(fromAlert, '[BUY NONCE USED]')).toHaveLength(1);
        },
    );

    it(
        'pins 150:12 (false arm, second operand false), 165:48 (both operands), 167:12 (both arms) and 175:30 (true arm): our own hash used the nonce but its receipt is not visible and the token is not held: open at the boot pass, re-checked each block, and the by-hand alert once 2 x depth blocks passed',
        { timeout: 180_000 },
        async () => {
            const sc = await world();
            const n = nextNonce(sc);
            const createdBlock = sc.node.head;
            const own = await otherTx(sc, n, 'own-no-buy');
            sc.node.mine({ include: [own] });
            sc.node.hideReceipt(own, 1_000);
            const id = seedIntent(sc, [{ hash: own, nonce: n, deadlineTs: Math.floor(Date.now() / 1000) + 60 }], createdBlock);
            expect(await decide(sc, id)).toEqual({ kind: 'open', why: 'nonce used by our hash without a receipt' });
            const fromAlert = recordedAlerts().length;
            await bootPass(sc);
            sc.graph.bot.startBuyIntentWatchers();
            const depth = sc.ctx.chain.confirmDepth;
            for (let i = 0; i < 2 * depth + 2; i++) await nextBlock(sc);
            const unresolved = alertsSince(fromAlert, '[BUY UNRESOLVED]');
            expect(unresolved).toHaveLength(1);
            expect(unresolved[0]).toContain(`the buy's nonce ${n} is used but no receipt of its hashes is visible`);
            expect(intent(sc, id).state).toBe('signed');
            expect(buyRows(sc)).toEqual([]);
        },
    );

    it(
        'pins 150:12 (false arm, first operand false) and 175:30 (false arm): a used nonce whose scan has not reached the transaction yet (64 blocks per check) stays open: transaction not identified yet',
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            const n = nextNonce(sc);
            const createdBlock = sc.node.head;
            for (let i = 0; i < 70; i++) sc.node.mine({ include: [] });
            const foreign = await otherTx(sc, n, 'far-foreign');
            sc.node.mine({ include: [foreign] });
            const id = seedIntent(sc, [{ hash: unseen('own'), nonce: n, deadlineTs: Math.floor(Date.now() / 1000) + 60 }], createdBlock);
            expect(await decide(sc, id)).toEqual({ kind: 'open', why: 'nonce used, transaction not identified yet' });
            expect(intent(sc, id).state).toBe('signed');
        },
    );

    it(
        'pins 178:28, 179:35, 179:59, 179:83, 180:12 (both arms, both operands) and 210:214 (both arms): with the nonce unused, a block window or a time window that passed resolves the intent not-landed; an open one leaves it open with the may-still-land alert naming the block or the time',
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            const n = nextNonce(sc);
            sc.node.mine({ include: [] });
            const head = sc.node.head;
            const now = Math.floor(Date.now() / 1000);
            const blockPassed = seedIntent(sc, [{ hash: unseen('block-passed'), nonce: n, lastTargetBlock: head - 1 }]);
            const blockOpen = seedIntent(sc, [{ hash: unseen('block-open'), nonce: n, lastTargetBlock: head + 5 }]);
            const timePassed = seedIntent(sc, [{ hash: unseen('time-passed'), nonce: n, deadlineTs: now - 3_600 }]);
            const timeOpen = seedIntent(sc, [{ hash: unseen('time-open'), nonce: n, deadlineTs: now + 3_600 }]);
            expect(intent(sc, timeOpen)).toMatchObject({ valid_until_block: null, valid_until_ts: now + 3_600 });
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            await bootPass(sc);
            expect(intent(sc, blockPassed)).toMatchObject({ state: 'not-landed', resolution_reason: 'window-passed' });
            expect(intent(sc, timePassed)).toMatchObject({ state: 'not-landed', resolution_reason: 'window-passed' });
            expect(opEntries('buy.intent.not-landed', fromLog).map((e) => e.intentId)).toEqual([blockPassed, timePassed]);
            expect(intent(sc, blockOpen).state).toBe('signed');
            expect(intent(sc, timeOpen).state).toBe('signed');
            expect(opEntries('buy.intent.may-still-land', fromLog).map((e) => e.intentId)).toEqual([blockOpen, timeOpen]);
            const mayLand = alertsSince(fromAlert, '[BUY MAY STILL LAND]');
            expect(mayLand).toHaveLength(2);
            expect(mayLand[0]).toContain(`its window ends at block ${head + 5}`);
            expect(mayLand[1]).toContain(`its window ends at time ${now + 3_600}`);
        },
    );

    it('pins the 213 catch: a receipt read that fails leaves the intent open (inconclusive), re-checked at the next block', { timeout: 120_000 }, async () => {
        const sc = await world();
        const n = nextNonce(sc);
        const id = seedIntent(sc, [{ hash: unseen('own'), nonce: n, deadlineTs: Math.floor(Date.now() / 1000) + 60 }]);
        sc.node.failNext('eth_getTransactionReceipt');
        const fromLog = recordedLogs().length;
        await bootPass(sc);
        expect(opEntries('buy.intent.inconclusive', fromLog)).toEqual([expect.objectContaining({ intentId: id })]);
        expect(intent(sc, id).state).toBe('signed');
    });
});
