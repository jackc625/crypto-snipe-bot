// test/realpath/characterization/deliberateBuyBody.test.ts
// Phase 27 plan 27-24 Task 3 (STRUCT-06, AC-16): characterization pins for deliberateBuyBody
// (src/execution/deliberateBuy.ts 37-656), written before its break-up (27-32). Each test runs the bot's own
// deliberate buy, executeDeliberateBuy (the entry the main bot's deliberate-buy step calls; it runs deliberateBuyBody
// with the run record and decides a thrown run from chain truth), on the real-path harness: its private leg on the
// simulated relay (Flashbots on ETH, bloXroute on BSC), the no-double-buy guard, the live affordability re-check, the
// public quote and estimate, and the public leg settled inside the wallet lock. It asserts what today's code does: the
// relay and public sends, the buy_intents and trades rows, the alerts and the log ops.
//
// Branch lines pinned here (ids of src/execution/deliberateBuy.ts at the 27-23 measurement): 57:4, 95:53, 119:20,
// 227:8, 253:4, 256:8, 259:31, 272:12 (true arm), 277:29, 288:8, 338:4, 346:32, 346:50, 355:43, 355:95, 373:4, 388:34,
// 407:8, 408:114, 462:125, 462:143, 463:56, 476:8, 514:90, 523:137, 562:8, 571:8, 581:23, 581:42, 589:12; and, so the
// pin set stays this one file, every other arm, operand and nested function of the span the rest of the suite reached
// (the private-landed and public-mined paths, 117 and 123 the takeover arms, 197, 204, 220, 227's true arm, the
// guard's not-landed path, 430's FloorRefused arm, 476's true arm, the settle's onSigned at 544 for a re-signed and a
// takeover hash, 552, 585, 589's false arm, 627).
// Finding AUD-BUY-069, alias F27-BUY-001 (non-capital, D-13; the BSC cancel case asserts today's value, its knownBug
// proof is test/realpath/triage/AUD-BUY-069.test.ts, D-43): after the bloXroute nonce cancel mined, the public leg is
// pinned to the cancel's used nonce and the node refuses it; nothing is bought.
// Not pinned: 95:116 and 408:134 (approved not reachable, U1 and U6); not-reachable candidates for the operator
// (see the 27-24 notes): 114:8 (the intent hook with no intent row: run.intentId is set inside the private lock before
// any signature), 239:13, 272:12 (false arm) and 641:4 (false arm) (recordAndArmDeliberateBuy returns writeLandedBuy's
// row id or throws, never null), 259:45 and 277:46 (reconcileInclusion's 'included' always carries the hash and the
// receipt), 388:52 (a refused affordability check always carries its reason), 430:62 (floorFromQuote and pctToBps
// throw only FloorRefused), 460:84 and 461:79 (the public leg runs only after the private lock set the intent id, and
// only a deletion from outside the bot removes the row), 611:15 (settleUnderLock returns 'upgraded' only to a caller
// that passed an upgrade signal; the deliberate public leg passes none), 646:38 (a mined or lost-race outcome always
// carries its receipt).
//
// The world: an ETH uniswap-v2 scenario (Flashbots) whose factory answers getPair for the scenario pair, with one
// private attempt (DELIBERATE_BUY_PRIVATE_ATTEMPTS 1) and a 5 s confirm window (MEV_CONFIRM_WINDOW_MS) unless named;
// a private attempt "misses" when the slot passes and the block holds no bundle (fixtures/AUD-TX-002-lock
// missBundlesUntil). Faults only at the IO edge: a failed or held node read, a router answer (a short or zero quote, a
// revert when mined), the wallet balance, a gas estimate above the chain maximum, a base fee above the buy ceiling, a
// receipt the node's index has not caught up with (FakeNode.hideReceipt), another transaction of the wallet at the
// buy's nonce (signed with the wallet key, as the operator's own wallet app would), an anti-rug exit of a held
// position dispatched through the real exitTrigger (as fixtures/AUD-TX-036-takeover.ts heldTAndDeliberatePublic and
// dispatchEthAntiRug run it).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256, parseEther } from 'ethers';
import { REVERT_EMPTY, encodeResult, labelAddress, revertReason, type Submitted } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, v2AmountOut, type Scenario, type ScenarioChain } from '../harness/world.ts';
import { driveChain, heldPosition } from '../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { opEntries, opLogged, waitAntiRugArmed } from '../triage/fixtures/AUD-EXIT-002-position.ts';
import { missBundlesUntil } from '../triage/fixtures/AUD-TX-002-lock.ts';
import { secondLaunch } from '../triage/fixtures/AUD-TX-003-second-launch.ts';
import { TAKEOVER_WINDOW_MS, dispatchEthAntiRug, driveEth, heldTAndDeliberatePublic } from '../triage/fixtures/AUD-TX-036-takeover.ts';
import { must } from '../../helpers/must.ts';

const GWEI = 1_000_000_000n;
const AMOUNT = parseEther('0.01');
const GET_AMOUNTS_OUT = 'getAmountsOut(uint256,address[])';
const PRIV_SWAP = 'swapExactETHForTokens(uint256,address[],address,uint256)';
const PUB_SWAP = 'swapExactETHForTokensSupportingFeeOnTransferTokens(uint256,address[],address,uint256)';
const NOT_LANDED = 'buy.private.not-landed';
/** The anti-rug exit's fixed reason payload (as AUD-TX-002.test.ts and AUD-BUY-030.test.ts dispatch it). */
const RUG = {
    verdict: 'unsafe' as const,
    reason: 'three-signal-trigger' as const,
    signals: {
        lpRemovedPct: 80,
        destination: '0x000000000000000000000000000000000000dead',
        allowlistHit: 'unsafe' as const,
        sellSimSlippagePct: 90,
        v2ReservePctBelow: null,
    },
};

