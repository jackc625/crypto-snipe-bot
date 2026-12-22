// test/realpath/triage/fixtures/notifierFailedAlert.ts
// Phase 24 plan 24-14 Task 1 (AUD-DB-009, R13, D-50): the child process for AUD-DB-009.test.ts and
// secretRedaction.test.ts. Started only through spawnRailedChild with VITEST unset (so the real
// production branch of src/utils/notifier.ts sends; under Vitest it refuses before axios.post), the
// inert sentinel env plus a sentinel TELEGRAM_BOT_TOKEN through envOverrides, and the working
// directory in a throwaway temp folder (so no .env is found there; since plan 25-15 nothing in the
// child loads .env at all, as the notifier no longer loads it).
//
// Nothing reaches Telegram: a loopback HTTP server stands in for the Telegram API, and an axios
// request interceptor (axios is on the AC-02 list: relay HTTP) moves only the scheme and host of an
// https://api.telegram.org request to that server, keeping the path, so the request's URL still
// carries /bot<token>/sendMessage exactly as in production. The rails deny the real Telegram host
// underneath even if the interceptor were gone. The real logger (pino) writes its JSON lines to this
// process's stdout, which the parent reads.
//
// argv: [mode]
//   (none)        the server answers every request with HTTP 500. Sends one sendTelegramAlert and one
//                 sendCtxAlert ('AUD-DB-009 probe alert', 'AUD-DB-009 probe ctx alert'), then prints
//                 ALERTS_DONE {"requests":<n>}.
//   markdown-400  Phase 24 plan 24-25 Task 4 (AUD-DB-027, CR-02): the server answers as Telegram's
//                 sendMessage does for legacy Markdown. A request with parse_mode "Markdown" whose text
//                 holds an unclosed entity (an odd count of unescaped `*`, `_` or a backtick, or a `[`
//                 with no `]` after it) gets HTTP 400 "Bad Request: can't parse entities"; any other
//                 request is delivered (HTTP 200). Sends one sendTelegramAlert and one sendCtxAlert whose
//                 text holds a raw ethers error (code=CALL_EXCEPTION), then prints ALERTS_DONE
//                 {"requests":<n>,"refused":<n>,"sent":[<text>...],"delivered":[<text>...]} (sent: the two texts as
//                 Telegram should show them, the ctx alert with its chain prefix).
// Exits 0. Any setup failure prints FIXTURE_SETUP_ERROR <why> and exits 3 (AC-09: never read as a
// measured result).

import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import axios from 'axios';
import { initChildLogger } from '../../../rails/initChild.ts';
import { childChainContext } from './childChainContext.ts';
import { must } from '../../../helpers/must.ts';

function setupError(why: string): never {
    process.stdout.write(`FIXTURE_SETUP_ERROR ${why}\n`);
    process.exit(3);
}

/** The probe texts of the markdown-400 mode: a bot alert holding a raw ethers v6 error message. */
const MARKDOWN_PROBE_ALERT =
    '*BOT STOPPED* after an unhandled error (missing revert data (action="call", data=null, reason=null, transaction={ "to": "0x0000000000000000000000000000000000000001" }, invocation=null, revert=null, code=CALL_EXCEPTION, version=6.16.0)). Positions on eth are now UNMONITORED: no exit monitor and no anti-rug until you restart the bot with Node 26\'s node.exe on src/app/main.ts (going-live.md section 8; not npm start).';
const MARKDOWN_PROBE_CTX_ALERT =
    '*[ANTI-RUG NOT ARMED]* eth — token 0x00000000000000000000000000000000000000aa (trade 1) has NO anti-rug protection: its LP baseline snapshot or registration failed (could not coalesce error (error={ "code": -32000, "message": "header not found" }, code=UNKNOWN_ERROR, version=6.16.0)). The exit monitor still runs; check the position.';

/** Telegram legacy Markdown's entity check, as the server models it: true when the text cannot be parsed. */
function unparsableLegacyMarkdown(text: string): boolean {
    const counts: Record<string, number> = { '*': 0, _: 0, '`': 0 };
    let openBracket = false;
    for (let i = 0; i < text.length; i++) {
        const c = must(text[i], 'c');
        if (c === '\\') {
            i += 1;
            continue;
        }
        if (c in counts) counts[c] = must(counts[c], `the ${c} count`) + 1;
        else if (c === '[') openBracket = true;
        else if (c === ']') openBracket = false;
    }
    return Object.values(counts).some((n) => n % 2 === 1) || openBracket;
}

async function main(): Promise<void> {
    if (process.env.VITEST) setupError('VITEST is set: this child must run the production branch of src/utils/notifier.ts');
    if (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID) setupError('TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID must be set');
    const mode = process.argv[2] ?? '';
    if (mode !== '' && mode !== 'markdown-400') setupError(`unknown mode ${JSON.stringify(mode)}`);

    let requests = 0;
    let refused = 0;
    const delivered: string[] = [];
    const server = http.createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
            requests += 1;
            res.setHeader('content-type', 'application/json');
            if (mode === '') {
                res.statusCode = 500;
                res.end('{"ok":false,"error_code":500,"description":"Internal Server Error"}');
                return;
            }
            let body: { text?: unknown; parse_mode?: unknown } = {};
            try {
                body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
            } catch {
                res.statusCode = 400;
                res.end('{"ok":false,"error_code":400,"description":"Bad Request: message text is empty"}');
                return;
            }
            const text = typeof body.text === 'string' ? body.text : '';
            if (body.parse_mode === 'Markdown' && unparsableLegacyMarkdown(text)) {
                refused += 1;
                res.statusCode = 400;
                res.end('{"ok":false,"error_code":400,"description":"Bad Request: can\'t parse entities: Can\'t find end of the entity"}');
                return;
            }
            delivered.push(text);
            res.statusCode = 200;
            res.end('{"ok":true,"result":{"message_id":1}}');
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

    let notifier: typeof import('../../../../src/infra/notifier.ts');
    try {
        notifier = await import('../../../../src/infra/notifier.ts');
        await initChildLogger();
    } catch (err) {
        setupError(`import of src/utils/notifier failed: ${String((err as { message?: unknown } | null | undefined)?.message ?? err)}`);
    }

    if (mode === '') {
        await notifier.sendTelegramAlert('AUD-DB-009 probe alert');
        await notifier.sendCtxAlert(await childChainContext('eth'), 'AUD-DB-009 probe ctx alert');
    } else {
        await notifier.sendTelegramAlert(MARKDOWN_PROBE_ALERT);
        await notifier.sendCtxAlert(await childChainContext('eth'), MARKDOWN_PROBE_CTX_ALERT);
    }
    await new Promise<void>((resolve) =>
        server.close(() => {
            resolve();
        }),
    );
    const sent = [MARKDOWN_PROBE_ALERT, `[ETH] ${MARKDOWN_PROBE_CTX_ALERT}`];
    process.stdout.write(`ALERTS_DONE ${JSON.stringify(mode === '' ? { requests } : { requests, refused, sent, delivered })}\n`);
    process.exit(0);
}

main().catch((err: unknown) => setupError(`unexpected: ${String((err as { message?: unknown } | null | undefined)?.message ?? err)}`));
