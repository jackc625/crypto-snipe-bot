// test/realpath/triage/AUD-BUY-021.test.ts
// Phase 24 plan 24-11 Task 2 (RED first, 24-FIX-PROTOCOL.md section 3 step 2): AUD-BUY-021 (S3,
// card OD-31, ruling D-11), the Telegram intake's one global 5-second cooldown silently drops
// other addresses, an address is marked processed BEFORE its routing succeeds (so a drop whose
// routing failed is never tried again), and the processed set is never pruned.
// src/telegramListener.ts keeps module-level `processedContracts = new Set()` and `lastProcessed`;
// for each address in a message: skip if processed; skip if any address was taken within 5 s;
// then stamp lastProcessed and add the address to the set, and only then route it (getCode on
// each chain, then alphaDrop's fire-and-forget routing, whose failures are caught inside).
//
// Real path: the real startTelegramListener on the harness's Telegram client fake (the only mocked
// layer, AC-02) and real-shaped messages from an allowlisted sender (mode sender). Each address in a
// message is a deployed contract on the fake node (eth_getCode answers code), so the real route
// runs: the real alphaDrop asks the real V2 factory getPair(address, WETH), the factory answers the
// scenario's live pair, and the real handleNewPairForChain takes it. MAX_OPEN_POSITIONS=0 makes the
// handler skip at its risk gate right after "New pair detected", so a routing is cheap and buys
// nothing. Measured per address: how many getPair(address, WETH) calls reached the factory (one per
// routing of that address).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { encodeResult, labelAddress } from '../harness/chain';
import { recordedLogs } from '../harness/capture';
import { knownBug } from '../harness/knownBug';
import { deliverTelegramMessage } from '../harness/telegram';
import { createScenario, stepFor, stepUntil, type Scenario } from '../harness/world';

const SENDER = '111222333';
const CHAT = '-1009876543210';
/** Bytecode the fake node answers eth_getCode with for each alpha address (any non-empty code). */
const SOME_CODE = '0x6080604052348015600f57600080fd5b50';

/** A live V2 pair; every alpha address below is a contract and the factory maps it to that pair. */
async function intakeScenario(): Promise<Scenario<'v2'>> {
    const sc = await createScenario({
        chain: 'eth',
        dexType: 'v2',
        overrides: { TELEGRAM_ALLOW_MODE: 'sender', TELEGRAM_ALLOWED_SENDERS: SENDER, TELEGRAM_ALLOWED_CHANNELS: '', MAX_OPEN_POSITIONS: '0' },
    });
    await sc.fireNewPair();
    sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
    return sc;
}

function alphaAddress(sc: Scenario<'v2'>, label: string): string {
    const a = labelAddress(`telegram.alpha.${label}`).toLowerCase();
    sc.node.setCode(a, SOME_CODE);
    return a;
}

/** getPair(address, WETH) calls for `address` that reached the factory: one per routing of it. */
function routings(sc: Scenario<'v2'>, address: string): number {
    const needle = address.slice(2).toLowerCase();
    return sc.node.callLog.filter(
        (c) => c.method === 'eth_call' && c.to === sc.dex.factoryAddress.toLowerCase() && JSON.stringify(c.params).toLowerCase().includes(needle),
    ).length;
}

async function send(text: string): Promise<void> {
    await stepUntil(deliverTelegramMessage({ text, senderId: SENDER, chatId: CHAT }));
}

