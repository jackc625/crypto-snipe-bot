import { WebSocketProvider } from 'ethers';
import type { Log } from 'ethers';
import type { ChainContext } from '../chain/index.ts';
import { PAIR_BURN_TOPIC, PAIR_TRANSFER_TOPIC, POOL_BURN_TOPIC, POOL_COLLECT_TOPIC } from './events.ts';
import { withinRpcTimeout } from '../infra/boundedRequest.ts';
import { getRegisteredPositions } from './registry.ts';
import { log } from './detectorLog.ts';
import { type ChainAntiRugState, type RugLogSubscription, rugSocket, rugSubscriptionLive } from './chainState.ts';
import { checkpointFor } from './checkpoints.ts';
import { dispatchEvent } from './dispatch.ts';

/**
 * Install (or refresh) the chain's rug-log subscription on `provider`: one filter for the union
 * of every registered pair/pool address and the four rug topics.
 *
 * Skeleton semantics kept from plan 19-04a: with no registered position nothing is subscribed (an
 * empty address list means different things to different RPC providers); the next
 * registerAntiRugPosition subscribes. A prior dispatcher is dropped before the new one is
 * installed, so the chain holds one subscription (Pitfall #10).
 *
 * Phase 24 plan 24-07 (AUD-ANTIRUG-025, D-52, D-38): the refresh runs in the chain WebSocket owner's
 * queue (startChainAntiRugListener's owner.serialize, or the owner's own re-attach), and
 *   - a filter that is already live on the same provider (the same addresses and topics, its
 *     listener still on the provider) is NOT re-armed: the boot resume registers each position
 *     (step 3) and then arms the chain (step 4) with the same filter;
 *   - otherwise the previous dispatcher's off() is AWAITED before the new on().
 * Before, off() and on() of the same filter ran un-awaited: inside ethers, on() found the old
 * subscriber (same tag) before off() had deleted it, attached to it and sent nothing, then off()
 * stopped it, so every boot that resumed an open position dropped its rug-log subscription.
 */
export async function refreshRugLogSubscription(ctx: ChainContext, provider: WebSocketProvider, state: ChainAntiRugState): Promise<void> {
    const chainName = ctx.chain.name;
    const addresses = getRegisteredPositions(chainName).map((p) => p.pairOrPoolAddress);
    if (addresses.length === 0) {
        log.info(
            {
                chain: chainName,
                op: 'antirug.listener.armed-no-positions',
            },
            'Anti-rug WS lifecycle armed with zero registered positions — heartbeat + backfill active, address-filter deferred until first register',
        );
        return;
    }
    // Topic filter union — single subscription covers all four topics
    // (V2 Pair.Burn + Pair.Transfer + V3 Pool.Burn + Pool.Collect).
    // ethers v6 treats `topics: [[topic0_a, topic0_b, ...]]` as the
    // standard OR-at-position-0 filter shape.
    const topicUnion = [PAIR_BURN_TOPIC, PAIR_TRANSFER_TOPIC, POOL_BURN_TOPIC, POOL_COLLECT_TOPIC];
    const filter = {
        address: addresses,
        topics: [topicUnion],
    };

    // The same filter already live on this provider: nothing to change (AUD-ANTIRUG-025).
    if (
        state.activeDispatcher &&
        state.activeFilter &&
        state.subscribedOn === provider &&
        sameRugFilter(state.activeFilter, filter) &&
        (await rugSubscriptionLive(provider, state))
    ) {
        log.info(
            { chain: chainName, addresses: addresses.length, op: 'antirug.listener.unchanged' },
            'Anti-rug WS subscription already covers these positions; not re-armed',
        );
        return;
    }

    // Drop the prior dispatcher before installing the fresh one. ethers v6
    // does not support filter-replace natively; calling .on(...) twice on
    // the same provider would install BOTH handlers and dispatch each
    // event twice. Drop+recreate is the explicit pattern. The off() is
    // awaited before the on() (AUD-ANTIRUG-025).
    if (state.subscribedOn === provider) await dropRugSubscription(chainName, provider, state);
    else if (state.rugSub) {
        // A subscription on a replaced provider: it died with that provider; its messages stop here.
        state.rugSub.handle.active = false;
        state.rugSub = null;
        state.activeDispatcher = null;
        state.activeFilter = null;
        state.subscribedOn = null;
    }

    const dispatcher = (logEvent: Log): void => {
        // dispatchEvent is intentionally fire-and-forget at this layer.
        // The evaluator is async; we await internally via the shim, but
        // any rejection is logged inside dispatchEvent so unhandled
        // rejections do not surface to the WS subscription wrapper.
        void dispatchEvent(ctx, logEvent);
    };

    // Plan 24-24 Task 3 (AUD-ANTIRUG-031, WR-18): the subscription is sent as eth_subscribe and counts only
    // once the node acknowledged it with an id (as the owner's newHeads, subscribeHeads). Before, ethers'
    // on() resolved before the node answered, and a refused eth_subscribe rejected inside ethers with no
    // handler, so anti-rug believed it was subscribed: no alert, health 'connected', and every heartbeat
    // moved the checkpoint over blocks nothing read.
    const sub = await subscribeRugLogs(chainName, provider, filter, dispatcher);
    if (!sub) return;
    state.activeDispatcher = dispatcher;
    state.activeFilter = filter;
    state.subscribedOn = provider;
    state.rugSub = sub;
    // Plan 24-24 Task 3 (AUD-ANTIRUG-032, WR-19): the new subscription owes one coverage-proving backfill.
    const owner = ctx.wsOwner ?? null;
    if (owner && sub.id !== null) {
        const cp = checkpointFor(chainName);
        cp.proofSeq += 1;
        cp.proof = { seq: cp.proofSeq, mustReach: owner.lastLiveGeneration === owner.generation ? owner.lastLiveBlock : null };
    }

    log.info(
        {
            chain: chainName,
            addresses: addresses.length,
            topics: topicUnion.length,
            op: 'antirug.listener.subscribed',
        },
        'Anti-rug WS subscription installed',
    );
}

