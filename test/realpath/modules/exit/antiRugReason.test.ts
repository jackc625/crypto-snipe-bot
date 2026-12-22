// test/realpath/modules/exit/antiRugReason.test.ts
// Phase 28 plan 28-16 (TEST-06, D-07, D-08; AUD-TESTU-003, AUD-TESTU-012): executeFullSell and executePartialSell
// with the anti-rug reason on the real path: the fee the anti-rug sell is signed at, the anti-rug registration on
// each close or failure, and the anti-rug sell under the real wallet lock. Rewritten from
// test/unit/exitEngine/antiRugReason.test.ts, which faked ethers, the database, the exit manager, the nonce
// authority (a pass-through), the reconciliation, the receipt decoder, the tx manager, the settle helper and the
// anti-rug registry, and read the multiplier from the faked private escalation's arguments.
//
// Merged (28-PRUNE-LIST.md): the old "the reason parameter type includes 'anti-rug'" case (the typed
// executeFullSell(..., 'anti-rug', ...) calls below compile under npm run typecheck and run) and the old "Test 3b:
// gasMultiplier is threaded into the private escalation" case are the first case below, which reads the fee off
// the signed private sell.
//
// Fees: the ETH scenario node answers a 10 gwei base fee and a 1 gwei priority fee (harness/world.ts CHAIN_NODE);
// the Flashbots strategy bids the priority fee times the multiplier (none for a routine exit) and a max fee of
// twice the base fee plus that priority fee (src/submission/mev/flashbots.steps.ts).
//
// Only the harness mocks are in use (harness/setup.ts).

import { MaxUint256 } from 'ethers';
import { describe, expect, it } from 'vitest';
import { encodeResult } from '../../harness/chain.ts';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { driveChain, heldPosition, sellsSince, type HeldPosition } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { approvalsSubmitted } from '../../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, opEntries } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { graphWithNonceLock } from '../../triage/fixtures/AUD-TX-002-lock.ts';
import { must } from '../../../helpers/must.ts';

type Reason = 'trailing-stop' | 'stop-loss' | 'urgency-market-sell' | 'anti-rug';

const GWEI = 1_000_000_000n;
const BASE_FEE = 10n * GWEI;
const PRIORITY_FEE = 1n * GWEI;

/** A real ETH V2 snipe, bought and armed (anti-rug registered), its sell side installed, its exit poll stopped, its router allowance in place. */
async function armed(overrides?: Record<string, string>): Promise<{ sc: Scenario<'v2'>; pos: HeldPosition }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides });
    const pos = await heldPosition(sc);
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
    return { sc, pos };
}

function track<T>(p: Promise<T>): { done: () => boolean; value: () => T | 'threw' | undefined } {
    let settled = false;
    let value: T | 'threw' | undefined;
    p.then(
        (v) => {
            settled = true;
            value = v;
        },
        () => {
            settled = true;
            value = 'threw';
        },
    );
    return { done: () => settled, value: () => value };
}

function startExit(sc: Scenario<'v2'>, pos: HeldPosition, reason: Reason): { done: () => boolean; value: () => boolean | 'threw' | undefined } {
    return track(sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, null, reason, { kind: 'trade', tradeId: pos.tradeId }, `${reason} detail`));
}

/** Whether the anti-rug registry still watches the position. */
function antiRugRegistered(sc: Scenario, tradeId: number): boolean {
    return sc.graph.registry.getRegisteredPositions(sc.chain).some((p) => p.tradeId === tradeId);
}

function exitStateOf(sc: Scenario, tradeId: number): { exit_status: string | null } | undefined {
    return sc.graph.db.prepare('SELECT exit_status FROM exit_state WHERE trade_id = ?').get(tradeId) as { exit_status: string | null } | undefined;
}

function sellRows(sc: Scenario): Array<{ action: string }> {
    return sc.graph.db
        .prepare("SELECT action FROM trades WHERE token = ? AND chain = ? AND action != 'buy' ORDER BY id")
        .all(sc.token.toLowerCase(), sc.chain) as Array<{
        action: string;
    }>;
}

function attemptRows(sc: Scenario, tradeId: number): Array<{ kind: string; signed_hashes: string }> {
    return sc.graph.db.prepare('SELECT kind, signed_hashes FROM exit_attempts WHERE trade_id = ? ORDER BY id').all(tradeId) as Array<{
        kind: string;
        signed_hashes: string;
    }>;
}

/** The wallet's token balance answer: `wallet()` for the bot's wallet, the pool reserve for the pair, 0 otherwise. */
function walletBalance(sc: Scenario, wallet: () => bigint): void {
    const w = sc.wallet.address.toLowerCase();
    sc.node.setRead(sc.token, 'balanceOf(address)', ({ args }) => {
        const who = String(args[0]).toLowerCase();
        if (who === sc.pair.toLowerCase()) return encodeResult(['uint256'], [sc.reserves.token]);
        return encodeResult(['uint256'], [who === w ? wallet() : 0n]);
    });
}

