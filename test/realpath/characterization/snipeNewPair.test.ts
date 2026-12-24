// test/realpath/characterization/snipeNewPair.test.ts
// Phase 27 plan 27-24 Task 3 (STRUCT-06, AC-16): characterization pins for snipeNewPair
// (src/execution/snipeV2.ts 57-472), written before its break-up (27-32). Each test mines a real V2 launch on the
// real-path harness (the deployer's signed addLiquidityETH with the factory's real PairCreated) and calls the
// bot's own V2 handler, handleNewPairForChain, with that event's token0, token1 and pair, as the V2 listener
// does; it asserts what today's code does: the relay and node calls (a bundle or none), the trades and buy_intents
// rows, the alerts and the log ops.
//
// Branch lines pinned here (ids of src/execution/snipeV2.ts at the 27-23 measurement): 70:4, 122:47, 122:70,
// 294:8, 367:12; and, so the pin set stays this one file, every other arm, operand and nested function of the span
// the rest of the suite reached (66, 68 and 190 both arms, 70's false arm, 83, 92, 106, 122's false arm, 208 and
// its six operands, 255, 280's catch, 294's false arm, 309, 367's false arm, 386's left operand, 457 both arms, the
// build closure at 345). Not pinned: 386:32 (`realHash ?? 'mev_bundle'` right operand), a not-reachable candidate
// for the operator: submitBuyTx returns the strategy's Promise<string>, and every strategy returns a signed or
// reconciled hash or throws (see the 27-24 notes).
//
// Direct calls: 66:8's true arm calls the handler with a pair that has no wrapped-native side, and 70:4's true arm
// calls it again with the launch's own event after the buy (a re-delivered PairCreated, as a socket reconnect's
// factory rescan delivers it); the listener forwards both exactly so.
//
// The world: an ETH uniswap-v2 scenario (Flashbots), whose token sorts below WETH (token0 = the token); 68:44 and
// 190:72's other arms come from a second launch of a token that sorts above WETH (fixtures/AUD-TX-003-second-launch,
// on sushiswap-v2). Faults only at the IO edge: the HoneypotChecker's answer, a token limit read, a failed
// getCode, a failed or held router quote, a low wallet balance, a failed balance read after the row, a relay that
// never includes the bundle, and the dashboard's Pause written through the bot's own statement.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Interface, getAddress, parseEther } from 'ethers';
import { encodeResult, labelAddress, revertWith } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { driveChain } from '../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { msgLogged, opEntries, settleApproveAtBuy, waitAntiRugArmed } from '../triage/fixtures/AUD-EXIT-002-position.ts';
import { secondLaunch } from '../triage/fixtures/AUD-TX-003-second-launch.ts';
import { must } from '../../helpers/must.ts';

const CHECKER = new Interface(['error RoundtripResult(uint256 buyTaxBps, uint256 sellTaxBps, uint8 status)', 'error BuyFailed(string reason)']);
const GET_AMOUNTS_OUT = 'getAmountsOut(uint256,address[])';
const SAFETY_PASSED = 'All safety checks passed, buying';

async function world(overrides?: Record<string, string>): Promise<Scenario<'v2'>> {
    return await createScenario({ chain: 'eth', dexType: 'v2', overrides });
}

/** Mine a launch and return its PairCreated token0 and token1. */
async function launch(fire: () => Promise<{ log: { topics: string[] } }>): Promise<[string, string]> {
    const l = await fire();
    return [getAddress('0x' + must(l.log.topics[1], 'l.log.topics[1]').slice(26)), getAddress('0x' + must(l.log.topics[2], 'l.log.topics[2]').slice(26))];
}

/** The bot's V2 handler on the scenario launch, as the listener calls it. */
function handle(sc: Scenario<'v2'>, t0: string, t1: string, dex = sc.dex, pair = sc.pair): Promise<string> {
    return sc.graph.bot.handleNewPairForChain(sc.ctx, dex, t0, t1, pair);
}

