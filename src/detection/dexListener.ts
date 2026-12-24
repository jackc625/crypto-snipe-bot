import { ethers, Contract, WebSocketProvider } from 'ethers';
import { mayBeMissing } from '../infra/guardReads.ts';
import { escapeTelegramMarkdown } from '../infra/telegramMarkdown.ts';
import type { WsSubscriber } from '../infra/providers/index.ts';
import { getLogsChunked } from '../infra/logRange.ts';
import { withinRpcTimeout } from '../infra/boundedRequest.ts';
import { FACTORY_ABI, V3_FACTORY_ABI } from '../infra/abis.ts';
import { type DexConfig, type DexConfigV2, type DexConfigV3, type ChainContext, isDexV3 } from '../chain/index.ts';
import { contain } from '../infra/escalate.ts';
import type { MintSocketProvider } from '../infra/providers/socketTypes.ts';
import { dexWsSubscriberName, dexAlertQuietly } from './dexAlert.ts';
import { handleNewPairForChain } from '../execution/snipeV2.ts';
import { handleNewV3PoolForChain } from '../execution/snipeV3.ts';
import { eventTopic, startHttpPollingListener } from './httpPolling.ts';

/** The socket internals of a WebSocketProvider the acknowledged factory subscription uses. */
interface FactorySocketProvider extends MintSocketProvider {
    _wrapLog(value: unknown, network: unknown): ethers.Log;
    readonly _network: unknown;
}

/**
 * Plan 24-25 (AUD-BUY-058, OD-6, D-01): subscribe the DEX factory's `eventName` logs on `provider`,
 * calling `onEvent` with each log's decoded arguments and the log, and `onSubscribed` once the node
 * acknowledged the subscription; resolves at once to the function that stops it (it never rejects; its
 * eth_unsubscribe is not awaited). As the owner's own block stream (src/utils/provider.ts subscribeHeads)
 * and the rug-log subscription (src/anti-rug/detector.ts subscribeRugLogs) do, the bot sends the
 * eth_subscribe itself and handles every outcome of it. Before, ethers' Contract.on() kept its
 * eth_subscribe request with no handler, so a refused subscription, or one a destroyed provider
 * cancelled, rejected unhandled (and again at off()), which the process backstop turns into a shutdown of
 * the whole bot. The answer is not awaited here: the attach runs in the WebSocket owner's queue, and a
 * node that does not answer must not hold every other subscriber's re-attach. It is bounded by
 * RPC_TIMEOUT_MS: a refused or unanswered subscription on a live socket is logged
 * (dex.ws.subscribe-failed) and alerted ([DEX NOT LISTENING], one per refused subscription: this DEX's launches are not seen until
 * the WebSocket reconnects, when the owner attaches the DEX again). An answer for a subscription already
 * stopped, or that arrives after the timeout, is unsubscribed again; one on a destroyed socket (a
 * reconnect replaced it, or the shutdown) is dropped without a report. A provider without the socket
 * internals (a unit-test stub) is subscribed through Contract.on() and removed through off(), both
 * awaited by the owner, which logs a failure of either.
 */
