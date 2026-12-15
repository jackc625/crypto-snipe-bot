// test/realpath/harnessHttpFault.test.ts
// Phase 24 plan 24-31 Task 10 (AUD-DB-042, 24-REVIEW.md CR-20): HARNESS-SELFTEST cases for the additive `http`
// option of FakeNode.failNext (test/realpath/harness/chain.ts FaultOptions). In an RPC outage the gateway in front of
// the node answers with a whole HTTP error response (a 502 with its HTML page) instead of a JSON-RPC error, and ethers
// throws its own SERVER_ERROR, whose message carries the request URL and the whole response body. The option lets a
// test make the node answer exactly that, so the bot's real handling of such an error can be seen.
//
// What these cases hold the fake to: a fault armed with `http` answers the call it takes with that status and body
// (ethers' SERVER_ERROR with the status and body in its info), and the next call passes; inside a JSON-RPC batch the
// fault's HTTP response answers the whole batch (every call in it rejects with that SERVER_ERROR); `http` together
// with `error`, or an invalid status, is refused at arming time.
//
// Driven through a real ethers JsonRpcProvider on the harness seam under the fixed clock; the setup.ts afterEach
// stray and fault checks apply.

import { describe, expect, it, vi } from 'vitest';
import { JsonRpcProvider, Network } from 'ethers';
import { FakeNode, harnessState, installSeams, labelAddress } from './harness/chain.ts';
import { stepUntil, useFixedClock } from './harness/world.ts';

const RPC = 'http://127.0.0.1:18545/harness-http-fault';
const WALLET = labelAddress('harness-http-fault.wallet');
const PAGE = '<html><body><h1>502 Bad Gateway</h1></body></html>';

function bareNode(opts: { batch: boolean }): { node: FakeNode; provider: JsonRpcProvider } {
    const st = harnessState();
    const installedClock = !vi.isFakeTimers();
    useFixedClock();
    installSeams();
    const node = new FakeNode({ chainId: 1 });
    node.serve({ rpc: [RPC] });
    st.node = node;
    st.nodes.push(node);
    // cacheTimeout -1: ethers otherwise answers a repeated identical call from its 250 ms cache.
    const provider = new JsonRpcProvider(RPC, 1, { staticNetwork: Network.from(1), cacheTimeout: -1, ...(opts.batch ? {} : { batchMaxCount: 1 }) });
    st.disposers.push(async () => {
        node.releaseAll();
        for (let i = 0; i < 50; i++) await Promise.resolve();
        provider.destroy();
        if (st.node === node) st.node = null;
        if (installedClock && vi.isFakeTimers()) vi.useRealTimers();
    });
    return { node, provider };
}

interface ServerError {
    code?: string;
    info?: { requestUrl?: string; responseStatus?: string; responseBody?: string };
}

async function rejection(p: Promise<unknown>): Promise<ServerError> {
    try {
        await stepUntil(p);
    } catch (e) {
        return e as ServerError;
    }
    throw new Error('expected a rejection');
}

describe('HARNESS-SELFTEST failNext http answers (plan 24-31)', () => {
    it('HARNESS-SELFTEST http-fault: a single call gets the HTTP error response, ethers throws SERVER_ERROR with its status and body, and the next call passes', async () => {
        const { node, provider } = bareNode({ batch: false });
        const fault = node.failNext('eth_blockNumber', { http: { status: 502, body: PAGE, headers: { 'content-type': 'text/html' } } });
        const err = await rejection(provider.getBlockNumber());
        expect(err.code).toBe('SERVER_ERROR');
        expect(err.info?.responseStatus).toBe('502 Bad Gateway');
        expect(err.info?.responseBody).toBe(PAGE);
        expect(err.info?.requestUrl).toBe(RPC);
        expect(fault.fired).toBe(1);
        // The call reached the node (logged), and the next one is answered.
        expect(node.callLog.filter((c) => c.method === 'eth_blockNumber')).toHaveLength(1);
        expect(await stepUntil(provider.getBlockNumber())).toBe(node.head);
    });

    it('HARNESS-SELFTEST http-fault-batch: a fault taking one call of a JSON-RPC batch answers the whole batch with its HTTP response', async () => {
        const { node, provider } = bareNode({ batch: true });
        const fault = node.failNext('eth_getBalance', { to: WALLET, http: { status: 502, body: PAGE } });
        const both = Promise.allSettled([provider.getBalance(WALLET), provider.getBlockNumber()]);
        const settled = await stepUntil(both);
        expect(settled.map((s) => s.status)).toEqual(['rejected', 'rejected']);
        for (const s of settled) {
            const e = (s as PromiseRejectedResult).reason as ServerError;
            expect(e.code).toBe('SERVER_ERROR');
            expect(e.info?.responseStatus).toBe('502 Bad Gateway');
        }
        expect(fault.fired).toBe(1);
        // Both calls of the batch reached the node.
        expect(
            node.callLog
                .map((c) => c.method)
                .filter((m) => m === 'eth_getBalance' || m === 'eth_blockNumber')
                .sort(),
        ).toEqual(['eth_blockNumber', 'eth_getBalance']);
    });

    it('HARNESS-SELFTEST http-fault-arming: http with a JSON-RPC error, or an invalid status, is refused when armed', () => {
        const { node } = bareNode({ batch: false });
        expect(() => node.failNext('eth_blockNumber', { http: { status: 502, body: PAGE }, error: { code: -32000, message: 'x' } })).toThrow(/not both/);
        expect(() => node.failNext('eth_blockNumber', { http: { status: 99, body: PAGE } })).toThrow(/status must be an integer from 200 to 599/);
        expect(node.faults).toHaveLength(0);
    });
});
