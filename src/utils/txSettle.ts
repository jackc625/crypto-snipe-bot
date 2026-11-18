// src/utils/txSettle.ts
// Phase 24 plan 24-12 Task 10 (D-04, D-05; OD-54; review concerns L289 and L290 @0b6e6a0): the one
// settle helper of a public transaction sent inside the wallet nonce lock. Every public wait inside
// withNonceLock (the passthrough strategy, the deliberate public buy, the exit approvals and the public
// fallback sell, and 24-16's approvals) settles through settleUnderLock, which:
//   - waits for a receipt of ANY hash signed at the nonce, bounded by PUBLIC_TX_WAIT_MS per send;
//   - decides the outcome from chain truth, never from an ethers wait() error (ethers 6.16.0 returns a
//     contract-method send as a ContractTransactionResponse that cannot see a replacement at all): a
//     receipt of one of its hashes is its outcome (status 1 mined, status 0 reverted); a nonce consumed
//     by a transaction it did not sign is found by a bounded block scan, and our own repriced copy of the
//     same transaction (same target, calldata and value) is our outcome under that copy's hash;
//   - while the nonce is still pending at the bound, resends it on the same nonce with the bid
//     replacementBid gives (both fee fields at least 12.5% higher on an EIP-1559 market, the one gas
//     price on a legacy one, capped by the leg's ceilings), each replacement's hash handed to the
//     caller's onSigned BEFORE it is broadcast (a throwing onSigned sends nothing), and alerts;
//   - when the ceiling blocks a valid replacement, keeps the lock (D-05): the wallet is marked stuck
//     (nonceAuthority.markWalletStuck, reported by GET /api/health), alerted at most once per
//     10 x PUBLIC_TX_WAIT_MS, re-checked every block with a replacement retried whenever one fits, and
//     on settling the mark is cleared and a recovery alert sent.
// It never returns while the nonce is unsettled, so the caller never releases the lock on an unsettled
// nonce. It signs only with `signer`, an explicit parameter: the signer of the caller's own lock (the
// caller awaits it inside withNonceLock(<that signer>.address, ...)), passed as a parameter so the signing
// census can tie the replacement site to the caller's lock key; it refuses to sign when that lock is not held.

import type { JsonRpcProvider, TransactionReceipt, Wallet } from 'ethers';
import { formatUnits, keccak256 } from 'ethers';
import type { ChainContext } from '../chainRegistry';
import type { FeeLeg, StrategyChainConfig } from './mevStrategies/types';
import {
  buildReconcileConfig,
  capFeeToCeiling,
  feeMarketBaseWei,
  gasPriceCeiling,
  latestFeeMarket,
  replacementBid,
  type FeeBid,
  type FeeMarket,
  type ReconcileLogger,
} from './mevStrategies/reconciliation';
import { clearWalletStuck, currentNonceLockScope, markWalletStuck } from './nonceAuthority';
import { readEnvNumber } from './envNumber';
import { rpcTimeoutMs } from './boundedRequest';
import { withTimeout } from './withTimeout';
import { sendChainAlert, sendCtxAlert } from './notifier';
import { logger } from './logger';

const log = logger.child({ module: 'tx-settle' });

/** What settleUnderLock needs of the caller's chain context (a ChainContext satisfies it). */
export interface SettleContext {
  chain: StrategyChainConfig & { displayName?: string; blockTimeMs?: number };
  httpProvider: JsonRpcProvider;
  log?: ReconcileLogger;
}

/** The sent transaction, as ethers returns it from a send (a TransactionResponse has every field). */
export interface SentTransaction {
  hash: string;
  nonce: number;
  to: string | null;
  data: string;
  value: bigint;
  gasLimit: bigint;
  chainId: bigint;
  type: number | null;
  maxFeePerGas?: bigint | null;
  maxPriorityFeePerGas?: bigint | null;
  gasPrice?: bigint | null;
}

