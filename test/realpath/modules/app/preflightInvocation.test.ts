// test/realpath/modules/app/preflightInvocation.test.ts
// Phase 28 plan 28-25 (TEST-06, D-07, D-08): the boot's preflight (src/ops/preflight/runner.ts preflight(), called by
// src/app/orchestrator.ts startMultiChainBot before any chain context). Rewritten from
// test/integration/preflightInvocation.test.ts, which replaced preflight itself, the chain registry, the chain
// context, the database, the providers, the API server, the Telegram listener and the transaction manager, and
// checked only that the replacements were called in order.
//
// Here the whole bot boots in process on the fake chain (test/realpath/wiring/inProcessBoot.ts) and the real checks
// run against the fake node and the inert test env. Observed: the boot's own preflight lines (the per-chain summary
// with each check's verdict, the FATAL line of a failed check, "Preflight passed"), its Telegram alert, the codes
// process.exit was called with, the node's subscriptions, the database writes on the scenario timeline, and an alpha
// drop delivered to the Telegram listener the boot started. The order of the boot steps around preflight is pinned by
// test/realpath/ordering/boot.test.ts (28-PRUNE-LIST.md).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything. The one spy is
// vi.spyOn(process, 'exit').

import { describe, expect, it, vi } from 'vitest';
import { encodeResult } from '../../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { deliverTelegramMessage } from '../../harness/telegram.ts';
import { createScenario, stepUntil, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { msgLogged, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { WIRING_BOOT_ENV, deployWiringContracts, settleSubscriptionTraffic, withBootedBot } from '../../wiring/inProcessBoot.ts';
import { must } from '../../../helpers/must.ts';

// A real boot plus the cold import of the bot graph.
const TEST_TIMEOUT_MS = 120_000;
/** The checks the boot's preflight runs for the ETH chain, in the order it reports them (a failed cross-env rule would report under 'global'). */
const ETH_CHECKS = ['rpc-chainid', 'rpc-block-age', 'wallet-balance', 'mev-health', 'honeypot-checker-code', 'antirug-live-gate'];
/** An allowlisted Telegram sender (TELEGRAM_ALLOW_MODE=either in test/.env.test; an empty list allows no one). */
const SENDER = '111222333';

type CheckVerdict = { check: string; passed: boolean };

/** The checks of the boot's per-chain preflight summary line for `chain`, from `from` on. */
function summaryChecks(chain: string, from: number): CheckVerdict[] {
    const lines = recordedLogs()
        .slice(from)
        .filter((l) => l.msg === `Preflight summary for ${chain}`);
    expect(lines, `one preflight summary for ${chain}`).toHaveLength(1);
    return must(lines[0], 'the summary line').obj?.checks as CheckVerdict[];
}

/** Database writes on the scenario timeline after the boot's owner claim (the last write before preflight). */
function writesAfterOwnerClaim(sc: Scenario, until?: string): string[] {
    const entries = sc.timeline.entries;
    const claim = entries.findIndex((e) => e.kind === 'op' && e.op === 'db.owner.claimed');
    expect(claim, "the boot's owner claim").toBeGreaterThanOrEqual(0);
    const end = until === undefined ? entries.length : entries.findIndex((e) => e.kind === 'op' && e.op === until);
    expect(end, `the ${String(until)} line`).toBeGreaterThan(claim);
    return entries.slice(claim + 1, end).flatMap((e) => (e.kind === 'db' ? [`${e.table}.${e.op}`] : []));
}

describe("the boot's preflight on the real checks", () => {
    it(
        'a boot whose HoneypotChecker has no code fails that check, logs and alerts it, exits 1 and stops before any chain context; nothing is written',
        { timeout: TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: WIRING_BOOT_ENV });
            // No deployWiringContracts: the checker address holds no code on the node.
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const exits: unknown[] = [];
            // A real exit ends the process here; the spy records the code and unwinds the boot the same way.
            const exitSpy = vi.spyOn(process, 'exit').mockImplementation((code?: string | number | null): never => {
                exits.push(code);
                throw new Error(`process.exit(${String(code)})`);
            });
            let bootError: unknown;
            try {
                bootError = await stepUntil(
                    sc.graph.bot.startMultiChainBot().then(
                        () => null,
                        (e: unknown) => e,
                    ),
                    { maxSteps: 20_000 },
                );
            } finally {
                exitSpy.mockRestore();
            }
            expect(exits, 'process.exit calls').toEqual([1]);
            expect(String(bootError)).toContain('process.exit(1)');

            // The summary: every ETH check ran; only the checker check failed.
            expect(summaryChecks('eth', fromLog)).toEqual(ETH_CHECKS.map((check) => ({ check, passed: check !== 'honeypot-checker-code' })));
            expect(msgLogged('Preflight summary for global', fromLog), 'no cross-env rule failed').toBe(false);
            const fatal = recordedLogs()
                .slice(fromLog)
                .filter((l) => l.level === 'fatal');
            expect(fatal.map((l) => l.msg)).toEqual(['Preflight failed: honeypot-checker-code on eth']);
            expect(must(fatal[0], 'the FATAL line').obj).toMatchObject({ chain: 'eth', check: 'honeypot-checker-code' });
            const alerts = recordedAlerts()
                .slice(fromAlert)
                .map((a) => a.message);
            expect(alerts).toHaveLength(1);
            expect(must(alerts[0], 'the preflight alert')).toMatch(/^\*PREFLIGHT FATAL\* \[eth\] honeypot-checker-code: /);

            // Stopped at preflight: no "Preflight passed", no watchdog, no chain context (its MEV check), no listener.
            expect(msgLogged('Preflight passed', fromLog)).toBe(false);
            expect(opLogged('watchdog.installed', fromLog)).toBe(false);
            expect(
                recordedLogs()
                    .slice(fromLog)
                    .filter((l) => l.msg === 'Flashbots health check passed'),
                "only preflight's own MEV check ran",
            ).toHaveLength(1);
            expect(msgLogged('Chain listeners started', fromLog)).toBe(false);
            expect(sc.node.subscriptions.filter((s) => s.kind === 'logs')).toEqual([]);
            expect(sc.node.submitted).toEqual([]);
            // Preflight wrote nothing.
            expect(writesAfterOwnerClaim(sc)).toEqual([]);
        },
    );

    it(
        "a boot whose preflight passes reports every check passed, writes nothing during the checks, creates the chain context, and starts the Telegram listener on the bot's own alpha-drop handlers",
        { timeout: TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...WIRING_BOOT_ENV, TELEGRAM_ALLOWED_SENDERS: SENDER } });
            deployWiringContracts(sc);
            // Paused (the bot's own statement), so the alpha drop below ends at the kill switch and signs nothing.
            sc.graph.dbModule.setPauseState.run(Math.floor(Date.now() / 1000), 'manual', 'preflightInvocation');
            await withBootedBot(sc, async (bot) => {
                expect(summaryChecks('eth', bot.fromLog)).toEqual(ETH_CHECKS.map((check) => ({ check, passed: true })));
                expect(msgLogged('Preflight summary for global', bot.fromLog), 'no cross-env rule failed').toBe(false);
                const passed = recordedLogs()
                    .slice(bot.fromLog)
                    .filter((l) => l.msg === 'Preflight passed');
                expect(passed.map((l) => l.obj)).toEqual([{ chainCount: 1, checkCount: ETH_CHECKS.length }]);
                expect(
                    recordedLogs()
                        .slice(bot.fromLog)
                        .filter((l) => l.level === 'fatal'),
                ).toEqual([]);
                // Preflight wrote nothing between the owner claim and the watchdog that follows it.
                expect(writesAfterOwnerClaim(sc, 'watchdog.installed')).toEqual([]);
                // The chain context's own MEV check came after preflight, then the listeners and the Telegram listener.
                const preflightSeq = must(passed[0], 'the passed line').seq;
                const mev = recordedLogs()
                    .slice(bot.fromLog)
                    .filter((l) => l.msg === 'Flashbots health check passed');
                expect(mev).toHaveLength(2);
                expect(must(mev[1], "the chain context's MEV check").seq).toBeGreaterThan(preflightSeq);
                expect(msgLogged('Telegram listener integrated into orchestrator', bot.fromLog)).toBe(true);

                // An alpha drop naming the live pair's token reaches the bot's own V2 handler through the boot's listener.
                await settleSubscriptionTraffic(sc, 'before the alpha drop');
                sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
                const fromDrop = recordedLogs().length;
                await stepUntil(deliverTelegramMessage({ text: `gem ${sc.token}`, senderId: SENDER, chatId: '-1001112223334' }));
                await stepUntilTrue(() => opLogged('killswitch.cp1', fromDrop), { what: 'the alpha drop reaching the kill switch', maxSteps: 20_000 });
                expect(
                    recordedLogs()
                        .slice(fromDrop)
                        .filter((l) => l.msg === 'New pair detected')
                        .map((l) => String(l.obj?.pair).toLowerCase()),
                ).toEqual([sc.pair.toLowerCase()]);
                expect(sc.node.submitted).toEqual([]);

                await settleSubscriptionTraffic(sc, 'before the signal');
                bot.sigint();
                expect(bot.exitCalls).toEqual([0]);
            });
        },
    );
});
