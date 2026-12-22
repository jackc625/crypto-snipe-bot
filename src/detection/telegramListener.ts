// src/telegramListener.ts
// Telegram alpha signal listener with multi-chain routing (D-13 through D-20).
// Exports startTelegramListener for bot.ts orchestration instead of standalone main().

import { TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';
import { NewMessage, NewMessageEvent } from 'telegram/events/index.js';
import type { ChainContext } from '../chain/index.ts';
import { handleAlphaDropForChain, type AlphaDropHandlers, type AlphaRoutingOutcome } from './alphaDrop.ts';
import { isChainStopped } from '../chain/chainStop.ts';
import { logger } from '../infra/logger.ts';
import {
    readEnvText,
    readTelegramAllowMode,
    readTextAssumedSet,
    settingsEnv,
    telegramListenerConfigured,
    type TelegramAllowMode,
} from '../config/envNumber.ts';

const log = logger.child({ module: 'telegramListener' });

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface TelegramListenerHandle {
    client: TelegramClient | null;
    connected: boolean;
}

// ---------------------------------------------------------------------------
// Module-level state (persists across listener restarts)
// ---------------------------------------------------------------------------

// Plan 24-11 Task 2 (AUD-BUY-021, OD-31, D-11): the intake is per address and bounded.
//   - cooldown per address: the same address taken again within COOLDOWN_MS is skipped; a different
//     address is not (was: one global cooldown that silently dropped every other address);
//   - an address is marked processed per chain only after its routing on that chain returned
//     'routed' (a pair or pool found and its buy handler returned); 'no-pair' and 'error' leave it
//     retryable on a later message (was: processed before routing ran);
//   - while an address is being routed it is in flight, claimed synchronously before the first await
//     and released when its routing settles, so a duplicate message during routing is skipped;
//   - the processed set and the cooldown map are least-recently-used and bounded (was: a Set never
//     pruned).

/** A least-recently-used map: setting past the cap drops the entry set longest ago. */
class BoundedLru {
    #cap: number;
    readonly #entries = new Map<string, number>();

    constructor(cap: number) {
        this.#cap = cap;
    }

    setCap(cap: number): void {
        if (!Number.isSafeInteger(cap) || cap < 1) throw new Error(`telegramListener: the processed-set cap must be a positive integer, got ${String(cap)}`);
        this.#cap = cap;
        this.#trim();
    }

    get(key: string): number | undefined {
        return this.#entries.get(key);
    }

    has(key: string): boolean {
        return this.#entries.has(key);
    }

    set(key: string, value = 0): void {
        this.#entries.delete(key);
        this.#entries.set(key, value);
        this.#trim();
    }

    #trim(): void {
        while (this.#entries.size > this.#cap) {
            const oldest = this.#entries.keys().next().value as string;
            this.#entries.delete(oldest);
        }
    }
}

/** Default bound of the processed set and the cooldown map (D-11). */
const TELEGRAM_PROCESSED_CAP = 10_000;
const COOLDOWN_MS = 5000; // 5 seconds, per address
/** chain:address keys whose routing on that chain returned 'routed'. */
const processedContracts = new BoundedLru(TELEGRAM_PROCESSED_CAP);
/** address -> when it was last taken for routing (the per-address cooldown). */
const lastTaken = new BoundedLru(TELEGRAM_PROCESSED_CAP);
/** Addresses whose routing is running now. */
const inFlight = new Set<string>();

const processedKey = (ctx: ChainContext, address: string): string => `${ctx.chain.name}:${address}`;

/** Options the caller passes; no env var reaches them. */
export interface TelegramListenerOptions {
    /** Bound of the processed set and the cooldown map (default TELEGRAM_PROCESSED_CAP; a test seam). */
    processedCap?: number;
    /**
     * The bot's buy handlers each alpha drop routes to (plan 25-18, CLEAN-03): src/bot.ts passes its
     * own, so alphaDrop never imports the bot. Required, so a start without them is a compile error,
     * never a listener whose drops go nowhere.
     */
    alphaDropHandlers: AlphaDropHandlers;
}

