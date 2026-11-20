// test/realpath/triage/AUD-DASH-003.test.ts
// Phase 24 plan 24-19 Task 10 (card OD-67 / D-45): AUD-DASH-003, the dry-run review panel that
// tells the operator when to switch anti-rug to live selling shows only the events one browser tab
// happened to receive. The server keeps no record of a dry-run detection (src/anti-rug/exitTrigger.ts
// logs, alerts and broadcasts it, nothing more) and nothing ever measures what happened after it, so
// "zero false positives in 7 days" cannot be read from anything the dashboard can load.
//
// Every claim reaches its assertion through the real dashboard HTTP server and the real detector on
// the harness, through entry points that exist before and after the fix: a real ETH V2 snipe (bought
// and armed, dry run by default, STOP_LOSS_PCT=99 so only anti-rug acts), a real router
// removeLiquidityETH of 95 percent of the LP supply (fixtures/AUD-EXIT-014-rug.ts), the real
// startMultiChainBot in this process after a restart on the same database file (as
// ordering/boot.test.ts runs it), and GET /api/anti-rug/dry-run-events/eth on the API server that
// boot started, logged in through the real login route. Before the fix that route does not exist:
// the request falls through to the dashboard's catch-all (a 404, or the built index.html), which this
// file reads as no detections.
//
//   dryrun-evidence-not-persisted  two dry-run detections, then a restart. Correct: the route returns
//                                  both, each with its signals and verdict. Before: none.
//   dryrun-outcome-not-recorded    a restart, then one detection in the booted bot, then the clock
//                                  moved one hour and the outcome job's interval (5 minutes) run, the
//                                  position still held (no block is mined, so no sale lands). Correct:
//                                  the outcome reads position 'held' with a measured price change and
//                                  late_ms within one interval. Before: no outcome.
//   dryrun-outcome-after-restart   one detection, the bot stopped and restarted two hours later on the
//                                  clock. Correct: the boot's own run writes the outcome with late_ms
//                                  of an hour or more. Before: none.
//
// The clock jump (vi.setSystemTime) moves the fake system time; pending timers keep their place
// relative to it, so the next run of the boot's 5-minute interval comes within one interval.
//
// Only the harness mocks are in use (harness/setup.ts). The one spy is vi.spyOn(process, 'exit'),
// which the AC-02 mock gate permits (the boot installs the real shutdown handlers).

import * as dc from 'node:diagnostics_channel';
import type * as net from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { recordedLogs } from '../harness/capture';
import { MaxUint256 } from 'ethers';
import { encodeResult, harnessState } from '../harness/chain';
import { knownBug } from '../harness/knownBug';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world';
import { connectDashboard } from './fixtures/AUD-BUY-011-dashboard';
import { buyAndMine, listen, opEntries, subscribedTo, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug';

const DEAD = '0x000000000000000000000000000000000000dead';
/** Runtime code for a deployed contract (the checker and the allowlist lockers are contracts). */
const CONTRACT_CODE = '0x608060405234801561001057600080fd5b50600436106100365760003560e01c8063';
/** The boot's dashboard settings (preflight cross-env rule 5 needs a key of 16 or more characters). */
const BOOT_ENV = { DASHBOARD_HOST: '127.0.0.1', DASHBOARD_PORT: '0', DASHBOARD_API_KEY: 'realpath-dash-003-review-key', STOP_LOSS_PCT: '99' };
const LISTEN_END = 'tracing:net.server.listen:asyncEnd';
const HOUR_MS = 3_600_000;
/** The outcome job's interval (src/bot.ts). */
const JOB_INTERVAL_MS = 5 * 60_000;
const CASE_TIMEOUT_MS = 240_000;

/** The signal names a V2 dry-run detection records (src/anti-rug/dryRunOutcomes.ts firedSignals). */
const V2_SIGNAL_NAMES = ['lp-removed-pct', 'destination-not-allowlisted', 'v2-reserve-pct-below'];

interface DryRunEventView {
    token?: string;
    verdict?: string;
    signals?: Array<{ name?: string; value?: unknown }>;
    outcome?: { position?: string; change_pct?: unknown; price_1h_wei?: unknown; late_ms?: unknown } | null;
}

/** Give the checker and every anti-rug allowlist address contract code, as on mainnet. */
function deployContracts(sc: Scenario): void {
    sc.node.setCode(sc.checker, CONTRACT_CODE);
    for (const e of [...sc.ctx.chain.antiRug.allowlistV2, ...sc.ctx.chain.antiRug.allowlistV3]) if (e.address.toLowerCase() !== DEAD) sc.node.setCode(e.address, CONTRACT_CODE);
}

/** A real ETH V2 snipe on a temp-file database, bought and anti-rug armed, dry run. */
async function heldPosition(): Promise<Scenario<'v2'>> {
    const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: BOOT_ENV, db: { file: createTempDbFile() } })) as Scenario<'v2'>;
    deployContracts(sc);
    await listen(sc);
    await buyAndMine(sc);
    await waitAntiRugArmed(sc);
    expect(sc.ctx.chain.antiRug.liveExecute).toBe(false);
    // Past the 30-minute urgency deadline the exit monitor starts its routine sale, which reads the
    // allowance approve-at-buy set (answered here as the chain would). A sale lands only in a mined
    // block: where a case mines none after the deadline, the position stays held.
    sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
    return sc;
}

