// test/fork/phase24/forkCaptureRelay.ts
// Phase 24 plan 24-16 Task 7 — forkCaptureRelay: the test-only relay hop of the post-fix production sell
// replay (test/fork/phase24/production-sell-replay.fork.test.ts). Not a test file.
//
// The bot's Flashbots strategy (src/utils/mevStrategies/flashbots.ts) is built by src/utils/txManager.ts
// createMevStrategy from ctx.chain.mevStrategy and talks to the relay at ctx.chain.mevConfig.relayUrl.
// The replay points that URL at this loopback JSON-RPC server, so the production builders, floors, leg
// ceilings, signing, simulate-before-submit and reconciliation all run as in production and only the
// relay is replaced (D-EVIDENCE-BAR). It answers the three relay methods the strategy calls:
//   eth_callBundle  simulates each signed transaction with eth_call on the node at 'latest' and reports
//                   a revert as a relay does (a result entry with `error` and `revert`), so the library's
//                   firstRevert is set and the strategy sends nothing, as on mainnet;
//   eth_sendBundle  forwards each signed transaction, byte for byte, to the node with
//                   eth_sendRawTransaction, once per transaction and node state (the strategy's library
//                   send and its multi-block fanout carry the same bytes; the repeats are not forwarded
//                   again while the node holds the forwarded transaction's nonce as used);
//   flashbots_getBundleStatsV2  answers a JSON-RPC error (telemetry only; the strategy ignores it).
// withholdNext(n) (plan 24-27 Task 7) makes the relay accept the next n distinct transactions eth_sendBundle
// receives without ever forwarding them (every repeat of the same bytes too), as a relay whose builders did not
// include a bundle: the strategy sees no receipt and escalates, so the replay can drive a later private attempt
// and a missed escalation through the production code.
// Once per node state (AUD-TESTI-038, plan 24-27): the replay replaces the node's state between cases (pinFork,
// hardhat_reset) and between exits (evm_revert), and an approval has no deadline, so a later case signs bytes an
// earlier case already forwarded. A forwarded transaction whose nonce the node used is known; when the node's
// next nonce for its sender is back at or below that nonce, the state it was forwarded into is gone, and the
// relay starts a fresh record for the bytes and forwards them again, as a relay would offer them to a chain
// that never saw them. A forward the node refused (its nonce never used) is not retried. A withheld
// transaction stays withheld.
// Any other method answers a JSON-RPC error. Every request is logged (method, transaction hashes,
// target block, whether it carried the X-Flashbots-Signature header), and every transaction keeps its
// simulations and its forward result, for the replay's records. It records no URL, no raw bytes and no
// key (revert reasons pass through forkKit's safeReason).
//
// Offline unit: test/unit/forkCaptureRelay.test.ts drives the real @flashbots/ethers-provider-bundle
// library against it with a stub node (no fork, no network beyond loopback).

import * as http from 'http';
import { ethers } from 'ethers';
import { safeReason } from './forkKit.ts';

/** The node calls the relay makes (the local Hardhat node's JsonRpcProvider satisfies it). */
export interface CaptureNode {
    send(method: string, params: unknown[]): Promise<unknown>;
    getBlockNumber(): Promise<number>;
}

export interface RelayEvent {
    seq: number;
    method: string;
    txHashes: string[];
    targetBlock: string | null;
    signedRequest: boolean;
}

export interface RelayTx {
    hash: string;
    raw: string;
    firstSeq: number;
    simulations: { reverted: boolean; reason: string | null }[];
    /** nonceUsed: after the forward, the node's next nonce for the sender had passed this transaction's nonce. */
    forwarded: { seq: number; error: string | null; nonceUsed: boolean } | null;
    /** True when eth_sendBundle accepted it under withholdNext and never forwarded it. */
    withheld: boolean;
}

export class ForkCaptureRelay {
    private readonly node: CaptureNode;
    readonly events: RelayEvent[] = [];
    readonly txs = new Map<string, RelayTx>();
    url = '';
    private seq = 0;
    private withholdLeft = 0;
    private server: http.Server | null = null;

    constructor(node: CaptureNode) {
        this.node = node;
    }

    async start(): Promise<void> {
        const server = http.createServer((req, res) => {
            const chunks: Buffer[] = [];
            req.on('data', (c: Buffer) => chunks.push(c));
            req.on('end', () => {
                void this.respond(req, Buffer.concat(chunks).toString('utf8'), res);
            });
        });
        this.server = server;
        await new Promise<void>((resolve, reject) => {
            server.once('error', reject);
            server.listen(0, '127.0.0.1', () => {
                resolve();
            });
        });
        const addr = server.address();
        if (addr === null || typeof addr === 'string') throw new Error('forkCaptureRelay: no loopback port');
        this.url = `http://127.0.0.1:${addr.port}`;
    }

    async stop(): Promise<void> {
        const server = this.server;
        if (!server) return;
        this.server = null;
        server.closeAllConnections();
        await new Promise<void>((resolve) => {
            server.close(() => {
                resolve();
            });
        });
    }

    /** The sequence number of the latest relay event (a mark to read later events from). */
    mark(): number {
        return this.seq;
    }

    eventsSince(mark: number): RelayEvent[] {
        return this.events.filter((e) => e.seq > mark);
    }

    /**
     * Accept the next `n` distinct transactions eth_sendBundle receives without forwarding them (0 ends it).
     * A transaction already forwarded or withheld is not counted again.
     */
    withholdNext(n: number): void {
        if (!Number.isInteger(n) || n < 0) throw new Error(`forkCaptureRelay.withholdNext: ${n} is not a whole number of transactions`);
        this.withholdLeft = n;
    }

