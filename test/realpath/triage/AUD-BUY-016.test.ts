// test/realpath/triage/AUD-BUY-016.test.ts
// Phase 24 plan 24-11 Task 9 (RED first, 24-FIX-PROTOCOL.md section 3 step 2): AUD-BUY-016 (S3,
// card OD-30, ruling D-14), the Unicrypt half: src/utils/safetyProviders/unicrypt.ts called
// axios.get for the pair's locks with no timeout (the other lock providers set 10 s), inside
// retry(). The V2 safety bank (src/bot.ts) awaits every check with one Promise.all, so a Unicrypt
// answer that never arrives stalled the bank, and the handler, with no bound: the launch was never
// decided either way. (The GoPlus half, the lock query asking about the pair instead of the token,
// is the subject of test/realpath/harness.test.ts and test/realpath/scenarios/otherRoutes.test.ts;
// its BSC sibling, the Mudra-error fallback to GoPlus, is the second test here.)
//
// Real path: ordinary V2 launches through the real listener and the real safety bank. ETH's lock
// provider is Unicrypt, BSC's is Mudra (src/chainRegistry.ts); since plan 24-11 Task 10 (AUD-BUY-028,
// D-15) the lock gate also asks GoPlus, every chain's token-security provider. Fake time only.
//
// unicrypt-call-unbounded: the scenario's own Unicrypt route is wrapped so it parks every request (a
// held response: the server accepted the connection and never answers) until the test releases it;
// every other answer is the scenario's. Measured: whether the bank decided (its "Safety checks failed,
// skipping" or "All safety checks passed, buying" line) within 120 s of fake time after the first
// Unicrypt request; a bounded window, not "forever". 120 s is above the fix's bound: one attempt of
// RPC_TIMEOUT_MS (15 s in test/.env.test) since plan 24-25 Task 5 (AUD-BUY-051), four attempts with
// retry's 1, 2 and 4 s sleeps (67 s) before it. The measurement is taken first; if the bank was still waiting, the held requests
// are then answered with the scenario's own lock and the resulting buy is landed and armed before
// the labelled assertion runs, so a reversed fix fails on the label with nothing left running.
//
// mudra-fallback-asks-goplus-about-pair: the scenario's Mudra route answers HTTP 500 for this pair,
// so the GoPlus lock report decides (Task 9: mudra.ts's own fallback to GoPlus; from Task 10 the
// gate asks GoPlus on every check, once); the scenario's GoPlus fake answers per queried address
// what GoPlus documents (lp_holders for the token, none for an LP pair asked about as a token).
// Measured: which address GoPlus was asked about (as "token" or "pair") and the lock gate's decision.
//
// Fixed by plan 24-11 Task 9 (OD-30, D-14): each Unicrypt attempt is bounded by RPC_TIMEOUT_MS
// (axios' timeout and a wall-clock withTimeout), and GoPlus is asked about the token and reads
// lp_holders for the pair being bought, in goplus.ts itself and through the Mudra fallback.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { harnessState, type HttpReply, type HttpRequestInfo } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { must } from '../../helpers/must.ts';

const UNICRYPT = 'https://api.unicrypt.network/api/v2/locker/pair/';
const MUDRA = 'https://api.mudra.website/api/v1/locker/pair/';
const WINDOW_MS = 120_000;

function logged(msg: string): Array<Record<string, unknown> | undefined> {
    return recordedLogs()
        .filter((l) => l.msg === msg)
        .map((l) => l.obj);
}

function bankDecided(): boolean {
    return logged('Safety checks failed, skipping').length > 0 || logged('All safety checks passed, buying').length > 0;
}

interface HeldRoute {
    /** Requests the route has parked so far. */
    parked(): number;
    /** Answer every parked request (and every later one) with the scenario's own answer. */
    release(): void;
}

/** Park every request to the scenario's Unicrypt route until release(); the answer is the scenario's own. */
function holdUnicrypt(): HeldRoute {
    const route = harnessState().httpRoutes.find((r) => r.prefix === UNICRYPT);
    if (!route) throw new Error('holdUnicrypt: the scenario has no Unicrypt route');
    const original = route.handler;
    const waiting: Array<() => void> = [];
    let count = 0;
    let released = false;
    route.handler = (req: HttpRequestInfo): Promise<HttpReply> => {
        count += 1;
        if (released) return Promise.resolve(original(req));
        return new Promise<HttpReply>((resolve, reject) => {
            waiting.push(() => {
                Promise.resolve(original(req)).then(resolve, reject);
            });
        });
    };
    return {
        parked: () => count,
        release: () => {
            released = true;
            for (const go of waiting.splice(0)) go();
        },
    };
}

