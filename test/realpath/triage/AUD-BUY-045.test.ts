// test/realpath/triage/AUD-BUY-045.test.ts
// Phase 24 plan 24-25 Task 2 (D-120): AUD-BUY-045 (24-REVIEW.md CR-04, S1).
//
// The finding: nothing stops a new buy from being signed after a shutdown begins, the controlled
// shutdown after an unhandled rejection or uncaught exception included (D-63). src/bot.ts
// isShuttingDown() is read by the intent watchers, the arming retries and holdWhileBuyCanLand, never by
// the buy path: not claimBuy, not refuseIfStoppedOrPaused (the last check before the intent row and the
// first signature). runShutdownCleanup clears the exit-monitor timers and destroys the WebSocket owners,
// then waits for drains, but never stops the HTTP DEX pollers (their own setInterval), so a launch seen
// during the grace window reaches submitBuyTx and signs a buy, as does a snipe already past its claim.
// A buy that lands then is a held position with no exit monitor and no anti-rug until a restart.
//
// How (on the real mechanism): the real startMultiChainBot in this process on the ETH harness chain (as
// test/realpath/ordering/boot.test.ts boots it: the checker and the allowlist lockers carry code, a
// dashboard key of 16 characters or more, the permitted process.exit spy), then the bot's own
// beginControlledShutdown (what the rejection and uncaught-exception backstops call). Inside a Vitest
// worker the cleanup stops at its require('./utils/db') (boot.test.ts names that limit), after its API,
// timer, poller and provider stages; the shutdown state stays set, as in production during the grace
// window.
//   - http-poller-buys-after-shutdown: the chain has no WebSocket URL (ETH_WS_URL empty), so the boot's
//     DEX listener is the HTTP poller. After the shutdown began, a V2 launch is mined. Correct: nothing
//     is sent. Observed: the poller sees the launch and the buy is sent.
//   - queued-buy-signs-after-shutdown: a snipe of a launch passes its gates and waits for the wallet's
//     nonce lock behind a test op holding the graph's own lock; the shutdown begins; the holder
//     releases. Correct: nothing is sent (dropped inside the lock, op buy.skip.shutting-down).
//     Observed: the buy is sent.
//
// Only the harness mocks are in use (harness/setup.ts). The one spy is vi.spyOn(process, 'exit'),
// which the AC-02 mock gate permits; it records the code and returns.

import { describe, expect, it, vi } from 'vitest';
import { getAddress } from 'ethers';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { driveChain } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { graphWithNonceLock } from './fixtures/AUD-TX-002-lock.ts';
import { must } from '../../helpers/must.ts';
import { mayBeMissing } from '../../../src/infra/guardReads.ts';

const DEAD = '0x000000000000000000000000000000000000dead';
/** Runtime code for a deployed contract (the checker and the allowlist lockers are contracts). */
const CONTRACT_CODE = '0x608060405234801561001057600080fd5b50600436106100365760003560e01c8063';
/** 26 characters: preflight cross-env rule 5 needs 16 or more. */
const BOOT_ENV = { DASHBOARD_HOST: '127.0.0.1', DASHBOARD_PORT: '0', DASHBOARD_API_KEY: 'realpath-aud-buy-045-key-0' };

function deployContracts(sc: Scenario): void {
    sc.node.setCode(sc.checker, CONTRACT_CODE);
    for (const e of [...sc.ctx.chain.antiRug.allowlistV2, ...sc.ctx.chain.antiRug.allowlistV3])
        if (e.address.toLowerCase() !== DEAD) sc.node.setCode(e.address, CONTRACT_CODE);
}

/** The wallet's buys sent to the node (transactions that spend ETH; an approval spends none). */
function walletBuys(sc: Scenario): number {
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.submitted.filter((s) => (s.tx.from ?? '').toLowerCase() === wallet && (mayBeMissing(s.tx.value) ?? 0) > 0n).length;
}

function logged(msg: string): number {
    return recordedLogs().filter((l) => l.msg === msg).length;
}

/**
 * Boot the real bot in process, run `body`, and remove what the boot added to the process (its signal
 * listeners; the process.exit spy). The harness teardown closes what the cleanup never reaches.
 */
