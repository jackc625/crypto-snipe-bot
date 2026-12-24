// test/realpath/globalRejection.test.ts
// Phase 24 plan 24-06 Task 6 (D-01, OD-6; AC-19 second half, AC-20; D-ALERTS): the process-level
// unhandledRejection backstop and the one shared shutdown state, proven in a railed child that
// boots the REAL startMultiChainBot (fixtures/globalRejectionChild.ts) on a temp-file database and
// this test's chain, served on real loopback ports (serveLoopback).
//
// What the bot must do (src/bot.ts createBootShutdown, onUnhandledRejection, beginControlledShutdown):
//   - one escaped rejection: one error line op process.unhandled-rejection, one alert saying the
//     positions on the enabled chains (eth) are now UNMONITORED with the restart command
//     (Node 26's node.exe on src/app/main.ts), and one controlled shutdown that runs every cleanup stage once and exits with
//     the controlled-shutdown status 1, never 130 (the second-signal force exit);
//   - a second rejection during that shutdown's cleanup: logged only
//     (op process.unhandled-rejection.during-shutdown); no second alert, no second shutdown, no
//     stage skipped or repeated (AC-20);
//   - a rejection during a signal-started shutdown: logged with the same during-shutdown op, no
//     alert, each stage once, the signal path's exit status 0;
//   - a rejection inside the boot's exit-monitor resume (before the API server, the Telegram
//     listener and the signal listeners exist): the alert and the controlled shutdown exactly once;
//     the stages whose resources exist run (exit monitors and timers, the chain's WebSocket
//     provider, the database), each stage whose resource does not exist yet logs
//     op shutdown.stage.skipped-not-started once and is not run, and the boot never goes on to the
//     API server or Telegram.
// Stage effects are read in the child at process exit (EXIT_STATE: database closed, WebSocket
// provider destroyed, no exit-monitor timer), stage order and counts from its log lines, the alert
// text from the real dashboard broadcast (the rails refuse the Telegram send).
//
// Phase 24 plan 24-07 (D-63, amends D-01): the same for an uncaught exception, a throw out of a real
// timer callback (the shape of AUD-ANTIRUG-026), on the same one-time shutdown state:
//   - one throw after the boot: one error line op process.uncaught-exception (origin
//     uncaughtException), one UNMONITORED alert naming eth and the node.exe restart command, one controlled shutdown,
//     every stage once, exit 1;
//   - a second throw, or a throw after a rejection, during that shutdown's cleanup: logged only
//     (op process.uncaught-exception.during-shutdown); one alert, one shutdown, no stage skipped;
//   - a throw inside the boot's exit-monitor resume: as the rejection case (the same window).
// It needs a real Node process (the railed child): in a Vitest worker, Vitest's own
// uncaughtException handling and its fake timers decide what a timer throw does. The plan 24-07
// SUMMARY records its RED: with the D-63 commit reversed, every uncaught case fails (the child dies
// on Node's own crash: no process.uncaught-exception line, no alert, no shutdown stage).
//
// RED (plan 24-06 SUMMARY): against the code before the handler, each child dies on its first
// rejection with Node's own unhandled-rejection crash (exit 1, no process.unhandled-rejection line,
// no alert, no shutdown stage, the database still open at exit).
//
// Only the harness mocks are in use in this process; the child mocks nothing.

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { id } from 'ethers';
import type { HoldHandle } from './harness/chain.ts';
import { harnessState } from './harness/chain.ts';
import { runRailedChildToEnd, serveLoopback, type ChildRun } from './harness/loopback.ts';
import { createScenario, createTempDbFile, restartGraph, type Scenario } from './harness/world.ts';
import { buyAndMine, listen, waitAntiRugArmed } from './triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../helpers/must.ts';
import { readNow } from '../../src/infra/guardReads.ts';

