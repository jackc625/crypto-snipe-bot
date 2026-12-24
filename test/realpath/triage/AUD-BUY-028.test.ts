// test/realpath/triage/AUD-BUY-028.test.ts
// Phase 23 plan 23-06 Task 3 (AUDIT-02): AUD-BUY-028, the liquidity-lock gate passed on any
// active lock, however small a share of the LP tokens it covered. src/utils/safetyProviders/
// unicrypt.ts passed when locks.some(unlock_date > now) and mudra.ts when locks.some(unlockDate >
// now); neither read the locked amount or compared it with the LP supply. (goplus.ts never read
// holder.percent either; on base and Arbitrum, the GoPlus lock chains, every V2 launch was skipped
// first by AUD-BUY-016 until plan 24-11 Task 9.)
//
// Proof on the real path: an ordinary V2 launch through the real listener and safety bank, with
// the lock providers answering in their own shapes, for this pair, the case's locks. Measured: the
// lock gate's own decision (checks.locked on the bot's "Safety checks failed, skipping" line, or
// passed when the bot bought, since a buy means every gate passed), whether every OTHER gate on
// that line passed, and whether the bot bought. Correct: the lock gate refuses a lock that covers a
// sliver of the LP, and it is the only gate that refuses. Reading only "did the bot buy" (review
// WR-14) let any other gate refusing this ordinary launch read "looks fixed".
//
// Fixed by plan 24-11 Task 10 (OD-30, D-14, D-15): the gate asks every lock provider of the chain
// (its lock provider, and GoPlus where GoPlus is its token-security provider), reads in our own
// code the LP totalSupply, each named locker's LP balanceOf and the burn addresses' balances, and
// passes only if computeLockedShare (src/utils/safetyProviders/lockShare.ts) reaches LP_LOCK_MIN_PCT
// (80) of the supply: active locks only, a lock with no reported amount, unlock time or locker
// counts 0, the maximum across providers per locker, capped at its on-chain balance, plus burns.
//
// How each case serves the lock data (plan check round 1): the scenario's own provider routes
// (harnessState().httpRoutes) are wrapped for this pair (Unicrypt and Mudra) and this token
// (GoPlus), in each provider's own answer shape; the pair's LP balanceOf answers come from the case
// (FakeNode.setRead on the pair), with totalSupply the scenario's own. The scenario's lock custodian
// (sc.lpLockCustodian, the chain's Unicrypt / UNCX UniLockerV2 from the registry allowlist) is the
// locker the Unicrypt reports are counted against and the holder the GoPlus answers name. Since the
// fix, the original two claims' cases answer the 1 percent lock from every provider the gate asks
// (Unicrypt or Mudra, and GoPlus): the setup fact "the providers report a lock of 1 percent" stays
// true now that GoPlus is asked too. Each measurement is taken, and a buy the bot sent is landed
// and armed, before the labelled assertion, so a reversed fix fails on the label with nothing left
// running.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { formatUnits } from 'ethers';
import { encodeResult, harnessState, type HttpReply, type HttpRequestInfo } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { must } from '../../helpers/must.ts';

const UNICRYPT = 'https://api.unicrypt.network/api/v2/locker/pair/';
const MUDRA = 'https://api.mudra.website/api/v1/locker/pair/';
const GOPLUS = 'https://api.gopluslabs.io/api/v1/token_security/';
const DAY = 86_400;

function logged(msg: string): Array<Record<string, unknown> | undefined> {
    return recordedLogs()
        .filter((l) => l.msg === msg)
        .map((l) => l.obj);
}

async function stepUntilOrFor(pred: () => boolean, windowMs: number): Promise<void> {
    const end = Date.now() + windowMs;
    while (!pred() && Date.now() < end) await stepFor(500);
}

/** The pair's LP totalSupply as the scenario's node answers it. */
async function lpSupply(sc: Scenario<'v2'>): Promise<bigint> {
    const reply = (await sc.node.handle({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: sc.pair, data: '0x18160ddd' }, 'latest'] })) as {
        result?: string;
    };
    return BigInt(must(reply.result, 'reply.result'));
}

/** Basis points of the LP supply, in base units, rounded up (so a case of X percent holds at least X percent). */
const share = (supply: bigint, bps: number): bigint => (supply * BigInt(bps) + 9_999n) / 10_000n;

