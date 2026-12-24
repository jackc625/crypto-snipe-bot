// test/realpath/triage/fixtures/AUD-TX-072-sends.ts
// Phase 27 re-review (cards OD-93 and OD-94): helpers shared by AUD-TX-072, AUD-TX-073 and AUD-TX-074.
//
// - answerSends: the way back of each eth_sendRawTransaction call, between the harness node and ethers' HTTP transport.
//   `decide` gets the raw bytes and says what the bot sees of the call. It can lose the answer of a call the node did
//   execute, or the call itself, in the shapes a real connection has: a Node socket error (which ethers' geturl passes on
//   unchanged), a gateway's 502 page, a 200 that is not JSON, a batch answer with the call's entry missing. A JSON-RPC
//   error is the node's own answer. It wraps this node's handle(), so ethers' own transport and error code run; nothing
//   of the bot is replaced.
// - broadcastAndSettle: one public transaction of the bot wallet, signed, sent through the provider's broadcastTransaction
//   and settled through settleUnderLock inside the graph's real wallet lock, as the public fallback sells and the deliberate
//   public buy do (a failed broadcast throws out of the lock before the settle: AUD-TX-070, open since D-62).
// - passthroughBuy: a buy through the bot's passthrough strategy (sendTxWithRetry, the call the snipe makes, as in
//   AUD-TX-039) inside the graph's real wallet lock. Since D-62 the passthrough strategy is the one public send of src/
//   with a rule for a broadcast that may have landed (broadcastMayHaveLanded in src/submission/mev/passthrough.steps.ts).

import { Contract, Transaction, parseEther } from 'ethers';
import { labelAddress } from '../../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { stepFor, type Scenario } from '../../harness/world.ts';
import { ROUTER_ABI } from '../../../../src/infra/abis.ts';
import { must } from '../../../helpers/must.ts';

export const GWEI = 1_000_000_000n;

/** What happens to one eth_sendRawTransaction call: `taken` says whether the node executed it. */
export type SendFate = 'pass' | { taken: boolean; lost: 'reset' | '502' | 'not-json' | 'missing' } | { error: { code: number; message: string } };

interface RpcCall {
    id: number;
    method: string;
    params: unknown[];
}

/** Every raw transaction the bot handed to the transport, in order, each with the fake time it left at. */
export function answerSends(sc: Scenario, decide: (raw: string, index: number) => SendFate): Array<{ raw: string; hash: string; at: number }> {
    const sends: Array<{ raw: string; hash: string; at: number }> = [];
    const real = sc.node.handle.bind(sc.node);
    sc.node.handle = async (body, connection, via) => {
        const parsed = (typeof body === 'string' ? JSON.parse(body) : body) as RpcCall | RpcCall[];
        const calls = Array.isArray(parsed) ? parsed : [parsed];
        const send = calls.find((c) => c.method === 'eth_sendRawTransaction');
        if (send === undefined) return real(body, connection, via);
        const raw = String(send.params[0]);
        const fate = decide(raw, sends.length);
        sends.push({ raw, hash: must(Transaction.from(raw).hash, 'Transaction.from(raw).hash'), at: Date.now() });
        if (fate === 'pass') return real(body, connection, via);
        if ('error' in fate) {
            const others = calls.filter((c) => c !== send);
            const answers = others.length === 0 ? [] : ((await real(JSON.stringify(others), connection, via)) as unknown[]);
            return [...answers, { jsonrpc: '2.0', id: send.id, error: fate.error }];
        }
        if (fate.lost === '502' || fate.lost === 'not-json') {
            if (fate.taken) await real(JSON.stringify([send]), connection, via);
            sc.node.failNext('eth_sendRawTransaction', { http: { status: fate.lost === '502' ? 502 : 200, body: '<html>gateway</html>' } });
            return real(body, connection, via);
        }
        const forwarded = fate.taken ? calls : calls.filter((c) => c !== send);
        const answers = forwarded.length === 0 ? [] : ((await real(JSON.stringify(forwarded), connection, via)) as Array<{ id: number }>);
        if (fate.lost === 'missing') return answers.filter((a) => a.id !== send.id);
        throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET', errno: -4077, syscall: 'read' });
    };
    return sends;
}

type SettleModule = typeof import('../../../../src/submission/txSettle.ts');
type SettleOpts = NonNullable<Parameters<SettleModule['settleUnderLock']>[4]>;

export interface SendRun {
    raw: string;
    hash: string;
    nonce: number;
    done(): boolean;
    value(): unknown;
}

