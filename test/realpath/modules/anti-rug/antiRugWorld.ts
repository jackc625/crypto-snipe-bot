// test/realpath/modules/anti-rug/antiRugWorld.ts
// Phase 28 plan 28-53 (TEST-10): helpers shared by this folder's coverage-gap tests (checkpointGaps, subscriptionGaps,
// httpPollGaps, healthStates, signalRules, rugEventGaps, blockListenerRefused, escapeGaps, circuitBreakerGaps,
// dryRunGaps). They add no behavior to the simulated node: every rug log comes from a transaction it really mined, every
// answer is a read set through its public API, and a refused database write is SQLite's own error.

import { Interface, Wallet, ethers } from 'ethers';
import { encodeResult, labelAddress } from '../../harness/chain.ts';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, restartGraph, stepFor, stepUntil, stepUntilTrue, type Scenario, type ScenarioOptions } from '../../harness/world.ts';
import { heldPosition } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';

const PAIR = new Interface([
    'event Transfer(address indexed from, address indexed to, uint256 value)',
    'event Burn(address indexed sender, uint256 amount0, uint256 amount1, address indexed to)',
]);
const POOL = new Interface([
    'event Burn(address indexed owner, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount, uint256 amount0, uint256 amount1)',
    'event Collect(address indexed owner, address recipient, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount0, uint128 amount1)',
]);
export const QUOTE_EXACT_INPUT_SINGLE = 'quoteExactInputSingle((address,address,uint256,uint24,uint160))';
/** The account whose transactions carry the rug logs. */
export const RUGGER = new Wallet(ethers.id('realpath.28-53.rugger'));
const FULL_RANGE: [number, number] = [-887_220, 887_220];
const DEAD = '0x000000000000000000000000000000000000dead';
/** Contract code for the allowlist entries, so a resume's allowlist check passes as on mainnet. */
const LOCKER_CODE = '0x608060405234801561001057600080fd5b50600436106100365760003560e01c8063';

export type RegisteredPosition = ReturnType<Scenario['graph']['registry']['getRegisteredPositions']>[number];
export type Verdict = Awaited<ReturnType<Scenario['graph']['detector']['evaluateRugSignals']>>;

export interface Armed<D extends 'v2' | 'v3' = 'v2' | 'v3'> {
    sc: Scenario<D>;
    tradeId: number;
    bought: bigint;
    position: RegisteredPosition;
}

/** The one position the bot has registered with anti-rug for the scenario token. */
export function registered(sc: Scenario): RegisteredPosition {
    return must(
        sc.graph.registry.getRegisteredPositions(sc.chain).find((p) => p.tokenAddress.toLowerCase() === sc.token.toLowerCase()),
        'the position registered with anti-rug',
    );
}

/** A real ETH snipe, bought and armed with anti-rug; its routine exit poll is stopped, so only anti-rug acts. */
export async function armed<D extends 'v2' | 'v3'>(dexType: D, opts: Partial<ScenarioOptions<D>> = {}): Promise<Armed<D>> {
    const sc = await createScenario({ chain: 'eth', dexType, ...opts });
    const pos = await heldPosition(sc);
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    return { sc, tradeId: pos.tradeId, bought: pos.bought, position: registered(sc) };
}

/**
 * Register a second position with anti-rug, as a landed buy whose trades row is not written yet: its own pair (or the
 * first one's, with `pair`), a buy-intent identity and the first position's baseline reading, held in memory.
 */
export function registerSecond(a: Armed, label: string, opts: { intentId?: number; pair?: string } = {}): Promise<void> {
    const { sc } = a;
    return sc.graph.detector.registerAntiRugPosition(
        sc.ctx,
        sc.dex,
        labelAddress(`28-53.${label}.token`),
        opts.pair ?? labelAddress(`28-53.${label}.pair`),
        { kind: 'intent', intentId: opts.intentId ?? 9_001 },
        sc.feeTier,
        a.position.baseline,
    );
}

/** Give the anti-rug allowlist entries contract code (the resume verifies them). */
export function deployLockers(sc: Scenario): void {
    for (const e of [...sc.ctx.chain.antiRug.allowlistV2, ...sc.ctx.chain.antiRug.allowlistV3])
        if (e.address.toLowerCase() !== DEAD) sc.node.setCode(e.address, LOCKER_CODE);
}

