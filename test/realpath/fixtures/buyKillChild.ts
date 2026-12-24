// test/realpath/fixtures/buyKillChild.ts
// Phase 24 plan 24-10 Task 3 (D-12, AUD-DB-004; CAP-14, AC-33): the bot process that runs one buy
// through the bot's OWN buy handler and is KILLED by the parent at a chosen point. Not a test file.
// Started only by test/realpath/buyIntentKillPoints.test.ts and test/realpath/buyShutdownDrain.test.ts
// through spawnRailedChildAsync (the rails preload, the inert sentinel env, loopback-only network):
//   node <this file> kind=<v2|v3> mode=<kill|end|drain> key=value...
//
// It opens the real src/utils/db on DB_PATH (the parent's temp-file database, checked to be inside
// the OS temp folder) and builds the eth chain context exactly as boot does (the real
// buildChainRegistry and createChainContext; ETH_RPC_URL is the parent's loopback node, ETH_WS_URL is
// empty, except in drain mode). It then calls the real exported handler, handleNewPairForChain for v2 (a PairCreated
// event's token0, token1 and pair) or handleNewV3PoolForChain for v3 (a PoolCreated event's token0,
// token1, fee, pool and block), and asserts first that the handler is the real src/bot.ts export,
// never a copy. The chain (the parent's FakeNode) lives in the PARENT process, so a broadcast buy,
// mined or held unmined, survives this process's death. Nothing in src/ is changed or seamed: the
// parent places each kill on a request it HOLDS at its node (FakeNode.hold) and kills this process
// there (killProcessTree, taskkill /F /T on Windows).
//
// Third-party HTTP. The eth chain's Flashbots relay URL is hardcoded in the chain template
// (src/chainRegistry.ts, https://relay.flashbots.net) and its V2 lock check calls Unicrypt over
// axios. In process the harness serves both (harness/chain.ts installs one getUrl hook on the
// FetchRequest of both ethers copies; harness/setup.ts mocks axios onto the scenario's routes). This
// child installs the same two TEST seams, on the libraries, never in src/: one getUrl function on both
// ethers copies (the ESM one src/ imports, the CommonJS one the Flashbots library requires) and one axios
// adapter, both of which hand every non-loopback request to the parent's forwarding server
// (its `third` argument, a loopback URL) and nothing else; the parent answers it with the same FakeNode
// relay endpoint and the same scenario routes the in-process harness uses
// (test/realpath/fixtures/buyKillParent.ts). A loopback request (the RPC) goes through ethers' own
// getUrl unchanged. Telegram is not forwarded: its URL goes to axios' own adapter, and the rails
// refuse it, as in every railed child. So no request leaves the machine (nonLoopbackAllowed 0).
//
// Modes:
//   kill   call the handler, then live until the parent kills this process (CHILD_NOT_KILLED and
//          exit 4 after LIFETIME_MS: a failed case, never a pass).
//   end    call the handler and exit 0 when it returns (HANDLER_RETURNED).
//   drain  boot the real startMultiChainBot first (as globalRejectionChild.ts does), then call the
//          handler without awaiting it, and once the `signal` file exists send this process its own SIGINT
//          in process (process.emit: an external SIGINT to a child on Windows kills it outright,
//          without running handlers); the shutdown then runs to its process.exit.
//
// Env (envOverrides from the test, test/.env.test keys only, as the railed spawner allows): DB_PATH,
// ENABLED_CHAINS eth, ETH_RPC_URL, ETH_WS_URL (empty; a loopback WebSocket URL in drain mode),
// ETH_HONEYPOT_CHECKER_ADDRESS. Arguments (key=value):
// kind, mode, third (the forwarding server's loopback URL), dex (the DEX name), token0, token1, pair
// (pair or pool), fee and block (v3), signal (drain: a file path in the temp folder). Lines on stdout: the real logger's JSON lines (the parent
// reads their `op` fields), CHILD_READY before the handler is called, HANDLER_RETURNED,
// HANDLER_THREW <message>, BOOTED and SIGNAL_EMITTED <ms> (drain), EXIT_STATE <json> at exit (drain),
// CHILD_ERROR <reason> on a setup problem (exit 2 or 3). Output goes straight to fd 1: process.stdout
// on a Windows pipe is asynchronous and would not flush before process.exit.

