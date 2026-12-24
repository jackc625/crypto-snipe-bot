// test/fork/helpers/thirdPartyHttpFence.ts
// Phase 24 plan 24-04 Task 11 (repair route): a fence for the bot's own third-party HTTP calls in
// the fork tests that drive the real handlers.
//
// Why: in the operator's first fork run (2026-11-15, the Phase-22-files run vpu-...-77b84a) the
// rail ledger counted 16 non-loopback connections (nonLoopbackAllowed 16, ledger gate FAIL, AC-73).
// All 16 went from the fork test workers to the public Unicrypt lock API: the real V2 handler's
// safety bank (src/bot.ts, isLiquidityLockedForChain) calls unicryptLockCheck
// (src/utils/safetyProviders/unicrypt.ts), an axios GET wrapped in retry() (4 attempts), once per
// V2 buy in captureRehearsal, exitStatePersistence and realLaunchReplay. Every attempt failed, so the
// bot took its on-chain burn-check fallback each time. That is AUD-TESTI-017's "live third-party
// safety APIs" leg: the fork replays were never given stubbed third-party APIs.
//
// What: fenceThirdPartyHttp(axios) installs a request interceptor on the axios module the bot
// imports, refusing every request whose host is not loopback with THIRD_PARTY_HTTP_REFUSED before
// any connection is opened. The bot treats the refusal as the API failing, which is exactly what the
// operator run observed on every attempt, so the replays take the same fallback path; nothing leaves
// the machine. The refused hosts are kept on the fence (for the test's own checks) and never printed.
// Loopback requests pass. The rails stay as they are; this is test-side isolation only.
//
// No env read, no rail change, no runtime import (the caller passes its axios module in).

import type { AxiosStatic, InternalAxiosRequestConfig } from 'axios';

/** The subset of the axios module the fence needs (default export of 'axios'; a type-only import). */
export type AxiosLike = Pick<AxiosStatic, 'interceptors' | 'getUri'>;

export interface ThirdPartyHttpFence {
    /** Hostnames of the refused requests, in order (never printed by the fence). */
    readonly refused: string[];
    /** Remove the interceptor. */
    remove(): void;
}

export const THIRD_PARTY_HTTP_REFUSED = 'THIRD_PARTY_HTTP_REFUSED';

/** True for localhost, 127.0.0.0/8 and ::1 (bracketed or not). */
export function isLoopbackHost(host: string): boolean {
    let h = host.trim().toLowerCase();
    if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
    if (h === 'localhost' || h === '::1') return true;
    return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
}

/** Install the fence on `axios`; returns the fence. Call remove() in afterAll. */
export function fenceThirdPartyHttp(axios: AxiosLike): ThirdPartyHttpFence {
    const refused: string[] = [];
    const id = axios.interceptors.request.use((config: InternalAxiosRequestConfig) => {
        let host = '';
        try {
            host = new URL(axios.getUri(config)).hostname;
        } catch {
            host = '';
        }
        if (!isLoopbackHost(host)) {
            refused.push(host);
            throw new Error(
                `${THIRD_PARTY_HTTP_REFUSED}: a fork test makes no live third-party HTTP call (plan 24-04; the bot treats this as the API failing)`,
            );
        }
        return config;
    });
    return {
        refused,
        remove: () => {
            axios.interceptors.request.eject(id);
        },
    };
}
