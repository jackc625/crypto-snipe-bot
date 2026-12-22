// src/utils/safetyProviders/lockShare.ts
//
// Phase 24 plan 24-11 Task 10 (AUD-BUY-028, OD-30, D-14, D-15): the one rule that turns the lock
// providers' per-lock reports and the LP token's on-chain balances into the share of the LP supply
// that is locked or burned. The V2 liquidity-lock gate (src/utils/tokenSafety.ts) passes only when
// this share reaches LP_LOCK_MIN_PCT.
//
// Why per-lock amounts and not a locker's custody (review L266@0b6e6a0): a locker contract's whole
// LP balance is not all locked. The providers used to report only whether ANY lock was still
// active, and a locker's custody can include allocations whose lock has expired (claimable any
// time). So:
//   (1) a lock counts only while its unlock time is in the future;
//   (2) a lock whose amount (or unlock time, or holding locker) the provider did not report counts
//       0 and is listed in `ignored`: an unverifiable share never passes the gate (fail closed);
//   (3) per locker and per provider, active amounts are summed over distinct lock keys; across
//       providers the locker's amount is the MAXIMUM of the providers' sums, never their total, so
//       two providers reporting the same lock (in different identity formats) cannot double it;
//   (4) a locker's counted amount is capped at its on-chain LP balance (custody is the upper bound
//       of what it can hold locked; a locker whose balance was not read counts 0);
//   (5) the burn addresses' on-chain LP balances count once, separately; a burn address a provider
//       lists as a locked holder is counted only as burn;
//   (6) shareBps = floor((sum of counted locker amounts + burns) * 10000 / totalSupply), at most 10000
//       (0 when the total supply is 0).
//
// Pure: no I/O, no logger, no clock (the caller passes `now`). Amounts are LP token base units.

/** The burn addresses whose LP balance counts as permanently locked (D-15), lowercase. */
export const LP_BURN_ADDRESSES: readonly string[] = ['0x0000000000000000000000000000000000000000', '0x000000000000000000000000000000000000dead'];

/** One lock as a provider reported it, normalized. A field the provider did not report is null. */
export interface LockRecord {
    /** The provider that reported it ('unicrypt', 'mudra', 'goplus'). */
    provider: string;
    /** The address holding the locked LP tokens (lowercase), or null when the provider names none. */
    locker: string | null;
    /** The provider's lock id when it gives one, else `<amount>:<unlockTs>`. */
    lockKey: string;
    /** Locked LP amount in base units, or null when not reported. */
    amount: bigint | null;
    /** Unix seconds the lock ends, or null when not reported. */
    unlockTs: number | null;
}

// Phase 27 plan 27-14 (AC-3): the one copy of the two API-value readers the Mudra and Unicrypt
// adapters (mudra.ts, unicrypt.ts) use to fill a LockRecord.

/** A non-negative integer amount as the API wrote it (a decimal string or a safe integer), else null. */
export function baseUnits(v: unknown): bigint | null {
    if (typeof v === 'string' && /^\d+$/.test(v.trim())) return BigInt(v.trim());
    if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) return BigInt(v);
    return null;
}

/** Unix seconds as the API wrote them (a number or a decimal string), else null. */
export function unixSeconds(v: unknown): number | null {
    const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v.trim()) : NaN;
    return Number.isFinite(n) ? n : null;
}

export interface LockedShareInput {
    locks: readonly LockRecord[];
    /** Each locker's on-chain LP balance (lowercase address -> base units). */
    custodyByLocker: Readonly<Record<string, bigint>>;
    /** Each burn address's on-chain LP balance (lowercase address -> base units). */
    burnBalances: Readonly<Record<string, bigint>>;
    /** The LP token's total supply in base units. */
    totalSupply: bigint;
    /** Unix seconds. */
    now: number;
}

type IgnoredReason = 'amount-not-reported' | 'unlock-time-not-reported' | 'locker-not-reported' | 'expired' | 'custody-not-read';

export interface LockedShareResult {
    /** Locked plus burned share of the LP supply in basis points, 0..10000, rounded down. */
    shareBps: number;
    /** Each locker's counted amount (after the cross-provider maximum and the custody cap). */
    activeLockedByLocker: Record<string, bigint>;
    /** The burn addresses' total LP balance. */
    burned: bigint;
    /** Locks (and lockers) that counted nothing, with why. */
    ignored: Array<{ locker: string; provider: string; reason: IgnoredReason }>;
}

function isBurn(address: string): boolean {
    return LP_BURN_ADDRESSES.includes(address.toLowerCase());
}

/** The locked-or-burned share of an LP supply, by the rules in this file's header. */
export function computeLockedShare(input: LockedShareInput): LockedShareResult {
    const ignored: LockedShareResult['ignored'] = [];
    // locker -> provider -> lockKey -> amount (a repeated key within one provider counts once).
    const byLocker = new Map<string, Map<string, Map<string, bigint>>>();
    for (const lock of input.locks) {
        const locker = lock.locker === null ? null : lock.locker.toLowerCase();
        if (locker === null) {
            ignored.push({ locker: '(not reported)', provider: lock.provider, reason: 'locker-not-reported' });
            continue;
        }
        // Rule 5: a burn address is counted from its on-chain balance only.
        if (isBurn(locker)) continue;
        if (lock.amount === null || lock.amount < 0n) {
            ignored.push({ locker, provider: lock.provider, reason: 'amount-not-reported' });
            continue;
        }
        if (lock.unlockTs === null || !Number.isFinite(lock.unlockTs)) {
            ignored.push({ locker, provider: lock.provider, reason: 'unlock-time-not-reported' });
            continue;
        }
        if (!(lock.unlockTs > input.now)) {
            ignored.push({ locker, provider: lock.provider, reason: 'expired' });
            continue;
        }
        let providers = byLocker.get(locker);
        if (!providers) byLocker.set(locker, (providers = new Map<string, Map<string, bigint>>()));
        let keys = providers.get(lock.provider);
        if (!keys) providers.set(lock.provider, (keys = new Map<string, bigint>()));
        if (!keys.has(lock.lockKey)) keys.set(lock.lockKey, lock.amount);
    }

    const activeLockedByLocker: Record<string, bigint> = {};
    let lockedTotal = 0n;
    for (const [locker, providers] of byLocker) {
        // Rule 3: the maximum of the providers' sums.
        let best = 0n;
        for (const keys of providers.values()) {
            let sum = 0n;
            for (const amount of keys.values()) sum += amount;
            if (sum > best) best = sum;
        }
        // Rule 4: capped at the locker's on-chain LP balance; a balance not read caps at 0.
        const custody = input.custodyByLocker[locker];
        if (custody === undefined) {
            ignored.push({ locker, provider: [...providers.keys()].join(','), reason: 'custody-not-read' });
            activeLockedByLocker[locker] = 0n;
            continue;
        }
        const counted = best < custody ? best : custody < 0n ? 0n : custody;
        activeLockedByLocker[locker] = counted;
        lockedTotal += counted;
    }

    let burned = 0n;
    for (const address of LP_BURN_ADDRESSES) {
        const balance = input.burnBalances[address] ?? 0n;
        if (balance > 0n) burned += balance;
    }

    if (input.totalSupply <= 0n) return { shareBps: 0, activeLockedByLocker, burned, ignored };
    const bps = ((lockedTotal + burned) * 10_000n) / input.totalSupply;
    return { shareBps: bps > 10_000n ? 10_000 : Number(bps), activeLockedByLocker, burned, ignored };
}
