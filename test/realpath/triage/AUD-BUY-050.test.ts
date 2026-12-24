// test/realpath/triage/AUD-BUY-050.test.ts
// Phase 24 plan 24-25 Task 3 (D-120): AUD-BUY-050 (24-REVIEW.md WR-06).
//
// The finding: src/bot.ts startMultiChainBot starts the DEX listeners (step 4) before it reconciles the
// buy intents, decides the exit attempts, resumes the exit monitors and anti-rug, and starts the intent
// watchers, so a launch seen during the boot is sniped while the boot has not finished deciding what
// the wallet already holds. And it installs the SIGINT/SIGTERM handlers only at its very end
// (initMultiChainShutdownHandler), so a Ctrl+C during the boot gets Node's default handling: the process
// is killed at once, with no in-flight-buy drain and no closeDb, while a snipe may be signing.
//
// How (on the real mechanism): the real startMultiChainBot in this process on the ETH harness chain
// (as test/realpath/ordering/boot.test.ts boots it: the checker and the allowlist lockers carry code, a
// dashboard key of 16 characters or more, the permitted process.exit spy). The node holds the boot's
// first anti-rug allowlist read (eth_getCode of the first allowlist address, inside the anti-rug
// resume), so the boot stays inside its resume; on this database there is no open intent, so that read
// is the boot's first node call after its listeners. Then:
//   - launch-bought-before-boot-resumed: a V2 launch is mined while the boot is held. Correct: nothing
//     is bought before the boot finished its resume and started its intent watchers (the listeners are
//     not live yet). Observed before the fix: the launch is bought.
//   - signal-handlers-missing-during-boot: while the boot is held, the process has no SIGINT or SIGTERM
//     listener of the boot. Correct: one of each, installed with the boot's shutdown object. Observed before the fix:
//     none.
// After each claim the hold is released, the boot runs to its end, and the test ends it through its
// own controlled shutdown (which closes the API server).
//
// Since the fix the DEX listeners start after startBuyIntentWatchers, and createBootShutdown installs the
// signal handlers; both claims are fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts). The one spy is vi.spyOn(process, 'exit'),
// which the AC-02 mock gate permits; it records the code and returns.

import { describe, expect, it, vi } from 'vitest';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { driveChain } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { mayBeMissing } from '../../../src/infra/guardReads.ts';

const DEAD = '0x000000000000000000000000000000000000dead';
/** Runtime code for a deployed contract (the checker and the allowlist lockers are contracts). */
const CONTRACT_CODE = '0x608060405234801561001057600080fd5b50600436106100365760003560e01c8063';
/** 26 characters: preflight cross-env rule 5 needs 16 or more. */
const BOOT_ENV = { DASHBOARD_HOST: '127.0.0.1', DASHBOARD_PORT: '0', DASHBOARD_API_KEY: 'realpath-aud-buy-050-key-0' };

function allowlist(sc: Scenario): string[] {
    return [...sc.ctx.chain.antiRug.allowlistV2, ...sc.ctx.chain.antiRug.allowlistV3].map((e) => e.address).filter((a) => a.toLowerCase() !== DEAD);
}

function deployContracts(sc: Scenario): void {
    sc.node.setCode(sc.checker, CONTRACT_CODE);
    for (const a of allowlist(sc)) sc.node.setCode(a, CONTRACT_CODE);
}

/** The node's log subscriptions on a DEX factory of the chain. */
function factorySubscriptions(sc: Scenario): number {
    const factories = new Set(sc.ctx.chain.dexes.map((d) => d.factoryAddress.toLowerCase()));
    return sc.node.subscriptions.filter((x) => x.kind === 'logs' && factories.has(String((x.filter as { address?: unknown }).address).toLowerCase())).length;
}

/** The wallet's buys sent to the node (transactions that spend ETH). */
function walletBuys(sc: Scenario): number {
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.submitted.filter((s) => (s.tx.from ?? '').toLowerCase() === wallet && (mayBeMissing(s.tx.value) ?? 0) > 0n).length;
}

