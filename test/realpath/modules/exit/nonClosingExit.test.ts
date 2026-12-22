// test/realpath/modules/exit/nonClosingExit.test.ts
// Phase 28 plan 28-52 (TEST-10): exits that end without closing the position (src/exit/nonClosing.ts), and the state they
// leave: the failure count and its pause, the re-armed poll, and the private-miss alert (src/exit/positionMemory.ts).
//
// Each case runs the real executeFullSell on a real position bought by the bot; the wallet's balance decides (D-35).
// An exit whose position closes or stays held for other reasons is characterization/fullSellLocked.test.ts.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { stepFor, stepUntil, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { encodeResult } from '../../harness/chain.ts';
import { MaxUint256 } from 'ethers';
import { driveChain, exitStatusOf, sellsSince } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { approvalsSubmitted } from '../../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, exitQuotes, exitStateRow, opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { alertsSince, allowanceInPlace, armedV2, memoryPosition, minedSold, oneOp, routerQuote, sellsFrom, startSell, walletBalance } from './exitWorld.ts';

const TIMEOUT_MS = 180_000;
const GWEI = 1_000_000_000n;

/** An anti-rug exit whose private bundle misses and whose public fallback gets no quote: something was signed, nothing sold. */
async function failedAntiRugExit(sc: Scenario<'v2'>, ref: Parameters<typeof startSell>[2]): Promise<void> {
    const fromLog = recordedLogs().length;
    routerQuote(sc, () => true);
    const sell = startSell(sc, 'anti-rug', ref);
    await driveChain(sc, { mode: 'miss', until: sell.done, what: 'the anti-rug exit ending' });
    expect(sell.result()).toBe(false);
    expect(oneOp('exit.failed.held', fromLog).why).toBe('v2-fallback-no-floor');
}

describe('an exit that ends with the position still held (handleNonClosingExit)', () => {
    it(
        'Emergency Sell All signs its approval and then gets no sell quote: a counted failed exit, alerted by name, with no sell signed',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc, pos } = await armedV2();
            const fromSubmit = sc.node.submitted.length;
            const approved = (): boolean =>
                approvalsSubmitted(sc).some((a) => sc.node.submitted.findIndex((s) => s.hash === a.hash) >= fromSubmit && sc.node.isMined(a.hash));
            sc.node.setRead(sc.token, 'allowance(address,address)', () => encodeResult(['uint256'], [approved() ? MaxUint256 : 0n]));
            routerQuote(sc, approved);
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const sell = startSell(sc, 'operator-emergency', { kind: 'trade', tradeId: pos.tradeId });
            await driveChain(sc, { mode: 'land', until: sell.done, what: 'the emergency exit ending' });
            expect(sell.result()).toBe(false);
            expect(approved()).toBe(true);
            expect(sellsFrom(sc, fromSubmit)).toEqual([]);
            expect(oneOp('exit.failed.held', fromLog)).toMatchObject({ why: 'no-sell-quote', failureCount: 1 });
            expect(exitStatusOf(sc, pos.tradeId)).toMatchObject({ exit_status: 'exit_failed_held', exit_failure_count: 1 });
            expect(alertsSince(fromAlert).filter((m) => m.startsWith('*operator-emergency sell not sent:*'))).toEqual([
                expect.stringContaining('no usable sell quote for its floor after part of the exit was signed'),
            ]);
        },
    );

    it(
        'a position held in memory under its buy intent, never priced: its failed exit counts in memory and its cleared poll is re-armed; once the buy row is written its monitor and the decimals it read move to the trade',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc, ref, intentId, clearFault } = await memoryPosition({
                beforeArm: (s) => {
                    routerQuote(s, () => true);
                },
            });
            allowanceInPlace(sc);
            expect(opEntries('exit.monitor.unbaselined')).toHaveLength(1);
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            await failedAntiRugExit(sc, ref);
            expect(oneOp('exit.failed.held', fromLog)).toMatchObject({ failureCount: 1, position: `intent:${String(intentId)}`, tradeId: null });
            expect(alertsSince(fromAlert).some((m) => m.startsWith('*[ANTI-RUG EXIT] public fallback not sent:*') && m.includes('(failure 1/5)'))).toBe(true);
            // Its poll, cleared before the exit, runs again on the state kept in memory, still without a price.
            expect(oneOp('exit.monitor.resumed', fromLog)).toMatchObject({ position: `intent:${String(intentId)}`, highWaterMark: null });
            expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token, `intent:${String(intentId)}`)).toBe(true);

            clearFault();
            await stepUntilTrue(() => opLogged('buy.intent.rebound', fromLog), { what: 'the buy row being written', maxSteps: 20_000 });
            const tradeId = Number(oneOp('buy.intent.rebound', fromLog).tradeId);
            expect(oneOp('buy.intent.rebound', fromLog)).toMatchObject({ monitor: true, antiRug: true });
            expect(exitStateRow(sc, tradeId)).toMatchObject({ entry_price: null, high_water_mark: null });
            expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token, `trade:${String(tradeId)}`)).toBe(true);
            expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token, `intent:${String(intentId)}`)).toBe(false);
            // The decimals its dust check read stay known: the next exit's dust check asks the token nothing.
            sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
            await stepFor(1_000, 50);
            const fromCall = sc.node.callLog.length;
            await failedAntiRugExit(sc, { kind: 'trade', tradeId });
            expect(sc.node.callLog.slice(fromCall).filter((c) => c.to === sc.token.toLowerCase() && c.selector === '0x313ce567')).toEqual([]);
        },
    );

    it(
        'the failed exit of a position with no saved exit state counts nothing it could keep (0) and never strips it: its poll is re-armed on a new state',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc, pos } = await armedV2();
            allowanceInPlace(sc);
            sc.graph.db.prepare('DELETE FROM exit_state WHERE trade_id = ?').run(pos.tradeId);
            const fromLog = recordedLogs().length;
            await failedAntiRugExit(sc, { kind: 'trade', tradeId: pos.tradeId });
            expect(oneOp('exit.failed.held', fromLog)).toMatchObject({ failureCount: 0, tradeId: pos.tradeId });
            expect(buyRow(sc)?.status).toBe('pending');
            expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(true);
            expect(exitStateRow(sc, pos.tradeId)).toMatchObject({ original_token_amount: pos.bought.toString() });
        },
    );
});