function pause(sc: Scenario, why: string): void {
    sc.graph.dbModule.setPauseState.run(Math.floor(Date.now() / 1000), 'manual', why);
}

function bundles(sc: Scenario): number {
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.submitted.filter((s) => s.route === 'bundle' && (s.tx.from ?? '').toLowerCase() === wallet).length;
}

function buyRows(sc: Scenario): Array<{ id: number; token: string; tx_hash: string; status: string }> {
    return sc.graph.db.prepare("SELECT id, token, tx_hash, status FROM trades WHERE action = 'buy' ORDER BY id").all() as Array<{
        id: number;
        token: string;
        tx_hash: string;
        status: string;
    }>;
}

function intentStates(sc: Scenario): string[] {
    return (sc.graph.db.prepare('SELECT state FROM buy_intents ORDER BY id').all() as Array<{ state: string }>).map((r) => r.state);
}

function alerts(from: number): string[] {
    return recordedAlerts()
        .slice(from)
        .map((a) => a.message);
}

/** Let the handler's bundle land one slot after it reached the relay, and return the handler's outcome. */
async function landBuy(sc: Scenario<'v2'>, p: Promise<string>, nth = 1): Promise<string> {
    await stepUntilTrue(() => bundles(sc) === nth, { what: 'the buy bundle reaching the relay', maxSteps: 20_000 });
    const buy = must(sc.node.submitted.filter((s) => s.route === 'bundle').at(-1), "sc.node.submitted.filter((s) => s.route === 'bundle').at(-1)");
    await stepFor(12_000);
    sc.node.mine({ include: [buy.hash] });
    return stepUntil(p, { maxSteps: 20_000 });
}