const FIXTURE = 'test/realpath/fixtures/globalRejectionChild.ts';
const CHILD_TIMEOUT_MS = 110_000;
const TEST_TIMEOUT_MS = 150_000;
const LEDGER_ROOT = path.join(os.tmpdir(), 'crypto-snipe-bot-rail-ledger');
/** The restart command the UNMONITORED alert names: D-07's node.exe start, not npm start (26-REVIEW WR-03, card OD-79). */
const RESTART_TEXT = "until you restart the bot with Node 26's node.exe on src/app/main.ts";
const DEAD = '0x000000000000000000000000000000000000dead';
const CONTRACT_CODE = '0x608060405234801561001057600080fd5b50600436106100365760003560e01c8063';
const BALANCE_OF = id('balanceOf(address)').slice(0, 10);
/** The real timer, captured before any scenario installs the fixed clock. */
const REAL_SET_TIMEOUT: typeof setTimeout = globalThis.setTimeout;
const realSleep = (ms: number): Promise<void> => new Promise((resolve) => REAL_SET_TIMEOUT(resolve, ms));

/** The cleanup stage lines a completed controlled shutdown logs, each exactly once. */
const STAGE_OPS = ['shutdown.cleanup', 'shutdown.drains', 'shutdown.db', 'shutdown.complete'] as const;

let caseCounter = 0;
function newCaseId(label: string): string {
    caseCounter += 1;
    const runId = `case-realpath-global-rejection-${label}-${process.pid}-${caseCounter}-${Math.random().toString(36).slice(2, 10)}`;
    harnessState().disposers.push(async () => {
        fs.rmSync(path.join(LEDGER_ROOT, runId), { recursive: true, force: true });
    });
    return runId;
}

interface LedgerEntry {
    kind: string;
    target?: { class?: string } | string | null;
}

/** The child ran railed, reached the network only on loopback, and was denied nothing. */
function expectLoopbackOnly(runId: string): void {
    const dir = path.join(LEDGER_ROOT, runId);
    const entries: LedgerEntry[] = [];
    for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith('.jsonl')) continue;
        for (const line of fs.readFileSync(path.join(dir, name), 'utf8').split('\n')) if (line.trim() !== '') entries.push(JSON.parse(line) as LedgerEntry);
    }
    expect(
        entries.some((e) => e.kind === 'worker-start'),
        'the child ran with the rails',
    ).toBe(true);
    const allowed = entries.filter((e) => e.kind === 'net-allow');
    expect(allowed.length, 'the child used the loopback chain').toBeGreaterThan(0);
    expect(allowed.filter((e) => typeof e.target !== 'object' || e.target === null || e.target.class !== 'loopback')).toEqual([]);
    expect(entries.filter((e) => /deny|blocked|tripwire/.test(e.kind))).toEqual([]);
}

function describeRun(r: ChildRun): string {
    return `status ${String(r.status)} signal ${String(r.signal)}\nstdout (tail):\n${r.stdout.slice(-4000)}\nstderr (tail):\n${r.stderr.slice(-3000)}`;
}

function lines(r: ChildRun): string[] {
    return r.stdout.split(/\r?\n/).filter((l) => l !== '');
}

function marker(r: ChildRun, name: string): string | undefined {
    return lines(r)
        .find((l) => l === name || l.startsWith(`${name} `))
        ?.slice(name.length + 1);
}

interface ChildLog {
    level?: number;
    op?: string;
    origin?: string;
    msg?: string;
    stage?: string;
    exitCode?: number;
    signal?: string;
    err?: { message?: string } | string;
}

function logs(r: ChildRun): ChildLog[] {
    const out: ChildLog[] = [];
    for (const l of lines(r)) {
        if (!l.startsWith('{')) continue;
        try {
            out.push(JSON.parse(l) as ChildLog);
        } catch {
            /* not a log line */
        }
    }
    return out;
}

const byOp = (r: ChildRun, op: string): ChildLog[] => logs(r).filter((l) => l.op === op);
const byMsg = (r: ChildRun, msg: string): ChildLog[] => logs(r).filter((l) => l.msg === msg);
const errMessage = (l: ChildLog): string => (typeof l.err === 'string' ? l.err : (l.err?.message ?? ''));

