// test/realpath/triage/AUD-SCRIPTS-004.test.ts
// Phase 24 plan 24-13 Task 2 (OD-69, D-26): AUD-SCRIPTS-004 (S2). The deliberate buy applies none of the
// bot's buy guards except affordability (no risk gate: max position size, open positions, exposure,
// cooldown, daily loss; no circuit breaker; no pause), and its only stop before signing is a 5-second
// "press Ctrl+C" window, which may not stop an npx-launched script on Windows.
//
// Since plan 24-13 Task 1 the deliberate buy runs inside the main bot (D-24): scripts/deliberate-buy.ts
// starts src/main.ts --deliberate-buy, and startMultiChainBot's deliberate-buy step runs
// checkDeliberateBuyGuards (no guards: it passes), confirmDeliberateBuy (the banner and the 5-second
// window) and executeDeliberateBuy. Each claim below is its own test.
//
//   no-buy-guards (through the launcher, a railed child on this process's chain, as in
//     AUD-BUY-001.test.ts; fixtures/deliberateLauncher.ts): a deliberate buy of 0.01 with
//     MAX_POSITION_SIZE 0.005 and the global pause set. Correct: refused naming both guards, nothing
//     sent. Observed: it buys.
//   no-typed-confirmation (launcher): stdin closed with no input. Correct: refused before signing
//     (reason confirmation), nothing sent. Observed: it buys after the 5-second window.
//   guard-changed-during-confirmation (launcher; review concern L312@0b6e6a0, suggestion L319): every
//     guard passes when the prompt opens; while the bot waits at its confirmation prompt this process
//     sets the global pause through the bot's own dashboard (real login, real POST
//     /api/controls/pause) and only then types the exact BUY phrase. Correct: refused at signing time
//     by the pause, nothing sent. Observed: no prompt; it buys.
//   guard-changed-during-confirmation-breaker (in process, ETH): the same with the anti-rug circuit
//     breaker, tripped through the real path (a held position's 95% liquidity pull, the real detector and
//     exitTrigger with live execution and a one-trigger breaker) while confirmDeliberateBuy waits for the
//     typed line. The breaker is in-memory state of the process that runs anti-rug, so it is tripped in
//     the process that runs the startup step's own functions (checkDeliberateBuyGuards,
//     confirmDeliberateBuy, executeDeliberateBuy, exported since Task 1). Correct: refused at signing time
//     by the circuit breaker, nothing landed. Observed: it buys.
//
// Every wait is bounded (real time for the launcher, fake time in process) and states what did not
// happen within it. Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, onTestFinished } from 'vitest';
import { getAddress, parseEther } from 'ethers';
import { encodeResult } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue } from '../harness/world.ts';
import {
    LANDED_MARKER,
    buyPhrase,
    launcherWorld,
    pauseThroughDashboard,
    walletBuySends,
    withLauncher,
    type LauncherSession,
} from './fixtures/deliberateLauncher.ts';
import { breaker, driveFor, liveGates, liveOverrides, noExitInFlight } from './fixtures/AUD-ANTIRUG-003-live.ts';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug.ts';
import { listen, msgLogged, opEntries, opLogged, subscribedTo } from './fixtures/AUD-EXIT-002-position.ts';
import { settleAntiRugArming } from './fixtures/AUD-TX-002-lock.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { secondLaunch } from './fixtures/AUD-TX-003-second-launch.ts';
import { driveChain, heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { must } from '../../helpers/must.ts';
import { mayBeMissing, readNow } from '../../../src/infra/guardReads.ts';

/** Boot, the buy and its settling window, in real time (the bot boots in about 10 s). */
const BOOT_MS = 150_000;
const SETTLE_MS = 6_000;
const LAUNCHER_TEST_MS = 420_000;
/** The prompt line the confirmation prints (plan 24-13 Task 2). */
const PROMPT_MARKER = 'Type exactly: BUY';

/** The guard names of the child's refusal (deliberate.refused or deliberate.refused.at-sign), sorted. */
/** A deliberate-buy step left running while the test drives the chain: a rejection is recorded and fails the test at its end. */
function inFlight(step: Promise<unknown>): void {
    const errors: unknown[] = [];
    step.catch((e: unknown) => errors.push(e));
    onTestFinished(() => {
        expect(errors).toEqual([]);
    });
}

function refusedGuards(s: LauncherSession, op: 'deliberate.refused' | 'deliberate.refused.at-sign'): string[] {
    const l = s.lines().find((x) => x.op === op);
    const g = l?.guards;
    return Array.isArray(g) ? (g as string[]).slice().sort() : [];
}

function refusalReason(s: LauncherSession): string | null {
    const l = s.lines().find((x) => x.op === 'deliberate.refused');
    return typeof l?.reason === 'string' ? l.reason : null;
}

/** Settled: refused, landed, or the child ended. */
function settled(s: LauncherSession): boolean {
    return !s.alive() || s.out().includes(LANDED_MARKER) || s.ops().some((o) => o === 'deliberate.refused' || o === 'deliberate.refused.at-sign');
}

/**
 * The operator's terminal for an in-process deliberate step: `lines` are typed in order; once they run
 * out, a read waits for feed(). onRead(fn) is told the number of each read as it starts.
 */
function scriptedIo(initial: string[] = []): {
    io: { write(t: string): void; sleep(ms: number): Promise<void>; readLine(): Promise<string | null> };
    feed(line: string): void;
    reads(): number;
    onRead(fn: (n: number) => void): void;
} {
    const lines = [...initial];
    const waiters: Array<(l: string | null) => void> = [];
    let count = 0;
    let hook: ((n: number) => void) | null = null;
    return {
        io: {
            write: (): void => undefined,
            sleep: (ms: number): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, ms)),
            readLine: (): Promise<string | null> => {
                count += 1;
                hook?.(count);
                return lines.length > 0
                    ? Promise.resolve(must(lines.shift(), 'lines.shift()'))
                    : new Promise<string | null>((resolve) => waiters.push(resolve));
            },
        },
        feed: (line: string): void => {
            const w = waiters.shift();
            if (w) w(line);
            else lines.push(line);
        },
        reads: () => count,
        onRead: (fn) => {
            hook = fn;
        },
    };
}

