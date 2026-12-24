import type { Log } from 'ethers';
import type { ChainContext } from '../../chain/index.ts';
import { PAIR_BURN_TOPIC, PAIR_TRANSFER_TOPIC, POOL_BURN_TOPIC, POOL_COLLECT_TOPIC } from '../events.ts';
import { positionLogFields } from '../../chain/positionRef.ts';
import { isAddressAllowlisted } from '../allowlist.ts';
import type { RugSignals } from '../types.ts';
import { PAIR_ABI, V3_POOL_ABI, V3_QUOTER_V2_ABI, ERC20_ABI } from '../../infra/abis.ts';
import { readContract } from '../../infra/contractRead.ts';
import type { RegisteredPosition } from '../registry.ts';
import { log } from '../detectorLog.ts';

// ===========================================================================
// Plan 19-04b — Multi-signal AND chain evaluator + V3 Burn grace window
//                + confirm-after-N-blocks gate
// ===========================================================================
//
// THREE-SIGNAL CONTRACT:
//   - Signal 1 (LP-removed): for V2, percent drop in `pair.totalSupply()`
//     vs `baseline.v2_lp_total_supply`. For V3, percent drop in
//     `pool.liquidity()` vs `baseline.v3_active_liquidity`. Trips if
//     drop > `ctx.chain.antiRug.lpRemovalPct` (default 50%).
//   - Signal 2 (allowlist, V2 only): destination address (V2 Burn `to` / V2
//     Transfer `to`) NOT in the chain's V2 allowlist. Trips when allowlist miss.
//     **Allowlist HIT short-circuits the AND chain → verdict='allowlisted'.**
//     V3 has no lock suppression (plan 24-19 Task 7, D-42): signal 2 is not
//     evaluated on V3 and counts as tripped.
//   - Signal 3 (sell-feasibility): for V2, current reserves below 50% of
//     baseline (i.e. `currentReserves / baselineReserves < 0.5`). For V3
//     (plan 24-19 Task 7, D-42), the QuoterV2 WETH out for the whole held
//     amount is below 50% of the held amount's value at the pool's current
//     price (a reference amount's quote, scaled; both in WETH). QuoterV2
//     revert = signal-3 trips per fail-closed discipline (sell-impossible IS
//     the rug condition).
//
// VERDICT DISCRIMINATED UNION:
//   - 'allowlisted' — destination in allowlist (short-circuit; signals carried).
//   - 'unsafe'      — all THREE signals tripped (verdict + reason + signals).
//   - 'safe'        — partial-signal (zero/one/two signals tripped).
//   - 'unknown'     — RPC error during evaluation (fail-closed; reason carried).
//
// CONFIRM-AFTER-N-BLOCKS GATE:
//   - After the AND chain reaches 'unsafe', the dispatch to triggerAntiRugExit
//     is HELD for `ctx.chain.antiRug.confirmBlocks` blocks. A block watcher
//     re-evaluates at the gate-elapsed block. If the verdict de-trips, the
//     dispatch is aborted (log 'antirug.signal-detripped'). If it stays
//     'unsafe', triggerAntiRugExit is invoked.
//   - confirmBlocks=0 fires synchronously (immediate dispatch — Test 13).
//
// V3 BURN-WITHOUT-COLLECT GRACE WINDOW (Blocker 2 resolution (a)):
//   - On Pool.Burn arrival: set pendingV3Burn entry; register block watcher
//     at burnBlock + V3_BURN_GRACE_BLOCKS for grace-timeout re-evaluation.
//   - On Pool.Collect arrival for the same pool within grace: consume the
//     pendingV3Burn entry; evaluate the AND chain synchronously on Collect.
//   - At grace-timeout block: re-evaluate the AND chain against current
//     pool state. If the held Burn pre-conditions still apply, the verdict
//     is deterministic per the live signal state.
//
// VACUOUS-PASS GUARD:
//   - Any thrown error during signal evaluation → verdict='unknown', with
//     `reason` carrying the error message. Never returns 'safe' on missing
//     data — that would be a vacuous pass through the type-system contract.

