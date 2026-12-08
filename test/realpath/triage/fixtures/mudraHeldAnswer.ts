// test/realpath/triage/fixtures/mudraHeldAnswer.ts
// Phase 24 plan 24-25 Task 5 (AUD-BUY-051, 24-REVIEW.md WR-07): the child process for AUD-BUY-051.test.ts.
// Started only through spawnRailedChild (the sentinel env, the rails preload, loopback-only network)
// with RPC_TIMEOUT_MS in envOverrides, and the working directory in a throwaway temp folder.
//
// Nothing reaches Mudra: a loopback HTTP server stands in for api.mudra.website. It accepts every
// request, counts it and never answers (the connection stays open, no byte is sent), as a stalled API
// does. A real axios request interceptor (axios is on the AC-02 list: the safety APIs) moves only the
// scheme and host of an https://api.mudra.website request to that server, keeping the path and the
// query, so the adapter's request is the production one. The rails deny the real host underneath.
//
// The child then runs the real src/utils/safetyProviders/mudra.ts mudraLocks, the Mudra member of
// the V2 lock gate's Promise.all (src/utils/tokenSafety.ts isLiquidityLockedForChain, itself a member
// of the V2 safety bank's Promise.all), so the bank cannot finish before it settles. The context is
// the two fields mudraLocks reads: log (the real logger).
//
// It waits at most 2 x RPC_TIMEOUT_MS of wall-clock time for mudraLocks to settle, then prints
// MUDRA_DONE {"boundMs":n,"settled":bool,"elapsedMs":n|null,"records":[...]|null,"requests":n} and exits 0
// (process.exit abandons any request or retry timer still pending). Any setup failure prints
// FIXTURE_SETUP_ERROR <why> and exits 3 (AC-09: never read as a measured result).

import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import axios from 'axios';

function setupError(why: string): never {
    fs.writeSync(1, `FIXTURE_SETUP_ERROR ${why}\n`);
    process.exit(3);
}

const MUDRA_ORIGIN = 'https://api.mudra.website/';
const TOKEN = '0x00000000000000000000000000000000000a0051';
const PAIR = '0x00000000000000000000000000000000000b0051';

async function main(): Promise<void> {
    const rpcTimeoutMs = Number(process.env.RPC_TIMEOUT_MS);
    if (!Number.isInteger(rpcTimeoutMs) || rpcTimeoutMs <= 0) setupError(`RPC_TIMEOUT_MS must be set, got ${JSON.stringify(process.env.RPC_TIMEOUT_MS)}`);
    const boundMs = 2 * rpcTimeoutMs;

    let requests = 0;
    const server = http.createServer(() => {
        // Held open: the request is counted and never answered.
        requests += 1;
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;

    axios.interceptors.request.use((config) => {
        if (typeof config.url === 'string' && config.url.startsWith(MUDRA_ORIGIN)) {
            config.url = `http://127.0.0.1:${port}/${config.url.slice(MUDRA_ORIGIN.length)}`;
        }
        return config;
    });

    let mudra: typeof import('../../../../src/utils/safetyProviders/mudra');
    let logger: typeof import('../../../../src/utils/logger').logger;
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        mudra = require('../../../../src/utils/safetyProviders/mudra') as typeof import('../../../../src/utils/safetyProviders/mudra');
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        logger = (require('../../../../src/utils/logger') as typeof import('../../../../src/utils/logger')).logger;
    } catch (err) {
        setupError(`import failed: ${String((err as Error)?.message ?? err)}`);
    }

    const ctx = { chain: { chainId: 56 }, log: logger.child({ chain: 'eth' }) } as never;
    const started = Date.now();
    let elapsedMs: number | null = null;
    let records: unknown = null;
    const run = mudra.mudraLocks(ctx, PAIR).then((r) => {
        elapsedMs = Date.now() - started;
        records = r;
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([run, new Promise<void>((resolve) => (timer = setTimeout(resolve, boundMs)))]);
    clearTimeout(timer);
    if (requests === 0) setupError('the Mudra request never reached the stand-in server');
    process.stdout.write(`MUDRA_DONE ${JSON.stringify({ boundMs, settled: elapsedMs !== null, elapsedMs, records, requests })}\n`);
    process.exit(0);
}

main().catch((err) => setupError(`unexpected: ${String((err as Error)?.message ?? err)}`));