/**
 * Boot the real bot in process with its first allowlist read held at the node, run `whileHeld` while
 * the boot waits on it, then release it, let the boot finish and end it through its controlled
 * shutdown. The signal listeners the boot added and the exit spy are removed whatever happened.
 * `whileHeld` gets the signal listeners the boot added so far.
 */
async function withHeldBoot(sc: Scenario, whileHeld: (added: { sigint: number; sigterm: number }) => Promise<void>): Promise<void> {
    deployContracts(sc);
    const sigintBefore = process.listeners('SIGINT');
    const sigtermBefore = process.listeners('SIGTERM');
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    let heldPhase = true;
    const held = sc.node.hold('eth_getCode', { to: allowlist(sc)[0], after: () => heldPhase });
    try {
        const from = recordedLogs().length;
        const boot = sc.graph.bot.startMultiChainBot();
        boot.catch(() => undefined);
        await stepUntilTrue(() => held.parkedNow === 1, { what: "the boot's first allowlist read reaching the node", maxSteps: 20_000 });
        await whileHeld({
            sigint: process.listeners('SIGINT').filter((x) => !sigintBefore.includes(x)).length,
            sigterm: process.listeners('SIGTERM').filter((x) => !sigtermBefore.includes(x)).length,
        });
        heldPhase = false;
        held.release();
        await stepUntil(boot, { maxSteps: 20_000 });
        await stepUntilTrue(
            () =>
                recordedLogs()
                    .slice(from)
                    .some((l) => l.msg === 'Dashboard API server started'),
            { what: "the API server's listen callback" },
        );
        // The DEX listeners' factory subscriptions reach the node before the shutdown destroys the
        // socket (a shutdown while ethers' own eth_subscribe is unanswered rejects it inside ethers).
        await stepUntilTrue(() => factorySubscriptions(sc) === sc.ctx.chain.dexes.length, {
            what: 'the DEX listeners subscribing to their factories',
            maxSteps: 20_000,
        });
        await stepFor(1_000);
        expect(sc.graph.bot.beginControlledShutdown('aud-buy-050 test end')).toBe(true);
    } finally {
        for (const l of process.listeners('SIGINT').filter((x) => !sigintBefore.includes(x))) process.removeListener('SIGINT', l);
        for (const l of process.listeners('SIGTERM').filter((x) => !sigtermBefore.includes(x))) process.removeListener('SIGTERM', l);
        exitSpy.mockRestore();
    }
}

describe('AUD-BUY-050: snipes start before the boot resumed, and the signal handlers come only at its end', () => {
    it('launch-bought-before-boot-resumed: a launch mined while the boot is still inside its resume is bought', { timeout: 120_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...BOOT_ENV } });
        let buys = -1;
        await withHeldBoot(sc, async () => {
            await sc.fireNewPair();
            await driveChain(sc, { mode: 'land', until: () => false, what: 'any buy while the boot is held', maxVirtualMs: 60_000 }).catch(() => undefined);
            buys = walletBuys(sc);
        });

        // closes-finding: AUD-BUY-050
        fixedBug(ctx, 'AUD-BUY-050', {
            claim: 'launch-bought-before-boot-resumed',
            correct: { buysDuringBoot: 0 },
            actual: { buysDuringBoot: buys },
        });
    });

    it(
        'signal-handlers-missing-during-boot: while the boot is inside its resume, the process has no SIGINT or SIGTERM handler of the bot',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...BOOT_ENV } });
            let added = { sigint: -1, sigterm: -1 };
            await withHeldBoot(sc, async (a) => {
                added = a;
            });

            // closes-finding: AUD-BUY-050
            fixedBug(ctx, 'AUD-BUY-050', {
                claim: 'signal-handlers-missing-during-boot',
                correct: { sigint: 1, sigterm: 1 },
                actual: added,
            });
        },
    );
});
