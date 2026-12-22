// test/realpath/modules/exit/exitInclusionLadder.test.ts
// Phase 28 plan 28-16 (TEST-06, D-07, D-08; AUD-TESTU-003): executeFullSell's inclusion ladder (src/exit/fullSell.ts:
// the private attempts, the no-double-sell guard, the public fallback) on the real path. Rewritten from
// test/unit/exitEngine/exitInclusionLadder.test.ts, which faked ethers, the database, the exit manager, the nonce
// authority (a pass-through that only counted calls), the reconciliation, the receipt decoder, the tx manager and
// the settle helper.
//
// Covered elsewhere (D-09; 28-PRUNE-LIST.md): the old "private reported not-included but the guard finds it
// included: fallback aborted" case by test/realpath/characterization/fullSellLocked.test.ts (pins 828:69 ...), the
// old "re-fetched balance 0: fallback aborts" case by test/realpath/modules/exit/exitEngineSell.test.ts (a close with
// no new transaction), and the old AUD-EXIT-024 case by test/realpath/triage/AUD-EXIT-024.test.ts (the exit-time
// approval resets first) with test/realpath/characterization/publicFallbackV2.test.ts (pins 151:27, the fallback's
// approval resets first). The old reason-aware attempts and slippage cases are rewritten per reason: a routine
// exit and an anti-rug exit, each with its private attempt count and its fallback floor.
//
// Only the harness mocks are in use (harness/setup.ts).

import { MaxUint256 } from 'ethers';
import { describe, expect, it } from 'vitest';
import { encodeResult } from '../../harness/chain.ts';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, v2AmountOut, type Scenario } from '../../harness/world.ts';
import { driveChain, heldPosition, sellsSince, type HeldPosition } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { approvalsSubmitted, decodeSellRaw, sellRouterOf } from '../../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { graphWithNonceLock } from '../../triage/fixtures/AUD-TX-002-lock.ts';
import { must } from '../../../helpers/must.ts';

type Reason = 'trailing-stop' | 'stop-loss' | 'urgency-market-sell' | 'anti-rug';

/** A real ETH V2 snipe, bought and armed, its sell side installed, its exit poll stopped; the router allowance in place unless `approve`. */
async function armed(opts: { approve?: boolean } = {}): Promise<{ sc: Scenario<'v2'>; pos: HeldPosition }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
    const pos = await heldPosition(sc);
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    if (opts.approve !== true) sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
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

/** The wallet's token balance answer: `wallet()` for the bot's wallet, the pool reserve for the pair, 0 otherwise. */
function walletBalance(sc: Scenario, wallet: () => bigint): void {
    const w = sc.wallet.address.toLowerCase();
    sc.node.setRead(sc.token, 'balanceOf(address)', ({ args }) => {
        const who = String(args[0]).toLowerCase();
        if (who === sc.pair.toLowerCase()) return encodeResult(['uint256'], [sc.reserves.token]);
        return encodeResult(['uint256'], [who === w ? wallet() : 0n]);
    });
}

/**
 * Step the fake clock 200 ms at a time until `until()` holds, mining a block every 12 s that holds the wallet's public
 * transactions and none of its bundles (they miss). Unlike driveChain, a public transaction is mined at the next 12 s
 * block, not within 50 ms (see AUD-EXIT-054 for what a receipt seen at the first read does). Throws after 10 minutes.
 */
async function driveBlocks(sc: Scenario, until: () => boolean, what: string): Promise<void> {
    const end = Date.now() + 600_000;
    let lastBlockAt = Date.now();
    const wallet = sc.wallet.address.toLowerCase();
    while (!until()) {
        if (Date.now() >= end) throw new Error(`driveBlocks: ${what} did not happen within 600000 virtual ms`);
        await stepFor(200, 200);
        if (Date.now() - lastBlockAt < 12_000) continue;
        const pub = sc.node.submitted.filter((s) => s.status === 'accepted' && s.route === 'public' && (s.tx.from ?? '').toLowerCase() === wallet);
        sc.node.mine({ include: pub.sort((a, b) => a.tx.nonce - b.tx.nonce).map((s) => s.hash) });
        lastBlockAt = Date.now();
    }
}

