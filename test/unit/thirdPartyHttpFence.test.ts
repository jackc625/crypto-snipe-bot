// test/unit/thirdPartyHttpFence.test.ts
// Phase 24 plan 24-04 Task 11 (repair route) — the fork tests' fence for the bot's own third-party
// HTTP calls (test/fork/helpers/thirdPartyHttpFence.ts), run without Hardhat or any network.
//
// The operator's first fork run counted 16 live connections from captureRehearsal,
// exitStatePersistence and realLaunchReplay to the public Unicrypt lock API (the real V2 handler's
// safety bank, src/utils/safetyProviders/unicrypt.ts, 4 attempts per buy). These cases show the fence
// refuses a non-loopback axios request before any connection, lets loopback through, and acts on the
// axios module the bot itself imports: the bot's real V2 lock gate (since plan 24-11 Task 10 it asks
// Unicrypt and GoPlus) is refused on its one attempt at each (plan 24-25 Task 5, AUD-BUY-051: one
// bounded attempt; it was 4, initial + 3 retries) and decides from the LP burned on chain (before 24-11
// the Unicrypt check's own burn-check fallback, the path every live attempt took in that run).

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as http from 'http';
import type { AddressInfo } from 'net';
import axios from 'axios';
import { ethers } from 'ethers';
import { fenceThirdPartyHttp, isLoopbackHost, THIRD_PARTY_HTTP_REFUSED } from '../fork/helpers/thirdPartyHttpFence.ts';
import { initForTest } from '../rails/initSetup.ts';
import { must } from '../helpers/must.ts';
import { startLoopbackRpc, type RpcCall, type RpcReply } from '../helpers/loopbackRpc.ts';
import type { ChainContext } from '../../src/chain/index.ts';

let server: http.Server;
let base: string;

beforeAll(async () => {
    server = http.createServer((_req, res) => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ ok: true }));
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', () => {
            resolve();
        }),
    );
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
    await new Promise<void>((resolve) =>
        server.close(() => {
            resolve();
        }),
    );
});

describe('thirdPartyHttpFence (24-04 repair: fork tests make no live third-party HTTP call)', () => {
    it('isLoopbackHost: localhost, 127/8 and ::1 only', () => {
        for (const h of ['localhost', '127.0.0.1', '127.9.8.7', '::1', '[::1]', 'LOCALHOST']) expect(isLoopbackHost(h), h).toBe(true);
        for (const h of ['api.unicrypt.network', '10.0.0.1', '128.0.0.1', '', 'localhost.example', '0.0.0.0']) expect(isLoopbackHost(h), h).toBe(false);
    });

    it('refuses a non-loopback axios request with THIRD_PARTY_HTTP_REFUSED before any connection, and records the host', async () => {
        const fence = fenceThirdPartyHttp(axios);
        try {
            await expect(axios.get('https://api.unicrypt.network/api/v2/locker/pair/0x0000000000000000000000000000000000000001?chainId=1')).rejects.toThrow(
                THIRD_PARTY_HTTP_REFUSED,
            );
            await expect(axios.get('/v1/x', { baseURL: 'https://api.gopluslabs.io/api' })).rejects.toThrow(THIRD_PARTY_HTTP_REFUSED);
            expect(fence.refused).toEqual(['api.unicrypt.network', 'api.gopluslabs.io']);
        } finally {
            fence.remove();
        }
    });

    it('lets a loopback request through, and remove() takes the fence off', async () => {
        const fence = fenceThirdPartyHttp(axios);
        const inside = await axios.get(`${base}/ping`);
        expect(inside.data).toEqual({ ok: true });
        fence.remove();
        const after = await axios.get(`${base}/ping`);
        expect(after.data).toEqual({ ok: true });
        expect(fence.refused).toEqual([]);
    });

    // Plan 24-11 Task 10 (AUD-BUY-028, OD-30, D-15): the lock gate replaced unicryptLockCheck and its
    // burn-check fallback; it asks Unicrypt and GoPlus (ETH's token-security provider) and reads the
    // burn addresses' LP balances itself, so the fork run's path is now: both providers refused on their
    // one attempt (plan 24-25, AUD-BUY-051), and the gate decides from the burned share.
    it("fences the bot's own axios: the real V2 lock gate's Unicrypt and GoPlus requests are refused on their one attempt each, and it decides from the LP burned on chain", async () => {
        const { isLiquidityLockedForChain } = await import('../../src/safety/tokenSafety.ts');
        await initForTest();
        const pairIface = new ethers.Interface(['function balanceOf(address) view returns (uint256)', 'function totalSupply() view returns (uint256)']);
        const coder = ethers.AbiCoder.defaultAbiCoder();
        const DEAD = '0x000000000000000000000000000000000000dead';
        const balanceOf = must(pairIface.getFunction('balanceOf'), 'the balanceOf fragment').selector;
        const totalSupply = must(pairIface.getFunction('totalSupply'), 'the totalSupply fragment').selector;
        // The pair's reads, answered by a loopback JSON-RPC node: 95 % of the LP supply sits at the dead address.
        const answer = (m: RpcCall): RpcReply => {
            if (m.method !== 'eth_call') return { error: { code: -32601, message: `unexpected method ${m.method}` } };
            const data = must((m.params[0] as { data?: string } | undefined)?.data, 'the eth_call data');
            const sel = data.slice(0, 10);
            if (sel === balanceOf) {
                const [who] = pairIface.decodeFunctionData('balanceOf', data);
                return { result: coder.encode(['uint256'], [String(who).toLowerCase() === DEAD ? 950n : 0n]) };
            }
            if (sel === totalSupply) return { result: coder.encode(['uint256'], [1000n]) };
            return { error: { code: 3, message: `unexpected call ${sel}` } };
        };
        const rpc = await startLoopbackRpc(answer);
        // The real eth chain context (plan 28-40, D-10: no hand-built context cast to ChainContext), built as boot builds
        // it with its HTTP RPC on the loopback node, and the lock and token-security providers the fork run used.
        const reg = await import('../../src/chain/index.ts');
        const config = must(reg.buildChainRegistry().get('eth'), 'the eth chain config');
        const real = reg.createChainContext({ ...config, httpRpcUrl: rpc.url, wsRpcUrl: null });
        const ctx: ChainContext = {
            ...real,
            chain: { ...real.chain, safetyApis: { ...real.chain.safetyApis, liquidityLock: 'unicrypt', tokenSecurity: 'goplus', honeypot: 'honeypot.is' } },
        };
        const fence = fenceThirdPartyHttp(axios);
        try {
            const locked = await isLiquidityLockedForChain(ctx, '0x1111111111111111111111111111111111111111', '0x77A838d43Aa717b5C0eEd82E3A3078560e9429b3');
            expect([...fence.refused].sort()).toEqual(['api.gopluslabs.io', 'api.unicrypt.network']);
            expect(locked).toBe(true);
        } finally {
            fence.remove();
            await rpc.close();
        }
    });
});
