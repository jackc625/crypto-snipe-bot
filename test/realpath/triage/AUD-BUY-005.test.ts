// test/realpath/triage/AUD-BUY-005.test.ts
// Phase 23 plan 23-12 Task 2 (AUDIT-02, D-07, D-08, AC-09, AC-48): AUD-BUY-005, one rejection from
// an un-awaited handler ends the whole bot process, proven as a real process death through the
// real V3 DEX listener.
//
// The finding: src has no unhandledRejection handler, and many async calls are made without await
// or .catch, so one escaped rejection exits the process with every exit monitor and anti-rug
// subscription. The concrete call exercised here: the V3 WebSocket listener in src/bot.ts
// startDexListener calls handleNewV3PoolForChain without await or .catch. Its trigger (Phase 24 plan
// 24-06, re-targeted from ETH_MIN_LIQUIDITY=abc, the finding's threshold-inventory trigger, which
// 24-09's shared parser turns into a boot refusal) is a fault that exists before and after every
// Phase 24 fix: the handler's first statement, isTokenSniped.get, on a database the bot's own
// closeDb() closed, as on the V2 claim below.
//
// How: fixtures/unhandledRejectionCrash.ts runs as a railed child (a worker cannot observe a real
// process death, RESEARCH Pitfall 3) with its own loopback chain (fixtures/loopbackChain.ts). It
// loads src/main and src/bot, builds the context with the real buildChainRegistry and
// createChainContext (the bot's real WebSocketProvider on the loopback socket), and starts the real
// startDexListener on the registry's first V3 dex. The chain pushes a real-encoded PoolCreated to
// the listener's own subscription, and eth_getLogs answers one real-encoded Mint in that block, so
// on the healthy path the real waitForLiquidity passes ("Mint found in same block as PoolCreated").
// The fixture never calls the handler. 3 s later it pushes a second pool (the listener still
// dispatches: healthy reads the bot's Mint query for it, fault and contained the push reaching the
// listener's subscription). ETH_MIN_LIQUIDITY is the valid 0.5 in every mode.
//   fault      closeDb() before the first push: isTokenSniped.get throws "The database connection
//              is not open" in handleNewV3PoolForChain (its stack names it).
//   healthy    the database open; the QuoterV2 eth_call reverts (a thin pool) and the real
//              below-minimum branch returns with no buy.
//   contained  fault with process handlers registered first.
//
// Measured on Node 22.16.0 (2026-11-11, the first trigger; the re-targeted one in plan 24-06's
// SUMMARY): the fault child exits with code 1 and the named error on stderr; healthy: both pools
// are handled, each quote reverts, each is skipped below the minimum, the process survives;
// contained: both pools' rejections reach the handler, the listener keeps dispatching, the process
// survives.
//
// The V2 WebSocket listener (review WR-21) is its own claim, v2-listener-unhandled-rejection-exits:
// the V2 listener calls handleNewPairForChain without await or .catch too, so a .catch placed only at
// the V3 call must not read as the finding fixed. The fixture's v2 path (fixtures/
// unhandledRejectionCrash.ts mainV2) arms the real V2 listener and triggers a rejection at the
// handler's first statement, isTokenSniped.get, by closing the bot's database through its own
// closeDb() before the push (better-sqlite3: "The database connection is not open"); its controls:
// healthy (database open, both tokens already recorded, so both pairs are skipped as already
// sniped by the same statement) and contained (process handlers catch both rejections).
//
// Not separately exercised here, so a pass after a fix at these two sites does not cover them: the
// V2 and V3 HTTP poll dispatches, the un-awaited startHttpPollingListener, the un-awaited
// startMultiChainBot entry, the MEV-health and wallet-balance setInterval callbacks, and the two
// async close handlers (see the finding).
//
// Phase 24 reading: a .catch at a listener's call (per-handler containment, card OD-6) flips that
// listener's claim to "looks fixed" and leaves the other listener's claim recorded; a
// process-level unhandledRejection handler installed when src/main or src/bot loads flips both
// (in-memory mutants, review WR-21). A handler installed only inside runMain or startMultiChainBot is out of reach
// (they must not run here), so the proof stays failing rather than reporting a false fix. At the
// first push each child prints UNHANDLED_LISTENERS <n> (process 'unhandledRejection' listeners).
//
// The fault test checks its real-path marker first (AC-09), then its claim. Only the harness
// mocks are in use; the child mocks nothing.
//
// Fixed by Phase 24 plan 24-06 (OD-6, D-01): every un-awaited async entry point in src/bot.ts goes
// through contain() (src/bot.ts), which escalates a rejection at its own call site (an error log
// with a dotted op, one alert naming the chain and what stopped) and never lets it reach the
// process. Both claims are fixedBug calls (correct unchanged, CORRECT); each child has no process
// handler at the trigger (UNHANDLED_LISTENERS 0, AC-19), so the fix is at the source. After each
// marker: one escalation per failed handler (both the first and the second launch, so the listener
// kept dispatching), each with one alert attempt (the rails refuse the Telegram send:
// RAIL_NOTIFIER_REFUSED, logged "Telegram alert error"), and nothing reaching a process handler.

