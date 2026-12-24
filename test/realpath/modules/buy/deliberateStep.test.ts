// test/realpath/modules/buy/deliberateStep.test.ts
// Phase 28 plan 28-52 (TEST-10): the operator's deliberate-buy step at the end of the start (src/execution/deliberateConfirm.ts
// runDeliberateBuy) and the guards it is refused by (src/execution/deliberateGuards.ts): every way it ends without a buy says so on the terminal,
// in the log and in an alert, sends nothing, and leaves the bot running.
//
// Each case runs the real step on the scenario's chain with a scripted terminal (DeliberateBuyIo, the step's own
// parameter); one reads the process's real standard input. The step that buys is triage/AUD-SCRIPTS-004 and the held-token
// refusals are test/realpath/deliberateHeld.test.ts.
//
// Only the harness mocks are in use (harness/setup.ts); process.exit is the permitted spy of buyWorld.ts shutdownReady.

import { describe, expect, it } from 'vitest';
import { getAddress, parseEther } from 'ethers';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { encodeResult } from '../../harness/chain.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { driveChain } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { listen, opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { graphWithNonceLock } from '../../triage/fixtures/AUD-TX-002-lock.ts';
import { RUG } from '../../triage/fixtures/AUD-TX-036-takeover.ts';
import { alertsSince, oneOp } from '../exit/exitWorld.ts';
import { shutdownReady, tradeLines } from './buyWorld.ts';

const TIMEOUT_MS = 120_000;
const AMOUNT = parseEther('0.01');

interface Terminal {
    io: { write(text: string): void; readLine(): Promise<string | null> };
    /** Everything the step printed. */
    printed(): string;
}

/** A terminal on which the operator types `lines` when asked, then ends the input. `onRead` runs at each question. */
function terminal(lines: string[], onRead: () => void = () => undefined): Terminal {
    let out = '';
    return {
        io: {
            write: (text) => void (out += text),
            readLine: () => {
                onRead();
                return Promise.resolve(lines.shift() ?? null);
            },
        },
        printed: () => out,
    };
}

async function world(overrides: Record<string, string> = {}): Promise<Scenario<'v2'>> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { MEV_CONFIRM_WINDOW_MS: '5000', ...overrides } });
    sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
    return sc;
}

function instruction(sc: Scenario, chain = 'eth'): { chain: string; token: string; amountWei: bigint; amountText: string } {
    return { chain, token: getAddress(sc.token), amountWei: AMOUNT, amountText: '0.01' };
}

function phrase(sc: Scenario): string {
    return `BUY 0.01 eth ${sc.token}`;
}

/** Nothing was signed, recorded or left claimed for the token. */
function expectNothingSent(sc: Scenario): void {
    expect(sc.node.submitted).toEqual([]);
    expect(tradeLines(sc)).toEqual([]);
    expect(sc.graph.bot.buyClaims.size).toBe(0);
}

describe('the deliberate-buy step refused before the confirmation', () => {
    it("the instruction's chain is not enabled: refused on the terminal and alerted on the chain the bot runs", { timeout: TIMEOUT_MS }, async () => {
        const sc = await world();
        const t = terminal([]);
        await stepUntil(sc.graph.bot.runDeliberateBuy([sc.ctx], instruction(sc, 'bsc'), t.io));
        expect(t.printed()).toContain('--- RESULT: DELIBERATE BUY REFUSED ---\n  the chain bsc is not enabled in this bot; nothing was sent.');
        expect(recordedAlerts().map((a) => [a.chain, a.message])).toEqual([
            ['eth', expect.stringMatching(/^\*\[DELIBERATE BUY REFUSED\]\* .*the chain bsc is not enabled in this bot; nothing was sent\.$/)],
        ]);
        expectNothingSent(sc);
    });

    it('the bot runs no chain at all: refused on the terminal and in the log, with nobody to alert', { timeout: TIMEOUT_MS }, async () => {
        const sc = await world();
        const t = terminal([]);
        await stepUntil(sc.graph.bot.runDeliberateBuy([], instruction(sc), t.io));
        expect(t.printed()).toContain('the chain eth is not enabled in this bot; nothing was sent.');
        expect(opEntries('deliberate.refused')).toMatchObject([{ chain: 'eth', reason: 'the chain eth is not enabled in this bot' }]);
        expect(recordedAlerts()).toEqual([]);
        expectNothingSent(sc);
    });

    it("a snipe of the same token is in progress: refused, and the snipe's claim stays its own", { timeout: TIMEOUT_MS }, async () => {
        const sc = await world();
        await listen(sc);
        const metadata = sc.node.hold('eth_call', { to: sc.token });
        await sc.fireNewPair();
        await stepUntilTrue(() => metadata.parkedNow > 0, { what: "the snipe's own reads", maxSteps: 3_000 });
        const claims = [...sc.graph.bot.buyClaims];
        expect(claims).toHaveLength(1);
        const t = terminal([phrase(sc)]);
        await stepUntil(sc.graph.bot.runDeliberateBuy([sc.ctx], instruction(sc), t.io));
        expect(t.printed()).toContain('A buy of this token is already in progress on this chain; nothing was sent.');
        expect(opLogged('deliberate.skip.claimed')).toBe(true);
        expect(oneOp('deliberate.refused', 0)).toMatchObject({ reason: 'claimed' });
        expect([...sc.graph.bot.buyClaims]).toEqual(claims);
        expect(sc.node.submitted).toEqual([]);
        metadata.release();
    });

    it('a shutdown began: refused, and no override is offered', { timeout: TIMEOUT_MS }, async () => {
        const sc = await world();
        const shutdown = await shutdownReady();
        shutdown.begin();
        let asked = 0;
        const t = terminal(['OVERRIDE shutting-down', phrase(sc)], () => (asked += 1));
        await stepUntil(sc.graph.bot.runDeliberateBuy([sc.ctx], instruction(sc), t.io));
        expect(t.printed()).toContain('GUARD REFUSES THIS BUY: shutting-down (the bot is shutting down)');
        expect(t.printed()).toContain('shutting-down cannot be overridden; nothing was sent.');
        expect(asked).toBe(0);
        expectNothingSent(sc);
        await shutdown.finish();
    });
});

