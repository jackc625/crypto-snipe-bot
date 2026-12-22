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
// Fixed (plan 24-19 Task 10, schema version 17): the dry-run path writes one antirug_dryrun_events row per
// rug event (src/anti-rug/dryRunOutcomes.ts), the outcome job writes its outcome an hour later (run once
// at boot after the resume and then every 5 minutes), and the route returns them. The three claims are
// fixedBug. Plain cases follow: the fields of a detection and the route's limit; a re-detection after a
// restart is recorded once; a position sold within the hour reads 'sold' with its sell time; and, through
// the graph's own modules on the scenario chain, an unknown price at detection gives no change (never 0)
// and a failing quote leaves the outcome pending, then 'price-unavailable' after 24 hours.
//
// Only the harness mocks are in use (harness/setup.ts). The one spy is vi.spyOn(process, 'exit'),
// which the AC-02 mock gate permits (the boot installs the real shutdown handlers).

import * as dc from 'node:diagnostics_channel';
import type * as net from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { MaxUint256 } from 'ethers';
import { recordedLogs } from '../harness/capture.ts';
import { REVERT_EMPTY, encodeResult, harnessState } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { connectDashboard } from './fixtures/AUD-BUY-011-dashboard.ts';
import { driveFor } from './fixtures/AUD-ANTIRUG-003-live.ts';
import { buyAndMine, buyRow, listen, opEntries, subscribedTo, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug.ts';
import { must } from '../../helpers/must.ts';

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
    id?: number;
    token?: string;
    pool?: string | null;
    block?: number | null;
    detectedAt?: number;
    tradeId?: number | null;
    priceAtDetection?: string | null;
    verdict?: string;
    signals?: Array<{ name?: string; value?: unknown }>;
    outcome?: {
        position?: string;
        sold_at?: unknown;
        change_pct?: unknown;
        change_reason?: unknown;
        price_1h_wei?: unknown;
        measured_at?: unknown;
        late_ms?: unknown;
        status?: unknown;
        reason?: unknown;
    } | null;
}

type DryRunModule = typeof import('../../../src/anti-rug/dryRunOutcomes.ts');

/** Give the checker and every anti-rug allowlist address contract code, as on mainnet. */
function deployContracts(sc: Scenario): void {
    sc.node.setCode(sc.checker, CONTRACT_CODE);
    for (const e of [...sc.ctx.chain.antiRug.allowlistV2, ...sc.ctx.chain.antiRug.allowlistV3])
        if (e.address.toLowerCase() !== DEAD) sc.node.setCode(e.address, CONTRACT_CODE);
}

/** A real ETH V2 snipe on a temp-file database, bought and anti-rug armed, dry run. */
async function heldPosition(): Promise<Scenario<'v2'>> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: BOOT_ENV, db: { file: createTempDbFile() } });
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

/** One rug: the deployer pulls 95 percent of the LP; the confirm block follows. Returns the dry-run count it added and the pull's block. */
async function rug(sc: Scenario<'v2'>): Promise<{ dryRuns: number; block: number }> {
    const fromLog = recordedLogs().length;
    const pull = await pullLiquidity(sc, { removeBps: 9_500n });
    await stepFor(12_000);
    sc.node.mine();
    await stepFor(12_000);
    return { dryRuns: opEntries('antirug.dry-run.would-have-sold', fromLog).length, block: pull.block };
}

/**
 * The bot process is replaced (restartGraph on the same database file) and the real
 * startMultiChainBot runs here; its API server is read from the listen diagnostics channel and a
 * logged-in client returned. The boot's signal and process handlers, the exit spy and the server are
 * undone by a harness disposer.
 */
