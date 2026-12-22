// test/fork/phase24/production-sell-replay.fork.test.ts
// Phase 24 plan 24-16 Task 7 — the post-fix fork replay of the PRODUCTION sell paths (review concerns
// L380 and L379@0b6e6a0; rulings D-28, D-34, D-31, D-32, D-17; premise check D-49).
//
// 24-04's replay (od14-sell-floor-replay, d34-taxed-token) checked hand-built transactions before the
// 24-16 fixes. This file replays the bot's OWN code after them, at the same pinned mainnet states:
//   - the floor: src/exitEngine.ts routineSellFloor (a fresh sell quote of the amount sold, net of the
//     position's sell tax on V2, the routine slippage in integer bps, rounded down; D-28, L379);
//   - the exit-time approval: ensureApproval inside its own withNonceLock acquisition in the lane
//     nonceLockOptsForExit gives it, which calls approvePrivatelyLocked on the exit's leg (D-31, D-17);
//     approve-at-buy: approvePrivately, exactly as src/bot.ts approveAtBuy calls it;
//   - the requote after an exit-time approval (D-32), as fullSellLocked does it;
//   - the sell builders buildV2SellTx (swapExactTokensForETHSupportingFeeOnTransferTokens, D-34) and
//     buildV3SellTx (multicall exactInputSingle), with amountOutMin = the routine floor, or
//     ANTIRUG_PRIVATE_MIN_OUT (0) for an anti-rug exit;
//   - the private send: submitPrivateSell -> escalatePrivateSell -> sendTxWithRetry -> the chain's own
//     Flashbots strategy (pricing, leg ceilings, signing, simulate-before-submit, reconciliation);
//   - the accounting: src/utils/receiptDecoder.ts decodeReceipt on the mined receipt, compared with
//     the wallet's balance change.
// Only the relay hop is replaced (D-EVIDENCE-BAR). The production code builds its MEV strategy from
// ctx.chain.mevStrategy inside src/utils/txManager.ts (createMevStrategy); a ChainContext has no slot
// for a strategy object, so the capture seam is the strategy's relay endpoint: the chain context is
// the bot's own ETH ChainConfig (buildChainRegistry) with mevConfig.relayUrl pointed at
// forkCaptureRelay (test/fork/phase24/forkCaptureRelay.ts), a loopback JSON-RPC server (no src/ switch,
// flag or env key; decision D-96 in the 24-16 SUMMARY). It answers the three relay methods the strategy
// calls (its offline unit, test/unit/forkCaptureRelay.test.ts, drives the real Flashbots library at it):
//   eth_callBundle  simulates each signed transaction with eth_call on the local node and reports a
//                   revert the way a relay does (the strategy then sends nothing, as on mainnet);
//   eth_sendBundle  forwards each production-signed transaction, unchanged, to the local Hardhat node
//                   with eth_sendRawTransaction (once per transaction; the fanout repeats it);
//   flashbots_getBundleStatsV2  answers an error (telemetry only; the strategy ignores it).
// The strategy then decides inclusion from chain truth (the receipt), as in production.
//
// When the private send does not land (the relay's simulation refused it: an anti-rug sell into a
// drained pool, D-59 records that every sell then reverts at any floor), the same production-signed
// bytes are sent to the node directly, so the on-chain answer (status and revert reason) is recorded
// for the premise comparison beside the relay's verdict. The public fallback is not replayed.
//
// Fork environment, recorded in every result: after each pin the next block's base fee is set to
// FORK_BASE_FEE_WEI (10 gwei), so the production fee ceilings (ETH routine total 100 gwei) never refuse
// a send because of the pinned block's own fee market (May 2023 fees ran above 100 gwei) and both runs
// price identically (AC-53); pool and token state are the pinned block's. The test's own sends (the
// buys) carry fee fields built on that set base fee (testSendFees), never ethers' estimate from the
// pinned block, which at a low-fee pin is below it (run 1's repair). The wallet is the fork-only
// Hardhat key (D-TEST-WALLET-FORKONLY); every read and transaction goes to 127.0.0.1:8545 (AC-73).
// Each case first validates its fixtures (validateForkFixture) and pins with pinFork, which throws by
// name without ETH_FORK_RPC_URL (AC-52).
//
// Assertions are only that each scenario ran and recorded (the answers are data for 24-16 Task 9's
// premise check, as in 24-04). A loop case (taxed candidates, V3 rugs) records a per-item error as
// data with its stage, so one item cannot hide the others' answers.
//
// Plan 24-27 Task 7 (the GAPFIX replay; what 24-26 and 24-27 changed on the sell path, calldata and accounting
// only):
//   - every exit runs under its own give-up signal, src/exitEngine.ts exitGiveUpMs (AUD-EXIT-032: the exit's
//     ladder bound, no longer a flat 60 s), passed to each of its lock acquisitions as executeFullSell passes
//     the watchdog's signal; `watchdog` records the bound, whether the exit ended inside it and whether it ran
//     longer than the old 60 s;
//   - the private sell gets fullSellLocked's no-double-sell guard as submitPrivateSell's `afterMiss`
//     (AUD-EXIT-034: the reconcile of the last attempt and the balance re-read, inside the sell's lock hold);
//     `guard` records the lock holder seen from inside it;
//   - when the private sell did not land and the guard left tokens held, the V2 or V3 public fallback's floor
//     decision is taken with the production pieces executePublicFallbackSell(V3) uses (not exported):
//     sellQuoteForFloor of the held amount, net of the position's sell tax, then floorFromQuote at
//     fallbackSlippagePct(reason); a failed or 0 quote or a floor that rounds to 0 is a refusal (D-250,
//     AUD-EXIT-030/031: nothing is sent, the position stays held). The fallback is not sent;
//   - every signed private attempt is compared (`attempts`): from attempt 2 on, each is rebuilt when signed
//     and differs from attempt 1 only in its swap deadline (AUD-EXIT-035);
//   - GAPFIX-LADYS-withheld drives the later attempts on the real LADYS pool: the capture relay withholds the
//     first attempt (attempt 2 is rebuilt and lands), then, from the same state, every attempt (the escalation
//     misses: PrivateSellResult.missed, the guard, the fallback floor at the net-of-tax quote).

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ethers } from 'ethers';
import { pinFork, recordForkResult, validateForkFixture } from './forkResults.ts';
import { ForkCaptureRelay } from './forkCaptureRelay.ts';
import {
    WETH,
    WETH_RW_ABI,
    ERC20_RW_ABI,
    V3_POOL_RW_ABI,
    V3_SWAP_ROUTER02,
    V3_ROUTER02_ABI,
    V2_ROUTER,
    V2_ROUTER_RW_ABI,
    ETH_SNIPE_AMOUNT_WEI,
    localForkProvider,
    forkWallet,
    prepareFork,
    fixtureFile,
    readRemoteTx,
    replayTx,
    blockTimestamp,
    setNextTimestamp,
    v2Buy,
    forkSendFees,
    evmSnapshot,
    evmRevert,
    sendAndWait,
    safeReason,
    FIXTURES,
} from './forkKit.ts';
import { initForTest } from '../../rails/initSetup.ts';
import { must } from '../../helpers/must.ts';
import { mayBeMissing, readNow } from '../../../src/infra/guardReads.ts';

// DB isolation: set BEFORE any src/ module loads (src/utils/db.ts binds its SQLite file to DB_PATH at
// import; the src modules are imported lazily in beforeAll). The real data/ folder is never touched.
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'postfix-replay-'));
process.env.DB_PATH = path.join(TMP_DIR, 'postfix-replay.db');

