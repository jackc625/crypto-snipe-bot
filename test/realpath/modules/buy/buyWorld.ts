// test/realpath/modules/buy/buyWorld.ts
// Phase 28 plan 28-52 (TEST-10): helpers shared by this folder's coverage-gap tests (buyRecord, buyReorg, buyShutdown,
// closedBeforeRow, intentRecovery, deliberateStep, deliberateOutcome, snipeInLock). They add no behavior to the
// simulated node: transactions are signed with the scenario wallet's key and mined by the node's own rules, and an intent row is
// written by the bot's own statements, as an earlier run of the bot left it.

import { AbiCoder, Interface, ethers, parseEther } from 'ethers';
import { onTestFinished, vi } from 'vitest';
import type { LogInput } from '../../harness/chain.ts';
import { stepFor, stepUntil, stepUntilTrue, type Scenario } from '../../harness/world.ts';

const V2_ROUTER = new Interface([
    'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
]);
const V3_ROUTER = new Interface([
    'function exactInputSingle(tuple(address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)',
]);
const TRANSFER_TOPIC = ethers.id('Transfer(address,address,uint256)');
export const BUY_VALUE = parseEther('0.01');

/** A transaction of the bot's wallet, signed with its key and handed to the node's public pool; its hash. */
export async function walletTx(sc: Scenario, tx: { to: string; data?: string; value?: bigint; nonce?: number }): Promise<string> {
    const raw = await sc.wallet.signTransaction({
        type: 2,
        chainId: sc.node.chainId,
        nonce: tx.nonce ?? sc.node.pendingCount(sc.wallet.address),
        to: tx.to,
        data: tx.data ?? '0x',
        value: tx.value ?? 0n,
        gasLimit: 300_000n,
        maxFeePerGas: 200_000_000_000n,
        maxPriorityFeePerGas: 2_000_000_000n,
    });
    const answer = (await sc.node.handle({ jsonrpc: '2.0', id: 1, method: 'eth_sendRawTransaction', params: [raw] })) as { result?: string; error?: unknown };
    if (typeof answer.result !== 'string') throw new Error(`walletTx: the node refused it: ${JSON.stringify(answer.error)}`);
    return answer.result;
}

/** A buy of the scenario token through its own swap router, as an earlier run of the bot signed it (the harness counts its tokens once mined). */
export async function buyTx(sc: Scenario): Promise<{ hash: string; nonce: number }> {
    const nonce = sc.node.pendingCount(sc.wallet.address);
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 3_600);
    const hash =
        sc.dex.dexType === 'v2'
            ? await walletTx(sc, {
                  nonce,
                  to: sc.dex.routerAddress,
                  data: V2_ROUTER.encodeFunctionData('swapExactETHForTokens', [1n, [sc.weth, sc.token], sc.wallet.address, deadline]),
                  value: BUY_VALUE,
              })
            : await walletTx(sc, {
                  nonce,
                  to: sc.dex.swapRouterAddress,
                  data: V3_ROUTER.encodeFunctionData('exactInputSingle', [[sc.weth, sc.token, sc.feeTier, sc.wallet.address, BUY_VALUE, 1n, 0n]]),
                  value: BUY_VALUE,
              });
    return { hash, nonce };
}

/** An ERC-20 Transfer log of a mined transaction (the scenario token's unless `token` names another contract). */
export function transferLog(sc: Scenario, t: { hash: string; from: string; to: string; amount: bigint; token?: string }): LogInput {
    return {
        address: t.token ?? sc.token,
        topics: [TRANSFER_TOPIC, ethers.zeroPadValue(t.from, 32), ethers.zeroPadValue(t.to, 32)],
        data: AbiCoder.defaultAbiCoder().encode(['uint256'], [t.amount]),
        transactionHash: t.hash,
    };
}

interface SeededHash {
    hash: string;
    nonce: number;
    lastTargetBlock?: number;
    deadlineTs?: number;
}