interface Buy {
    done: () => boolean;
    value(): string | null | undefined;
    error(): unknown;
}

async function world(overrides: Record<string, string> = {}, chain: ScenarioChain = 'eth'): Promise<Scenario<'v2'>> {
    const sc = await createScenario({
        chain,
        dexType: 'v2',
        overrides: { MEV_CONFIRM_WINDOW_MS: '5000', DELIBERATE_BUY_PRIVATE_ATTEMPTS: '1', ...overrides },
    });
    sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
    return sc;
}

/** The bot's deliberate buy of `token` (default: the scenario token), run in the background. */
function buy(sc: Scenario<'v2'>, token = sc.token, dex = sc.dex): Buy {
    let done = false;
    let value: string | null | undefined;
    let error: unknown;
    sc.graph.bot.executeDeliberateBuy(sc.ctx, token, AMOUNT, dex).then(
        (v: string | null) => {
            done = true;
            value = v;
        },
        (e: unknown) => {
            done = true;
            error = e;
        },
    );
    return { done: () => done, value: () => value, error: () => error };
}

function walletSends(sc: Scenario, route: Submitted['route']): Submitted[] {
    const w = sc.wallet.address.toLowerCase();
    return sc.node.submitted.filter((s) => s.route === route && (s.tx.from ?? '').toLowerCase() === w && (s.tx.to ?? '').toLowerCase() !== w);
}

function intents(sc: Scenario): Array<{ state: string; resolution_reason: string | null; nonce: number | null; trade_id: number | null }> {
    return sc.graph.db.prepare("SELECT state, resolution_reason, nonce, trade_id FROM buy_intents WHERE source = 'deliberate' ORDER BY id").all() as Array<{
        state: string;
        resolution_reason: string | null;
        nonce: number | null;
        trade_id: number | null;
    }>;
}

function buyRows(sc: Scenario, token: string): Array<{ id: number; tx_hash: string; status: string }> {
    return sc.graph.db.prepare("SELECT id, tx_hash, status FROM trades WHERE action = 'buy' AND token = ? ORDER BY id").all(token.toLowerCase()) as Array<{
        id: number;
        tx_hash: string;
        status: string;
    }>;
}

function alerts(from: number): string[] {
    return recordedAlerts()
        .slice(from)
        .map((a) => a.message);
}

/** A 0-value transaction of the wallet at `nonce`, signed with its key and broadcast outside the bot (its own wallet app). */
async function walletElsewhere(sc: Scenario, nonce: number, tag: string): Promise<string> {
    const raw = await sc.wallet.signTransaction({
        type: 2,
        chainId: sc.node.chainId,
        nonce,
        to: labelAddress(`char-deliberate.${tag}`),
        data: '0x',
        value: 1n,
        gasLimit: 21_000n,
        maxFeePerGas: 60n * GWEI,
        maxPriorityFeePerGas: 3n * GWEI,
    });
    return sc.node.addForeignTransaction(raw);
}

/** The scenario token's balanceOf answer (as world.ts serves it before any buy is mined), plus `extra()` for the wallet. */
function tokenBalances(sc: Scenario<'v2'>, extra: () => bigint): void {
    const wallet = sc.wallet.address.toLowerCase();
    sc.node.setRead(sc.token, 'balanceOf(address)', ({ args }) => {
        const who = String(args[0]).toLowerCase();
        if (who === sc.pair.toLowerCase()) return encodeResult(['uint256'], [sc.reserves.token]);
        return encodeResult(['uint256'], [who === wallet ? extra() : 0n]);
    });
}

/** The router quote as world.ts serves it, replaced by `after()` once the private leg reported not landed. */
function publicQuote(sc: Scenario<'v2'>, after: (amountIn: bigint) => bigint[]): void {
    sc.node.setRead(sc.dex.routerAddress, GET_AMOUNTS_OUT, ({ args }) => {
        const amountIn = args[0] as bigint;
        if (opLogged(NOT_LANDED)) return encodeResult(['uint256[]'], [after(amountIn)]);
        return encodeResult(['uint256[]'], [[amountIn, v2AmountOut(amountIn, sc.reserves.weth, sc.reserves.token)]]);
    });
}

/** Miss the private attempt(s) until `until()` holds. */
async function missUntil(sc: Scenario, until: () => boolean, what: string): Promise<void> {
    await missBundlesUntil(sc, { until, what, maxVirtualMs: 300_000 });
}

/** Mine an empty block every 12 s (public sends left as they are) until `until()` holds. */
async function blocksUntil(sc: Scenario, until: () => boolean, what: string, maxMs = 300_000): Promise<void> {
    const end = Date.now() + maxMs;
    let next = Date.now() + 12_000;
    while (!until()) {
        if (Date.now() >= end) throw new Error(`blocksUntil: ${what} did not happen within ${String(maxMs)} virtual ms`);
        await stepFor(250, 50);
        if (Date.now() >= next) {
            sc.node.mine({ include: [] });
            next = Date.now() + 12_000;
        }
    }
}

