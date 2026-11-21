// test/realpath/triage/AUD-TESTI-038.test.ts
// Phase 24 plan 24-27 Task 7 (slice 8): AUD-TESTI-038 (S4, test hygiene; re-surfaced because it failed
// the operator's 24-27 fork run 1).
//
// The finding: the fork replay's capture relay (test/fork/phase24/forkCaptureRelay.ts) forwards a given
// signed transaction to the Hardhat node at most once for the relay's whole life. The replay replaces the
// node's state between cases (pinFork) and between exits (evm_revert), so a production send whose bytes
// repeat an earlier forwarded one is never delivered to the new state. In 24-16 that cost POSTFIX-APPROVAL
// one attempt. In the 24-27 run 1, GAPFIX-LADYS-withheld's approve-at-buy forwarded the very bytes
// POSTFIX-APPROVAL's second attempt signs (tx 0xc658fe9f..., 22 gwei / 2 gwei, the hash 24-FORK-POSTFIX.json
// records for POSTFIX-APPROVAL), so neither of POSTFIX-APPROVAL's two attempts reached the node and the
// approval failed "MEV bundle not included after 2 attempt(s)".
//
// How: the real ForkCaptureRelay over loopback, with a stub node in place of the Hardhat node that keeps
// each sender's next nonce and can have its state replaced (as hardhat_reset to the same block does).
// The same signed approval is sent in one node state (the library send plus a fanout repeat), the node's
// state is replaced, and the same bytes are sent again in the new state (send plus fanout repeat).
//   Correct:  the bytes reach the node once per node state (2 forwards; a fanout repeat inside a state is
//             still not forwarded), and the new state's record lists the transaction.
//   Observed: 1 forward; after the state is replaced the bytes are never delivered, and the new state's
//             record lists nothing.
//
// Nothing here touches the network beyond loopback, data/ or any file. Only the harness mocks are in use
// (harness/setup.ts); nothing here mocks anything.

import { afterEach, beforeEach, describe, it } from 'vitest';
import { ethers } from 'ethers';
import { ForkCaptureRelay, type CaptureNode } from '../../fork/phase24/forkCaptureRelay';
import { knownBug } from '../harness/knownBug';

const CHAIN_ID = 31337n;

/** A node that keeps each sender's next nonce; replaceState() puts it back to the pinned block's state. */
class StateNode implements CaptureNode {
    readonly sent: string[] = [];
    private nonces = new Map<string, number>();
    head = 100;

    async send(method: string, params: unknown[]): Promise<unknown> {
        if (method === 'eth_call') return '0x';
        if (method === 'eth_getTransactionCount') return ethers.toQuantity(this.nonces.get(String(params[0]).toLowerCase()) ?? 0);
        if (method === 'eth_sendRawTransaction') {
            const raw = params[0] as string;
            const tx = ethers.Transaction.from(raw);
            const from = String(tx.from).toLowerCase();
            const next = this.nonces.get(from) ?? 0;
            if (tx.nonce !== next) throw Object.assign(new Error('could not coalesce error'), { error: { code: -32000, message: `Nonce too low. Expected nonce to be ${next} but got ${tx.nonce}.` } });
            this.nonces.set(from, next + 1);
            this.sent.push(raw);
            this.head += 1;
            return ethers.keccak256(raw);
        }
        throw new Error(`StateNode: unexpected ${method}`);
    }

    async getBlockNumber(): Promise<number> {
        return this.head;
    }

    /** hardhat_reset to the same block (or evm_revert): every transaction since is gone. */
    replaceState(): void {
        this.nonces = new Map();
        this.head = 100;
    }
}

let node: StateNode;
let relay: ForkCaptureRelay;

async function post(method: string, raw: string, targetBlock: number): Promise<void> {
    const req = new ethers.FetchRequest(relay.url);
    req.setHeader('Content-Type', 'application/json');
    req.body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [{ txs: [raw], blockNumber: ethers.toQuantity(targetBlock) }] });
    const resp = await req.send();
    resp.assertOk();
    const json = resp.bodyJson as { error?: { message?: string } };
    if (json.error) throw new Error(`the relay answered an error to ${method}: ${json.error.message}`);
}

/** One private attempt as the strategy offers it: simulate, send, then the multi-block fanout repeat. */
async function offer(raw: string): Promise<void> {
    await post('eth_callBundle', raw, node.head + 1);
    await post('eth_sendBundle', raw, node.head + 1);
    await post('eth_sendBundle', raw, node.head + 2);
}

beforeEach(async () => {
    node = new StateNode();
    relay = new ForkCaptureRelay(node);
    await relay.start();
});

afterEach(async () => {
    await relay.stop();
});

describe('AUD-TESTI-038: the capture relay forwards a repeated transaction only once for its whole life', () => {
    it('the same signed approval sent again after the node state is replaced reaches the node again', async (ctx) => {
        const signer = ethers.Wallet.createRandom();
        // approve(V2 router, amount): an approval has no deadline, so a re-pinned case signs the same bytes.
        const raw = await signer.signTransaction({
            type: 2,
            chainId: CHAIN_ID,
            nonce: 0,
            to: '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D',
            data: '0x095ea7b3' + '00'.repeat(12) + '7a250d5630b4cf539739df2c5dacb4c659f2488d' + '00'.repeat(31) + '05',
            value: 0n,
            gasLimit: 60_000n,
            maxFeePerGas: 21_000_000_000n,
            maxPriorityFeePerGas: 1_000_000_000n,
        });
        const hash = ethers.keccak256(raw);
        await offer(raw); // the first case (POSTFIX-LADYS-routine's exit approval)
        node.replaceState(); // the next case's pinFork
        const mark = relay.mark();
        await offer(raw); // the next case's approval: the same bytes
        knownBug(ctx, 'AUD-TESTI-038', {
            claim: 'repeat-after-state-replaced-not-forwarded',
            correct: { forwards: [hash, hash], newStateLists: [hash] },
            observed: { forwards: [hash], newStateLists: [] as string[] },
            actual: { forwards: node.sent.map((r) => ethers.keccak256(r)), newStateLists: relay.txsSince(mark).map((t) => t.hash) },
            expectedPlain: 'After the fork is re-pinned, the same signed approval is forwarded to the node again and lands, as it would on a fresh chain.',
            actualPlain: 'After the fork is re-pinned, the relay skips the same signed approval as already forwarded, so it never reaches the node and cannot land.',
        });
    });
});