async function watchFactoryEvents(
    ctx: ChainContext,
    dex: DexConfig,
    provider: WebSocketProvider,
    abi: readonly string[],
    eventName: string,
    onEvent: (args: readonly unknown[], log: ethers.Log | undefined) => void,
    onSubscribed: () => void,
): Promise<() => void | Promise<void>> {
    const sp = provider as unknown as Partial<FactorySocketProvider>;
    if (typeof sp.send !== 'function' || typeof sp._register !== 'function' || typeof sp._wrapLog !== 'function') {
        const factory = new Contract(dex.factoryAddress, abi, provider);
        // ethers calls a contract event listener with the event's arguments, then its payload (which has the log).
        const listener = (...a: unknown[]): void => {
            const last = a[a.length - 1];
            const payload = last !== null && typeof last === 'object' && 'log' in last ? (last as { log?: ethers.Log }) : undefined;
            onEvent(payload ? a.slice(0, -1) : a, payload?.log);
        };
        await factory.on(eventName, listener);
        onSubscribed();
        return async () => {
            await factory.off(eventName, listener);
        };
    }
    const socket = sp as FactorySocketProvider;
    const iface = new ethers.Interface(abi);
    const topic = eventTopic(iface, eventName);
    const unsubscribe = (subscriptionId: unknown): void => {
        if (!socket.destroyed)
            void Promise.resolve()
                .then(() => socket.send('eth_unsubscribe', [subscriptionId]))
                .catch(() => undefined);
    };
    let active = true;
    let id: unknown = null;
    let timedOut = false;
    const request = socket.send('eth_subscribe', ['logs', { address: [dex.factoryAddress.toLowerCase()], topics: [topic] }]);
    // An answer after the timeout: an id the node did hand out is unsubscribed again.
    request.then(
        (lateId) => {
            if (timedOut) unsubscribe(lateId);
        },
        () => undefined,
    );
    withinRpcTimeout(request, `the ${dex.name} factory eth_subscribe`)
        .then(
            (acknowledged) => {
                if (!active || socket.destroyed) {
                    unsubscribe(acknowledged);
                    return;
                }
                id = acknowledged;
                socket._register(acknowledged, {
                    _handleMessage: (message: unknown) => {
                        if (!active) return;
                        let log: ethers.Log;
                        let parsed: ethers.LogDescription | null;
                        try {
                            log = socket._wrapLog(message, socket._network);
                            parsed = iface.parseLog(log);
                        } catch (err) {
                            ctx.log.error(
                                { dex: dex.name, err: err instanceof Error ? err.message : String(err), op: 'dex.ws.bad-log' },
                                'A DEX factory log could not be read',
                            );
                            return;
                        }
                        if (parsed) onEvent(parsed.args, log);
                    },
                });
                onSubscribed();
            },
            (err: unknown) => {
                timedOut = true;
                if (!active || socket.destroyed) return;
                const detail = err instanceof Error ? err.message : String(err);
                ctx.log.error(
                    { dex: dex.name, factory: dex.factoryAddress, err: detail, op: 'dex.ws.subscribe-failed' },
                    'The DEX factory subscription was not acknowledged by the node: launches on this DEX are not seen',
                );
                dexAlertQuietly(
                    ctx,
                    `*[DEX NOT LISTENING]* ${dex.name} on ${ctx.chain.name}: the node refused or did not answer the factory subscription (${escapeTelegramMarkdown(detail.slice(0, 200))}); launches on this DEX are not seen until the WebSocket reconnects`,
                );
            },
        )
        .catch((err: unknown) => {
            ctx.log.error(
                { dex: dex.name, err: err instanceof Error ? err.message : String(err), op: 'dex.ws.subscribe-handler-failed' },
                'Handling the DEX factory subscription answer failed',
            );
        });
    return () => {
        active = false;
        if (id !== null) unsubscribe(id);
    };
}

export async function startDexListener(ctx: ChainContext, dex: DexConfig): Promise<void> {
    const wsProvider = ctx.wsProvider;
    if (!wsProvider) {
        ctx.log.warn({ dex: dex.name }, 'No WebSocket URL configured, using HTTP polling fallback');
        // AUD-BUY-005 (D-01): un-awaited; its first getBlockNumber can reject.
        contain(
            startHttpPollingListener(ctx, dex),
            ctx,
            'dex.http-poller.start-failed',
            `HTTP POLLER NOT STARTED for ${dex.name}: no new pairs are seen on this DEX`,
            { dex: dex.name },
        );
        return;
    }
    const subscriber = dexWsSubscriber(ctx, dex);
    const owner = ctx.wsOwner ?? null;
    if (!owner) {
        // A hand-built context whose provider no owner holds (unit-test stubs): subscribe on it
        // directly, with no reconnect.
        await subscriber.attach(wsProvider, { reconnect: false, generation: 0 });
        return;
    }
    await owner.register(subscriber);
}

/**
 * Plan 28-11 (QUAL-01): a decoded factory-event address. ethers decodes an address argument as its string, so
 * String() returns it unchanged; the event's fee and tick spacing stay unknown (Number(fee) reads the bigint).
 */
function addressArg(value: unknown): string {
    return String(value);
}

