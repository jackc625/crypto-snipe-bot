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

import { describe, expect, it } from 'vitest';
import { getAddress, parseEther } from 'ethers';
import { encodeResult } from '../harness/chain';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepFor, type Scenario } from '../harness/world';
import { LANDED_MARKER, launcherWorld, pauseThroughDashboard, walletBuySends, withLauncher, type LauncherSession } from './fixtures/deliberateLauncher';
import { breaker, driveFor, liveGates, liveOverrides, noExitInFlight } from './fixtures/AUD-ANTIRUG-003-live';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug';
import { opEntries } from './fixtures/AUD-EXIT-002-position';
import { secondLaunch } from './fixtures/AUD-TX-003-second-launch';
import { driveChain, heldPosition } from './fixtures/AUD-API-001-dashboard-sell';

/** Boot, the buy and its settling window, in real time (the bot boots in about 10 s). */
const BOOT_MS = 150_000;
const SETTLE_MS = 6_000;
const LAUNCHER_TEST_MS = 420_000;
/** The prompt line the confirmation prints (plan 24-13 Task 2). */
const PROMPT_MARKER = 'Type exactly: BUY';

/** The guard names of the child's refusal (deliberate.refused or deliberate.refused.at-sign), sorted. */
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

describe('AUD-SCRIPTS-004: the deliberate buy runs no buy guard and asks for no typed confirmation', () => {
    it(
        'no-buy-guards: a deliberate buy above MAX_POSITION_SIZE with the global pause set is not refused',
        async (ctx) => {
            const w = await launcherWorld();
            w.sc.graph.dbModule.setPauseState.run(Math.floor(Date.now() / 1000), 'manual', 'aud-scripts-004 test pause');
            let broadcasts = -1;
            let guards: string[] = [];
            await withLauncher(w, { label: 'guards', amount: '0.01', envOverrides: { MAX_POSITION_SIZE: '0.005' }, input: '\n\n\n' }, async (s) => {
                await s.waitFor(() => settled(s), BOOT_MS);
                await s.waitFor(() => false, SETTLE_MS);
                broadcasts = walletBuySends(w);
                guards = refusedGuards(s, 'deliberate.refused');
            });
            knownBug(ctx, 'AUD-SCRIPTS-004', {
                claim: 'no-buy-guards',
                correct: { broadcasts: 0, refusedGuards: ['max-position-size', 'pause'] },
                observed: { broadcasts: 1, refusedGuards: [] },
                actual: { broadcasts, refusedGuards: guards },
                expectedPlain: 'A deliberate buy runs the bot buy guards: above MAX_POSITION_SIZE, or with the bot paused, it is refused naming the guards, and nothing is sent.',
                actualPlain: 'The deliberate buy checked neither the position-size cap nor the pause and bought.',
            });
        },
        LAUNCHER_TEST_MS,
    );

    it(
        'no-typed-confirmation: a deliberate buy whose terminal input is closed without a line still buys after the 5-second window',
        async (ctx) => {
            const w = await launcherWorld();
            let broadcasts = -1;
            let reason: string | null = null;
            await withLauncher(w, { label: 'confirm', amount: '0.01', input: '' }, async (s) => {
                await s.waitFor(() => settled(s), BOOT_MS);
                await s.waitFor(() => false, SETTLE_MS);
                broadcasts = walletBuySends(w);
                reason = refusalReason(s);
            });
            knownBug(ctx, 'AUD-SCRIPTS-004', {
                claim: 'no-typed-confirmation',
                correct: { broadcasts: 0, refusal: 'confirmation' },
                observed: { broadcasts: 1, refusal: null },
                actual: { broadcasts, refusal: reason },
                expectedPlain: 'Before signing, the operator must type BUY <amount> <chain> <token> exactly; with no line (end of input) the deliberate buy is refused and nothing is sent.',
                actualPlain: 'The deliberate buy asked for no typed confirmation: with the terminal input closed it waited 5 seconds and bought.',
            });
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
                    pauseStatus = await pauseThroughDashboard(s.dashboardPort()!);
                    s.writeLine(`BUY 0.01 base ${w.sc.token}`);
                }
                await s.waitFor(() => settled(s), BOOT_MS);
                await s.waitFor(() => false, SETTLE_MS);
                broadcasts = walletBuySends(w);
                guards = refusedGuards(s, 'deliberate.refused.at-sign');
            });
            knownBug(ctx, 'AUD-SCRIPTS-004', {
                claim: 'guard-changed-during-confirmation',
                correct: { broadcasts: 0, refusedGuard: 'pause' },
                observed: { broadcasts: 1, refusedGuard: null },
                actual: { broadcasts, refusedGuard: guards.length === 1 ? guards[0] : guards.length === 0 ? null : guards.join(',') },
                expectedPlain: 'A guard that changes while the operator is at the confirmation prompt (here the global pause, set through the dashboard) is applied at signing time: the buy is refused and nothing is sent.',
                actualPlain: 'The deliberate buy asked for no confirmation and checked no guard at signing time, so a pause set before the buy did not stop it.',
            });
            expect(pauseStatus === null || pauseStatus === 200).toBe(true);
        },
        LAUNCHER_TEST_MS,
    );

    it('guard-changed-during-confirmation-breaker: the anti-rug circuit breaker tripped while the deliberate buy waits at its confirmation does not stop the buy', { timeout: 120_000 }, async (ctx) => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(1) })) as Scenario<'v2'>;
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
            write: (_t: string): void => undefined,
            sleep: (ms: number): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, ms)),
            readLine: (): Promise<string | null> => (lines.length > 0 ? Promise.resolve(lines.shift()!) : new Promise<string | null>((resolve) => waiters.push(resolve))),
        };
        const feed = (l: string): void => {
            const wtr = waiters.shift();
            if (wtr) wtr(l);
            else lines.push(l);
        };
        const verdict = sc.graph.bot.checkDeliberateBuyGuards(sc.ctx, instruction);
        let authorization: unknown;
        let confirmed = false;
        sc.graph.bot.confirmDeliberateBuy(io as never, sc.ctx, b.dex, instruction, verdict as never).then((v: unknown) => {
            authorization = v;
            confirmed = true;
        });
        // While the confirmation waits: a 95% liquidity pull of the held position trips the breaker.
        await pullLiquidity(sc, { removeBps: 9_500n });
        const tripped = await driveFor(sc, () => cb.isCircuitBreakerTripped('eth') && noExitInFlight(sc), 5 * 60_000);
        feed(`BUY 0.01 eth ${b.token}`);
        await driveFor(sc, () => confirmed, 60_000);
        const wallet = sc.wallet.address.toLowerCase();
        const bBuys = (): number => sc.node.submitted.filter((x) => x.status === 'mined' && (x.tx.from ?? '').toLowerCase() === wallet && x.tx.to?.toLowerCase() === b.dex.routerAddress.toLowerCase()).length;
        let done = false;
        if (confirmed && authorization) {
            sc.graph.bot.executeDeliberateBuy(sc.ctx, b.token, instruction.amountWei, b.dex, authorization as never).then(
                () => (done = true),
                () => (done = true),
            );
            await driveChain(sc, { mode: 'land', until: () => done, what: 'the deliberate buy of B settling', maxVirtualMs: 300_000 });
        }
        await stepFor(1_000);
        const atSign = opEntries('deliberate.refused.at-sign')[0]?.guards;
        knownBug(ctx, 'AUD-SCRIPTS-004', {
            claim: 'guard-changed-during-confirmation-breaker',
            correct: { breakerTripped: true, buysLanded: 0, refusedGuard: 'circuit-breaker' },
            observed: { breakerTripped: true, buysLanded: 1, refusedGuard: null },
            actual: { breakerTripped: tripped, buysLanded: bBuys(), refusedGuard: Array.isArray(atSign) && atSign.length === 1 ? atSign[0] : Array.isArray(atSign) ? atSign.join(',') : null },
            expectedPlain: 'A circuit breaker tripped while the operator is at the confirmation prompt is applied at signing time: the buy is refused and nothing lands.',
            actualPlain: 'The deliberate buy checked no circuit breaker at signing time and bought while the chain breaker was tripped.',
        });
    });
});