async function withBoot(sc: Scenario, body: () => Promise<void>): Promise<void> {
    deployContracts(sc);
    const sigintBefore = process.listeners('SIGINT');
    const sigtermBefore = process.listeners('SIGTERM');
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    try {
        const from = recordedLogs().length;
        await stepUntil(sc.graph.bot.startMultiChainBot(), { maxSteps: 20_000 });
        await stepUntilTrue(
            () =>
                recordedLogs()
                    .slice(from)
                    .some((l) => l.msg === 'Dashboard API server started'),
            { what: "the API server's listen callback" },
        );
        await body();
    } finally {
        for (const l of process.listeners('SIGINT').filter((x) => !sigintBefore.includes(x))) process.removeListener('SIGINT', l);
        for (const l of process.listeners('SIGTERM').filter((x) => !sigtermBefore.includes(x))) process.removeListener('SIGTERM', l);
        exitSpy.mockRestore();
    }
}

/** Begin the bot's controlled shutdown and check that it began (the one shutdown state). */
function beginShutdown(sc: Scenario): void {
    expect(sc.graph.bot.isShuttingDown()).toBe(false);
    expect(sc.graph.bot.beginControlledShutdown('aud-buy-045 controlled shutdown')).toBe(true);
    expect(sc.graph.bot.isShuttingDown()).toBe(true);
}

describe('AUD-BUY-045: a new buy is signed after a shutdown begins', () => {
    it(
        'http-poller-buys-after-shutdown: after the controlled shutdown began, the HTTP DEX poller sees a launch and the bot signs a buy',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...BOOT_ENV, ETH_WS_URL: '' } });
            let buys = -1;
            await withBoot(sc, async () => {
                // One HTTP poller per V2 DEX of the chain. Plan 24-25 Task 3 (AUD-BUY-050): the pollers start at
                // the end of the boot (after the resume), and each logs after its first head read.
                await stepUntilTrue(() => logged('Listening for PairCreated events via HTTP polling') >= 1, { what: 'the HTTP DEX pollers starting' });
                beginShutdown(sc);
                await sc.fireNewPair();
                await driveChain(sc, { mode: 'land', until: () => false, what: 'any buy after the shutdown began', maxVirtualMs: 60_000 }).catch(
                    () => undefined,
                );
                buys = walletBuys(sc);
            });
            // closes-finding: AUD-BUY-045
            fixedBug(ctx, 'AUD-BUY-045', {
                claim: 'http-poller-buys-after-shutdown',
                correct: { buys: 0 },
                actual: { buys },
            });
        },
    );

    it(
        'queued-buy-signs-after-shutdown: a snipe waiting for the wallet lock when the controlled shutdown begins signs once the lock frees',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...BOOT_ENV } });
            let buys = -1;
            await withBoot(sc, async () => {
                const withNonceLock = await graphWithNonceLock();
                let entered = false;
                let release!: () => void;
                const gate = new Promise<void>((r) => (release = r));
                const lockHeld = withNonceLock(sc.ctx.chain.name, sc.wallet.address, async () => {
                    entered = true;
                    await gate;
                });
                await stepUntilTrue(() => entered, { what: 'the test taking the wallet nonce lock' });
                const launch = await sc.fireNewPair();
                const token0 = getAddress('0x' + must(launch.log.topics[1], 'the token0 topic').slice(26));
                const token1 = getAddress('0x' + must(launch.log.topics[2], 'the token1 topic').slice(26));
                sc.graph.bot.handleNewPairForChain(sc.ctx, sc.dex, token0, token1, sc.pair).catch(() => undefined);
                await stepUntilTrue(() => logged('All safety checks passed, buying') >= 1, { what: 'the buy passing its gates', maxSteps: 20_000 });
                await stepFor(5_000);
                expect(walletBuys(sc)).toBe(0);
                beginShutdown(sc);
                release();
                await stepUntil(lockHeld);
                await driveChain(sc, { mode: 'land', until: () => false, what: 'any buy after the shutdown began', maxVirtualMs: 60_000 }).catch(
                    () => undefined,
                );
                buys = walletBuys(sc);
            });
            // closes-finding: AUD-BUY-045
            fixedBug(ctx, 'AUD-BUY-045', {
                claim: 'queued-buy-signs-after-shutdown',
                correct: { buys: 0 },
                actual: { buys },
            });
        },
    );
});