// ---------------------------------------------------------------------------
// V2 evaluation
// ---------------------------------------------------------------------------

/**
 * Decode the destination address (`to` / `owner` / `recipient`) from a log
 * event based on its topic[0]. Returns null if the topic does not match a
 * supported event signature (caller treats as topic-not-recognized).
 */
export function decodeDestination(logEvent: Log): string | null {
    const topic0 = logEvent.topics[0];
    if (topic0 === PAIR_BURN_TOPIC) {
        // V2 Pair.Burn(address indexed sender, uint256 amount0, uint256 amount1, address indexed to)
        // `to` is the SECOND indexed param → topics[2].
        const indexed = logEvent.topics[2];
        if (indexed === undefined) return null;
        return '0x' + indexed.slice(26).toLowerCase();
    }
    if (topic0 === PAIR_TRANSFER_TOPIC) {
        // V2 Pair Transfer(address indexed from, address indexed to, uint256 value)
        // `to` is the SECOND indexed param → topics[2].
        const indexed = logEvent.topics[2];
        if (indexed === undefined) return null;
        return '0x' + indexed.slice(26).toLowerCase();
    }
    if (topic0 === POOL_BURN_TOPIC) {
        // V3 Pool.Burn(address indexed owner, int24 indexed tickLower, ...)
        // `owner` is the FIRST indexed param → topics[1].
        const indexed = logEvent.topics[1];
        if (indexed === undefined) return null;
        return '0x' + indexed.slice(26).toLowerCase();
    }
    if (topic0 === POOL_COLLECT_TOPIC) {
        // V3 Pool.Collect(address indexed owner, address recipient, ...)
        // Per D-V3-ALLOWLIST, we use `owner` (topics[1]) on Collect — the
        // recipient field is data-only and the V3 Locker ecosystem uses owner
        // identity as the allowlist anchor.
        const indexed = logEvent.topics[1];
        if (indexed === undefined) return null;
        return '0x' + indexed.slice(26).toLowerCase();
    }
    return null;
}

/**
 * Compute V2 signal evidence by reading current pair state and comparing to
 * baseline. Returns the signal-evidence shape plus boolean flags for which
 * signals tripped. Throws on RPC error so the caller can catch → verdict='unknown'.
 */
