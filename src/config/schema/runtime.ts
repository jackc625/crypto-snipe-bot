// src/config/schema/runtime.ts
//
// Phase 27 plan 27-15 (QUAL-04, D-05): the schema part for the bot's runtime bounds (shutdown grace,
// RPC bound, wallet nonce-lock waits, public settle). Spec values and their comments are carried
// unchanged from the env-number spec table (NAC-7).

import { numberFields } from './fields.ts';

export const RUNTIME_NUMBERS = numberFields({
    // The range is the one src/bot.ts enforces today (it accepts any positive whole number of ms),
    // and nothing narrower: min 1, no zero, and at most 2147483647, the largest delay Node's
    // setTimeout honours (a larger value is reset by Node to 1 ms). D-19's strictness (`10abc`,
    // `abc` refused instead of falling back) is the only change, and it lands with the consumer in
    // plan 24-09 Task 1.
    SIGINT_GRACE_MS: {
        default: 8000,
        min: 1,
        max: 2147483647,
        integer: true,
        allowZero: false,
        unit: 'ms',
        description: 'two-stage SIGINT grace period (ms) before force-exit',
    },
    // Plan 24-05 (AUD-TX-008, OD-54, D-04): read by src/utils/provider.ts for every HTTP provider
    // request and every relay request on the signing path. The default is the documented 15000;
    // 1 s to 2 min keeps a value that is neither instant nor longer than any confirm window.
    RPC_TIMEOUT_MS: {
        default: 15000,
        min: 1000,
        max: 120000,
        integer: true,
        allowZero: false,
        unit: 'ms',
        description: 'wall-clock bound on every RPC and relay call; a timed-out call is reconciled from chain truth, it never releases the nonce lock early',
    },
    // Plan 24-05 (AUD-TX-003, OD-17, D-06): read by src/utils/nonceAuthority.ts at every queued
    // acquire (and once at boot, so a bad value refuses to start). Sized in 24-FIX-PROTOCOL.md
    // section 11: the longest legitimate routine hold is about 384 s (4 buy attempts), so 450 s fails
    // no waiter behind a legitimate hold. Plan 24-23 Task 4 (AUD-DB-028, 24-REVIEW.md CR-17): the
    // minimum is 400 s, above that 384 s hold, so a routine exit waiting behind a buy is never dropped
    // by a bound shorter than the hold it waits for; at most 1 h.
    NONCE_LOCK_WAIT_MS: {
        default: 450000,
        min: 400000,
        max: 3600000,
        integer: true,
        allowZero: false,
        unit: 'ms',
        description: 'longest a routine signing op waits for the wallet nonce lock; at the bound it is dropped (never runs later) and alerted',
    },
    // The anti-rug (priority) lane's bound: one anti-rug sell behind another (about 120 s) plus margin.
    // Plan 24-23 Task 4 (AUD-DB-028, CR-17): the minimum is that 120 s, so a queued anti-rug sell is
    // never dropped (D-06: it never runs later) before the one ahead of it can finish.
    NONCE_LOCK_PRIORITY_WAIT_MS: {
        default: 150000,
        min: 120000,
        max: 3600000,
        integer: true,
        allowZero: false,
        unit: 'ms',
        description: 'longest an anti-rug signing op waits for the wallet nonce lock; at the bound it is dropped (never runs later) and alerted',
    },
    // ---- Plan 24-12 Task 10 (D-04, D-05; 24-FIX-PROTOCOL.md section 11): the settle bound of a public
    // transaction inside the wallet lock (about 5 ETH blocks). At the bound the settle re-reads the receipt
    // and the nonce and, while the nonce is still pending, resends it on the same nonce at a valid bump.
    PUBLIC_TX_WAIT_MS: {
        default: 60000,
        min: 5000,
        max: 600000,
        integer: true,
        allowZero: false,
        unit: 'ms',
        description:
            'how long a public transaction may stay unmined inside the wallet lock before it is resent on the same nonce at a higher fee (capped by the gas ceilings); the lock is kept until the nonce settles',
    },
});
