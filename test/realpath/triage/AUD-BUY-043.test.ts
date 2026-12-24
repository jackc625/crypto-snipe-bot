// test/realpath/triage/AUD-BUY-043.test.ts
// Phase 24 plan 24-25 Task 3 (D-120): AUD-BUY-043 (24-REVIEW.md CR-01, S1).
//
// The finding: src/bot.ts startMultiChainBot awaits resumeAntiRugMonitoring with no containment, and
// inside it neither one position's registration (Step 3, resumeAntiRugPosition) nor one chain's arm
// (Step 4, armResumedChain) is contained. A throw from either skips everything after it (the later
// positions, the re-baselines, the chain's arm) and rejects the boot, which src/main.ts observeStart
// hands to escalateStartupFailure: "The bot could not start" on stderr and process.exit(1) at once.
// By then the DEX listeners and the exit monitors are live; they all die with no Telegram alert, no
// controlled shutdown, no in-flight-buy drain and no closeDb.
//
// How (on the real mechanism): an open position from the real snipe path on ETH (its trades,
// exit_state and lp_baseline rows written by the real code), the process dies and comes back on the
// same database file (restartGraph), then the real startMultiChainBot runs in this process through
// main.ts's own observeStart and escalateStartupFailure (its stderr and exit given to the test, so they
// record instead of writing and exiting), as main.ts starts it. The permitted process.exit spy covers
// any other exit.
//   - position-register-throw-aborts-boot: the position's stored LP-baseline pool address is not text
//     (a damaged row), so its registration throws (a TypeError at its toLowerCase). Correct: the boot
//     completes, the position's registration failure is alerted once ([ANTI-RUG NOT ARMED] naming the
//     token), the chain's anti-rug lifecycle is armed anyway, and nothing escalates a failed start.
//     Observed before the fix: the start fails, nothing is alerted, the chain is never armed.
//   - chain-arm-throw-aborts-boot: the chain's anti-rug arm fails at its first database write (the
//     dry-run start record in chain_state; the fault is a SQLite trigger, the database's own error
//     path, as test/realpath/triage/AUD-BUY-002.test.ts injects one). Correct: the boot completes, one
//     [ANTI-RUG NOT ARMED] alert names the chain, and nothing escalates a failed start. Observed before the fix: the
//     start fails and nothing is alerted.
//
// Since the fix (startMultiChainBot, resumeAntiRugMonitoring) one position's registration and one
// chain's arm are contained (alerted, retried each block), and a failure that escapes a boot step from
// the reconciliation on alerts that positions are UNMONITORED and starts the controlled shutdown, so the
// start never goes to escalateStartupFailure. Both claims below are fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts). The one spy is vi.spyOn(process, 'exit'),
// which the AC-02 mock gate permits; it records the code and returns.

import { describe, expect, it, vi } from 'vitest';
import { escalateStartupFailure, observeStart } from '../../../src/app/main.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, type Scenario } from '../harness/world.ts';
import { buyAndMine, buyRow, listen, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';

const DEAD = '0x000000000000000000000000000000000000dead';
/** Runtime code for a deployed contract (the checker and the allowlist lockers are contracts). */
const CONTRACT_CODE = '0x608060405234801561001057600080fd5b50600436106100365760003560e01c8063';
/** 26 characters: preflight cross-env rule 5 needs 16 or more. */
const BOOT_ENV = { DASHBOARD_HOST: '127.0.0.1', DASHBOARD_PORT: '0', DASHBOARD_API_KEY: 'realpath-aud-buy-043-key-0' };
const WRITE_FAULT = 'injected write fault: chain_state';

function deployContracts(sc: Scenario): void {
    sc.node.setCode(sc.checker, CONTRACT_CODE);
    for (const e of [...sc.ctx.chain.antiRug.allowlistV2, ...sc.ctx.chain.antiRug.allowlistV3])
        if (e.address.toLowerCase() !== DEAD) sc.node.setCode(e.address, CONTRACT_CODE);
}

/** An open position from the real snipe path, then a process death and a restart on the same file. */
async function heldPositionAcrossRestart(): Promise<{ sc: Scenario; tradeId: number }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: BOOT_ENV, db: { file: createTempDbFile() } });
    deployContracts(sc);
    await listen(sc);
    await buyAndMine(sc);
    await waitAntiRugArmed(sc);
    const row = buyRow(sc);
    if (!row) throw new Error('setup: the buy wrote no trades row');
    await restartGraph(sc);
    deployContracts(sc);
    return { sc, tradeId: row.id };
}

interface BootOutcome {
    /** escalateStartupFailure calls (main.ts's failed-start path). */
    startupFailures: number;
    /** What escalateStartupFailure wrote. */
    stderr: string[];
    /** The boot logged its last line. */
    completed: boolean;
    fromLog: number;
    fromAlert: number;
}