// ---------------------------------------------------------------------------
// Source allowlist (plan 24-11 Task 1, AUD-BUY-006, OD-16, D-10)
// ---------------------------------------------------------------------------

/**
 * Whether a message source is allowed under the explicit mode (D-10): `sender` needs the sender on
 * the sender list, `channel` the chat on the channel list, `both` both, `either` one of them. A
 * list the mode uses that is empty allows no one; nothing is inferred from which lists are set.
 */
function telegramSourceAllowed(
    mode: TelegramAllowMode,
    allowedSenders: ReadonlySet<string>,
    allowedChannels: ReadonlySet<string>,
    senderId: string | undefined,
    chatId: string | undefined,
): boolean {
    const senderOk = senderId !== undefined && allowedSenders.has(senderId);
    const channelOk = chatId !== undefined && allowedChannels.has(chatId);
    switch (mode) {
        case 'sender':
            return senderOk;
        case 'channel':
            return channelOk;
        case 'both':
            return senderOk && channelOk;
        case 'either':
            return senderOk || channelOk;
    }
}

// ---------------------------------------------------------------------------
// Exported entry point
// ---------------------------------------------------------------------------

/**
 * Start the Telegram alpha signal listener with multi-chain routing.
 * Returns a handle with the client reference and connection status.
 *
 * Missing env vars produce a warning and a null client (optional integration per D-14).
 * Plan 24-11 (AUD-BUY-006, D-10): once the listener is configured, TELEGRAM_ALLOW_MODE is required;
 * a missing, blank or unknown value throws EnvRuleError before any connection (the boot refuses).
 */