import * as fs from 'fs';
import * as http from 'http';
import { createRequire } from 'module';
import * as os from 'os';
import * as path from 'path';
import { fileURLToPath } from 'url';
import type { AxiosResponse } from 'axios';
import type { FetchGetUrlFunc } from 'ethers';
import { loadBotModules } from '../../helpers/botModules.ts';
import { initChildBotConfigs, initChildDb, initChildLogger } from '../../rails/initChild.ts';
import { must } from '../../helpers/must.ts';

const LIFETIME_MS = 150_000;
const MODES = ['kill', 'end', 'drain'] as const;
type Mode = (typeof MODES)[number];

function say(line: string): void {
    fs.writeSync(1, `${line}\n`);
}

function fail(code: number, reason: string): never {
    say(`CHILD_ERROR ${reason}`);
    process.exit(code);
}

function isLoopbackUrl(url: string): boolean {
    try {
        const u = new URL(url);
        return u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]';
    } catch {
        return false;
    }
}

/** POST one JSON body to the parent's forwarding server and read its JSON answer. */
function forward(base: string, route: '/fetch' | '/axios', payload: unknown): Promise<Record<string, unknown>> {
    const body = Buffer.from(JSON.stringify(payload), 'utf8');
    const u = new URL(route, base);
    return new Promise((resolve, reject) => {
        const req = http.request(
            {
                host: u.hostname,
                port: Number(u.port),
                path: u.pathname,
                method: 'POST',
                agent: false,
                headers: { 'content-type': 'application/json', 'content-length': body.length, connection: 'close' },
            },
            (res) => {
                const chunks: Buffer[] = [];
                res.on('data', (c: Buffer) => chunks.push(c));
                res.on('end', () => {
                    try {
                        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>);
                    } catch (e) {
                        reject(e instanceof Error ? e : new Error(String(e)));
                    }
                });
                res.on('error', reject);
            },
        );
        req.on('error', reject);
        req.end(body);
    });
}

/** The two library seams: the getUrl of both ethers copies and axios' adapter (see the header). */
async function installThirdPartySeams(base: string): Promise<void> {
    const ethers = await import('ethers');
    const ethersCjs = createRequire(import.meta.filename)('ethers') as typeof ethers;
    if (ethersCjs.FetchRequest === ethers.FetchRequest) fail(3, 'one ethers copy is loaded, not the two the bot runs with');
    const own = ethers.FetchRequest.createGetUrlFunc();
    const getUrl: FetchGetUrlFunc = async (req, signal) => {
        if (isLoopbackUrl(req.url)) return own(req, signal);
        const answer = await forward(base, '/fetch', {
            url: req.url,
            method: req.method || 'GET',
            body: req.body ? Buffer.from(req.body).toString('base64') : null,
        });
        return {
            statusCode: Number(answer.statusCode),
            // eslint-disable-next-line @typescript-eslint/no-base-to-string -- a forwarded answer field of any type: String() keeps the text the parent sent
            statusMessage: String(answer.statusMessage ?? ''),
            headers: (answer.headers ?? {}) as Record<string, string>,
            // eslint-disable-next-line @typescript-eslint/no-base-to-string -- a forwarded answer field of any type: String() keeps the text the parent sent
            body: new Uint8Array(Buffer.from(String(answer.body ?? ''), 'base64')),
        };
    };
    for (const { FetchRequest } of [ethers, ethersCjs]) FetchRequest.registerGetUrl(getUrl);
    const axiosModule = await import('axios');
    const axios = (axiosModule as unknown as { default?: typeof axiosModule.default }).default ?? (axiosModule as unknown as typeof axiosModule.default);
    const ownAdapter = axios.defaults.adapter;
    axios.defaults.adapter = async (config) => {
        const url = config.url ?? '';
        if (/^https:\/\/api\.telegram\.org\//.test(url)) {
            // Not forwarded: axios' own adapter, which the rails refuse (as in every railed child).
            const adapter = axios.getAdapter(ownAdapter);
            return adapter(config);
        }
        let data: unknown = config.data;
        if (typeof data === 'string') {
            try {
                data = JSON.parse(data);
            } catch {
                /* keep the text */
            }
        }
        const params: unknown = config.params ?? null;
        const answer = await forward(base, '/axios', {
            method: (config.method ?? 'get').toLowerCase(),
            url,
            data,
            params,
            // eslint-disable-next-line @typescript-eslint/no-misused-spread -- AxiosHeaders keeps each header as an own property; the spread copies them (its iterator is not used)
            headers: { ...config.headers },
        });
        // The response an axios adapter returns, built as axios' own adapters build it.
        const response: AxiosResponse = {
            data: answer.data,
            status: Number(answer.status),
            // eslint-disable-next-line @typescript-eslint/no-base-to-string -- a forwarded answer field of any type: String() keeps the text the parent sent
            statusText: String(answer.statusText ?? ''),
            headers: answer.headers ?? {},
            config,
            request: {},
        };
        if (answer.error) {
            const e = answer.error as { message?: unknown; code?: string };
            throw new axios.AxiosError(
                // eslint-disable-next-line @typescript-eslint/no-base-to-string -- a forwarded answer field of any type: String() keeps the text the parent sent
                String(e.message ?? 'forwarded request failed'),
                e.code,
                config,
                {},
                answer.status === undefined ? undefined : response,
            );
        }
        return response;
    };
}