/** The dashboard notifications whose text says the positions are unmonitored. */
function unmonitoredAlerts(r: ChildRun): string[] {
    const out: string[] = [];
    for (const l of lines(r)) {
        if (!l.startsWith('BROADCAST ')) continue;
        const ev = JSON.parse(l.slice('BROADCAST '.length)) as { type?: string; data?: { message?: string } };
        if (ev.type === 'notification' && (ev.data?.message ?? '').includes('UNMONITORED')) out.push(must(must(ev.data, 'ev.data').message, 'ev.data.message'));
    }
    return out;
}

function exitState(r: ChildRun): { code: number; dbOpen: boolean; wsDestroyed: boolean | null; exitTimer: boolean | null } {
    const raw = marker(r, 'EXIT_STATE');
    expect(raw, `EXIT_STATE line\n${describeRun(r)}`).toBeDefined();
    return JSON.parse(must(raw, 'raw')) as { code: number; dbOpen: boolean; wsDestroyed: boolean | null; exitTimer: boolean | null };
}

/** The checker and every non-dead anti-rug allowlist address carry contract code, as on mainnet. */
function deployContracts(sc: Scenario): void {
    sc.node.setCode(sc.checker, CONTRACT_CODE);
    for (const e of [...sc.ctx.chain.antiRug.allowlistV2, ...sc.ctx.chain.antiRug.allowlistV3])
        if (e.address.toLowerCase() !== DEAD) sc.node.setCode(e.address, CONTRACT_CODE);
}

function startChild(mode: string, url: { httpUrl: string; wsUrl: string }, dbFile: string, token: string | undefined, runId: string): Promise<ChildRun> {
    return runRailedChildToEnd(process.execPath, [FIXTURE, mode, ...(token ? [token] : [])], {
        envOverrides: { DB_PATH: dbFile, ETH_RPC_URL: url.httpUrl, ETH_WS_URL: url.wsUrl, ETH_BLOCK_AGE_TOLERANCE_SEC: '1000000000' },
        timeoutMs: CHILD_TIMEOUT_MS,
        ledgerRunId: runId,
    });
}

/** A child whose boot completed, then delivered its rejections (modes one, two, signal-then-rejection). */
async function bootedChild(mode: string): Promise<ChildRun> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
    deployContracts(sc);
    const lb = await serveLoopback(sc.node);
    const runId = newCaseId(mode);
    const run = await startChild(mode, lb, createTempDbFile(), undefined, runId);
    expectLoopbackOnly(runId);
    expect(marker(run, 'CHILD_ERROR'), describeRun(run)).toBeUndefined();
    expect(marker(run, 'UNHANDLED_LISTENERS_BEFORE'), describeRun(run)).toBe('0');
    expect(lines(run), describeRun(run)).toContain('BOOTED');
    // The boot installed exactly one rejection listener (the bot's handler).
    expect(marker(run, 'UNHANDLED_LISTENERS'), describeRun(run)).toBe('1');
    expect(byMsg(run, 'Multi-chain bot fully started')).toHaveLength(1);
    return run;
}

/**
 * A child whose boot sits inside the exit-monitor resume when its fault fires (modes during-resume
 * and uncaught-during-resume): an open position from the real snipe path on a temp file, then a
 * process death and a fresh graph on the same file (this process keeps no monitor running); the
 * child's resume balanceOf read is held, and one mined block is the child's signal.
 */