interface LockCase {
    /** Unicrypt locks for this pair: share of the LP in bps, unlock time relative to now (s). */
    unicrypt?: Array<{ id: number; bps: number; unlockInS: number }>;
    /** Mudra locks for this pair. */
    mudra?: Array<{ bps: number; unlockInS: number }>;
    /** GoPlus lp_holders for the token (each a locked holder with one locked_detail); [] = none listed. */
    goplus?: Array<{ holder: string; bps: number; endInS: number }>;
    /** The pair's LP balanceOf per holder (lowercase), in bps of the supply; everyone else 0. */
    custody: Record<string, number>;
}

/** Wrap the scenario's provider routes and the pair's LP balance reads with the case's lock data. */
async function programLocks(sc: Scenario<'v2'>, c: LockCase): Promise<bigint> {
    const supply = await lpSupply(sc);
    const now = (): number => Math.floor(Date.now() / 1000);
    const wrap = (
        prefix: string,
        answer: (req: HttpRequestInfo, original: (r: HttpRequestInfo) => HttpReply | Promise<HttpReply>) => HttpReply | Promise<HttpReply>,
    ): void => {
        const route = harnessState().httpRoutes.find((r) => r.prefix.startsWith(prefix));
        if (!route) throw new Error(`programLocks: the scenario has no ${prefix} route`);
        const original = route.handler;
        route.handler = (req) => answer(req, original);
    };
    if (c.unicrypt) {
        const locks = c.unicrypt;
        wrap(UNICRYPT, (req, original) =>
            req.url.toLowerCase().startsWith(`${UNICRYPT}${sc.pair.toLowerCase()}?`)
                ? { data: { locks: locks.map((l) => ({ id: l.id, unlock_date: now() + l.unlockInS, amount: share(supply, l.bps).toString() })) } }
                : original(req),
        );
    }
    if (c.mudra) {
        const locks = c.mudra;
        wrap(MUDRA, (req, original) =>
            req.url.toLowerCase() === `${MUDRA}${sc.pair.toLowerCase()}`
                ? { data: { data: { locks: locks.map((l) => ({ unlockDate: now() + l.unlockInS, amount: share(supply, l.bps).toString() })) } } }
                : original(req),
        );
    }
    if (c.goplus) {
        const holders = c.goplus;
        wrap(GOPLUS, async (req, original) => {
            const reply = await original(req);
            const result = (reply.data as { result?: Record<string, Record<string, unknown>> }).result ?? {};
            const entry = result[sc.token.toLowerCase()];
            if (!entry) return reply;
            const copy = JSON.parse(JSON.stringify(reply.data)) as { result: Record<string, Record<string, unknown>> };
            must(copy.result[sc.token.toLowerCase()], 'copy.result[sc.token.toLowerCase()]').lp_holders = holders.map((h) => {
                const amount = formatUnits(share(supply, h.bps), 18);
                return {
                    address: h.holder.toLowerCase(),
                    tag: 'locker',
                    is_contract: 1,
                    balance: amount,
                    percent: String(h.bps / 10_000),
                    is_locked: 1,
                    locked_detail: [{ amount, end_time: String(now() + h.endInS), opt_time: String(now()) }],
                };
            });
            return { ...reply, data: copy };
        });
    }
    const custody = Object.fromEntries(Object.entries(c.custody).map(([k, v]) => [k.toLowerCase(), share(supply, v)]));
    sc.node.setRead(sc.pair, 'balanceOf(address)', ({ args }) => encodeResult(['uint256'], [custody[String(args[0]).toLowerCase()] ?? 0n]));
    return supply;
}

/**
 * Re-answer the scenario's own lock route for its pair with every lock's amount divided by 100 (the
 * original claims' setup), and, since plan 24-11 Task 10, the GoPlus report for the token the same
 * way. Everything else about the answers (shape, unlock date, 404 for other pairs) is the scenario's.
 * Returns the full and the answered amounts the lock route gave for the pair.
 */