type ExitEngineModule = typeof import('../../../src/exit/exitEngine.ts');
type ChainRegistryModule = typeof import('../../../src/chain/index.ts');
type PrivateApprovalModule = typeof import('../../../src/submission/privateApproval.ts');
type NonceAuthorityModule = typeof import('../../../src/infra/concurrency/nonceAuthority.ts');
type TxSettleModule = typeof import('../../../src/submission/txSettle.ts');
type ReceiptDecoderModule = typeof import('../../../src/submission/receiptDecoder.ts');
type PositionRefModule = typeof import('../../../src/chain/positionRef.ts');
type AbisModule = typeof import('../../../src/infra/abis.ts');
type ReconciliationModule = typeof import('../../../src/submission/mev/reconciliation.ts');
type MinOutModule = typeof import('../../../src/submission/minOut.ts');
type ReconcileOutcome = import('../../../src/submission/mev/reconciliation.ts').ReconcileOutcome;
type ChainContext = import('../../../src/chain/index.ts').ChainContext;
type DexConfig = import('../../../src/chain/index.ts').DexConfig;
type DexConfigV2 = import('../../../src/chain/index.ts').DexConfigV2;
type DexConfigV3 = import('../../../src/chain/index.ts').DexConfigV3;
type PositionRef = import('../../../src/chain/positionRef.ts').PositionRef;

/** First real run is the operator's (archive reads through Hardhat): no measured time yet. */
const CASE_TIMEOUT_MS = 600_000;
/** Every captured V3 rug (three) or every taxed candidate (four, two exits each), each with its own pins. */
const LOOP_CASE_TIMEOUT_MS = 1_800_000;
/** The next block's base fee after every pin (see the header). */
const FORK_BASE_FEE_WEI = ethers.parseUnits('10', 'gwei');
/** The taxed-candidate buy, as 24-04's D-34 check bought it. */
const TAXED_BUY_ETH = ethers.parseEther('0.05');
/** The routine reason replayed (every routine reason takes the same floor, D-28). */
const ROUTINE_REASON = 'trailing-stop' as const;

let provider: ethers.JsonRpcProvider;
let wallet: ethers.Wallet;
let relay: ForkCaptureRelay;
let ee: ExitEngineModule;
let chainRegistry: ChainRegistryModule;
let privateApproval: PrivateApprovalModule;
let nonceAuthority: NonceAuthorityModule;
let txSettle: TxSettleModule;
let receiptDecoder: ReceiptDecoderModule;
let positionRef: PositionRefModule;
let abis: AbisModule;
let reconciliation: ReconciliationModule;
let minOut: MinOutModule;

// ---------------------------------------------------------------------------------------------------
// The chain context: the bot's own ETH ChainConfig, its relay endpoint on forkCaptureRelay
// ---------------------------------------------------------------------------------------------------

interface LogEntry {
    level: string;
    op: string | null;
}

/** A ctx.log that keeps each line's level and op (never its text, which can name a URL). */
function captureLogger(sink: LogEntry[]): ChainContext['log'] {
    const line = (level: string) => (a?: unknown) => {
        const fields = typeof a === 'object' && a !== null ? (a as Record<string, unknown>) : {};
        sink.push({ level, op: typeof fields.op === 'string' ? fields.op : null });
    };
    const l: Record<string, unknown> = {
        info: line('info'),
        warn: line('warn'),
        error: line('error'),
        debug: line('debug'),
        trace: line('trace'),
        fatal: line('fatal'),
    };
    l.child = () => l;
    return l as unknown as ChainContext['log'];
}

interface Env {
    ctx: ChainContext;
    logs: LogEntry[];
    v2: DexConfigV2;
    v3: DexConfigV3;
}

function buildEnv(): Env {
    const eth = chainRegistry.buildChainRegistry().get('eth');
    if (!eth) throw new Error('production-sell-replay setup: buildChainRegistry has no eth chain');
    if (eth.mevStrategy !== 'flashbots') throw new Error(`production-sell-replay setup: the eth chain's MEV strategy is ${eth.mevStrategy}, not flashbots`);
    const chain = { ...eth, mevConfig: { ...eth.mevConfig, relayUrl: relay.url } };
    const logs: LogEntry[] = [];
    const ctx: ChainContext = { chain, httpProvider: provider, wsProvider: null, wallet, log: captureLogger(logs) };
    const v2 = chain.dexes.find((d): d is DexConfigV2 => d.dexType === 'v2' && d.routerAddress.toLowerCase() === V2_ROUTER.toLowerCase());
    const v3 = chain.dexes.find((d): d is DexConfigV3 => d.dexType === 'v3' && d.swapRouterAddress.toLowerCase() === V3_SWAP_ROUTER02.toLowerCase());
    if (!v2 || !v3) throw new Error('production-sell-replay setup: the eth chain has no Uniswap V2 router or V3 SwapRouter02 dex');
    return { ctx, logs, v2, v3 };
}

// ---------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** After a pin: the shared fork preparation, then the next block's base fee (see the header). */
async function preparePinned(): Promise<{ pinnedBaseFeeWei: bigint | null; setBaseFeeWei: bigint }> {
    await prepareFork(provider, wallet);
    const latest = await provider.getBlock('latest');
    await provider.send('hardhat_setNextBlockBaseFeePerGas', [ethers.toQuantity(FORK_BASE_FEE_WEI)]);
    return { pinnedBaseFeeWei: latest?.baseFeePerGas ?? null, setBaseFeeWei: FORK_BASE_FEE_WEI };
}

/**
 * Let every inclusion re-check the strategy started finish before the state moves (an evm_revert or a
 * pin would otherwise read as a reorg): mine past the confirmation depth, then wait one re-check poll
 * (the chain's block time) and a margin.
 */
async function settleRechecks(env: Env): Promise<void> {
    await provider.send('hardhat_mine', [ethers.toQuantity(env.ctx.chain.confirmDepth + 1)]);
    await sleep(env.ctx.chain.blockTimeMs + 3_000);
}

function opsSince(env: Env, mark: number): string[] {
    return env.logs.slice(mark).flatMap((l) => (l.op === null ? [] : [`${l.level}:${l.op}`]));
}

function relaySummary(mark: number): Record<string, unknown> {
    const events = relay.eventsSince(mark);
    const count = (m: string) => events.filter((e) => e.method === m).length;
    return {
        callBundle: count('eth_callBundle'),
        sendBundle: count('eth_sendBundle'),
        bundleStats: count('flashbots_getBundleStatsV2'),
        everyRequestSigned: events.every((e) => e.signedRequest),
        txs: relay.txsSince(mark).map((t) => ({
            hash: t.hash,
            kind: describeCall(t.raw).fn,
            simulations: t.simulations,
            forwarded: t.forwarded !== null,
            withheld: t.withheld,
            forwardError: t.forwarded?.error ?? null,
        })),
    };
}

/**
 * Short labels for the signed calls (fork-results-extract refuses any unclassified run of 32+ letters,
 * so the 50-letter router function name is never recorded; its 4-byte selector is).
 */
const CALL_LABELS: Record<string, string> = {
    swapExactTokensForETHSupportingFeeOnTransferTokens: 'v2-sell-fee-on-transfer-safe',
    swapExactTokensForETH: 'v2-sell-plain',
    approve: 'approve',
};