/** Replace the bot process on the same database file and resume its anti-rug monitoring; the routine exit poll is not started. */
export async function restartAntiRug<D extends 'v2' | 'v3'>(a: Armed<D>, beforeResume: () => void | Promise<void> = () => undefined): Promise<void> {
    await restartGraph(a.sc);
    deployLockers(a.sc);
    await beforeResume();
    await stepUntil(a.sc.graph.bot.resumeAntiRugMonitoring([a.sc.ctx]), { maxSteps: 20_000 });
    a.position = registered(a.sc);
}

interface EventData {
    topics: readonly string[];
    data: string;
}

export const v2Burn = (to: string): EventData => PAIR.encodeEventLog('Burn', [RUGGER.address, 10n ** 17n, 10n ** 20n, to]);
export const lpTransfer = (to: string): EventData => PAIR.encodeEventLog('Transfer', [RUGGER.address, to, 10n ** 18n]);
export const v3Burn = (owner: string, range = FULL_RANGE): EventData => POOL.encodeEventLog('Burn', [owner, ...range, 10n ** 18n, 10n ** 17n, 10n ** 17n]);
export const v3Collect = (owner: string, range = FULL_RANGE): EventData => POOL.encodeEventLog('Collect', [owner, owner, ...range, 10n ** 17n, 10n ** 17n]);

/**
 * One transaction of another account whose receipt holds these logs of the scenario's pair or pool, mined in its own
 * block half a second after the last one (past the 250 ms in which ethers answers a head read from its cache); the bot
 * then has one second to read the logs before the test goes on.
 */
export async function mineRugLogs(sc: Scenario, events: EventData[]): Promise<{ hash: string; block: number }> {
    await stepFor(500, 50);
    sc.node.setBalance(RUGGER.address, ethers.parseEther('5'));
    const raw = await RUGGER.signTransaction({
        chainId: sc.node.chainId,
        nonce: sc.node.minedCount(RUGGER.address),
        to: sc.pair,
        value: 0n,
        gasLimit: 300_000n,
        type: 2,
        maxFeePerGas: 200_000_000_000n,
        maxPriorityFeePerGas: 1_000_000_000n,
    });
    const hash = sc.node.addForeignTransaction(raw);
    const logs = events.map((e) => ({ address: sc.pair, topics: [...e.topics], data: e.data, transactionHash: hash }));
    const block = sc.node.mine({ include: [hash], logs });
    await stepFor(1_000, 50);
    return { hash, block };
}

/** The pair's LP supply and both reserves at `pct` percent of the stored baseline. */
export function setPair(a: Armed, pct: bigint): void {
    const b = a.position.baseline;
    const at = (v: string | null, what: string): bigint => (BigInt(must(v, what)) * pct) / 100n;
    a.sc.node.setRead(a.sc.pair, 'totalSupply()', encodeResult(['uint256'], [at(b.v2LpTotalSupply, 'the baseline LP supply')]));
    a.sc.node.setRead(
        a.sc.pair,
        'getReserves()',
        encodeResult(['uint112', 'uint112', 'uint32'], [at(b.v2Token0Reserve, 'the baseline reserve0'), at(b.v2Token1Reserve, 'the baseline reserve1'), 0]),
    );
}

/** The V3 pool's active liquidity at `pct` percent of the baseline; a sale of the whole held amount keeps `keepPct` percent of its value. */
export function setPool(a: Armed, pct: bigint, keepPct: bigint): void {
    if (a.sc.dex.dexType !== 'v3') throw new Error('setPool: a V3 scenario is required');
    const liquidity = BigInt(must(a.position.baseline.v3ActiveLiquidity, 'the baseline liquidity'));
    a.sc.node.setRead(a.sc.pair, 'liquidity()', encodeResult(['uint128'], [(liquidity * pct) / 100n]));
    a.sc.node.setRead(a.sc.dex.quoterAddress, QUOTE_EXACT_INPUT_SINGLE, ({ args }) => {
        const amountIn = BigInt(String((args[0] as unknown[])[2]));
        const out = amountIn === a.bought ? (amountIn * keepPct) / 100n : amountIn;
        return encodeResult(['uint256', 'uint160', 'uint32', 'uint256'], [out, 0n, 0, 0n]);
    });
}

/** `n` empty blocks, each followed by the fake time in which the provider's block poll sees it. */
export async function blocks(sc: Scenario, n: number): Promise<void> {
    for (let i = 0; i < n; i++) {
        sc.node.mine({ include: [] });
        await stepFor(5_000, 50);
    }
}

