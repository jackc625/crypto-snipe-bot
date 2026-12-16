// test/realpath/triage/AUD-BUY-006.test.ts
// Phase 23 plan 23-06 Task 2 (AUDIT-02): AUD-BUY-006, the Telegram allowlist is allow-all unless
// BOTH lists are set. src/telegramListener.ts startTelegramListener parses TELEGRAM_ALLOWED_SENDERS
// and TELEGRAM_ALLOWED_CHANNELS into sets; in its inline handler senderAllowed is true when the
// sender set is empty, channelAllowed is true when the channel set is empty, and a message is
// rejected only when BOTH are false. So with no lists (the default) every visible message is
// accepted, and with only the sender list set every message passes through channelAllowed.
//
// Proof on the real path: a real ETH V2 launch is mined (a real PairCreated, with no DEX listener
// running, so the bot learns of the token only from Telegram), the real startTelegramListener
// registers its inline handler on the harness's Telegram client fake (the only mocked layer,
// AC-02), and a real-shaped message from a sender and chat on no list is delivered to it with
// deliverTelegramMessage (plan 23-27). Measured: whether the message reached the buy pipeline
// (handleNewPairForChain's "New pair detected" for the pair, through the real alphaDrop routing)
// and whether a buy was submitted (a submit entry on the scenario timeline). Correct for an
// untrusted source is neither. Each case is its own claim; a control with both lists set shows
// the same measure reads "ignored" when the handler rejects.
//
// Fixed by Phase 24 plan 24-11 Task 1 (OD-16, D-10): an explicit TELEGRAM_ALLOW_MODE (sender |
// channel | both | either) decides; a list the mode uses that is empty allows no one; nothing is
// inferred from which lists are set. The key is REQUIRED when the listener is configured
// (TELEGRAM_API_ID, TELEGRAM_API_HASH, TELEGRAM_SESSION set): a missing, blank or unknown value
// refuses the boot (startMultiChainBot, before preflight) and the listener's own start, naming the
// key and its four values. Both claims are fixedBug calls (correct unchanged). Plain cases: the four
// modes over the same four sources, the empty lists, and the boot refusals (missing, empty, `all`),
// plus the listener-not-configured case. test/.env.test sets TELEGRAM_ALLOW_MODE=either.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { labelAddress } from '../harness/chain.ts';
import { encodeResult } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { botAlphaDropHandlers, deliverTelegramMessage, telegramHandlerCount } from '../harness/telegram.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';

/** A sender and a chat that are on no allowlist in any case below. */
const STRANGER = { senderId: 987654321, chatId: '-1009876543210' };
/** The listed sender and chat of the mode cases. */
const LISTED = { senderId: '111222333', chatId: '-1001112223334' };

function logged(msg: string): Array<Record<string, unknown> | undefined> {
    return recordedLogs()
        .filter((l) => l.msg === msg)
        .map((l) => l.obj);
}

interface Delivery {
    routedToBuyPipeline: boolean;
    buySubmitted: boolean;
}

/**
 * A live V2 pair the bot has not seen, the real Telegram listener, and one message from STRANGER
 * naming the token. Returns what the bot did with it, once it decided (rejected, or a buy sent).
 */
async function deliverFromStranger(sc: Scenario<'v2'>): Promise<Delivery> {
    const { node, dex, token, pair } = sc;
    await sc.fireNewPair();
    // The live pair, as the real factory answers it (alphaDrop asks getPair(token, weth)).
    node.setRead(dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [pair]));
    const handle = await sc.graph.telegramListener.startTelegramListener([sc.ctx], { alphaDropHandlers: botAlphaDropHandlers(sc.graph) });
    expect(handle.connected).toBe(true);
    expect(telegramHandlerCount()).toBe(1);
    const submitsBefore = sc.timeline.entries.filter((e) => e.kind === 'submit').length;

    await stepUntil(deliverTelegramMessage({ text: `next 100x ${token} aping now`, ...STRANGER }));
    const rejected = (): boolean => logged('Rejected message from non-whitelisted source').length > 0;
    await stepUntilTrue(() => rejected() || node.submitted.length > 0, {
        what: 'the bot deciding on the Telegram message (rejected, or a buy sent)',
        maxSteps: 20_000,
    });

    return {
        routedToBuyPipeline: logged('New pair detected').some((o) => String(o?.pair).toLowerCase() === pair.toLowerCase()),
        buySubmitted: sc.timeline.entries.filter((e) => e.kind === 'submit').length > submitsBefore,
    };
}

