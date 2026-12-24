// test/helpers/loopbackRpc.ts
// Plan 28-40 (D-10): a JSON-RPC node on 127.0.0.1 for unit tests whose code reads the chain, so the code runs on a
// real ethers JsonRpcProvider instead of a hand-built provider cast to an ethers or src type. The test answers each
// request (`answer`, which may be async) and reads the requests it received (`calls`). Loopback only: the rails allow it (AC-15).

import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { JsonRpcProvider, Network } from 'ethers';

/** One JSON-RPC request the node received. */
export interface RpcCall {
    method: string;
    params: unknown[];
}

/** The node's answer to one request: a result, or a JSON-RPC error (`data` carries revert data for eth_call). */
export type RpcReply = { result: unknown } | { error: { code: number; message: string; data?: string } };

export interface LoopbackRpc {
    readonly url: string;
    /** Every request received, in order. */
    readonly calls: RpcCall[];
    /** A real JsonRpcProvider on this node (static network, one request per HTTP call). */
    provider(chainId?: number): JsonRpcProvider;
    /** Destroy the providers made here and close the server. */
    close(): Promise<void>;
}

interface WireRequest {
    id: unknown;
    method: string;
    params?: unknown[];
}

/** Start a node that answers each request with `answer(call)`. */
export async function startLoopbackRpc(answer: (call: RpcCall) => RpcReply | Promise<RpcReply>): Promise<LoopbackRpc> {
    const calls: RpcCall[] = [];
    const providers: JsonRpcProvider[] = [];
    const reply = async (m: WireRequest): Promise<Record<string, unknown>> => {
        const call = { method: m.method, params: m.params ?? [] };
        calls.push(call);
        return { jsonrpc: '2.0', id: m.id, ...(await answer(call)) };
    };
    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', (c: Buffer) => (body += c.toString()));
        req.on('end', () => {
            const msg = JSON.parse(body) as WireRequest | WireRequest[];
            void (Array.isArray(msg) ? Promise.all(msg.map(reply)) : reply(msg)).then((out) => {
                res.setHeader('content-type', 'application/json');
                res.end(JSON.stringify(out));
            });
        });
    });
    await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', () => {
            resolve();
        });
    });
    const url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
    return {
        url,
        calls,
        provider(chainId = 1) {
            const p = new JsonRpcProvider(url, Network.from(chainId), { staticNetwork: true, batchMaxCount: 1 });
            providers.push(p);
            return p;
        },
        async close() {
            for (const p of providers) p.destroy();
            await new Promise<void>((resolve) => {
                server.close(() => {
                    resolve();
                });
            });
        },
    };
}