/** Decode a production-signed transaction's call: a short label, its selector and its key arguments. */
function describeCall(raw: string): Record<string, unknown> & { fn: string } {
    const tx = ethers.Transaction.from(raw);
    const fees = {
        selector: tx.data.slice(0, 10),
        nonce: tx.nonce,
        gasLimit: tx.gasLimit,
        maxFeePerGas: tx.maxFeePerGas,
        maxPriorityFeePerGas: tx.maxPriorityFeePerGas,
        to: tx.to,
    };
    const label = (name: string) => CALL_LABELS[name] ?? `other-${tx.data.slice(2, 10)}`;
    const v2 = new ethers.Interface(abis.ROUTER_ABI).parseTransaction({ data: tx.data });
    if (v2) return { fn: label(v2.name), amountIn: v2.args[0] as bigint, amountOutMin: v2.args[1] as bigint, ...fees };
    const erc = new ethers.Interface(abis.ERC20_ABI).parseTransaction({ data: tx.data });
    if (erc) return { fn: label(erc.name), spender: erc.args[0] as string, amount: erc.args[1] as bigint, ...fees };
    const v3 = new ethers.Interface(abis.V3_SWAP_ROUTER_ABI);
    const outer = v3.parseTransaction({ data: tx.data });
    if (outer && outer.name === 'multicall') {
        const inner = (outer.args[1] as string[]).map((d) => v3.parseTransaction({ data: d }));
        const swap = inner.find((x) => x?.name === 'exactInputSingle');
        if (swap && inner.length === 1) {
            const s = swap.args[0] as { amountIn: bigint; amountOutMinimum: bigint; fee: bigint; tokenOut: string; recipient: string };
            return {
                fn: 'v3-multicall-exact-input-single',
                amountIn: s.amountIn,
                amountOutMin: s.amountOutMinimum,
                fee: s.fee,
                tokenOut: s.tokenOut,
                recipient: s.recipient,
                ...fees,
            };
        }
        return { fn: 'v3-multicall-other', innerCalls: inner.length, ...fees };
    }
    return { fn: label(outer?.name ?? ''), ...fees };
}

/** A signed swap's calldata with its deadline set to 0, and the deadline (V2 router swaps, V3 multicall). */
function calldataSansDeadline(raw: string): { data: string; deadline: bigint } | null {
    const tx = ethers.Transaction.from(raw);
    const v2 = new ethers.Interface(abis.ROUTER_ABI);
    const p2 = v2.parseTransaction({ data: tx.data });
    if (p2) {
        const inputs = p2.fragment.inputs;
        if (inputs.length === 0 || must(inputs[inputs.length - 1], 'the last input of the router function').name !== 'deadline') return null;
        const args = [...p2.args];
        const deadline = args[args.length - 1] as bigint;
        args[args.length - 1] = 0n;
        return { data: v2.encodeFunctionData(p2.fragment, args), deadline };
    }
    const v3 = new ethers.Interface(abis.V3_SWAP_ROUTER_ABI);
    const p3 = v3.parseTransaction({ data: tx.data });
    if (p3 && p3.name === 'multicall' && p3.fragment.inputs.length === 2 && must(p3.fragment.inputs[0], 'the first multicall input').name === 'deadline') {
        return { data: v3.encodeFunctionData(p3.fragment, [0n, p3.args[1]]), deadline: p3.args[0] as bigint };
    }
    return null;
}

/**
 * The private sell's signed attempts compared (AUD-EXIT-035): from attempt 2 on, each is rebuilt when signed, so
 * it differs from attempt 1 only in its swap deadline (later), at the same nonce. No wall-clock value is recorded
 * (the two runs are compared byte for byte), only the comparisons.
 */
function compareAttempts(raws: string[]): Record<string, unknown> {
    if (raws.length < 2) return { signed: raws.length, sameExceptDeadline: null, deadlinesRise: null, sameNonce: null, tipsRise: null };
    const parsed = raws.map(calldataSansDeadline);
    const txs = raws.map((r) => ethers.Transaction.from(r));
    const ok = parsed.every((p) => p !== null);
    const ps = parsed as { data: string; deadline: bigint }[];
    // raws holds at least two attempts here, so the first and each previous one exist.
    const firstPs = must(ps[0], 'the first parsed attempt');
    const firstTx = must(txs[0], 'the first signed attempt');
    return {
        signed: raws.length,
        sameExceptDeadline: ok ? ps.every((p) => p.data === firstPs.data) : null,
        deadlinesRise: ok ? ps.every((p, i) => i === 0 || p.deadline > must(ps[i - 1], 'the previous parsed attempt').deadline) : null,
        sameNonce: txs.every((t) => t.nonce === firstTx.nonce),
        tipsRise: txs.every(
            (t, i) => i === 0 || (t.maxPriorityFeePerGas ?? 0n) >= (must(txs[i - 1], 'the previous signed attempt').maxPriorityFeePerGas ?? 0n),
        ),
        notSwap: ok ? null : 'an attempt is not a swap with a deadline',
    };
}

/** The leg ceilings a transaction is priced under (D-17), read as the strategy reads them, for the record. */
function legCeilings(env: Env, leg: 'sell' | 'antirug-sell'): { totalWei: bigint; tipWei: bigint } {
    const gas = env.ctx.chain.gas;
    return {
        totalWei: leg === 'antirug-sell' ? gas.antiRugMaxGasPriceWei : gas.maxGasPriceWei,
        tipWei: reconciliation.buildReconcileConfig(process.env, gas.maxGasLimit, 0, leg, env.ctx.chain).maxPriorityFeeCeilingWei,
    };
}

/** A mined transaction with its fees against the leg's ceilings. */
async function describeMined(env: Env, hash: string, leg: 'sell' | 'antirug-sell'): Promise<Record<string, unknown>> {
    const [tx, receipt] = await Promise.all([provider.getTransaction(hash), provider.getTransactionReceipt(hash)]);
    const c = legCeilings(env, leg);
    return {
        hash,
        status: receipt?.status ?? null,
        block: receipt?.blockNumber ?? null,
        gasUsed: receipt?.gasUsed ?? null,
        effectiveGasPriceWei: receipt?.gasPrice ?? null,
        maxFeePerGas: tx?.maxFeePerGas ?? null,
        maxPriorityFeePerGas: tx?.maxPriorityFeePerGas ?? null,
        leg,
        legTotalCeilingWei: c.totalWei,
        legTipCeilingWei: c.tipWei,
        withinLegTotalCeiling: tx?.maxFeePerGas != null ? tx.maxFeePerGas <= c.totalWei : null,
        withinLegTipCeiling: tx?.maxPriorityFeePerGas != null ? tx.maxPriorityFeePerGas <= c.tipWei : null,
    };
}

async function allowanceOf(token: string, spender: string): Promise<bigint> {
    return (await new ethers.Contract(token, abis.ERC20_ABI, provider).getFunction('allowance')(wallet.address, spender)) as bigint;
}

async function wethBalanceAt(blockTag: number): Promise<bigint> {
    return (await new ethers.Contract(WETH, WETH_RW_ABI, provider).getFunction('balanceOf')(wallet.address, { blockTag })) as bigint;
}

/** Send production-signed bytes to the node directly (the relay refused them); never throws. */
async function sendSignedToNode(raw: string): Promise<{ hash: string; mined: boolean; status: number | null; nodeError: string | null }> {
    const hash = ethers.keccak256(raw);
    let nodeError: string | null = null;
    try {
        await provider.send('eth_sendRawTransaction', [raw]);
    } catch (err) {
        nodeError = safeReason(err);
    }
    const r = await provider.getTransactionReceipt(hash);
    return { hash, mined: r !== null, status: r?.status ?? null, nodeError };
}

/** approve-at-buy, exactly as src/bot.ts approveAtBuy calls it (approvePrivately, leg 'sell'). */
async function approveAtBuy(env: Env, dex: DexConfig, token: string, amount: bigint): Promise<Record<string, unknown>> {
    const spender = dex.dexType === 'v3' ? dex.swapRouterAddress : dex.routerAddress;
    const relayMark = relay.mark();
    const logMark = env.logs.length;
    const allowanceBefore = await allowanceOf(token, spender);
    const r = await privateApproval.approvePrivately(env.ctx, token, spender, amount, 'sell', { caller: 'bot.approveAtBuy' });
    const mined = r.kind === 'approved' ? await describeMined(env, r.hash, 'sell') : null;
    return {
        entry: 'approvePrivately (approve-at-buy)',
        kind: r.kind,
        spender,
        amount,
        allowanceBefore,
        allowanceAfter: await allowanceOf(token, spender),
        mined,
        relay: relaySummary(relayMark),
        ops: opsSince(env, logMark),
    };
}