async function resumeHeldChild(mode: 'during-resume' | 'uncaught-during-resume'): Promise<ChildRun> {
    const file = createTempDbFile();
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file } });
    deployContracts(sc);
    await listen(sc);
    await buyAndMine(sc);
    await waitAntiRugArmed(sc);
    await restartGraph(sc);
    const token = sc.token.toLowerCase();

    // The child's resume balanceOf read is held, so its boot sits inside the exit-monitor resume.
    let held: HoldHandle | undefined;
    // eslint-disable-next-line prefer-const -- the hold's after() callback reads `held`; declared first so a call before the assignment reads undefined, not a TDZ error
    held = sc.node.hold('eth_call', { selector: BALANCE_OF, to: token, after: () => (held?.heldCount ?? 0) === 0 });
    const lb = await serveLoopback(sc.node);
    const runId = newCaseId(mode);
    let ended = false;
    const child = startChild(mode, lb, file, token, runId).finally(() => {
        ended = true;
    });
    // Wait (real time) for the read to park, then mine one block: the child's signal.
    for (let i = 0; i < 2_400 && held.parkedNow === 0 && !readNow(() => ended); i++) await realSleep(25);
    const parkedWhileRunning = held.parkedNow === 1;
    if (parkedWhileRunning) sc.node.mine({ include: [] });
    const run = await child;
    held.release();
    expect(parkedWhileRunning, describeRun(run)).toBe(true);
    expectLoopbackOnly(runId);
    expect(marker(run, 'CHILD_ERROR'), describeRun(run)).toBeUndefined();
    expect(marker(run, 'UNHANDLED_LISTENERS_BEFORE')).toBe('0');
    expect(marker(run, 'SIGNAL_SEEN'), describeRun(run)).toBeDefined();
    return run;
}

/** Every cleanup stage of a completed shutdown logged exactly once, with nothing skipped. */
function expectEveryStageOnce(run: ChildRun, exitCode: number): void {
    for (const op of STAGE_OPS) expect(byOp(run, op), `${op}\n${describeRun(run)}`).toHaveLength(1);
    expect(byOp(run, 'shutdown.api')).toHaveLength(1);
    expect(byMsg(run, 'Dashboard API server stopped')).toHaveLength(1);
    expect(byOp(run, 'shutdown.stage.skipped-not-started')).toEqual([]);
    expect(must(byOp(run, 'shutdown.complete')[0], "byOp(run, 'shutdown.complete')[0]").exitCode).toBe(exitCode);
    const order = logs(run)
        .filter(
            (l) =>
                l.op !== undefined && (['shutdown.cleanup', 'shutdown.api', 'shutdown.drains', 'shutdown.db', 'shutdown.complete'] as string[]).includes(l.op),
        )
        .map((l) => l.op);
    expect(order).toEqual(['shutdown.cleanup', 'shutdown.api', 'shutdown.drains', 'shutdown.db', 'shutdown.complete']);
    const state = exitState(run);
    expect(state).toMatchObject({ code: exitCode, dbOpen: false, wsDestroyed: true });
    expect(run.status, describeRun(run)).toBe(exitCode);
}

