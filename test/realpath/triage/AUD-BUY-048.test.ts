// test/realpath/triage/AUD-BUY-048.test.ts
// Phase 24 plan 24-25 Task 1 (D-120): AUD-BUY-048 (24-REVIEW.md WR-03, S2).
//
// The finding: the deliberate buy ignores the dashboard Stop (D-46: every buy entry point checks the
// chain's stopped state). In src/bot.ts checkDeliberateBuyGuards, claimBuy returns null when the chain
// is stopped (it logs buy.skip.chain-stopped), but the null claim is ignored: the verdict comes from the
// guards alone, so the buy goes on with no claim held. refuseDeliberateAtSign never reads
// isChainStopped, so Stop pressed while the confirmation prompt waits does not stop the signature
// either.
//
// How (on the real mechanism): the startup step's own exported functions in process on the ETH harness
// chain (checkDeliberateBuyGuards, confirmDeliberateBuy, executeDeliberateBuy), the operator's terminal
// a scripted line reader, and Stop pressed through the real dashboard (real login, real
// POST /api/chains/eth/stop; fixtures/AUD-BUY-011-dashboard.ts):
//   - stopped-chain-claim-ignored: the chain is stopped before the deliberate step starts. Correct: the
//     verdict refuses 'chain-stopped' and nothing is sent. Observed: the verdict passes and the buy is
//     sent.
//   - stop-during-confirmation: every guard passes when the prompt opens; Stop is pressed while the bot
//     waits for the typed BUY line, then the line is typed. Correct: refused at signing time naming
//     'chain-stopped', nothing sent. Observed: the buy is sent.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { getAddress, parseEther } from 'ethers';
import { encodeResult } from '../harness/chain';
import { knownBug } from '../harness/knownBug';
import { createScenario, type Scenario } from '../harness/world';
import { driveChain } from './fixtures/AUD-API-001-dashboard-sell';
import { LOOPBACK_DASHBOARD_ENV, startDashboard } from './fixtures/AUD-BUY-011-dashboard';
import { opEntries } from './fixtures/AUD-EXIT-002-position';
import { settleAntiRugArming } from './fixtures/AUD-TX-002-lock';

/** Stop the eth chain through the real dashboard route (logged in). */
async function pressStop(sc: Scenario<'v2'>): Promise<void> {
    const { startApiServer } = await import('../../../src/api/server');
    const dash = await startDashboard(startApiServer as never, [sc.ctx]);
    const cookie = await dash.login();
    const stop = await dash.request('POST', '/api/chains/eth/stop', { cookie });
    expect(stop.status).toBe(200);
}

/** A scripted terminal: lines are read in order; once they run out a read waits for feed(). */
function scriptedIo(): { io: { write(t: string): void; sleep(ms: number): Promise<void>; readLine(): Promise<string | null> }; feed(line: string): void; reads(): number } {
    const lines: string[] = [];
    const waiters: Array<(l: string | null) => void> = [];
    let count = 0;
    return {
        io: {
            write: (_t: string): void => undefined,
            sleep: (ms: number): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, ms)),
            readLine: (): Promise<string | null> => {
                count += 1;
                return lines.length > 0 ? Promise.resolve(lines.shift()!) : new Promise<string | null>((resolve) => waiters.push(resolve));
            },
        },
        feed: (line: string): void => {
            const w = waiters.shift();
            if (w) w(line);
            else lines.push(line);
        },
        reads: () => count,
    };
}

interface Outcome {
    refusals: string[];
    sends: number;
    refusedAtSign: string[] | null;
}

/** The deliberate step: guards, the typed confirmation (Stop pressed while it waits when `stopWhileWaiting`), then the buy. */
async function deliberateStep(sc: Scenario<'v2'>, stopWhileWaiting: boolean): Promise<Outcome> {
    sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
    const instruction = { chain: 'eth', token: getAddress(sc.token), amountWei: parseEther('0.01'), amountText: '0.01' };
    const t = scriptedIo();
    const verdict = sc.graph.bot.checkDeliberateBuyGuards(sc.ctx, instruction);
    let authorization: unknown;
    let confirmed = false;
    sc.graph.bot.confirmDeliberateBuy(t.io as never, sc.ctx, sc.dex, instruction, verdict as never).then((v: unknown) => {
        authorization = v;
        confirmed = true;
    });
    await driveChain(sc, { mode: 'land', until: () => confirmed || t.reads() >= 1, what: 'the BUY prompt (or a refusal)', maxVirtualMs: 60_000 });
    if (!confirmed) {
        if (stopWhileWaiting) await pressStop(sc);
        t.feed(`BUY 0.01 eth ${sc.token}`);
        await driveChain(sc, { mode: 'land', until: () => confirmed, what: 'the confirmation', maxVirtualMs: 60_000 });
    }
    const wallet = sc.wallet.address.toLowerCase();
    if (authorization) {
        let done = false;
        sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, instruction.amountWei, sc.dex, authorization as never).then(
            () => (done = true),
            () => (done = true),
        );
        await driveChain(sc, { mode: 'land', until: () => done, what: 'the deliberate buy settling', maxVirtualMs: 300_000 });
    }
    sc.graph.bot.releaseDeliberateHold(verdict as never);
    const sends = sc.node.submitted.filter((s) => (s.tx.from ?? '').toLowerCase() === wallet).length;
    if (sends > 0) await settleAntiRugArming(sc, 1);
    const g = opEntries('deliberate.refused.at-sign')[0]?.guards;
    return { refusals: [...(verdict as { refusals: string[] }).refusals], sends, refusedAtSign: Array.isArray(g) ? (g as string[]) : null };
}

describe('AUD-BUY-048: the deliberate buy ignores the dashboard Stop', () => {
    it('stopped-chain-claim-ignored: with the chain stopped from the dashboard, the deliberate step passes its guards and buys', { timeout: 120_000 }, async (ctx) => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } })) as Scenario<'v2'>;
        await pressStop(sc);
        const r = await deliberateStep(sc, false);
        knownBug(ctx, 'AUD-BUY-048', {
            claim: 'stopped-chain-claim-ignored',
            correct: { refusals: ['chain-stopped'], sends: 0 },
            observed: { refusals: [], sends: 1 },
            actual: { refusals: r.refusals, sends: r.sends },
            expectedPlain: 'A deliberate buy on a chain stopped from the dashboard is refused (chain-stopped) before the confirmation; nothing is sent.',
            actualPlain: 'A deliberate buy on a chain stopped from the dashboard passes its guards and is sent.',
        });
    });

    it('stop-during-confirmation: Stop pressed on the dashboard while the bot waits for the typed BUY line does not stop the deliberate buy', { timeout: 120_000 }, async (ctx) => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } })) as Scenario<'v2'>;
        const r = await deliberateStep(sc, true);
        expect(r.refusals).toEqual([]);
        knownBug(ctx, 'AUD-BUY-048', {
            claim: 'stop-during-confirmation',
            correct: { sends: 0, refusedAtSign: ['chain-stopped'] },
            observed: { sends: 1, refusedAtSign: null },
            actual: { sends: r.sends, refusedAtSign: r.refusedAtSign },
            expectedPlain: 'Stop pressed while the deliberate buy waits at its confirmation: the buy is refused at signing time (chain-stopped); nothing is sent.',
            actualPlain: 'Stop pressed while the deliberate buy waits at its confirmation: the buy is still signed and sent.',
        });
    });
});