export async function evaluateV2Signals(
    ctx: ChainContext,
    position: RegisteredPosition,
    destination: string,
): Promise<{
    signal1Tripped: boolean;
    signal2Tripped: boolean;
    signal3Tripped: boolean;
    allowlistHit: boolean;
    lockerName: string | undefined;
    signals: RugSignals;
}> {
    if (!position.baseline.v2LpTotalSupply || !position.baseline.v2Token0Reserve) {
        throw new Error('V2 baseline fields missing — cannot evaluate signals');
    }

    // Plan 28-07 (QUAL-03): the pair of a held token, read through readContract (role held).
    const pair = { address: position.pairOrPoolAddress, abi: PAIR_ABI, args: [], runner: ctx.httpProvider, role: 'held' } as const;
    const [reserves, totalSupply] = await Promise.all([readContract(ctx, { ...pair, fn: 'getReserves' }), readContract(ctx, { ...pair, fn: 'totalSupply' })]);

    const baselineSupply = BigInt(position.baseline.v2LpTotalSupply);
    const baselineReserve0 = BigInt(position.baseline.v2Token0Reserve);
    // WR-04: also read reserve1. Uniswap V2 orders token0/token1
    // lexicographically by address, so the new token may be either
    // index. Reading only reserve0 means a rug-puller draining WETH
    // from a pair where WETH happens to be token1 (the more common
    // case for new tokens with address > WETH) goes undetected by
    // signal-3. Compute both percentages and trip if EITHER side
    // dropped below 50% of baseline. The lp_baseline schema already
    // persists v2_token1_reserve (db.ts) — we just weren't reading it.
    const baselineReserve1 = BigInt(position.baseline.v2Token1Reserve ?? '0');
    const currentSupply = BigInt(totalSupply.toString());
    const currentReserve0 = BigInt(reserves[0].toString());
    const currentReserve1 = BigInt(reserves[1].toString());

    // Signal 1: LP-removed percentage = (1 - currentSupply/baselineSupply) * 100
    // Use integer math via basis points to avoid floating-point drift.
    const lpRemovedBps = baselineSupply === 0n ? 0n : 10000n - (currentSupply * 10000n) / baselineSupply;
    const lpRemovedPct = Number(lpRemovedBps) / 100;
    const signal1Tripped = lpRemovedPct > ctx.chain.antiRug.lpRemovalPct;

    // Signal 2: destination NOT in allowlist
    const hit = isAddressAllowlisted(ctx.chain.antiRug.allowlistV2, destination);
    const allowlistHit = hit.hit;
    const signal2Tripped = !allowlistHit;

    // Signal 3: V2 reserves below sell-threshold (50% of baseline reserves).
    // WR-04: evaluate BOTH reserves and trip if EITHER drops below 50%.
    // baselineReserve1 may be 0n if the baseline row predates the WR-04
    // schema change — guard with a vacuous-pass (1.0 ratio) for that case
    // so legacy positions still rely on reserve0 only.
    const reserve0PctBps = baselineReserve0 === 0n ? 10000n : (currentReserve0 * 10000n) / baselineReserve0;
    const reserve1PctBps = baselineReserve1 === 0n ? 10000n : (currentReserve1 * 10000n) / baselineReserve1;
    const reserve0Pct = Number(reserve0PctBps) / 100;
    const reserve1Pct = Number(reserve1PctBps) / 100;
    // v2ReservePctBelow reports the WORSE (further-dropped) side so
    // downstream telemetry surfaces the larger drain.
    const v2ReservePctBelow = Math.max(100 - reserve0Pct, 100 - reserve1Pct);
    const signal3Tripped = reserve0Pct < 50 || reserve1Pct < 50;

    const signals: RugSignals = {
        lpRemovedPct,
        destination: destination.toLowerCase(),
        allowlistHit: allowlistHit ? 'safe' : 'unsafe',
        sellSimSlippagePct: null,
        v2ReservePctBelow,
    };

    return {
        signal1Tripped,
        signal2Tripped,
        signal3Tripped,
        allowlistHit,
        lockerName: hit.lockerName,
        signals,
    };
}

// ---------------------------------------------------------------------------
// V3 evaluation
// ---------------------------------------------------------------------------

/**
 * Plan 24-19 Task 7 (AUD-ANTIRUG-006, D-42): V3 signal 3 trips when selling the whole held amount
 * would return less than this percentage of the held amount's value at the pool's current price.
 */
export const V3_SIGNAL3_MIN_VALUE_PCT = 50;

/**
 * Plan 24-19 Task 7: the reference amount whose quote prices the held amount at the pool's current
 * price, one-thousandth of the held raw balance (the size of the exit engine's price probe), at
 * least 1 raw unit and never more than the held amount.
 */
export function v3Signal3ReferenceAmount(heldRaw: bigint): bigint {
    const r = heldRaw / 1000n;
    if (r > 0n) return r;
    return heldRaw > 0n ? 1n : 0n;
}

/** Pools (`<chain>:<pool>`) whose `antirug.v3.no-lock-suppression` line was already logged. */
export const v3NoLockSuppressionLogged = new Set<string>();