export interface SettleOptions {
  /**
   * The caller's write-ahead record (24-10's buy intent hook): called synchronously with each
   * replacement's hash, its nonce and its validity window BEFORE the replacement is broadcast. A throw
   * sends nothing (the settle keeps waiting on the hashes it already has, with the lock held).
   */
  onSigned?: (hash: string, nonce: number, validity: { deadlineTs?: number }) => void;
  /** The swap deadline the transaction carries (a replacement keeps the same calldata), if any. */
  deadlineTs?: number;
  /** The operator alert channel (default: the chain's Telegram alert, sendCtxAlert or sendChainAlert). */
  alert?: (msg: string) => Promise<void>;
  /** A short name of what is settling, for logs and alerts (default 'transaction'). */
  what?: string;
}

/** How a settle ended; the nonce is settled in every case. */
export type SettleOutcome =
  /** A status-1 receipt for `hash`, one of ours (the original, a replacement, or our own repriced copy). */
  | { kind: 'mined'; hash: string; receipt: TransactionReceipt; replaced: boolean }
  /** A status-0 receipt for `hash`, one of ours: gas paid, nothing executed. */
  | { kind: 'reverted'; hash: string; receipt: TransactionReceipt }
  /** The nonce was consumed by a transaction that is not ours (`hash` null when the scan could not find it). */
  | { kind: 'nonce-consumed'; nonce: number; hash: string | null; receipt: TransactionReceipt | null };

/** The settle bound of one send (PUBLIC_TX_WAIT_MS), read per settle. */
export function publicTxWaitMs(): number {
  return readEnvNumber('PUBLIC_TX_WAIT_MS');
}

/** The longest block range the consumed-nonce scan reads back from the head. */
const MAX_SCAN_BLOCKS = 256;
/** Scans in a row that may find no transaction at the consumed nonce before the settle stops looking. */
const MAX_EMPTY_SCANS = 3;

const sameAddr = (a: string | null | undefined, b: string | null | undefined): boolean => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();

function bidOf(sent: SentTransaction): FeeBid {
  if (sent.type === 2 || (sent.maxFeePerGas != null && sent.gasPrice == null)) {
    return { maxFeePerGas: BigInt(sent.maxFeePerGas ?? 0n), maxPriorityFeePerGas: BigInt(sent.maxPriorityFeePerGas ?? 0n) };
  }
  return { gasPrice: BigInt(sent.gasPrice ?? 0n) };
}

function gwei(x: bigint): string {
  return formatUnits(x, 'gwei');
}

function bidText(b: FeeBid): string {
  return 'gasPrice' in b ? `gasPrice ${gwei(b.gasPrice)} gwei` : `maxFee ${gwei(b.maxFeePerGas)} gwei, tip ${gwei(b.maxPriorityFeePerGas)} gwei`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => {
    const t = setTimeout(r, ms);
    if (typeof t.unref === 'function') t.unref();
  });
}

/** One bounded RPC read; a failure is logged and read as `undefined` (the settle keeps the lock and tries again). */
async function bounded<T>(sink: ReconcileLogger, what: string, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await withTimeout(fn, rpcTimeoutMs(), what);
  } catch (err) {
    sink.warn({ op: 'tx.settle.read-failed', what, err }, `Settle read failed (${what}); retrying at the next check with the lock held`);
    return undefined;
  }
}

/** The bid this settle would sign now with no previous one, capped by the leg's total ceiling. */
async function marketBid(ctx: SettleContext, sink: ReconcileLogger, market: FeeMarket, ceilingWei: bigint): Promise<FeeBid | undefined> {
  if (market.kind === 'legacy') return capFeeToCeiling({ gasPrice: market.gasPriceWei }, ceilingWei);
  const feeData = await bounded(sink, 'fee data', () => ctx.httpProvider.getFeeData());
  if (feeData === undefined) return undefined;
  const tip = feeData.maxPriorityFeePerGas ?? 0n;
  return capFeeToCeiling({ maxFeePerGas: 2n * market.baseFeeWei + tip, maxPriorityFeePerGas: tip }, ceilingWei);
}

