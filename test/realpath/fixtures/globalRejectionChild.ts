// test/realpath/fixtures/globalRejectionChild.ts
//
// Phase 24 plan 24-06 Task 6 (D-01, OD-6; AC-19 second half, AC-20): a railed child that boots the
// REAL startMultiChainBot (src/bot.ts) on a temp-file database and the test's chain served on real
// loopback ports (serveLoopback), then drives the process-level unhandledRejection backstop. Not a
// test file. Started only by test/realpath/globalRejection.test.ts through runRailedChildToEnd,
// so the rails preload is in place before any import.
//
// Args: <mode>
//   one                    after the boot: one unhandled rejection.
//   two                    after the boot: two unhandled rejections in the same tick, so the second
//                          is delivered while the first one's controlled shutdown is in its cleanup
//                          (waiting for its alert before it closes the database).
//   signal-then-rejection  after the boot: a drain is registered (registerShutdownDrain, 300 ms), the
//                          signal path starts in-process with process.emit('SIGTERM') (an external
//                          SIGTERM to a child on Windows kills it outright without running
//                          handlers), and one rejection is delivered while that cleanup waits.
//   during-resume          the boot is started and not awaited. The database holds one pending
//                          position (the parent's real snipe) and the parent holds this child's
//                          resume balanceOf read on its node, so the boot sits inside the
//                          exit-monitor resume, before the API server and the Telegram listener
//                          exist (the signal listeners exist from the boot's start since plan 24-25).
//                          The parent mines one block once the read is
//                          parked; when this child sees the head rise it delivers one rejection.
// Phase 24 plan 24-07 (D-63, amends D-01): the same backstop for an uncaught exception, a throw out
// of a real timer callback (the shape of AUD-ANTIRUG-026), in a real Node process: Vitest's own
// uncaughtException handling and its fake timers make an in-process test meaningless here.
//   uncaught-one           after the boot: one throw from a timer callback.
//   uncaught-two           after the boot: a drain is registered (registerShutdownDrain, 300 ms) so the
//                          cleanup waits, one timer callback throws, and a second throws 50 ms later,
//                          so it is delivered while the first one's controlled shutdown waits in its
//                          cleanup (the order is the timers' own: 50 ms expires before 300 ms).
//   rejection-then-uncaught after the boot: the same drain, one unhandled rejection, then a timer
//                          throw 50 ms later, delivered while the rejection's shutdown waits in its
//                          cleanup (the one shared shutdown state).
//   uncaught-during-resume as during-resume, but the child delivers one timer throw.
//
// Env (envOverrides from the test): DB_PATH (a temp file), ETH_RPC_URL and ETH_WS_URL (loopback),
// ETH_BLOCK_AGE_TOLERANCE_SEC (the parent's chain stamps blocks from its fixed clock).
// Set here, before any src import (this fixture's own settings, never test/.env.test):
// DASHBOARD_HOST 127.0.0.1, DASHBOARD_PORT 0 (any free port) and a 30-character DASHBOARD_API_KEY
// (preflight cross-env rule 5 needs 16 or more; the sentinel's is 13). After the src modules load
// (src/config.ts validates the Telegram client keys at import) the Telegram client settings are
// blanked (TELEGRAM_API_ID, _HASH, _SESSION), so the alpha listener the boot starts takes its "not
// configured" branch and makes no network attempt.
//
// What it prints (straight to fd 1: a Windows pipe would not flush process.stdout before exit):
//   UNHANDLED_LISTENERS_BEFORE <n>   process 'unhandledRejection' listeners before the bot loads
//   UNCAUGHT_LISTENERS_BEFORE <n>    process 'uncaughtException' listeners before the bot loads
//   BOOTED / UNHANDLED_LISTENERS <n> the boot returned, and the listener count then
//   UNCAUGHT_LISTENERS <n>           the uncaughtException listener count when the boot returned, not
//                                    counting Node's own domainUncaughtExceptionClear (node:domain
//                                    prepends it whenever a listener is added once a dependency has
//                                    loaded the domain module; it only clears the domain stack)
//   REJECTION_FIRED <label>          each rejection this child created (never caught)
//   UNCAUGHT_FIRED <label>           each timer callback about to throw (never caught)
//   SIGNAL_SEEN <head>               during-resume: the parent's block reached this child
//   BROADCAST <json>                 every dashboard broadcast (the alert text goes there after the
//                                    rails refuse the Telegram send), through a client object added
//                                    with the real broadcaster's addClient
//   EXIT_STATE <json>                at process exit: the exit code, whether the database is still
//                                    open, the chain's WebSocket provider destroyed, and whether an
//                                    exit-monitor timer for the position is still registered
//   CHILD_ERROR <reason>             a setup failure (exit 2) or no exit within the bound (exit 9)
// The bot's own pino log lines are JSON on stdout too.