interface ExitPosition {
    dex: DexConfig;
    tokenAddress: string;
    feeTier: number | null;
    ref: PositionRef;
    sellTaxBps?: number;
}

/** The no-double-sell guard's answer, read inside the private sell's lock hold (afterMiss). */
interface GuardRecord {
    /** The wallet lock's holder op seen from inside the guard (the private sell's own hold). */
    lockHolderOp: string | null;
    reconciled: boolean;
    reconOutcome: ReconcileOutcome['outcome'] | null;
    /** The re-read balance (-1 when the reconcile found the attempt included, as fullSellLocked marks it). */
    held: bigint;
}

/**
 * The public fallback's floor decision, as executePublicFallbackSell / executePublicFallbackSellV3 take it (both
 * not exported; plan 24-27 Task 2, D-250): reached only where fullSellLocked reaches the fallback (the guard left
 * tokens held, no late land, not inconclusive); sellQuoteForFloor of the held amount, then floorFromQuote at
 * fallbackSlippagePct(reason) (V3 clamps the percent to 0..99); a failed or 0 quote, or a FloorRefused, is a
 * refusal: nothing is sent and the position stays held. The fallback reads the position's measured sell tax from
 * its live exit state; the replay has none, so the position's sellTaxBps is passed as that state would carry it.
 * Nothing is signed here.
 */
async function fallbackDecision(
    env: Env,
    pos: ExitPosition,
    reason: typeof ROUTINE_REASON | 'anti-rug',
    guard: GuardRecord | null,
): Promise<Record<string, unknown>> {
    if (guard === null) return { reached: false, why: 'the guard did not run' };
    if (guard.reconOutcome === 'included') return { reached: false, why: 'late-land' };
    if (guard.reconOutcome === 'landed-not-ours') return { reached: false, why: 'inconclusive' };
    if (guard.held === 0n) return { reached: false, why: 'zero-held' };
    const v3 = pos.dex.dexType === 'v3';
    const slippagePct = ee.fallbackSlippagePct(reason);
    const pct = v3 ? Math.min(Math.max(0, slippagePct), 99) : slippagePct;
    const position = { dex: pos.dex, tokenAddress: pos.tokenAddress, feeTier: v3 ? pos.feeTier : null, ref: pos.ref, sellTaxBps: pos.sellTaxBps };
    const quote = await ee.sellQuoteForFloor(env.ctx, position, guard.held);
    const base = { reached: true, fallback: v3 ? 'v3' : 'v2', amountIn: guard.held, sellTaxBpsGiven: pos.sellTaxBps ?? null, slippagePct, quote };
    if (quote === null) return { ...base, decision: 'refused', refusedBy: 'no-quote', floor: null };
    try {
        const floor = minOut.floorFromQuote(quote, minOut.pctToBps(pct));
        return { ...base, decision: 'floored', slippageBps: minOut.pctToBps(pct), floor, floorNonZero: floor > 0n, floorAtMostQuote: floor <= quote };
    } catch (e) {
        if (e instanceof minOut.FloorRefused) return { ...base, decision: 'refused', refusedBy: e.code, floor: null };
        throw e;
    }
}

/** What productionExit varies for a case. */
interface ExitOptions {
    /** The capture relay withholds this many private sell attempts (accepted, never forwarded). */
    withhold?: number;
}

/**
 * One exit through the production pieces, in fullSellLocked's order: the routine floor, the exit-time
 * approval in its own acquisition, the requote after an exit-time approval (D-32), the sell builder,
 * the private sell through the chain's strategy with the no-double-sell guard inside its lock hold, the public
 * fallback's floor decision when it would run, then the accounting. The whole exit runs under its give-up
 * signal (exitGiveUpMs, AUD-EXIT-032), as the worker watchdog and the anti-rug dispatch give it.
 */
async function productionExit(
    env: Env,
    pos: ExitPosition,
    reason: typeof ROUTINE_REASON | 'anti-rug',
    amount: bigint,
    opts: ExitOptions = {},
): Promise<ExitRun> {
    const giveUpMs = ee.exitGiveUpMs(env.ctx, reason);
    const giveUp = new AbortController();
    const timer = setTimeout(() => {
        giveUp.abort();
    }, giveUpMs);
    const started = Date.now();
    try {
        const run = await productionExitBody(env, pos, reason, amount, opts, giveUp.signal);
        const elapsedMs = Date.now() - started;
        // No elapsed time is recorded (the two runs are compared byte for byte), only the comparisons.
        run.rec.watchdog = {
            giveUpMs,
            gaveUp: giveUp.signal.aborted,
            endedInsideBound: !giveUp.signal.aborted && elapsedMs < giveUpMs,
            longerThan60s: elapsedMs > 60_000,
        };
        return run;
    } finally {
        clearTimeout(timer);
        relay.withholdNext(0);
    }
}