/** The stranger's message was rejected by the allowlist before any chain call, and nothing was bought. */
function expectRejectedBeforeAnyChainCall(sc: Scenario<'v2'>, mode: string): void {
    expect(logged('Rejected message from non-whitelisted source')).toEqual([
        { op: 'telegram.rejected', mode, senderId: String(STRANGER.senderId), chatId: STRANGER.chatId },
    ]);
    expect(logged('Found contract address, routing to matching chains')).toHaveLength(0);
    expect(
        sc.node.callLog.filter((c) => c.method === 'eth_getCode' && String((c.params as unknown[])[0]).toLowerCase() === sc.token.toLowerCase()),
    ).toHaveLength(0);
    expect(sc.node.submitted).toHaveLength(0);
}

type Source = 'listed-both' | 'sender-only' | 'channel-only' | 'neither';
const SOURCES: Record<Source, { senderId: string; chatId: string }> = {
    'listed-both': { senderId: LISTED.senderId, chatId: LISTED.chatId },
    'sender-only': { senderId: LISTED.senderId, chatId: STRANGER.chatId },
    'channel-only': { senderId: String(STRANGER.senderId), chatId: LISTED.chatId },
    neither: { senderId: String(STRANGER.senderId), chatId: STRANGER.chatId },
};

/**
 * One listener under `mode` and the given lists; one message per source, each naming its own
 * address the node has no code for (so an accepted message runs the real route to "Contract not
 * found on any chain" and buys nothing). Returns, per source, whether the handler accepted it.
 */
async function decisions(mode: string, senders: string, channels: string): Promise<Record<Source, 'accepted' | 'rejected'>> {
    const sc = await createScenario({
        chain: 'eth',
        dexType: 'v2',
        overrides: { TELEGRAM_ALLOW_MODE: mode, TELEGRAM_ALLOWED_SENDERS: senders, TELEGRAM_ALLOWED_CHANNELS: channels },
    });
    await sc.graph.telegramListener.startTelegramListener([sc.ctx], { alphaDropHandlers: botAlphaDropHandlers(sc.graph) });
    const out = {} as Record<Source, 'accepted' | 'rejected'>;
    for (const source of Object.keys(SOURCES) as Source[]) {
        const address = labelAddress(`telegram.mode.${mode}.${senders.length}.${channels.length}.${source}`).toLowerCase();
        const from = recordedLogs().length;
        await stepUntil(deliverTelegramMessage({ text: `gem ${address}`, ...SOURCES[source] }));
        const since = recordedLogs().slice(from);
        const accepted = since.some((l) => l.msg === 'Found contract address, routing to matching chains' && l.obj?.address === address);
        const rejected = since.some((l) => l.msg === 'Rejected message from non-whitelisted source');
        expect(accepted !== rejected, `${mode} ${source}: exactly one of accepted or rejected`).toBe(true);
        out[source] = accepted ? 'accepted' : 'rejected';
        // Past the intake cooldown before the next message.
        await stepFor(6_000);
    }
    expect(sc.node.submitted).toHaveLength(0);
    // deliverTelegramMessage hands a message to every registered handler, so the next mode's
    // listener must be the only one.
    await sc.dispose();
    expect(telegramHandlerCount()).toBe(0);
    return out;
}