describe('the deliberate-buy step whose input ends', () => {
    it('at the question whether to override a guard: refused by that guard', { timeout: TIMEOUT_MS }, async () => {
        const sc = await world({ MAX_POSITION_SIZE: '0.001' });
        const t = terminal([]);
        await stepUntil(sc.graph.bot.runDeliberateBuy([sc.ctx], instruction(sc), t.io));
        expect(t.printed()).toContain('Type OVERRIDE max-position-size to override it for this one buy');
        expect(t.printed()).toContain('Not overridden: refused by max-position-size; nothing was sent.');
        expect(oneOp('deliberate.refused', 0)).toMatchObject({ reason: 'guard', detail: 'refused by max-position-size (end of input)' });
        expectNothingSent(sc);
    });

    it('at the confirmation: refused, nothing is taken as a yes', { timeout: TIMEOUT_MS }, async () => {
        const sc = await world();
        const t = terminal([]);
        await stepUntil(sc.graph.bot.runDeliberateBuy([sc.ctx], instruction(sc), t.io));
        expect(t.printed()).toContain(`Type exactly: ${phrase(sc).replace(sc.token, getAddress(sc.token))}`);
        expect(t.printed()).toContain('Not confirmed (end of input); nothing was sent.');
        expect(oneOp('deliberate.refused', 0)).toMatchObject({ reason: 'confirmation', detail: 'no confirmation (end of input)' });
        expectNothingSent(sc);
    });
});

describe('a confirmed deliberate buy that is not sent', () => {
    it('the bot is paused while it waits for the wallet: refused at the signature, by name', { timeout: TIMEOUT_MS }, async () => {
        const sc = await world();
        const withNonceLock = await graphWithNonceLock();
        let free!: () => void;
        const busy = withNonceLock(sc.chain, sc.wallet.address, () => new Promise<void>((resolve) => (free = resolve)), { op: 'exit.sell' });
        const t = terminal([phrase(sc)]);
        const step = sc.graph.bot.runDeliberateBuy([sc.ctx], instruction(sc), t.io);
        await stepUntilTrue(() => t.printed().includes('Submitting deliberate buy'), { what: 'the confirmation' });
        await stepFor(2_000, 50);
        sc.graph.dbModule.setPauseState.run(Math.floor(Date.now() / 1000), 'dashboard', 'test pause');
        free();
        await stepUntil(busy);
        await stepUntil(step, { maxSteps: 20_000 });
        expect(oneOp('deliberate.refused.at-sign', 0).guards).toEqual(['pause']);
        expect(t.printed()).toContain('--- RESULT: DELIBERATE BUY REFUSED ---\n  pause refused at signing time; no buy was sent; nothing was sent.');
        expect(sc.graph.db.prepare('SELECT COUNT(*) AS n FROM buy_intents').get()).toEqual({ n: 0 });
        expectNothingSent(sc);
    });

    it('a shutdown begins while it waits for the wallet: refused at the signature', { timeout: TIMEOUT_MS }, async () => {
        const sc = await world({ SIGINT_GRACE_MS: '60000' });
        const shutdown = await shutdownReady();
        const head = sc.node.hold('eth_blockNumber', { after: () => recordedLogs().some((l) => l.obj?.op === 'deliberate-buy.banner') });
        const t = terminal([phrase(sc)]);
        const step = sc.graph.bot.runDeliberateBuy([sc.ctx], instruction(sc), t.io);
        await stepUntilTrue(() => head.parkedNow > 0, { what: 'the buy inside the wallet lock', maxSteps: 3_000 });
        shutdown.begin();
        head.release();
        await stepUntil(step, { maxSteps: 20_000 });
        expect(oneOp('deliberate.refused.at-sign', 0)).toMatchObject({ guards: ['shutting-down'], reason: 'a shutdown of the bot began' });
        expectNothingSent(sc);
        await shutdown.finish();
    });

    it(
        'the node fails before anything is signed: the failure is alerted and printed, the intent is closed and the token freed',
        { timeout: TIMEOUT_MS },
        async () => {
            const sc = await world({ DELIBERATE_BUY_PRIVATE_ATTEMPTS: '1' });
            // The private attempt cannot be built and the public leg cannot be estimated.
            const fault = sc.node.failNext('eth_estimateGas', { to: sc.dex.routerAddress, times: 5 });
            const t = terminal([phrase(sc)]);
            const fromAlert = recordedAlerts().length;
            await stepUntil(sc.graph.bot.runDeliberateBuy([sc.ctx], instruction(sc), t.io), { maxSteps: 20_000 });
            expect(fault.fired).toBeGreaterThan(0);
            expect(t.printed()).toContain('--- RESULT: DELIBERATE BUY FAILED ---');
            expect(t.printed()).toContain('missing revert data (action="estimateGas"');
            expect(opLogged('deliberate.failed')).toBe(true);
            expect(alertsSince(fromAlert).filter((m) => m.includes('DELIBERATE BUY FAILED'))).toHaveLength(1);
            expect(sc.graph.db.prepare('SELECT state, resolution_reason FROM buy_intents').all()).toMatchObject([
                { state: 'not-landed', resolution_reason: expect.stringMatching(/^refused-before-sign: /) as string },
            ]);
            expectNothingSent(sc);
        },
    );
});