async function productionExitBody(
    env: Env,
    pos: ExitPosition,
    reason: typeof ROUTINE_REASON | 'anti-rug',
    amount: bigint,
    opts: ExitOptions,
    signal: AbortSignal,
): Promise<ExitRun> {
    const { ctx } = env;
    const leg = ee.exitLegForReason(reason);
    const withholding = opts.withhold !== undefined && opts.withhold > 0;
    const out: Record<string, unknown> = { reason, leg, amountIn: amount, sellTaxBpsGiven: pos.sellTaxBps ?? null, withheldAttempts: opts.withhold ?? 0 };
    const relayMark = relay.mark();
    const logMark = env.logs.length;
    const spender = pos.dex.dexType === 'v3' ? pos.dex.swapRouterAddress : pos.dex.routerAddress;

    // (1) The routine floor from a fresh sell quote of the amount sold, before anything is signed.
    let floor: bigint | null = null;
    if (reason !== 'anti-rug') {
        const f = await ee.routineSellFloor(ctx, pos, amount);
        if (!f.ok) {
            out.notSent = f.cause;
            out.ops = opsSince(env, logMark);
            return { rec: out, finality: () => 'nothing sent' };
        }
        floor = f.floor;
        out.floor = { quote: f.quote, floor: f.floor, slippageBps: f.slippageBps };
    }

    // (2) The exit-time approval, in its own acquisition in the exit's lane.
    const token = new ethers.Contract(pos.tokenAddress, abis.ERC20_ABI, provider);
    const allowanceBefore = await allowanceOf(pos.tokenAddress, spender);
    const approvalMark = relay.mark();
    let approvedAtExit = false;
    await nonceAuthority.withNonceLock(
        ctx.chain.name,
        wallet.address,
        async () => {
            const takeover = txSettle.currentTakeover(ctx.chain.name, wallet.address);
            approvedAtExit = await ee.ensureApproval(token, spender, amount, wallet.address, ctx, takeover, pos.tokenAddress, { reason });
        },
        { ...ee.nonceLockOptsForExit(reason, 'approve'), signal },
    );
    const approvalTxs = relay.txsSince(approvalMark).filter((t) => t.forwarded !== null);
    out.exitApproval = {
        allowanceBefore,
        approvedAtExit,
        allowanceAfter: await allowanceOf(pos.tokenAddress, spender),
        txs: await Promise.all(approvalTxs.map(async (t) => ({ call: describeCall(t.raw), mined: await describeMined(env, t.hash, leg) }))),
    };

    // (3) D-32: after an exit-time approval the routine floor is taken again, right before the sell.
    if (readNow(() => approvedAtExit) && floor !== null) {
        const g = await ee.routineSellFloor(ctx, pos, amount);
        if (!g.ok) {
            out.notSentAfterApproval = g.cause;
            out.relay = relaySummary(relayMark);
            out.ops = opsSince(env, logMark);
            return { rec: out, finality: () => 'no sell sent' };
        }
        floor = g.floor;
        out.requote = { quote: g.quote, floor: g.floor, slippageBps: g.slippageBps };
    }

    // (4) The production sell builder with the private sell's amountOutMin.
    const minOutWei = reason === 'anti-rug' ? ee.ANTIRUG_PRIVATE_MIN_OUT : (floor as bigint);
    const gasLimit = ctx.chain.gas.maxGasLimit;
    const txBuilder =
        pos.dex.dexType === 'v3'
            ? ee.buildV3SellTx(pos.dex, pos.tokenAddress, ctx.chain.wethAddress, wallet.address, amount, pos.feeTier as number, gasLimit, () => minOutWei)
            : ee.buildV2SellTx(pos.dex, pos.tokenAddress, ctx.chain.wethAddress, wallet.address, amount, gasLimit, () => minOutWei);

    // (5) The private sell through the chain's strategy (the capture relay is its relay hop), with fullSellLocked's
    // no-double-sell guard as afterMiss: it runs inside the sell's lock hold when the escalation did not land.
    const sellMark = relay.mark();
    let finality = 'not reported';
    const attempts = ee.privateAttemptBudget(reason);
    const guardBox: { v: GuardRecord | null } = { v: null };
    if (withholding) relay.withholdNext(opts.withhold as number);
    const priv = await ee.submitPrivateSell(
        ctx,
        txBuilder,
        attempts,
        reason === 'anti-rug' ? ctx.chain.antiRug.gasMultiplier : undefined,
        (o) => {
            finality = o.kind;
        },
        { ...ee.nonceLockOptsForExit(reason, 'sell'), signal },
        undefined,
        leg,
        undefined,
        undefined,
        async (missed) => {
            const lockHolderOp = nonceAuthority.nonceLockHolderOp(ctx.chain.name, wallet.address);
            let recon: ReconcileOutcome | null = null;
            if (missed.lastSignedHash && missed.lastNonce != null) {
                const rcfg = reconciliation.buildReconcileConfig(process.env, ctx.chain.gas.maxGasLimit, attempts, 'sell', ctx.chain);
                recon = await reconciliation.reconcileInclusion(
                    missed.lastSignedHash,
                    missed.lastNonce,
                    ctx.wallet,
                    ctx.httpProvider,
                    rcfg.confirmWindowMs,
                    rcfg.pollMs,
                    missed.lastLenderHashes !== undefined && missed.lastLenderHashes.length > 0 ? { lenderHashes: missed.lastLenderHashes } : {},
                );
            }
            const held = recon?.outcome === 'included' ? -1n : ((await token.getFunction('balanceOf')(wallet.address)) as bigint);
            guardBox.v = { lockHolderOp, reconciled: recon !== null, reconOutcome: recon?.outcome ?? null, held };
        },
    );
    relay.withholdNext(0);
    const sellTxs = relay.txsSince(sellMark);
    const lastSigned = sellTxs.length > 0 ? must(sellTxs[sellTxs.length - 1], 'the last signed sell') : null;
    out.privateSell = {
        landed: priv.landed,
        txHash: priv.txHash ?? null,
        lastSignedHash: priv.lastSignedHash ?? null,
        attemptsSigned: sellTxs.length,
        missed: priv.missed ?? null,
    };
    out.signedSell = lastSigned ? describeCall(lastSigned.raw) : null;
    out.attempts = {
        ...compareAttempts(sellTxs.map((t) => t.raw)),
        each: sellTxs.map((t) => ({ call: describeCall(t.raw), withheld: t.withheld, forwarded: t.forwarded !== null })),
    };
    out.guard = guardBox.v;

    // (5b) Not landed: the public fallback's floor decision at the state the guard left (nothing is sent).
    if (!priv.landed) out.fallback = await fallbackDecision(env, pos, reason, guardBox.v);

    // (6) Not landed because the relay refused it: the same production-signed bytes straight to the node, for the
    // on-chain answer. Not when the relay withheld attempts (they were never refused; the fallback comes next).
    let minedHash: string | null = priv.landed && priv.txHash ? priv.txHash : null;
    if (minedHash === null && lastSigned !== null && !withholding) {
        const direct = await sendSignedToNode(lastSigned.raw);
        out.directNodeSend = direct;
        if (direct.mined && direct.status === 1) minedHash = direct.hash;
    }

    // (7) The production accounting on the mined receipt, against the wallet's balance change.
    if (minedHash !== null) {
        const receipt = await provider.getTransactionReceipt(minedHash);
        const decoded = await receiptDecoder.decodeReceipt(minedHash, provider, ctx.chain.wethAddress, wallet.address);
        if (receipt) {
            const bn = receipt.blockNumber;
            const gasPaid = receipt.gasUsed * receipt.gasPrice;
            const nativeDeltaPlusGas = (await provider.getBalance(wallet.address, bn)) - (await provider.getBalance(wallet.address, bn - 1)) + gasPaid;
            const wethDelta = (await wethBalanceAt(bn)) - (await wethBalanceAt(bn - 1));
            const proceeds = pos.dex.dexType === 'v3' ? wethDelta : nativeDeltaPlusGas;
            out.sellReceipt = await describeMined(env, minedHash, leg);
            out.accounting = {
                decoderAmountOut: decoded.amountOut,
                decoderGasCost: decoded.gasCost,
                decoderBlock: decoded.blockNumber,
                proceedsAsset: pos.dex.dexType === 'v3' ? 'WETH' : 'ETH',
                nativeDeltaPlusGasWei: nativeDeltaPlusGas,
                wethDeltaWei: wethDelta,
                gasPaidWei: gasPaid,
                decoderMatchesBalanceChange: decoded.amountOut !== null && BigInt(decoded.amountOut) === proceeds,
                decoderGasMatchesReceipt: decoded.gasCost !== null && BigInt(decoded.gasCost) === gasPaid,
                proceedsAtLeastFloor: floor === null ? null : proceeds >= floor,
                floorBelowProceeds: floor === null ? null : floor < proceeds,
            };
        }
    }
    out.relay = relaySummary(relayMark);
    out.ops = opsSince(env, logMark);
    return { rec: out, finality: () => finality };
}

/** An exit's record, and its sell's finality reading (read after settleRechecks). */
interface ExitRun {
    rec: Record<string, unknown>;
    finality: () => string;
}

/** The exit's record with the sell's inclusion re-check outcome, read after the settle. */
function finalizeExitRecord(run: ExitRun): Record<string, unknown> {
    return { ...run.rec, sellFinality: run.finality() };
}

/**
 * The fee fields of every send the test itself makes (the buys, the WETH wrap and approve): forkSendFees
 * with this file's set base fee as the floor. Repair after the operator's run 1 (2026-11-19): without
 * them ethers capped a test-side send at 2 x the pinned block's base fee + 1 gwei, which at the low-fee
 * pins (every captured V3 rug, every taxed candidate) was below the 10 gwei set for the next block, so
 * the node refused the buy before it ran and those cases never reached their exits. Production sends
 * price themselves (unchanged); they run after the buy's block, whose base fee is the set one.
 */
const testSendFees = () => forkSendFees(provider, FORK_BASE_FEE_WEI);