/** Run one exit of a fresh position with the private sell landing; returns the signed private sell and the attempt rows. */
async function landedPrivateSell(reason: Reason, overrides?: Record<string, string>) {
    const { sc, pos } = await armed(overrides);
    const fromSubmit = sc.node.submitted.length;
    const exit = startExit(sc, pos, reason);
    await driveChain(sc, { mode: 'land', until: exit.done, what: `the ${reason} exit ending` });
    expect(exit.value()).toBe(true);
    const bundles = sellsSince(sc, fromSubmit).filter((s) => s.route === 'bundle');
    expect(bundles).toHaveLength(1);
    const sell = must(bundles[0], 'the private sell');
    expect(sc.node.isMined(sell.hash)).toBe(true);
    return { sell, attempts: attemptRows(sc, pos.tradeId) };
}

describe('executeFullSell with the anti-rug reason: the submitted fee', () => {
    it(
        'an anti-rug private sell is signed at ETH_ANTIRUG_GAS_MULTIPLIER times the priority fee (2.0 and 3.5), and its attempt row is an anti-rug attempt',
        { timeout: 120_000 },
        async () => {
            for (const mult of [
                { env: '2.0', pct: 200n },
                { env: '3.5', pct: 350n },
            ]) {
                const { sell, attempts } = await landedPrivateSell('anti-rug', { ETH_ANTIRUG_GAS_MULTIPLIER: mult.env });
                const priority = (PRIORITY_FEE * mult.pct) / 100n;
                expect([sell.tx.maxPriorityFeePerGas, sell.tx.maxFeePerGas]).toEqual([priority, 2n * BASE_FEE + priority]);
                expect(attempts.map((a) => [a.kind, (JSON.parse(a.signed_hashes) as Array<{ hash: string }>).map((h) => h.hash)])).toEqual([
                    ['antirug', [sell.hash]],
                ]);
            }
        },
    );

    it('a routine private sell (trailing-stop, stop-loss, urgency-market-sell) is signed at the raw market priority fee', { timeout: 120_000 }, async () => {
        for (const reason of ['trailing-stop', 'stop-loss', 'urgency-market-sell'] as const) {
            const { sell, attempts } = await landedPrivateSell(reason, { ETH_ANTIRUG_GAS_MULTIPLIER: '3.5' });
            expect([sell.tx.maxPriorityFeePerGas, sell.tx.maxFeePerGas]).toEqual([PRIORITY_FEE, 2n * BASE_FEE + PRIORITY_FEE]);
            expect(attempts.map((a) => [a.kind, (JSON.parse(a.signed_hashes) as Array<{ hash: string }>).map((h) => h.hash)])).toEqual([['full', [sell.hash]]]);
        }
    });
});

