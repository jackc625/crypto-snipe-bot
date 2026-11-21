// test/realpath/triage/AUD-BUY-054.test.ts
// Phase 24 plan 24-25 Task 3 (D-120): AUD-BUY-054 (24-REVIEW.md IN-04).
//
// The finding: src/bot.ts waitForLiquidity (the V3 handler's Mint wait) starts the pool's Mint watch
// with `wsPool.on('Mint', ...)` and stops it with `wsPool.removeAllListeners('Mint')`, neither awaited
// nor caught, so a rejection escapes as an unhandled rejection, which the bot's process backstop turns
// into a shutdown of the whole bot. Measured at the RED commit: on a destroyed WebSocket provider the
// rejection comes from inside ethers, not from on() itself. ethers' SocketSubscriber.start() stores its
// eth_subscribe request with no handler ("provider destroyed; cancelled request"), and its stop()
// chains on that rejected request again; on() resolves. So two rejections are unhandled per wait.
//
// How (on the real mechanism): a V3 scenario on ETH. The node drops the chain's socket and the chain's
// WebSocket owner reconnects; the provider it replaced is destroyed, as a reconnect leaves it. The real
// waitForLiquidity is called for the scenario's pool (no Mint mined yet) on a chain context whose
// WebSocket provider is that destroyed one, the provider a V3 handler read before the reconnect.
//   - mint-watch-rejects-unhandled: correct: nothing rejects unhandled, and the wait ends without
//     liquidity (false). Observed: two unhandled rejections (the wait still ends false at its 30 s
//     timeout).
// Unhandled rejections are recorded with this test's own process listener (removed by the harness
// teardown).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, it } from 'vitest';
import type { ChainContext } from '../../../src/chainRegistry';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepFor, stepUntil, stepUntilTrue } from '../harness/world';

describe('AUD-BUY-054: the V3 Mint watch is an un-awaited promise outside contain', () => {
    it('mint-watch-rejects-unhandled: a Mint wait started on a destroyed WebSocket provider (a reconnect replaced it) rejects unhandled', { timeout: 60_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
        const before = sc.ctx.wsProvider;
        if (!before) throw new Error('the eth scenario has no WebSocket provider');
        sc.node.dropSocket();
        await stepUntilTrue(() => sc.ctx.wsProvider !== null && sc.ctx.wsProvider !== before && before.destroyed, { what: 'the owner replacing and destroying the dropped provider', maxSteps: 5_000 });

        const rejections: unknown[] = [];
        process.on('unhandledRejection', (reason: unknown) => rejections.push(reason));
        // The context as a V3 handler that read the provider before the reconnect sees it.
        const stale = { ...sc.ctx, wsProvider: before } as ChainContext;
        let verdict: boolean | 'pending' = 'pending';
        const waited = sc.graph.bot.waitForLiquidity(stale, sc.pair, sc.node.head).then((v) => (verdict = v));
        await stepFor(1_000);
        await stepUntil(waited, { maxSteps: 10_000 });
        await stepFor(1_000);

        knownBug(ctx, 'AUD-BUY-054', {
            claim: 'mint-watch-rejects-unhandled',
            correct: { unhandledRejections: 0, verdict: false },
            observed: { unhandledRejections: 2, verdict: false },
            actual: { unhandledRejections: rejections.length, verdict },
            expectedPlain: 'A Mint wait whose watch cannot start (its provider was destroyed) is contained: nothing rejects unhandled, and the pool is dropped (no liquidity).',
            actualPlain: 'The Mint watch on the destroyed provider leaves two unhandled rejections (ethers\' eth_subscribe request), which the bot turns into a shutdown.',
        });
    });
});