    /** How many of the transactions withholdNext asked for are still to be withheld. */
    withholdRemaining(): number {
        return this.withholdLeft;
    }

    /** Transactions the relay first saw after `mark`, in arrival order. */
    txsSince(mark: number): RelayTx[] {
        return [...this.txs.values()].filter((t) => t.firstSeq > mark).sort((a, b) => a.firstSeq - b.firstSeq);
    }

    /**
     * The record of these bytes in the node's current state: the known one, or a fresh one when the bytes are new
     * or were forwarded into a state the node no longer holds (AUD-TESTI-038).
     */
    private async txRecord(raw: string): Promise<RelayTx> {
        const hash = ethers.keccak256(raw);
        const known = this.txs.get(hash);
        if (known && !(known.forwarded?.nonceUsed === true && (await this.nonceOpen(raw)))) return known;
        const rec: RelayTx = { hash, raw, firstSeq: this.seq, simulations: [], forwarded: null, withheld: false };
        this.txs.set(hash, rec);
        return rec;
    }

    /** True when the node's next nonce for the sender is at or below this transaction's nonce (it is not on the node's chain). */
    private async nonceOpen(raw: string): Promise<boolean> {
        const tx = ethers.Transaction.from(raw);
        if (tx.from === null) throw new Error('forkCaptureRelay: an unsigned transaction has no sender');
        const next = BigInt((await this.node.send('eth_getTransactionCount', [tx.from, 'pending'])) as string);
        return next <= BigInt(tx.nonce);
    }

    private async respond(req: http.IncomingMessage, body: string, res: http.ServerResponse): Promise<void> {
        let id: unknown = null;
        let out: Record<string, unknown>;
        try {
            const msg = JSON.parse(body) as { id?: unknown; method?: unknown; params?: unknown };
            id = msg.id ?? null;
            out = await this.handle(String(msg.method), Array.isArray(msg.params) ? msg.params : [], typeof req.headers['x-flashbots-signature'] === 'string');
        } catch (err) {
            out = { error: { code: -32603, message: `forkCaptureRelay: ${safeReason(err)}` } };
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id, ...out }));
    }

    private async handle(method: string, params: unknown[], signedRequest: boolean): Promise<Record<string, unknown>> {
        const p = (params[0] ?? {}) as { txs?: unknown; blockNumber?: unknown };
        const raws = Array.isArray(p.txs) ? p.txs.filter((t): t is string => typeof t === 'string') : [];
        this.seq += 1;
        const event: RelayEvent = {
            seq: this.seq,
            method,
            txHashes: raws.map((r) => ethers.keccak256(r)),
            targetBlock: typeof p.blockNumber === 'string' ? p.blockNumber : null,
            signedRequest,
        };
        this.events.push(event);
        const bundleHash = raws.length > 0 ? ethers.keccak256(ethers.concat(event.txHashes)) : ethers.ZeroHash;
        switch (method) {
            case 'eth_callBundle': {
                const results: Record<string, unknown>[] = [];
                for (const raw of raws) {
                    const rec = await this.txRecord(raw);
                    const tx = ethers.Transaction.from(raw);
                    const call = { from: tx.from, to: tx.to, data: tx.data, value: ethers.toQuantity(tx.value), gas: ethers.toQuantity(tx.gasLimit) };
                    try {
                        const value = (await this.node.send('eth_call', [call, 'latest'])) as string;
                        rec.simulations.push({ reverted: false, reason: null });
                        results.push({ txHash: rec.hash, gasUsed: 0, value, fromAddress: tx.from, toAddress: tx.to });
                    } catch (err) {
                        const reason = safeReason(err);
                        rec.simulations.push({ reverted: true, reason });
                        results.push({ txHash: rec.hash, gasUsed: 0, error: 'execution reverted', revert: reason, fromAddress: tx.from, toAddress: tx.to });
                    }
                }
                const head = await this.node.getBlockNumber();
                return {
                    result: {
                        bundleGasPrice: '0',
                        bundleHash,
                        coinbaseDiff: '0',
                        ethSentToCoinbase: '0',
                        gasFees: '0',
                        results,
                        stateBlockNumber: head,
                        totalGasUsed: 0,
                    },
                };
            }
            case 'eth_sendBundle': {
                for (const raw of raws) {
                    const rec = await this.txRecord(raw);
                    if (rec.forwarded || rec.withheld) continue;
                    if (this.withholdLeft > 0) {
                        // Accepted, never forwarded: no block includes it (withholdNext).
                        this.withholdLeft -= 1;
                        rec.withheld = true;
                        continue;
                    }
                    // The production-signed bytes, unchanged, to the node (the relay hop).
                    const seq = this.seq;
                    let error: string | null = null;
                    try {
                        await this.node.send('eth_sendRawTransaction', [raw]);
                    } catch (err) {
                        // Hardhat mines a reverting transaction and still answers an error: the strategy
                        // decides from the receipt, as it does on mainnet.
                        error = safeReason(err);
                    }
                    rec.forwarded = { seq, error, nonceUsed: !(await this.nonceOpen(raw)) };
                }
                return { result: { bundleHash } };
            }
            case 'flashbots_getBundleStatsV2':
                return { error: { code: -32601, message: 'the fork capture relay does not serve bundle stats' } };
            default:
                return { error: { code: -32601, message: `the fork capture relay does not serve ${method}` } };
        }
    }
}