export async function startTelegramListener(contexts: ChainContext[], opts: TelegramListenerOptions): Promise<TelegramListenerHandle> {
    // D-14: Missing env vars = graceful skip. The one predicate the TELEGRAM_ALLOW_MODE rule also uses.
    if (!telegramListenerConfigured(settingsEnv())) {
        log.warn('Telegram env vars missing, running in factory-event-only mode');
        return { client: null, connected: false };
    }
    // Set and non-blank: telegramListenerConfigured just checked all three.
    const apiId = readTextAssumedSet('TELEGRAM_API_ID');
    const apiHash = readTextAssumedSet('TELEGRAM_API_HASH');
    const session = readTextAssumedSet('TELEGRAM_SESSION');

    // D-10: an explicit allow mode, read before any connection; it throws (never caught below) when
    // missing or unknown, so the listener never starts with an inferred policy.
    const allowMode = readTelegramAllowMode(settingsEnv());
    processedContracts.setCap(opts.processedCap ?? TELEGRAM_PROCESSED_CAP);
    lastTaken.setCap(opts.processedCap ?? TELEGRAM_PROCESSED_CAP);

    // Parse whitelists inside function (fresh each call)
    const allowedSenders = new Set(
        (readEnvText('TELEGRAM_ALLOWED_SENDERS') || '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
    );
    const allowedChannels = new Set(
        (readEnvText('TELEGRAM_ALLOWED_CHANNELS') || '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
    );

    try {
        const client = new TelegramClient(new StringSession(session), parseInt(apiId), apiHash, { connectionRetries: 5 });

        await client.connect();

        // D-16, D-17: Event handler with multi-chain routing
        const onNewMessage = async (event: NewMessageEvent): Promise<void> => {
            // --- Allowlist check: the explicit mode (D-10); an empty list the mode uses denies ---
            const senderId = event.message.senderId?.toString();
            const chatId = event.chatId?.toString();

            if (!telegramSourceAllowed(allowMode, allowedSenders, allowedChannels, senderId, chatId)) {
                log.info({ op: 'telegram.rejected', mode: allowMode, senderId, chatId }, 'Rejected message from non-whitelisted source');
                return;
            }

            const messageText = event.message.message;
            if (!messageText) return;

            const matches = messageText.match(/0x[a-fA-F0-9]{40}/g);
            if (!matches) return;

            for (const raw of matches) {
                const address = raw.toLowerCase();
                // Plan 24-18 Task 2 (AUD-BUY-011, OD-29, D-46): a chain stopped from the dashboard is
                // not routed to (and the address is not marked processed on it, so a drop after Start
                // routes). The buy handler's claim step refuses too, for a Stop pressed after this.
                const running = contexts.filter((ctx) => {
                    if (!isChainStopped(ctx.chain.name)) return true;
                    ctx.log.info(
                        { op: 'buy.skip.chain-stopped', token: address, chain: ctx.chain.name, source: 'telegram' },
                        'Chain stopped from the dashboard, alpha drop not routed to it',
                    );
                    return false;
                });
                // D-11: chains this address was already routed on are not routed again.
                const pending = running.filter((ctx) => !processedContracts.has(processedKey(ctx, address)));
                if (pending.length === 0) continue;
                // A duplicate while this address's routing is still running is skipped.
                if (inFlight.has(address)) {
                    log.info({ op: 'telegram.skip.in-flight', address }, 'Alpha address is already being routed, skipping the duplicate');
                    continue;
                }
                // The cooldown is per address: another address is never held back by this one.
                const now = Date.now();
                const last = lastTaken.get(address);
                if (last !== undefined && now - last < COOLDOWN_MS) {
                    log.info({ op: 'telegram.skip.cooldown', address }, 'Alpha address taken within its cooldown, skipping');
                    continue;
                }
                // Claimed synchronously, before the first await; released when its routing settles.
                inFlight.add(address);
                lastTaken.set(address, now);
                let routingStarted = false;
                try {
                    log.info({ address }, 'Found contract address, routing to matching chains');

                    // D-17: Multi-chain routing via getCode
                    const matchingContexts = (
                        await Promise.all(
                            pending.map(async (ctx) => {
                                try {
                                    const code = await ctx.httpProvider.getCode(address);
                                    return code !== '0x' ? ctx : null;
                                } catch {
                                    return null;
                                }
                            }),
                        )
                    ).filter((c): c is ChainContext => c !== null && !isChainStopped(c.chain.name));

                    if (matchingContexts.length === 0) {
                        log.warn({ address }, 'Contract not found on any chain');
                        continue;
                    }

                    log.info({ address, chains: matchingContexts.map((c) => c.chain.name) }, 'Routing alpha drop to chains');
                    // The routing runs on (the handler does not wait for the buy); its outcome
                    // decides the processed mark, and only then is the address released.
                    routingStarted = true;
                    void Promise.all(
                        matchingContexts.map(async (ctx): Promise<void> => {
                            let outcome: AlphaRoutingOutcome;
                            try {
                                outcome = await handleAlphaDropForChain(ctx, address, opts.alphaDropHandlers);
                            } catch (err) {
                                ctx.log.error({ err, address }, 'Error handling alpha drop for chain');
                                outcome = 'error';
                            }
                            // Plan 24-25 Task 6 (AUD-BUY-056): only a drop whose token was judged ('routed') is
                            // processed; 'skipped-transient' (a held claim, a risk-gate refusal), 'no-pair' and
                            // 'error' stay retryable on a later message.
                            if (outcome === 'routed') processedContracts.set(processedKey(ctx, address));
                            ctx.log.info({ op: 'telegram.routing.outcome', address, outcome }, 'Alpha drop routing finished');
                        }),
                    ).finally(() => inFlight.delete(address));
                } finally {
                    if (!routingStarted) inFlight.delete(address);
                }
            }
        };
        // Plan 28-09 (QUAL-02, AC-7): the client is given a listener that returns nothing. A rejection of the
        // handler is logged with its op; before, the client caught it (its update dispatch awaits the
        // handler inside a try) and printed it, so a rejection never reached the process either way.
        client.addEventHandler((event: NewMessageEvent): void => {
            onNewMessage(event).catch((err: unknown) => {
                log.error({ err, op: 'telegram.handler-failed' }, 'Telegram message handler failed');
            });
        }, new NewMessage({}));

        log.info('Telegram listener connected and listening');
        return { client, connected: true };
    } catch (err) {
        log.error({ err }, 'Failed to connect Telegram listener');
        return { client: null, connected: false };
    }
}