/** The node answers eth_blockNumber `behind()` blocks behind its head: a second node behind the same URL that lags. */
export function laggingHead(sc: Scenario, behind: () => number): void {
    const real = sc.node.handle.bind(sc.node);
    sc.node.handle = async (body, connection, via) => {
        const reply = await real(body, connection, via);
        const calls = (typeof body === 'string' ? JSON.parse(body) : body) as { id: number; method: string } | Array<{ id: number; method: string }>;
        const heads = new Set((Array.isArray(calls) ? calls : [calls]).filter((c) => c.method === 'eth_blockNumber').map((c) => c.id));
        const one = (r: { id: number; result?: unknown }): unknown =>
            heads.has(r.id) && typeof r.result === 'string' ? { ...r, result: ethers.toQuantity(Number(r.result) - behind()) } : r;
        return Array.isArray(reply) ? (reply as Array<{ id: number }>).map(one) : one(reply as { id: number });
    };
}

/** The checkpoint of the scenario's chain cannot be written until the returned `clear` is called: a real SQLite error on that write only. */
export function refuseCheckpointWrites(sc: Scenario): () => void {
    sc.graph.db.exec(
        "CREATE TRIGGER csb_test_checkpoint_fault BEFORE INSERT ON chain_state WHEN NEW.last_seen_block > 0 BEGIN SELECT RAISE(ABORT, 'test: checkpoint write fault'); END;",
    );
    return () => {
        sc.graph.db.exec('DROP TRIGGER csb_test_checkpoint_fault');
    };
}

export function storedCheckpoint(sc: Scenario): number | null {
    const row = sc.graph.db.prepare('SELECT last_seen_block AS b FROM chain_state WHERE chain = ?').get(sc.chain) as { b: number } | undefined;
    return row?.b ?? null;
}

/** An `after` predicate for a fault or hold: the call being answered is an eth_subscribe for the scenario pair's rug logs. */
export function rugSubscribe(sc: Scenario): () => boolean {
    return () => {
        const last = sc.node.callLog.at(-1);
        return last?.method === 'eth_subscribe' && JSON.stringify(last.params).toLowerCase().includes(sc.pair.toLowerCase());
    };
}

/** Close the chain's socket from the node's side and wait until the owner has reconnected and re-attached anti-rug. */
export async function reconnect(sc: Scenario): Promise<void> {
    const from = recordedLogs().length;
    sc.node.dropSocket();
    await stepUntilTrue(() => opLogged('antirug.ws.reconnected', from), { what: 'the reconnect', maxSteps: 8_000 });
}

/** The eth_getLogs block ranges asked for the scenario's pair since call index `from`. */
export function logReads(sc: Scenario, from: number): Array<[number, number]> {
    return sc.node.callLog
        .slice(from)
        .filter((c) => c.method === 'eth_getLogs' && JSON.stringify(c.params).toLowerCase().includes(sc.pair.toLowerCase()))
        .map((c) => {
            const p = must((c.params as Array<{ fromBlock: string; toBlock: string }>)[0], 'the eth_getLogs filter');
            return [Number(p.fromBlock), Number(p.toBlock)];
        });
}

/** What the provider does with one on('block'): install it, refuse it, throw at once, or install it and refuse once `late` resolves. */
export type InstallFate = 'install' | 'refuse' | 'throw' | { late: Promise<void> };

/**
 * From now on the chain's HTTP provider answers each new block listener as `fate(n)` says (n counts them from 1); every
 * other call goes to the real provider (the way triage/AUD-ANTIRUG-037.test.ts refuses the confirm gate's listener).
 */
export function blockListenerFate(sc: Scenario, fate: (n: number) => InstallFate): void {
    let n = 0;
    const real = sc.ctx.httpProvider;
    const on = (event: string, listener: (...args: unknown[]) => void): Promise<unknown> => {
        if (event !== 'block') return real.on(event, listener);
        n += 1;
        const f = fate(n);
        if (f === 'throw') throw new Error('block subscription refused');
        if (f === 'refuse') return Promise.reject(new Error('block subscription refused'));
        const installed = real.on(event, listener);
        if (f === 'install') return installed;
        return installed.then(() => f.late).then(() => Promise.reject(new Error('block subscription refused')));
    };
    sc.ctx.httpProvider = new Proxy(real, {
        get(target, prop) {
            if (prop === 'on') return on;
            const v: unknown = Reflect.get(target, prop, target);
            return typeof v === 'function' ? (v as (...args: unknown[]) => unknown).bind(target) : v;
        },
    });
}
