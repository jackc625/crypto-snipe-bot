// test/realpath/triage/fixtures/preflightRpcFailure.ts
// Phase 24 plan 24-14 Task 2 (AUD-DB-010, R13, D-50, AC-66, AC-67): the child process for
// AUD-DB-010.test.ts and secretRedaction.test.ts. Started only through spawnRailedChild with VITEST
// unset (the production branches of the notifier and the database module run), the inert sentinel
// env plus envOverrides, DB_PATH pointing at a throwaway temp database, and the working directory in
// a throwaway temp folder (so no .env is found).
//
// Two loopback stand-ins, both answering every request at once:
//   - the chain's RPC: HTTP 500 to every request (an RPC provider refusing), so every RPC check of
//     preflight fails with ethers' HTTP-level error, whose message carries the request URL;
//   - the Telegram API: <telegramStatus> (200, or 500 to force a failed alert), recording each
//     request body. An axios request interceptor (axios is on the AC-02 list) moves only the scheme
//     and host of an https://api.telegram.org request to it, keeping the /bot<token>/sendMessage
//     path as in production; the rails deny the real host underneath.
// The RPC URL comes in as argv <rpcUrlTemplate>, where the literal {PORT} is replaced with the RPC stand-in's port and the result is written to ETH_RPC_URL before
// any bot module loads (so the secret registry and the chain registry both see the real value).
//
// argv: <mode> <rpcUrlTemplate> <telegramStatus>
//   cli   load scripts/preflight.ts (the operator CLI, `npm run preflight`), and call its
//         runCli(), which exits 0, 1 or 2 itself;
//   boot  build the registry the way the CLI does and run src/preflight.ts preflight(), the path the
//         bot's boot runs: it logs each failure, sends one Telegram alert per failure, then exits 1.
// On exit it prints STANDINS {"rpcRequests":n,"telegramBodies":[...]} (bodies as received). Any
// setup failure prints FIXTURE_SETUP_ERROR <why> and exits 3 (AC-09).

import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import axios from 'axios';
import { initChildDb, initChildLogger } from '../../../rails/initChild.ts';

function setupError(why: string): never {
    fs.writeSync(1, `FIXTURE_SETUP_ERROR ${why}\n`);
    process.exit(3);
}

function listen(handler: http.RequestListener): Promise<http.Server> {
    const server = http.createServer(handler);
    return new Promise((resolve) =>
        server.listen(0, '127.0.0.1', () => {
            resolve(server);
        }),
    );
}

async function main(): Promise<void> {
    // .at() reads an argument as string | undefined, as it is (an index read would narrow it to string).
    const args = process.argv.slice(2);
    const mode = args.at(0);
    const template = args.at(1);
    const statusText = args.at(2);
    if (process.env.VITEST) setupError('VITEST is set: this child must run the production branches');
    if (mode !== 'cli' && mode !== 'boot') setupError(`unknown mode ${String(mode)} (cli or boot)`);
    if (typeof template !== 'string' || !template.includes('{PORT}')) setupError('the RPC URL template must contain {PORT}');
    const telegramStatus = Number(statusText);
    if (!Number.isInteger(telegramStatus) || telegramStatus < 200 || telegramStatus > 599) setupError(`bad telegram status ${String(statusText)}`);
    if (!process.env.DB_PATH) setupError('DB_PATH is not set');

    let rpcRequests = 0;
    const telegramBodies: unknown[] = [];
    const rpc = await listen((req, res) => {
        req.resume();
        req.on('end', () => {
            rpcRequests += 1;
            res.statusCode = 500;
            res.end('internal error');
        });
    });
    const telegram = await listen((req, res) => {
        let raw = '';
        req.on('data', (d) => {
            raw += String(d);
        });
        req.on('end', () => {
            try {
                telegramBodies.push(JSON.parse(raw));
            } catch {
                telegramBodies.push(raw);
            }
            res.statusCode = telegramStatus;
            res.setHeader('content-type', 'application/json');
            res.end(telegramStatus === 200 ? '{"ok":true}' : '{"ok":false}');
        });
    });
    const tgPort = (telegram.address() as AddressInfo).port;
    axios.interceptors.request.use((config) => {
        if (typeof config.url === 'string' && config.url.startsWith('https://api.telegram.org/')) {
            config.url = `http://127.0.0.1:${tgPort}/${config.url.slice('https://api.telegram.org/'.length)}`;
        }
        return config;
    });

    process.env.ETH_RPC_URL = template.split('{PORT}').join(String((rpc.address() as AddressInfo).port));
    process.on('exit', () => {
        fs.writeSync(1, `\nSTANDINS ${JSON.stringify({ rpcRequests, telegramBodies })}\n`);
    });

    if (mode === 'cli') {
        // runCli() ends the process with the CLI's own exit code.
        const { runCli } = await import('../../../../scripts/preflight.ts');
        runCli();
        return;
    }

    await initChildLogger();
    const { buildChainRegistry } = await import('../../../../src/chain/index.ts');
    const { getProvider, getWallet } = await import('../../../../src/infra/providers/index.ts');
    const { preflight } = await import('../../../../src/ops/preflight/index.ts');
    const registry = new Map();
    for (const [name, chain] of buildChainRegistry()) {
        if (!chain.enabled) continue;
        registry.set(name, {
            ...chain,
            httpProvider: getProvider(chain.name, chain.httpRpcUrl, chain.chainId),
            wallet: getWallet(chain.name, chain.httpRpcUrl, chain.chainId),
        });
    }
    await initChildDb();
    await preflight(registry as never);
    // preflight() exits 1 itself on any failure; reaching here means every check passed.
    process.exit(0);
}

main().catch((err: unknown) => setupError(`unexpected: ${String((err as { message?: unknown } | null | undefined)?.message ?? err)}`));