/** A buy intent as an earlier run of the bot left it: inserted claimed, each signed hash appended before its send. */
export function seedIntent(
    sc: Scenario,
    hashes: SeededHash[],
    over: Partial<{ chain: string; token: string; dexName: string; pairOrPool: string; createdBlock: number }> = {},
): number {
    const id = Number(
        sc.graph.dbModule.insertBuyIntent.run({
            chain: over.chain ?? sc.chain,
            token: over.token ?? sc.token,
            wallet: sc.wallet.address,
            source: 'factory',
            poolType: sc.dex.dexType,
            dexName: over.dexName ?? sc.dex.name,
            feeTier: sc.feeTier,
            pairOrPool: over.pairOrPool ?? sc.pair,
            amountInWei: BUY_VALUE.toString(),
            createdBlock: over.createdBlock ?? sc.node.head,
        }).lastInsertRowid,
    );
    for (const h of hashes) sc.graph.dbModule.appendIntentHash.run(id, h);
    return id;
}

export function intentRow(sc: Scenario, id: number): { state: string; resolution_reason: string | null; trade_id: number | null } {
    return sc.graph.db.prepare('SELECT state, resolution_reason, trade_id FROM buy_intents WHERE id = ?').get(id) as {
        state: string;
        resolution_reason: string | null;
        trade_id: number | null;
    };
}

export interface TradeLine {
    id: number;
    action: string;
    status: string;
    tx_hash: string | null;
    amount_in: string;
    buy_trade_id: number | null;
    buy_gas_wei: string | null;
    position_token_units: string | null;
}

/** Every trades row of the scenario token, oldest first. */
export function tradeLines(sc: Scenario): TradeLine[] {
    return sc.graph.db
        .prepare(
            'SELECT id, action, status, tx_hash, amount_in, buy_trade_id, buy_gas_wei, position_token_units FROM trades WHERE token = ? AND chain = ? ORDER BY id',
        )
        .all(sc.token.toLowerCase(), sc.chain) as TradeLine[];
}

/** The boot's intent pass, one second after the test's last block (past ethers' 250 ms request cache). */
export async function reconcileAtBoot(sc: Scenario): Promise<void> {
    await stepFor(1_000, 100);
    await stepUntil(sc.graph.bot.reconcileBuyIntents([sc.ctx]), { maxSteps: 20_000 });
}

export interface RunningShutdown {
    /** Begin the bot's own controlled shutdown. It waits for `finish()` (or its drain deadline) before it closes the database. */
    begin(): void;
    /** The shutdown's own pending work (its alert) is done; resolves once the bot asked to exit. */
    finish(): Promise<void>;
    exitCodes: unknown[];
}

/**
 * The bot's real shutdown object, created as startMultiChainBot's first step creates it, with the in-flight-buy drain it
 * registers. process.exit is the permitted spy; the signal listeners are removed when the test ends.
 */
export async function shutdownReady(): Promise<RunningShutdown> {
    const { createBootShutdown, registerShutdownDrain } = await import('../../../../src/app/shutdown.ts');
    const { drainInFlightBuys, reportInFlightBuysLeft } = await import('../../../../src/execution/buyState.ts');
    const before = { SIGINT: process.listeners('SIGINT'), SIGTERM: process.listeners('SIGTERM') };
    const exitCodes: unknown[] = [];
    // process.exit's type returns never; the spy records the code and returns, as a process that is still running.
    const exit = vi.spyOn(process, 'exit').mockImplementation((code?: string | number | null): never => {
        exitCodes.push(code);
        return undefined as never;
    });
    const boot = createBootShutdown();
    const unregister = registerShutdownDrain('in-flight-buys', drainInFlightBuys, reportInFlightBuysLeft);
    onTestFinished(() => {
        unregister();
        exit.mockRestore();
        for (const s of ['SIGINT', 'SIGTERM'] as const) for (const l of process.listeners(s)) if (!before[s].includes(l)) process.removeListener(s, l);
    });
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => (finish = resolve));
    return {
        begin: () => {
            if (!boot.machine.beginControlledShutdown('test shutdown', [pending])) throw new Error('shutdownReady: a shutdown already began');
        },
        finish: async () => {
            finish();
            await stepUntilTrue(() => exitCodes.length > 0, { what: 'the shutdown closing the database and exiting' });
        },
        exitCodes,
    };
}