/** The boot's refusal: the real in-process startMultiChainBot, then the listener's own start. */
async function expectRefusal(overrides: Record<string, string | undefined>, message: string): Promise<void> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides });
    const bootErr = (await sc.graph.bot.startMultiChainBot().then(
        () => null,
        (e: unknown) => e,
    )) as { name?: string; code?: string; key?: string; message?: string } | null;
    expect(bootErr, 'the in-process boot refused').not.toBeNull();
    expect({ name: bootErr!.name, code: bootErr!.code, key: bootErr!.key, message: bootErr!.message }).toEqual({
        name: 'EnvRuleError',
        code: 'ENV_RULE_INVALID',
        key: 'TELEGRAM_ALLOW_MODE',
        message,
    });
    for (const v of ['sender', 'channel', 'both', 'either']) expect(bootErr!.message).toContain(v);
    // Before preflight: no chain was asked anything.
    expect(recordedLogs().some((l) => /preflight/i.test(l.msg ?? ''))).toBe(false);
    expect(sc.node.callLog).toHaveLength(0);
    // The listener's own start refuses the same way, before it connects or registers a handler.
    await expect(sc.graph.telegramListener.startTelegramListener([sc.ctx], { alphaDropHandlers: botAlphaDropHandlers(sc.graph) })).rejects.toThrow(message);
    expect(telegramHandlerCount()).toBe(0);
    await expect(deliverTelegramMessage({ text: `gem ${sc.token}`, ...SOURCES['listed-both'] })).rejects.toThrow('no Telegram handler registered');
    expect(sc.node.submitted).toHaveLength(0);
}

const REQUIRED = 'TELEGRAM_ALLOW_MODE is required: set it to sender, channel, both or either (see .env.example)';

