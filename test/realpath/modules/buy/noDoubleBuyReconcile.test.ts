// test/realpath/modules/buy/noDoubleBuyReconcile.test.ts
// Phase 28 plan 28-18 (TEST-06, D-07, D-08, D-09): the deliberate buy's no-double-buy guard on the real path
// (src/execution/deliberateBuy.steps.ts reconcilePrivateLeg and privateLegChainTruth, then the public leg's quote in
// src/execution/deliberateBuy.steps.publicleg.ts): after the private leg reports not landed, the guard reconciles the
// hash the strategy actually broadcast and checks chain truth (the token balance delta and the nonce) before any
// public buy, so one deliberate buy of a token lands at most once. Rewritten from
// test/unit/bot/noDoubleBuyReconcile.test.ts, which faked the database, ethers' Contract, reconcileInclusion's outcome,
// the settle helper, the affordability gate and the anti-rug and exit modules, and cast a hand-built context and DEX.
//
// Here the outcomes come from the simulated chain: the private attempt mined reverted under a lagging receipt index,
// tokens arriving at the wallet, the wallet's nonce used by its own app, a wallet that already holds the token, and a
// router quote that reverts. Six of the old thirteen cases are covered by existing real-path tests and deleted
// (28-PRUNE-LIST.md); the old file had no concurrent-trigger case (a snipe of the same token while the deliberate
// buy is in flight is test/realpath/triage/AUD-SCRIPTS-004.test.ts's race case).
//
// The world (as characterization/deliberateBuyBody.test.ts): an ETH uniswap-v2 scenario (Flashbots) whose factory
// answers getPair, one private attempt (DELIBERATE_BUY_PRIVATE_ATTEMPTS 1), a 5 s confirm window. Only the harness
// mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { id, parseEther } from 'ethers';
import { encodeResult, labelAddress, revertReason, type Submitted } from '../../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, v2AmountOut, type Scenario } from '../../harness/world.ts';
import { driveChain } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { opEntries, opLogged, waitAntiRugArmed } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { missBundlesUntil } from '../../triage/fixtures/AUD-TX-002-lock.ts';
import { must } from '../../../helpers/must.ts';

const GWEI = 1_000_000_000n;
const AMOUNT = parseEther('0.01');
const GET_AMOUNTS_OUT = 'getAmountsOut(uint256,address[])';
const PRIV_SWAP = 'swapExactETHForTokens(uint256,address[],address,uint256)';
const PUB_SWAP = 'swapExactETHForTokensSupportingFeeOnTransferTokens(uint256,address[],address,uint256)';
const NOT_LANDED = 'buy.private.not-landed';
/** What the wallet already holds of the token in the WR-02 cases. */
const HELD_BEFORE = 5_000_000n;

async function world(): Promise<Scenario<'v2'>> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { MEV_CONFIRM_WINDOW_MS: '5000', DELIBERATE_BUY_PRIVATE_ATTEMPTS: '1' } });
    sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
    return sc;
}

interface Buy {
    done: () => boolean;
    value: () => string | null | undefined;
}

/** The bot's deliberate buy of the scenario token, run in the background. */
function buy(sc: Scenario<'v2'>): Buy {
    let done = false;
    let value: string | null | undefined;
    sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, AMOUNT, sc.dex).then(
        (v: string | null) => {
            done = true;
            value = v;
        },
        () => {
            done = true;
        },
    );
    return { done: () => done, value: () => value };
}

function walletSends(sc: Scenario, route: Submitted['route']): Submitted[] {
    const w = sc.wallet.address.toLowerCase();
    return sc.node.submitted.filter((s) => s.route === route && (s.tx.from ?? '').toLowerCase() === w && (s.tx.to ?? '').toLowerCase() !== w);
}

/** The wallet's buys of the token that the chain executed (mined and not reverted): at most one per chain:token. */
function boughtTimes(sc: Scenario): number {
    return [...walletSends(sc, 'bundle'), ...walletSends(sc, 'public')].filter((s) => sc.node.statusOf(s.hash) === 'mined' && sc.node.succeeded(s.hash)).length;
}