async function lockOnePercent(
    sc: Scenario<'v2'>,
    prefix: string,
    locksOf: (data: unknown) => Array<Record<string, unknown>>,
): Promise<{ full: bigint; answered: bigint }> {
    const route = harnessState().httpRoutes.find((r) => r.prefix === prefix);
    if (!route) throw new Error(`lockOnePercent: the scenario has no ${prefix} route`);
    const original = route.handler;
    const probeUrl = prefix === UNICRYPT ? `${UNICRYPT}${sc.pair.toLowerCase()}?chainId=${sc.ctx.chain.chainId}` : `${MUDRA}${sc.pair.toLowerCase()}`;
    const full = await original({ method: 'get', url: probeUrl, data: undefined, config: {} });
    const fullLocks = locksOf(full.data);
    expect(fullLocks).toHaveLength(1);
    const fullAmount = BigInt(String(must(fullLocks[0], 'fullLocks[0]').amount));
    route.handler = async (req: HttpRequestInfo): Promise<HttpReply> => {
        const reply = await original(req);
        if (reply.status !== undefined && reply.status >= 400) return reply;
        const copy = JSON.parse(JSON.stringify(reply.data)) as unknown;
        for (const lock of locksOf(copy)) lock.amount = (BigInt(String(lock.amount)) / 100n).toString();
        return { ...reply, data: copy };
    };
    // GoPlus (asked by the gate since plan 24-11 Task 10): the token's locked holder reports 1 percent too.
    const goplus = harnessState().httpRoutes.find((r) => r.prefix.startsWith(GOPLUS));
    if (goplus) {
        const gpOriginal = goplus.handler;
        goplus.handler = async (req: HttpRequestInfo): Promise<HttpReply> => {
            const reply = await gpOriginal(req);
            const copy = JSON.parse(JSON.stringify(reply.data)) as {
                result?: Record<string, { lp_holders?: Array<{ locked_detail?: Array<{ amount: string }> }> }>;
            };
            for (const entry of Object.values(copy.result ?? {})) {
                for (const h of entry.lp_holders ?? []) for (const d of h.locked_detail ?? []) d.amount = formatUnits(parseLp(d.amount) / 100n, 18);
            }
            return { ...reply, data: copy };
        };
    }
    const after = locksOf((await route.handler({ method: 'get', url: probeUrl, data: undefined, config: {} })).data);
    return { full: fullAmount, answered: BigInt(String(must(after[0], 'after[0]').amount)) };
}

/** A decimal LP-token amount in base units (18 decimals). */
function parseLp(text: string): bigint {
    const [whole, frac = ''] = text.split('.');
    return BigInt(must(whole, 'the whole part')) * 10n ** 18n + BigInt((frac + '0'.repeat(18)).slice(0, 18));
}

interface Decision {
    /** The lock gate's decision: checks.locked on the refusal line, true when the bot bought, null when neither happened. */
    lockGatePassed: boolean | null;
    /** True when a refusal line exists and every gate on it other than the lock passed. */
    otherGatesPassed: boolean | null;
    buySubmitted: boolean;
}

/** Launch, let the bank decide, and return the lock gate's decision, the other gates' and whether the bot bought. */
// (Plan 24-11 Task 12, AUD-BUY-013: the anti-bot scan was removed, so the refusal line carries antibot:
// "not checked" and no isBlacklisted; a removed gate cannot refuse, so only a true isBlacklisted counts.)
async function launchAndDecide(sc: Scenario<'v2'>, lockUrl: string): Promise<Decision> {
    const { node, dex } = sc;
    await sc.graph.bot.startDexListener(sc.ctx, dex);
    await stepUntilTrue(
        () =>
            node.subscriptions.some(
                (s) => s.kind === 'logs' && String((s.filter as { address?: string }).address).toLowerCase() === dex.factoryAddress.toLowerCase(),
            ),
        { what: 'the factory subscription' },
    );
    await sc.fireNewPair();
    await stepUntilOrFor(() => node.submitted.length > 0 || logged('Safety checks failed, skipping').length > 0, 60_000);
    // The lock API was asked about this pair (holds for the bug and for a fix).
    expect(harnessState().httpLog.some((h) => h.url.toLowerCase().startsWith(lockUrl))).toBe(true);
    const buySubmitted = node.submitted.length > 0;
    const failed = logged('Safety checks failed, skipping')[0] as { checks?: Record<string, unknown> } | undefined;
    if (failed?.checks === undefined) return { lockGatePassed: buySubmitted ? true : null, otherGatesPassed: buySubmitted ? true : null, buySubmitted };
    const c = failed.checks;
    // Plan 25-19 (CLEAN-05, D-05): the refusal line carries the gating roundtrip's honeypot {verdict, method}
    // in place of the old constant isHoneypot field.
    const otherGatesPassed =
        (c.honeypot as { verdict?: unknown } | undefined)?.verdict === 'safe' &&
        c.isBlacklisted !== true &&
        c.sufficientLiquidity === true &&
        c.validMetadata === true &&
        c.canSwap === true &&
        c.hasLimits === false &&
        c.mutable === false;
    return { lockGatePassed: c.locked === true, otherGatesPassed, buySubmitted };
}

