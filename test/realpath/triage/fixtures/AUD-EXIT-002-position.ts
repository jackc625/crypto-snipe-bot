// test/realpath/triage/fixtures/AUD-EXIT-002-position.ts
// Phase 23 plan 23-07 (AUDIT-02): helpers shared by the exit-monitor triage files of this plan
// (AUD-EXIT-002, -013, -015, -003, -001, -004). They drive the real snipe the way the AC-01 path
// does and read what the bot did from the node's call log, the real database and the logs. They
// add no behavior to the simulated node: every answer still comes from the scenario's reads (or
// from a read a test sets itself through the public FakeNode API). Nothing here mocks anything.

import { Interface, getAddress } from 'ethers';
import type { Submitted } from '../../harness/chain.ts';
import { recordedLogs } from '../../harness/capture.ts';
import { stepFor, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { must } from '../../../helpers/must.ts';

export const V2_ROUTER = new Interface([
    'function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[] amounts)',
    'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
    'function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[] amounts)',
    'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
]);
export const V3_QUOTER = new Interface([
    'function quoteExactInputSingle(tuple(address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
]);
export const V3_ROUTER = new Interface([
    'function exactInputSingle(tuple(address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)',
    'function multicall(uint256 deadline, bytes[] data) payable returns (bytes[] results)',
    // Plan 24-11 Task 5 (AUD-BUY-033): the V3 buy's batch ends with refundETH(); decoding only.
    'function refundETH() payable',
]);
export const ERC20 = new Interface([
    'function balanceOf(address) view returns (uint256)',
    'function allowance(address owner, address spender) view returns (uint256)',
    'function approve(address spender, uint256 amount) returns (bool)',
]);

export const GET_AMOUNTS_OUT = must(V2_ROUTER.getFunction('getAmountsOut'), "V2_ROUTER.getFunction('getAmountsOut')").selector;
const QUOTE_EXACT_INPUT_SINGLE = must(V3_QUOTER.getFunction('quoteExactInputSingle'), "V3_QUOTER.getFunction('quoteExactInputSingle')").selector;

export function opLogged(op: string, from = 0): boolean {
    return recordedLogs()
        .slice(from)
        .some((l) => l.obj?.op === op);
}

export function opEntries(op: string, from = 0): Array<Record<string, unknown>> {
    return recordedLogs()
        .slice(from)
        .filter((l) => l.obj?.op === op)
        .map((l) => must(l.obj, 'l.obj'));
}

export function msgLogged(msg: string, from = 0): boolean {
    return recordedLogs()
        .slice(from)
        .some((l) => l.msg === msg);
}

export function subscribedTo(sc: Scenario, address: string): boolean {
    return sc.node.subscriptions.some((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(address.toLowerCase()));
}

/** Start the real listener for the scenario's DEX and wait for its factory subscription. */
export async function listen(sc: Scenario): Promise<void> {
    await sc.graph.bot.startDexListener(sc.ctx, sc.dex);
    await stepUntilTrue(() => subscribedTo(sc, sc.dex.factoryAddress), { what: 'the listener subscribing to the factory' });
}

/**
 * Launch the scenario's pair or pool through the real listener and let the bot's buy bundle land
 * at its first target block (the AC-01 path). `beforeMine` runs once the buy is submitted and
 * before it is mined, so a test can arm a fault that must wait for the mined buy.
 */
export async function buyAndMine(sc: Scenario, opts: { beforeMine?: (buy: Submitted) => void } = {}): Promise<{ buy: Submitted; launchBlock: number }> {
    const { node } = sc;
    const launch = sc.dex.dexType === 'v2' ? await sc.fireNewPair() : await sc.fireNewPool();
    await stepUntilTrue(() => node.submitted.length === 1, { what: 'the bot submitting its buy' });
    const buy = must(node.submitted[0], 'buy');
    opts.beforeMine?.(buy);
    // The first poll of ethers' bundle wait records the head; one slot later the bundle is mined.
    await stepFor(12_000);
    node.mine({ include: [buy.hash] });
    return { buy, launchBlock: launch.block };
}

function cursor(sc: Scenario): number | undefined {
    return (sc.graph.db.prepare('SELECT last_seen_block AS b FROM chain_state WHERE chain = ?').get(sc.chain) as { b: number } | undefined)?.b;
}

/**
 * Wait until the bought position's anti-rug arming finished: the subscription covers the pair and
 * the backfill wrote its cursor at or past the head seen when the wait began (the buy's block).
 * armPositionMonitoring runs it after startExitMonitor returns, whether or not an exit monitor
 * started, so this wait holds under the bug and a fix. Meanwhile any public transaction of the
 * bot's wallet is mined in the next block, as the network would (today's arming sends none; a fix
 * that approves at buy time does; the cursor may then trail the head by the block ethers' 250 ms
 * request cache answered, which plan 23-05 recorded as benign).
 * `cursorAtLeast` (default: the head when the wait began) is the block the cursor must reach. Plan
 * 24-12 (AUD-TX-002, OD-54, D-04): a public buy now settles at its first receipt instead of ethers' three-block
 * tx.wait(3), so under autoMine the whole buy and its arming run inside one 250 ms window of virtual time and
 * the backfill can seed its cursor from the block number ethers cached before the send (the same benign trail as
 * above); a caller in that case passes the head it saw before the buy was sent, which a fresh database's
 * cursor (0) is below, so the wait still holds only once the arming's backfill wrote it.
 * Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31): once armed, the bot starts approve-at-buy (one approval
 * of the bought token to its sell router, op approval.at-buy.start). By default (`approveAtBuy`
 * 'settle') this wait then lands that approval as the network would and returns once the bot ended it
 * (settleApproveAtBuy), so the caller starts from an armed AND approved position; 'leave' returns at
 * the arming, with the approval (if any) still in flight, for a test that drives it itself.
 */
export async function waitAntiRugArmed(sc: Scenario, opts: { cursorAtLeast?: number; approveAtBuy?: 'settle' | 'leave' } = {}): Promise<void> {
    const wallet = sc.wallet.address.toLowerCase();
    const atStart = opts.cursorAtLeast ?? sc.node.head;
    const fromLog = recordedLogs().length;
    await stepUntilTrue(
        () => {
            const pending = sc.node.submitted
                .filter((s) => s.route === 'public' && s.status === 'accepted' && s.tx.from?.toLowerCase() === wallet)
                .map((s) => s.hash);
            if (pending.length > 0) sc.node.mine({ include: pending });
            const c = cursor(sc);
            return subscribedTo(sc, sc.pair) && c !== undefined && c >= atStart;
        },
        { what: 'the anti-rug arming of the bought position', maxSteps: 20_000 },
    );
    if (opts.approveAtBuy !== 'leave') await settleApproveAtBuy(sc, { fromLog });
}

/**
 * Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31): for a test that is not about approve-at-buy and needs
 * the wallet as it was before it (no approval in flight holding the wallet lock, no approval at the
 * buy's next nonce, an exit that must approve first): its route refuses it once before it is sent
 * (Flashbots: the relay's eth_callBundle simulation; bloXroute: its eth_call simulation of the
 * token's approve; a public-only chain, where it is a plain contract send: the node's eth_estimateGas
 * of that approve), so it fails at once, contained and alerted ("APPROVE-AT-BUY FAILED ... its first exit approves the sell router
 * instead"), and the exit-time approval covers the position (D-31). Call it before the buy is mined.
 * The relay fault is armed only once approve-at-buy has started (the buy's own bundle is simulated
 * too); the approve faults need no such guard, because approve-at-buy's is the first approve of the
 * token the bot sends.
 */
export function refuseApproveAtBuy(sc: Scenario): void {
    const approve = { selector: 'approve(address,uint256)', to: sc.token };
    if (sc.ctx.chain.mevStrategy === 'flashbots') sc.node.failNext('eth_callBundle', { after: () => opLogged('approval.at-buy.start') });
    else if (sc.ctx.chain.mevStrategy === 'bloxroute') sc.node.failNext('eth_call', approve);
    // AUD-EXIT-024 (24-16): approve-at-buy estimates its direct approval first, and a failed estimate
    // takes the reset-first path, whose approve(0) send estimates too; failing both refuses it.
    else sc.node.failNext('eth_estimateGas', { ...approve, times: 2 });
}

/** The approve-at-buy ends a test can wait for (src/bot.ts approveAtBuy and its containment). */
const APPROVE_AT_BUY_ENDS = ['approval.at-buy.settled', 'approval.preempted-by-antirug', 'approval.at-buy.failed'];
const APPROVE_SELECTOR = must(ERC20.getFunction('approve'), "ERC20.getFunction('approve')").selector;

/**
 * Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31): land every approve-at-buy the bot started since log
 * index `fromLog` as the network would, and return once the bot ended each one. The start log
 * (approval.at-buy.start) follows the arming within a few microtask turns, so this first steps up
 * to `startWithinMs` (default 500) of fake time for it; with none started (a resumed position, or a
 * build before approve-at-buy) it returns then. The approval itself, the wallet's approve of the
 * started token: a public one is mined in the next block, a private one (Flashbots bundle or
 * bloXroute) one slot (12 s) after it was first seen, as a builder would (a bundle only in a block it
 * targets).
 */
export async function settleApproveAtBuy(sc: Scenario, opts: { fromLog?: number; startWithinMs?: number } = {}): Promise<void> {
    const fromLog = opts.fromLog ?? 0;
    const wallet = sc.wallet.address.toLowerCase();
    const started = (): Array<Record<string, unknown>> => opEntries('approval.at-buy.start', fromLog);
    const startBy = Date.now() + (opts.startWithinMs ?? 500);
    while (started().length === 0 && Date.now() < startBy) await stepFor(10);
    const starts = started();
    if (starts.length === 0) return;
    const ended = (tradeId: unknown): boolean =>
        recordedLogs()
            .slice(fromLog)
            .some((l) => APPROVE_AT_BUY_ENDS.includes(String(l.obj?.op)) && l.obj?.tradeId === tradeId);
    const tokens = new Set(starts.map((s) => getAddress(String(s.token))));
    const firstSeen = new Map<string, number>();
    await stepUntilTrue(
        () => {
            // Cheap fields first: Transaction.from recovers the sender on every read.
            const waiting = sc.node.submitted.filter(
                (s) =>
                    s.status === 'accepted' &&
                    s.tx.data.slice(0, 10) === APPROVE_SELECTOR &&
                    !!s.tx.to &&
                    tokens.has(getAddress(s.tx.to)) &&
                    s.tx.from?.toLowerCase() === wallet,
            );
            const publicTxs = waiting.filter((s) => s.route === 'public').map((s) => s.hash);
            if (publicTxs.length > 0) sc.node.mine({ include: publicTxs });
            const privateTxs = waiting.filter((s) => s.route === 'bundle' || s.route === 'bloxroute');
            for (const s of privateTxs) if (!firstSeen.has(s.hash)) firstSeen.set(s.hash, Date.now());
            const next = sc.node.head + 1;
            const due = privateTxs
                .filter(
                    (s) =>
                        Date.now() - must(firstSeen.get(s.hash), 'firstSeen.get(s.hash)') >= 12_000 && (s.route !== 'bundle' || s.targetBlocks.includes(next)),
                )
                .sort((a, b) => a.tx.nonce - b.tx.nonce)
                .map((s) => s.hash);
            if (due.length > 0) sc.node.mine({ include: due });
            return starts.every((s) => ended(s.tradeId));
        },
        { what: 'the approve-at-buy of the bought position landing', stepMs: 50, maxSteps: 4_000 },
    );
    // A failed approve-at-buy (refuseApproveAtBuy): ethers' JsonRpcProvider answers an identical request
    // from its 250 ms cache, and an exit started at once would send the very same approve estimate, so
    // the refusal would answer it too; the next 500 ms of fake time let that cache entry expire.
    if (opEntries('approval.at-buy.failed', fromLog).length > 0) await stepFor(500, 50);
}

export interface TradeRow {
    id: number;
    status: string;
    dex_name: string | null;
    pool_type: string;
    fee_tier: number | null;
    amount_in: string;
}

export function buyRow(sc: Scenario): TradeRow | undefined {
    return sc.graph.db
        .prepare("SELECT id, status, dex_name, pool_type, fee_tier, amount_in FROM trades WHERE token = ? AND chain = ? AND action = 'buy'")
        .get(sc.token.toLowerCase(), sc.chain) as TradeRow | undefined;
}

export interface ExitStateRow {
    trade_id: number;
    entry_price: number | null; // NULL while the monitor is unbaselined (schema 13, plan 24-17, D-29)
    high_water_mark: number | null;
    original_token_amount: string;
    urgency_start_ts: number;
    probe_amount_raw: string | null; // schema 13 (plan 24-17 Task 2, D-30): the stored price probe, raw token units
    token_decimals: number | null;
}

export function exitStateRow(sc: Scenario, tradeId: number): ExitStateRow | undefined {
    return sc.graph.db
        .prepare(
            'SELECT trade_id, entry_price, high_water_mark, original_token_amount, urgency_start_ts, probe_amount_raw, token_decimals FROM exit_state WHERE trade_id = ?',
        )
        .get(tradeId) as ExitStateRow | undefined;
}

export interface QuoteCall {
    seq: number;
    to: string;
    amountIn: bigint;
    tokenIn: string;
    tokenOut: string;
}

/**
 * Every exit-direction price quote (token in, WETH out) the bot sent to the node since `fromCall`,
 * decoded from the eth_call data with real ethers: V2 getAmountsOut(amountIn, [token, WETH]) on a
 * router, V3 quoteExactInputSingle on a quoter. Buy-direction quotes (WETH in) are left out.
 */
export function exitQuotes(sc: Scenario, fromCall = 0): QuoteCall[] {
    const out: QuoteCall[] = [];
    for (const c of sc.node.callLog.slice(fromCall)) {
        if (c.method !== 'eth_call' || !c.data || !c.to) continue;
        if (c.selector === GET_AMOUNTS_OUT) {
            const args = V2_ROUTER.decodeFunctionData('getAmountsOut', c.data);
            const path = (args[1] as string[]).map((a) => getAddress(a));
            if (path.length !== 2 || path[0] !== getAddress(sc.token)) continue;
            out.push({ seq: c.seq, to: getAddress(c.to), amountIn: args[0] as bigint, tokenIn: path[0], tokenOut: must(path[1], 'the path output token') });
        } else if (c.selector === QUOTE_EXACT_INPUT_SINGLE) {
            const p = V3_QUOTER.decodeFunctionData('quoteExactInputSingle', c.data)[0] as unknown as { tokenIn: string; tokenOut: string; amountIn: bigint };
            if (getAddress(p.tokenIn) !== getAddress(sc.token)) continue;
            out.push({ seq: c.seq, to: getAddress(c.to), amountIn: p.amountIn, tokenIn: getAddress(p.tokenIn), tokenOut: getAddress(p.tokenOut) });
        }
    }
    return out;
}