/** Land the buy and wait until it is armed, so teardown cancels nothing. */
async function finishBuy(sc: Scenario<'v2'>): Promise<void> {
    const { node, graph } = sc;
    await stepUntilTrue(() => node.submitted.length === 1, { what: 'the bot sending its buy', maxSteps: 20_000 });
    await stepFor(12_000);
    node.mine({ include: [must(node.submitted[0], 'node.submitted[0]').hash] });
    await stepUntilTrue(() => graph.db.prepare('SELECT 1 FROM trades').get() !== undefined, { what: 'the trades row', maxSteps: 20_000 });
    const cursor = (): number | undefined =>
        (graph.db.prepare('SELECT last_seen_block AS b FROM chain_state WHERE chain = ?').get(sc.chain) as { b: number } | undefined)?.b;
    await stepUntilTrue(
        () =>
            recordedLogs().some((l) => l.obj?.op === 'exit.monitor.started') &&
            node.subscriptions.some((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(sc.pair.toLowerCase())) &&
            cursor() === node.head,
        { what: 'the position being armed', maxSteps: 20_000 },
    );
}

async function startListener(sc: Scenario<'v2'>): Promise<void> {
    const { node, dex } = sc;
    await sc.graph.bot.startDexListener(sc.ctx, dex);
    await stepUntilTrue(
        () =>
            node.subscriptions.some(
                (s) => s.kind === 'logs' && String((s.filter as { address?: string }).address).toLowerCase() === dex.factoryAddress.toLowerCase(),
            ),
        { what: 'the factory subscription' },
    );
}

/** The addresses GoPlus token_security was asked about, each named "token", "pair" or kept as is. */
function goplusAsked(sc: Scenario<'v2'>): string[] {
    return harnessState()
        .httpLog.filter((h) => h.method === 'get' && h.url === `https://api.gopluslabs.io/api/v1/token_security/${sc.ctx.chain.chainId}`)
        .map((h) => String((h.params as { contract_addresses?: unknown } | undefined)?.contract_addresses).toLowerCase())
        .map((a) => (a === sc.token.toLowerCase() ? 'token' : a === sc.pair.toLowerCase() ? 'pair' : a));
}

describe('AUD-BUY-016: the lock providers are bounded and GoPlus is asked about the token', () => {
    it('unicrypt-call-unbounded: on ETH, a Unicrypt lock request that is never answered keeps the V2 safety bank from deciding for 120 s of fake time', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        expect(sc.ctx.chain.safetyApis.liquidityLock).toBe('unicrypt');
        const held = holdUnicrypt();
        await startListener(sc);
        await sc.fireNewPair();
        await stepUntilTrue(() => held.parked() >= 1, { what: 'the first Unicrypt lock request', maxSteps: 20_000 });
        // The lock request was for this pair.
        expect(harnessState().httpLog.some((h) => h.url.toLowerCase().startsWith(`${UNICRYPT}${sc.pair.toLowerCase()}?`))).toBe(true);

        const end = Date.now() + WINDOW_MS;
        while (!bankDecided() && Date.now() < end) await stepFor(500);
        const decided = bankDecided();
        // Release the held requests either way; a bank still waiting then decides and buys, and that
        // buy is landed and armed before the assertion, so nothing is left running at teardown.
        held.release();
        if (!decided) await finishBuy(sc);

        // closes-finding: AUD-BUY-016
        fixedBug(ctx, 'AUD-BUY-016', {
            claim: 'unicrypt-call-unbounded',
            correct: { bankDecidedWithin120s: true },
            actual: { bankDecidedWithin120s: decided },
        });
        // The bound worked as built: the one attempt (plan 24-25, AUD-BUY-051) was parked and given up on, and no
        // Unicrypt lock was counted; the bank then decided on the other reports (since plan 24-11
        // Task 10 the gate also asks GoPlus, whose report names the scenario's lock custodian holding
        // the whole LP supply), so the bot buys; that buy is landed and armed.
        expect(held.parked()).toBe(1);
        expect(logged('Unicrypt API failed; no Unicrypt lock is counted')).toHaveLength(1);
        expect(logged('All safety checks passed, buying')).toHaveLength(1);
        await finishBuy(sc);
    });

    it('mudra-fallback-asks-goplus-about-pair: on BSC, when Mudra fails, the GoPlus fallback is asked about the token and reads its LP lock, and the bot buys', async (ctx) => {
        const sc = await createScenario({ chain: 'bsc', dexType: 'v2' });
        const { node } = sc;
        expect(sc.ctx.chain.safetyApis.liquidityLock).toBe('mudra');
        const route = harnessState().httpRoutes.find((r) => r.prefix === MUDRA);
        if (!route) throw new Error('the scenario has no Mudra route');
        route.handler = (): HttpReply => ({ status: 500, data: { message: 'internal error' } });
        await startListener(sc);
        await sc.fireNewPair();
        const end = Date.now() + WINDOW_MS;
        while (!bankDecided() && Date.now() < end) await stepFor(500);
        // Mudra was asked about this pair and failed (one attempt since plan 24-25, AUD-BUY-051), so the fallback ran.
        expect(harnessState().httpLog.filter((h) => h.url.toLowerCase() === `${MUDRA}${sc.pair.toLowerCase()}`)).toHaveLength(1);
        const skip = logged('Safety checks failed, skipping')[0] as { checks?: Record<string, unknown> } | undefined;
        const lockGatePassed = skip?.checks === undefined ? logged('All safety checks passed, buying').length > 0 : skip.checks.locked === true;
        const asked = goplusAsked(sc);
        if (node.submitted.length > 0 || logged('All safety checks passed, buying').length > 0) await finishBuy(sc);

        // closes-finding: AUD-BUY-016
        fixedBug(ctx, 'AUD-BUY-016', {
            claim: 'mudra-fallback-asks-goplus-about-pair',
            correct: { goplusAskedAbout: ['token'], lockGatePassed: true },
            actual: { goplusAskedAbout: asked, lockGatePassed },
        });
        expect(node.submitted).toHaveLength(1);
        expect(must(node.submitted[0], 'node.submitted[0]').route).toBe('bloxroute');
    });
});
