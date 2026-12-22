// test/rails/probes/notifierProdPathProbe.ts
// Phase 22 plan 22-10 Task 2 - proves the production path is unchanged by the VITEST guards.
// Run ONLY as a railed child with VITEST unset, with its cwd in a throwaway folder holding a
// fake .env file (test/unit/rails/dotenvSrcSkip.test.ts). The real .env is never involved, and
// nothing reaches Telegram: axios.post is redirected to a loopback fake here, and the rails
// deny Telegram underneath even if the redirect were removed.
//
// Phase 25 plan 25-15 (CLEAN-04, SPEC R5): it loads what an entry point loads, in order: the config init
// first (plan 27-19: src/config/loadEnv.ts initConfig, the one src/ site that reads .env), then the config
// module, then the notifier. The fake .env loads with the first; the config module and the notifier load it
// no more (configLoadedEnv and notifierLoadedEnv are false), and the notifier posts as before.
//
// Prints one result line: RESULT_MARKER followed by JSON. The test finds it by the marker, not by
// position: the notifier's pino logger writes to stdout asynchronously (SonicBoom, sync: false), so
// its "Telegram alert error" line from the failing send can land after the result (seen on the Linux
// CI runner, PR #6). Exit 3 if VITEST is set or the rails are missing; exit 4 if a target module
// fails to import.

import axios from 'axios';
import * as http from 'http';
import { createRequire } from 'module';
import type { AddressInfo } from 'net';
import { initChildLogger } from '../initChild.ts';

const core = createRequire(import.meta.filename)('../core.cjs') as {
    railsStatus(): { envBlockInstalled: boolean; netDenyInstalled: boolean };
    readLedger(): Array<{ kind: string }>;
};

// The same text is PROD_PATH_RESULT_MARKER in test/unit/rails/dotenvSrcSkip.test.ts.
const RESULT_MARKER = 'NOTIFIER_PROD_PATH_RESULT ';

const FAKE_KEY = 'FAKE_ENV_PROBE_KEY';
const FAKE_VALUE = 'from-fake-env-file';

function loaded(): boolean {
    const hit = process.env[FAKE_KEY] === FAKE_VALUE;
    Reflect.deleteProperty(process.env, FAKE_KEY);
    return hit;
}

async function load(id: string, importer: () => Promise<unknown>): Promise<unknown> {
    try {
        return await importer();
    } catch (err) {
        process.stderr.write(`notifierProdPathProbe: import of ${id} failed: ${(err as Error).message}\n`);
        process.exit(4);
    }
}

async function run(): Promise<void> {
    const st = core.railsStatus();
    if (process.env.VITEST || !st.envBlockInstalled || !st.netDenyInstalled) {
        process.stderr.write('notifierProdPathProbe: must run railed with VITEST unset\n');
        process.exit(3);
    }

    // test/rails/probes/ is three levels below the repo root.
    await load('../../../src/config/loadEnv.ts', async () => {
        (await import('../../../src/config/loadEnv.ts')).initConfig();
    });
    const loaderLoadedEnv = loaded();
    // Plan 27-17 (OD-63): the settings validation module, the config module the boot loads (the legacy CONFIG module is gone).
    await initChildLogger();
    await load('../../../src/config/requiredEnv.ts', () => import('../../../src/config/requiredEnv.ts'));
    const configLoadedEnv = loaded();
    const notifier = (await load('../../../src/infra/notifier.ts', () => import('../../../src/infra/notifier.ts'))) as {
        sendTelegramAlert(m: string): Promise<void>;
        sendCtxAlert(c: unknown, m: string): Promise<void>;
    };
    const notifierLoadedEnv = loaded();

    const bodies: unknown[] = [];
    let fakeStatus = 200;
    const server = http.createServer((req, res) => {
        let raw = '';
        req.on('data', (d) => {
            raw += String(d);
        });
        req.on('end', () => {
            bodies.push(JSON.parse(raw));
            res.statusCode = fakeStatus;
            res.end('{}');
        });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;

    const calls: Array<{ host: string; tokenInPath: boolean }> = [];
    const realPost = axios.post.bind(axios);
    (axios as unknown as { post: unknown }).post = (url: string, body: unknown) => {
        const u = new URL(url);
        calls.push({ host: u.hostname, tokenInPath: u.pathname === `/bot${String(process.env.TELEGRAM_BOT_TOKEN)}/sendMessage` });
        return realPost(`http://127.0.0.1:${port}/sendMessage`, body);
    };

    const ctx = { chain: { displayName: '[ETH]', name: 'eth' } };
    await notifier.sendTelegramAlert('plain');
    await notifier.sendCtxAlert(ctx, 'ctx');
    // A failing send takes the existing catch path and never rejects.
    fakeStatus = 500;
    let failurePathResolved = false;
    await notifier.sendTelegramAlert('failing').then(() => {
        failurePathResolved = true;
    });
    await new Promise<void>((resolve) => {
        server.close(() => {
            resolve();
        });
    });

    const ledger = core.readLedger();
    process.stdout.write(
        `\n${RESULT_MARKER}${JSON.stringify({
            vitest: Boolean(process.env.VITEST),
            loaderLoadedEnv,
            configLoadedEnv,
            notifierLoadedEnv,
            calls,
            bodies,
            failurePathResolved,
            refused: ledger.filter((e) => e.kind === 'notifier-refused').length,
            telegramDenied: ledger.filter((e) => e.kind === 'telegram-deny').length,
        })}\n`,
    );
}

void run().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
});