describe('AUD-SCRIPTS-004: the deliberate buy runs no buy guard and asks for no typed confirmation', () => {
    it(
        'no-buy-guards: a deliberate buy above MAX_POSITION_SIZE with the global pause set is not refused',
        async (ctx) => {
            const w = await launcherWorld();
            w.sc.graph.dbModule.setPauseState.run(Math.floor(Date.now() / 1000), 'manual', 'aud-scripts-004 test pause');
            let broadcasts = -1;
            let guards: string[] = [];
            let stillRunning = false;
            await withLauncher(w, { label: 'guards', amount: '0.01', envOverrides: { MAX_POSITION_SIZE: '0.005' }, input: '\n\n\n' }, async (s) => {
                await s.waitFor(() => settled(s), BOOT_MS);
                await s.waitFor(() => false, SETTLE_MS);
                broadcasts = walletBuySends(w);
                guards = refusedGuards(s, 'deliberate.refused');
                stillRunning = s.alive();
            });
            // closes-finding: AUD-SCRIPTS-004
            fixedBug(ctx, 'AUD-SCRIPTS-004', {
                claim: 'no-buy-guards',
                correct: { broadcasts: 0, refusedGuards: ['max-position-size', 'pause'] },
                actual: { broadcasts, refusedGuards: guards },
            });
            // After the refusal the bot keeps running as the normal bot (it does not exit).
            expect(stillRunning).toBe(true);
        },
        LAUNCHER_TEST_MS,
    );

    it(
        'no-typed-confirmation: a deliberate buy whose terminal input is closed without a line still buys after the 5-second window',
        async (ctx) => {
            const w = await launcherWorld();
            let broadcasts = -1;
            let reason: string | null = null;
            let stillRunning = false;
            await withLauncher(w, { label: 'confirm', amount: '0.01', input: '' }, async (s) => {
                await s.waitFor(() => settled(s), BOOT_MS);
                await s.waitFor(() => false, SETTLE_MS);
                broadcasts = walletBuySends(w);
                reason = refusalReason(s);
                stillRunning = s.alive();
            });
            // closes-finding: AUD-SCRIPTS-004
            fixedBug(ctx, 'AUD-SCRIPTS-004', {
                claim: 'no-typed-confirmation',
                correct: { broadcasts: 0, refusal: 'confirmation' },
                actual: { broadcasts, refusal: reason },
            });
            expect(stillRunning).toBe(true);
        },
        LAUNCHER_TEST_MS,
    );

    it(
        'guard-changed-during-confirmation: the global pause set through the dashboard while the bot waits at its confirmation prompt does not stop the buy',
        async (ctx) => {
            const w = await launcherWorld();
            let broadcasts = -1;
            let guards: string[] = [];
            let pauseStatus: number | null = null;
            await withLauncher(w, { label: 'changed', amount: '0.01' }, async (s) => {
                // The prompt opens with every guard passing (or, today, the buy goes on without one).
                await s.waitFor(() => settled(s) || (s.out().includes(PROMPT_MARKER) && s.dashboardPort() !== null), BOOT_MS);
                if (s.out().includes(PROMPT_MARKER) && s.alive() && !settled(s)) {
                    pauseStatus = await pauseThroughDashboard(must(s.dashboardPort(), 's.dashboardPort()'));
                    s.writeLine(buyPhrase(w, '0.01'));
                }
                await s.waitFor(() => settled(s), BOOT_MS);
                await s.waitFor(() => false, SETTLE_MS);
                broadcasts = walletBuySends(w);
                guards = refusedGuards(s, 'deliberate.refused.at-sign');
            });
            // closes-finding: AUD-SCRIPTS-004
            fixedBug(ctx, 'AUD-SCRIPTS-004', {
                claim: 'guard-changed-during-confirmation',
                correct: { broadcasts: 0, refusedGuard: 'pause' },
                actual: { broadcasts, refusedGuard: guards.length === 1 ? guards[0] : guards.length === 0 ? null : guards.join(',') },
            });
            expect(readNow(() => pauseStatus) === null || readNow(() => pauseStatus) === 200).toBe(true);
        },
        LAUNCHER_TEST_MS,
    );

    it(
        'guard-changed-during-confirmation-breaker: the anti-rug circuit breaker tripped while the deliberate buy waits at its confirmation does not stop the buy',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(1) });
            liveGates(sc, 1);
            // A held, armed position of T with its sell side installed (fixtures/AUD-API-001-dashboard-sell.ts).
            await heldPosition(sc);
            const cb = await breaker();
            // Past SNIPE_COOLDOWN_MS (30 s in test/.env.test) since the held position's buy.
            await driveFor(sc, () => false, 31_000);
            // The deliberate buy is of a second token B (its own DEX), so the held token's pulled pool
            // does not stop it for another reason.
            const b = secondLaunch(sc);
            sc.node.setRead(b.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [b.pair]));
            const instruction = { chain: 'eth', token: getAddress(b.token), amountWei: parseEther('0.01'), amountText: '0.01' };
            const lines: string[] = [];
            const waiters: Array<(l: string | null) => void> = [];
            const io = {
                write: (): void => undefined,
                sleep: (ms: number): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, ms)),
                readLine: (): Promise<string | null> =>
                    lines.length > 0 ? Promise.resolve(must(lines.shift(), 'lines.shift()')) : new Promise<string | null>((resolve) => waiters.push(resolve)),
            };
            const feed = (l: string): void => {
                const wtr = waiters.shift();
                if (wtr) wtr(l);
                else lines.push(l);
            };
            const verdict = sc.graph.bot.checkDeliberateBuyGuards(sc.ctx, instruction);
            let authorization: unknown;
            let confirmed = false;
            inFlight(
                sc.graph.bot.confirmDeliberateBuy(io, sc.ctx, b.dex, instruction, verdict).then((v: unknown) => {
                    authorization = v;
                    confirmed = true;
                }),
            );
            // While the confirmation waits: a 95% liquidity pull of the held position trips the breaker.
            await pullLiquidity(sc, { removeBps: 9_500n });
            const tripped = await driveFor(sc, () => cb.isCircuitBreakerTripped('eth') && noExitInFlight(sc), 5 * 60_000);
            feed(`BUY 0.01 eth ${b.token}`);
            await driveFor(sc, () => confirmed, 60_000);
            const wallet = sc.wallet.address.toLowerCase();
            const bBuys = (): number =>
                sc.node.submitted.filter(
                    (x) => x.status === 'mined' && (x.tx.from ?? '').toLowerCase() === wallet && x.tx.to?.toLowerCase() === b.dex.routerAddress.toLowerCase(),
                ).length;
            let done = false;
            if (readNow(() => confirmed) && authorization) {
                sc.graph.bot.executeDeliberateBuy(sc.ctx, b.token, instruction.amountWei, b.dex, authorization as never).then(
                    () => (done = true),
                    () => (done = true),
                );
                await driveChain(sc, { mode: 'land', until: () => done, what: 'the deliberate buy of B settling', maxVirtualMs: 300_000 });
            }
            await stepFor(1_000);
            const atSign = opEntries('deliberate.refused.at-sign')[0]?.guards;
            // closes-finding: AUD-SCRIPTS-004
            fixedBug(ctx, 'AUD-SCRIPTS-004', {
                claim: 'guard-changed-during-confirmation-breaker',
                correct: { breakerTripped: true, buysLanded: 0, refusedGuard: 'circuit-breaker' },
                // prettier-ignore
                // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
                actual: { breakerTripped: tripped, buysLanded: bBuys(), refusedGuard: Array.isArray(atSign) && atSign.length === 1 ? atSign[0] : Array.isArray(atSign) ? atSign.join(',') : null },
            });
        },
    );
    // ---------------------------------------------------------------------------------------------
    // Plain correct-behavior cases (plan 24-13 Task 2, committed inside the AUD-SCRIPTS-004 fix; their
    // RED runs are in the 24-13 SUMMARY). In process, through the startup step's own exported functions
    // (checkDeliberateBuyGuards, confirmDeliberateBuy, executeDeliberateBuy, runDeliberateBuy): the
    // claim and the reservation are in-memory state of the one bot process, so a race between the
    // deliberate buy and a snipe is a race inside that process.
    // ---------------------------------------------------------------------------------------------

    it(
        'race: a snipe event for the same token while the deliberate buy waits at its confirmation is skipped (buy.skip.claimed), and the token gets exactly one buy',
        { timeout: 120_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            await listen(sc);
            sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
            const instruction = { chain: 'eth', token: getAddress(sc.token), amountWei: parseEther('0.01'), amountText: '0.01' };
            const t = scriptedIo();
            const verdict = sc.graph.bot.checkDeliberateBuyGuards(sc.ctx, instruction);
            let authorization: unknown;
            let confirmed = false;
            inFlight(
                sc.graph.bot.confirmDeliberateBuy(t.io, sc.ctx, sc.dex, instruction, verdict).then((v: unknown) => {
                    authorization = v;
                    confirmed = true;
                }),
            );
            // While the confirmation waits: the token's launch event reaches the bot's listener.
            const from = recordedLogs().length;
            await sc.fireNewPair();
            const tradeRows = (): number =>
                (sc.graph.db.prepare('SELECT COUNT(*) AS n FROM trades WHERE token = ?').get(sc.token.toLowerCase()) as { n: number }).n;
            await driveChain(sc, {
                mode: 'land',
                until: () => opLogged('buy.skip.claimed', from) || tradeRows() > 0,
                what: 'the snipe of the same token being skipped (or buying)',
                maxVirtualMs: 120_000,
            });
            const skipped = opEntries('buy.skip.claimed', from).some((e) => String(e.token).toLowerCase() === sc.token.toLowerCase());
            t.feed(`BUY 0.01 eth ${sc.token}`);
            await driveChain(sc, { mode: 'land', until: () => confirmed, what: 'the confirmation', maxVirtualMs: 60_000 });
            let done = false;
            sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, instruction.amountWei, sc.dex, authorization as never).then(
                () => (done = true),
                () => (done = true),
            );
            await driveChain(sc, { mode: 'land', until: () => done, what: 'the deliberate buy settling', maxVirtualMs: 300_000 });
            mayBeMissing(sc.graph.bot.releaseDeliberateHold)?.(verdict);
            await settleAntiRugArming(sc, 1);
            const wallet = sc.wallet.address.toLowerCase();
            const landed = sc.node.submitted.filter(
                (s) => s.status === 'mined' && (s.tx.from ?? '').toLowerCase() === wallet && s.tx.to?.toLowerCase() === sc.dex.routerAddress.toLowerCase(),
            );
            expect(skipped).toBe(true);
            expect(landed).toHaveLength(1);
            expect(tradeRows()).toBe(1);
            expect(sc.graph.db.prepare('SELECT source, state FROM buy_intents WHERE token = ?').all(sc.token.toLowerCase())).toEqual([
                { source: 'deliberate', state: 'landed' },
            ]);
        },
    );

    it(
        'race: with MAX_OPEN_POSITIONS one short of full, the deliberate buy waiting at its confirmation holds the last slot, so a concurrent qualifying snipe of another token is refused and exactly one buy lands',
        { timeout: 120_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { MAX_OPEN_POSITIONS: '1' } });
            sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
            const b = secondLaunch(sc);
            await sc.graph.bot.startDexListener(sc.ctx, b.dex);
            await stepUntilTrue(() => subscribedTo(sc, b.dex.factoryAddress), { what: "the bot subscribing to PairCreated on B's factory" });
            const instruction = { chain: 'eth', token: getAddress(sc.token), amountWei: parseEther('0.01'), amountText: '0.01' };
            const t = scriptedIo();
            const verdict = sc.graph.bot.checkDeliberateBuyGuards(sc.ctx, instruction);
            let authorization: unknown;
            let confirmed = false;
            inFlight(
                sc.graph.bot.confirmDeliberateBuy(t.io, sc.ctx, sc.dex, instruction, verdict).then((v: unknown) => {
                    authorization = v;
                    confirmed = true;
                }),
            );
            // While the confirmation waits: a qualifying launch of another token B.
            const from = recordedLogs().length;
            await b.fire();
            const wallet = sc.wallet.address.toLowerCase();
            const bSends = (): number =>
                sc.node.submitted.filter((s) => (s.tx.from ?? '').toLowerCase() === wallet && s.tx.to?.toLowerCase() === b.dex.routerAddress.toLowerCase())
                    .length;
            await driveChain(sc, {
                mode: 'land',
                until: () => msgLogged('Risk check failed, skipping snipe', from) || bSends() > 0,
                what: 'the snipe of B being refused by the risk gate (or buying)',
                maxVirtualMs: 120_000,
            });
            await driveChain(sc, { mode: 'land', until: () => false, what: 'any snipe of B going on', maxVirtualMs: 30_000 }).catch(() => undefined);
            const bRefused = msgLogged('Risk check failed, skipping snipe', from);
            t.feed(`BUY 0.01 eth ${sc.token}`);
            await driveChain(sc, { mode: 'land', until: () => confirmed, what: 'the confirmation', maxVirtualMs: 60_000 });
            let done = false;
            sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, instruction.amountWei, sc.dex, authorization as never).then(
                () => (done = true),
                () => (done = true),
            );
            await driveChain(sc, { mode: 'land', until: () => done, what: 'the deliberate buy settling', maxVirtualMs: 300_000 });
            mayBeMissing(sc.graph.bot.releaseDeliberateHold)?.(verdict);
            await settleAntiRugArming(sc, 1);
            const landed = sc.node.submitted.filter(
                (s) =>
                    s.status === 'mined' &&
                    (s.tx.from ?? '').toLowerCase() === wallet &&
                    [sc.dex.routerAddress, b.dex.routerAddress].some((r) => s.tx.to?.toLowerCase() === r.toLowerCase()),
            );
            expect(bRefused).toBe(true);
            expect(bSends()).toBe(0);
            expect(landed).toHaveLength(1);
            expect(must(landed[0], 'landed[0]').tx.to?.toLowerCase()).toBe(sc.dex.routerAddress.toLowerCase());
        },
    );

    it(
        'full cap: with MAX_OPEN_POSITIONS full, the deliberate buy is offered OVERRIDE max-open-positions; refused without it (its forced reservation released), and with it exactly that one buy goes through while the cap keeps snipes refused',
        { timeout: 180_000 },
        async () => {
            // Plan 24-13 continuation (operator ruling D-70): this case bought more of the held token T; D-70 refuses
            // a deliberate buy of a token the chain still holds (before the confirmation), so it buys a second
            // token B. The startup step buys on the chain's first V2 DEX (uniswap-v2), so T is held on
            // sushiswap-v2 and B is launched on uniswap-v2 (secondLaunch).
            const sc = await createScenario({
                chain: 'eth',
                dexType: 'v2',
                dexName: 'sushiswap-v2',
                overrides: { MAX_OPEN_POSITIONS: '1' },
            });
            // The one open position the cap allows: a held position of the scenario token T.
            await heldPosition(sc);
            // Past SNIPE_COOLDOWN_MS (30 s in test/.env.test) since the held position's buy.
            await driveChain(sc, { mode: 'land', until: () => false, what: 'past the cooldown', maxVirtualMs: 31_000 }).catch(() => undefined);
            const b = secondLaunch(sc);
            expect(b.dex.name).toBe('uniswap-v2');
            sc.node.setRead(b.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [b.pair]));
            const instruction = { chain: 'eth', token: getAddress(b.token), amountWei: parseEther('0.01'), amountText: '0.01' };
            const { riskCountedInputs, canSnipe } = await import('../../../src/risk/riskManager.ts');
            const openBefore = riskCountedInputs('eth').openPositions;
            expect(openBefore).toBe(1);
            // (1) Not overridden: refused naming the cap; the forced reservation is released.
            const refusedIo = scriptedIo(['no']);
            let step1 = false;
            inFlight(sc.graph.bot.runDeliberateBuy([sc.ctx], instruction, refusedIo.io).then(() => (step1 = true)));
            await driveChain(sc, { mode: 'land', until: () => step1, what: 'the refused deliberate step', maxVirtualMs: 60_000 });
            const refusedLine = opEntries('deliberate.refused').at(-1);
            expect(refusedLine?.guards).toEqual(['max-open-positions']);
            expect(riskCountedInputs('eth').openPositions).toBe(openBefore);
            // (2) Overridden: the override is logged and alerted; while the operator is at the BUY prompt the
            // forced reservation holds a slot over the cap (counted) and a snipe stays refused; the one buy lands.
            const okIo = scriptedIo(['OVERRIDE max-open-positions']);
            let atPrompt: { open: number; snipeAllowed: boolean } | null = null;
            okIo.onRead((n) => {
                if (n === 2)
                    atPrompt = {
                        open: riskCountedInputs('eth').openPositions,
                        snipeAllowed: canSnipe('eth', sc.ctx.chain.snipeAmount, sc.ctx.chain.maxCapital).allowed,
                    };
            });
            let step2 = false;
            const wallet = sc.wallet.address.toLowerCase();
            const landed = (): number =>
                sc.node.submitted.filter(
                    (s) => s.status === 'mined' && (s.tx.from ?? '').toLowerCase() === wallet && s.tx.to?.toLowerCase() === b.dex.routerAddress.toLowerCase(),
                ).length;
            const landedBefore = landed();
            inFlight(sc.graph.bot.runDeliberateBuy([sc.ctx], instruction, okIo.io).then(() => (step2 = true)));
            await driveChain(sc, { mode: 'land', until: () => okIo.reads() >= 2, what: 'the BUY prompt', maxVirtualMs: 60_000 });
            okIo.feed(`BUY 0.01 eth ${b.token}`);
            await driveChain(sc, { mode: 'land', until: () => step2, what: 'the overridden deliberate buy', maxVirtualMs: 300_000 });
            expect(opEntries('deliberate.override').map((e) => e.guard)).toEqual(['max-open-positions']);
            expect(atPrompt).toEqual({ open: 2, snipeAllowed: false });
            expect(landed() - landedBefore).toBe(1);
            expect(recordedAlerts().some((a) => a.message.startsWith('*[DELIBERATE BUY OVERRIDE]*'))).toBe(true);
            await settleAntiRugArming(sc, 2);
        },
    );

    it('an executeDeliberateBuy call whose authorization names a different token refuses at signing time and sends nothing', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
        const other = '0x00000000000000000000000000000000000000aa';
        const authorization = { chain: 'eth', token: other, amountWei: parseEther('0.01'), overriddenGuards: [], confirmedAt: Date.now() };
        let outcome: unknown;
        sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, parseEther('0.01'), sc.dex, authorization).then(
            (v: unknown) => (outcome = v),
            (e: unknown) => (outcome = e),
        );
        await driveChain(sc, { mode: 'land', until: () => outcome !== undefined, what: 'the deliberate buy settling', maxVirtualMs: 300_000 });
        expect((outcome as { name?: string } | null | undefined)?.name).toBe('DeliberateBuyRefused');
        expect(opEntries('deliberate.refused.at-sign').map((e) => e.guards)).toEqual([['authorization']]);
        expect(sc.node.submitted.filter((s) => (s.tx.from ?? '').toLowerCase() === sc.wallet.address.toLowerCase())).toEqual([]);
        expect(sc.graph.db.prepare('SELECT COUNT(*) AS n FROM buy_intents').get()).toEqual({ n: 0 });
    });

    it(
        'OVERRIDE max-position-size lets exactly that one deliberate buy through; a second deliberate buy is refused again (the override is never kept)',
        { timeout: 180_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { MAX_POSITION_SIZE: '0.005' } });
            sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
            const instruction = { chain: 'eth', token: getAddress(sc.token), amountWei: parseEther('0.01'), amountText: '0.01' };
            const io1 = scriptedIo(['OVERRIDE max-position-size', `BUY 0.01 eth ${sc.token}`]);
            let step1 = false;
            inFlight(sc.graph.bot.runDeliberateBuy([sc.ctx], instruction, io1.io).then(() => (step1 = true)));
            await driveChain(sc, { mode: 'land', until: () => step1, what: 'the overridden deliberate buy', maxVirtualMs: 300_000 });
            await settleAntiRugArming(sc, 1);
            // Past SNIPE_COOLDOWN_MS (30 s in test/.env.test), so only the position-size guard refuses the second.
            await driveChain(sc, { mode: 'land', until: () => false, what: 'past the cooldown', maxVirtualMs: 31_000 }).catch(() => undefined);
            // A second deliberate buy of the same size, the operator typing the BUY phrase only: the position-size
            // guard asks again (nothing kept the override), and the phrase is not OVERRIDE max-position-size.
            // Plan 24-13 continuation (operator ruling D-70): it was the same instruction (more T); D-70 now refuses a
            // deliberate buy of the held T before its guards, so the second buy is of a token C the chain never
            // traded. It is refused at its guard prompt, before the banner, so C needs no pair.
            const tokenC = getAddress('0x00000000000000000000000000000000000000cc');
            const io2 = scriptedIo([`BUY 0.01 eth ${tokenC}`]);
            let step2 = false;
            inFlight(sc.graph.bot.runDeliberateBuy([sc.ctx], { ...instruction, token: tokenC }, io2.io).then(() => (step2 = true)));
            await driveChain(sc, { mode: 'land', until: () => step2, what: 'the second deliberate buy', maxVirtualMs: 120_000 });
            const wallet = sc.wallet.address.toLowerCase();
            const landed = sc.node.submitted.filter(
                (s) => s.status === 'mined' && (s.tx.from ?? '').toLowerCase() === wallet && s.tx.to?.toLowerCase() === sc.dex.routerAddress.toLowerCase(),
            );
            expect(landed).toHaveLength(1);
            expect(opEntries('deliberate.override').map((e) => e.guard)).toEqual(['max-position-size']);
            expect(opEntries('deliberate.refused').at(-1)?.guards).toEqual(['max-position-size']);
        },
    );
});