async function restartAndBoot(
    sc: Scenario<'v2'>,
    opts: { jumpMs?: number } = {},
): Promise<{ get: (path: string) => Promise<{ status: number; body: unknown }> }> {
    const stoppedAt = Date.now();
    await restartGraph(sc);
    // The clock goes on from the stop (a harness restart winds the fake clock back to the scenario
    // start, AUD-TESTI-034), plus the time the bot was down.
    vi.setSystemTime(stoppedAt + (opts.jumpMs ?? 0));
    if (opts.jumpMs) {
        // The chain kept producing blocks while the bot was down (one fresh block, so the boot's
        // preflight sees a current tip).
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
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((code?: unknown) => {
        exitCalls.push(code);
        return undefined as never;
    });
    harnessState().disposers.push(async () => {
        for (const [event, was] of Object.entries(before)) {
            for (const l of process.listeners(event as 'SIGINT').filter((x) => !(was as unknown[]).includes(x))) process.removeListener(event, l as never);
        }
        dc.unsubscribe(LISTEN_END, onEnd);
        exitSpy.mockRestore();
        for (const s of bound)
            if (s.listening)
                await new Promise<void>((resolve) =>
                    s.close(() => {
                        resolve();
                    }),
                );
    });
    const fromLog = recordedLogs().length;
    await stepUntil(sc.graph.bot.startMultiChainBot(), { maxSteps: 20_000 });
    await stepUntilTrue(
        () =>
            recordedLogs()
                .slice(fromLog)
                .some((l) => l.msg === 'Dashboard API server started'),
        { what: "the API server's listen callback" },
    );
    expect(exitCalls, 'process.exit calls during the boot').toEqual([]);
    expect(bound, 'servers that started listening during the boot').toHaveLength(1);
    const dash = await connectDashboard((must(bound[0], 'bound[0]').address() as net.AddressInfo).port);
    const cookie = await dash.login();
    return { get: async (path: string) => dash.request('GET', path, { cookie }) };
}

/** The graph's own dry-run module (loadGraph reset the module registry, so this is the instance the graph uses). */
async function dryRunModule(): Promise<DryRunModule> {
    return import('../../../src/anti-rug/dryRunOutcomes.ts');
}

/** The dry-run detections the route returns for eth (none when the route does not exist). */
async function dryRunEvents(get: (path: string) => Promise<{ status: number; body: unknown }>, query = ''): Promise<DryRunEventView[]> {
    const reply = await get(`/api/anti-rug/dry-run-events/eth${query}`);
    const events = (reply.body as { events?: unknown } | null)?.events;
    return reply.status === 200 && Array.isArray(events) ? (events as DryRunEventView[]) : [];
}

describe('AUD-DASH-003: the dry-run review has no server record of detections or their outcome', () => {
    it('dryrun-evidence-not-persisted: two dry-run detections are not returned by the server after a restart', { timeout: CASE_TIMEOUT_MS }, async (ctx) => {
        const sc = await heldPosition();
        const first = await rug(sc);
        const second = await rug(sc);
        expect(first.dryRuns, 'the first pull was a dry-run detection').toBe(1);
        expect(second.dryRuns, 'the second pull was a dry-run detection').toBe(1);

        const { get } = await restartAndBoot(sc);
        const events = await dryRunEvents(get);

        // closes-finding: AUD-DASH-003
        fixedBug(ctx, 'AUD-DASH-003', {
            claim: 'dryrun-evidence-not-persisted',
            correct: {
                detections: [
                    { token: sc.token.toLowerCase(), verdict: 'unsafe', signals: V2_SIGNAL_NAMES },
                    { token: sc.token.toLowerCase(), verdict: 'unsafe', signals: V2_SIGNAL_NAMES },
                ],
            },
            actual: {
                detections: events.map((e) => ({ token: String(e.token).toLowerCase(), verdict: e.verdict, signals: (e.signals ?? []).map((s) => s.name) })),
            },
        });
        // Details: newest first, each with its pool, its rug block, its trades row, the probe price at
        // detection and its measured signals; no outcome before the hour.
        const tradeId = must(buyRow(sc), 'buyRow(sc)').id;
        expect(events.map((e) => e.block)).toEqual([second.block, first.block]);
        for (const e of events) {
            expect(e).toMatchObject({ pool: sc.pair.toLowerCase(), tradeId, outcome: null });
            expect(Number(e.priceAtDetection)).toBeGreaterThan(0);
            expect(must(e.signals, 'e.signals')[1]).toEqual({ name: 'destination-not-allowlisted', value: sc.dex.routerAddress.toLowerCase() });
        }
        // Signal 1 is measured against the baseline: 95 percent after the first pull, 99.75 after the second.
        expect(events.map((e) => must(e.signals, 'e.signals')[0])).toEqual([
            { name: 'lp-removed-pct', value: 99.75 },
            { name: 'lp-removed-pct', value: 95 },
        ]);
        expect(must(must(events[0], 'events[0]').detectedAt, 'events[0].detectedAt')).toBeGreaterThan(
            must(must(events[1], 'events[1]').detectedAt, 'events[1].detectedAt'),
        );
        // The route's limit: 1 gives the newest only; above 1000 is capped; 0 or text is refused; an
        // unknown chain is 404.
        expect((await dryRunEvents(get, '?limit=1')).map((e) => e.id)).toEqual([must(events[0], 'events[0]').id]);
        expect(await dryRunEvents(get, '?limit=5000')).toHaveLength(2);
        expect((await get('/api/anti-rug/dry-run-events/eth?limit=0')).status).toBe(400);
        expect((await get('/api/anti-rug/dry-run-events/eth?limit=ten')).status).toBe(400);
        expect((await get('/api/anti-rug/dry-run-events/nochain')).status).toBe(404);
    });

    it(
        'dryrun-outcome-not-recorded: an hour after a detection, with the position still held, no outcome is measured',
        { timeout: CASE_TIMEOUT_MS },
        async (ctx) => {
            const sc = await heldPosition();
            const { get } = await restartAndBoot(sc);
            await stepUntilTrue(() => subscribedTo(sc, sc.pair), { what: 'the booted anti-rug subscription on the pair' });
            expect((await rug(sc)).dryRuns, 'the pull was a dry-run detection in the booted bot').toBe(1);

            vi.setSystemTime(Date.now() + HOUR_MS);
            await stepFor(JOB_INTERVAL_MS + 30_000, 100);
            const held = (sc.graph.db.prepare("SELECT status FROM trades WHERE token = ? AND action = 'buy'").get(sc.token.toLowerCase()) as { status: string })
                .status;
            expect(held, 'the position is still held (no block mined, so no sale landed)').toBe('pending');
            const event = (await dryRunEvents(get))[0];
            const outcome = event?.outcome ?? null;
            const late = typeof outcome?.late_ms === 'number' ? outcome.late_ms : null;

            // closes-finding: AUD-DASH-003
            fixedBug(ctx, 'AUD-DASH-003', {
                claim: 'dryrun-outcome-not-recorded',
                correct: { position: 'held', priceChangeMeasured: true, lateWithinOneInterval: true },
                actual: {
                    position: outcome?.position ?? null,
                    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
                    priceChangeMeasured: typeof outcome?.change_pct === 'number' && typeof outcome?.price_1h_wei === 'string',
                    lateWithinOneInterval: late !== null && late >= 0 && late <= JOB_INTERVAL_MS,
                },
            });
            // Details: no trade moved the pool since the detection, so the price is unchanged; late_ms is
            // measured_at minus the detection's hour.
            expect(must(outcome, 'outcome').change_pct).toBeCloseTo(0, 9);
            expect(must(outcome, 'outcome').price_1h_wei).toBe(String(Number(must(event, 'event').priceAtDetection)));
            expect(must(outcome, 'outcome').late_ms).toBe(
                (must(outcome, 'outcome').measured_at as number) - (must(must(event, 'event').detectedAt, 'event.detectedAt') + HOUR_MS),
            );
            expect(opEntries('antirug.dry-run.outcome')).toHaveLength(1);
        },
    );

    it(
        'dryrun-outcome-after-restart: a detection whose hour passed while the bot was stopped gets no outcome at the next start',
        { timeout: CASE_TIMEOUT_MS },
        async (ctx) => {
            const sc = await heldPosition();
            expect((await rug(sc)).dryRuns, 'the pull was a dry-run detection').toBe(1);

            const { get } = await restartAndBoot(sc, { jumpMs: 2 * HOUR_MS });
            await stepFor(30_000, 100);
            const outcome = (await dryRunEvents(get))[0]?.outcome ?? null;
            const late = typeof outcome?.late_ms === 'number' ? outcome.late_ms : null;

            // closes-finding: AUD-DASH-003
            fixedBug(ctx, 'AUD-DASH-003', {
                claim: 'dryrun-outcome-after-restart',
                correct: { outcomeWritten: true, lateAtLeastOneHour: true },
                actual: { outcomeWritten: outcome !== null, lateAtLeastOneHour: late !== null && late >= HOUR_MS },
            });
        },
    );

    it('a rug re-detected after a restart (its backfill) is recorded once', { timeout: CASE_TIMEOUT_MS }, async () => {
        const sc = await heldPosition();
        expect((await rug(sc)).dryRuns).toBe(1);
        const { get } = await restartAndBoot(sc);
        // The booted backfill re-reads the pull's block and re-detects the same rug event; its confirm
        // block follows.
        const fromLog = recordedLogs().length;
        sc.node.mine();
        await stepFor(12_000);
        sc.node.mine();
        await stepFor(12_000);
        expect(opEntries('antirug.dry-run.would-have-sold', fromLog), 'the boot re-detected the rug').toHaveLength(1);
        expect(opEntries('antirug.dry-run.already-recorded', fromLog)).toHaveLength(1);
        expect(await dryRunEvents(get)).toHaveLength(1);
    });

    it("a position sold within the hour after its detection reads 'sold' with its sell time", { timeout: CASE_TIMEOUT_MS }, async () => {
        const sc = await heldPosition();
        const { get } = await restartAndBoot(sc);
        await stepUntilTrue(() => subscribedTo(sc, sc.pair), { what: 'the booted anti-rug subscription on the pair' });
        expect((await rug(sc)).dryRuns).toBe(1);
        const detectedAt = must(
            must((await dryRunEvents(get))[0], '(await dryRunEvents(get))[0]').detectedAt,
            "must((await dryRunEvents(get))[0], '(await dryRunEvents(get))[0]').detectedAt",
        );

        // Past the 30-minute urgency deadline the exit monitor sells; the chain lands the sale.
        vi.setSystemTime(Date.now() + 31 * 60_000);
        expect(await driveFor(sc, () => must(buyRow(sc), 'buyRow(sc)').status === 'sold', 10 * 60_000), 'the urgency sale landed').toBe(true);
        expect(Date.now()).toBeLessThan(detectedAt + HOUR_MS);
        vi.setSystemTime(detectedAt + HOUR_MS);
        await stepFor(JOB_INTERVAL_MS + 30_000, 100);
        const outcome = must(
            must((await dryRunEvents(get))[0], '(await dryRunEvents(get))[0]').outcome,
            "must((await dryRunEvents(get))[0], '(await dryRunEvents(get))[0]').outcome",
        );
        expect(outcome).toMatchObject({ position: 'sold' });
        expect(outcome.sold_at as number).toBeGreaterThan(detectedAt);
        expect(outcome.sold_at as number).toBeLessThan(detectedAt + HOUR_MS);
        expect(typeof outcome.price_1h_wei).toBe('string');
        expect(typeof outcome.change_pct).toBe('number');
    });

    it(
        "an unknown price at detection gives the later price with change_pct null ('no-price-at-detection'), never 0",
        { timeout: CASE_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
            await sc.fireNewPair();
            const { insertDryRunEvent, selectDryRunEvents } = sc.graph.dbModule;
            const detectedAt = Date.now();
            insertDryRunEvent({
                chain: 'eth',
                token: sc.token,
                pool: sc.pair,
                block: null,
                detectedAt,
                signalsJson: '[]',
                verdict: 'unsafe',
                tradeId: null,
                priceAtDetection: null,
                rugEventId: 'intent:1@0xabc',
                dexName: sc.dex.name,
                feeTier: null,
                probeAmountRaw: '1000000000000000',
                tokenDecimals: 18,
            });
            const { recordDryRunOutcomes } = await dryRunModule();
            expect(await stepUntil(recordDryRunOutcomes([sc.ctx], detectedAt + HOUR_MS - 1))).toBe(0);
            expect(await stepUntil(recordDryRunOutcomes([sc.ctx], detectedAt + HOUR_MS))).toBe(1);
            const outcome = JSON.parse(
                must(
                    must(selectDryRunEvents('eth', 10)[0], "selectDryRunEvents('eth', 10)[0]").outcome_json,
                    "must(selectDryRunEvents('eth', 10)[0], 'selectDryRunEvents(\\'eth\\', 10)[0]').outcome_json",
                ),
            ) as Record<string, unknown>;
            expect(outcome).toMatchObject({ position: 'unknown', change_pct: null, change_reason: 'no-price-at-detection' });
            expect(Number(outcome.price_1h_wei)).toBeGreaterThan(0);
            // Written once: a later run changes nothing.
            expect(await stepUntil(recordDryRunOutcomes([sc.ctx], detectedAt + 2 * HOUR_MS))).toBe(0);
        },
    );

    it("a failing quote leaves the outcome pending, and after 24 hours writes 'price-unavailable' with its reason", { timeout: CASE_TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
        await sc.fireNewPair();
        sc.node.setRead(sc.dex.routerAddress, 'getAmountsOut(uint256,address[])', REVERT_EMPTY);
        const { insertDryRunEvent, selectDryRunEvents } = sc.graph.dbModule;
        const detectedAt = Date.now();
        insertDryRunEvent({
            chain: 'eth',
            token: sc.token,
            pool: sc.pair,
            block: null,
            detectedAt,
            signalsJson: '[]',
            verdict: 'unsafe',
            tradeId: null,
            priceAtDetection: '1000',
            rugEventId: 'intent:1@0xdef',
            dexName: sc.dex.name,
            feeTier: null,
            probeAmountRaw: '1000000000000000',
            tokenDecimals: 18,
        });
        const { recordDryRunOutcomes } = await dryRunModule();
        expect(await stepUntil(recordDryRunOutcomes([sc.ctx], detectedAt + HOUR_MS))).toBe(0);
        expect(must(selectDryRunEvents('eth', 10)[0], "selectDryRunEvents('eth', 10)[0]").outcome_json).toBeNull();
        expect(opEntries('antirug.dry-run.outcome.quote-failed')).toHaveLength(1);
        expect(await stepUntil(recordDryRunOutcomes([sc.ctx], detectedAt + 24 * HOUR_MS + 1))).toBe(1);
        const outcome = JSON.parse(
            must(
                must(selectDryRunEvents('eth', 10)[0], "selectDryRunEvents('eth', 10)[0]").outcome_json,
                "must(selectDryRunEvents('eth', 10)[0], 'selectDryRunEvents(\\'eth\\', 10)[0]').outcome_json",
            ),
        ) as Record<string, unknown>;
        expect(outcome).toMatchObject({ position: 'unknown', status: 'price-unavailable', reason: 'the probe quote failed for 24 hours after the detection' });
    });
});