/**
 * Start the real bot as main.ts does (observeStart with escalateStartupFailure), wait until the start
 * ended (completed, or its failure handled), let the chain run a few blocks, then end a completed boot
 * through its own controlled shutdown (which closes the API server). The signal listeners the boot
 * added and the exit spy are removed whatever happened.
 */
async function bootAsMain(sc: Scenario): Promise<BootOutcome> {
    const sigintBefore = process.listeners('SIGINT');
    const sigtermBefore = process.listeners('SIGTERM');
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    const stderr: string[] = [];
    const exits: number[] = [];
    const fromLog = recordedLogs().length;
    const fromAlert = recordedAlerts().length;
    try {
        const started = observeStart(
            () => sc.graph.bot.startMultiChainBot(),
            (err) => {
                escalateStartupFailure(err, { stderr: { write: (t: string) => void stderr.push(t) }, exit: (code: number) => void exits.push(code) });
            },
        );
        await stepUntil(started, { maxSteps: 20_000 });
        await stepFor(40_000);
        const completed = recordedLogs()
            .slice(fromLog)
            .some((l) => l.msg === 'Multi-chain bot fully started');
        if (completed) expect(sc.graph.bot.beginControlledShutdown('aud-buy-043 test end')).toBe(true);
        return { startupFailures: exits.length, stderr, completed, fromLog, fromAlert };
    } finally {
        for (const l of process.listeners('SIGINT').filter((x) => !sigintBefore.includes(x))) process.removeListener('SIGINT', l);
        for (const l of process.listeners('SIGTERM').filter((x) => !sigtermBefore.includes(x))) process.removeListener('SIGTERM', l);
        exitSpy.mockRestore();
    }
}

function notArmedAlerts(from: number, needle: string): number {
    return recordedAlerts()
        .slice(from)
        .map((a) => a.message)
        .filter((m) => m.includes('[ANTI-RUG NOT ARMED]') && m.toLowerCase().includes(needle.toLowerCase())).length;
}

describe('AUD-BUY-043: one failed anti-rug registration or arm at resume aborts the boot with no alert and no controlled shutdown', () => {
    it(
        'position-register-throw-aborts-boot: a position whose anti-rug registration throws at the resume fails the whole start (exit at once, no alert, the chain never armed)',
        { timeout: 120_000 },
        async (ctx) => {
            const { sc, tradeId } = await heldPositionAcrossRestart();
            // A damaged row: the stored pool address is a blob, not text, so the registration throws.
            sc.graph.db.prepare("UPDATE lp_baseline SET pair_or_pool_address = X'00' WHERE trade_id = ?").run(tradeId);
            const out = await bootAsMain(sc);
            const chainArmed = recordedLogs()
                .slice(out.fromLog)
                .some((l) => l.obj?.op === 'antirug.listener.armed-no-positions' || l.obj?.op === 'antirug.listener.subscribed');

            // closes-finding: AUD-BUY-043
            fixedBug(ctx, 'AUD-BUY-043', {
                claim: 'position-register-throw-aborts-boot',
                correct: { startupFailures: 0, completed: true, notArmedAlerts: 1, chainArmed: true },
                actual: { startupFailures: out.startupFailures, completed: out.completed, notArmedAlerts: notArmedAlerts(out.fromAlert, sc.token), chainArmed },
            });
            // The failure observed is the damaged row's registration throw.
            if (out.startupFailures > 0) expect(out.stderr.join('')).toMatch(/toLowerCase is not a function/);
        },
    );

    it(
        'chain-arm-throw-aborts-boot: a chain whose anti-rug arm throws at the resume fails the whole start (exit at once, no alert)',
        { timeout: 120_000 },
        async (ctx) => {
            const { sc } = await heldPositionAcrossRestart();
            sc.graph.db.exec(
                `CREATE TRIGGER csb_fault_chain_state BEFORE UPDATE OF antirug_dry_run_started ON chain_state BEGIN SELECT RAISE(ABORT, '${WRITE_FAULT}'); END;`,
            );
            const out = await bootAsMain(sc);

            // closes-finding: AUD-BUY-043
            fixedBug(ctx, 'AUD-BUY-043', {
                claim: 'chain-arm-throw-aborts-boot',
                correct: { startupFailures: 0, completed: true, chainNotArmedAlerts: 1 },
                actual: { startupFailures: out.startupFailures, completed: out.completed, chainNotArmedAlerts: notArmedAlerts(out.fromAlert, sc.chain) },
            });
            // The failure observed is the injected one.
            if (out.startupFailures > 0) expect(out.stderr.join('')).toContain(WRITE_FAULT);
        },
    );
});