async function main(): Promise<void> {
    const arg: Record<string, string> = {};
    for (const a of process.argv.slice(2)) {
        const i = a.indexOf('=');
        if (i <= 0) fail(2, `argument is not key=value: ${JSON.stringify(a)}`);
        arg[a.slice(0, i)] = a.slice(i + 1);
    }
    const kind = arg.kind;
    const mode = arg.mode as Mode;
    if (kind !== 'v2' && kind !== 'v3') fail(2, `unknown pool kind ${JSON.stringify(kind)} (v2 or v3)`);
    if (!MODES.includes(mode)) fail(2, `unknown mode ${JSON.stringify(mode)} (${MODES.join(', ')})`);
    const rpc = process.env.ETH_RPC_URL ?? '';
    if (!/^http:\/\/127\.0\.0\.1:\d+\/$/.test(rpc)) fail(2, `ETH_RPC_URL is not a harness loopback URL: ${JSON.stringify(rpc)}`);
    // kill and end: no WebSocket (the handler needs none); drain boots the real bot with its WebSocket.
    const wsUrl = process.env.ETH_WS_URL ?? '';
    if (mode === 'drain' ? !/^ws:\/\/127\.0\.0\.1:\d+\/$/.test(wsUrl) : wsUrl !== '')
        fail(2, `ETH_WS_URL is not ${mode === 'drain' ? 'a loopback WebSocket URL' : 'empty'}: ${JSON.stringify(wsUrl)}`);
    if (process.env.ENABLED_CHAINS !== 'eth') fail(2, `ENABLED_CHAINS is not eth: ${JSON.stringify(process.env.ENABLED_CHAINS)}`);
    const thirdParty = arg.third ?? '';
    if (!/^http:\/\/127\.0\.0\.1:\d+\/$/.test(thirdParty)) fail(2, `third is not a loopback URL: ${JSON.stringify(thirdParty)}`);
    const dbPath = process.env.DB_PATH ?? '';
    const rel = path.relative(fs.realpathSync.native(os.tmpdir()), path.resolve(dbPath));
    if (!path.isAbsolute(dbPath) || rel === '' || rel.startsWith('..') || path.isAbsolute(rel))
        fail(2, `DB_PATH is not a file inside the temp folder: ${JSON.stringify(dbPath)}`);
    if (!fs.existsSync(dbPath)) fail(2, `DB_PATH does not exist: ${JSON.stringify(dbPath)}`);
    const signalFile = arg.signal ?? '';
    if (mode === 'drain') {
        const srel = path.relative(fs.realpathSync.native(os.tmpdir()), path.resolve(signalFile));
        if (!path.isAbsolute(signalFile) || srel === '' || srel.startsWith('..') || path.isAbsolute(srel))
            fail(2, `signal is not a path inside the temp folder: ${JSON.stringify(signalFile)}`);
        process.env.DASHBOARD_HOST = '127.0.0.1';
        process.env.DASHBOARD_PORT = '0';
        process.env.DASHBOARD_API_KEY = 'realpath-buy-shutdown-drain-key';
    }

    await installThirdPartySeams(thirdParty);

    // Imported only after the checks above: db.ts opens the file at import.
    const db = await import('../../../src/infra/db/index.ts');
    await initChildLogger();
    await initChildDb();
    if (path.resolve(db.getDbFilePath()) !== path.resolve(dbPath)) fail(3, `src/utils/db opened ${db.getDbFilePath()}, not ${dbPath}`);
    if (mode === 'drain') await import('../../../src/app/main.ts');
    const bot = await loadBotModules();
    await initChildBotConfigs();
    // The handler is the real src/bot.ts export, never a copy: the module this import resolved is
    // src/bot.ts in this repository, and the function is the one that file defines.
    const botFile = fileURLToPath(import.meta.resolve('../../../src/app/orchestrator.ts'));
    if (path.resolve(botFile) !== path.resolve(import.meta.dirname, '../../../src/app/orchestrator.ts')) fail(3, `src/bot resolved to ${botFile}`);
    const handler = kind === 'v2' ? bot.handleNewPairForChain : bot.handleNewV3PoolForChain;
    if (typeof handler !== 'function' || handler.name !== (kind === 'v2' ? 'handleNewPairForChain' : 'handleNewV3PoolForChain'))
        fail(3, 'the buy handler is not the real src/bot.ts export');
    const reg = await import('../../../src/chain/index.ts');

    let exitState: Record<string, unknown> = {};
    if (mode === 'drain') {
        // src/config.ts validated the Telegram client keys at import; blanking them now makes the
        // boot's alpha listener take its not-configured branch (no connection attempt).
        process.env.TELEGRAM_API_ID = '';
        process.env.TELEGRAM_API_HASH = '';
        process.env.TELEGRAM_SESSION = '';
        process.on('exit', (code) => {
            say(`EXIT_STATE ${JSON.stringify({ code, dbOpen: db.requireDb().open, atMs: Date.now(), ...exitState })}`);
        });
        await bot.startMultiChainBot();
        say('BOOTED');
    }

    const cfg = reg.buildChainRegistry().get('eth');
    if (!cfg || !cfg.enabled) fail(3, 'the real registry has no enabled eth chain');
    const ctx = reg.createChainContext(cfg);
    const dexName = arg.dex ?? '';
    const dex = ctx.chain.dexes.find((d) => d.name === dexName);
    if (!dex || dex.dexType !== kind) fail(3, `no ${kind} DEX named ${JSON.stringify(dexName)} in the eth template`);
    const token0 = arg.token0 ?? '';
    const token1 = arg.token1 ?? '';
    const pair = arg.pair ?? '';
    for (const [k, v] of Object.entries({ token0, token1, pair })) if (!/^0x[0-9a-fA-F]{40}$/.test(v)) fail(2, `${k} is not an address: ${JSON.stringify(v)}`);

    const run = (): ReturnType<typeof bot.handleNewPairForChain> =>
        kind === 'v2'
            ? bot.handleNewPairForChain(ctx, dex as Parameters<typeof bot.handleNewPairForChain>[1], token0, token1, pair)
            : bot.handleNewV3PoolForChain(
                  ctx,
                  dex as Parameters<typeof bot.handleNewV3PoolForChain>[1],
                  token0,
                  token1,
                  Number(arg.fee),
                  pair,
                  Number(arg.block),
              );

    say('CHILD_READY');
    if (mode === 'drain') {
        run().then(
            () => {
                say('HANDLER_RETURNED');
            },
            (e: unknown) => {
                say(`HANDLER_THREW ${e instanceof Error ? e.message : String(e)}`);
            },
        );
        for (;;) {
            await new Promise((r) => setTimeout(r, 25));
            if (fs.existsSync(signalFile)) break;
        }
        const at = Date.now();
        exitState = { signalAtMs: at };
        say(`SIGNAL_EMITTED ${at}`);
        process.emit('SIGINT' as never);
        return;
    }
    try {
        await run();
        say('HANDLER_RETURNED');
    } catch (e) {
        say(`HANDLER_THREW ${e instanceof Error ? e.message : String(e)}`);
    }
    if (mode === 'end') process.exit(0);
    setTimeout(() => {
        say('CHILD_NOT_KILLED');
        process.exit(4);
    }, LIFETIME_MS);
}

main().catch((e: unknown) =>
    fail(
        1,
        must(
            e instanceof Error ? `${e.name}: ${e.message}`.split('\n')[0] : String(e),
            "e instanceof Error ? `${e.name}: ${e.message}`.split('\\n')[0] : Str...",
        ),
    ),
);