describe('the anti-rug registration on each close or failure', () => {
    it(
        'a landed anti-rug sell unregisters the position at once and deletes exit_state only once the sell is final at the confirmation depth',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            expect(antiRugRegistered(sc, pos.tradeId)).toBe(true);
            const exit = startExit(sc, pos, 'anti-rug');
            await driveChain(sc, { mode: 'land', until: exit.done, what: 'the anti-rug exit ending' });

            expect(exit.value()).toBe(true);
            expect(buyRow(sc)?.status).toBe('sold');
            expect(antiRugRegistered(sc, pos.tradeId)).toBe(false);
            // Not final yet: the exit_state row is kept until the sell's block is confirmDepth deep.
            expect(exitStateOf(sc, pos.tradeId)).toBeDefined();
            // A block every 12 s until the row goes, within the confirmation depth and two blocks more.
            const depth = sc.ctx.chain.confirmDepth;
            for (let i = 0; i < depth + 2 && exitStateOf(sc, pos.tradeId) !== undefined; i++) {
                sc.node.mine({ include: [] });
                await stepFor(12_000, 100);
            }
            expect(exitStateOf(sc, pos.tradeId)).toBeUndefined();
        },
    );

    it('an anti-rug exit of a wallet that holds none of the token closes the position and unregisters it', { timeout: 60_000 }, async () => {
        const { sc, pos } = await armed();
        walletBalance(sc, () => 0n);
        const fromSubmit = sc.node.submitted.length;
        const exit = startExit(sc, pos, 'anti-rug');
        await stepUntilTrue(exit.done, { what: 'the zero-balance exit ending' });

        expect(exit.value()).toBe(true);
        expect(sc.node.submitted.length).toBe(fromSubmit);
        expect(buyRow(sc)?.status).toBe('sold');
        expect(exitStateOf(sc, pos.tradeId)).toBeUndefined();
        expect(antiRugRegistered(sc, pos.tradeId)).toBe(false);
    });

    it(
        'a failed anti-rug exit of a still-held position keeps the anti-rug registration and the exit_state row (exit_failed_held) and re-arms the exit monitor',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            // The sale mines but moves no token (the wallet keeps every token), and the node never shows its receipt:
            // the guard reads it inconclusive and the exit fails with the position held.
            walletBalance(sc, () => pos.bought);
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            let hidden = false;
            const exit = startExit(sc, pos, 'anti-rug');
            expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(false);
            await driveChain(sc, {
                mode: 'land',
                what: 'the anti-rug exit ending',
                until: () => {
                    const s = sellsSince(sc, fromSubmit).at(0);
                    if (s && !hidden) {
                        hidden = true;
                        sc.node.hideReceipt(s.hash, 100_000);
                    }
                    return exit.done();
                },
            });

            expect(exit.value()).toBe(false);
            expect(opEntries('exit.failed.held', fromLog)).toHaveLength(1);
            expect(sellRows(sc)).toEqual([]);
            expect(buyRow(sc)?.status).toBe('pending');
            expect(antiRugRegistered(sc, pos.tradeId)).toBe(true);
            expect(exitStateOf(sc, pos.tradeId)).toEqual({ exit_status: 'exit_failed_held' });
            expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(true);
        },
    );

    it('a landed partial sell leaves the position registered with anti-rug and keeps its exit_state row', { timeout: 120_000 }, async () => {
        const { sc, pos } = await armed({ PARTIAL_SELL_TARGETS: '2x:50' });
        const state = must(sc.graph.exitEngine.liveExitState({ kind: 'trade', tradeId: pos.tradeId }), 'the live exit state of the position');
        const tier = must(sc.graph.exitEngine.exitConfig.partialSellTiers[0], 'the 2x:50 tier');
        const partial = track(sc.graph.exitEngine.executePartialSell(sc.ctx, sc.dex, sc.token, null, pos.bought / 2n, [{ tier, index: 0 }], state, 2.0));
        await driveChain(sc, { mode: 'land', until: partial.done, what: 'the partial sell ending' });

        expect(partial.value()).toBe(true);
        expect(sellRows(sc)).toEqual([{ action: 'partial_sell' }]);
        expect(buyRow(sc)?.status).toBe('pending');
        expect(antiRugRegistered(sc, pos.tradeId)).toBe(true);
        expect(exitStateOf(sc, pos.tradeId)).toBeDefined();
    });

    it('a partial sell that does not land fails and leaves the position open: registered, exit_state kept, no row', { timeout: 120_000 }, async () => {
        const { sc, pos } = await armed({ PARTIAL_SELL_TARGETS: '2x:50' });
        const state = must(sc.graph.exitEngine.liveExitState({ kind: 'trade', tradeId: pos.tradeId }), 'the live exit state of the position');
        const tier = must(sc.graph.exitEngine.exitConfig.partialSellTiers[0], 'the 2x:50 tier');
        const partial = track(sc.graph.exitEngine.executePartialSell(sc.ctx, sc.dex, sc.token, null, pos.bought / 2n, [{ tier, index: 0 }], state, 2.0));
        await driveChain(sc, { mode: 'miss', until: partial.done, what: 'the partial sell ending' });

        expect(partial.value()).toBe(false);
        expect(sellRows(sc)).toEqual([]);
        expect(buyRow(sc)?.status).toBe('pending');
        expect(antiRugRegistered(sc, pos.tradeId)).toBe(true);
        expect(exitStateOf(sc, pos.tradeId)).toBeDefined();
    });
});

describe('the anti-rug sell under the real wallet lock', () => {
    it(
        'an anti-rug exit signs neither its exit-time approval nor its sell while another op holds the wallet lock, then approves and sells once after the release',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            // No allowance until an approval of the wallet is mined: the exit must approve before it sells.
            const approvedFrom = sc.node.submitted.length;
            const approvedNow = (): boolean =>
                approvalsSubmitted(sc).some((a) => sc.node.submitted.findIndex((s) => s.hash === a.hash) >= approvedFrom && sc.node.isMined(a.hash));
            sc.node.setRead(sc.token, 'allowance(address,address)', () => encodeResult(['uint256'], [approvedNow() ? MaxUint256 : 0n]));
            const withNonceLock = await graphWithNonceLock();
            const { nonceLockHolderOp } = await import('../../../../src/infra/concurrency/nonceAuthority.ts');
            let release!: () => void;
            const gate = new Promise<void>((r) => (release = r));
            const holder = track(withNonceLock(sc.chain, sc.wallet.address, () => gate, { op: 'test.holder' }));
            const fromSubmit = sc.node.submitted.length;
            const exit = startExit(sc, pos, 'anti-rug');

            await stepFor(30_000, 100);
            expect(exit.done()).toBe(false);
            expect(nonceLockHolderOp(sc.chain, sc.wallet.address)).toBe('test.holder');
            expect(sc.node.submitted.length).toBe(fromSubmit);

            release();
            await driveChain(sc, { mode: 'land', until: () => exit.done() && holder.done(), what: 'the anti-rug exit ending after the release' });
            expect(exit.value()).toBe(true);
            const approvals = approvalsSubmitted(sc).filter((a) => sc.node.submitted.findIndex((s) => s.hash === a.hash) >= fromSubmit);
            expect(approvals.map((a) => [a.route, sc.node.isMined(a.hash)])).toEqual([['bundle', true]]);
            const sells = sellsSince(sc, fromSubmit);
            expect(sells.map((s) => [s.route, s.status])).toEqual([['bundle', 'mined']]);
            expect(must(sells[0], 'the anti-rug sell').tx.maxPriorityFeePerGas).toBe(2n * PRIORITY_FEE);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );
});
