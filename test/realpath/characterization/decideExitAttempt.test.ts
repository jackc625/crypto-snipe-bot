// test/realpath/characterization/decideExitAttempt.test.ts
// Phase 27 plan 27-24 Task 3 (STRUCT-06, AC-16): characterization pins for decideExitAttempt
// (src/exit/attempts.ts 90-250), written before its break-up (27-31). Each test runs the real boot pass
// (exitEngine.reconcileExitAttempts, which calls decideExitAttempt for every unresolved exit attempt) or, where
// named, the per-block re-check it starts (watchExitAttempt), on the real-path harness, and asserts what today's
// code decides: the attempt row's state and outcome, the sale rows written, the alerts and the log ops.
//
// Branch lines pinned here (ids of src/exit/attempts.ts at the 27-23 measurement): 113:8 (its implicit else),
// 130:12, 132:12, 142:12, 161:8, 227:12 (its implicit else), 242:64; and, so the pin set stays this one file,
// every other arm and nested function of the span the rest of the suite reached (108-111 the hash filters, 124,
// 125, 132's operands, 136:76, 147, 150's false arm, 168, 171, 174, 185, 187, 192, 194, 209, 214, 216, 224, 229,
// 231, 234, 235, 237, 242:64's other arm). Not pinned: 213:56 (approved not reachable, U-list), 136:99 and 150:8
// (not-reachable candidates for the operator: the bot never writes a takeover hash without `by` nor an attempt
// row without a nonce; see the 27-24 notes).
//
// The world: a real ETH V2 position bought and armed by the running bot (heldPosition), its exit poll stopped so
// only the test acts. The exit attempt rows are written as the bot's ExitAttemptRecorder writes them (the same
// columns and signed_hashes shape) for the state an earlier run left behind: the boot pass is what reads them.
// The transactions they name are real signed transactions of the bot's wallet (a sell of the position through
// the router, a 0-value self transfer as the bloXroute nonce cancel sends, another token's approve as an
// anti-rug taker's transaction), mined on the FakeNode; a hash the node never saw has no receipt.
//
// 113:8's implicit else (the resolution finds the row already resolved and writes nothing) is reached by two
// decisions of one attempt at once, a direct call of the exported decideExitAttempt as the boot pass and a
// per-block re-check each make it; the bot's own callers decide one attempt at a time (noted for the operator).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { AbiCoder, Interface, ethers } from 'ethers';
import { REVERT_EMPTY, labelAddress } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, stepUntil, type Scenario } from '../harness/world.ts';
import { heldPosition, type HeldPosition } from '../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { buyRow, opEntries } from '../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

const ROUTER = new Interface([
    'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
]);
const ERC20 = new Interface(['function approve(address spender, uint256 amount) returns (bool)']);
const TRANSFER_TOPIC = ethers.id('Transfer(address,address,uint256)');

interface AttemptHash {
    hash: string;
    nonce: number;
    lastTargetBlock?: number;
    deadlineTs?: number;
    takeover?: { by: string };
    contested?: true;
    cancel?: true;
}

interface AttemptRow {
    state: string;
    outcome_json: string | null;
    resolved_at: number | null;
}

/** A real ETH V2 position, bought and armed; its exit poll stopped so only the test acts. */
async function held(): Promise<{ sc: Scenario<'v2'>; pos: HeldPosition }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
    const pos = await heldPosition(sc);
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    return { sc, pos };
}