/** One rug: the deployer pulls 95 percent of the LP; the confirm block follows. Returns the dry-run count it added. */
async function rug(sc: Scenario<'v2'>): Promise<number> {
    const fromLog = recordedLogs().length;
    await pullLiquidity(sc, { removeBps: 9_500n });
    await stepFor(12_000);
    sc.node.mine();
    await stepFor(12_000);
    return opEntries('antirug.dry-run.would-have-sold', fromLog).length;
}

/**
 * The bot process is replaced (restartGraph on the same database file) and the real
 * startMultiChainBot runs here; its API server is read from the listen diagnostics channel and a
 * logged-in client returned. The boot's signal and process handlers, the exit spy and the server are
 * undone by a harness disposer.
 */
async function restartAndBoot(sc: Scenario<'v2'>, opts: { jumpMs?: number } = {}): Promise<{ get: (path: string) => Promise<{ status: number; body: unknown }> }> {
    await restartGraph(sc);
    if (opts.jumpMs) {
        // The bot was down this long; the chain kept producing blocks (one fresh block, so the boot's
        // preflight sees a current tip).
        vi.setSystemTime(Date.now() + opts.jumpMs);
        sc.node.mine();
    }
    const before = {
        SIGINT: process.listeners('SIGINT'),
        SIGTERM: process.listeners('SIGTERM'),
        unhandledRejection: process.listeners('unhandledRejection'),
        uncaughtException: process.listeners('uncaughtException'),
    };
    const bound: net.Server[] = [];
    const onEnd = (m: unknown): void => void bound.push((m as { server: net.Server }).server);
    dc.subscribe(LISTEN_END, onEnd);
    const exitCalls: unknown[] = [];
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: unknown) => void exitCalls.push(code)) as never);
    harnessState().disposers.push(async () => {
        for (const [event, was] of Object.entries(before)) {
            for (const l of process.listeners(event as 'SIGINT').filter((x) => !(was as unknown[]).includes(x))) process.removeListener(event, l as never);
        }
        dc.unsubscribe(LISTEN_END, onEnd);
        exitSpy.mockRestore();
        for (const s of bound) if (s.listening) await new Promise<void>((resolve) => s.close(() => resolve()));
    });
    const fromLog = recordedLogs().length;
    await stepUntil(sc.graph.bot.startMultiChainBot(), { maxSteps: 20_000 });
    await stepUntilTrue(() => recordedLogs().slice(fromLog).some((l) => l.msg === 'Dashboard API server started'), { what: "the API server's listen callback" });
    expect(exitCalls, 'process.exit calls during the boot').toEqual([]);
    expect(bound, 'servers that started listening during the boot').toHaveLength(1);
    const dash = await connectDashboard((bound[0].address() as net.AddressInfo).port);
    const cookie = await dash.login();
    return { get: async (path: string) => dash.request('GET', path, { cookie }) };
}

/** The dry-run detections the route returns for eth (none when the route does not exist). */
async function dryRunEvents(get: (path: string) => Promise<{ status: number; body: unknown }>): Promise<DryRunEventView[]> {
    const reply = await get('/api/anti-rug/dry-run-events/eth');
    const events = (reply.body as { events?: unknown } | null)?.events;
    return reply.status === 200 && Array.isArray(events) ? (events as DryRunEventView[]) : [];
}