describe('a position whose routine exits are paused after failures', () => {
    async function paused(): Promise<{ sc: Scenario<'v2'>; bought: bigint; ref: { kind: 'trade'; tradeId: number } }> {
        const { sc, pos } = await armedV2({ overrides: { EXIT_ROUTINE_MAX_FAILURES: '1', MEV_SELL_FALLBACK_ATTEMPTS: '1' } });
        allowanceInPlace(sc);
        const ref = { kind: 'trade' as const, tradeId: pos.tradeId };
        const fromLog = recordedLogs().length;
        // The floor is quoted; the fallback's own quote, after the private bundle missed, is not.
        routerQuote(sc, () => opLogged('exit.private.not-landed', fromLog));
        const sell = startSell(sc, 'stop-loss', ref);
        await driveChain(sc, { mode: 'miss', until: sell.done, what: 'the failed stop-loss exit' });
        expect(opLogged('exit.failed.held.routine-paused', fromLog)).toBe(true);
        expect(sc.graph.exitEngine.isRoutinePaused(sc.chain, sc.token)).toBe(true);
        routerQuote(sc, () => false);
        sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
        await stepFor(1_000, 50);
        return { sc, bought: pos.bought, ref };
    }

    it('its next routine exit finds the wallet empty: the position is closed and nothing is signed', { timeout: TIMEOUT_MS }, async () => {
        const { sc, ref } = await paused();
        walletBalance(sc, () => 0n);
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;
        const sell = startSell(sc, 'trailing-stop', ref);
        await stepUntilTrue(sell.done, { what: 'the paused exit ending' });
        expect(sell.result()).toBe(false);
        expect(oneOp('exit.routine.paused-closed', fromLog)).toMatchObject({ heldBalance: '0', reason: 'trailing-stop' });
        expect(buyRow(sc)?.status).toBe('sold');
        expect(exitStateRow(sc, ref.tradeId)).toBeUndefined();
        expect(sc.graph.exitEngine.isRoutinePaused(sc.chain, sc.token)).toBe(false);
        expect(sc.node.submitted).toHaveLength(fromSubmit);
    });

    it('the operator sells it and half of it is left: the pause is lifted and the failure count starts again', { timeout: TIMEOUT_MS }, async () => {
        const { sc, bought, ref } = await paused();
        // The token moves only half of what the sale names.
        walletBalance(sc, () => (minedSold(sc) > 0n ? bought / 2n : bought));
        const fromLog = recordedLogs().length;
        const sell = startSell(sc, 'operator-sell', ref);
        await driveChain(sc, { mode: 'land', until: sell.done, what: "the operator's sale landing" });
        expect(sell.result()).toBe(false);
        expect(oneOp('exit.routine.unpaused', fromLog).tradeId).toBe(ref.tradeId);
        expect(sc.graph.exitEngine.isRoutinePaused(sc.chain, sc.token)).toBe(false);
        expect(exitStatusOf(sc, ref.tradeId)).toMatchObject({ exit_failure_count: 0 });
        expect(buyRow(sc)?.status).toBe('pending');
    });
});