describe('deliberateBuyBody characterization (src/execution/deliberateBuy.ts 37-656)', () => {
    it(
        'pins 57:4 (true arm): a wallet that cannot afford the buy and its public exit is refused at the entry gate: nothing signed, no intent',
        { timeout: 60_000 },
        async () => {
            const sc = await world();
            sc.node.setBalance(sc.wallet.address, AMOUNT);
            const fromLog = recordedLogs().length;
            const b = buy(sc);
            await stepUntilTrue(b.done, { what: 'the deliberate buy ending', maxSteps: 5_000 });
            expect(b.value()).toBeNull();
            expect(opEntries('entry.exit-affordability.refused', fromLog)).toHaveLength(1);
            expect(intents(sc)).toEqual([]);
            expect(sc.node.submitted).toHaveLength(0);
        },
    );

    it(
        "pins 95:53 (both arms): a private quote of 0 refuses the buy with the floor's code; a failing quote refuses it with the error's message; nothing signed, no intent",
        { timeout: 60_000 },
        async () => {
            const sc = await world();
            sc.node.setRead(sc.dex.routerAddress, GET_AMOUNTS_OUT, ({ args }) => encodeResult(['uint256[]'], [[args[0] as bigint, 0n]]));
            const fromLog = recordedLogs().length;
            const zero = buy(sc);
            await stepUntilTrue(zero.done, { what: 'the first deliberate buy ending', maxSteps: 5_000 });
            expect(String(zero.error())).toContain('quote failed: quote-zero; no buy was sent');
            sc.node.setRead(sc.dex.routerAddress, GET_AMOUNTS_OUT, revertReason('pair removed'));
            const failing = buy(sc);
            await stepUntilTrue(failing.done, { what: 'the second deliberate buy ending', maxSteps: 5_000 });
            expect(String(failing.error())).toContain('execution reverted: "pair removed"');
            const reasons = opEntries('buy.deliberate.quote-failed', fromLog).map((e) => String(e.reason));
            expect(reasons).toHaveLength(2);
            expect(reasons[0]).toBe('quote-zero');
            expect(reasons[1]).toContain('execution reverted: "pair removed"');
            expect(intents(sc)).toEqual([]);
            expect(sc.node.submitted).toHaveLength(0);
        },
    );

    it(
        'pins 197:51 and the private-landed path (232 and 238 true arms, 120 the bundle arm): the pair read before the buy fails, so the intent records none; the private attempt is included at its first target block: recorded (the pair read again), armed, no public leg',
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            // The pair read before the buy fails (the intent records no pair); the record step reads it again.
            sc.node.failNext('eth_call', { to: sc.dex.factoryAddress, selector: 'getPair(address,address)' });
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const b = buy(sc);
            await stepUntilTrue(() => walletSends(sc, 'bundle').length === 1, { what: 'the private attempt', maxSteps: 20_000 });
            const p1 = must(walletSends(sc, 'bundle')[0], "walletSends(sc, 'bundle')[0]");
            await stepFor(12_000);
            sc.node.mine({ include: [p1.hash] });
            await blocksUntil(sc, b.done, 'the deliberate buy ending');
            expect(b.value()).toBe(p1.hash);
            expect(opEntries('buy.deliberate.pair-resolve-failed', fromLog)).toHaveLength(1);
            expect(sc.graph.db.prepare("SELECT pair_or_pool AS p FROM buy_intents WHERE source = 'deliberate'").get()).toEqual({ p: null });
            expect(buyRows(sc, sc.token)).toEqual([expect.objectContaining({ tx_hash: p1.hash, status: 'pending' })]);
            expect(intents(sc)).toEqual([expect.objectContaining({ state: 'landed', nonce: p1.tx.nonce })]);
            expect(walletSends(sc, 'public')).toEqual([]);
            expect(alerts(fromAlert).some((m) => m.startsWith('*[DELIBERATE BUY'))).toBe(false);
            await waitAntiRugArmed(sc);
        },
    );

    it(
        "pins 253:4 (false arm), 462:125 and 462:143 (the unpinned arm), 463:56 (true arm) and 523:137 (false arm), with the public-mined path (562, 571, 585 and 611 false arms, 641's true arm): the private build fails before anything is signed (its gas estimate errors), so no reconciliation runs and the public leg takes the wallet's next nonce; it is mined, recorded and armed",
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            sc.node.failNext('eth_estimateGas', { to: sc.dex.routerAddress, selector: PRIV_SWAP });
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const b = buy(sc);
            await stepUntilTrue(() => walletSends(sc, 'public').length === 1 || b.done(), { what: 'the public send', maxSteps: 20_000 });
            const pub = must(walletSends(sc, 'public')[0], "walletSends(sc, 'public')[0]");
            expect(walletSends(sc, 'bundle')).toEqual([]);
            expect(pub.tx.nonce).toBe(sc.node.minedCount(sc.wallet.address));
            await driveChain(sc, { mode: 'miss', until: b.done, what: 'the deliberate buy ending', maxVirtualMs: 120_000 });
            expect(b.value()).toBe(pub.hash);
            expect(opEntries(NOT_LANDED, fromLog)).toHaveLength(1);
            expect(opEntries('buy.fallback.public.mined', fromLog)).toEqual([expect.objectContaining({ txHash: pub.hash })]);
            expect(alerts(fromAlert).some((m) => m.startsWith('*[DELIBERATE BUY → PUBLIC]*'))).toBe(true);
            expect(buyRows(sc, sc.token)).toEqual([expect.objectContaining({ tx_hash: pub.hash })]);
            expect(intents(sc)).toEqual([expect.objectContaining({ state: 'landed', nonce: pub.tx.nonce })]);
            await waitAntiRugArmed(sc);
        },
    );

    it(
        'pins 338:4 (true arm, first operand), 346:50 and 355:43: nothing signed privately and the wallet received tokens meanwhile (a transfer in): the chain-truth guard aborts the public buy',
        { timeout: 60_000 },
        async () => {
            const sc = await world();
            sc.node.failNext('eth_estimateGas', { to: sc.dex.routerAddress, selector: PRIV_SWAP });
            tokenBalances(sc, () => (opLogged(NOT_LANDED) ? 1_000n : 0n));
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const b = buy(sc);
            await stepUntilTrue(b.done, { what: 'the deliberate buy ending', maxSteps: 20_000 });
            expect(b.value()).toBeNull();
            expect(opEntries('buy.fallback.aborted.chain-truth', fromLog)).toEqual([
                expect.objectContaining({ heldBalanceBefore: '0', tokensReceived: '1000', submittedNonce: null, nonceConsumed: false }),
            ]);
            expect(alerts(fromAlert).filter((m) => m.includes('chain-is-truth ABORT'))).toEqual([
                expect.stringContaining('this buy received tokens (balanceOf delta != 0)'),
            ]);
            expect(walletSends(sc, 'public')).toEqual([]);
        },
    );

    it(
        'pins 253:4 (true arm), 256:8 and 288:8 (false arms), 338:4 (true arm, second operand), 346:32 and 355:95: the private attempt missed and reconciled not landed; another transaction of the wallet then used its nonce: the chain-truth guard aborts the public buy',
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            const held = sc.node.hold('eth_call', { to: sc.token, selector: 'balanceOf(address)', after: () => opLogged(NOT_LANDED) });
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const b = buy(sc);
            await missUntil(sc, () => held.heldCount === 1, "the guard's token balance read");
            const p1 = must(walletSends(sc, 'bundle')[0], "walletSends(sc, 'bundle')[0]");
            const other = await walletElsewhere(sc, p1.tx.nonce, 'nonce-user');
            sc.node.mine({ include: [other] });
            await stepFor(1_000, 50);
            held.release();
            await stepUntilTrue(b.done, { what: 'the deliberate buy ending', maxSteps: 20_000 });
            expect(b.value()).toBeNull();
            expect(opEntries('buy.fallback.aborted.chain-truth', fromLog)).toEqual([
                expect.objectContaining({ tokensReceived: '0', latestNonce: p1.tx.nonce + 1, submittedNonce: p1.tx.nonce, nonceConsumed: true }),
            ]);
            expect(alerts(fromAlert).filter((m) => m.includes('chain-is-truth ABORT'))).toEqual([
                expect.stringContaining('nonce was consumed (a same-nonce tx landed)'),
            ]);
            expect(walletSends(sc, 'public')).toEqual([]);
        },
    );

    it(
        'pins 373:4 (true arm) and 388:34: the wallet balance dropped after the private leg (the floor no longer covered): the live affordability re-check aborts the public buy',
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            const held = sc.node.hold('eth_call', { to: sc.token, selector: 'balanceOf(address)', after: () => opLogged(NOT_LANDED) });
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const b = buy(sc);
            await missUntil(sc, () => held.heldCount === 1, "the guard's token balance read");
            sc.node.setBalance(sc.wallet.address, AMOUNT);
            await stepFor(1_000, 50);
            held.release();
            await stepUntilTrue(b.done, { what: 'the deliberate buy ending', maxSteps: 20_000 });
            expect(b.value()).toBeNull();
            const refused = opEntries('buy.fallback.affordability.refused', fromLog);
            expect(refused).toHaveLength(1);
            expect(String(must(refused[0], 'refused[0]').reason)).toContain('entry-exit-affordability (deliberate): wallet cannot guarantee an exit');
            expect(alerts(fromAlert).filter((m) => m.startsWith('*[DELIBERATE BUY → PUBLIC ABORTED]* live affordability re-check failed'))).toHaveLength(1);
            expect(walletSends(sc, 'public')).toEqual([]);
        },
    );

    it('pins 407:8 (true arm) and 408:114: the public quote answers a one-element array: aborted, nothing broadcast', { timeout: 120_000 }, async () => {
        const sc = await world();
        publicQuote(sc, (amountIn) => [amountIn]);
        const fromLog = recordedLogs().length;
        const b = buy(sc);
        await missUntil(sc, b.done, 'the deliberate buy ending');
        expect(b.value()).toBeNull();
        const failed = opEntries('buy.fallback.quote-failed', fromLog);
        expect(failed).toHaveLength(1);
        expect(String((must(failed[0], 'failed[0]').err as { message?: unknown }).message)).toContain(
            'getAmountsOut returned a malformed/short array (length 1)',
        );
        expect(walletSends(sc, 'public')).toEqual([]);
    });

    it("pins 430's FloorRefused arm: a public quote of 0 gives no floor: aborted, nothing broadcast", { timeout: 120_000 }, async () => {
        const sc = await world();
        publicQuote(sc, (amountIn) => [amountIn, 0n]);
        const fromLog = recordedLogs().length;
        const b = buy(sc);
        await missUntil(sc, b.done, 'the deliberate buy ending');
        expect(b.value()).toBeNull();
        expect(opEntries('buy.fallback.floor-refused', fromLog)).toEqual([expect.objectContaining({ reason: 'quote-zero', expectedOut: '0' })]);
        expect(walletSends(sc, 'public')).toEqual([]);
    });

    it(
        "pins 476:8 (false arm): the public leg's gas estimate fails: it throws as the send did (nothing public signed) and the run is decided from chain truth",
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            sc.node.failNext('eth_estimateGas', { to: sc.dex.routerAddress, selector: PUB_SWAP });
            const fromLog = recordedLogs().length;
            const b = buy(sc);
            await missUntil(sc, b.done, 'the deliberate buy ending');
            expect(opEntries('buy.fallback.public.submit', fromLog)).toEqual([]);
            expect(opEntries('buy.outcome.deciding', fromLog)).toEqual([expect.objectContaining({ kind: 'deliberate' })]);
            expect(walletSends(sc, 'public')).toEqual([]);
        },
    );

    it(
        "pins 476:8 (true arm): the public leg's gas estimate is above the chain maximum: skipped before anything public is signed",
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            const held = sc.node.hold('eth_call', { to: sc.token, selector: 'balanceOf(address)', after: () => opLogged(NOT_LANDED) });
            const fromLog = recordedLogs().length;
            const b = buy(sc);
            await missUntil(sc, () => held.heldCount === 1, "the guard's token balance read");
            sc.node.setFees({ estimateGas: 50_000_000n });
            held.release();
            await stepUntilTrue(b.done, { what: 'the deliberate buy ending', maxSteps: 20_000 });
            expect(b.value()).toBeNull();
            expect(opEntries('buy.skip.gas-above-max', fromLog)).toHaveLength(1);
            expect(opEntries('buy.fallback.public.submit', fromLog)).toEqual([]);
            expect(walletSends(sc, 'public')).toEqual([]);
        },
    );

    it(
        "pins 514:90 (the fee alert): the base fee rose above the buy's gas-price ceiling between the estimate and the public leg's fee read: alerted, nothing public sent",
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            const held = sc.node.hold('eth_estimateGas', { to: sc.dex.routerAddress, selector: PUB_SWAP });
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const b = buy(sc);
            await missUntil(sc, () => held.heldCount === 1, 'the public estimate');
            sc.node.mine({ include: [], baseFeePerGas: 150n * GWEI });
            await stepFor(1_000, 50);
            held.release();
            await blocksUntil(sc, b.done, 'the deliberate buy ending');
            expect(opEntries('buy.fallback.public.submit', fromLog)).toHaveLength(1);
            expect(opEntries('mev.fee.total-ceiling', fromLog).length).toBeGreaterThan(0);
            expect(alerts(fromAlert).some((m) => m.includes('ETH_MAX_GAS_PRICE_GWEI') || m.toLowerCase().includes('ceiling'))).toBe(true);
            expect(walletSends(sc, 'public')).toEqual([]);
        },
    );

    it(
        'pins 562:8 (true arm): the public buy is mined reverted (the price moved past its floor): it throws, nothing bought',
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            const fromLog = recordedLogs().length;
            const b = buy(sc);
            await missUntil(sc, () => walletSends(sc, 'public').length === 1 || b.done(), 'the public send');
            const pub = must(walletSends(sc, 'public')[0], "walletSends(sc, 'public')[0]");
            sc.node.setRead(sc.dex.routerAddress, PUB_SWAP, revertReason('UniswapV2Router: INSUFFICIENT_OUTPUT_AMOUNT'));
            sc.node.mine({ include: [pub.hash] });
            expect(sc.node.succeeded(pub.hash)).toBe(false);
            await blocksUntil(sc, b.done, 'the deliberate buy ending');
            expect(opEntries('buy.fallback.public.reverted', fromLog)).toEqual([expect.objectContaining({ txHash: pub.hash })]);
            expect(buyRows(sc, sc.token)).toEqual([]);
        },
    );

    it(
        'pins 544:57 and 544:135 (a re-signed public buy), 571:8 (true arm) and 581:23: the public buy stays unmined and is re-signed on its nonce; then another transaction of the wallet uses that nonce: nonce-consumed, nothing recorded, alerted with that transaction',
        { timeout: 180_000 },
        async () => {
            const sc = await world();
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const b = buy(sc);
            await missUntil(sc, () => walletSends(sc, 'public').length === 1 || b.done(), 'the public send');
            const pub = must(walletSends(sc, 'public')[0], "walletSends(sc, 'public')[0]");
            sc.node.neverMine(pub.hash);
            // Unmined past PUBLIC_TX_WAIT_MS: the settle re-signs it on the same nonce (its hash goes to the intent first).
            await blocksUntil(sc, () => walletSends(sc, 'public').length === 2, 'the stuck public buy re-signed', 120_000);
            const replacement = must(walletSends(sc, 'public')[1], "walletSends(sc, 'public')[1]");
            expect(replacement.tx.nonce).toBe(pub.tx.nonce);
            sc.node.neverMine(replacement.hash);
            const intentRow = sc.graph.db.prepare("SELECT signed_hashes FROM buy_intents WHERE source = 'deliberate'").get() as { signed_hashes: string };
            expect((JSON.parse(intentRow.signed_hashes) as Array<{ hash: string }>).map((h) => h.hash)).toContain(replacement.hash);
            const other = await walletElsewhere(sc, pub.tx.nonce, 'public-nonce-user');
            sc.node.mine({ include: [other] });
            await blocksUntil(sc, b.done, 'the deliberate buy ending');
            expect(b.value()).toBeNull();
            expect(opEntries('buy.fallback.public.nonce-consumed', fromLog)).toEqual([expect.objectContaining({ nonce: pub.tx.nonce, consumedBy: other })]);
            expect(alerts(fromAlert).filter((m) => m.startsWith('*[DELIBERATE BUY → PUBLIC NOT CONFIRMED]*'))).toEqual([
                expect.stringContaining(`consumed by ${other}, which is not this buy`),
            ]);
            expect(buyRows(sc, sc.token)).toEqual([]);
        },
    );

    it(
        "pins 581:42: the public buy's nonce is used by a transaction older than the settle's scan window: nonce-consumed with no hash, alerted as one the bot could not find",
        { timeout: 180_000 },
        async () => {
            const sc = await world();
            const settle = await import('../../../src/submission/txSettle.ts');
            const fromAlert = recordedAlerts().length;
            const b = buy(sc);
            await missUntil(sc, () => walletSends(sc, 'public').length === 1 || b.done(), 'the public send');
            const pub = must(walletSends(sc, 'public')[0], "walletSends(sc, 'public')[0]");
            sc.node.neverMine(pub.hash);
            const other = await walletElsewhere(sc, pub.tx.nonce, 'old-nonce-user');
            sc.node.mine({ include: [other] });
            for (let i = 0; i < settle.MAX_SCAN_BLOCKS + 4; i++) sc.node.mine({ include: [] });
            await blocksUntil(sc, b.done, 'the deliberate buy ending');
            expect(b.value()).toBeNull();
            expect(alerts(fromAlert).filter((m) => m.startsWith('*[DELIBERATE BUY → PUBLIC NOT CONFIRMED]*'))).toEqual([
                expect.stringContaining('consumed by a transaction the bot could not find, which is not this buy'),
            ]);
        },
    );

    it(
        'pins 589:12 (true arm): the private attempt at the pinned nonce is included late, reverted, while the public leg settles: the lost race bought nothing and the run throws',
        { timeout: 180_000 },
        async () => {
            const sc = await world();
            const fromLog = recordedLogs().length;
            const b = buy(sc);
            await stepUntilTrue(() => walletSends(sc, 'bundle').length === 1, { what: 'the private attempt', maxSteps: 20_000 });
            const p1 = must(walletSends(sc, 'bundle')[0], "walletSends(sc, 'bundle')[0]");
            await stepFor(12_000);
            sc.node.mine({ include: [] });
            await stepUntilTrue(() => walletSends(sc, 'public').length === 1 || b.done(), { what: 'the public send', maxSteps: 30_000 });
            const pub = must(walletSends(sc, 'public')[0], "walletSends(sc, 'public')[0]");
            expect(pub.tx.nonce).toBe(p1.tx.nonce);
            sc.node.setRead(sc.dex.routerAddress, PRIV_SWAP, REVERT_EMPTY);
            expect(p1.targetBlocks).toContain(sc.node.head + 1);
            sc.node.mine({ include: [p1.hash] });
            expect(sc.node.succeeded(p1.hash)).toBe(false);
            await blocksUntil(sc, b.done, 'the deliberate buy ending');
            expect(opEntries('buy.fallback.private-late.reverted', fromLog)).toEqual([expect.objectContaining({ txHash: p1.hash, nonce: p1.tx.nonce })]);
            expect(sc.node.statusOf(pub.hash)).not.toBe('mined');
            expect(buyRows(sc, sc.token)).toEqual([]);
        },
    );

    it(
        "pins 256:8 (true arm), 259:31, 272:12 (true arm) and 277:29: the private attempt was mined but the node's receipt index lagged through the strategy's reads; the guard's reconciliation sees it: the public buy is aborted and the late landing recorded and re-checked",
        { timeout: 180_000 },
        async () => {
            const sc = await world();
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const b = buy(sc);
            await stepUntilTrue(() => walletSends(sc, 'bundle').length === 1, { what: 'the private attempt', maxSteps: 20_000 });
            const p1 = must(walletSends(sc, 'bundle')[0], "walletSends(sc, 'bundle')[0]");
            await stepFor(12_000);
            sc.node.mine({ include: [p1.hash] });
            let lag = sc.node.hideReceipt(p1.hash, 10_000);
            await blocksUntil(sc, () => opLogged(NOT_LANDED) || b.done(), 'the private leg reporting not landed');
            expect(lag.hidden).toBeGreaterThan(0);
            lag = sc.node.hideReceipt(p1.hash, 1);
            await blocksUntil(sc, b.done, 'the deliberate buy ending');
            expect(b.value()).toBe(p1.hash);
            expect(opEntries('buy.fallback.aborted.late-land', fromLog)).toEqual([expect.objectContaining({ txHash: p1.hash })]);
            expect(alerts(fromAlert).filter((m) => m.startsWith('*[DELIBERATE BUY GUARD]* private buy landed late'))).toHaveLength(1);
            expect(buyRows(sc, sc.token)).toEqual([expect.objectContaining({ tx_hash: p1.hash })]);
            expect(walletSends(sc, 'public')).toEqual([]);
            await waitAntiRugArmed(sc);
        },
    );

    it(
        "pins 288:8 (true arm): the private attempt was mined but its receipt stays out of the node's index while the nonce moved: the guard reads landed-not-ours and fails closed (no public buy)",
        { timeout: 180_000 },
        async () => {
            const sc = await world();
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const b = buy(sc);
            await stepUntilTrue(() => walletSends(sc, 'bundle').length === 1, { what: 'the private attempt', maxSteps: 20_000 });
            const p1 = must(walletSends(sc, 'bundle')[0], "walletSends(sc, 'bundle')[0]");
            await stepFor(12_000);
            sc.node.mine({ include: [p1.hash] });
            sc.node.hideReceipt(p1.hash, 100_000);
            await blocksUntil(sc, b.done, 'the deliberate buy ending');
            expect(opEntries('buy.fallback.failsafe.inconclusive', fromLog)).toEqual([
                expect.objectContaining({ signedTxHash: p1.hash, outcome: 'landed-not-ours' }),
            ]);
            expect(alerts(fromAlert).filter((m) => m.includes('private buy inclusion is INCONCLUSIVE (landed-not-ours)'))).toHaveLength(1);
            expect(walletSends(sc, 'public')).toEqual([]);
        },
    );

    it(
        'pins 227:8 (false arm): an anti-rug exit of a held position is queued while the private leg escalates: the private leg yields once its attempt can no longer land; the deliberate buy gives up (no public leg)',
        { timeout: 240_000 },
        async () => {
            // The default 45 s confirm window: the bound within which the head passes the attempt's last target block
            // (3 blocks of 12 s), so the escalation can yield (with 5 s it defers the yield; see the 27-24 notes).
            const sc = await world({ ETH_ANTIRUG_LIVE_EXECUTE: 'true', DELIBERATE_BUY_PRIVATE_ATTEMPTS: '2', MEV_CONFIRM_WINDOW_MS: '45000' });
            const pos = await heldPosition(sc);
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            // The router executes the anti-rug sell (the relay's bundle simulation and the estimate run it), as
            // fixtures/AUD-TX-002-two-tokens.ts serves it.
            sc.node.setRead(sc.dex.routerAddress, 'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)', '0x');
            // Past SNIPE_COOLDOWN_MS since the held buy, so the deliberate buy passes the bot's guards.
            await driveChain(sc, { mode: 'land', until: () => false, what: 'past the cooldown', maxVirtualMs: 31_000 }).catch(() => undefined);
            const tb = secondLaunch(sc);
            sc.node.setRead(tb.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [tb.pair]));
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const b = buy(sc, tb.token, tb.dex);
            const bBundles = (): Submitted[] =>
                sc.node.submitted.slice(fromSubmit).filter((s) => s.route === 'bundle' && s.tx.to?.toLowerCase() === tb.dex.routerAddress.toLowerCase());
            await stepUntilTrue(() => bBundles().length === 1, { what: 'the first private attempt', maxSteps: 20_000 });
            const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger.ts');
            let exitDone = false;
            triggerAntiRugExit(sc.ctx, sc.dex, sc.token, null, { kind: 'trade', tradeId: pos.tradeId }, RUG).then(
                () => (exitDone = true),
                () => (exitDone = true),
            );
            await missUntil(sc, b.done, 'the deliberate buy ending');
            expect(b.value()).toBeNull();
            expect(bBundles()).toHaveLength(1);
            expect(opEntries('buy.preempted-by-antirug', fromLog)).toEqual([expect.objectContaining({ token: tb.token })]);
            expect(opEntries(NOT_LANDED, fromLog)).toEqual([]);
            expect(walletSends(sc, 'public').filter((s) => s.tx.to?.toLowerCase() === tb.dex.routerAddress.toLowerCase())).toEqual([]);
            await driveChain(sc, { mode: 'land', until: () => exitDone, what: 'the anti-rug exit ending', maxVirtualMs: 300_000 });
        },
    );

    it(
        "pins 119:20 (the cancel arm): on BSC the private bloXroute attempt stays open, so its nonce is cancelled by the bot's own 0-value transfer, recorded in the intent as a cancel; the public leg is then pinned to that used nonce and refused by the node (finding F27-BUY-001)",
        { timeout: 240_000 },
        async () => {
            const sc = await world({}, 'bsc');
            sc.node.setBalance(sc.wallet.address, parseEther('10'));
            const w = sc.wallet.address.toLowerCase();
            const cancels = (): Submitted[] =>
                sc.node.submitted.filter((s) => s.route === 'public' && (s.tx.from ?? '').toLowerCase() === w && (s.tx.to ?? '').toLowerCase() === w);
            const fromLog = recordedLogs().length;
            const b = buy(sc);
            const end = Date.now() + 240_000;
            let next = Date.now() + 3_000;
            while (!b.done()) {
                if (Date.now() >= end) throw new Error('the BSC deliberate buy did not end');
                await stepFor(250, 50);
                if (Date.now() >= next) {
                    const include = cancels()
                        .filter((s) => s.status === 'accepted')
                        .map((s) => s.hash);
                    const pubs = walletSends(sc, 'public')
                        .filter((s) => s.status === 'accepted')
                        .map((s) => s.hash);
                    sc.node.mine({ include: [...include, ...pubs] });
                    next = Date.now() + 3_000;
                }
            }
            expect(cancels()).toHaveLength(1);
            const cancel = must(cancels()[0], 'cancels()[0]');
            expect(sc.node.statusOf(cancel.hash)).toBe('mined');
            const row = sc.graph.db.prepare("SELECT state, resolution_reason, signed_hashes FROM buy_intents WHERE source = 'deliberate'").get() as {
                state: string;
                resolution_reason: string;
                signed_hashes: string;
            };
            expect(JSON.parse(row.signed_hashes)).toEqual(
                expect.arrayContaining([expect.objectContaining({ hash: cancel.hash, nonce: cancel.tx.nonce, cancel: true })]),
            );
            expect(opEntries('bloxroute.cancel.mined', fromLog)).toHaveLength(1);
            expect(opEntries(NOT_LANDED, fromLog)).toHaveLength(1);
            expect(opEntries('buy.fallback.public.submit', fromLog)).toHaveLength(1);
            expect(row).toMatchObject({ state: 'not-landed', resolution_reason: `cancelled: ${cancel.hash}` });
            expect(buyRows(sc, sc.token)).toEqual([]);
            const err = b.error();
            // Finding AUD-BUY-069, alias F27-BUY-001: today's value, asserted plainly; the knownBug proof is
            // test/realpath/triage/AUD-BUY-069.test.ts (D-43).
            expect({ publicBuySent: walletSends(sc, 'public').length > 0, refusedByNode: String(err).includes('nonce has already been used') }).toStrictEqual({
                publicBuySent: false,
                refusedByNode: true,
            });
        },
    );

    it(
        "pins 220:8 (true arm): the private build's gas estimate is above the chain maximum: refused before anything is signed (no public leg)",
        { timeout: 60_000 },
        async () => {
            const sc = await world();
            sc.node.setFees({ estimateGas: 50_000_000n });
            const fromLog = recordedLogs().length;
            const b = buy(sc);
            await stepUntilTrue(b.done, { what: 'the deliberate buy ending', maxSteps: 20_000 });
            expect(String(b.error())).toContain('exceeds the chain maxGasLimit');
            expect(opEntries('buy.skip.gas-above-max', fromLog)).toHaveLength(1);
            expect(opEntries(NOT_LANDED, fromLog)).toEqual([]);
            expect(sc.node.submitted).toHaveLength(0);
        },
    );

    it(
        'pins 227:8 (true arm): the bot is paused before the deliberate buy: the signing-time check inside the private lock refuses it and the refusal is rethrown (no intent, nothing sent)',
        { timeout: 60_000 },
        async () => {
            const sc = await world();
            sc.graph.dbModule.setPauseState.run(Math.floor(Date.now() / 1000), 'manual', 'characterization deliberate pause');
            const b = buy(sc);
            await stepUntilTrue(b.done, { what: 'the deliberate buy ending', maxSteps: 20_000 });
            expect((b.error() as Error).name).toBe('DeliberateBuyRefused');
            expect(String(b.error())).toContain('pause');
            expect(intents(sc)).toEqual([]);
            expect(sc.node.submitted).toHaveLength(0);
        },
    );

    it(
        "pins 589:12 (false arm): the private attempt at the pinned nonce is included late (status 1) while the public leg settles: the lost race is the buy's own landing, recorded under the private hash",
        { timeout: 180_000 },
        async () => {
            const sc = await world();
            const fromLog = recordedLogs().length;
            const b = buy(sc);
            await stepUntilTrue(() => walletSends(sc, 'bundle').length === 1, { what: 'the private attempt', maxSteps: 20_000 });
            const p1 = must(walletSends(sc, 'bundle')[0], "walletSends(sc, 'bundle')[0]");
            await stepFor(12_000);
            sc.node.mine({ include: [] });
            await stepUntilTrue(() => walletSends(sc, 'public').length === 1 || b.done(), { what: 'the public send', maxSteps: 30_000 });
            const pub = must(walletSends(sc, 'public')[0], "walletSends(sc, 'public')[0]");
            expect(p1.targetBlocks).toContain(sc.node.head + 1);
            sc.node.mine({ include: [p1.hash] });
            await blocksUntil(sc, b.done, 'the deliberate buy ending');
            expect(b.value()).toBe(p1.hash);
            expect(opEntries('buy.fallback.public.lost-to-private', fromLog)).toEqual([expect.objectContaining({ txHash: p1.hash, nonce: p1.tx.nonce })]);
            expect(sc.node.statusOf(pub.hash)).not.toBe('mined');
            expect(buyRows(sc, sc.token)).toEqual([expect.objectContaining({ tx_hash: p1.hash })]);
            await waitAntiRugArmed(sc);
        },
    );

    it(
        "pins 117:18 and 123:8 (the takeover arms), 544:88, 552:8 (true arm) and 627:8 (the preempted arm): an anti-rug exit of a held position takes the settling public buy's nonce over and its sell mines: the takeover hash is in the intent, the buy is reported preempted and rethrown",
        { timeout: 300_000 },
        async () => {
            const w = await heldTAndDeliberatePublic();
            const { sc } = w;
            const fromLog = recordedLogs().length;
            const d = await dispatchEthAntiRug(w);
            await driveEth(sc, { forMs: TAKEOVER_WINDOW_MS, held: w.held, mode: 'land', until: () => d.settled() && w.buyResult() !== undefined });
            expect(d.result()).toBe(true);
            const row = sc.graph.db.prepare("SELECT state, resolution_reason, signed_hashes FROM buy_intents WHERE source = 'deliberate'").get() as {
                state: string;
                resolution_reason: string;
                signed_hashes: string;
            };
            const takeovers = (JSON.parse(row.signed_hashes) as Array<{ hash: string; takeover?: { by: string } }>).filter((h) => h.takeover);
            expect(takeovers).toEqual([expect.objectContaining({ takeover: { by: 'antirug.sell' } })]);
            expect(opEntries('buy.preempted-by-antirug', fromLog)).toHaveLength(1);
            expect(row.state).toBe('not-landed');
            expect(row.resolution_reason).toBe(`preempted-by-antirug: ${must(takeovers[0], 'takeovers[0]').hash}`);
            expect(sc.node.statusOf(w.publicSend.hash)).not.toBe('mined');
        },
    );
});