/** A V3 buy through SwapRouter02 exactInputSingle (WETH in), as 24-04 bought; returns the tokens received. */
async function v3Buy(token: string, fee: number, amountIn: bigint, label: string): Promise<bigint> {
    const weth = new ethers.Contract(WETH, WETH_RW_ABI, wallet);
    const router = new ethers.Contract(V3_SWAP_ROUTER02, V3_ROUTER02_ABI, wallet);
    const tok = new ethers.Contract(token, ERC20_RW_ABI, wallet);
    await ((await weth.getFunction('deposit')({ value: amountIn, ...(await testSendFees()) })) as ethers.ContractTransactionResponse).wait();
    await ((await weth.getFunction('approve')(V3_SWAP_ROUTER02, amountIn, await testSendFees())) as ethers.ContractTransactionResponse).wait();
    const before = (await tok.getFunction('balanceOf')(wallet.address)) as bigint;
    const fees = await testSendFees();
    const buy = await sendAndWait(
        () =>
            router.getFunction('exactInputSingle')(
                { tokenIn: WETH, tokenOut: token, fee, recipient: wallet.address, amountIn, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n },
                { gasLimit: 1_500_000n, ...fees },
            ) as Promise<ethers.TransactionResponse>,
    );
    if (buy.reverted) throw new Error(`${label}: the V3 buy reverted: ${buy.reason ?? 'status 0'}`);
    const held = ((await tok.getFunction('balanceOf')(wallet.address)) as bigint) - before;
    if (held <= 0n) throw new Error(`${label}: the V3 buy delivered no tokens`);
    return held;
}

let nextTradeId = 960_000;
/** A fresh position reference per replayed exit (the floor's per-position state never carries over). */
function freshRef(): PositionRef {
    nextTradeId += 1;
    return positionRef.tradeRef(nextTradeId);
}

// ---------------------------------------------------------------------------------------------------

beforeAll(async () => {
    provider = localForkProvider();
    wallet = forkWallet(provider);
    ee = await import('../../../src/exit/exitEngine.ts');
    chainRegistry = await import('../../../src/chain/index.ts');
    privateApproval = await import('../../../src/submission/privateApproval.ts');
    nonceAuthority = await import('../../../src/infra/concurrency/nonceAuthority.ts');
    txSettle = await import('../../../src/submission/txSettle.ts');
    receiptDecoder = await import('../../../src/submission/receiptDecoder.ts');
    await initForTest();
    positionRef = await import('../../../src/chain/positionRef.ts');
    abis = await import('../../../src/infra/abis.ts');
    reconciliation = await import('../../../src/submission/mev/reconciliation.ts');
    await initForTest();
    minOut = await import('../../../src/submission/minOut.ts');
    relay = new ForkCaptureRelay(provider);
    await relay.start();
}, 120_000);

afterAll(async () => {
    await mayBeMissing(relay)?.stop();
    mayBeMissing(provider)?.destroy();
    try {
        fs.rmSync(TMP_DIR, { recursive: true, force: true });
    } catch {
        /* best-effort: a SQLite handle may still be open on Windows */
    }
});

