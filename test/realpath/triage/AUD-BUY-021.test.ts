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
// scenario's live pair, and the real handleNewPairForChain takes it. The scenario's HoneypotChecker
// fails its V2 round trip, so the handler judges the token and refuses it at its honeypot gate right
// after "New pair detected": a routing is cheap and buys nothing. (It was MAX_OPEN_POSITIONS=0, a
// risk-gate refusal; since plan 24-25 Task 6, AUD-BUY-056, that refusal decides nothing about the token
// and leaves the address retryable, so these cases need a routing that judges the token.) Measured per
// address: how many getPair(address, WETH) calls reached the factory (one per
// routing of that address).
//
// Fixed by plan 24-11 Task 2 (OD-31, D-11): the cooldown is per address; handleAlphaDropForChain
// returns an explicit outcome ('routed' | 'no-pair' | 'error') and the listener marks an address
// processed on a chain only on 'routed'; while an address is routed it is in flight (claimed before
// the first await), so a duplicate message during routing is skipped (telegram.skip.in-flight); the
// processed set and the cooldown map are bounded LRUs (10 000; startTelegramListener's
// processedCap option, a function parameter no env var reaches). The three claims are fixedBug calls
// (correct unchanged); two plain cases: a drop with no pair yet is retried and routed once the pair
// exists, and two identical messages during one routing produce one routing.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { encodeResult, labelAddress, REVERT_EMPTY } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { botAlphaDropHandlers, deliverTelegramMessage } from '../harness/telegram.ts';
import { createScenario, stepFor, stepUntil, type Scenario } from '../harness/world.ts';

const SENDER = '111222333';
const CHAT = '-1009876543210';
/** Bytecode the fake node answers eth_getCode with for each alpha address (any non-empty code). */
const SOME_CODE = '0x6080604052348015600f57600080fd5b50';