describe('the poll of a position whose exit was refused because another exit holds the sell lock (rearmPollIfHeld)', () => {
    /** A stop-loss exit parked at its first balance read, holding the token's sell lock, and the token's poll cleared. */
    async function lockHeld(): Promise<{ sc: Scenario<'v2'>; ref: { kind: 'trade'; tradeId: number }; first: ReturnType<typeof startSell> }> {
        const { sc, pos } = await armedV2();
        allowanceInPlace(sc);
        const ref = { kind: 'trade' as const, tradeId: pos.tradeId };
        const hold = sc.node.hold('eth_call', { selector: 'allowance(address,address)', to: sc.token });
        const first = startSell(sc, 'stop-loss', ref);
        await stepUntilTrue(() => hold.parkedNow === 1, { what: 'the running exit' });
        await stepFor(500, 50);
        return { sc, ref, first };
    }

    it('stays off when the wallet no longer holds the token', { timeout: TIMEOUT_MS }, async () => {
        const { sc, ref } = await lockHeld();
        walletBalance(sc, () => 0n);
        const fromLog = recordedLogs().length;
        const refused = startSell(sc, 'operator-sell', ref);
        await stepUntilTrue(refused.done, { what: 'the refused exit ending' });
        expect(refused.result()).toBe(false);
        expect(oneOp('exit.sell-lock.held', fromLog)).toMatchObject({ holder: 'stop-loss', reason: 'operator-sell' });
        expect(opLogged('exit.failed.held.rearm-timer', fromLog)).toBe(false);
        expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(false);
    });

    it('is armed once when the resume arms it while the balance is being read', { timeout: TIMEOUT_MS }, async () => {
        const { sc, ref } = await lockHeld();
        const fromLog = recordedLogs().length;
        const balance = sc.node.hold('eth_call', { selector: 'balanceOf(address)', to: sc.token });
        const refused = startSell(sc, 'operator-sell', ref);
        await stepUntilTrue(() => balance.parkedNow === 1, { what: "the refused exit's balance read" });
        // The poll is armed again meanwhile, by the bot's own resume of this position.
        await stepUntil(sc.graph.exitEngine.resumeExitMonitor(sc.ctx, sc.dex, sc.token, null, sc.ctx.chain.snipeAmount, ref));
        balance.release();
        await stepUntilTrue(refused.done, { what: 'the refused exit ending' });
        expect(opEntries('exit.monitor.resumed', fromLog)).toHaveLength(1);
        expect(opLogged('exit.failed.held.rearm-timer', fromLog)).toBe(false);
        // One poll: one price quote per 5 s interval.
        const fromCall = sc.node.callLog.length;
        await stepFor(10_500, 50);
        expect(exitQuotes(sc, fromCall)).toHaveLength(2);
    });
});

describe('a private sell that misses because it can bid no higher (privateMissAlert)', () => {
    it.each([
        {
            why: 'at the tip ceiling',
            setup: (sc: Scenario): void => {
                sc.node.setFees({ maxPriorityFeePerGas: 50n * GWEI });
            },
            text: 'its bid reached the priority-fee ceiling (MEV_SELL_MAX_PRIORITY_FEE_GWEI) after 1 attempt(s)',
            cause: 'ceiling',
        },
        {
            why: 'at what the wallet can afford',
            // The sell's 300000 gas at the 10 gwei base fee plus a 0.5 gwei tip.
            setup: (sc: Scenario): void => {
                sc.node.setBalance(sc.wallet.address, 300_000n * (10n * GWEI + GWEI / 2n));
            },
            text: 'its bid stopped at what the wallet can afford after 1 attempt(s)',
            cause: 'affordability',
        },
    ])('$why: one attempt, one alert that says which bound stopped the bid', { timeout: TIMEOUT_MS }, async ({ setup, text, cause }) => {
        const { sc, pos } = await armedV2();
        allowanceInPlace(sc);
        setup(sc);
        await stepFor(500, 50);
        const fromLog = recordedLogs().length;
        const fromAlert = recordedAlerts().length;
        const fromSubmit = sc.node.submitted.length;
        const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId });
        await driveChain(sc, { mode: 'miss', until: sell.done, what: 'the exit ending' });
        expect(sellsSince(sc, fromSubmit).filter((s) => s.route === 'bundle')).toHaveLength(1);
        expect(oneOp('exit.private.missed', fromLog)).toMatchObject({ cause, attempts: 1, alerted: true });
        expect(alertsSince(fromAlert).filter((m) => m.startsWith('*stop-loss private sell not included:*'))).toEqual([expect.stringContaining(text)]);
    });
});