/** The share the lock gate measured (bps) on its pass or refusal line, or null when it logged none. */
function measuredShareBps(): number | null {
    const line = recordedLogs().find((l) => l.obj?.op === 'safety.lock.share-low' || l.msg === 'Liquidity lock share meets the minimum');
    const v = line?.obj?.shareBps;
    return typeof v === 'number' ? v : null;
}

/** Land the buy and wait until it is armed, so teardown cancels nothing. */
async function finishBuy(sc: Scenario<'v2'>): Promise<void> {
    const { node, graph } = sc;
    await stepFor(12_000);
    node.mine({ include: [must(node.submitted[0], 'node.submitted[0]').hash] });
    await stepUntilTrue(() => graph.db.prepare('SELECT 1 FROM trades').get() !== undefined, { what: 'the trades row', maxSteps: 20_000 });
    const cursor = (): number | undefined =>
        (graph.db.prepare('SELECT last_seen_block AS b FROM chain_state WHERE chain = ?').get(sc.chain) as { b: number } | undefined)?.b;
    await stepUntilTrue(
        () =>
            recordedLogs().some((l) => l.obj?.op === 'exit.monitor.started') &&
            node.subscriptions.some((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(sc.pair.toLowerCase())) &&
            cursor() === node.head,
        { what: 'the position being armed', maxSteps: 20_000 },
    );
}

describe('AUD-BUY-028: the lock gate passes only when at least LP_LOCK_MIN_PCT of the LP supply is locked or burned', () => {
    it('unicrypt-one-percent-lock-passes: on ETH, a Unicrypt lock of 1 percent of the LP supply passes the lock gate and the bot buys', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        expect(sc.ctx.chain.safetyApis.liquidityLock).toBe('unicrypt');
        const { full, answered } = await lockOnePercent(sc, UNICRYPT, (d) => (d as { locks?: Array<Record<string, unknown>> }).locks ?? []);
        expect(answered * 100n).toBe(full - (full % 100n));
        const result = await launchAndDecide(sc, `${UNICRYPT}${sc.pair.toLowerCase()}`);
        if (result.buySubmitted) await finishBuy(sc);
        // closes-finding: AUD-BUY-028
        fixedBug(ctx, 'AUD-BUY-028', {
            claim: 'unicrypt-one-percent-lock-passes',
            correct: { lockedShareOfLpPct: 1, lockGatePassed: false, otherGatesPassed: true, buySubmitted: false },
            actual: { lockedShareOfLpPct: 1, ...result },
        });
        // The gate measured the 1 percent (rounded down) and named the minimum.
        const low = recordedLogs().find((l) => l.obj?.op === 'safety.lock.share-low')?.obj;
        expect(low).toMatchObject({ minBps: 8000, providers: ['unicrypt', 'goplus'] });
        expect(low?.shareBps).toBeGreaterThanOrEqual(99);
        expect(low?.shareBps).toBeLessThanOrEqual(100);
    });

    it('mudra-one-percent-lock-passes: on BSC, a Mudra lock of 1 percent of the LP supply passes the lock gate and the bot buys', async (ctx) => {
        const sc = await createScenario({ chain: 'bsc', dexType: 'v2' });
        expect(sc.ctx.chain.safetyApis.liquidityLock).toBe('mudra');
        const { full, answered } = await lockOnePercent(sc, MUDRA, (d) => (d as { data?: { locks?: Array<Record<string, unknown>> } }).data?.locks ?? []);
        expect(answered * 100n).toBe(full - (full % 100n));
        const result = await launchAndDecide(sc, `${MUDRA}${sc.pair.toLowerCase()}`);
        if (result.buySubmitted) await finishBuy(sc);
        // closes-finding: AUD-BUY-028
        fixedBug(ctx, 'AUD-BUY-028', {
            claim: 'mudra-one-percent-lock-passes',
            correct: { lockedShareOfLpPct: 1, lockGatePassed: false, otherGatesPassed: true, buySubmitted: false },
            actual: { lockedShareOfLpPct: 1, ...result },
        });
        // Mudra names no locker contract, so its record is listed and counted 0; GoPlus's 1 percent counts.
        const low = recordedLogs().find((l) => l.obj?.op === 'safety.lock.share-low')?.obj as
            { shareBps?: number; ignored?: Array<{ reason: string; provider: string }> } | undefined;
        expect(low?.shareBps).toBeGreaterThanOrEqual(99);
        expect(low?.shareBps).toBeLessThanOrEqual(100);
        expect(low?.ignored).toEqual([{ locker: '(not reported)', provider: 'mudra', reason: 'locker-not-reported' }]);
    });

    it('double-reported-lock-counted-twice: on ETH, GoPlus lists the Unicrypt locker as a locked holder of 45 percent and Unicrypt reports the same 45 percent lock; the share is 45 percent, not 90, and the token is refused', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const locker = sc.lpLockCustodian;
        // The locker holds the whole LP supply, so only the cross-provider rule (not the custody cap) decides.
        await programLocks(sc, {
            unicrypt: [{ id: 1, bps: 4500, unlockInS: 30 * DAY }],
            goplus: [{ holder: locker, bps: 4500, endInS: 30 * DAY }],
            custody: { [locker]: 10_000 },
        });
        const result = await launchAndDecide(sc, `${UNICRYPT}${sc.pair.toLowerCase()}`);
        const shareBps = measuredShareBps();
        if (result.buySubmitted) await finishBuy(sc);
        // closes-finding: AUD-BUY-028
        fixedBug(ctx, 'AUD-BUY-028', {
            claim: 'double-reported-lock-counted-twice',
            correct: { measuredShareBps: 4500, lockGatePassed: false, otherGatesPassed: true, buySubmitted: false },
            actual: { measuredShareBps: shareBps, ...result },
        });
    });

    it('expired-allocations-counted-as-locked: on ETH, the Unicrypt locker holds 90 percent of the LP but only 60 percent is in an unexpired lock and 30 percent in a lock whose unlock time has passed; the share is 60 percent and the token is refused', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const locker = sc.lpLockCustodian;
        await programLocks(sc, {
            unicrypt: [
                { id: 1, bps: 6000, unlockInS: 30 * DAY },
                { id: 2, bps: 3000, unlockInS: -DAY },
            ],
            goplus: [],
            custody: { [locker]: 9000 },
        });
        const result = await launchAndDecide(sc, `${UNICRYPT}${sc.pair.toLowerCase()}`);
        const shareBps = measuredShareBps();
        if (result.buySubmitted) await finishBuy(sc);
        // closes-finding: AUD-BUY-028
        fixedBug(ctx, 'AUD-BUY-028', {
            claim: 'expired-allocations-counted-as-locked',
            correct: { measuredShareBps: 6000, lockGatePassed: false, otherGatesPassed: true, buySubmitted: false },
            actual: { measuredShareBps: shareBps, ...result },
        });
        const low = recordedLogs().find((l) => l.obj?.op === 'safety.lock.share-low')?.obj as { ignored?: Array<{ reason: string }> } | undefined;
        expect(low?.ignored).toEqual([{ locker: locker.toLowerCase(), provider: 'unicrypt', reason: 'expired' }]);
    });

    it('79 percent: on ETH, an active Unicrypt lock of 79 percent of the LP supply (the locker holding it) is refused by the 80 percent minimum', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const locker = sc.lpLockCustodian;
        await programLocks(sc, { unicrypt: [{ id: 1, bps: 7900, unlockInS: 30 * DAY }], goplus: [], custody: { [locker]: 7900 } });
        const result = await launchAndDecide(sc, `${UNICRYPT}${sc.pair.toLowerCase()}`);
        expect(result).toEqual({ lockGatePassed: false, otherGatesPassed: true, buySubmitted: false });
        expect(measuredShareBps()).toBe(7900);
        await stepFor(12_000);
        expect(sc.node.submitted).toHaveLength(0);
    });

    it('80 percent: on ETH, an active Unicrypt lock of exactly 80 percent of the LP supply passes the lock gate and the bot buys', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const locker = sc.lpLockCustodian;
        await programLocks(sc, { unicrypt: [{ id: 1, bps: 8000, unlockInS: 30 * DAY }], goplus: [], custody: { [locker]: 8000 } });
        const result = await launchAndDecide(sc, `${UNICRYPT}${sc.pair.toLowerCase()}`);
        expect(result).toEqual({ lockGatePassed: true, otherGatesPassed: true, buySubmitted: true });
        expect(measuredShareBps()).toBe(8000);
        expect(logged('All safety checks passed, buying')).toHaveLength(1);
        await finishBuy(sc);
    });
});