import * as fs from 'fs';
import { JsonRpcProvider, Network } from 'ethers';
import { WebSocket } from 'ws';
import { loadBotModules } from '../../helpers/botModules.ts';
import { initChildBotConfigs, initChildDb, initChildLogger } from '../../rails/initChild.ts';
import { mayBeMissing } from '../../../src/infra/guardReads.ts';

const MODES = [
    'one',
    'two',
    'signal-then-rejection',
    'during-resume',
    'uncaught-one',
    'uncaught-two',
    'rejection-then-uncaught',
    'uncaught-during-resume',
] as const;
type Mode = (typeof MODES)[number];
/** The child must have exited through a shutdown well before this (real time). */
const EXIT_BOUND_MS = 60_000;
const DRAIN_MS = 300;
/** The second fault of uncaught-two and rejection-then-uncaught, well inside DRAIN_MS. */
const SECOND_FAULT_MS = 50;

function say(line: string): void {
    fs.writeSync(1, `${line}\n`);
}

// ws builds a server-side socket as new WebSocket(null, undefined, options) (lib/websocket-server.js); @types/ws
// lists only the one-argument form, which the installed ws cannot run (it reads options.autoPong). This is the
// same constructor, typed with the arguments ws's own server passes.
const ServerSideWebSocket: new (address: null, protocols: undefined, options: { autoPong?: boolean }) => WebSocket = WebSocket;

/**
 * The dashboard client the real broadcaster sends to: a real ws WebSocket, built as ws's server builds one
 * (no connection), marked open and printing each frame it is sent as a BROADCAST line. The dashboard's
 * browser is outside the bot; the print is synchronous, so a broadcast made just before process.exit is kept.
 */
class PrintingDashboardClient extends ServerSideWebSocket {
    constructor() {
        super(null, undefined, {});
        Object.defineProperty(this, 'readyState', { value: WebSocket.OPEN });
    }

    override send(data: unknown): void {
        say(`BROADCAST ${String(data)}`);
    }
}