/** The DEX listener as a WebSocket owner subscriber (V2 PairCreated or V3 PoolCreated). */
export function dexWsSubscriber(ctx: ChainContext, dex: DexConfig): WsSubscriber {
    const v3 = isDexV3(dex);
    const eventName = v3 ? 'PoolCreated' : 'PairCreated';
    const abi = v3 ? V3_FACTORY_ABI : FACTORY_ABI;
    // V3: Subscribe to PoolCreated events (V3-01, D-06: all fee tiers)
    const v3Listener = (token0: string, token1: string, fee: unknown, _tickSpacing: unknown, pool: string, event: { log?: ethers.Log }): void => {
        const feeTier = Number(fee);
        const blockNumber = mayBeMissing(event)?.log?.blockNumber ?? 0;
        // AUD-BUY-005 (D-01): the handler is un-awaited; contain its rejection here.
        contain(
            handleNewV3PoolForChain(ctx, dex as DexConfigV3, token0, token1, feeTier, pool, blockNumber),
            ctx,
            'dex.v3.pool-handler-failed',
            `V3 POOL HANDLER FAILED for pool ${pool} on ${dex.name}: the pool was skipped, listening continues`,
            { dex: dex.name, pool, token0, token1, feeTier },
        );
    };
    // V2: existing PairCreated logic
    const v2Listener = (token0: string, token1: string, pair: string): void => {
        // AUD-BUY-005 (D-01): the handler is un-awaited; contain its rejection here.
        contain(
            handleNewPairForChain(ctx, dex as DexConfigV2, token0, token1, pair),
            ctx,
            'dex.v2.pair-handler-failed',
            `V2 PAIR HANDLER FAILED for pair ${pair} on ${dex.name}: the pair was skipped, listening continues`,
            { dex: dex.name, pair, token0, token1 },
        );
    };
    return {
        name: dexWsSubscriberName(dex),
        kind: 'dex',
        attach: (provider: WebSocketProvider, { reconnect }) =>
            // Plan 24-25 (AUD-BUY-058, OD-6, D-01): the factory subscription is the bot's own acknowledged
            // eth_subscribe (watchFactoryEvents), every outcome of it handled; the listening (or
            // re-subscribed) line and the reconnect alert come once the node acknowledged it.
            watchFactoryEvents(
                ctx,
                dex,
                provider,
                abi,
                eventName,
                (args, log) => {
                    if (v3) v3Listener(addressArg(args[0]), addressArg(args[1]), args[2], args[3], addressArg(args[4]), { log });
                    else v2Listener(addressArg(args[0]), addressArg(args[1]), addressArg(args[2]));
                },
                () => {
                    if (reconnect) {
                        ctx.log.info(
                            { dex: dex.name },
                            v3 ? 'WebSocket reconnected, re-subscribed to V3 PoolCreated' : 'WebSocket reconnected, re-subscribed to PairCreated',
                        );
                        dexAlertQuietly(ctx, `WebSocket reconnected for ${dex.name}`);
                    } else {
                        ctx.log.info(
                            { dex: dex.name, factory: dex.factoryAddress },
                            v3 ? 'Listening for V3 PoolCreated events via WebSocket' : 'Listening for PairCreated events via WebSocket',
                        );
                    }
                },
            ),
        backfill: async (fromBlock: number, toBlock: number) => {
            const missed = toBlock - fromBlock + 1;
            if (missed > ctx.chain.antiRug.maxBackfillBlocks) {
                // A launch older than the anti-rug backfill bound is not bought late: fail closed and tell
                // the operator, as the anti-rug backfill does for its own gap.
                ctx.log.error(
                    { dex: dex.name, fromBlock, toBlock, missed, maxBackfillBlocks: ctx.chain.antiRug.maxBackfillBlocks, op: 'dex.backfill.gap-too-large' },
                    'DEX backfill skipped: the WebSocket outage is longer than the backfill bound',
                );
                dexAlertQuietly(
                    ctx,
                    `*[DEX GAP]* ${dex.name} on ${ctx.chain.name} missed ${missed} blocks (${fromBlock}-${toBlock}) while the WebSocket was down; launches in that window were not replayed`,
                );
                return;
            }
            const iface = new ethers.Interface(abi);
            const topic = eventTopic(iface, eventName);
            const logs = await getLogsChunked(
                ctx.httpProvider,
                { address: dex.factoryAddress, topics: [topic] },
                fromBlock,
                toBlock,
                ctx.chain.antiRug.backfillCapBlocks,
            );
            ctx.log.info(
                { dex: dex.name, fromBlock, toBlock, events: logs.length, op: 'dex.backfill.window' },
                'DEX backfill window replayed after the WebSocket reconnect',
            );
            for (const log of logs) {
                const parsed = iface.parseLog(log);
                if (!parsed) continue;
                const a = parsed.args;
                if (v3) v3Listener(addressArg(a[0]), addressArg(a[1]), a[2], a[3], addressArg(a[4]), { log });
                else v2Listener(addressArg(a[0]), addressArg(a[1]), addressArg(a[2]));
            }
        },
        onLifecycle: (event) => {
            if (event.type !== 'disconnected') return;
            ctx.log.warn({ dex: dex.name }, v3 ? 'WebSocket disconnected (V3), reconnecting' : 'WebSocket disconnected, reconnecting');
            dexAlertQuietly(ctx, `WebSocket disconnected for ${dex.name}, reconnecting...`);
        },
    };
}