/** The same rug-log filter: the same address set and the same topic union. */
function sameRugFilter(a: { address: string[]; topics: string[][] }, b: { address: string[]; topics: string[][] }): boolean {
    const norm = (f: { address: string[]; topics: string[][] }): string =>
        JSON.stringify({ address: [...f.address].map((x) => x.toLowerCase()).sort(), topics: f.topics });
    return norm(a) === norm(b);
}

/**
 * Subscribe the rug logs of `filter` on `provider` and wait for the node's acknowledgement (bounded by
 * RPC_TIMEOUT_MS: an unanswered request must not hold the owner's queue). null when the node refused or
 * did not answer (logged; the heartbeat then alerts, reads the uncovered blocks over HTTP and retries).
 * A stub provider without the socket internals subscribes through ethers' on().
 */
async function subscribeRugLogs(
    chainName: string,
    provider: WebSocketProvider,
    filter: { address: string[]; topics: string[][] },
    dispatcher: (logEvent: Log) => void,
): Promise<RugLogSubscription | null> {
    const sp = rugSocket(provider);
    if (!sp) {
        await provider.on(filter, dispatcher);
        return { id: null, handle: { active: true } };
    }
    let timedOut = false;
    const request = sp.send('eth_subscribe', ['logs', filter]);
    // A late answer after the timeout: an id the node did hand out is unsubscribed again.
    request.then(
        (lateId) => {
            if (timedOut && !sp.destroyed) void sp.send('eth_unsubscribe', [lateId]).catch(() => undefined);
        },
        () => undefined,
    );
    let id: unknown;
    try {
        id = await withinRpcTimeout(request, 'the rug-log eth_subscribe');
    } catch (err) {
        timedOut = true;
        if (sp.destroyed) return null;
        log.error(
            {
                chain: chainName,
                addresses: filter.address.length,
                err: err instanceof Error ? err.message : String(err),
                op: 'antirug.listener.subscribe-failed',
            },
            'Anti-rug rug-log subscription was not acknowledged by the node — the positions are not covered live',
        );
        return null;
    }
    if (sp.destroyed) return null;
    const handle = { active: true };
    sp._register(id, {
        _handleMessage: (message: unknown) => {
            if (!handle.active) return;
            let logEvent: Log;
            try {
                logEvent = sp._wrapLog(message, sp._network);
            } catch (err) {
                log.error(
                    { chain: chainName, err: err instanceof Error ? err.message : String(err), op: 'antirug.listener.bad-log' },
                    'Anti-rug rug-log message could not be read',
                );
                return;
            }
            dispatcher(logEvent);
        },
    });
    return { id, handle };
}

/** Drop the chain's rug-log subscription on `provider` (its messages stop at once; the unsubscribe is not awaited). */
export async function dropRugSubscription(chainName: string, provider: WebSocketProvider, state: ChainAntiRugState): Promise<void> {
    const sub = state.rugSub;
    const filter = state.activeFilter;
    const dispatcher = state.activeDispatcher;
    state.activeDispatcher = null;
    state.activeFilter = null;
    state.subscribedOn = null;
    state.rugSub = null;
    if (!sub) return;
    sub.handle.active = false;
    const sp = rugSocket(provider);
    if (sp && sub.id !== null) {
        if (!sp.destroyed)
            void Promise.resolve()
                .then(() => sp.send('eth_unsubscribe', [sub.id]))
                .catch(() => undefined);
        return;
    }
    // A stub provider's on() listener is removed (AUD-ANTIRUG-025: awaited before a new on()).
    if (filter && dispatcher) {
        try {
            await provider.off(filter, dispatcher);
        } catch (err) {
            log.warn(
                { chain: chainName, err: err instanceof Error ? err.message : String(err), op: 'antirug.listener.off-failed' },
                'Removing the anti-rug listener failed (ignored)',
            );
        }
    }
}
