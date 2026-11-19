// test/realpath/triage/fixtures/notifierFailedAlert.ts
// Phase 24 plan 24-14 Task 1 (AUD-DB-009, R13, D-50): the child process for AUD-DB-009.test.ts and
// secretRedaction.test.ts. Started only through spawnRailedChild with VITEST unset (so the real
// production branch of src/utils/notifier.ts sends; under Vitest it refuses before axios.post), the
// inert sentinel env plus a sentinel TELEGRAM_BOT_TOKEN through envOverrides, and the working
// directory in a throwaway temp folder (so the notifier's dotenv.config() finds no .env).
//
// Nothing reaches Telegram: a loopback HTTP server stands in for the Telegram API and answers every
// request with HTTP 500, and an axios request interceptor (axios is on the AC-02 list: relay HTTP)
// moves only the scheme and host of an https://api.telegram.org request to that server, keeping the
// path, so the failing request's URL still carries /bot<token>/sendMessage exactly as in
// production. The rails deny the real Telegram host underneath even if the interceptor were gone.
// The real logger (pino) writes its JSON lines to this process's stdout, which the parent reads.
//
// argv: none. Sends one sendTelegramAlert and one sendCtxAlert, both answered 500, then prints
// ALERTS_DONE {"requests":<n>} and exits 0. Any setup failure prints FIXTURE_SETUP_ERROR <why> and
// exits 3 (AC-09: never read as a measured result).

import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import axios from 'axios';

function setupError(why: string): never {
    process.stdout.write(`FIXTURE_SETUP_ERROR ${why}\n`);
    process.exit(3);
}

async function main(): Promise<void> {
    if (process.env.VITEST) setupError('VITEST is set: this child must run the production branch of src/utils/notifier.ts');
    if (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID) setupError('TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID must be set');

    let requests = 0;
    const server = http.createServer((req, res) => {
        req.resume();
        req.on('end', () => {
            requests += 1;
            res.statusCode = 500;
            res.setHeader('content-type', 'application/json');
            res.end('{"ok":false,"error_code":500,"description":"Internal Server Error"}');
        });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;

    axios.interceptors.request.use((config) => {
        if (typeof config.url === 'string' && config.url.startsWith('https://api.telegram.org/')) {
            config.url = `http://127.0.0.1:${port}/${config.url.slice('https://api.telegram.org/'.length)}`;
        }
        return config;
    });

    let notifier: typeof import('../../../../src/utils/notifier');
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        notifier = require('../../../../src/utils/notifier') as typeof import('../../../../src/utils/notifier');
    } catch (err) {
        setupError(`import of src/utils/notifier failed: ${String((err as Error)?.message ?? err)}`);
    }

    await notifier.sendTelegramAlert('AUD-DB-009 probe alert');
    await notifier.sendCtxAlert({ chain: { displayName: '[ETH]', name: 'eth' } } as never, 'AUD-DB-009 probe ctx alert');
    await new Promise<void>((resolve) => server.close(() => resolve()));
    process.stdout.write(`ALERTS_DONE ${JSON.stringify({ requests })}\n`);
    process.exit(0);
}

main().catch((err) => setupError(`unexpected: ${String((err as Error)?.message ?? err)}`));
