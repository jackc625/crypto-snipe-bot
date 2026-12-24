// test/realpath/characterization/snipeNewV3Pool.test.ts
// Phase 27 plan 27-24 Task 3 (STRUCT-06, AC-16): characterization pins for snipeNewV3Pool
// (src/execution/snipeV3.ts 79-508), written before its break-up (27-32). Each test mines a real V3 launch on the
// real-path harness (the deployer's signed create-and-mint through the position manager, with the factory's real
// PoolCreated and the pool's Mint in the same block) and calls the bot's own V3 handler, handleNewV3PoolForChain,
// with that event's token0, token1, fee, pool and block, as the V3 listener does; it asserts what today's code
// does: the relay and node calls (a bundle or none), the trades and buy_intents rows, the alerts and the log ops.
//
// Branch lines pinned here (ids of src/execution/snipeV3.ts at the 27-23 measurement): 96:4, 106:4, 118:4, 136:4,
// 170:47, 170:70, 288:8, 355:12, 372:8, 421:12, 506:37; and, so the pin set stays this one file, every other arm,
// operand and nested function of the span the rest of the suite reached (91, 93 both arms, 117 both arms, 126,
// 153, 170's false arm, 184 and its operands, 248 and its operands, 313's catch, 440's left operand, 493 both arms,
// 506's left operand, the build closure at 402). Not pinned: 440:32 (`realHash ?? 'mev_bundle'` right operand), a
// not-reachable candidate for the operator, as snipeV2's 386:32 (see the 27-24 notes).
//
// Direct calls: 91:8's true arm calls the handler with a pool that has no wrapped-native side; 96:4's true arm calls
// it again with the launch's own event after the buy (a re-delivered PoolCreated); 117's 'present' arm passes the
// handler's own liquidity argument as the Telegram alpha path does (a pool judged on its current liquidity); 118:4
// calls it for a pool whose PoolCreated block holds no Mint and no Mint follows (the 30 s wait ends).
//
// The world: an ETH uniswap-v3 scenario (Flashbots, fee tier 3000), whose token sorts below WETH; 93's WETH-first arm
// comes from a Base uniswap-v3 scenario, whose token sorts above WETH. Faults only at the IO edge: the
// HoneypotChecker's answer, a token limit read, a failed getCode, a failed or held quoter call, a held balance read,
// a low wallet balance, a failed balance read after the row, a relay that never includes the bundle, a minimum
// liquidity setting the pool cannot pay, and the dashboard's Pause written through the bot's own statement.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Interface, getAddress, parseEther } from 'ethers';
import { encodeResult, labelAddress, revertWith } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario, type ScenarioChain } from '../harness/world.ts';
import { driveChain } from '../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { msgLogged, opEntries, waitAntiRugArmed } from '../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

const CHECKER = new Interface(['error RoundtripResultV3(uint256 buyTaxBps, uint256 sellTaxBps, uint8 status)', 'error BuyFailed(string reason)']);
const CHECK_V3 = 'checkV3(address,address,address,uint256,uint24)';
const QUOTE_IN = 'quoteExactInputSingle((address,address,uint256,uint24,uint160))';
const SAFETY_PASSED = 'All V3 safety checks passed, buying';

interface Launch {
    t0: string;
    t1: string;
    fee: number;
    block: number;
}

async function world(chain: ScenarioChain = 'eth', overrides?: Record<string, string>): Promise<Scenario<'v3'>> {
    return await createScenario({ chain, dexType: 'v3', overrides });
}

/** Mine the V3 launch and return its PoolCreated token0, token1, fee and block. */
async function launch(sc: Scenario<'v3'>): Promise<Launch> {
    const l = await sc.fireNewPool();
    const [t0, t1] = [l.poolCreated.topics[1], l.poolCreated.topics[2]].map((t) => getAddress('0x' + must(t, 't').slice(26)));
    return { t0: must(t0, 't0'), t1: must(t1, 't1'), fee: Number(BigInt(must(l.poolCreated.topics[3], 'l.poolCreated.topics[3]'))), block: l.block };
}

/** The bot's V3 handler on the launch, as the listener calls it. */
function handle(sc: Scenario<'v3'>, l: Launch, liquidity?: 'mint-wait' | 'present'): Promise<string> {
    return sc.graph.bot.handleNewV3PoolForChain(sc.ctx, sc.dex, l.t0, l.t1, l.fee, sc.pair, l.block, liquidity);
}