describe('between two private attempts of a deliberate buy (refuseDeliberateAttempt)', () => {
    it.each([
        {
            what: 'the chain is stopped from the dashboard',
            guard: 'chain-stopped',
            act: async (sc: Scenario<'v2'>): Promise<void> => {
                const { markChainStopped } = await import('../../../../src/chain/chainStop.ts');
                expect(markChainStopped(sc.chain)).toEqual({ changed: true, saved: true });
            },
        },
        {
            what: "the chain's anti-rug circuit breaker trips",
            guard: 'circuit-breaker',
            act: async (sc: Scenario<'v2'>): Promise<void> => {
                const { incrementCircuitBreaker, isCircuitBreakerTripped } = await import('../../../../src/anti-rug/circuitBreaker.ts');
                for (let i = 0; i < sc.ctx.chain.antiRug.circuitBreakerTriggers; i++) {
                    incrementCircuitBreaker(sc.ctx, {
                        token: sc.token,
                        pair: sc.pair,
                        destination: RUG.signals.destination,
                        signals: RUG.signals,
                        outcome: 'failed',
                        timestamp: Date.now(),
                        chain: sc.chain,
                        rugEventId: `28-52-rug-${String(i)}`,
                    });
                }
                expect(isCircuitBreakerTripped(sc.chain)).toBe(true);
            },
        },
        {
            what: 'a shutdown begins',
            guard: 'shutting-down',
            act: async (): Promise<void> => {
                (await shutdownReady()).begin();
            },
        },
    ])('$what: no second attempt and no public buy is signed, and the first is decided from the chain', { timeout: TIMEOUT_MS }, async ({ guard, act }) => {
        const sc = await world({ SIGINT_GRACE_MS: '600000' });
        let done = false;
        let error: unknown;
        sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, AMOUNT, sc.dex).then(
            () => (done = true),
            (e: unknown) => {
                done = true;
                error = e;
            },
        );
        await stepUntilTrue(() => sc.node.submitted.length === 1, { what: 'the first private attempt', maxSteps: 20_000 });
        await act(sc);
        await driveChain(sc, { mode: 'miss', until: () => done, what: 'the deliberate buy ending', maxVirtualMs: 300_000 });
        expect(oneOp('deliberate.refused.at-sign', 0).guards).toEqual([guard]);
        expect((error as Error).message).toContain('no further private attempt was signed');
        expect(sc.node.submitted).toHaveLength(1);
        const state = (): string => (sc.graph.db.prepare('SELECT state FROM buy_intents').get() as { state: string }).state;
        if (guard !== 'shutting-down') {
            await driveChain(sc, { mode: 'miss', until: () => state() !== 'signed', what: 'the first attempt being decided', maxVirtualMs: 120_000 });
            expect(state()).toBe('not-landed');
        }
        expect(tradeLines(sc)).toEqual([]);
    });
});

describe("the operator's own terminal (stdioDeliberateBuyIo)", () => {
    it(
        "lines typed on the process's standard input are read in order, whether they come before or after they are asked for, and the end of input reads as none",
        { timeout: TIMEOUT_MS },
        async () => {
            const sc = await world();
            const io = sc.graph.bot.stdioDeliberateBuyIo();
            const first = io.readLine();
            process.stdin.push('OVERRIDE pause\nBUY 0.01 eth\n');
            expect(await stepUntil(first)).toBe('OVERRIDE pause');
            expect(await stepUntil(io.readLine())).toBe('BUY 0.01 eth');
            const third = io.readLine();
            process.stdin.push(null);
            expect(await stepUntil(third)).toBeNull();
            expect(await stepUntil(io.readLine())).toBeNull();
            io.close?.();
        },
    );
});