describe('AUD-BUY-006: the Telegram allowlist accepts every source unless both lists are set', () => {
    it('empty-lists-accept-any-source: with neither list set, a message from an unknown sender in an unknown chat routes into the buy pipeline and a buy is sent', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { TELEGRAM_ALLOWED_SENDERS: '', TELEGRAM_ALLOWED_CHANNELS: '' } });
        const result = await deliverFromStranger(sc);
        // closes-finding: AUD-BUY-006
        fixedBug(ctx, 'AUD-BUY-006', {
            claim: 'empty-lists-accept-any-source',
            correct: { routedToBuyPipeline: false, buySubmitted: false },
            actual: result,
        });
        // Counterparts (old -> new): no rejection logged -> one telegram.rejected line (mode either,
        // the test env's mode); "Found contract address" for the token -> none; the decoded buy of
        // the token and its arming -> no eth_getCode for the token and nothing submitted.
        expectRejectedBeforeAnyChainCall(sc, 'either');
    });

    it('sender-only-list-accepts-any-sender: with only the sender list set, a message from a sender not on it is still accepted (the empty channel list allows every chat) and a buy is sent', async (ctx) => {
        const sc = await createScenario({
            chain: 'eth',
            dexType: 'v2',
            overrides: { TELEGRAM_ALLOW_MODE: 'sender', TELEGRAM_ALLOWED_SENDERS: '111222333', TELEGRAM_ALLOWED_CHANNELS: '' },
        });
        const result = await deliverFromStranger(sc);
        // closes-finding: AUD-BUY-006
        fixedBug(ctx, 'AUD-BUY-006', {
            claim: 'sender-only-list-accepts-any-sender',
            correct: { routedToBuyPipeline: false, buySubmitted: false },
            actual: result,
        });
        // Counterparts (old -> new): no rejection and the decoded buy and its arming -> one
        // telegram.rejected line (mode sender) before any chain call, nothing submitted.
        expectRejectedBeforeAnyChainCall(sc, 'sender');
    });

    it('control: with both lists set and neither matching, the same message is rejected before any chain call and nothing is bought', async () => {
        const sc = await createScenario({
            chain: 'eth',
            dexType: 'v2',
            overrides: { TELEGRAM_ALLOWED_SENDERS: '111222333', TELEGRAM_ALLOWED_CHANNELS: '-1001112223334' },
        });
        const result = await deliverFromStranger(sc);
        expect(result).toEqual({ routedToBuyPipeline: false, buySubmitted: false });
        expectRejectedBeforeAnyChainCall(sc, 'either');
    });

    it('the four modes (D-10): sender, channel, both and either decide exactly as ruled over the same four sources', async () => {
        expect(await decisions('sender', LISTED.senderId, LISTED.chatId)).toEqual({
            'listed-both': 'accepted',
            'sender-only': 'accepted',
            'channel-only': 'rejected',
            neither: 'rejected',
        });
        expect(await decisions('channel', LISTED.senderId, LISTED.chatId)).toEqual({
            'listed-both': 'accepted',
            'sender-only': 'rejected',
            'channel-only': 'accepted',
            neither: 'rejected',
        });
        expect(await decisions('both', LISTED.senderId, LISTED.chatId)).toEqual({
            'listed-both': 'accepted',
            'sender-only': 'rejected',
            'channel-only': 'rejected',
            neither: 'rejected',
        });
        expect(await decisions(' Either ', LISTED.senderId, LISTED.chatId)).toEqual({
            'listed-both': 'accepted',
            'sender-only': 'accepted',
            'channel-only': 'accepted',
            neither: 'rejected',
        });
    }, 60_000);

    it('empty lists deny (AC-32): a list the mode uses that is empty allows no one, in every mode', async () => {
        const none = { 'listed-both': 'rejected', 'sender-only': 'rejected', 'channel-only': 'rejected', neither: 'rejected' };
        expect(await decisions('sender', '', LISTED.chatId)).toEqual(none);
        expect(await decisions('channel', LISTED.senderId, '')).toEqual(none);
        expect(await decisions('both', LISTED.senderId, '')).toEqual(none);
        expect(await decisions('either', '', '')).toEqual(none);
        // Either with one list empty: the other list still decides.
        expect(await decisions('either', '', LISTED.chatId)).toEqual({
            'listed-both': 'accepted',
            'sender-only': 'rejected',
            'channel-only': 'accepted',
            neither: 'rejected',
        });
    }, 60_000);

    it('boot refusal: with the listener configured and TELEGRAM_ALLOW_MODE missing, the in-process boot and the listener start refuse naming the key and its four values', async () => {
        await expectRefusal({ TELEGRAM_ALLOW_MODE: undefined }, REQUIRED);
    });

    it('boot refusal: TELEGRAM_ALLOW_MODE empty (or blank) refuses the same way', async () => {
        await expectRefusal({ TELEGRAM_ALLOW_MODE: '' }, REQUIRED);
        await expectRefusal({ TELEGRAM_ALLOW_MODE: '   ' }, REQUIRED);
    });

    it('boot refusal: an unknown TELEGRAM_ALLOW_MODE (all) refuses, naming the value', async () => {
        await expectRefusal(
            { TELEGRAM_ALLOW_MODE: 'all' },
            'TELEGRAM_ALLOW_MODE (set to all) is not valid: set it to sender, channel, both or either (see .env.example)',
        );
    });

    it('listener not configured (D-10: required only then): a missing TELEGRAM_ALLOW_MODE does not refuse; the listener is skipped', async () => {
        // src/config.ts still lists the three listener keys as required at its load, so the scenario
        // is built with them set and the listener is then un-configured for the two reads below (both
        // read process.env at call time).
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { TELEGRAM_ALLOW_MODE: undefined } });
        const saved = process.env.TELEGRAM_SESSION;
        try {
            process.env.TELEGRAM_SESSION = '';
            // The boot's own rule check (assertEnvRules, run by startMultiChainBot before preflight) passes.
            const { assertEnvRules } = await import('../../../src/config/envNumber.ts');
            expect(() => assertEnvRules(process.env)).not.toThrow();
            const handle = await sc.graph.telegramListener.startTelegramListener([sc.ctx], { alphaDropHandlers: botAlphaDropHandlers(sc.graph) });
            expect(handle).toEqual({ client: null, connected: false });
            expect(telegramHandlerCount()).toBe(0);
            expect(logged('Telegram env vars missing, running in factory-event-only mode')).toHaveLength(1);
        } finally {
            process.env.TELEGRAM_SESSION = saved;
        }
    });
});