/** Sign one public transaction, then broadcast and settle it inside the real wallet lock. Returns once it is signed. */
export async function broadcastAndSettle(
    sc: Scenario,
    fees: { maxFee: bigint; tip: bigint },
    opts: SettleOpts = {},
    leg: 'buy' | 'sell' | 'antirug-sell' = 'buy',
    provider = sc.ctx.httpProvider,
): Promise<SendRun> {
    const settle = await import('../../../../src/submission/txSettle.ts');
    const { withNonceLock } = await import('../../../../src/infra/concurrency/nonceAuthority.ts');
    const nonce = sc.node.minedCount(sc.wallet.address);
    const raw = await sc.ctx.wallet.signTransaction({
        type: 2,
        chainId: sc.ctx.chain.chainId,
        nonce,
        to: labelAddress('aud-tx-072.target'),
        value: parseEther('0.001'),
        gasLimit: 21_000n,
        maxFeePerGas: fees.maxFee * GWEI,
        maxPriorityFeePerGas: fees.tip * GWEI,
    });
    let done = false;
    let value: unknown;
    const end = (v: unknown): void => {
        done = true;
        value = v;
    };
    withNonceLock(sc.ctx.chain.name, sc.ctx.wallet.address, async () => {
        const sent = await provider.broadcastTransaction(raw);
        return settle.settleUnderLock(sent, sc.ctx.wallet, sc.ctx, leg, opts);
    }).then(end, end);
    return { raw, hash: must(Transaction.from(raw).hash, 'Transaction.from(raw).hash'), nonce, done: () => done, value: () => value };
}

export interface BuyRun {
    done(): boolean;
    value(): unknown;
    /** The hashes the buy's write-ahead hook was given, in order. */
    signed: string[];
}

/** The snipe's V2 buy of the scenario token (60 s deadline) through the passthrough strategy, inside the real wallet lock. */
export async function passthroughBuy(sc: Scenario<'v2'>): Promise<BuyRun> {
    const { withNonceLock } = await import('../../../../src/infra/concurrency/nonceAuthority.ts');
    const { sendTxWithRetry } = await import('../../../../src/submission/txManager.ts');
    const router = new Contract(sc.dex.routerAddress, ROUTER_ABI, sc.ctx.wallet);
    const amountIn = parseEther(sc.ctx.chain.snipeAmount);
    const deadline = Math.floor(Date.now() / 1000) + 60;
    const build = () =>
        sc.ctx.wallet.populateTransaction({
            to: sc.dex.routerAddress,
            data: router.interface.encodeFunctionData('swapExactETHForTokens', [0n, [sc.ctx.chain.wethAddress, sc.token], sc.ctx.wallet.address, deadline]),
            value: amountIn,
        });
    const signed: string[] = [];
    let done = false;
    let value: unknown;
    const end = (v: unknown): void => {
        done = true;
        value = v;
    };
    withNonceLock(
        sc.ctx.chain.name,
        sc.wallet.address,
        () => sendTxWithRetry(build, sc.ctx, undefined, undefined, undefined, undefined, { leg: 'buy', onSigned: (a) => signed.push(a.hash) }),
        { op: 'buy.snipe' },
    ).then(end, end);
    return { done: () => done, value: () => value, signed };
}

/** Step fake time, mining an empty block every 12 s, until `pred()` holds or `windowMs` passed. */
export async function blocksUntil(sc: Scenario, pred: () => boolean, windowMs: number, baseFeeGwei?: bigint): Promise<void> {
    const end = Date.now() + windowMs;
    let next = Date.now() + 12_000;
    while (!pred() && Date.now() < end) {
        await stepFor(250, 50);
        if (Date.now() < next) continue;
        sc.node.mine({ include: [], ...(baseFeeGwei !== undefined ? { baseFeePerGas: baseFeeGwei * GWEI } : {}) });
        next = Date.now() + 12_000;
    }
}

export function ops(op: string): Array<Record<string, unknown>> {
    return recordedLogs()
        .filter((l) => l.obj?.op === op)
        .map((l) => must(l.obj, 'l.obj'));
}

export function alertsMatching(re: RegExp): string[] {
    return recordedAlerts()
        .map((a) => a.message)
        .filter((m) => re.test(m));
}

export interface Waiter {
    started(): boolean;
    done(): boolean;
    value(): unknown;
}

/** A priority waiter on the bot wallet, queued now through the graph's real withNonceLock. */
export async function queueWaiter(sc: Scenario, op: string, body: () => Promise<unknown> = async () => 'ran'): Promise<Waiter> {
    const { withNonceLock } = await import('../../../../src/infra/concurrency/nonceAuthority.ts');
    let started = false;
    let done = false;
    let value: unknown;
    const end = (v: unknown): void => {
        done = true;
        value = v;
    };
    withNonceLock(
        sc.ctx.chain.name,
        sc.ctx.wallet.address,
        async () => {
            started = true;
            return body();
        },
        { lane: 'priority', op },
    ).then(end, end);
    await stepFor(0, 1);
    return { started: () => started, done: () => done, value: () => value };
}