import { describe, expect, it, onTestFailed } from 'vitest';
import { spawnRailedChild, type CliResult } from '../../rails/spawnRailedChild';
import { fixedBug } from '../harness/fixedBug';
import {
    CHILD_TIMEOUT_MS,
    CORRECT,
    TEST_TIMEOUT_MS,
    actualOf,
    classify,
    describeRun,
    expectRailedLoopbackOnly,
    hasMarker,
    newCaseId,
    stdoutLines,
} from './fixtures/crashRun';

const FIXTURE = 'test/realpath/triage/fixtures/unhandledRejectionCrash.ts';
/** The re-targeted V3 trigger's error (plan 24-06): the same database fault as the V2 claim. */
const SIGNAL = 'TypeError: The database connection is not open';
const PATH_MARKER = 'Mint found in same block as PoolCreated';
const V2_SIGNAL = 'TypeError: The database connection is not open';
const ALREADY_SNIPED = 'Already sniped token, skipping';

function runMode(mode: 'fault' | 'healthy' | 'contained', listener: 'v3' | 'v2' = 'v3'): CliResult {
    const ledgerRunId = newCaseId(`buy-005-${listener}`, mode);
    const r = spawnRailedChild('node', ['-r', 'ts-node/register/transpile-only', FIXTURE, mode, listener], { timeoutMs: CHILD_TIMEOUT_MS, ledgerRunId });
    onTestFailed(() => {
        console.error(`[AUD-BUY-005 ${listener} ${mode}] ${describeRun(r)}`);
    });
    expectRailedLoopbackOnly(ledgerRunId);
    return r;
}

const count = (r: CliResult, needle: string): number => stdoutLines(r).filter((l) => l.includes(needle)).length;

interface ChildLog {
    level?: number;
    op?: string;
    msg?: string;
    chain?: string;
    pool?: string;
    pair?: string;
    err?: { message?: string };
}

/** The child's pino JSON log lines (stdout). */
function childLogs(r: CliResult): ChildLog[] {
    const out: ChildLog[] = [];
    for (const l of stdoutLines(r)) {
        if (!l.startsWith('{')) continue;
        try {
            out.push(JSON.parse(l) as ChildLog);
        } catch {
            /* not a log line */
        }
    }
    return out;
}

/** The escalation lines of one op: [level, chain, error message, pool or pair]. */
function escalations(r: CliResult, op: string): Array<[number | undefined, string | undefined, string | undefined, string | undefined]> {
    return childLogs(r)
        .filter((l) => l.op === op)
        .map((l) => [l.level, l.chain, l.err?.message, l.pool ?? l.pair]);
}

const DB_CLOSED_MESSAGE = 'The database connection is not open';
/** One alert attempt per escalation: the rails refuse the send and the notifier logs it. */
const ALERT_REFUSED = 'Telegram alert error';

describe('AUD-BUY-005: a rejection from the un-awaited V3 pool handler ends the whole process', () => {
    it(
        "v3-listener-unhandled-rejection-exits: a database read failing at the V3 handler's first statement rejects the un-awaited handler on the first pool and the process exits",
        { timeout: TEST_TIMEOUT_MS },
        (ctx) => {
            const r = runMode('fault');
            // The path: the real V3 listener armed, the database closed, the pool pushed to its
            // subscription, no process handler installed, and the failure raised in the V3 handler.
            expect(r.stdout).toContain('ARMED dex-v3');
            expect(r.stdout).toContain('DB_CLOSED');
            expect(r.stdout).toContain('UNHANDLED_LISTENERS 0');
            expect(r.stdout).toContain('POOL_PUSHED pool-a');
            expect(r.stdout + r.stderr, 'the failure is raised in handleNewV3PoolForChain').toContain('handleNewV3PoolForChain');
            // closes-finding: AUD-BUY-005
            fixedBug(ctx, 'AUD-BUY-005', {
                claim: 'v3-listener-unhandled-rejection-exits',
                correct: CORRECT,
                actual: actualOf(r, SIGNAL),
            });
            // Contained at the listener's call: both pools' rejections escalated (error level, the chain
            // named), so the listener kept dispatching; one alert attempt each; no process handler reached.
            const esc = escalations(r, 'dex.v3.pool-handler-failed');
            expect(esc.map(([level, chain, message]) => [level, chain, message])).toEqual([
                [50, 'eth', DB_CLOSED_MESSAGE],
                [50, 'eth', DB_CLOSED_MESSAGE],
            ]);
            expect(new Set(esc.map((e) => e[3])).size, 'two different pools').toBe(2);
            expect(
                childLogs(r)
                    .filter((l) => l.op === 'dex.v3.pool-handler-failed')
                    .every((l) => (l.msg ?? '').startsWith('V3 POOL HANDLER FAILED for pool ')),
            ).toBe(true);
            expect(count(r, ALERT_REFUSED)).toBe(2);
            expect(r.stdout).toContain('POOL_PUSHED pool-b');
            expect(hasMarker(r, 'CONTAINED')).toBe(false);
        },
    );

    it(
        'control (healthy): with a valid minimum both pools are handled and skipped below the minimum, and the process survives',
        { timeout: TEST_TIMEOUT_MS },
        () => {
            const r = runMode('healthy');
            expect(r.stdout).toContain(PATH_MARKER);
            expect(classify(r)).toBe('survived');
            expect(count(r, 'QUOTER_CALLED')).toBe(2);
            expect(count(r, 'V3 pool below min liquidity threshold, skipping')).toBe(2);
            expect(r.stdout).not.toContain('"op":"flashbots.');
            expect(r.stderr).not.toContain(SIGNAL);
        },
    );

    it(
        'contained: with process handlers installed, both pools are contained at the source, so nothing reaches the handlers, the listener keeps dispatching and the process survives',
        { timeout: TEST_TIMEOUT_MS },
        () => {
            const r = runMode('contained');
            expect(r.stdout).toContain('DB_CLOSED');
            expect(r.stdout).toContain('UNHANDLED_LISTENERS 1');
            expect(r.stdout).toContain('POOL_PUSHED pool-b');
            // Old -> new (24-06): "both pools' rejections reach the process handler (two CONTAINED
            // unhandledRejection lines carrying the signal)" -> no CONTAINED line: both are contained at
            // the listener's call and escalated there; the process still survives.
            expect(stdoutLines(r).filter((l) => l.startsWith('CONTAINED '))).toEqual([]);
            expect(escalations(r, 'dex.v3.pool-handler-failed').map(([level, chain, message]) => [level, chain, message])).toEqual([
                [50, 'eth', DB_CLOSED_MESSAGE],
                [50, 'eth', DB_CLOSED_MESSAGE],
            ]);
            expect(classify(r)).toBe('survived');
        },
    );
});

