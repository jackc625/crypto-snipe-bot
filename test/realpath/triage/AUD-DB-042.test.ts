// test/realpath/triage/AUD-DB-042.test.ts
// Phase 24 plan 24-31 Task 10 (D-120, D-669): AUD-DB-042 (24-REVIEW.md CR-20; IN-60 and IN-61 deferred by D-669),
// card OD-6 / D-01, with D-63 (the BOT STOPPED alert must reach the operator) and D-50 (no secret in operator text).
//
// The finding: src/bot.ts escalate and both process backstops (onUnhandledRejection, onUncaughtException) put the raw
// error message into the operator alert, only escaped for Telegram's Markdown: no redaction and no length bound. When
// an HTTP JSON-RPC call fails at the gateway (a 502 with an HTML page), ethers v6 throws SERVER_ERROR and its message
// carries info={ requestUrl, responseBody, responseStatus }: the RPC URL with its API key and the whole response body.
// So the escalation and BOT STOPPED alerts of an RPC outage exceed Telegram's 4096-character limit (refused, then
// refused again as plain text, and lost), and the shorter ones send the RPC key to Telegram and to every dashboard
// session (the notifier broadcasts the same text).
//
// How (on the real mechanism): the chain's RPC URL carries a key in its path (an Alchemy-style URL); the fake node
// answers the failing call with a whole HTTP 502 response and a 10 KB HTML page (failNext http, a self-tested harness
// capability), so the real ethers provider throws its own SERVER_ERROR. The alert text is read where the bot hands it
// to the notifier (recordedAlerts: that one string goes to Telegram and to the dashboard broadcast).
//   - escalate-alert-unbounded-with-key: an open position from the real snipe path on ETH, the process dies and comes
//     back on the same database file (restartGraph); the resume's balance read of the position answers the 502, so
//     the real resumeMultiChainMonitoring escalates it (op exit.resume.failed). Correct: the alert is under 4096
//     characters and holds no key. Observed: over 4096 and holding the key.
//   - bot-stopped-alert-unbounded-with-key: the real bot boots in this process (startMultiChainBot, as AUD-BUY-043's
//     test boots it); a real SERVER_ERROR (the provider's own eth_blockNumber answered with the 502) is handed to the
//     bot's installed unhandledRejection listener (the real backstop; Node's own event dispatch is the one step not
//     taken, because in a Vitest worker Vitest's listener would also take a real unhandled rejection). Correct: the
//     BOT STOPPED alert is under 4096 characters and holds no key. Observed: over 4096 and holding the key.
// The backstop's controlled shutdown begins; the claim reads its alert and the test ends there (in a Vitest worker the
// shutdown's database stage cannot load its module by require, so its end is not awaited here; the railed children of
// test/realpath/globalRejection.test.ts run that shutdown to its end). The process.exit spy (permitted by the AC-02 mock
// gate) records any exit and returns.
//
// Fixed by plan 24-31 Task 10 (D-01, D-63, D-50): escalate, both process backstops and alertAntiRugNotArmed build the
// error text through alertErrorText, which redacts it (redactText) and then bounds it to 300 characters; the notifier
// bounds the whole alert (boundAlertText, 4000 characters) for Telegram and the dashboard broadcast. Both claims are
// fixedBug calls (correct unchanged).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, vi } from 'vitest';
import { id } from 'ethers';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { buyAndMine, buyRow, listen, opLogged, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

const DEAD = '0x000000000000000000000000000000000000dead';
const CONTRACT_CODE = '0x608060405234801561001057600080fd5b50600436106100365760003560e01c8063';
const BALANCE_OF = id('balanceOf(address)').slice(0, 10);
/** The RPC key, a sentinel of an Alchemy key's shape, in the URL path as Alchemy puts it. */
const RPC_KEY = 'AudDb042SentinelRpcKey0123456789';
const KEYED_RPC_URL = `https://eth-mainnet.g.alchemy.com/v2/${RPC_KEY}`;
/** A gateway's 502 page of about 10 KB. */
const GATEWAY_PAGE = `<html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1>${'<p>upstream connect error or disconnect/reset before headers</p>'.repeat(160)}</body></html>`;
const OUTAGE = { status: 502, body: GATEWAY_PAGE, headers: { 'content-type': 'text/html' } };
/** Telegram's sendMessage text limit. */
const TELEGRAM_LIMIT = 4096;
const BOOT_ENV = { ETH_RPC_URL: KEYED_RPC_URL, DASHBOARD_HOST: '127.0.0.1', DASHBOARD_PORT: '0', DASHBOARD_API_KEY: 'realpath-aud-db-042-key-00' };

function deployContracts(sc: Scenario): void {
    sc.node.setCode(sc.checker, CONTRACT_CODE);
    for (const e of [...sc.ctx.chain.antiRug.allowlistV2, ...sc.ctx.chain.antiRug.allowlistV3])
        if (e.address.toLowerCase() !== DEAD) sc.node.setCode(e.address, CONTRACT_CODE);
}

function alertFacts(message: string | undefined): { underTelegramLimit: boolean; holdsKey: boolean } {
    expect(message, 'the alert was sent').toBeDefined();
    return { underTelegramLimit: must(message, 'message').length < TELEGRAM_LIMIT, holdsKey: must(message, 'message').includes(RPC_KEY) };
}

describe('AUD-DB-042: escalation and BOT STOPPED alerts carry the raw ethers message, unbounded and with the RPC key', () => {
    it(
        'escalate-alert-unbounded-with-key: an RPC 502 at the resume escalates an alert over 4096 characters that holds the RPC key',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: BOOT_ENV, db: { file: createTempDbFile() } });
            expect(sc.ctx.chain.httpRpcUrl).toBe(KEYED_RPC_URL);
            deployContracts(sc);
            await listen(sc);
            await buyAndMine(sc);
            await waitAntiRugArmed(sc);
            const tradeId = must(buyRow(sc), 'buyRow(sc)').id;
            await restartGraph(sc);
            deployContracts(sc);

            // The resume's balance read of the position meets the gateway outage.
            const outage = sc.node.failNext('eth_call', { selector: BALANCE_OF, to: sc.token, http: OUTAGE });
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            await stepUntil(sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]), { maxSteps: 20_000 });
            await stepFor(1_000);
            expect(outage.fired).toBe(1);
            expect(opLogged('exit.resume.failed', fromLog)).toBe(true);
            const sent = recordedAlerts()
                .slice(fromAlert)
                .map((a) => a.message)
                .find((m) => m.includes('EXIT MONITOR NOT RESUMED') && m.includes(`trade ${tradeId}`));
            // The error is ethers' own SERVER_ERROR for the 502 (its message's start is in the text).
            expect(sent).toContain('server response 502 Bad Gateway');

            // closes-finding: AUD-DB-042
            fixedBug(ctx, 'AUD-DB-042', {
                claim: 'escalate-alert-unbounded-with-key',
                correct: { underTelegramLimit: true, holdsKey: false },
                actual: alertFacts(sent),
            });
        },
    );

    it(
        'bot-stopped-alert-unbounded-with-key: an RPC 502 reaching the unhandled-rejection backstop sends a BOT STOPPED alert over 4096 characters that holds the RPC key',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: BOOT_ENV, db: { file: createTempDbFile() } });
            expect(sc.ctx.chain.httpRpcUrl).toBe(KEYED_RPC_URL);
            deployContracts(sc);
            // A real SERVER_ERROR from the chain's own provider, before anything else runs on it.
            sc.node.failNext('eth_blockNumber', { http: OUTAGE });
            let rpcError: unknown;
            try {
                await stepUntil(sc.ctx.httpProvider.getBlockNumber());
            } catch (e) {
                rpcError = e;
            }
            expect((rpcError as { code?: string } | undefined)?.code).toBe('SERVER_ERROR');

            const sigintBefore = process.listeners('SIGINT');
            const sigtermBefore = process.listeners('SIGTERM');
            const rejectionBefore = process.listeners('unhandledRejection');
            const uncaughtBefore = process.listeners('uncaughtException');
            const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
            try {
                const fromLog = recordedLogs().length;
                await stepUntil(sc.graph.bot.startMultiChainBot(), { maxSteps: 20_000 });
                expect(
                    recordedLogs()
                        .slice(fromLog)
                        .some((l) => l.msg === 'Multi-chain bot fully started'),
                ).toBe(true);
                const backstop = process.listeners('unhandledRejection').find((l) => !rejectionBefore.includes(l));
                expect(backstop?.name).toBe('onUnhandledRejection');
                const fromAlert = recordedAlerts().length;
                must(backstop, 'backstop')(rpcError, Promise.resolve());
                const botStopped = (): string | undefined =>
                    recordedAlerts()
                        .slice(fromAlert)
                        .map((a) => a.message)
                        .find((m) => m.includes('BOT STOPPED'));
                await stepUntilTrue(() => botStopped() !== undefined, { what: 'the BOT STOPPED alert', maxSteps: 2_000 });
                expect(opLogged('shutdown.controlled.begun', fromLog)).toBe(true);
                const sent = botStopped();

                // closes-finding: AUD-DB-042
                fixedBug(ctx, 'AUD-DB-042', {
                    claim: 'bot-stopped-alert-unbounded-with-key',
                    correct: { underTelegramLimit: true, holdsKey: false },
                    actual: alertFacts(sent),
                });
                // The alert still names the stop, the unmonitored chain and the restart command.
                expect(sent).toContain('Positions on eth are now UNMONITORED');
                expect(sent).toContain("until you restart the bot with Node 26's node.exe on src/app/main.ts");
            } finally {
                for (const l of process.listeners('SIGINT').filter((x) => !sigintBefore.includes(x))) process.removeListener('SIGINT', l);
                for (const l of process.listeners('SIGTERM').filter((x) => !sigtermBefore.includes(x))) process.removeListener('SIGTERM', l);
                for (const l of process.listeners('unhandledRejection').filter((x) => !rejectionBefore.includes(x)))
                    process.removeListener('unhandledRejection', l);
                for (const l of process.listeners('uncaughtException').filter((x) => !uncaughtBefore.includes(x)))
                    process.removeListener('uncaughtException', l);
                exitSpy.mockRestore();
            }
        },
    );
});