function buyRows(sc: Scenario): Array<{ tx_hash: string; status: string }> {
    return sc.graph.db.prepare("SELECT tx_hash, status FROM trades WHERE action = 'buy' AND token = ?").all(sc.token.toLowerCase()) as Array<{
        tx_hash: string;
        status: string;
    }>;
}

function alerts(from: number): string[] {
    return recordedAlerts()
        .slice(from)
        .map((a) => a.message);
}

/** The token's balanceOf as world.ts serves it, with `wallet()` as the scenario wallet's balance. */
function walletTokenBalance(sc: Scenario<'v2'>, wallet: () => bigint): void {
    const me = sc.wallet.address.toLowerCase();
    sc.node.setRead(sc.token, 'balanceOf(address)', ({ args }) => {
        const who = String(args[0]).toLowerCase();
        if (who === sc.pair.toLowerCase()) return encodeResult(['uint256'], [sc.reserves.token]);
        return encodeResult(['uint256'], [who === me ? wallet() : 0n]);
    });
}

async function missUntil(sc: Scenario, until: () => boolean, what: string): Promise<void> {
    await missBundlesUntil(sc, { until, what, maxVirtualMs: 300_000 });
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

/** A 0-value transaction of the wallet at `nonce`, signed with its key and broadcast outside the bot (its own wallet app). */
async function walletElsewhere(sc: Scenario, nonce: number): Promise<string> {
    const raw = await sc.wallet.signTransaction({
        type: 2,
        chainId: sc.node.chainId,
        nonce,
        to: labelAddress('no-double-buy.nonce-user'),
        data: '0x',
        value: 1n,
        gasLimit: 21_000n,
        maxFeePerGas: 60n * GWEI,
        maxPriorityFeePerGas: 3n * GWEI,
    });
    return sc.node.addForeignTransaction(raw);
}

/** The guard's chain-truth balance read is held after the private attempt missed; `meanwhile` runs, then it is released. */
async function atChainTruth(sc: Scenario<'v2'>, b: Buy, meanwhile: (p1: Submitted) => Promise<void>): Promise<Submitted> {
    const held = sc.node.hold('eth_call', { to: sc.token, selector: 'balanceOf(address)', after: () => opLogged(NOT_LANDED) });
    await missUntil(sc, () => held.heldCount === 1, "the guard's token balance read");
    const p1 = must(walletSends(sc, 'bundle')[0], 'the private deliberate buy');
    await meanwhile(p1);
    await stepFor(1_000, 50);
    held.release();
    await stepUntilTrue(b.done, { what: 'the deliberate buy ending', maxSteps: 20_000 });
    return p1;
}

/** The chain-truth abort: one entry with `fields`, its alert, nothing public, nothing bought or recorded. */
function expectChainTruthAbort(sc: Scenario, b: Buy, fromLog: number, fromAlert: number, fields: Record<string, unknown>, why: string): void {
    expect(b.value()).toBeNull();
    expect(opEntries('buy.fallback.aborted.chain-truth', fromLog)).toEqual([expect.objectContaining(fields)]);
    expect(alerts(fromAlert).filter((m) => m.includes('chain-is-truth ABORT'))).toEqual([expect.stringContaining(why)]);
    expect(walletSends(sc, 'public')).toEqual([]);
    expect(boughtTimes(sc)).toBe(0);
    expect(buyRows(sc)).toEqual([]);
}

describe('the no-double-buy guard of the deliberate buy on the real path (STOP-THE-LINE-05-C, WR-02, WR-03)', () => {
    it(
        'reverted: the private attempt is mined reverted while the receipt index lags; the guard reconciles its hash as reverted and fails closed (no public buy)',
        { timeout: 180_000 },
        async () => {
            const sc = await world();
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const b = buy(sc);
            await stepUntilTrue(() => walletSends(sc, 'bundle').length === 1, { what: 'the private attempt', maxSteps: 20_000 });
            const p1 = must(walletSends(sc, 'bundle')[0], 'the private deliberate buy');
            sc.node.setRead(sc.dex.routerAddress, PRIV_SWAP, revertReason('UniswapV2Router: INSUFFICIENT_OUTPUT_AMOUNT'));
            await stepFor(12_000);
            sc.node.mine({ include: [p1.hash] });
            expect(sc.node.succeeded(p1.hash)).toBe(false);
            sc.node.hideReceipt(p1.hash, 10_000);
            await blocksUntil(sc, () => opLogged(NOT_LANDED, fromLog) || b.done(), 'the private leg reporting not landed');
            sc.node.hideReceipt(p1.hash, 1);
            await blocksUntil(sc, b.done, 'the deliberate buy ending');

            expect(b.value()).toBeNull();
            expect(opEntries('buy.fallback.failsafe.inconclusive', fromLog)).toEqual([
                expect.objectContaining({ signedTxHash: p1.hash, submittedNonce: p1.tx.nonce, outcome: 'reverted' }),
            ]);
            expect(alerts(fromAlert).filter((m) => m.includes('private buy inclusion is INCONCLUSIVE (reverted)'))).toHaveLength(1);
            expect(walletSends(sc, 'public')).toEqual([]);
            expect(boughtTimes(sc)).toBe(0);
            expect(buyRows(sc)).toEqual([]);
        },
    );

    it(
        'not landed and this buy received tokens (balanceOf delta 0 to 1000): the guard reconciled the broadcast hash as not landed, then the chain-truth delta aborts the public buy',
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            walletTokenBalance(sc, () => (opLogged(NOT_LANDED) ? 1_000n : 0n));
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const b = buy(sc);
            await missUntil(sc, b.done, 'the deliberate buy ending');
            const p1 = must(walletSends(sc, 'bundle')[0], 'the private deliberate buy');

            expect(opEntries('buy.fallback.failsafe.inconclusive', fromLog)).toEqual([]);
            expect(opEntries('buy.fallback.aborted.late-land', fromLog)).toEqual([]);
            expectChainTruthAbort(
                sc,
                b,
                fromLog,
                fromAlert,
                { heldBalanceBefore: '0', tokensReceived: '1000', submittedNonce: p1.tx.nonce, nonceConsumed: false },
                'this buy received tokens (balanceOf delta != 0)',
            );
        },
    );

    it(
        'not landed, no tokens received and the nonce not consumed: exactly one public buy is broadcast for the amount, mined, recorded and returned; the token is bought once',
        { timeout: 180_000 },
        async () => {
            const sc = await world();
            const fromLog = recordedLogs().length;
            const b = buy(sc);
            await missUntil(sc, () => walletSends(sc, 'public').length === 1 || b.done(), 'the public send');
            await driveChain(sc, { mode: 'miss', until: b.done, what: 'the deliberate buy ending', maxVirtualMs: 120_000 });

            const pubs = walletSends(sc, 'public');
            expect(pubs).toHaveLength(1);
            const pub = must(pubs[0], 'the public deliberate buy');
            expect(pub.tx.value).toBe(AMOUNT);
            expect(pub.tx.data.startsWith(id(PUB_SWAP).slice(0, 10))).toBe(true);
            expect(b.value()).toBe(pub.hash);
            expect(opEntries('buy.fallback.aborted.chain-truth', fromLog)).toEqual([]);
            expect(opEntries('buy.fallback.public.mined', fromLog)).toEqual([expect.objectContaining({ txHash: pub.hash })]);
            expect(boughtTimes(sc)).toBe(1);
            expect(buyRows(sc)).toEqual([{ tx_hash: pub.hash, status: 'pending' }]);
            await waitAntiRugArmed(sc);
        },
    );

    it(
        'WR-02: the wallet already holds the token (5,000,000) and the private attempt did not land (delta 0, nonce not consumed): the public fallback is allowed and buys once',
        { timeout: 180_000 },
        async () => {
            const sc = await world();
            const bought = v2AmountOut(AMOUNT, sc.reserves.weth, sc.reserves.token);
            walletTokenBalance(sc, () => HELD_BEFORE + (boughtTimes(sc) > 0 ? bought : 0n));
            const fromLog = recordedLogs().length;
            const b = buy(sc);
            await missUntil(sc, () => walletSends(sc, 'public').length === 1 || b.done(), 'the public send');
            await driveChain(sc, { mode: 'miss', until: b.done, what: 'the deliberate buy ending', maxVirtualMs: 120_000 });

            const pub = must(walletSends(sc, 'public')[0], 'the public deliberate buy');
            expect(walletSends(sc, 'public')).toHaveLength(1);
            expect(b.value()).toBe(pub.hash);
            expect(opEntries('buy.fallback.aborted.chain-truth', fromLog)).toEqual([]);
            expect(boughtTimes(sc)).toBe(1);
            expect(buyRows(sc)).toEqual([{ tx_hash: pub.hash, status: 'pending' }]);
            await waitAntiRugArmed(sc);
        },
    );

    it(
        'WR-02: the wallet already holds the token and this buy received more (5,000,000 to 9,000,000): the delta still aborts the public buy fail-closed',
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            walletTokenBalance(sc, () => (opLogged(NOT_LANDED) ? 9_000_000n : HELD_BEFORE));
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const b = buy(sc);
            await missUntil(sc, b.done, 'the deliberate buy ending');

            expectChainTruthAbort(
                sc,
                b,
                fromLog,
                fromAlert,
                { heldBalanceBefore: HELD_BEFORE.toString(), tokensReceived: '4000000', nonceConsumed: false },
                'this buy received tokens (balanceOf delta != 0)',
            );
        },
    );

    it(
        "WR-02: the wallet already holds the token, the delta is 0, but another transaction of the wallet used the private attempt's nonce: the guard still aborts fail-closed",
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            walletTokenBalance(sc, () => HELD_BEFORE);
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const b = buy(sc);
            const p1 = await atChainTruth(sc, b, async (p) => {
                sc.node.mine({ include: [await walletElsewhere(sc, p.tx.nonce)] });
            });

            expectChainTruthAbort(
                sc,
                b,
                fromLog,
                fromAlert,
                {
                    heldBalanceBefore: HELD_BEFORE.toString(),
                    tokensReceived: '0',
                    latestNonce: p1.tx.nonce + 1,
                    submittedNonce: p1.tx.nonce,
                    nonceConsumed: true,
                },
                'nonce was consumed (a same-nonce tx landed)',
            );
        },
    );

    it(
        'WR-03: the public getAmountsOut quote reverts after the private attempt missed: fails closed with buy.fallback.quote-failed and an alert, nothing public sent',
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            sc.node.setRead(sc.dex.routerAddress, GET_AMOUNTS_OUT, ({ args }) => {
                const amountIn = args[0] as bigint;
                if (opLogged(NOT_LANDED)) return revertReason('pair removed');
                return encodeResult(['uint256[]'], [[amountIn, v2AmountOut(amountIn, sc.reserves.weth, sc.reserves.token)]]);
            });
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const b = buy(sc);
            await missUntil(sc, b.done, 'the deliberate buy ending');

            expect(b.value()).toBeNull();
            const failed = opEntries('buy.fallback.quote-failed', fromLog);
            expect(failed).toHaveLength(1);
            expect(String((must(failed[0], 'the quote-failed log').err as { message?: unknown } | undefined)?.message)).toContain('pair removed');
            expect(alerts(fromAlert).some((m) => /quote/i.test(m))).toBe(true);
            expect(walletSends(sc, 'public')).toEqual([]);
            expect(boughtTimes(sc)).toBe(0);
            expect(buyRows(sc)).toEqual([]);
        },
    );
});
