// test/unit/forkKit.test.ts
// Phase 24 plan 24-04 Task 11 (repair route) — unit cases for the shared fork-check helpers in
// test/fork/phase24/forkKit.ts that the operator's first fork run showed broken, run without
// Hardhat or an archive URL.
//
// impersonate(): the first real run (2026-11-15) failed all five phase24 cases that send from an
// impersonated account with "Error: invalid account" at JsonRpcProvider.getSigner: ethers 6.16
// getSigner(address) looks the address up in eth_accounts, and Hardhat's eth_accounts lists only
// its configured accounts. The fake node below answers JSON-RPC the way Hardhat does for these
// methods (eth_accounts holds only Hardhat account #0; impersonation and setBalance succeed;
// eth_sendTransaction returns a hash) on a loopback port, so the case shows the ethers side of the
// defect and that the repaired helper sends from the impersonated address.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as http from 'http';
import { AddressInfo } from 'net';
import { ethers } from 'ethers';
import { impersonate } from '../fork/phase24/forkKit';

const HARDHAT_ACCOUNT_0 = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const IMPERSONATED = ethers.getAddress('0x00000000000000000000000000000000000b0b08');
const TX_HASH = '0x' + '11'.repeat(32);

interface RpcCall {
    method: string;
    params: unknown[];
}

let server: http.Server;
let url: string;
const calls: RpcCall[] = [];

function answer(c: RpcCall): unknown {
    switch (c.method) {
        case 'eth_chainId':
            return '0x7a69';
        case 'net_version':
            return '31337';
        case 'eth_blockNumber':
            return '0x1';
        case 'eth_accounts':
            return [HARDHAT_ACCOUNT_0.toLowerCase()];
        case 'hardhat_impersonateAccount':
        case 'hardhat_setBalance':
        case 'hardhat_stopImpersonatingAccount':
            return true;
        case 'eth_sendTransaction':
            return TX_HASH;
        default:
            throw new Error(`fake node: unexpected method ${c.method}`);
    }
}

beforeAll(async () => {
    server = http.createServer((req, res) => {
        let body = '';
        req.on('data', (d) => (body += d));
        req.on('end', () => {
            const parsed = JSON.parse(body) as { id: number; method: string; params: unknown[] } | { id: number; method: string; params: unknown[] }[];
            const one = (r: { id: number; method: string; params: unknown[] }) => {
                calls.push({ method: r.method, params: r.params });
                try {
                    return { jsonrpc: '2.0', id: r.id, result: answer(r) };
                } catch (e) {
                    return { jsonrpc: '2.0', id: r.id, error: { code: -32601, message: (e as Error).message } };
                }
            };
            const out = Array.isArray(parsed) ? parsed.map(one) : one(parsed);
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify(out));
        });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
});

function freshProvider(): ethers.JsonRpcProvider {
    calls.length = 0;
    return new ethers.JsonRpcProvider(url, ethers.Network.from(31337), { staticNetwork: true, cacheTimeout: -1, batchMaxCount: 1 });
}

describe('forkKit impersonate (24-04 repair: ethers getSigner refuses an impersonated account)', () => {
    it('control: ethers getSigner(address) throws "invalid account" when eth_accounts does not list the address (the run 1 failure)', async () => {
        const provider = freshProvider();
        try {
            await expect(provider.getSigner(IMPERSONATED)).rejects.toThrow('invalid account');
        } finally {
            provider.destroy();
        }
    });

    it('impersonate() returns a signer for the impersonated address and sends eth_sendTransaction from it', async () => {
        const provider = freshProvider();
        try {
            const signer = await impersonate(provider, IMPERSONATED.toLowerCase());
            expect(await signer.getAddress()).toBe(IMPERSONATED);
            const hash = await signer.sendUncheckedTransaction({ to: HARDHAT_ACCOUNT_0, data: '0x', value: 0n, gasLimit: 21_000n });
            expect(hash).toBe(TX_HASH);
            const methods = calls.map((c) => c.method);
            expect(methods.indexOf('hardhat_impersonateAccount')).toBeGreaterThanOrEqual(0);
            expect(methods.indexOf('hardhat_impersonateAccount')).toBeLessThan(methods.indexOf('eth_sendTransaction'));
            expect(methods).not.toContain('eth_accounts');
            const sent = calls.find((c) => c.method === 'eth_sendTransaction');
            expect(ethers.getAddress(String((sent!.params[0] as { from: string }).from))).toBe(IMPERSONATED);
        } finally {
            provider.destroy();
        }
    });
});