function pause(sc: Scenario, why: string): void {
    sc.graph.dbModule.setPauseState.run(Math.floor(Date.now() / 1000), 'manual', why);
}

function bundles(sc: Scenario): number {
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.submitted.filter((s) => s.route === 'bundle' && (s.tx.from ?? '').toLowerCase() === wallet).length;
}

function buyRows(sc: Scenario): Array<{ id: number; token: string; tx_hash: string; status: string; fee_tier: number | null }> {
    return sc.graph.db.prepare("SELECT id, token, tx_hash, status, fee_tier FROM trades WHERE action = 'buy' ORDER BY id").all() as Array<{
        id: number;
        token: string;
        tx_hash: string;
        status: string;
        fee_tier: number | null;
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
async function landBuy(sc: Scenario<'v3'>, p: Promise<string>): Promise<string> {
    await stepUntilTrue(() => bundles(sc) === 1, { what: 'the buy bundle reaching the relay', maxSteps: 20_000 });
    const buy = must(
        sc.node.submitted.find((s) => s.route === 'bundle'),
        "sc.node.submitted.find((s) => s.route === 'bundle')",
    );
    await stepFor(12_000);
    sc.node.mine({ include: [buy.hash] });
    return stepUntil(p, { maxSteps: 20_000 });
}

describe('snipeNewV3Pool characterization (src/execution/snipeV3.ts 79-508)', () => {
    it(
        'pins the bought path (91, 96, 106, 118, 126, 136, 153 false arms, 93:66, 117:69, 184 and 248 false arms with every operand, 288, 355, 372 and 421 false arms, 440:20, 506 not entered, the build closure) and 96:4 (true arm): the launch is bought, recorded and armed; the same PoolCreated delivered again finds the token already sniped',
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            const l = await launch(sc);
            expect(l.t0.toLowerCase()).toBe(sc.token.toLowerCase());
            const fromAlert = recordedAlerts().length;
            expect(await landBuy(sc, handle(sc, l))).toBe('evaluated');
            await waitAntiRugArmed(sc);
            expect(buyRows(sc)).toEqual([
                expect.objectContaining({
                    token: sc.token.toLowerCase(),
                    tx_hash: must(sc.node.submitted[0], 'sc.node.submitted[0]').hash,
                    status: 'pending',
                    fee_tier: l.fee,
                }),
            ]);
            expect(intentStates(sc)).toEqual(['landed']);
            expect(alerts(fromAlert).some((m) => m.startsWith(`*V3 Buy TX sent via flashbots*`))).toBe(true);
            // The same event again: already sniped (cross-DEX dedup), logged, nothing sent, no alert.
            const fromAgain = recordedAlerts().length;
            const sent = sc.node.submitted.length;
            expect(await stepUntil(handle(sc, l), { maxSteps: 20_000 })).toBe('evaluated');
            expect(msgLogged('Already sniped token (cross-DEX dedup), skipping V3 pool')).toBe(true);
            expect(alerts(fromAgain)).toEqual([]);
            expect(sc.node.submitted.length).toBe(sent);
        },
    );

    it(
        'pins 93:56 (the WETH-first arm) and 106:4 (true arm): a Base pool whose token0 is WETH, refused by the risk gate (above MAX_POSITION_SIZE): skipped transient',
        { timeout: 60_000 },
        async () => {
            const sc = await world('base', { MAX_POSITION_SIZE: '0.001' });
            const l = await launch(sc);
            expect(l.t0.toLowerCase()).toBe(sc.weth.toLowerCase());
            const fromAlert = recordedAlerts().length;
            expect(await stepUntil(handle(sc, l), { maxSteps: 2_000 })).toBe('skipped-transient');
            expect(msgLogged('Risk check failed, skipping V3 snipe')).toBe(true);
            expect(alerts(fromAlert)).toEqual([`*Risk: Position size 0.005 exceeds max 0.001* -- skipping V3 \`${l.t1}\``]);
            expect(sc.node.submitted).toHaveLength(0);
        },
    );

    it('pins 91:8 (true arm): a pool with no wrapped-native side is skipped before any read', { timeout: 60_000 }, async () => {
        const sc = await world();
        const other = labelAddress('char-snipe-v3.other-token');
        const fromLog = recordedLogs().length;
        const out = await stepUntil(handle(sc, { t0: sc.token, t1: other, fee: 3000, block: sc.node.head }), { maxSteps: 2_000 });
        expect(out).toBe('evaluated');
        expect(opEntries('buy.skip.pair-not-wrapped-native', fromLog)).toEqual([expect.objectContaining({ route: 'v3', pool: sc.pair, feeTier: 3000 })]);
        expect(sc.node.callLog.filter((c) => c.method === 'eth_call')).toHaveLength(0);
    });

    it(
        "pins 117:69 ('present', no Mint wait) and 126:8 (true arm): a pool handed over as already liquid that cannot pay the minimum liquidity (ETH_MIN_LIQUIDITY 1000) is skipped with an alert",
        { timeout: 60_000 },
        async () => {
            const sc = await world('eth', { ETH_MIN_LIQUIDITY: '1000' });
            const l = await launch(sc);
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            expect(await stepUntil(handle(sc, l, 'present'), { maxSteps: 2_000 })).toBe('evaluated');
            expect(msgLogged('Mint found in same block as PoolCreated', fromLog)).toBe(false);
            expect(opEntries('buy.skip.liquidity-v3-depth', fromLog)).toHaveLength(1);
            expect(alerts(fromAlert)).toEqual([`*V3 pool below min liquidity* \`${l.t0}\``]);
            expect(sc.node.submitted).toHaveLength(0);
        },
    );

    it(
        'pins 118:4 (true arm): no Mint in the PoolCreated block and none within 30 s: the opportunity is dropped with an alert',
        { timeout: 60_000 },
        async () => {
            const sc = await world();
            const fromAlert = recordedAlerts().length;
            const out = await stepUntil(handle(sc, { t0: sc.token, t1: sc.weth, fee: must(sc.feeTier, 'sc.feeTier'), block: sc.node.head }), {
                stepMs: 100,
                maxSteps: 400,
            });
            expect(out).toBe('evaluated');
            expect(msgLogged('No Mint event within timeout, dropping V3 opportunity')).toBe(true);
            expect(alerts(fromAlert)).toEqual([`*V3 pool no liquidity (30s timeout)* \`${sc.token}\``]);
            expect(sc.node.submitted).toHaveLength(0);
        },
    );

    it("pins 136:4 (true arm): the token's code cannot be read (getCode fails): treated as known bad, alerted, nothing sent", { timeout: 60_000 }, async () => {
        const sc = await world();
        const l = await launch(sc);
        sc.node.failNext('eth_getCode', { to: sc.token });
        const fromAlert = recordedAlerts().length;
        expect(await stepUntil(handle(sc, l), { maxSteps: 2_000 })).toBe('evaluated');
        expect(alerts(fromAlert)).toEqual([`*Known bad token or creator* \`${l.t0}\``]);
        expect(sc.node.submitted).toHaveLength(0);
    });

    it(
        'pins 153:8 (true arm), 170:47 and 170:70 (both operands, the true arm): a round trip above the tax limits is unsafe, and the skip alert carries both taxes',
        { timeout: 60_000 },
        async () => {
            const sc = await world();
            sc.node.setRead(sc.checker, CHECK_V3, () => revertWith(CHECKER.encodeErrorResult('RoundtripResultV3', [9_000n, 9_500n, 7])));
            const l = await launch(sc);
            const fromAlert = recordedAlerts().length;
            expect(await stepUntil(handle(sc, l), { maxSteps: 2_000 })).toBe('evaluated');
            expect(msgLogged('Honeypot gate blocked V3 snipe')).toBe(true);
            const skip = alerts(fromAlert);
            expect(skip).toHaveLength(1);
            expect(skip[0]).toContain(`*SKIP* \`${l.t0}\` -- unsafe (buy-tax-exceeded) tax: buy 9000bps sell 9500bps`);
            expect(sc.node.submitted).toHaveLength(0);
        },
    );

    it(
        'pins 170:70 (false arm): a round trip whose buy reverts is unsafe with no tax figures, and the skip alert carries none',
        { timeout: 60_000 },
        async () => {
            const sc = await world();
            sc.node.setRead(sc.checker, CHECK_V3, () => revertWith(CHECKER.encodeErrorResult('BuyFailed', ['trading closed'])));
            const l = await launch(sc);
            const fromAlert = recordedAlerts().length;
            expect(await stepUntil(handle(sc, l), { maxSteps: 2_000 })).toBe('evaluated');
            const skip = alerts(fromAlert);
            expect(skip).toHaveLength(1);
            expect(skip[0]).toContain(`*SKIP* \`${l.t0}\` -- unsafe (`);
            expect(skip[0]).not.toContain('tax:');
            expect(sc.node.submitted).toHaveLength(0);
        },
    );

    it(
        'pins 184:8 (true arm, both operands): a safe round trip with a 1% sell tax is refused on V3 (a fee-on-transfer token the V3 routers cannot sell)',
        { timeout: 60_000 },
        async () => {
            const sc = await world();
            sc.node.setRead(sc.checker, CHECK_V3, () => revertWith(CHECKER.encodeErrorResult('RoundtripResultV3', [0n, 100n, 7])));
            const l = await launch(sc);
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            expect(await stepUntil(handle(sc, l), { maxSteps: 2_000 })).toBe('evaluated');
            expect(opEntries('buy.skip.v3-taxed-token', fromLog)).toEqual([expect.objectContaining({ buyTaxBps: 0, sellTaxBps: 100 })]);
            expect(alerts(fromAlert)).toHaveLength(1);
            expect(alerts(fromAlert)[0]).toContain('v3-taxed-token (buy tax 0bps, sell tax 100bps)');
            expect(sc.node.submitted).toHaveLength(0);
        },
    );

    it('pins 248:8 (true arm): a token with a 0.0000001% max-wallet limit fails the safety bank: skipped', { timeout: 60_000 }, async () => {
        const sc = await world();
        sc.node.setRead(sc.token, 'maxWalletAmount()', encodeResult(['uint256'], [1n]));
        const l = await launch(sc);
        const fromAlert = recordedAlerts().length;
        expect(await stepUntil(handle(sc, l), { maxSteps: 2_000 })).toBe('evaluated');
        expect(
            recordedLogs().some(
                (x) => x.msg === 'Safety checks failed, skipping V3 snipe' && (x.obj?.checks as { hasLimits?: boolean } | undefined)?.hasLimits === true,
            ),
        ).toBe(true);
        expect(alerts(fromAlert).some((m) => m.includes('New V3 Token'))).toBe(false);
        expect(sc.node.submitted).toHaveLength(0);
    });

    it('pins 288:8 (true arm): the bot is paused before the snipe: CP1 aborts after the safety bank, before the quote', { timeout: 60_000 }, async () => {
        const sc = await world();
        const l = await launch(sc);
        pause(sc, 'characterization v3 cp1');
        const fromLog = recordedLogs().length;
        expect(await stepUntil(handle(sc, l), { maxSteps: 2_000 })).toBe('evaluated');
        expect(opEntries('killswitch.cp1', fromLog)).toEqual([expect.objectContaining({ token: l.t0, feeTier: l.fee, reason: 'global-pause' })]);
        expect(sc.node.submitted).toHaveLength(0);
    });

    it("pins 313's catch: the buy quote fails after the safety bank: no floor, skipped with an alert, nothing sent", { timeout: 60_000 }, async () => {
        const sc = await world();
        const l = await launch(sc);
        sc.node.failNext('eth_call', { to: sc.dex.quoterAddress, selector: QUOTE_IN, after: () => msgLogged(SAFETY_PASSED) });
        const fromLog = recordedLogs().length;
        expect(await stepUntil(handle(sc, l), { maxSteps: 2_000 })).toBe('evaluated');
        expect(opEntries('buy.skip.no-floor', fromLog)).toEqual([expect.objectContaining({ route: 'v3' })]);
        expect(sc.node.submitted).toHaveLength(0);
    });

    it('pins 355:12 (true arm): Pause pressed while the buy quote is in flight: CP2 discards the built buy before submit', { timeout: 60_000 }, async () => {
        const sc = await world();
        const l = await launch(sc);
        const held = sc.node.hold('eth_call', { to: sc.dex.quoterAddress, selector: QUOTE_IN, after: () => msgLogged(SAFETY_PASSED) });
        const fromLog = recordedLogs().length;
        const p = handle(sc, l);
        await stepUntilTrue(() => held.heldCount === 1, { what: 'the buy quote parked at the node' });
        pause(sc, 'characterization v3 cp2');
        held.release();
        expect(await stepUntil(p, { maxSteps: 2_000 })).toBe('evaluated');
        expect(opEntries('killswitch.cp1', fromLog)).toEqual([]);
        expect(opEntries('killswitch.cp2', fromLog)).toEqual([expect.objectContaining({ token: l.t0, feeTier: l.fee, reason: 'global-pause' })]);
        expect(sc.node.submitted).toHaveLength(0);
        expect(intentStates(sc)).toEqual([]);
    });

    it('pins 372:8 (true arm): a wallet that cannot afford the buy and its exit is refused at the entry gate: nothing sent', { timeout: 60_000 }, async () => {
        const sc = await world();
        sc.node.setBalance(sc.wallet.address, parseEther(sc.ctx.chain.snipeAmount));
        const l = await launch(sc);
        const fromLog = recordedLogs().length;
        expect(await stepUntil(handle(sc, l), { maxSteps: 2_000 })).toBe('evaluated');
        expect(opEntries('entry.exit-affordability.refused', fromLog)).toHaveLength(1);
        expect(sc.node.submitted).toHaveLength(0);
        expect(intentStates(sc)).toEqual([]);
    });

    it(
        "pins 506:37 (right operand): Pause pressed while the entry gate reads the wallet balance: the buy is dropped inside the wallet lock before its intent row (the handle's id stays null)",
        { timeout: 60_000 },
        async () => {
            const sc = await world();
            const l = await launch(sc);
            const held = sc.node.hold('eth_getBalance', { to: sc.wallet.address, after: () => msgLogged(SAFETY_PASSED) });
            const fromLog = recordedLogs().length;
            const p = handle(sc, l);
            await stepUntilTrue(() => held.heldCount === 1, { what: "the entry gate's balance read parked at the node" });
            pause(sc, 'characterization v3 pause at sign');
            held.release();
            expect(await stepUntil(p, { maxSteps: 2_000 })).toBe('evaluated');
            expect(opEntries('killswitch.cp2', fromLog)).toEqual([]);
            expect(opEntries('buy.skip.paused-at-sign', fromLog)).toEqual([expect.objectContaining({ token: l.t0, signedBefore: false })]);
            expect(intentStates(sc)).toEqual([]);
            expect(sc.node.submitted).toHaveLength(0);
        },
    );

    it(
        'pins 421:12 (true arm): Pause pressed after the bundle reached the relay: CP3 logs it and the landed buy is still recorded and armed',
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            const l = await launch(sc);
            const fromLog = recordedLogs().length;
            const p = handle(sc, l);
            await stepUntilTrue(() => bundles(sc) === 1, { what: 'the buy bundle reaching the relay', maxSteps: 20_000 });
            pause(sc, 'characterization v3 cp3');
            expect(await landBuy(sc, p)).toBe('evaluated');
            expect(opEntries('killswitch.cp3', fromLog)).toEqual([
                expect.objectContaining({ token: l.t0, feeTier: l.fee, reason: 'global-pause-after-submit' }),
            ]);
            expect(buyRows(sc)).toEqual([expect.objectContaining({ tx_hash: must(sc.node.submitted[0], 'sc.node.submitted[0]').hash, status: 'pending' })]);
            expect(intentStates(sc)).toEqual(['landed']);
            await waitAntiRugArmed(sc);
        },
    );

    it(
        'pins 493:12 (false arm): a bundle no builder includes: the snipe fails clean (no trades row, the intent not landed)',
        { timeout: 180_000 },
        async () => {
            const sc = await world();
            const l = await launch(sc);
            const fromAlert = recordedAlerts().length;
            let settled = false;
            const p = handle(sc, l).finally(() => (settled = true));
            await driveChain(sc, { mode: 'miss', until: () => settled, what: 'the snipe settling', maxVirtualMs: 600_000 });
            expect(await p).toBe('evaluated');
            expect(buyRows(sc)).toEqual([]);
            expect(intentStates(sc)).toEqual(['not-landed']);
            expect(alerts(fromAlert).some((m) => m.startsWith('*V3 TX failed* for'))).toBe(true);
        },
    );

    it(
        "pins 493:12 (true arm): the wallet's token balance read fails after the trades row: a bookkeeping error, the row stays open and the position is armed",
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            const l = await launch(sc);
            sc.node.failNext('eth_call', { to: sc.token, selector: 'balanceOf(address)', after: () => msgLogged('V3 MEV bundle submitted') });
            const fromLog = recordedLogs().length;
            expect(await landBuy(sc, handle(sc, l))).toBe('evaluated');
            const rows = buyRows(sc);
            expect(rows).toEqual([expect.objectContaining({ tx_hash: must(sc.node.submitted[0], 'sc.node.submitted[0]').hash, status: 'pending' })]);
            expect(opEntries('buy.outcome.bookkeeping-error', fromLog)).toEqual([
                expect.objectContaining({ tradeId: must(rows[0], 'rows[0]').id, token: l.t0 }),
            ]);
            await waitAntiRugArmed(sc);
        },
    );
});