describe('Post-fix production sell replay (24-16 Task 7; L380, L379; D-28, D-34, D-31, D-32, D-17)', () => {
    it(
        'POSTFIX-LADYS-routine: the V2 routine sell with the fresh-quote floor (production floor, approval, builder, strategy, decoder)',
        { timeout: CASE_TIMEOUT_MS },
        async (ctx) => {
            const f = validateForkFixture<{ tokenAddress: string; pairAddress: string; routerAddress: string; settledForkBlock: number }>(
                fixtureFile('realLaunches/eth-v2-tp.json'),
                ['tokenAddress', 'pairAddress', 'routerAddress', 'settledForkBlock'],
            );
            const forkBlock = await pinFork(provider, f.settledForkBlock, 'POSTFIX-LADYS-routine');
            const fees = await preparePinned();
            const env = buildEnv();
            const held = await v2Buy(wallet, f.tokenAddress, ETH_SNIPE_AMOUNT_WEI, 'POSTFIX-LADYS-routine', await testSendFees());
            const exit = await productionExit(env, { dex: env.v2, tokenAddress: f.tokenAddress, feeTier: null, ref: freshRef() }, ROUTINE_REASON, held);
            await settleRechecks(env);
            recordForkResult(ctx, {
                id: 'POSTFIX-LADYS-routine',
                forkBlock,
                result: { case: 'ladys-routine', token: f.tokenAddress, held, fork: fees, exit: finalizeExitRecord(exit) },
                detail: 'LADYS bought at settledForkBlock; trailing-stop exit through routineSellFloor, ensureApproval, buildV2SellTx, submitPrivateSell (Flashbots strategy, capture relay) and decodeReceipt',
            });
            expect(ctx.task.meta.forkResults?.filter((r) => r.id === 'POSTFIX-LADYS-routine').length).toBe(1);
        },
    );

    it('POSTFIX-V3-routine: the V3 routine sell with the fresh-quote floor (eth-v3-trailing.json)', { timeout: CASE_TIMEOUT_MS }, async (ctx) => {
        const f = validateForkFixture<{ tokenAddress: string; poolAddress: string; feeTier: number; settledForkBlock: number }>(
            fixtureFile('realLaunches/eth-v3-trailing.json'),
            ['tokenAddress', 'poolAddress', 'feeTier', 'settledForkBlock'],
        );
        const forkBlock = await pinFork(provider, f.settledForkBlock, 'POSTFIX-V3-routine');
        const fees = await preparePinned();
        const env = buildEnv();
        const held = await v3Buy(f.tokenAddress, f.feeTier, ETH_SNIPE_AMOUNT_WEI, 'POSTFIX-V3-routine');
        const exit = await productionExit(env, { dex: env.v3, tokenAddress: f.tokenAddress, feeTier: f.feeTier, ref: freshRef() }, ROUTINE_REASON, held);
        await settleRechecks(env);
        recordForkResult(ctx, {
            id: 'POSTFIX-V3-routine',
            forkBlock,
            result: { case: 'v3-routine', token: f.tokenAddress, pool: f.poolAddress, feeTier: f.feeTier, held, fork: fees, exit: finalizeExitRecord(exit) },
            detail: 'PEPE V3 bought at settledForkBlock through SwapRouter02; trailing-stop exit through routineSellFloor (QuoterV2), ensureApproval, buildV3SellTx, submitPrivateSell and decodeReceipt',
        });
        expect(ctx.task.meta.forkResults?.filter((r) => r.id === 'POSTFIX-V3-routine').length).toBe(1);
    });

    it('POSTFIX-HORSE-antirug: after the replayed removal, the anti-rug private sell with amountOutMin 0', { timeout: CASE_TIMEOUT_MS }, async (ctx) => {
        const f = validateForkFixture<{
            tokenAddress: string;
            pairAddress: string;
            routerAddress: string;
            lpRemovalTxHash: string;
            lpRemovalBlock: number;
            forkBlockNumber: number;
        }>(fixtureFile('rugs/eth-v2-horse.json'), ['tokenAddress', 'pairAddress', 'routerAddress', 'lpRemovalTxHash', 'lpRemovalBlock', 'forkBlockNumber']);
        await pinFork(provider, f.lpRemovalBlock, 'POSTFIX-HORSE-antirug (read the removal)');
        const removal = await readRemoteTx(provider, f.lpRemovalTxHash, 'POSTFIX-HORSE-antirug');
        const forkBlock = await pinFork(provider, f.forkBlockNumber, 'POSTFIX-HORSE-antirug');
        const fees = await preparePinned();
        const env = buildEnv();
        const t0 = await blockTimestamp(provider, f.forkBlockNumber);
        await setNextTimestamp(provider, t0 + 1);
        const held = await v2Buy(wallet, f.tokenAddress, ETH_SNIPE_AMOUNT_WEI, 'POSTFIX-HORSE-antirug', await testSendFees());
        // Approve-at-buy right after the buy, before the rug, as the bot does it.
        await setNextTimestamp(provider, t0 + 2);
        const atBuy = await approveAtBuy(env, env.v2, f.tokenAddress, held);
        const replay = await replayTx(provider, removal, { zeroMinsFallback: true, blockPrefixFallback: true });
        const exit = await productionExit(env, { dex: env.v2, tokenAddress: f.tokenAddress, feeTier: null, ref: freshRef() }, 'anti-rug', held);
        await settleRechecks(env);
        recordForkResult(ctx, {
            id: 'POSTFIX-HORSE-antirug',
            forkBlock,
            result: {
                case: 'horse-antirug',
                token: f.tokenAddress,
                held,
                fork: fees,
                approveAtBuy: atBuy,
                removalReplay: replay.mode,
                removalReplayFailedAttempts: replay.failedAttempts,
                removalReplayBlockPrefix: replay.blockPrefix,
                removalReplayFeeSource: replay.feeSource,
                exit: finalizeExitRecord(exit),
            },
            detail: 'HORSE bought at forkBlockNumber, approve-at-buy (approvePrivately), real removal replayed, then the anti-rug exit through ensureApproval, buildV2SellTx with ANTIRUG_PRIVATE_MIN_OUT and submitPrivateSell',
        });
        expect(ctx.task.meta.forkResults?.filter((r) => r.id === 'POSTFIX-HORSE-antirug').length).toBe(1);
    });

    it(
        'POSTFIX-V3RUG-antirug: every captured V3 rug, the anti-rug private V3 sell after the replayed removal (or the acknowledged D-55 gap)',
        { timeout: LOOP_CASE_TIMEOUT_MS },
        async (ctx) => {
            const dir = `${FIXTURES}/rugs`;
            const captured = fs
                .readdirSync(dir)
                .filter((n) => /^eth-v3-.*\.json$/.test(n) && n !== 'eth-v3-CANDIDATE.json' && n !== 'eth-v3-gap-acknowledged.json');
            if (captured.length === 0) {
                const gapFile = `${dir}/eth-v3-gap-acknowledged.json`;
                const gap = fs.existsSync(gapFile)
                    ? (JSON.parse(fs.readFileSync(gapFile, 'utf8')) as { gapAcknowledged?: { date?: string; words?: string } }).gapAcknowledged
                    : undefined;
                if (!gap || typeof gap.words !== 'string' || gap.words.trim() === '' || typeof gap.date !== 'string') {
                    throw new Error(
                        'D-55 V3 rug fixture not captured: no test/fork/fixtures/rugs/eth-v3-<name>.json and no eth-v3-gap-acknowledged.json with the operator words',
                    );
                }
                const horse = validateForkFixture<{ forkBlockNumber: number }>(fixtureFile('rugs/eth-v2-horse.json'), ['forkBlockNumber']);
                recordForkResult(ctx, {
                    id: 'POSTFIX-V3RUG-antirug',
                    forkBlock: horse.forkBlockNumber,
                    result: { case: 'v3-rug', outcome: 'gap-acknowledged', acknowledgedOn: gap.date },
                    detail: 'no V3 rug captured; the operator acknowledged the D-55 gap',
                });
                expect(ctx.task.meta.forkResults?.filter((r) => r.id === 'POSTFIX-V3RUG-antirug').length).toBe(1);
                return;
            }
            let completed = 0;
            for (const name of captured) {
                const f = validateForkFixture<{
                    tokenAddress: string;
                    poolAddress: string;
                    feeTier: number;
                    lpRemovalBlock: number;
                    removalTxHash: string;
                    forkBlockNumber: number;
                }>(`${dir}/${name}`, ['tokenAddress', 'poolAddress', 'feeTier', 'lpRemovalBlock', 'removalTxHash', 'forkBlockNumber']);
                await pinFork(provider, f.lpRemovalBlock, `POSTFIX-V3RUG-antirug ${name} (read the removal)`);
                const removal = await readRemoteTx(provider, f.removalTxHash, `POSTFIX-V3RUG-antirug ${name}`);
                const forkBlock = await pinFork(provider, f.forkBlockNumber, `POSTFIX-V3RUG-antirug ${name}`);
                const fees = await preparePinned();
                const env = buildEnv();
                let stage = 'buy';
                try {
                    const t0 = await blockTimestamp(provider, f.forkBlockNumber);
                    await setNextTimestamp(provider, t0 + 1);
                    const held = await v3Buy(f.tokenAddress, f.feeTier, ETH_SNIPE_AMOUNT_WEI, `POSTFIX-V3RUG-antirug ${name}`);
                    stage = 'approve-at-buy';
                    const atBuy = await approveAtBuy(env, env.v3, f.tokenAddress, held);
                    stage = 'removal-replay';
                    const replay = await replayTx(provider, removal, { zeroMinsFallback: true, blockPrefixFallback: true });
                    const poolLiquidityAfterRemoval = (await new ethers.Contract(f.poolAddress, V3_POOL_RW_ABI, provider).getFunction('liquidity')()) as bigint;
                    stage = 'antirug-exit';
                    const exit = await productionExit(
                        env,
                        { dex: env.v3, tokenAddress: f.tokenAddress, feeTier: f.feeTier, ref: freshRef() },
                        'anti-rug',
                        held,
                    );
                    await settleRechecks(env);
                    recordForkResult(ctx, {
                        id: 'POSTFIX-V3RUG-antirug',
                        forkBlock,
                        result: {
                            case: 'v3-rug',
                            fixture: name,
                            token: f.tokenAddress,
                            pool: f.poolAddress,
                            feeTier: f.feeTier,
                            held,
                            fork: fees,
                            approveAtBuy: atBuy,
                            removalReplay: replay.mode,
                            removalReplayFailedAttempts: replay.failedAttempts,
                            removalReplayBlockPrefix: replay.blockPrefix,
                            removalReplayFeeSource: replay.feeSource,
                            poolLiquidityAfterRemoval,
                            exit: finalizeExitRecord(exit),
                        },
                        detail: 'V3 position bought at forkBlockNumber, approve-at-buy, real removal replayed, then the anti-rug exit through buildV3SellTx with ANTIRUG_PRIVATE_MIN_OUT and submitPrivateSell',
                    });
                    completed++;
                } catch (err) {
                    // Recorded as data with its stage (never hidden); Task 9 classifies it (defect or answer).
                    // A transaction already sent may still be under re-check: let it finish before the next pin.
                    await settleRechecks(env);
                    recordForkResult(ctx, {
                        id: 'POSTFIX-V3RUG-antirug',
                        forkBlock,
                        result: { case: 'v3-rug', fixture: name, outcome: 'error', stage, reason: safeReason(err), fork: fees },
                        detail: 'the replay of this V3 rug stopped before its exit was recorded',
                    });
                }
            }
            expect(ctx.task.meta.forkResults?.filter((r) => r.id === 'POSTFIX-V3RUG-antirug').length).toBe(captured.length);
            expect(completed, 'POSTFIX-V3RUG-antirug: at least one captured V3 rug reached its anti-rug exit').toBeGreaterThan(0);
        },
    );

    it(
        'POSTFIX-TAXED-routine: every taxed candidate, the production V2 builder (fee-on-transfer-safe) with the net-of-tax routine floor',
        { timeout: LOOP_CASE_TIMEOUT_MS },
        async (ctx) => {
            // A missing candidates file fails here by name (FORK_FIXTURE_INVALID <file> (file): missing).
            const candidates = validateForkFixture<{ token: string; pair: string; block: number }[]>(fixtureFile('taxed/eth-v2-taxed-candidates.json'), [
                'token',
                'pair',
                'block',
            ]);
            const quoter = new ethers.Contract(V2_ROUTER, V2_ROUTER_RW_ABI, provider);
            let completed = 0;
            for (const c of candidates) {
                const label = `POSTFIX-TAXED-routine ${c.token}`;
                const forkBlock = await pinFork(provider, c.block, label);
                const fees = await preparePinned();
                const env = buildEnv();
                let quotedBuy: bigint;
                let held: bigint;
                try {
                    quotedBuy = must(
                        ((await quoter.getFunction('getAmountsOut')(TAXED_BUY_ETH, [WETH, c.token])) as bigint[])[1],
                        'the token output of getAmountsOut',
                    );
                    held = await v2Buy(wallet, c.token, TAXED_BUY_ETH, label, await testSendFees());
                } catch (err) {
                    recordForkResult(ctx, {
                        id: 'POSTFIX-TAXED-routine',
                        forkBlock,
                        result: { token: c.token, pair: c.pair, outcome: 'buy-failed', reason: safeReason(err), fork: fees },
                        detail: 'the candidate could not be bought at its block',
                    });
                    continue;
                }
                // The transfer tax measured on the buy (received vs quoted), as 24-04's D-34 check measured it.
                const buyTaxBps = quotedBuy > held ? Number(((quotedBuy - held) * 10000n) / quotedBuy) : 0;
                const exits: Record<string, unknown>[] = [];
                // Two production exits from the same post-buy state: a position carrying this measured tax
                // (passed as its sellTaxBps), and one with no measured tax (the chain maximum, logged
                // exit.sell-tax.assumed-max). Each runs the whole exit: floor, approval, requote, sell.
                const variants: { name: string; sellTaxBps?: number }[] = [{ name: 'measured-tax', sellTaxBps: buyTaxBps }, { name: 'chain-max-tax' }];
                let snapshot = await evmSnapshot(provider);
                for (const [i, v] of variants.entries()) {
                    if (i > 0) {
                        // Back to the post-buy state (evm_revert consumes the snapshot, so it is taken again).
                        await evmRevert(provider, snapshot);
                        snapshot = await evmSnapshot(provider);
                    }
                    try {
                        const exit = await productionExit(
                            env,
                            { dex: env.v2, tokenAddress: c.token, feeTier: null, ref: freshRef(), sellTaxBps: v.sellTaxBps },
                            ROUTINE_REASON,
                            held,
                        );
                        await settleRechecks(env);
                        exits.push({ variant: v.name, chainMaxSellTaxBps: env.ctx.chain.honeypotChecker.maxSellTaxBps, exit: finalizeExitRecord(exit) });
                    } catch (err) {
                        exits.push({ variant: v.name, outcome: 'error', reason: safeReason(err) });
                        // A transaction this exit already sent may still be under re-check: let it finish first.
                        await settleRechecks(env);
                    }
                }
                recordForkResult(ctx, {
                    id: 'POSTFIX-TAXED-routine',
                    forkBlock,
                    result: { token: c.token, pair: c.pair, held, quotedBuy, buyTaxBps, fork: fees, exits },
                    detail: 'bought 0.05 ETH; two trailing-stop exits from the same post-buy state (measured tax, chain maximum tax) through routineSellFloor (net of tax), ensureApproval, buildV2SellTx, submitPrivateSell and decodeReceipt',
                });
                if (exits.some((x) => x.exit !== undefined)) completed++;
            }
            expect(ctx.task.meta.forkResults?.filter((r) => r.id === 'POSTFIX-TAXED-routine').length).toBe(candidates.length);
            expect(completed, 'POSTFIX-TAXED-routine: at least one taxed candidate was bought and sold through the production exit').toBeGreaterThan(0);
        },
    );

    it(
        'GAPFIX-LADYS-withheld: the later private attempts on the real LADYS pool (attempt 2 rebuilt; a missed escalation, its guard and the fallback floor)',
        { timeout: LOOP_CASE_TIMEOUT_MS },
        async (ctx) => {
            const f = validateForkFixture<{ tokenAddress: string; settledForkBlock: number }>(fixtureFile('realLaunches/eth-v2-tp.json'), [
                'tokenAddress',
                'settledForkBlock',
            ]);
            const forkBlock = await pinFork(provider, f.settledForkBlock, 'GAPFIX-LADYS-withheld');
            const fees = await preparePinned();
            const env = buildEnv();
            const held = await v2Buy(wallet, f.tokenAddress, ETH_SNIPE_AMOUNT_WEI, 'GAPFIX-LADYS-withheld', await testSendFees());
            // Approve-at-buy before the snapshot, so neither exit signs an approval and each exit's withheld attempts are
            // its sell's (the relay forwards repeated bytes again once the node's state is replaced, AUD-TESTI-038).
            const atBuy = await approveAtBuy(env, env.v2, f.tokenAddress, held);
            const budget = ee.privateAttemptBudget(ROUTINE_REASON);
            // Two trailing-stop exits from the same post-approval state: the relay withholds the first private attempt
            // (attempt 2 is rebuilt with its own deadline and lands), then every attempt (the escalation misses; the
            // guard runs inside the sell's lock hold; the V2 fallback's floor is taken at the net-of-tax quote).
            const variants: { name: string; withhold: number }[] = [
                { name: 'first-attempt-withheld', withhold: 1 },
                { name: 'every-attempt-withheld', withhold: budget },
            ];
            const exits: Record<string, unknown>[] = [];
            let snapshot = await evmSnapshot(provider);
            for (const [i, v] of variants.entries()) {
                if (i > 0) {
                    await evmRevert(provider, snapshot);
                    snapshot = await evmSnapshot(provider);
                }
                try {
                    const exit = await productionExit(
                        env,
                        { dex: env.v2, tokenAddress: f.tokenAddress, feeTier: null, ref: freshRef() },
                        ROUTINE_REASON,
                        held,
                        { withhold: v.withhold },
                    );
                    await settleRechecks(env);
                    exits.push({ variant: v.name, exit: finalizeExitRecord(exit) });
                } catch (err) {
                    exits.push({ variant: v.name, outcome: 'error', reason: safeReason(err) });
                    // A transaction this exit already sent may still be under re-check: let it finish first.
                    await settleRechecks(env);
                }
            }
            recordForkResult(ctx, {
                id: 'GAPFIX-LADYS-withheld',
                forkBlock,
                result: { case: 'ladys-withheld', token: f.tokenAddress, held, fork: fees, privateAttemptBudget: budget, approveAtBuy: atBuy, exits },
                detail: 'LADYS bought at settledForkBlock, approve-at-buy, then two trailing-stop exits from the same state with the capture relay withholding the first private attempt, then every attempt',
            });
            expect(ctx.task.meta.forkResults?.filter((r) => r.id === 'GAPFIX-LADYS-withheld').length).toBe(1);
            expect(
                exits.filter((x) => x.exit !== undefined).map((x) => x.variant),
                'GAPFIX-LADYS-withheld: both exits reached their record',
            ).toEqual(variants.map((v) => v.name));
        },
    );

    it('POSTFIX-APPROVAL: approve-at-buy for a fresh position (approvePrivately, the routine leg)', { timeout: CASE_TIMEOUT_MS }, async (ctx) => {
        const f = validateForkFixture<{ tokenAddress: string; settledForkBlock: number }>(fixtureFile('realLaunches/eth-v2-tp.json'), [
            'tokenAddress',
            'settledForkBlock',
        ]);
        const forkBlock = await pinFork(provider, f.settledForkBlock, 'POSTFIX-APPROVAL');
        const fees = await preparePinned();
        const env = buildEnv();
        const held = await v2Buy(wallet, f.tokenAddress, ETH_SNIPE_AMOUNT_WEI, 'POSTFIX-APPROVAL', await testSendFees());
        const atBuy = await approveAtBuy(env, env.v2, f.tokenAddress, held);
        await settleRechecks(env);
        recordForkResult(ctx, {
            id: 'POSTFIX-APPROVAL',
            forkBlock,
            result: { case: 'approve-at-buy', token: f.tokenAddress, held, fork: fees, allowanceEqualsHeld: atBuy.allowanceAfter === held, approval: atBuy },
            detail: 'LADYS bought at settledForkBlock; approvePrivately(token, V2 router, held, sell) as bot.approveAtBuy calls it, sent through the Flashbots strategy and the capture relay',
        });
        expect(ctx.task.meta.forkResults?.filter((r) => r.id === 'POSTFIX-APPROVAL').length).toBe(1);
    });
});