/** An exit attempt row as ExitAttemptRecorder writes it (state 'signed' unless given), for the boot pass to read. */
function seedAttempt(
    sc: Scenario,
    p: { tradeId: number; nonce: number; hashes: AttemptHash[]; kind?: string; createdBlock?: number; amountRaw?: bigint; state?: string },
): number {
    const resolved = p.state !== undefined && p.state !== 'signed';
    return Number(
        sc.graph.db
            .prepare(
                `INSERT INTO exit_attempts (trade_id, intent_id, kind, tier_target, amount_raw, nonce, signed_hashes, state, created_block, created_at, resolved_at, outcome_json)
                 VALUES (?, NULL, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
                p.tradeId,
                p.kind ?? 'full',
                (p.amountRaw ?? 1n).toString(),
                p.nonce,
                JSON.stringify(p.hashes),
                p.state ?? 'signed',
                p.createdBlock ?? sc.node.head,
                Math.floor(Date.now() / 1000),
                resolved ? Math.floor(Date.now() / 1000) : null,
                resolved ? '{}' : null,
            ).lastInsertRowid,
    );
}

function attempt(sc: Scenario, id: number): AttemptRow & { outcome: Record<string, unknown> | null } {
    const r = sc.graph.db.prepare('SELECT state, outcome_json, resolved_at FROM exit_attempts WHERE id = ?').get(id) as AttemptRow;
    return { ...r, outcome: r.outcome_json === null ? null : (JSON.parse(r.outcome_json) as Record<string, unknown>) };
}

/**
 * A transaction of the bot's wallet, signed here and broadcast through the bot's own RPC provider (so the node
 * counts it as the wallet's, and the sell path's balance answer counts a mined sell of the position); returns its hash.
 */
async function walletTx(sc: Scenario, nonce: number, to: string, data: string): Promise<string> {
    const raw = await sc.wallet.signTransaction({
        type: 2,
        chainId: sc.node.chainId,
        nonce,
        to,
        data,
        value: 0n,
        gasLimit: 300_000n,
        maxFeePerGas: 200_000_000_000n,
        maxPriorityFeePerGas: 2_000_000_000n,
    });
    return (await stepUntil(sc.ctx.httpProvider.broadcastTransaction(raw))).hash;
}

/** A sell of `amount` of the position through the router (installSellPath counts it once mined). */
function sellData(sc: Scenario<'v2'>, amount: bigint): string {
    return ROUTER.encodeFunctionData('swapExactTokensForETHSupportingFeeOnTransferTokens', [
        amount,
        1n,
        [sc.token, sc.weth],
        sc.wallet.address,
        BigInt(Math.floor(Date.now() / 1000) + 3_600),
    ]);
}

/** The token's Transfer(wallet -> pair, amount) log of a mined sell of the position. */
function soldLog(sc: Scenario, hash: string, amount: bigint): { address: string; topics: string[]; data: string; transactionHash: string } {
    return {
        address: sc.token,
        topics: [TRANSFER_TOPIC, ethers.zeroPadValue(sc.wallet.address, 32), ethers.zeroPadValue(sc.pair, 32)],
        data: AbiCoder.defaultAbiCoder().encode(['uint256'], [amount]),
        transactionHash: hash,
    };
}

/** A hash the node never saw (no receipt, no transaction). */
function unseen(tag: string): string {
    return ethers.id(`characterization.decideExitAttempt.${tag}`);
}

/**
 * The boot pass, one second after the test's last block: past ethers' 250 ms request cache, so the head, the
 * wallet nonce and the balances it reads are the chain's now (a boot reads a fresh node).
 */
async function bootPass(sc: Scenario): Promise<void> {
    await stepFor(1_000, 100);
    await stepUntil(sc.graph.exitEngine.reconcileExitAttempts([sc.ctx]), { maxSteps: 20_000 });
}

function nextNonce(sc: Scenario): number {
    return sc.node.minedCount(sc.wallet.address);
}

function sellRows(sc: Scenario): Array<{ action: string; tx_hash: string }> {
    return sc.graph.db.prepare("SELECT action, tx_hash FROM trades WHERE action != 'buy' ORDER BY id").all() as Array<{ action: string; tx_hash: string }>;
}

describe('decideExitAttempt characterization (src/exit/attempts.ts 90-250)', () => {
    it(
        'pins 125:16 (true arm): an own hash with a status-1 receipt is recorded as the sale from chain truth (a whole-balance sell closes the position)',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const n = nextNonce(sc);
            const sale = await walletTx(sc, n, sc.dex.routerAddress, sellData(sc, pos.bought));
            sc.node.mine({ include: [sale] });
            const id = seedAttempt(sc, { tradeId: pos.tradeId, nonce: n, amountRaw: pos.bought, hashes: [{ hash: sale, nonce: n, deadlineTs: 1 }] });
            await bootPass(sc);
            expect(attempt(sc, id).state).toBe('landed');
            expect(sellRows(sc)).toEqual([{ action: 'sell', tx_hash: sale }]);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );

    it(
        'pins 125:16 (false arm) and 113:8 (both arms): an own hash that reverted resolves the attempt reverted; a second decision at the same time finds it resolved and writes and logs nothing',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const n = nextNonce(sc);
            sc.node.setRead(
                sc.dex.routerAddress,
                'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)',
                REVERT_EMPTY,
            );
            const sale = await walletTx(sc, n, sc.dex.routerAddress, sellData(sc, pos.bought));
            const block = sc.node.mine({ include: [sale] });
            expect(sc.node.succeeded(sale)).toBe(false);
            const id = seedAttempt(sc, { tradeId: pos.tradeId, nonce: n, hashes: [{ hash: sale, nonce: n, deadlineTs: 1 }] });
            const row = must(
                sc.graph.dbModule.selectUnresolvedExitAttempts().find((r) => r.id === id),
                'sc.graph.dbModule.selectUnresolvedExitAttempts().find((r) => r.id =...',
            );
            const fromLog = recordedLogs().length;
            const both = await stepUntil(
                Promise.all([sc.graph.exitEngine.decideExitAttempt(sc.ctx, row), sc.graph.exitEngine.decideExitAttempt(sc.ctx, row)]),
                { maxSteps: 20_000 },
            );
            expect(both).toEqual([
                { kind: 'resolved', state: 'reverted' },
                { kind: 'resolved', state: 'reverted' },
            ]);
            expect(attempt(sc, id)).toMatchObject({ state: 'reverted', outcome: { hash: sale, block } });
            expect(opEntries('exit.attempt.resolved', fromLog)).toHaveLength(1);
            expect(sellRows(sc)).toEqual([]);
            expect(buyRow(sc)?.status).toBe('pending');
        },
    );

    it(
        'pins 130:12 and 132:12 (true arms): a takeover hash with no receipt is passed over; the next one, mined and selling the token out of the wallet (an upgraded exit taking its own stuck sell over), is recorded as the sale',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const n = nextNonce(sc);
            const take = await walletTx(sc, n, sc.dex.routerAddress, sellData(sc, pos.bought));
            sc.node.mine({ include: [take], logs: [soldLog(sc, take, pos.bought)] });
            const id = seedAttempt(sc, {
                tradeId: pos.tradeId,
                nonce: n,
                amountRaw: pos.bought,
                hashes: [
                    { hash: unseen('own'), nonce: n, lastTargetBlock: sc.node.head + 2 },
                    { hash: unseen('takeover-1'), nonce: n, takeover: { by: 'antirug.sell' } },
                    { hash: take, nonce: n, takeover: { by: 'antirug.sell' } },
                ],
            });
            await bootPass(sc);
            expect(attempt(sc, id).state).toBe('landed');
            expect(sellRows(sc)).toEqual([{ action: 'sell', tx_hash: take }]);
        },
    );

    it(
        "pins 132:12's other arms and 136:76: a mined takeover that did not sell this token, or that reverted, preempts the attempt (nothing of it executed)",
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const n = nextNonce(sc);
            const other = labelAddress('char-decide.other-token');
            const approve = await walletTx(sc, n, other, ERC20.encodeFunctionData('approve', [sc.dex.routerAddress, 1n]));
            sc.node.setRead(
                sc.dex.routerAddress,
                'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)',
                REVERT_EMPTY,
            );
            const reverted = await walletTx(sc, n + 1, sc.dex.routerAddress, sellData(sc, pos.bought));
            const b1 = sc.node.mine({ include: [approve, reverted] });
            expect(sc.node.succeeded(approve)).toBe(true);
            expect(sc.node.succeeded(reverted)).toBe(false);
            const a = seedAttempt(sc, {
                tradeId: pos.tradeId,
                nonce: n,
                hashes: [
                    { hash: unseen('own-a'), nonce: n, lastTargetBlock: b1 },
                    { hash: approve, nonce: n, takeover: { by: 'antirug.sell' } },
                ],
            });
            const b = seedAttempt(sc, {
                tradeId: pos.tradeId,
                nonce: n + 1,
                hashes: [
                    { hash: unseen('own-b'), nonce: n + 1, lastTargetBlock: b1 },
                    { hash: reverted, nonce: n + 1, takeover: { by: 'antirug.approve' } },
                ],
            });
            await bootPass(sc);
            expect(attempt(sc, a)).toMatchObject({
                state: 'preempted-by-antirug',
                outcome: { takeoverHash: approve, takenBy: 'antirug.sell', nonce: n, block: b1 },
            });
            expect(attempt(sc, b)).toMatchObject({
                state: 'preempted-by-antirug',
                outcome: { takeoverHash: reverted, takenBy: 'antirug.approve', nonce: n + 1, block: b1 },
            });
            expect(sellRows(sc)).toEqual([]);
        },
    );

    it(
        'pins 142:12 (true arm): a nonce-cancel hash with no receipt is passed over; the mined cancel resolves the attempt not-landed (cancelled)',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const n = nextNonce(sc);
            const cancel = await walletTx(sc, n, sc.wallet.address, '0x');
            const block = sc.node.mine({ include: [cancel] });
            const id = seedAttempt(sc, {
                tradeId: pos.tradeId,
                nonce: n,
                hashes: [
                    { hash: unseen('own'), nonce: n, deadlineTs: 1 },
                    { hash: unseen('cancel-1'), nonce: n, cancel: true },
                    { hash: cancel, nonce: n, cancel: true },
                ],
            });
            await bootPass(sc);
            expect(attempt(sc, id)).toMatchObject({ state: 'not-landed', outcome: { reason: 'cancelled', cancelHash: cancel, nonce: n, block } });
        },
    );

    it(
        'pins 147:12 (both arms): a contested hash with no receipt is passed over; the mined one (the stuck transaction this taker raced) resolves the attempt not-landed (lost race)',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const n = nextNonce(sc);
            const stuck = await walletTx(sc, n, sc.wallet.address, '0x');
            sc.node.mine({ include: [stuck] });
            const id = seedAttempt(sc, {
                tradeId: pos.tradeId,
                nonce: n,
                hashes: [
                    { hash: unseen('contested-1'), nonce: n, contested: true },
                    { hash: stuck, nonce: n, contested: true },
                    { hash: unseen('own'), nonce: n, deadlineTs: 1 },
                ],
            });
            await bootPass(sc);
            expect(attempt(sc, id)).toMatchObject({ state: 'not-landed', outcome: { reason: 'lost-race', minedHash: stuck, nonce: n } });
        },
    );

    it(
        'pins 174:20 (both operands) and 194:16 (true arm): a used nonce that another attempt recorded as landed resolves the attempt not-landed (used by that attempt)',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const n = nextNonce(sc);
            const used = await walletTx(sc, n, sc.wallet.address, '0x');
            sc.node.mine({ include: [used] });
            const elsewhere = seedAttempt(sc, {
                tradeId: pos.tradeId,
                nonce: n + 5,
                state: 'landed',
                hashes: [{ hash: unseen('elsewhere'), nonce: n + 5, deadlineTs: 1 }],
            });
            const landed = seedAttempt(sc, { tradeId: pos.tradeId, nonce: n, state: 'landed', hashes: [{ hash: used, nonce: n, deadlineTs: 1 }] });
            const id = seedAttempt(sc, { tradeId: pos.tradeId, nonce: n, hashes: [{ hash: unseen('own'), nonce: n, deadlineTs: 1 }] });
            await bootPass(sc);
            expect(elsewhere).toBeLessThan(landed);
            expect(attempt(sc, id)).toMatchObject({ state: 'not-landed', outcome: { reason: 'nonce-used-by-attempt', attemptId: landed, nonce: n } });
        },
    );

    it(
        "pins 185:24 (both operands), 187:24 and 192:20 (both arms): another attempt's hash at this nonce with a receipt (skipping its hashes at other nonces and the ones this attempt shares) resolves the attempt not-landed (used by that attempt)",
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const n = nextNonce(sc);
            const theirs = await walletTx(sc, n, sc.wallet.address, '0x');
            sc.node.mine({ include: [theirs] });
            const shared = unseen('shared');
            const quiet = seedAttempt(sc, {
                tradeId: pos.tradeId,
                nonce: n,
                state: 'not-landed',
                hashes: [{ hash: unseen('quiet'), nonce: n, deadlineTs: 1 }],
            });
            const other = seedAttempt(sc, {
                tradeId: pos.tradeId,
                nonce: n,
                state: 'not-landed',
                hashes: [
                    { hash: unseen('other-nonce'), nonce: n + 3, deadlineTs: 1 },
                    { hash: shared, nonce: n, deadlineTs: 1 },
                    { hash: theirs, nonce: n, deadlineTs: 1 },
                ],
            });
            const id = seedAttempt(sc, { tradeId: pos.tradeId, nonce: n, hashes: [{ hash: shared, nonce: n, deadlineTs: 1 }] });
            await bootPass(sc);
            expect(quiet).toBeLessThan(other);
            expect(attempt(sc, id)).toMatchObject({
                state: 'not-landed',
                outcome: { reason: 'nonce-used-by-attempt', attemptId: other, hash: theirs, nonce: n },
            });
        },
    );

    it(
        "pins 209:12 (true arm): the nonce-identity scan finds a transaction that is none of the attempt's hashes: not-landed (used by another transaction)",
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const n = nextNonce(sc);
            const createdBlock = sc.node.head;
            const foreign = await walletTx(sc, n, sc.wallet.address, '0x');
            sc.node.mine({ include: [foreign] });
            const id = seedAttempt(sc, { tradeId: pos.tradeId, nonce: n, createdBlock, hashes: [{ hash: unseen('own'), nonce: n, deadlineTs: 1 }] });
            await bootPass(sc);
            expect(attempt(sc, id)).toMatchObject({
                state: 'not-landed',
                outcome: { reason: 'nonce-used-by-other', hash: foreign, nonce: n, head: sc.node.head },
            });
        },
    );

    it(
        'pins 209:12 (false arm), 214:42 (both arms), 216:16 (both arms) and 224:39 (true arm): our own hash used the nonce but its receipt is not visible: open at the boot pass, re-checked each block, and the by-hand alert once 2 x depth blocks passed',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const n = nextNonce(sc);
            const own = await walletTx(sc, n, sc.dex.routerAddress, sellData(sc, pos.bought));
            const createdBlock = sc.node.head;
            sc.node.mine({ include: [own] });
            sc.node.hideReceipt(own, 1_000);
            const id = seedAttempt(sc, { tradeId: pos.tradeId, nonce: n, createdBlock, hashes: [{ hash: own, nonce: n, deadlineTs: 1 }] });
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            await bootPass(sc);
            expect(opEntries('exit.attempt.open', fromLog).map((e) => e.why)).toEqual(['nonce used by our hash, no receipt visible yet']);
            const depth = sc.ctx.chain.confirmDepth;
            for (let i = 0; i < 2 * depth + 1; i++) {
                sc.node.mine({ include: [] });
                await stepFor(12_000, 100);
            }
            const unresolved = recordedAlerts()
                .slice(fromAlert)
                .filter((a) => a.message.includes('[EXIT UNRESOLVED]'));
            expect(unresolved).toHaveLength(1);
            expect(must(unresolved[0], 'unresolved[0]').message).toContain(`exit attempt ${id}'s nonce ${n} is used but no receipt of its hashes is visible`);
            expect(attempt(sc, id).state).toBe('signed');
            expect(sellRows(sc)).toEqual([]);
        },
    );

    it(
        'pins 224:39 (false arm): a used nonce whose scan has not reached the transaction yet (64 blocks per re-check) stays open: transaction not identified yet',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const n = nextNonce(sc);
            const createdBlock = sc.node.head;
            for (let i = 0; i < 70; i++) sc.node.mine({ include: [] });
            const foreign = await walletTx(sc, n, sc.wallet.address, '0x');
            sc.node.mine({ include: [foreign] });
            const id = seedAttempt(sc, { tradeId: pos.tradeId, nonce: n, createdBlock, hashes: [{ hash: unseen('own'), nonce: n, deadlineTs: 1 }] });
            const fromLog = recordedLogs().length;
            await bootPass(sc);
            expect(opEntries('exit.attempt.open', fromLog).map((e) => e.why)).toEqual(['nonce used, transaction not identified yet']);
            expect(attempt(sc, id).state).toBe('signed');
        },
    );

    it(
        'pins 237:16 (true arm): an unused own nonce whose bundle can still land (its last target block not passed) keeps the attempt open: window open',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const n = nextNonce(sc);
            const id = seedAttempt(sc, { tradeId: pos.tradeId, nonce: n, hashes: [{ hash: unseen('own'), nonce: n, lastTargetBlock: sc.node.head + 2 }] });
            const fromLog = recordedLogs().length;
            await bootPass(sc);
            expect(opEntries('exit.attempt.open', fromLog).map((e) => e.why)).toEqual(['window open']);
            expect(attempt(sc, id).state).toBe('signed');
        },
    );

    it(
        "pins 227:12 (implicit else) and 242:64 (false arm): own hashes at two unused nonces (a step-aside's second attempt) whose windows both passed resolve the attempt not-landed, with each nonce's outcome",
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const n = nextNonce(sc);
            sc.node.mine({ include: [] });
            const head = sc.node.head;
            const id = seedAttempt(sc, {
                tradeId: pos.tradeId,
                nonce: n,
                hashes: [
                    { hash: unseen('own-n'), nonce: n, lastTargetBlock: head - 1 },
                    { hash: unseen('own-n1'), nonce: n + 1, deadlineTs: Math.floor(Date.now() / 1000) - 3_600 },
                ],
            });
            await bootPass(sc);
            expect(attempt(sc, id)).toMatchObject({
                state: 'not-landed',
                outcome: {
                    reason: 'window-passed',
                    head,
                    perNonce: [
                        { reason: 'window-passed', head },
                        { reason: 'window-passed', head },
                    ],
                },
            });
        },
    );

    it(
        'pins 161:8 (true arm): an attempt whose only hash is a takeover (its own record was not written) is checked at the row nonce: unused, no own window, so it stays open',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const n = nextNonce(sc);
            const id = seedAttempt(sc, { tradeId: pos.tradeId, nonce: n, hashes: [{ hash: unseen('takeover'), nonce: n, takeover: { by: 'antirug.sell' } }] });
            const fromLog = recordedLogs().length;
            await bootPass(sc);
            expect(opEntries('exit.attempt.open', fromLog).map((e) => e.why)).toEqual(['window open']);
            expect(attempt(sc, id).state).toBe('signed');
        },
    );

    it(
        "28-52: two attempts open after the boot check, one of them resolving: the other's nonce scan goes on where it stopped, reading no block twice",
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const n = nextNonce(sc);
            const createdBlock = sc.node.head;
            for (let i = 0; i < 70; i++) sc.node.mine({ include: [] });
            const foreign = await walletTx(sc, n, sc.wallet.address, '0x');
            sc.node.mine({ include: [foreign] });
            const scanning = seedAttempt(sc, { tradeId: pos.tradeId, nonce: n, createdBlock, hashes: [{ hash: unseen('own'), nonce: n, deadlineTs: 1 }] });
            // The second attempt's only nonce is unused and its bundle can land in the next block only.
            const window = seedAttempt(sc, {
                tradeId: pos.tradeId,
                nonce: n + 1,
                hashes: [{ hash: unseen('bundle'), nonce: n + 1, lastTargetBlock: sc.node.head }],
            });
            const fromCall = sc.node.callLog.length;
            await bootPass(sc);
            expect(attempt(sc, scanning).state).toBe('signed');
            expect(attempt(sc, window).state).toBe('signed');
            sc.node.mine({ include: [] });
            await stepFor(13_000, 100);
            expect(attempt(sc, window)).toMatchObject({ state: 'not-landed', outcome: { reason: 'window-passed' } });
            expect(attempt(sc, scanning)).toMatchObject({ state: 'not-landed', outcome: { reason: 'nonce-used-by-other', hash: foreign, nonce: n } });
            const scanned = sc.node.callLog
                .slice(fromCall)
                .filter((c) => c.method === 'eth_getBlockByNumber' && Array.isArray(c.params) && c.params[1] === true)
                .map((c) => Number((c.params as [string])[0]));
            expect(scanned).toContain(createdBlock);
            expect(new Set(scanned).size).toBe(scanned.length);
        },
    );

    it(
        '28-52: an unresolved attempt of a chain that is not enabled at this start is left open and named in the log; the enabled chain is still decided',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            const n = nextNonce(sc);
            // A position the bot bought on BSC before that chain was taken out of ENABLED_CHAINS.
            const bscTrade = Number(
                sc.graph.db
                    .prepare(
                        "INSERT INTO trades (token, chain, action, tx_hash, timestamp, amount_in, status, pool_type, dex_name) VALUES (?, 'bsc', 'buy', ?, ?, '1', 'pending', 'v2', 'pancakeswap-v2')",
                    )
                    .run(labelAddress('char-decide.bsc-token').toLowerCase(), unseen('bsc-buy'), Math.floor(Date.now() / 1000)).lastInsertRowid,
            );
            const other = seedAttempt(sc, { tradeId: bscTrade, nonce: n, hashes: [{ hash: unseen('bsc-sell'), nonce: n, deadlineTs: 1 }] });
            const mine = seedAttempt(sc, { tradeId: pos.tradeId, nonce: n, hashes: [{ hash: unseen('own'), nonce: n, lastTargetBlock: sc.node.head - 1 }] });
            const fromLog = recordedLogs().length;
            await bootPass(sc);
            expect(opEntries('exit.attempt.no-chain', fromLog)).toMatchObject([{ attemptId: other, chain: 'bsc' }]);
            expect(attempt(sc, other)).toMatchObject({ state: 'signed', resolved_at: null });
            expect(attempt(sc, mine).state).toBe('not-landed');
        },
    );
});
