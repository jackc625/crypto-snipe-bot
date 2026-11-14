// test/unit/forkCapture.test.ts
// Phase 24 plan 24-04 Task 3 — the pure parts of scripts/fork-capture.ts (no network: the logs are
// built with ethers' Interface.encodeEventLog in the shape a real receipt carries).

import { describe, it, expect } from 'vitest';
import * as http from 'http';
import type { AddressInfo } from 'net';
import { ethers } from 'ethers';
import {
    assertReadMethod,
    captureMain,
    classifyV3Removal,
    decodeV3RemovalLogs,
    decodeV2BurnTo,
    parseCandidates,
    resolveV2TokenSide,
    ETH_V3_LOCKERS,
    V3_POOL_EVENTS,
    V3_NPM_EVENTS,
    V2_PAIR_EVENTS,
    V3_NPM,
    WETH,
    type LogLike,
} from '../../scripts/fork-capture';
import { HARDCODED_V3_ALLOWLIST } from '../../src/chainRegistry';

const POOL = ethers.getAddress('0x1111111111111111111111111111111111111111');
const PAIR = ethers.getAddress('0x2222222222222222222222222222222222222222');
const TOKEN = ethers.getAddress('0x3333333333333333333333333333333333333333');
const RUGGER = ethers.getAddress('0x4444444444444444444444444444444444444444');
const LOCKER = ETH_V3_LOCKERS[0];

function log(iface: ethers.Interface, name: string, address: string, args: unknown[]): LogLike {
    const ev = iface.getEvent(name)!;
    const { data, topics } = iface.encodeEventLog(ev, args);
    return { address, data, topics };
}

/** A real-shaped NPM removal: DecreaseLiquidity + pool Burn (owner = NPM) + pool Collect + NPM Collect. */
function removal(amount: bigint, recipient: string): LogLike[] {
    return [
        log(V3_NPM_EVENTS, 'DecreaseLiquidity', V3_NPM, [7n, amount, 10n, 20n]),
        log(V3_POOL_EVENTS, 'Burn', POOL, [V3_NPM, -600, 600, amount, 10n, 20n]),
        log(V3_POOL_EVENTS, 'Collect', POOL, [V3_NPM, recipient, -600, 600, 10n, 20n]),
        log(V3_NPM_EVENTS, 'Collect', V3_NPM, [7n, recipient, 10n, 20n]),
    ];
}