describe('the process-level unhandledRejection backstop (D-01, AC-19, AC-20)', () => {
    it(
        'one rejection after the boot: one process.unhandled-rejection line, one UNMONITORED alert naming eth and the node.exe restart command, every shutdown stage once, exit 1 (never 130)',
        async () => {
            const run = await bootedChild('one');
            const rejected = byOp(run, 'process.unhandled-rejection');
            expect(rejected, describeRun(run)).toHaveLength(1);
            expect(must(rejected[0], 'rejected[0]').level).toBe(50);
            expect(errMessage(must(rejected[0], 'rejected[0]'))).toBe('global-rejection-probe first');
            expect(byOp(run, 'process.unhandled-rejection.during-shutdown')).toEqual([]);
            const alerts = unmonitoredAlerts(run);
            expect(alerts, describeRun(run)).toHaveLength(1);
            expect(alerts[0]).toContain('Positions on eth are now UNMONITORED');
            expect(alerts[0]).toContain(RESTART_TEXT);
            expect(byOp(run, 'shutdown.controlled.begun')).toHaveLength(1);
            expect(byMsg(run, 'Graceful shutdown begun (two-stage SIGINT) — send the signal again to force-exit now')).toEqual([]);
            expectEveryStageOnce(run, 1);
            expect(run.status).not.toBe(130);
        },
        TEST_TIMEOUT_MS,
    );

    it(
        'a second rejection during the controlled shutdown starts no second shutdown and skips no stage: it is only logged (process.unhandled-rejection.during-shutdown)',
        async () => {
            const run = await bootedChild('two');
            expect(lines(run).filter((l) => l.startsWith('REJECTION_FIRED '))).toEqual(['REJECTION_FIRED first', 'REJECTION_FIRED second']);
            const first = byOp(run, 'process.unhandled-rejection');
            expect(first, describeRun(run)).toHaveLength(1);
            expect(errMessage(must(first[0], 'first[0]'))).toBe('global-rejection-probe first');
            const second = byOp(run, 'process.unhandled-rejection.during-shutdown');
            expect(second, describeRun(run)).toHaveLength(1);
            expect(errMessage(must(second[0], 'second[0]'))).toBe('global-rejection-probe second');
            // The second arrived while the first shutdown was in its cleanup (after it started, before
            // the database closed), and nothing else repeated.
            const seqOf = (op: string): number => logs(run).findIndex((l) => l.op === op);
            expect(seqOf('process.unhandled-rejection.during-shutdown')).toBeGreaterThan(seqOf('shutdown.cleanup'));
            expect(seqOf('process.unhandled-rejection.during-shutdown')).toBeLessThan(seqOf('shutdown.db'));
            expect(unmonitoredAlerts(run)).toHaveLength(1);
            expect(byOp(run, 'shutdown.controlled.begun')).toHaveLength(1);
            expectEveryStageOnce(run, 1);
        },
        TEST_TIMEOUT_MS,
    );

    it(
        'a rejection during a signal-started shutdown is only logged with the during-shutdown op: no alert, each stage once, the signal path exit status 0',
        async () => {
            const run = await bootedChild('signal-then-rejection');
            expect(lines(run)).toContain('SIGNAL_EMITTED SIGTERM');
            const begun = byMsg(run, 'Graceful shutdown begun (two-stage SIGINT) — send the signal again to force-exit now');
            expect(begun, describeRun(run)).toHaveLength(1);
            expect(must(begun[0], 'begun[0]').signal).toBe('SIGTERM');
            expect(byOp(run, 'shutdown.controlled.begun')).toEqual([]);
            const during = byOp(run, 'process.unhandled-rejection.during-shutdown');
            expect(during, describeRun(run)).toHaveLength(1);
            expect(errMessage(must(during[0], 'during[0]'))).toBe('global-rejection-probe during-signal');
            expect(byOp(run, 'process.unhandled-rejection')).toEqual([]);
            expect(unmonitoredAlerts(run)).toEqual([]);
            expect(byMsg(run, 'Second signal — forcing immediate exit')).toEqual([]);
            expectEveryStageOnce(run, 0);
        },
        TEST_TIMEOUT_MS,
    );

    it(
        "a rejection inside the boot's exit-monitor resume (before the API server, Telegram and the signal listeners): one alert and one controlled shutdown; created stages run, the others are skipped, and the boot stops",
        async () => {
            const run = await resumeHeldChild('during-resume');
            // The boot was inside the exit-monitor resume.
            expect(byMsg(run, 'Resuming exit monitor for pending token')).toHaveLength(1);
            expect(byOp(run, 'exit.monitor.resumed')).toEqual([]);

            // The alert and the controlled shutdown, exactly once.
            expect(byOp(run, 'process.unhandled-rejection'), describeRun(run)).toHaveLength(1);
            const alerts = unmonitoredAlerts(run);
            expect(alerts).toHaveLength(1);
            expect(alerts[0]).toContain('Positions on eth are now UNMONITORED');
            expect(alerts[0]).toContain(RESTART_TEXT);
            expect(byOp(run, 'shutdown.controlled.begun')).toHaveLength(1);
            for (const op of STAGE_OPS) expect(byOp(run, op), `${op}\n${describeRun(run)}`).toHaveLength(1);
            // Stages whose resource did not exist yet: skipped once each, not run.
            expect(byOp(run, 'shutdown.stage.skipped-not-started').map((l) => l.stage)).toEqual(['API server', 'Telegram listener']);
            expect(byOp(run, 'shutdown.api')).toEqual([]);
            // Stages whose resource existed ran: the chain's WebSocket provider destroyed, the database
            // closed, no exit-monitor timer left, exit 1.
            expect(exitState(run)).toEqual({ code: 1, dbOpen: false, wsDestroyed: true, exitTimer: false });
            expect(run.status).toBe(1);
            // The boot never went on to the API server or Telegram after the shutdown began.
            expect(lines(run)).not.toContain('BOOTED');
            expect(byMsg(run, 'API server started')).toEqual([]);
            expect(byMsg(run, 'Dashboard API server started')).toEqual([]);
            expect(logs(run).filter((l) => /^Telegram (listener|env vars missing)/.test(l.msg ?? ''))).toEqual([]);
        },
        TEST_TIMEOUT_MS,
    );
});