describe('AUD-DASH-003: the dry-run review has no server record of detections or their outcome', () => {
    it('dryrun-evidence-not-persisted: two dry-run detections are not returned by the server after a restart', { timeout: CASE_TIMEOUT_MS }, async (ctx) => {
        const sc = await heldPosition();
        expect(await rug(sc), 'the first pull was a dry-run detection').toBe(1);
        expect(await rug(sc), 'the second pull was a dry-run detection').toBe(1);

        const { get } = await restartAndBoot(sc);
        const events = await dryRunEvents(get);

        knownBug(ctx, 'AUD-DASH-003', {
            claim: 'dryrun-evidence-not-persisted',
            correct: {
                detections: [
                    { token: sc.token.toLowerCase(), verdict: 'unsafe', signals: V2_SIGNAL_NAMES },
                    { token: sc.token.toLowerCase(), verdict: 'unsafe', signals: V2_SIGNAL_NAMES },
                ],
            },
            observed: { detections: [] },
            actual: { detections: events.map((e) => ({ token: String(e.token).toLowerCase(), verdict: e.verdict, signals: (e.signals ?? []).map((s) => s.name) })) },
            expectedPlain: 'After a restart the dashboard can load both dry-run detections from the server, each with its fired signals and verdict.',
            actualPlain: 'The server keeps no record of a dry-run detection: after a restart nothing can show it.',
        });
    });

    it('dryrun-outcome-not-recorded: an hour after a detection, with the position still held, no outcome is measured', { timeout: CASE_TIMEOUT_MS }, async (ctx) => {
        const sc = await heldPosition();
        const { get } = await restartAndBoot(sc);
        await stepUntilTrue(() => subscribedTo(sc, sc.pair), { what: 'the booted anti-rug subscription on the pair' });
        expect(await rug(sc), 'the pull was a dry-run detection in the booted bot').toBe(1);

        vi.setSystemTime(Date.now() + HOUR_MS);
        await stepFor(JOB_INTERVAL_MS + 30_000, 100);
        const held = (sc.graph.db.prepare("SELECT status FROM trades WHERE token = ? AND action = 'buy'").get(sc.token.toLowerCase()) as { status: string }).status;
        expect(held, 'the position is still held (no block mined, so no sale landed)').toBe('pending');
        const outcome = (await dryRunEvents(get))[0]?.outcome ?? null;
        const late = typeof outcome?.late_ms === 'number' ? outcome.late_ms : null;

        knownBug(ctx, 'AUD-DASH-003', {
            claim: 'dryrun-outcome-not-recorded',
            correct: { position: 'held', priceChangeMeasured: true, lateWithinOneInterval: true },
            observed: { position: null, priceChangeMeasured: false, lateWithinOneInterval: false },
            actual: {
                position: outcome?.position ?? null,
                priceChangeMeasured: typeof outcome?.change_pct === 'number' && typeof outcome?.price_1h_wei === 'string',
                lateWithinOneInterval: late !== null && late >= 0 && late <= JOB_INTERVAL_MS,
            },
            expectedPlain: 'An hour after the detection the server records that the position is still held, the price change since the detection, and how late the measurement was.',
            actualPlain: 'Nothing measures what happened after a dry-run detection.',
        });
    });

    it('dryrun-outcome-after-restart: a detection whose hour passed while the bot was stopped gets no outcome at the next start', { timeout: CASE_TIMEOUT_MS }, async (ctx) => {
        const sc = await heldPosition();
        expect(await rug(sc), 'the pull was a dry-run detection').toBe(1);

        const { get } = await restartAndBoot(sc, { jumpMs: 2 * HOUR_MS });
        await stepFor(30_000, 100);
        const outcome = (await dryRunEvents(get))[0]?.outcome ?? null;
        const late = typeof outcome?.late_ms === 'number' ? outcome.late_ms : null;

        knownBug(ctx, 'AUD-DASH-003', {
            claim: 'dryrun-outcome-after-restart',
            correct: { outcomeWritten: true, lateAtLeastOneHour: true },
            observed: { outcomeWritten: false, lateAtLeastOneHour: false },
            actual: { outcomeWritten: outcome !== null, lateAtLeastOneHour: late !== null && late >= HOUR_MS },
            expectedPlain: "The start after a stop writes the detection's outcome at once, marked late by the time the bot was down.",
            actualPlain: 'Nothing measures what happened after a dry-run detection, at a start or otherwise.',
        });
    });
});