describe('snipeNewPair characterization (src/execution/snipeV2.ts 57-472)', () => {
    it(
        'pins the bought path (66, 70, 83, 92, 106 and 208 false arms with every 208 operand, 68:58 and 190:113, 255, 294, 309 and 367 false arms, 386:20, the build closure) and 70:4 (true arm): the launch is bought, recorded and armed; the same PairCreated delivered again finds the token already sniped',
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            const [t0, t1] = await launch(() => sc.fireNewPair());
            expect(t0.toLowerCase()).toBe(sc.token.toLowerCase());
            const fromAlert = recordedAlerts().length;
            expect(await landBuy(sc, handle(sc, t0, t1))).toBe('evaluated');
            await waitAntiRugArmed(sc);
            const rows = buyRows(sc);
            expect(rows).toEqual([
                expect.objectContaining({ token: sc.token.toLowerCase(), tx_hash: must(sc.node.submitted[0], 'sc.node.submitted[0]').hash, status: 'pending' }),
            ]);
            expect(intentStates(sc)).toEqual(['landed']);
            expect(alerts(fromAlert).some((m) => m.startsWith('*New Token Detected!*'))).toBe(true);
            expect(alerts(fromAlert).some((m) => m.startsWith('*Buy TX sent via flashbots*'))).toBe(true);
            // The same event again: already sniped, alerted, nothing sent.
            const fromAgain = recordedAlerts().length;
            const sent = sc.node.submitted.length;
            expect(await stepUntil(handle(sc, t0, t1), { maxSteps: 20_000 })).toBe('evaluated');
            expect(msgLogged('Already sniped token, skipping')).toBe(true);
            expect(alerts(fromAgain)).toEqual([`*Already sniped token:* \`${t0}\``]);
            expect(sc.node.submitted.length).toBe(sent);
            expect(buyRows(sc)).toHaveLength(1);
        },
    );

    it(
        'pins 68:44 and 190:72 (the WETH-first arms): a token that sorts above WETH (token0 = WETH) is bought through its own pair',
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            const b = secondLaunch(sc);
            const [t0, t1] = await launch(() => b.fire());
            expect(t0.toLowerCase()).toBe(sc.weth.toLowerCase());
            const fromLog = recordedLogs().length;
            expect(await landBuy(sc, handle(sc, t0, t1, b.dex, b.pair))).toBe('evaluated');
            await settleApproveAtBuy(sc, { fromLog });
            expect(buyRows(sc)).toEqual([expect.objectContaining({ token: b.token.toLowerCase(), status: 'pending' })]);
        },
    );

    it('pins 66:8 (true arm): a pair with no wrapped-native side is skipped before any read', { timeout: 60_000 }, async () => {
        const sc = await world();
        const other = labelAddress('char-snipe-v2.other-token');
        const fromLog = recordedLogs().length;
        expect(await stepUntil(handle(sc, sc.token, other), { maxSteps: 2_000 })).toBe('evaluated');
        expect(opEntries('buy.skip.pair-not-wrapped-native', fromLog)).toEqual([expect.objectContaining({ route: 'v2', pair: sc.pair })]);
        expect(sc.node.callLog.filter((c) => c.method === 'eth_call')).toHaveLength(0);
    });

    it(
        'pins 83:4 (true arm): the risk gate refuses the snipe (above MAX_POSITION_SIZE): skipped transient, alerted, nothing sent',
        { timeout: 60_000 },
        async () => {
            const sc = await world({ MAX_POSITION_SIZE: '0.001' });
            const [t0, t1] = await launch(() => sc.fireNewPair());
            const fromAlert = recordedAlerts().length;
            expect(await stepUntil(handle(sc, t0, t1), { maxSteps: 2_000 })).toBe('skipped-transient');
            expect(msgLogged('Risk check failed, skipping snipe')).toBe(true);
            expect(alerts(fromAlert)).toEqual([`*Risk: Position size 0.01 exceeds max 0.001* -- skipping \`${t0}\``]);
            expect(sc.node.submitted).toHaveLength(0);
        },
    );

    it("pins 92:4 (true arm): the token's code cannot be read (getCode fails): treated as known bad, alerted, nothing sent", { timeout: 60_000 }, async () => {
        const sc = await world();
        const [t0, t1] = await launch(() => sc.fireNewPair());
        sc.node.failNext('eth_getCode', { to: sc.token });
        const fromAlert = recordedAlerts().length;
        expect(await stepUntil(handle(sc, t0, t1), { maxSteps: 2_000 })).toBe('evaluated');
        expect(alerts(fromAlert)).toEqual([`*Known bad token or creator* \`${t0}\``]);
        expect(sc.node.submitted).toHaveLength(0);
    });

    it(
        'pins 106:8 (true arm), 122:47 and 122:70 (both operands, the true arm): a round trip above the tax limits is unsafe, and the skip alert carries both taxes',
        { timeout: 60_000 },
        async () => {
            const sc = await world();
            sc.node.setRead(sc.checker, 'checkV2(address,address,uint256)', () =>
                revertWith(CHECKER.encodeErrorResult('RoundtripResult', [9_000n, 9_500n, 7])),
            );
            const [t0, t1] = await launch(() => sc.fireNewPair());
            const fromAlert = recordedAlerts().length;
            expect(await stepUntil(handle(sc, t0, t1), { maxSteps: 2_000 })).toBe('evaluated');
            expect(msgLogged('Honeypot gate blocked V2 snipe')).toBe(true);
            const skip = alerts(fromAlert);
            expect(skip).toHaveLength(1);
            expect(skip[0]).toContain(`*SKIP* \`${t0}\` -- unsafe (buy-tax-exceeded) tax: buy 9000bps sell 9500bps`);
            expect(sc.node.submitted).toHaveLength(0);
        },
    );

    it(
        'pins 122:70 (false arm): a round trip whose buy reverts is unsafe with no tax figures, and the skip alert carries none',
        { timeout: 60_000 },
        async () => {
            const sc = await world();
            sc.node.setRead(sc.checker, 'checkV2(address,address,uint256)', () => revertWith(CHECKER.encodeErrorResult('BuyFailed', ['trading closed'])));
            const [t0, t1] = await launch(() => sc.fireNewPair());
            const fromAlert = recordedAlerts().length;
            expect(await stepUntil(handle(sc, t0, t1), { maxSteps: 2_000 })).toBe('evaluated');
            const skip = alerts(fromAlert);
            expect(skip).toHaveLength(1);
            expect(skip[0]).toContain(`*SKIP* \`${t0}\` -- unsafe (`);
            expect(skip[0]).not.toContain('tax:');
            expect(sc.node.submitted).toHaveLength(0);
        },
    );

    it(
        'pins 208:8 (true arm): a token with a 0.0000001% max-wallet limit fails the safety bank: skipped with no New Token alert',
        { timeout: 60_000 },
        async () => {
            const sc = await world();
            sc.node.setRead(sc.token, 'maxWalletAmount()', encodeResult(['uint256'], [1n]));
            const [t0, t1] = await launch(() => sc.fireNewPair());
            const fromAlert = recordedAlerts().length;
            expect(await stepUntil(handle(sc, t0, t1), { maxSteps: 2_000 })).toBe('evaluated');
            expect(
                recordedLogs().some(
                    (l) => l.msg === 'Safety checks failed, skipping' && (l.obj?.checks as { hasLimits?: boolean } | undefined)?.hasLimits === true,
                ),
            ).toBe(true);
            expect(alerts(fromAlert).some((m) => m.startsWith('*New Token Detected!*'))).toBe(false);
            expect(sc.node.submitted).toHaveLength(0);
        },
    );

    it('pins 255:8 (true arm): the bot is paused before the snipe: CP1 aborts after the safety bank, before the quote', { timeout: 60_000 }, async () => {
        const sc = await world();
        const [t0, t1] = await launch(() => sc.fireNewPair());
        pause(sc, 'characterization cp1');
        const fromLog = recordedLogs().length;
        expect(await stepUntil(handle(sc, t0, t1), { maxSteps: 2_000 })).toBe('evaluated');
        expect(opEntries('killswitch.cp1', fromLog)).toEqual([expect.objectContaining({ token: t0, reason: 'global-pause' })]);
        expect(sc.node.callLog.some((c) => c.method === 'eth_call' && c.to === sc.dex.routerAddress.toLowerCase() && c.selector === '0xd06ca61f')).toBe(false);
        expect(sc.node.submitted).toHaveLength(0);
    });

    it("pins 280's catch: the router quote fails after the safety bank: no floor, skipped with an alert, nothing sent", { timeout: 60_000 }, async () => {
        const sc = await world();
        const [t0, t1] = await launch(() => sc.fireNewPair());
        sc.node.failNext('eth_call', { to: sc.dex.routerAddress, selector: GET_AMOUNTS_OUT, after: () => msgLogged(SAFETY_PASSED) });
        const fromLog = recordedLogs().length;
        expect(await stepUntil(handle(sc, t0, t1), { maxSteps: 2_000 })).toBe('evaluated');
        expect(opEntries('buy.skip.no-floor', fromLog)).toEqual([expect.objectContaining({ route: 'v2' })]);
        expect(sc.node.submitted).toHaveLength(0);
    });

    it('pins 294:8 (true arm): Pause pressed while the quote is in flight: CP2 discards the built buy before submit', { timeout: 60_000 }, async () => {
        const sc = await world();
        const [t0, t1] = await launch(() => sc.fireNewPair());
        const held = sc.node.hold('eth_call', { to: sc.dex.routerAddress, selector: GET_AMOUNTS_OUT, after: () => msgLogged(SAFETY_PASSED) });
        const fromLog = recordedLogs().length;
        const p = handle(sc, t0, t1);
        await stepUntilTrue(() => held.heldCount === 1, { what: 'the quote parked at the node' });
        pause(sc, 'characterization cp2');
        held.release();
        expect(await stepUntil(p, { maxSteps: 2_000 })).toBe('evaluated');
        expect(opEntries('killswitch.cp1', fromLog)).toEqual([]);
        expect(opEntries('killswitch.cp2', fromLog)).toEqual([expect.objectContaining({ token: t0, reason: 'global-pause' })]);
        expect(sc.node.submitted).toHaveLength(0);
        expect(intentStates(sc)).toEqual([]);
    });

    it('pins 309:8 (true arm): a wallet that cannot afford the buy and its exit is refused at the entry gate: nothing sent', { timeout: 60_000 }, async () => {
        const sc = await world();
        sc.node.setBalance(sc.wallet.address, parseEther(sc.ctx.chain.snipeAmount));
        const [t0, t1] = await launch(() => sc.fireNewPair());
        const fromLog = recordedLogs().length;
        expect(await stepUntil(handle(sc, t0, t1), { maxSteps: 2_000 })).toBe('evaluated');
        expect(opEntries('entry.exit-affordability.refused', fromLog)).toHaveLength(1);
        expect(sc.node.submitted).toHaveLength(0);
        expect(intentStates(sc)).toEqual([]);
    });

    it(
        'pins 367:12 (true arm): Pause pressed after the bundle reached the relay: CP3 logs it and the landed buy is still recorded and armed',
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            const [t0, t1] = await launch(() => sc.fireNewPair());
            const fromLog = recordedLogs().length;
            const p = handle(sc, t0, t1);
            await stepUntilTrue(() => bundles(sc) === 1, { what: 'the buy bundle reaching the relay', maxSteps: 20_000 });
            pause(sc, 'characterization cp3');
            expect(await landBuy(sc, p)).toBe('evaluated');
            expect(opEntries('killswitch.cp3', fromLog)).toEqual([expect.objectContaining({ token: t0, reason: 'global-pause-after-submit' })]);
            expect(buyRows(sc)).toEqual([expect.objectContaining({ tx_hash: must(sc.node.submitted[0], 'sc.node.submitted[0]').hash, status: 'pending' })]);
            expect(intentStates(sc)).toEqual(['landed']);
            await waitAntiRugArmed(sc);
        },
    );

    it(
        'pins 457:12 (false arm): a bundle no builder includes: the snipe fails clean (no trades row, the intent not landed)',
        { timeout: 180_000 },
        async () => {
            const sc = await world();
            const [t0, t1] = await launch(() => sc.fireNewPair());
            const fromAlert = recordedAlerts().length;
            let settled = false;
            const p = handle(sc, t0, t1).finally(() => (settled = true));
            await driveChain(sc, { mode: 'miss', until: () => settled, what: 'the snipe settling', maxVirtualMs: 600_000 });
            expect(await p).toBe('evaluated');
            expect(buyRows(sc)).toEqual([]);
            expect(intentStates(sc)).toEqual(['not-landed']);
            expect(alerts(fromAlert).some((m) => m.startsWith('*TX failed* for'))).toBe(true);
        },
    );

    it(
        "pins 457:12 (true arm): the wallet's token balance read fails after the trades row: a bookkeeping error, the row stays open and the position is armed",
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            const [t0, t1] = await launch(() => sc.fireNewPair());
            sc.node.failNext('eth_call', { to: sc.token, selector: 'balanceOf(address)', after: () => msgLogged('MEV bundle submitted') });
            const fromLog = recordedLogs().length;
            expect(await landBuy(sc, handle(sc, t0, t1))).toBe('evaluated');
            const rows = buyRows(sc);
            expect(rows).toEqual([expect.objectContaining({ tx_hash: must(sc.node.submitted[0], 'sc.node.submitted[0]').hash, status: 'pending' })]);
            expect(opEntries('buy.outcome.bookkeeping-error', fromLog)).toEqual([expect.objectContaining({ tradeId: must(rows[0], 'rows[0]').id, token: t0 })]);
            await waitAntiRugArmed(sc);
        },
    );
});