describe('fork-capture classifier and resolvers', () => {
    it('a removal of >= 90 % of in-range liquidity to a non-locker classifies as a rug', () => {
        const r = decodeV3RemovalLogs(removal(950n, RUGGER));
        expect(r.burns).toHaveLength(1);
        expect(r.npmDecreases).toHaveLength(1);
        const c = classifyV3Removal({ pool: POOL, removal: r, liquidityBefore: 1000n, tickBefore: 0, positionOwners: [RUGGER], lockers: ETH_V3_LOCKERS });
        expect(c.removedBps).toBe(9500);
        expect(c.recipients).toEqual([RUGGER]);
        expect(c.isRug).toBe(true);
    });

    it('a removal whose position a V3 locker owns, or whose tokens a locker receives, is not a rug', () => {
        const owned = classifyV3Removal({ pool: POOL, removal: decodeV3RemovalLogs(removal(1000n, RUGGER)), liquidityBefore: 1000n, tickBefore: 0, positionOwners: [LOCKER], lockers: ETH_V3_LOCKERS });
        expect(owned.lockerInvolved).toBe(true);
        expect(owned.isRug).toBe(false);
        const received = classifyV3Removal({ pool: POOL, removal: decodeV3RemovalLogs(removal(1000n, LOCKER)), liquidityBefore: 1000n, tickBefore: 0, positionOwners: [RUGGER], lockers: ETH_V3_LOCKERS });
        expect(received.isRug).toBe(false);
    });

    it('a 40 % removal is not a rug', () => {
        const c = classifyV3Removal({ pool: POOL, removal: decodeV3RemovalLogs(removal(400n, RUGGER)), liquidityBefore: 1000n, tickBefore: 0, positionOwners: [RUGGER], lockers: ETH_V3_LOCKERS });
        expect(c.removedBps).toBe(4000);
        expect(c.isRug).toBe(false);
    });

    it('the read-only allowlist refuses eth_sendRawTransaction (and any non-read method) before sending', () => {
        expect(() => assertReadMethod('eth_sendRawTransaction')).toThrow(/refuses JSON-RPC method eth_sendRawTransaction/);
        expect(() => assertReadMethod('eth_sendTransaction')).toThrow(/read-only/);
        expect(() => assertReadMethod('hardhat_reset')).toThrow(/read-only/);
        for (const m of ['eth_getLogs', 'eth_call', 'eth_getCode', 'eth_getTransactionReceipt']) expect(() => assertReadMethod(m)).not.toThrow();
    });

    it('a candidates file missing v3RugTxs fails naming the field', () => {
        const good = { v2Fixtures: ['test/fork/fixtures/rugs/eth-v2-horse.json'], v3RugTxs: [], taxedTokens: [], scanWindow: { from: 1, to: 2 } };
        expect(() => parseCandidates(good)).not.toThrow();
        const { v3RugTxs: _drop, ...missing } = good;
        expect(() => parseCandidates(missing)).toThrow(/capture-candidates: v3RugTxs is missing/);
    });

    it('the V2 fixture resolver takes the non-WETH side of the pair and decodes the Burn destination', () => {
        expect(resolveV2TokenSide(WETH, TOKEN)).toBe(TOKEN);
        expect(resolveV2TokenSide(TOKEN, WETH.toLowerCase())).toBe(TOKEN);
        const burn = log(V2_PAIR_EVENTS, 'Burn', PAIR, [RUGGER, 1n, 2n, RUGGER]);
        expect(decodeV2BurnTo([burn], PAIR)).toBe(RUGGER);
        expect(() => decodeV2BurnTo([burn], POOL)).toThrow(/no V2 Burn/);
    });

    it('the V2 fixture resolver refuses a pair with WETH on both sides or on neither', () => {
        expect(() => resolveV2TokenSide(WETH, WETH)).toThrow(/WETH on both sides/);
        expect(() => resolveV2TokenSide(TOKEN, RUGGER)).toThrow(/no WETH side/);
    });

    it('the script lockers equal src/chainRegistry.ts HARDCODED_V3_ALLOWLIST.eth', () => {
        expect([...ETH_V3_LOCKERS].map((a) => a.toLowerCase()).sort()).toEqual(HARDCODED_V3_ALLOWLIST.eth.map((e) => e.address.toLowerCase()).sort());
    });

    it('a provider error that echoes the URL reaches the operator only redacted (loopback 401 server)', { timeout: 30_000 }, async () => {
        // A loopback server that answers every request 401 and echoes the request path, the way a
        // provider names a bad key. The sentinel URL holds no real key.
        const server = http.createServer((req, res) => {
            res.writeHead(401, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: `invalid api key in ${req.url}` }));
        });
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
        try {
            const port = (server.address() as AddressInfo).port;
            const url = `http://user:SENTINELPASS@127.0.0.1:${port}/v2/SENTINELKEY0123456789?apikey=SENTINELQ`;
            const lines: string[] = [];
            const code = await captureMain(['v3-rug', '--tx', '0x' + '00'.repeat(32)], { ETH_FORK_RPC_URL: url }, (l) => lines.push(l));
            expect(code).toBe(1);
            expect(lines).toHaveLength(1);
            expect(lines[0]).toMatch(/^fork-capture: .*401/);
            expect(lines[0]).not.toContain('SENTINEL');
        } finally {
            await new Promise<void>((resolve) => server.close(() => resolve()));
        }
    });
});