/** A live V2 pair; every alpha address below is a contract and the factory maps it to that pair. */
async function intakeScenario(): Promise<Scenario<'v2'>> {
    const sc = await createScenario({
        chain: 'eth',
        dexType: 'v2',
        overrides: { TELEGRAM_ALLOW_MODE: 'sender', TELEGRAM_ALLOWED_SENDERS: SENDER, TELEGRAM_ALLOWED_CHANNELS: '' },
    });
    await sc.fireNewPair();
    sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
    sc.node.setRead(sc.checker, 'checkV2(address,address,uint256)', REVERT_EMPTY);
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
        await sc.graph.telegramListener.startTelegramListener([sc.ctx], { alphaDropHandlers: botAlphaDropHandlers(sc.graph) });

        await send(`first ${a}`);
        await stepFor(1_000);
        await send(`second ${b}`);
        // Bounded window: both routings settle well within 20 s of fake time.
        await stepFor(20_000);

        // closes-finding: AUD-BUY-021
        fixedBug(ctx, 'AUD-BUY-021', {
            claim: 'global-cooldown-drops-other-address',
            correct: { aRouted: true, bRouted: true },
            actual: { aRouted: routings(sc, a) === 1, bRouted: routings(sc, b) === 1 },
        });
        expect(sc.node.submitted).toHaveLength(0);
    });

    it('processed-before-routing: an address whose routing failed is routed when it is posted again later', async (ctx) => {
        const sc = await intakeScenario();
        const a = alphaAddress(sc, 'retry.a');
        await sc.graph.telegramListener.startTelegramListener([sc.ctx], { alphaDropHandlers: botAlphaDropHandlers(sc.graph) });

        // The drop's pair lookup errors once (the factory read fails), so its routing fails.
        const fault = sc.node.failNext('eth_call', { to: sc.dex.factoryAddress, selector: 'getPair(address,address)' });
        await send(`gem ${a}`);
        await stepFor(20_000);
        expect(fault.fired).toBe(1);
        expect(recordedLogs().some((l) => l.msg === 'Error in handleAlphaDropForChain')).toBe(true);

        // The same address posted again, well after any cooldown.
        await send(`gem again ${a}`);
        await stepFor(20_000);

        // closes-finding: AUD-BUY-021
        fixedBug(ctx, 'AUD-BUY-021', {
            claim: 'processed-before-routing',
            correct: { retriedAfterFailedRouting: true },
            actual: { retriedAfterFailedRouting: routings(sc, a) === 2 },
        });
        expect(sc.node.submitted).toHaveLength(0);
    });

    it('processed-set-unbounded: with the processed set bounded (cap 3 here, 10 000 in production), the oldest routed address leaves it and can be routed again', async (ctx) => {
        const sc = await intakeScenario();
        const addrs: [string, string, string, string] = [
            alphaAddress(sc, 'lru.1'),
            alphaAddress(sc, 'lru.2'),
            alphaAddress(sc, 'lru.3'),
            alphaAddress(sc, 'lru.4'),
        ];
        // The cap is a function parameter (a test seam no env var reaches); the bot's default is 10 000.
        await sc.graph.telegramListener.startTelegramListener([sc.ctx], { processedCap: 3, alphaDropHandlers: botAlphaDropHandlers(sc.graph) });

        for (const a of addrs) {
            await send(`gem ${a}`);
            await stepFor(10_000);
        }
        expect(addrs.map((a) => routings(sc, a))).toEqual([1, 1, 1, 1]);
        // The first address again, after three newer ones were processed.
        await send(`gem again ${addrs[0]}`);
        await stepFor(10_000);

        // closes-finding: AUD-BUY-021
        fixedBug(ctx, 'AUD-BUY-021', {
            claim: 'processed-set-unbounded',
            correct: { oldestEvictedAndRoutedAgain: true },
            actual: { oldestEvictedAndRoutedAgain: routings(sc, addrs[0]) === 2 },
        });
        expect(sc.node.submitted).toHaveLength(0);
    });

    it('a drop with no pair yet is not marked processed: once the pair exists it is retried and routed, then not routed again', async () => {
        const sc = await intakeScenario();
        const a = alphaAddress(sc, 'nopair.a');
        // No pair or pool on any of the chain's DEX factories yet (alphaDrop asks each in turn).
        const ZERO = '0x0000000000000000000000000000000000000000';
        for (const d of sc.ctx.chain.dexes) {
            if (d.dexType === 'v2') sc.node.setRead(d.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [ZERO]));
            else sc.node.setRead(d.factoryAddress, 'getPool(address,address,uint24)', encodeResult(['address'], [ZERO]));
        }
        await sc.graph.telegramListener.startTelegramListener([sc.ctx], { alphaDropHandlers: botAlphaDropHandlers(sc.graph) });

        await send(`early ${a}`);
        await stepFor(10_000);
        expect(routings(sc, a)).toBe(1);
        expect(
            recordedLogs()
                .filter((l) => l.obj?.op === 'telegram.routing.outcome' && l.obj?.address === a)
                .map((l) => l.obj?.outcome),
        ).toEqual(['no-pair']);
        expect(recordedLogs().some((l) => l.msg === 'New pair detected')).toBe(false);

        // The pair appears; the same address posted again is routed into the buy handler.
        sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
        await send(`now ${a}`);
        await stepFor(10_000);
        expect(routings(sc, a)).toBe(2);
        expect(
            recordedLogs()
                .filter((l) => l.obj?.op === 'telegram.routing.outcome' && l.obj?.address === a)
                .map((l) => l.obj?.outcome),
        ).toEqual(['no-pair', 'routed']);
        expect(recordedLogs().filter((l) => l.msg === 'New pair detected')).toHaveLength(1);

        // Routed once: a third post is not routed again.
        await send(`again ${a}`);
        await stepFor(10_000);
        expect(routings(sc, a)).toBe(2);
        expect(sc.node.submitted).toHaveLength(0);
    });

    it('two identical messages during one routing produce one routing (the second is skipped as in flight)', async () => {
        const sc = await intakeScenario();
        const a = alphaAddress(sc, 'inflight.a');
        await sc.graph.telegramListener.startTelegramListener([sc.ctx], { alphaDropHandlers: botAlphaDropHandlers(sc.graph) });
        // The routing's pair lookup is held, so the routing is still running when the repost arrives.
        const held = sc.node.hold('eth_call', { to: sc.dex.factoryAddress, selector: 'getPair(address,address)' });

        await send(`gem ${a}`);
        // Past the per-address cooldown, still inside the routing.
        await stepFor(6_000);
        await send(`gem ${a}`);
        expect(recordedLogs().filter((l) => l.obj?.op === 'telegram.skip.in-flight' && l.obj?.address === a)).toHaveLength(1);

        held.release();
        await stepFor(10_000);
        expect(routings(sc, a)).toBe(1);
        expect(recordedLogs().filter((l) => l.msg === 'New pair detected')).toHaveLength(1);
        expect(
            recordedLogs()
                .filter((l) => l.obj?.op === 'telegram.routing.outcome' && l.obj?.address === a)
                .map((l) => l.obj?.outcome),
        ).toEqual(['routed']);
        expect(sc.node.submitted).toHaveLength(0);
    });
});