/**
 * Settle a public transaction sent by `signer` inside its wallet lock (see the file header). `leg` prices
 * any replacement (its total ceiling <PREFIX>_MAX_GAS_PRICE_GWEI, or the anti-rug one; its tip
 * ceiling). Returns only once the nonce is settled.
 */
export async function settleUnderLock(sent: SentTransaction, signer: Wallet, ctx: SettleContext, leg: FeeLeg, opts: SettleOptions = {}): Promise<SettleOutcome> {
  const sink: ReconcileLogger = ctx.log ?? log;
  const wallet = signer.address;
  const nonce = sent.nonce;
  const what = opts.what ?? 'transaction';
  const alert = async (msg: string): Promise<void> => {
    try {
      if (opts.alert) await opts.alert(msg);
      else if (ctx.chain.displayName) await sendCtxAlert(ctx as unknown as ChainContext, msg);
      else await sendChainAlert(`[${ctx.chain.name.toUpperCase()}]`, msg);
    } catch (err) {
      sink.warn({ op: 'tx.settle.alert-failed', err }, 'Settle alert could not be sent');
    }
  };
  const boundMs = publicTxWaitMs();
  const pollMs = Math.max(500, Math.min(ctx.chain.blockTimeMs ?? 12_000, 12_000));
  const feeMarket: 'eip1559' | 'legacy' = ctx.chain.gas.type;
  const hashes: string[] = [sent.hash];
  let lastBid: FeeBid = bidOf(sent);
  let waitStart = Date.now();
  const startBlock = (await bounded(sink, 'block number', () => ctx.httpProvider.getBlockNumber())) ?? null;
  let stuckSince: number | null = null;
  /** True while the ceiling blocks a valid replacement: the settle re-tries one every block. */
  let blocked = false;
  let lastStuckAlertAt: number | null = null;
  let emptyScans = 0;
  /** The hashes signed at this nonce, for log lines (each element under a named hash field). */
  const signedList = (): Array<{ hash: string }> => hashes.map((hash) => ({ hash }));

  const finish = async (outcome: SettleOutcome): Promise<SettleOutcome> => {
    if (stuckSince !== null) {
      clearWalletStuck(wallet);
      const msg =
        `*[WALLET RECOVERED]* ${ctx.chain.name}: nonce ${nonce} of wallet \`${wallet}\` settled (${outcome.kind}${'hash' in outcome && outcome.hash ? ` ${outcome.hash}` : ''}) ` +
        `after ${Math.round((Date.now() - stuckSince) / 1000)} s stuck; the wallet lock is released and the wallet signs again.`;
      sink.info({ op: 'tx.stuck.recovered', chain: ctx.chain.name, wallet, nonce, outcome: outcome.kind, stuckMs: Date.now() - stuckSince }, msg);
      await alert(msg);
    }
    sink.info({ op: 'tx.settle.settled', chain: ctx.chain.name, wallet, nonce, outcome: outcome.kind, hash: 'hash' in outcome ? outcome.hash : null, signed: signedList(), what }, `Settled ${what} at nonce ${nonce}: ${outcome.kind}`);
    return outcome;
  };

  /** The transaction that consumed the nonce, from a bounded scan of the blocks since the send. */
  const findConsumer = async (head: number): Promise<{ hash: string; ours: boolean } | null> => {
    const from = Math.max(0, (startBlock ?? head) - 3, head - MAX_SCAN_BLOCKS);
    for (let n = head; n >= from; n--) {
      const block = await bounded(sink, `block ${n}`, () => ctx.httpProvider.getBlock(n, true));
      if (!block) continue;
      for (const tx of block.prefetchedTransactions) {
        if (!sameAddr(tx.from, wallet) || tx.nonce !== nonce) continue;
        const ours = sameAddr(tx.to, sent.to) && String(tx.data).toLowerCase() === String(sent.data).toLowerCase() && BigInt(tx.value) === BigInt(sent.value);
        return { hash: tx.hash, ours };
      }
    }
    return null;
  };

  /** Sign and send one same-nonce replacement at `bid`; true once it was broadcast. */
  const sendReplacement = async (bid: FeeBid): Promise<boolean> => {
    const scope = currentNonceLockScope(wallet);
    if (scope === null || !scope.isActive()) {
      throw new Error(`settleUnderLock: the wallet lock of ${wallet} is not held by this settle; a replacement at nonce ${nonce} is never signed outside it`);
    }
    const raw = await signer.signTransaction({
      type: 'gasPrice' in bid ? 0 : 2,
      chainId: sent.chainId,
      nonce,
      to: sent.to,
      data: sent.data,
      value: sent.value,
      gasLimit: sent.gasLimit,
      ...bid,
    });
    const hash = keccak256(raw);
    try {
      opts.onSigned?.(hash, nonce, { deadlineTs: opts.deadlineTs });
    } catch (err) {
      const msg = `*[TX NOT REPLACED]* ${ctx.chain.name}: the ${what} at nonce ${nonce} (${hashes[hashes.length - 1]}) is still unmined, and its replacement could not be recorded before broadcast (${err instanceof Error ? err.message : String(err)}); nothing was sent. The wallet lock is kept; the next check tries again.`;
      sink.error({ op: 'tx.replace.record-failed', chain: ctx.chain.name, wallet, nonce, hash, err }, msg);
      await alert(msg);
      return false;
    }
    hashes.push(hash);
    const sentOk = await bounded(sink, 'broadcast replacement', () => ctx.httpProvider.broadcastTransaction(raw));
    if (sentOk === undefined) return false;
    const prev = lastBid;
    lastBid = bid;
    const msg =
      `*[TX REPLACED]* ${ctx.chain.name}: the ${what} at nonce ${nonce} was unmined after ${Math.round((Date.now() - waitStart) / 1000)} s; ` +
      `resent on the same nonce as ${hash} at ${bidText(bid)} (was ${bidText(prev)}). The wallet lock is kept until the nonce settles.`;
    blocked = false;
    sink.warn({ op: 'tx.replaced.stuck', chain: ctx.chain.name, wallet, nonce, hash, prevSignedTxHash: hashes[hashes.length - 2], bid: bidText(bid), previousBid: bidText(prev), leg }, msg);
    await alert(msg);
    waitStart = Date.now();
    return true;
  };

  for (;;) {
    // Chain truth, nonce first: a receipt mined between the two reads is then seen as ours.
    const latest = await bounded(sink, 'latest nonce', () => ctx.httpProvider.getTransactionCount(wallet, 'latest'));
    for (const h of hashes) {
      const r = await bounded(sink, `receipt ${h}`, () => ctx.httpProvider.getTransactionReceipt(h));
      if (r) return finish(r.status === 1 ? { kind: 'mined', hash: h, receipt: r, replaced: h !== sent.hash } : { kind: 'reverted', hash: h, receipt: r });
    }
    if (latest !== undefined && latest > nonce) {
      const head = await bounded(sink, 'block number', () => ctx.httpProvider.getBlockNumber());
      const found = head === undefined ? null : await findConsumer(head);
      if (found) {
        const r = await bounded(sink, `receipt ${found.hash}`, () => ctx.httpProvider.getTransactionReceipt(found.hash));
        if (r && found.ours) {
          hashes.push(found.hash);
          sink.info({ op: 'tx.settle.repriced-landed', chain: ctx.chain.name, wallet, nonce, hash: found.hash, signedTxHash: sent.hash }, `Our ${what} at nonce ${nonce} landed under a repriced copy ${found.hash} (same target, calldata and value)`);
          return finish(r.status === 1 ? { kind: 'mined', hash: found.hash, receipt: r, replaced: true } : { kind: 'reverted', hash: found.hash, receipt: r });
        }
        if (r) {
          sink.warn({ op: 'tx.settle.nonce-consumed', chain: ctx.chain.name, wallet, nonce, hash: found.hash, signed: signedList() }, `Nonce ${nonce} was consumed by ${found.hash}, which is not our ${what}`);
          return finish({ kind: 'nonce-consumed', nonce, hash: found.hash, receipt: r });
        }
      } else if (head !== undefined) {
        emptyScans += 1;
        if (emptyScans >= MAX_EMPTY_SCANS) {
          sink.warn({ op: 'tx.settle.nonce-consumed', chain: ctx.chain.name, wallet, nonce, hash: null, signed: signedList() }, `Nonce ${nonce} was consumed, and no transaction at it was found in the last ${MAX_SCAN_BLOCKS} blocks`);
          return finish({ kind: 'nonce-consumed', nonce, hash: null, receipt: null });
        }
      }
    } else if (Date.now() - waitStart >= boundMs || blocked) {
      // Still pending at the bound (or stuck at the ceiling: re-tried every block).
      await tryReplace();
    }
    await sleep(pollMs);
  }

  async function tryReplace(): Promise<void> {
    let ceiling: { wei: bigint; knob: string };
    let tipCeilingWei: bigint;
    try {
      ceiling = gasPriceCeiling(ctx.chain, leg);
      tipCeilingWei = buildReconcileConfig(process.env, ctx.chain.gas.maxGasLimit, 1, leg, ctx.chain).maxPriorityFeeCeilingWei;
    } catch (err) {
      sink.error({ op: 'tx.replace.config-failed', chain: ctx.chain.name, wallet, nonce, err }, 'The replacement ceilings could not be read; waiting with the lock held');
      return;
    }
    let market: FeeMarket;
    try {
      market = await latestFeeMarket(ctx, { logSink: sink });
    } catch {
      return; // logged by latestFeeMarket; the next check tries again with the lock held
    }
    const bidNow = await marketBid(ctx, sink, market, ceiling.wei);
    if (bidNow === undefined) return;
    const r = feeMarketBaseWei(market) > ceiling.wei
      ? ({ kind: 'below-bump', field: feeMarket === 'legacy' ? 'gasPrice' : 'maxFeePerGas', neededWei: feeMarketBaseWei(market), capWei: ceiling.wei } as const)
      : replacementBid(lastBid, bidNow, { tipWei: tipCeilingWei, totalWei: ceiling.wei }, feeMarket);
    if (r.kind === 'bid') {
      await sendReplacement(r.bid);
      return;
    }
    // D-05: the ceiling blocks a valid replacement. Keep the lock; the wallet is quarantined, visibly.
    const knob = r.field === 'maxPriorityFeePerGas' ? (leg === 'buy' ? 'MEV_BUY_MAX_PRIORITY_FEE_GWEI' : 'MEV_SELL_MAX_PRIORITY_FEE_GWEI') : ceiling.knob;
    const now = Date.now();
    blocked = true;
    if (stuckSince === null) stuckSince = now;
    const reason = `a valid replacement needs ${r.field} at least ${gwei(r.neededWei)} gwei, above ${knob} (${gwei(r.capWei)} gwei)`;
    markWalletStuck(wallet, { chain: ctx.chain.name, nonce, hash: hashes[hashes.length - 1], since: stuckSince, reason });
    if (lastStuckAlertAt === null || now - lastStuckAlertAt >= 10 * boundMs) {
      lastStuckAlertAt = now;
      const msg =
        `*[WALLET STUCK]* ${ctx.chain.name}: the ${what} at nonce ${nonce} (${hashes[hashes.length - 1]}) of wallet \`${wallet}\` is unmined after ` +
        `${Math.round((now - waitStart) / 1000)} s and cannot be replaced: ${reason}. The wallet lock is KEPT (D-05): no other buy or sell ` +
        `signs on this wallet until the nonce settles; their lock waits fail with an alert naming this nonce. The bot re-checks every block and ` +
        `replaces it as soon as a valid bump fits, and recovers by itself when it mines. Options: wait, or stop the bot, raise ${knob} and restart.`;
      sink.error({ op: 'tx.stuck.ceiling', chain: ctx.chain.name, wallet, nonce, hash: hashes[hashes.length - 1], knob, field: r.field, neededWei: r.neededWei.toString(), capWei: r.capWei.toString(), leg }, msg);
      await alert(msg);
    }
  }
}