function fail(code: number, reason: string): never {
    say(`CHILD_ERROR ${reason}`);
    process.exit(code);
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** A rejection nothing catches: delivered to the process 'unhandledRejection' listeners. */
function fireRejection(label: string): void {
    say(`REJECTION_FIRED ${label}`);
    void Promise.reject(new Error(`global-rejection-probe ${label}`));
}

/** A throw out of a real timer callback, nothing catches it: delivered to the process 'uncaughtException' listeners. */
function fireUncaught(label: string, delayMs = 0): void {
    setTimeout(() => {
        say(`UNCAUGHT_FIRED ${label}`);
        throw new Error(`global-uncaught-probe ${label}`);
    }, delayMs);
}

async function main(): Promise<void> {
    const mode = process.argv[2] as Mode;
    if (!MODES.includes(mode)) fail(2, `unknown mode ${JSON.stringify(process.argv[2])} (${MODES.join(', ')})`);
    const rpc = process.env.ETH_RPC_URL ?? '';
    const wsUrl = process.env.ETH_WS_URL ?? '';
    if (!/^http:\/\/127\.0\.0\.1:\d+\/$/.test(rpc)) fail(2, `ETH_RPC_URL is not a harness loopback URL: ${JSON.stringify(rpc)}`);
    if (!/^ws:\/\/127\.0\.0\.1:\d+\/$/.test(wsUrl)) fail(2, `ETH_WS_URL is not a harness loopback URL: ${JSON.stringify(wsUrl)}`);
    const token = (process.argv[3] ?? '').toLowerCase();

    process.env.DASHBOARD_HOST = '127.0.0.1';
    process.env.DASHBOARD_PORT = '0';
    process.env.DASHBOARD_API_KEY = 'realpath-global-rejection-key1';

    setTimeout(() => fail(9, `no exit within ${EXIT_BOUND_MS} ms`), EXIT_BOUND_MS);

    say(`UNHANDLED_LISTENERS_BEFORE ${process.listenerCount('unhandledRejection')}`);
    say(`UNCAUGHT_LISTENERS_BEFORE ${process.listenerCount('uncaughtException')}`);
    // The two modules the production entry loads (literal specifiers; spawnSites refuses a computed one).
    await import('../../../src/app/main.ts');
    await initChildLogger();
    const bot = await loadBotModules();
    await initChildBotConfigs();
    await initChildDb();
    const broadcaster = await import('../../../src/infra/broadcast.ts');
    const exitManager = await import('../../../src/infra/concurrency/exitManager.ts');
    const dbm = await import('../../../src/infra/db/index.ts');
    const providers = await import('../../../src/infra/providers/index.ts');
    // src/config.ts validated the Telegram client keys at import (the test env's sentinels); the
    // listener reads them when the boot starts it, so blanking them now takes its not-configured
    // branch and no connection is attempted.
    process.env.TELEGRAM_API_ID = '';
    process.env.TELEGRAM_API_HASH = '';
    process.env.TELEGRAM_SESSION = '';

    // The chain's WebSocket provider, built here first; the boot's createChainContext gets this same
    // cached object, so its state can be read at exit.
    const ws = providers.getWsProvider('eth', wsUrl, 1);
    if (!ws) fail(2, 'getWsProvider returned no provider for the loopback ETH_WS_URL');
    broadcaster.addClient(new PrintingDashboardClient());
    process.on('exit', (code) => {
        say(
            `EXIT_STATE ${JSON.stringify({
                code,
                dbOpen: dbm.requireDb().open,
                wsDestroyed: mayBeMissing(ws)?.destroyed ?? null,
                exitTimer: token === '' ? null : exitManager.hasExitMonitorTimer('eth', token),
            })}`,
        );
    });

    if (mode === 'during-resume' || mode === 'uncaught-during-resume') {
        if (token === '') fail(2, 'during-resume needs the position token as its second argument');
        const head = new JsonRpcProvider(rpc, Network.from(1), { staticNetwork: true, cacheTimeout: -1 });
        const start = await head.getBlockNumber();
        bot.startMultiChainBot().then(
            () => {
                say('BOOTED');
            },
            (e: unknown) => {
                say(`BOOT_REJECTED ${e instanceof Error ? e.message : String(e)}`);
            },
        );
        for (;;) {
            await sleep(25);
            const now = await head.getBlockNumber();
            if (now > start) {
                say(`SIGNAL_SEEN ${now}`);
                break;
            }
        }
        head.destroy();
        if (mode === 'during-resume') fireRejection('during-resume');
        else fireUncaught('during-resume');
        return;
    }

    await bot.startMultiChainBot();
    say('BOOTED');
    say(`UNHANDLED_LISTENERS ${process.listenerCount('unhandledRejection')}`);
    say(`UNCAUGHT_LISTENERS ${process.listeners('uncaughtException').filter((f) => f.name !== 'domainUncaughtExceptionClear').length}`);
    if (mode === 'one') {
        fireRejection('first');
    } else if (mode === 'uncaught-one') {
        fireUncaught('first');
    } else if (mode === 'uncaught-two') {
        bot.registerShutdownDrain('global-uncaught-probe-drain', () => sleep(DRAIN_MS));
        fireUncaught('first');
        fireUncaught('second', SECOND_FAULT_MS);
    } else if (mode === 'rejection-then-uncaught') {
        bot.registerShutdownDrain('global-uncaught-probe-drain', () => sleep(DRAIN_MS));
        fireRejection('first');
        fireUncaught('second', SECOND_FAULT_MS);
    } else if (mode === 'two') {
        fireRejection('first');
        fireRejection('second');
    } else {
        // Plan 24-25 Task 3 (AUD-BUY-050): the DEX listeners now start at the end of the boot, so their
        // eth_subscribe requests may still be unanswered here; the signal's cleanup destroys the socket,
        // and ethers would cancel them into rejections of their own. One request on the same socket,
        // answered after them (the node answers in order), lets them settle first.
        await ws.send('eth_blockNumber', []);
        bot.registerShutdownDrain('global-rejection-probe-drain', () => sleep(DRAIN_MS));
        say('SIGNAL_EMITTED SIGTERM');
        process.emit('SIGTERM' as never);
        fireRejection('during-signal');
    }
}

main().catch((e: unknown) => fail(2, e instanceof Error ? `${e.name}: ${e.message}` : String(e)));
