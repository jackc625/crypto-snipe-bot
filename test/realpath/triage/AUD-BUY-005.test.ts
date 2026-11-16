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
// The fault test checks its real-path marker first (AC-09), then its knownBug. Only the harness
// mocks are in use; the child mocks nothing.

import { describe, expect, it, onTestFailed } from 'vitest';
import { spawnRailedChild, type CliResult } from '../../rails/spawnRailedChild';
import { knownBug } from '../harness/knownBug';
import { CHILD_TIMEOUT_MS, CORRECT, TEST_TIMEOUT_MS, actualOf, classify, describeRun, exitedWith, expectRailedLoopbackOnly, hasMarker, newCaseId, stdoutLines } from './fixtures/crashRun';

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

describe('AUD-BUY-005: a rejection from the un-awaited V3 pool handler ends the whole process', () => {
    it('v3-listener-unhandled-rejection-exits: a database read failing at the V3 handler\'s first statement rejects the un-awaited handler on the first pool and the process exits', { timeout: TEST_TIMEOUT_MS }, (ctx) => {
        const r = runMode('fault');
        // The path: the real V3 listener armed, the database closed, the pool pushed to its
        // subscription, no process handler installed, and the failure raised in the V3 handler.
        expect(r.stdout).toContain('ARMED dex-v3');
        expect(r.stdout).toContain('DB_CLOSED');
        expect(r.stdout).toContain('UNHANDLED_LISTENERS 0');
        expect(r.stdout).toContain('POOL_PUSHED pool-a');
        expect(r.stdout + r.stderr, 'the failure is raised in handleNewV3PoolForChain').toContain('handleNewV3PoolForChain');
        knownBug(ctx, 'AUD-BUY-005', {
            claim: 'v3-listener-unhandled-rejection-exits',
            correct: CORRECT,
            observed: exitedWith(SIGNAL),
            actual: actualOf(r, SIGNAL),
            expectedPlain: "A pool handler's rejection is contained: that pool is skipped and the bot stays up and keeps listening.",
            actualPlain: 'The un-awaited V3 pool handler rejects on the first pool (its first database read fails) and the whole bot process exits with code 1 (TypeError: The database connection is not open).',
        });
    });

    it('control (healthy): with a valid minimum both pools are handled and skipped below the minimum, and the process survives', { timeout: TEST_TIMEOUT_MS }, () => {
        const r = runMode('healthy');
        expect(r.stdout).toContain(PATH_MARKER);
        expect(classify(r)).toBe('survived');
        expect(count(r, 'QUOTER_CALLED')).toBe(2);
        expect(count(r, 'V3 pool below min liquidity threshold, skipping')).toBe(2);
        expect(r.stdout).not.toContain('"op":"flashbots.');
        expect(r.stderr).not.toContain(SIGNAL);
    });

    it('contained: with process handlers both pools reject into the handler, the listener keeps dispatching and the process survives', { timeout: TEST_TIMEOUT_MS }, () => {
        const r = runMode('contained');
        expect(r.stdout).toContain('DB_CLOSED');
        expect(r.stdout).toContain('POOL_PUSHED pool-b');
        if (!hasMarker(r, 'CONTAINED') && classify(r) === 'survived') {
            throw new Error('AUD-BUY-005 now behaves correctly in the contained case too (no process handler reached): it looks fixed; update this control with the fault claim');
        }
        const contained = stdoutLines(r).filter((l) => l.startsWith('CONTAINED unhandledRejection '));
        expect(contained).toHaveLength(2);
        for (const l of contained) expect(l).toContain(SIGNAL);
        expect(classify(r)).toBe('survived');
    });
});

describe('AUD-BUY-005: a rejection from the un-awaited V2 pair handler ends the whole process', () => {
    it('v2-listener-unhandled-rejection-exits: a database read failing at the V2 handler\'s first statement rejects the un-awaited handler on the first pair and the process exits', { timeout: TEST_TIMEOUT_MS }, (ctx) => {
        const r = runMode('fault', 'v2');
        // The path: the real V2 listener armed, the database closed, the pair pushed to its subscription.
        expect(r.stdout).toContain('ARMED dex-v2');
        expect(r.stdout).toContain('DB_CLOSED');
        expect(r.stdout).toContain('UNHANDLED_LISTENERS 0');
        expect(r.stdout).toContain('PAIR_PUSHED pair-a');
        knownBug(ctx, 'AUD-BUY-005', {
            claim: 'v2-listener-unhandled-rejection-exits',
            correct: CORRECT,
            observed: exitedWith(V2_SIGNAL),
            actual: actualOf(r, V2_SIGNAL),
            expectedPlain: "A pair handler's rejection on the V2 listener is contained: that pair is skipped and the bot stays up and keeps listening.",
            actualPlain: 'The un-awaited V2 pair handler rejects on the first pair (its first database read fails) and the whole bot process exits with code 1 (TypeError: The database connection is not open).',
        });
    });

    it('control (healthy, v2): with the database open both pairs are read by the same statement, skipped as already sniped, and the process survives', { timeout: TEST_TIMEOUT_MS }, () => {
        const r = runMode('healthy', 'v2');
        expect(r.stdout).toContain('ARMED dex-v2');
        expect(r.stdout).toContain('ROWS_INSERTED 2');
        expect(classify(r)).toBe('survived');
        expect(count(r, ALREADY_SNIPED)).toBe(2);
        expect(r.stderr).not.toContain(V2_SIGNAL);
    });

    it('contained (v2): with process handlers both pairs reject into the handler, the listener keeps dispatching and the process survives', { timeout: TEST_TIMEOUT_MS }, () => {
        const r = runMode('contained', 'v2');
        expect(r.stdout).toContain('DB_CLOSED');
        if (!hasMarker(r, 'CONTAINED') && classify(r) === 'survived') {
            throw new Error('AUD-BUY-005 now behaves correctly on the V2 listener in the contained case too (no process handler reached): it looks fixed; update this control with the v2 fault claim');
        }
        const contained = stdoutLines(r).filter((l) => l.startsWith('CONTAINED unhandledRejection '));
        expect(contained).toHaveLength(2);
        for (const l of contained) expect(l).toContain('The database connection is not open');
        expect(classify(r)).toBe('survived');
    });
});
