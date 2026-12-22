// test/realpath/triage/AUD-BUY-042.test.ts
// Phase 24 plan 24-24 Task 6 (D-120): AUD-BUY-042 (24-REVIEW.md WR-52, S3).
//
// The finding: src/bot.ts onRestart (the dashboard Start route's callback) resumes the chain's DEX
// subscribers on its WebSocket owner only `if (ctx.wsOwner && ctx.wsProvider)`, and ctx.wsProvider is
// the owner's current provider. When the owner holds no provider, each DEX goes through
// startDexListener, which sees no provider and starts an HTTP poller on a WebSocket chain. The
// review's mid-reconnect trigger cannot happen (a reconnect replaces the current provider and never
// empties it); the owner holds none once it was destroyed, as the shutdown cleanup does.
//
// How (on the real mechanism): one real in-process boot of ETH with a WebSocket URL
// (fixtures/AUD-API-002-restart.ts withRealBoot), the real dashboard Stop route, then the chain's
// WebSocket owner is destroyed (as at shutdown), then the real Start route.
//   Correct:  no HTTP DEX poller is started on the WebSocket chain.
//   Observed before the 24-24 fix: one HTTP DEX poller per DEX.
// Since the fix onRestart branches on the owner alone, registers a missing DEX subscriber on it, and a
// destroyed owner answers with a warning and starts nothing; the claim below is a fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntil } from '../harness/world.ts';
import { BOOT_OVERRIDES, chainRoute, deployBootContracts, withRealBoot } from './fixtures/AUD-API-002-restart.ts';
import { must } from '../../helpers/must.ts';

describe('AUD-BUY-042: Start on a WebSocket chain whose owner holds no provider starts HTTP DEX pollers', () => {
    it(
        'start-without-provider-polls-http: the real Start route after the chain WebSocket owner was destroyed starts one HTTP DEX poller per DEX on the WebSocket chain',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: BOOT_OVERRIDES });
            deployBootContracts(sc);
            expect(sc.ctx.chain.wsRpcUrl).toBeTruthy();
            await withRealBoot(
                sc,
                async ({ dash, cookie }) => {
                    expect(await chainRoute(dash, cookie, 'eth', 'stop')).toEqual({ ok: true, chain: 'eth', status: 'stopped' });
                    const owner = must(sc.ctx.wsOwner, 'sc.ctx.wsOwner');
                    await stepUntil(owner.destroy());
                    expect(owner.current).toBeNull();

                    const fromLog = recordedLogs().length;
                    const reply = (await chainRoute(dash, cookie, 'eth', 'start')) as { ok: boolean; status: string; warnings: string[] };
                    await stepFor(3_000);
                    const httpDexPollers = recordedLogs()
                        .slice(fromLog)
                        .filter((l) => l.msg === 'No WebSocket URL configured, using HTTP polling fallback').length;
                    expect(reply.status).toBe('running');

                    // closes-finding: AUD-BUY-042
                    fixedBug(ctx, 'AUD-BUY-042', {
                        claim: 'start-without-provider-polls-http',
                        correct: { httpDexPollers: 0 },
                        actual: { httpDexPollers },
                    });
                    // Detail: Start answers with a warning that the chain WebSocket was shut down.
                    expect(reply.warnings.some((w) => w.includes('WebSocket was shut down'))).toBe(true);
                },
                { wsDestroyedInBody: true },
            );
        },
    );
});
