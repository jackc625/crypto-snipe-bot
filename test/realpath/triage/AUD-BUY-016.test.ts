// test/realpath/triage/AUD-BUY-016.test.ts
// Phase 24 plan 24-11 Task 9 (RED first, 24-FIX-PROTOCOL.md section 3 step 2): AUD-BUY-016 (S3,
// card OD-30, ruling D-14), the Unicrypt half: src/utils/safetyProviders/unicrypt.ts calls
// axios.get for the pair's locks with no timeout (the other lock providers set 10 s), inside
// retry(). The V2 safety bank (src/bot.ts) awaits every check with one Promise.all, so a Unicrypt
// answer that never arrives stalls the bank, and the handler, with no bound: the launch is never
// decided either way. (The GoPlus half, the lock query asking about the pair instead of the token,
// is pinned by test/realpath/harness.test.ts and test/realpath/scenarios/otherRoutes.test.ts.)
//
// Real path: an ordinary ETH V2 launch through the real listener and the real safety bank. ETH's
// lock provider is Unicrypt (src/chainRegistry.ts). The scenario's own Unicrypt route is wrapped so
// it parks every request (a held response: the server accepted the connection and never answers)
// until the test releases it; every other answer is the scenario's. Fake time only. Measured:
// whether the bank decided (its "Safety checks failed, skipping" or "All safety checks passed,
// buying" line) within 120 s of fake time after the first Unicrypt request; a bounded window, not
// "forever". 120 s is above every bound a fix can add here: four attempts (retry's three retries)
// of RPC_TIMEOUT_MS (15 s in test/.env.test) plus retry's 1, 2 and 4 s sleeps is 67 s.
//
// After the window the held requests are answered with the scenario's own answer, so nothing is
// left parked at teardown; if the bank was still waiting, it then decides and the bot buys, and the
// test lands and arms that buy so no handler is still running when the graph stops.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { harnessState, type HttpReply, type HttpRequestInfo } from '../harness/chain';
import { recordedLogs } from '../harness/capture';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world';

const UNICRYPT = 'https://api.unicrypt.network/api/v2/locker/pair/';
const WINDOW_MS = 120_000;

function logged(msg: string): number {
    return recordedLogs().filter((l) => l.msg === msg).length;
}

function bankDecided(): boolean {
    return logged('Safety checks failed, skipping') > 0 || logged('All safety checks passed, buying') > 0;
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
    node.mine({ include: [node.submitted[0].hash] });
    await stepUntilTrue(() => graph.db.prepare('SELECT 1 FROM trades').get() !== undefined, { what: 'the trades row', maxSteps: 20_000 });
    const cursor = (): number | undefined => (graph.db.prepare('SELECT last_seen_block AS b FROM chain_state WHERE chain = ?').get(sc.chain) as { b: number } | undefined)?.b;
    await stepUntilTrue(
        () => recordedLogs().some((l) => l.obj?.op === 'exit.monitor.started') && node.subscriptions.some((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(sc.pair.toLowerCase())) && cursor() === node.head,
        { what: 'the position being armed', maxSteps: 20_000 },
    );
}

describe('AUD-BUY-016: the Unicrypt lock call has no timeout, so a lock answer that never arrives stalls the V2 safety bank', () => {
    it('unicrypt-call-unbounded: on ETH, a Unicrypt lock request that is never answered keeps the V2 safety bank from deciding for 120 s of fake time', async (ctx) => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2' })) as Scenario<'v2'>;
        const { node, dex } = sc;
        expect(sc.ctx.chain.safetyApis.liquidityLock).toBe('unicrypt');
        const held = holdUnicrypt();
        await sc.graph.bot.startDexListener(sc.ctx, dex, sc.registry);
        await stepUntilTrue(() => node.subscriptions.some((s) => s.kind === 'logs' && String((s.filter as { address?: string }).address).toLowerCase() === dex.factoryAddress.toLowerCase()), { what: 'the factory subscription' });
        await sc.fireNewPair();
        await stepUntilTrue(() => held.parked() >= 1, { what: 'the first Unicrypt lock request', maxSteps: 20_000 });
        // The lock request was for this pair.
        expect(harnessState().httpLog.some((h) => h.url.toLowerCase().startsWith(`${UNICRYPT}${sc.pair.toLowerCase()}?`))).toBe(true);

        const end = Date.now() + WINDOW_MS;
        while (!bankDecided() && Date.now() < end) await stepFor(500);
        const decided = bankDecided();
        knownBug(ctx, 'AUD-BUY-016', {
            claim: 'unicrypt-call-unbounded',
            correct: { bankDecidedWithin120s: true },
            observed: { bankDecidedWithin120s: false },
            actual: { bankDecidedWithin120s: decided },
            expectedPlain: 'A lock provider that never answers is given up on after a bounded time (the RPC timeout), and the safety bank still decides the launch, through the burn-check fallback.',
            actualPlain: 'The Unicrypt request has no timeout: with the answer held, the safety bank waited the whole 120 s of fake time and never decided the launch.',
        });
        expect(node.submitted).toHaveLength(0);

        // Teardown: answer the held requests with the scenario's own lock; the bank then decides
        // and buys, and the buy is landed and armed so no handler is still running at teardown.
        held.release();
        await finishBuy(sc);
    });
});