describe('executeFullSell inclusion ladder on the real path', () => {
    it('sell-only-held: after the private sell misses, the fallback sells the balance the guard re-read, not the original', { timeout: 120_000 }, async () => {
        const { sc, pos } = await armed();
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;
        const reduced = pos.bought / 4n;
        const fallbackMined = (): boolean => sellsSince(sc, fromSubmit).some((s) => s.route === 'public' && sc.node.isMined(s.hash));
        walletBalance(sc, () => (fallbackMined() ? 0n : opLogged('exit.private.not-landed', fromLog) ? reduced : pos.bought));
        const exit = startExit(sc, pos, 'trailing-stop');
        await driveChain(sc, { mode: 'miss', until: exit.done, what: 'the trailing-stop exit ending' });

        expect(exit.value()).toBe(true);
        const fallback = sellsSince(sc, fromSubmit).filter((s) => s.route === 'public');
        expect(fallback).toHaveLength(1);
        const sent = must(decodeSellRaw(must(fallback[0], 'the fallback sell').raw, sellRouterOf(sc), sc.token), 'the decoded fallback sell');
        expect(sent.amountIn).toBe(reduced);
        expect(opEntries('exit.fallback.public.submit', fromLog).map((e) => e.amountIn)).toEqual([reduced.toString()]);
        expect(buyRow(sc)?.status).toBe('sold');
    });

    for (const c of [
        {
            reason: 'trailing-stop' as const,
            attempts: 2,
            slippagePct: 5,
            what: 'MEV_SELL_FALLBACK_ATTEMPTS (2) private attempts, then a fallback floored at the routine 5% slippage',
        },
        {
            reason: 'anti-rug' as const,
            attempts: 1,
            slippagePct: 15,
            what: 'one private attempt, then a fallback floored at the wider anti-rug slippage (MEV_SELL_ANTIRUG_SLIPPAGE_PCT 15, at least 10%)',
        },
    ]) {
        it(`a ${c.reason} exit whose private sells miss makes ${c.what}`, { timeout: 120_000 }, async () => {
            const { sc, pos } = await armed();
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const exit = startExit(sc, pos, c.reason);
            await driveChain(sc, { mode: 'miss', until: exit.done, what: `the ${c.reason} exit ending` });

            expect(exit.value()).toBe(true);
            const sells = sellsSince(sc, fromSubmit);
            expect(new Set(sells.filter((s) => s.route === 'bundle').map((s) => s.hash)).size).toBe(c.attempts);
            const fallback = sells.filter((s) => s.route === 'public');
            expect(fallback.map((s) => sc.node.isMined(s.hash))).toEqual([true]);
            const submit = must(opEntries('exit.fallback.public.submit', fromLog)[0], 'the fallback submit log');
            expect(submit.slippagePct).toBe(c.slippagePct);
            const expectedOut = BigInt(String(submit.expectedOut));
            expect(submit.minOut).toBe(((expectedOut * BigInt(100 - c.slippagePct)) / 100n).toString());
            const sent = must(decodeSellRaw(must(fallback[0], 'the fallback sell').raw, sellRouterOf(sc), sc.token), 'the decoded fallback sell');
            expect(sent.minOut.toString()).toBe(submit.minOut);
        });
    }

    it(
        'the public fallback approval and swap sign only while they hold the real wallet lock: an op queued behind the missed private sell holds it, and nothing is sent until it releases',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            const withNonceLock = await graphWithNonceLock();
            const { nonceLockHolderOp } = await import('../../../../src/infra/concurrency/nonceAuthority.ts');
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            // The allowance is in place for the private sell and gone at the fallback, until a public approval is mined.
            const publicApprovalMined = (): boolean =>
                approvalsSubmitted(sc).some(
                    (a) => a.route === 'public' && sc.node.submitted.findIndex((s) => s.hash === a.hash) >= fromSubmit && sc.node.isMined(a.hash),
                );
            sc.node.setRead(sc.token, 'allowance(address,address)', () =>
                encodeResult(['uint256'], [opLogged('exit.fallback.public.submit', fromLog) && !publicApprovalMined() ? 0n : MaxUint256]),
            );
            const exit = startExit(sc, pos, 'trailing-stop');
            // Queue a test op on the wallet lock while the private sell holds it (its first attempt is out).
            await driveChain(sc, { mode: 'miss', until: () => sellsSince(sc, fromSubmit).length > 0, what: 'the first private attempt' });
            let release!: () => void;
            const gate = new Promise<void>((r) => (release = r));
            const holder = track(withNonceLock(sc.chain, sc.wallet.address, () => gate, { op: 'test.holder' }));
            await driveChain(sc, {
                mode: 'miss',
                until: () => nonceLockHolderOp(sc.chain, sc.wallet.address) === 'test.holder',
                what: 'the test op taking the lock',
            });

            // The private sell missed and released the lock to the test op: the fallback reaches its approval and waits,
            // signing nothing.
            const sentBefore = sc.node.submitted.length;
            await stepFor(30_000, 100);
            expect(exit.done()).toBe(false);
            expect(opLogged('exit.fallback.public.submit', fromLog)).toBe(true);
            expect(sc.node.submitted.length).toBe(sentBefore);

            release();
            await driveBlocks(sc, () => exit.done() && holder.done(), 'the exit ending after the release');
            expect(exit.value()).toBe(true);
            const sentAfter = sc.node.submitted.slice(sentBefore).map((s) => s.hash);
            expect(
                approvalsSubmitted(sc)
                    .filter((a) => sentAfter.includes(a.hash))
                    .map((a) => [a.route, sc.node.isMined(a.hash)]),
            ).toEqual([['public', true]]);
            expect(
                sellsSince(sc, fromSubmit)
                    .filter((s) => s.route === 'public')
                    .map((s) => [sentAfter.includes(s.hash), sc.node.isMined(s.hash)]),
            ).toEqual([[true, true]]);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );

    it(
        "AUD-EXIT-011: after the private leg's exit-time approval the routine floor is taken again from a fresh quote, and the private sell signs that floor",
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed({ approve: true });
            const fromSubmit = sc.node.submitted.length;
            const approvedNow = (): boolean =>
                approvalsSubmitted(sc).some((x) => sc.node.submitted.findIndex((s) => s.hash === x.hash) >= fromSubmit && sc.node.isMined(x.hash));
            sc.node.setRead(sc.token, 'allowance(address,address)', () => encodeResult(['uint256'], [approvedNow() ? MaxUint256 : 0n]));
            // The pool pays its reserve quote until the approval is mined, and 80% of it after.
            sc.node.setRead(sc.dex.routerAddress, 'getAmountsOut(uint256,address[])', ({ args }) => {
                const amountIn = args[0] as bigint;
                const out = v2AmountOut(amountIn, sc.reserves.token, sc.reserves.weth);
                return encodeResult(['uint256[]'], [[amountIn, approvedNow() ? (out * 8n) / 10n : out]]);
            });
            const fromLog = recordedLogs().length;
            const exit = startExit(sc, pos, 'stop-loss');
            await driveChain(sc, { mode: 'land', until: exit.done, what: 'the stop-loss exit ending' });
            await stepUntilTrue(() => buyRow(sc)?.status === 'sold', { what: 'the position sold' });

            expect(exit.value()).toBe(true);
            const out = v2AmountOut(pos.bought, sc.reserves.token, sc.reserves.weth);
            const first = opEntries('exit.sell.floor', fromLog);
            const again = opEntries('exit.sell.floor-requoted', fromLog);
            expect(first.map((o) => o.quote)).toEqual([out.toString()]);
            expect(again.map((o) => o.quote)).toEqual([((out * 8n) / 10n).toString()]);
            const requotedFloor = BigInt(String(must(again[0], 'the requoted floor').floor));
            expect(requotedFloor).toBeLessThan((out * 8n) / 10n);
            expect(requotedFloor).toBeLessThan(BigInt(String(must(first[0], 'the first floor').floor)));
            // The private sell that landed carries the requoted floor.
            const landed = sellsSince(sc, fromSubmit).filter((s) => s.route === 'bundle' && sc.node.isMined(s.hash));
            const sent = must(decodeSellRaw(must(landed[0], 'the landed private sell').raw, sellRouterOf(sc), sc.token), 'the decoded private sell');
            expect(sent.minOut).toBe(requotedFloor);
        },
    );
});