describe('AUD-BUY-005: a rejection from the un-awaited V2 pair handler ends the whole process', () => {
    it(
        "v2-listener-unhandled-rejection-exits: a database read failing at the V2 handler's first statement rejects the un-awaited handler on the first pair and the process exits",
        { timeout: TEST_TIMEOUT_MS },
        (ctx) => {
            const r = runMode('fault', 'v2');
            // The path: the real V2 listener armed, the database closed, the pair pushed to its subscription.
            expect(r.stdout).toContain('ARMED dex-v2');
            expect(r.stdout).toContain('DB_CLOSED');
            expect(r.stdout).toContain('UNHANDLED_LISTENERS 0');
            expect(r.stdout).toContain('PAIR_PUSHED pair-a');
            // closes-finding: AUD-BUY-005
            fixedBug(ctx, 'AUD-BUY-005', {
                claim: 'v2-listener-unhandled-rejection-exits',
                correct: CORRECT,
                actual: actualOf(r, V2_SIGNAL),
            });
            // Contained at the listener's call: both pairs' rejections escalated, one alert attempt each.
            const esc = escalations(r, 'dex.v2.pair-handler-failed');
            expect(esc.map(([level, chain, message]) => [level, chain, message])).toEqual([
                [50, 'eth', DB_CLOSED_MESSAGE],
                [50, 'eth', DB_CLOSED_MESSAGE],
            ]);
            expect(new Set(esc.map((e) => e[3])).size, 'two different pairs').toBe(2);
            expect(count(r, ALERT_REFUSED)).toBe(2);
            expect(r.stdout).toContain('PAIR_PUSHED pair-b');
            expect(hasMarker(r, 'CONTAINED')).toBe(false);
        },
    );

    it(
        'control (healthy, v2): with the database open both pairs are read by the same statement, skipped as already sniped, and the process survives',
        { timeout: TEST_TIMEOUT_MS },
        () => {
            const r = runMode('healthy', 'v2');
            expect(r.stdout).toContain('ARMED dex-v2');
            expect(r.stdout).toContain('ROWS_INSERTED 2');
            expect(classify(r)).toBe('survived');
            expect(count(r, ALREADY_SNIPED)).toBe(2);
            expect(r.stderr).not.toContain(V2_SIGNAL);
        },
    );

    it(
        'contained (v2): with process handlers installed, both pairs are contained at the source, so nothing reaches the handlers, the listener keeps dispatching and the process survives',
        { timeout: TEST_TIMEOUT_MS },
        () => {
            const r = runMode('contained', 'v2');
            expect(r.stdout).toContain('DB_CLOSED');
            expect(r.stdout).toContain('UNHANDLED_LISTENERS 1');
            // Old -> new (24-06): two CONTAINED unhandledRejection lines -> none; both escalated at the
            // listener's call; the process still survives.
            expect(stdoutLines(r).filter((l) => l.startsWith('CONTAINED '))).toEqual([]);
            expect(escalations(r, 'dex.v2.pair-handler-failed').map(([level, chain, message]) => [level, chain, message])).toEqual([
                [50, 'eth', DB_CLOSED_MESSAGE],
                [50, 'eth', DB_CLOSED_MESSAGE],
            ]);
            expect(classify(r)).toBe('survived');
        },
    );
});