describe('the process-level uncaughtException backstop (D-63, amends D-01; AC-19, AC-20)', () => {
    /** The boot installed exactly one uncaughtException listener (the bot's), on top of none. */
    const expectUncaughtListenerInstalled = (run: ChildRun): void => {
        expect(marker(run, 'UNCAUGHT_LISTENERS_BEFORE'), describeRun(run)).toBe('0');
        expect(marker(run, 'UNCAUGHT_LISTENERS'), describeRun(run)).toBe('1');
    };
    const seqOf = (run: ChildRun, op: string): number => logs(run).findIndex((l) => l.op === op);

    it(
        'one timer throw after the boot: one process.uncaught-exception line, one UNMONITORED alert naming eth and the node.exe restart command, every shutdown stage once, exit 1',
        async () => {
            const run = await bootedChild('uncaught-one');
            expectUncaughtListenerInstalled(run);
            expect(lines(run).filter((l) => l.startsWith('UNCAUGHT_FIRED '))).toEqual(['UNCAUGHT_FIRED first']);
            const thrown = byOp(run, 'process.uncaught-exception');
            expect(thrown, describeRun(run)).toHaveLength(1);
            expect(must(thrown[0], 'thrown[0]').level).toBe(50);
            expect(errMessage(must(thrown[0], 'thrown[0]'))).toBe('global-uncaught-probe first');
            expect(must(thrown[0], 'thrown[0]').origin).toBe('uncaughtException');
            expect(byOp(run, 'process.uncaught-exception.during-shutdown')).toEqual([]);
            expect(byOp(run, 'process.unhandled-rejection')).toEqual([]);
            const alerts = unmonitoredAlerts(run);
            expect(alerts, describeRun(run)).toHaveLength(1);
            expect(alerts[0]).toContain('uncaught exception');
            expect(alerts[0]).toContain('Positions on eth are now UNMONITORED');
            expect(alerts[0]).toContain(RESTART_TEXT);
            expect(byOp(run, 'shutdown.controlled.begun')).toHaveLength(1);
            expect(byMsg(run, 'Graceful shutdown begun (two-stage SIGINT) — send the signal again to force-exit now')).toEqual([]);
            expectEveryStageOnce(run, 1);
        },
        TEST_TIMEOUT_MS,
    );

    it(
        'a second timer throw during the controlled shutdown starts no second shutdown and skips no stage: it is only logged (process.uncaught-exception.during-shutdown)',
        async () => {
            const run = await bootedChild('uncaught-two');
            expectUncaughtListenerInstalled(run);
            expect(lines(run).filter((l) => l.startsWith('UNCAUGHT_FIRED '))).toEqual(['UNCAUGHT_FIRED first', 'UNCAUGHT_FIRED second']);
            const first = byOp(run, 'process.uncaught-exception');
            expect(first, describeRun(run)).toHaveLength(1);
            expect(errMessage(must(first[0], 'first[0]'))).toBe('global-uncaught-probe first');
            const second = byOp(run, 'process.uncaught-exception.during-shutdown');
            expect(second, describeRun(run)).toHaveLength(1);
            expect(errMessage(must(second[0], 'second[0]'))).toBe('global-uncaught-probe second');
            // The second arrived while the first shutdown was in its cleanup (after it started, before
            // the database closed), and nothing else repeated.
            expect(seqOf(run, 'process.uncaught-exception.during-shutdown')).toBeGreaterThan(seqOf(run, 'shutdown.cleanup'));
            expect(seqOf(run, 'process.uncaught-exception.during-shutdown')).toBeLessThan(seqOf(run, 'shutdown.db'));
            expect(unmonitoredAlerts(run)).toHaveLength(1);
            expect(byOp(run, 'shutdown.controlled.begun')).toHaveLength(1);
            expectEveryStageOnce(run, 1);
        },
        TEST_TIMEOUT_MS,
    );

    it(
        'a timer throw during the controlled shutdown a rejection started is only logged: one shared shutdown state, one alert, every stage once',
        async () => {
            const run = await bootedChild('rejection-then-uncaught');
            expectUncaughtListenerInstalled(run);
            expect(byOp(run, 'process.unhandled-rejection'), describeRun(run)).toHaveLength(1);
            const during = byOp(run, 'process.uncaught-exception.during-shutdown');
            expect(during, describeRun(run)).toHaveLength(1);
            expect(errMessage(must(during[0], 'during[0]'))).toBe('global-uncaught-probe second');
            expect(byOp(run, 'process.uncaught-exception')).toEqual([]);
            expect(seqOf(run, 'process.uncaught-exception.during-shutdown')).toBeGreaterThan(seqOf(run, 'shutdown.cleanup'));
            expect(seqOf(run, 'process.uncaught-exception.during-shutdown')).toBeLessThan(seqOf(run, 'shutdown.db'));
            const alerts = unmonitoredAlerts(run);
            expect(alerts).toHaveLength(1);
            expect(alerts[0]).toContain('unhandled error');
            expect(byOp(run, 'shutdown.controlled.begun')).toHaveLength(1);
            expectEveryStageOnce(run, 1);
        },
        TEST_TIMEOUT_MS,
    );

    it(
        'a timer throw inside the exit-monitor resume of the boot: one alert and one controlled shutdown; created stages run, the others are skipped, and the boot stops',
        async () => {
            const run = await resumeHeldChild('uncaught-during-resume');
            expect(marker(run, 'UNCAUGHT_LISTENERS_BEFORE')).toBe('0');
            // The boot was inside the exit-monitor resume.
            expect(byMsg(run, 'Resuming exit monitor for pending token')).toHaveLength(1);
            expect(byOp(run, 'exit.monitor.resumed')).toEqual([]);
            const thrown = byOp(run, 'process.uncaught-exception');
            expect(thrown, describeRun(run)).toHaveLength(1);
            expect(errMessage(must(thrown[0], 'thrown[0]'))).toBe('global-uncaught-probe during-resume');
            const alerts = unmonitoredAlerts(run);
            expect(alerts).toHaveLength(1);
            expect(alerts[0]).toContain('Positions on eth are now UNMONITORED');
            expect(alerts[0]).toContain(RESTART_TEXT);
            expect(byOp(run, 'shutdown.controlled.begun')).toHaveLength(1);
            for (const op of STAGE_OPS) expect(byOp(run, op), `${op}\n${describeRun(run)}`).toHaveLength(1);
            expect(byOp(run, 'shutdown.stage.skipped-not-started').map((l) => l.stage)).toEqual(['API server', 'Telegram listener']);
            expect(byOp(run, 'shutdown.api')).toEqual([]);
            expect(exitState(run)).toEqual({ code: 1, dbOpen: false, wsDestroyed: true, exitTimer: false });
            expect(run.status).toBe(1);
            expect(lines(run)).not.toContain('BOOTED');
            expect(byMsg(run, 'API server started')).toEqual([]);
            expect(byMsg(run, 'Dashboard API server started')).toEqual([]);
            expect(logs(run).filter((l) => /^Telegram (listener|env vars missing)/.test(l.msg ?? ''))).toEqual([]);
        },
        TEST_TIMEOUT_MS,
    );
});