/** Plan 24-19 Task 7 (D-42): V3 signal 2 is not evaluated; say so once per pool. */
function noteV3NoLockSuppression(ctx: ChainContext, position: RegisteredPosition): void {
    const key = `${ctx.chain.name}:${position.pairOrPoolAddress.toLowerCase()}`;
    if (v3NoLockSuppressionLogged.has(key)) return;
    v3NoLockSuppressionLogged.add(key);
    log.info(
        { ...positionLogFields(position.ref), chain: ctx.chain.name, pool: position.pairOrPoolAddress, op: 'antirug.v3.no-lock-suppression' },
        'V3 has no lock suppression: signal 2 (the locker allowlist) is not evaluated on V3 pools and counts as tripped',
    );
}

/**
 * Compute V3 signal evidence by reading current pool state + simulating sell
 * via QuoterV2.quoteExactInputSingle.staticCall. Returns signal-evidence and
 * trip flags. Throws on non-revert RPC error so the caller catches → 'unknown'.
 *
 * QuoterV2 revert (e.g. "execution reverted: insufficient liquidity") is
 * treated as signal-3 TRIP per fail-closed discipline (sell-impossible IS
 * the rug condition — see CONTEXT.md D-V3-SIGNAL3).
 */
export async function evaluateV3Signals(
    ctx: ChainContext,
    position: RegisteredPosition,
    destination: string,
): Promise<{
    signal1Tripped: boolean;
    signal2Tripped: boolean;
    signal3Tripped: boolean;
    allowlistHit: boolean;
    lockerName: string | undefined;
    signals: RugSignals;
}> {
    if (!position.baseline.v3ActiveLiquidity) {
        throw new Error('V3 baseline v3ActiveLiquidity missing — cannot evaluate signals');
    }

    // Plan 28-07 (QUAL-03): the pool of a held token, read through readContract (role held).
    const liquidity = await readContract(ctx, {
        address: position.pairOrPoolAddress,
        abi: V3_POOL_ABI,
        fn: 'liquidity',
        args: [],
        runner: ctx.httpProvider,
        role: 'held',
    });

    const baselineLiquidity = BigInt(position.baseline.v3ActiveLiquidity);
    const currentLiquidity = BigInt(liquidity.toString());

    // Signal 1: liquidity-drop percentage
    const drainedBps = baselineLiquidity === 0n ? 0n : 10000n - (currentLiquidity * 10000n) / baselineLiquidity;
    const lpRemovedPct = Number(drainedBps) / 100;
    const signal1Tripped = lpRemovedPct > ctx.chain.antiRug.lpRemovalPct;

    // Signal 2 (plan 24-19 Task 7, AUD-ANTIRUG-006, D-42): not evaluated on V3. V3 has no lock
    // suppression: a position managed through the NonfungiblePositionManager (how the V3 lockers
    // hold positions) emits Burn and Collect with owner = the position manager, never the locker,
    // and locking is an NFT transfer that emits no pool log, so the owner field cannot tell a locked
    // position from an unlocked one. Signal 2 counts as tripped on every V3 event (logged once per
    // pool as `antirug.v3.no-lock-suppression`); the V3 allowlist is still code-checked at startup.
    noteV3NoLockSuppression(ctx, position);
    const allowlistHit = false;
    const signal2Tripped = true;

    // Signal 3 (plan 24-19 Task 7, AUD-ANTIRUG-006, D-42): a real sell-impact quote in one unit.
    // QuoterV2 quotes the WETH out for selling the whole held amount now, and the WETH out for a
    // small reference amount (one-thousandth of the held amount, at least 1 raw unit) scaled up to
    // the held amount, which is the held amount's value at the pool's current price. Both are WETH
    // and both pay the same fee tier, so the ratio is the sale's price impact alone. Signal 3 trips
    // when the held amount can no longer be sold for half its current value. A price move with the
    // pool still deep does not trip it; a liquidity pull at an unchanged price does.
    let sellSimSlippagePct: number = 0;
    let signal3Tripped: boolean;
    try {
        const v3Dex = position.dex;
        if (v3Dex.dexType !== 'v3') {
            throw new Error('V3 evaluation requires V3 DexConfig');
        }
        const quoterAddress = v3Dex.quoterAddress;
        // Plan 28-07 (QUAL-03): the quotes through readContract, role shared (a quoter read).
        const quoter = { address: quoterAddress, abi: V3_QUOTER_V2_ABI, fn: 'quoteExactInputSingle', runner: ctx.httpProvider, role: 'shared' } as const;
        // WR-03: the amount sold is the bot's actual token balance (what executeFullSell would swap).
        // Plan 28-07 (QUAL-03): the held token's balance through readContract, role held.
        const heldAmount = BigInt(
            (
                await readContract(ctx, {
                    address: position.tokenAddress,
                    abi: ERC20_ABI,
                    fn: 'balanceOf',
                    args: [ctx.wallet.address],
                    runner: ctx.httpProvider,
                    role: 'held',
                })
            ).toString(),
        );
        if (heldAmount === 0n) {
            // Nothing held: no sale to lose value on.
            sellSimSlippagePct = 0;
            signal3Tripped = false;
        } else {
            const fee = position.feeTier ?? position.baseline.v3FeeTier ?? 3000;
            const quote = async (amountIn: bigint): Promise<bigint> => {
                const result = await readContract(ctx, {
                    ...quoter,
                    args: [{ tokenIn: position.tokenAddress, tokenOut: ctx.chain.wethAddress, amountIn, fee, sqrtPriceLimitX96: 0n }],
                });
                return BigInt(result[0].toString());
            };
            const referenceAmount = v3Signal3ReferenceAmount(heldAmount);
            const referenceOut = await quote(referenceAmount);
            const heldOut = referenceAmount === heldAmount ? referenceOut : await quote(heldAmount);
            if (referenceOut === 0n) {
                // The pool gives nothing for even a small sale: it cannot price the token, so the
                // held amount cannot be sold for any part of its value (fail-closed, D-V3-SIGNAL3).
                sellSimSlippagePct = 100;
                signal3Tripped = true;
            } else {
                // heldOut / (referenceOut x heldAmount / referenceAmount), in basis points.
                const valueRatioBps = (heldOut * referenceAmount * 10000n) / (referenceOut * heldAmount);
                const valueRatioPct = Number(valueRatioBps) / 100;
                sellSimSlippagePct = 100 - valueRatioPct;
                signal3Tripped = valueRatioPct < V3_SIGNAL3_MIN_VALUE_PCT;
            }
        }
    } catch (err) {
        // QuoterV2 revert (typically "execution reverted: insufficient liquidity")
        // is treated as signal-3 TRIP per fail-closed (D-V3-SIGNAL3).
        const errMsg = err instanceof Error ? err.message : String(err);
        const isRevert = errMsg.toLowerCase().includes('reverted') || errMsg.toLowerCase().includes('insufficient');
        if (!isRevert) {
            // Non-revert error — re-throw so caller produces verdict='unknown'.
            throw err;
        }
        log.warn(
            {
                ...positionLogFields(position.ref),
                chain: ctx.chain.name,
                pool: position.pairOrPoolAddress,
                err: errMsg,
                op: 'antirug.v3-signal3.quoter-revert',
            },
            'V3 QuoterV2 reverted — treating as signal-3 trip (fail-closed)',
        );
        signal3Tripped = true;
        sellSimSlippagePct = 100;
    }

    const signals: RugSignals = {
        lpRemovedPct,
        destination: destination.toLowerCase(),
        // V3 counts no allowlist hit (allowlistHit is the constant false above), so the record says 'unsafe'.
        allowlistHit: 'unsafe',
        sellSimSlippagePct,
        v2ReservePctBelow: null,
    };

    return {
        signal1Tripped,
        signal2Tripped,
        signal3Tripped,
        allowlistHit,
        lockerName: undefined,
        signals,
    };
}