describe('AUD-BUY-021: one global Telegram cooldown, processed before routing, an unbounded processed set', () => {
    it('global-cooldown-drops-other-address: two different addresses 1 s apart are both routed', async (ctx) => {
        const sc = await intakeScenario();
        const a = alphaAddress(sc, 'cooldown.a');
        const b = alphaAddress(sc, 'cooldown.b');
        await sc.graph.telegramListener.startTelegramListener([sc.ctx]);

        await send(`first ${a}`);
        await stepFor(1_000);
        await send(`second ${b}`);
        // Bounded window: both routings settle well within 20 s of fake time.
        await stepFor(20_000);

        knownBug(ctx, 'AUD-BUY-021', {
            claim: 'global-cooldown-drops-other-address',
            correct: { aRouted: true, bRouted: true },
            observed: { aRouted: true, bRouted: false },
            actual: { aRouted: routings(sc, a) === 1, bRouted: routings(sc, b) === 1 },
            expectedPlain: 'A cooldown only stops the same address being taken twice in a row: a different address posted a second later is routed as well.',
            actualPlain: 'The one global 5-second cooldown dropped the second address silently because a different address had been taken a second earlier; it was never routed.',
        });
        expect(sc.node.submitted).toHaveLength(0);
    });

    it('processed-before-routing: an address whose routing failed is routed when it is posted again later', async (ctx) => {
        const sc = await intakeScenario();
        const a = alphaAddress(sc, 'retry.a');
        await sc.graph.telegramListener.startTelegramListener([sc.ctx]);

        // The drop's pair lookup errors once (the factory read fails), so its routing fails.
        const fault = sc.node.failNext('eth_call', { to: sc.dex.factoryAddress, selector: 'getPair(address,address)' });
        await send(`gem ${a}`);
        await stepFor(20_000);
        expect(fault.fired).toBe(1);
        expect(recordedLogs().some((l) => l.msg === 'Error in handleAlphaDropForChain')).toBe(true);

        // The same address posted again, well after any cooldown.
        await send(`gem again ${a}`);
        await stepFor(20_000);

        knownBug(ctx, 'AUD-BUY-021', {
            claim: 'processed-before-routing',
            correct: { retriedAfterFailedRouting: true },
            observed: { retriedAfterFailedRouting: false },
            actual: { retriedAfterFailedRouting: routings(sc, a) === 2 },
            expectedPlain: 'An address is marked processed only after its routing succeeded, so a drop whose pair lookup failed is tried again when it is posted again.',
            actualPlain: 'The address was marked processed before its routing ran; the pair lookup failed, and the repost was skipped as already processed, so the drop was lost.',
        });
        expect(sc.node.submitted).toHaveLength(0);
    });

    it('processed-set-unbounded: with the processed set bounded (cap 3 here, 10 000 in production), the oldest routed address leaves it and can be routed again', async (ctx) => {
        const sc = await intakeScenario();
        const addrs = ['lru.1', 'lru.2', 'lru.3', 'lru.4'].map((l) => alphaAddress(sc, l));
        // The cap is a function parameter (a test seam no env var reaches); the bot's default is 10 000.
        await (sc.graph.telegramListener.startTelegramListener as (c: unknown[], o?: { processedCap?: number }) => Promise<unknown>)([sc.ctx], { processedCap: 3 });

        for (const a of addrs) {
            await send(`gem ${a}`);
            await stepFor(10_000);
        }
        expect(addrs.map((a) => routings(sc, a))).toEqual([1, 1, 1, 1]);
        // The first address again, after three newer ones were processed.
        await send(`gem again ${addrs[0]}`);
        await stepFor(10_000);

        knownBug(ctx, 'AUD-BUY-021', {
            claim: 'processed-set-unbounded',
            correct: { oldestEvictedAndRoutedAgain: true },
            observed: { oldestEvictedAndRoutedAgain: false },
            actual: { oldestEvictedAndRoutedAgain: routings(sc, addrs[0]) === 2 },
            expectedPlain: 'The processed set is bounded (least recently used out first), so it cannot grow for ever; the oldest address leaves it once newer ones fill it.',
            actualPlain: 'The processed set is a plain Set that is never pruned: the oldest address was still in it after newer ones were added, and the set grows by one entry per address for the life of the process.',
        });
        expect(sc.node.submitted).toHaveLength(0);
    });
});
