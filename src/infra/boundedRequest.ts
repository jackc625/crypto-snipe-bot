// src/utils/boundedRequest.ts
//
// Phase 24 plan 24-05 (AUD-TX-008, OD-54, D-04): the RPC_TIMEOUT_MS bound of one HTTP request, shared
// by the HTTP providers (src/utils/provider.ts buildHttpProvider) and the relay requests the MEV
// strategies make (Flashbots relay, bloXroute). See the src/utils/provider.ts header for why both
// FetchRequest.timeout and a wall-clock transport timer are needed. This module imports only ethers
// and the env parser (no src/config.ts), so it changes no load order.
import { FetchRequest, makeError, type FetchGetUrlFunc } from 'ethers';
import { readEnvNumber } from '../config/envNumber.ts';
import { clear, once, type TimerHandle } from './timers.ts';

/** The wall-clock bound of one RPC or relay request, in ms (RPC_TIMEOUT_MS, default 15000). */
export function rpcTimeoutMs(): number {
    return readEnvNumber('RPC_TIMEOUT_MS');
}

/**
 * `p`, or a rejection once RPC_TIMEOUT_MS passed without its answer (the timer is cleared when `p`
 * settles). Plan 24-25 (AUD-BUY-058) moved it here from src/anti-rug/detector.ts, so the rug-log
 * subscription and the DEX factory subscription share one bound.
 */
export function withinRpcTimeout<T>(p: Promise<T>, what: string): Promise<T> {
    const ms = rpcTimeoutMs();
    let timer: TimerHandle | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = once('rpc.answer-timeout', ms, () => {
            reject(new Error(`${what} not answered within ${ms} ms (RPC_TIMEOUT_MS)`));
        });
    });
    return Promise.race([p, timeout]).finally(() => {
        clear(timer);
    });
}

/**
 * A FetchRequest transport that gives up on a request after `timeoutMs` of wall-clock time with an
 * ethers TIMEOUT error. The transport it wraps is the one registered when the request is sent (the
 * default ethers transport, or the one FetchRequest.registerGetUrl installed). The timer is unref'd
 * and cleared when the request settles either way.
 */
export function boundedGetUrl(timeoutMs: number): FetchGetUrlFunc {
    return (req, signal) => {
        // A fresh request reads the registered transport; `req.getUrlFunc` would be this wrapper.
        const transport = new FetchRequest(req.url).getUrlFunc;
        let timer: TimerHandle | undefined;
        const timeout = new Promise<never>((_, reject) => {
            timer = once(
                'rpc.transport-timeout',
                timeoutMs,
                () => {
                    const timedOut: Error = makeError(`request timeout after ${timeoutMs} ms (RPC_TIMEOUT_MS)`, 'TIMEOUT', {
                        operation: 'request',
                        reason: 'timeout',
                    });
                    reject(timedOut);
                },
                { unref: true },
            );
        });
        return Promise.race([transport(req, signal), timeout]).finally(() => {
            clear(timer);
        });
    };
}

/** A FetchRequest for `url` bounded by RPC_TIMEOUT_MS (FetchRequest.timeout and the wall-clock transport). */
export function boundedFetchRequest(url: string): FetchRequest {
    const timeoutMs = rpcTimeoutMs();
    const req = new FetchRequest(url);
    req.timeout = timeoutMs;
    req.getUrlFunc = boundedGetUrl(timeoutMs);
    return req;
}
