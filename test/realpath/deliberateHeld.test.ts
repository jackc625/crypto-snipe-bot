// test/realpath/deliberateHeld.test.ts
// Phase 24 plan 24-13 (operator ruling D-70, 24-CONTEXT.md; review DELIBERATE-HELD-REVIEW-01; cards OD-26,
// OD-69): a deliberate buy is refused while the chain still holds the token: an open position in it (a buy
// row with status 'pending', D-23, a held position after a failed exit included) or a buy of it in flight
// (an unresolved buy intent). One check (src/bot.ts deliberateHeldReason) runs before the typed confirmation
// (checkDeliberateBuyGuards, so the operator is never asked to confirm a buy that will be refused) and again
// inside the nonce lock before the intent row (refuseDeliberateIfHeld, for a direct caller). The refusal is
// logged deliberate.skip.held and alerted, nothing is sent, and the bot keeps running with every open
// position monitored. A token whose earlier buys are all closed ('sold') or never landed ('failed') is bought
// as before. Not overridable.
//
// These plain cases pin the containment commit that adds the refusal (24-FIX-PROTOCOL.md section 2:
// Pinned-by); its pinned proof reverses that commit and runs this file (RED: the refusal cases fail on
// their assertions; the closed-token case passes either way).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { getAddress, parseEther } from 'ethers';
import { encodeResult } from './harness/chain.ts';
import { recordedAlerts, recordedLogs } from './harness/capture.ts';
import { createScenario, stepFor, type Scenario } from './harness/world.ts';
import { driveChain, heldPosition } from './triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { opEntries } from './triage/fixtures/AUD-EXIT-002-position.ts';
import { settleAntiRugArming } from './triage/fixtures/AUD-TX-002-lock.ts';

/** Operator input for the startup step: lines given up front or fed later; counts every read. */
function scriptedIo(initial: string[] = []): { io: { write(t: string): void; readLine(): Promise<string | null> }; feed(line: string): void; reads(): number } {
    const lines = [...initial];
    const waiters: Array<(l: string | null) => void> = [];
    let count = 0;
    return {
        io: {
            write: (_t: string): void => undefined,
            readLine: (): Promise<string | null> => {
                count += 1;
                return lines.length > 0 ? Promise.resolve(lines.shift()!) : new Promise<string | null>((resolve) => waiters.push(resolve));
            },
        },
        feed: (line: string): void => {
            const w = waiters.shift();
            if (w) w(line);
            else lines.push(line);
        },
        reads: () => count,
    };
}

function walletSubmissions(sc: Scenario, from: number): number {
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.submitted.slice(from).filter((s) => (s.tx.from ?? '').toLowerCase() === wallet).length;
}

function deliberateIntents(sc: Scenario): number {
    return (sc.graph.db.prepare("SELECT COUNT(*) AS n FROM buy_intents WHERE source = 'deliberate'").get() as { n: number }).n;
}

function openBuyRows(sc: Scenario): number {
    return (
        sc.graph.db
            .prepare("SELECT COUNT(*) AS n FROM trades WHERE lower(token) = lower(?) AND chain = ? AND action = 'buy' AND status = 'pending'")
            .get(sc.token, sc.chain) as { n: number }
    ).n;
}

/** Trade ids whose exit_state the bot wrote since timeline entry `from` (each exit-monitor poll ends with that write). */
function exitStateWrites(sc: Scenario, from: number): number[] {
    return sc.timeline.entries
        .slice(from)
        .filter((e) => e.kind === 'db' && e.table === 'exit_state' && (e.op === 'insert' || e.op === 'update'))
        .map((e) => Number((e as { row: Record<string, unknown> }).row.trade_id));
}

function instructionFor(token: string): { chain: string; token: string; amountWei: bigint; amountText: string } {
    return { chain: 'eth', token: getAddress(token), amountWei: parseEther('0.01'), amountText: '0.01' };
}

describe('D-70: a deliberate buy is refused while the chain still holds the token', () => {
    it(
        'a deliberate buy of a token with an open position is refused before the typed confirmation: logged deliberate.skip.held and alerted, nothing sent, and the bot keeps monitoring the position',
        { timeout: 120_000 },
        async () => {
            const sc = (await createScenario({ chain: 'eth', dexType: 'v2' })) as Scenario<'v2'>;
            const pos = await heldPosition(sc);
            // Past SNIPE_COOLDOWN_MS (30 s in test/.env.test) since T's buy, so no other guard refuses.
            await driveChain(sc, { mode: 'land', until: () => false, what: 'past the cooldown', maxVirtualMs: 31_000 }).catch(() => undefined);
            sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
            const fromSubmit = sc.node.submitted.length;
            const fromAlert = recordedAlerts().length;
            const fromLog = recordedLogs().length;
            const io = scriptedIo();
            let done = false;
            sc.graph.bot.runDeliberateBuy([sc.ctx], instructionFor(sc.token), io.io as never).then(
                () => (done = true),
                () => (done = true),
            );
            await driveChain(sc, {
                mode: 'land',
                until: () => done || io.reads() > 0,
                what: 'the deliberate step refusing or prompting',
                maxVirtualMs: 60_000,
            });
            const promptReads = io.reads();
            // A refusing line ends a step that reached a prompt (never read when the step refused at once).
            io.feed('no');
            await driveChain(sc, { mode: 'land', until: () => done, what: 'the deliberate step ending', maxVirtualMs: 60_000 });

            expect({ promptReads, held: opEntries('deliberate.skip.held', fromLog).map((e) => [e.where, e.reason, e.tradeId]) }).toEqual({
                promptReads: 0,
                held: [['before-confirmation', 'open-position', pos.tradeId]],
            });
            expect(
                recordedAlerts()
                    .slice(fromAlert)
                    .filter(
                        (a) => String(a.message).startsWith('*[DELIBERATE BUY REFUSED]*') && String(a.message).toLowerCase().includes(sc.token.toLowerCase()),
                    ),
            ).toHaveLength(1);
            expect(walletSubmissions(sc, fromSubmit)).toBe(0);
            expect(deliberateIntents(sc)).toBe(0);
            expect(opEntries('deliberate-buy.banner', fromLog)).toEqual([]);
            // The claim and the forced reservation are released: the risk gate counts the one open position.
            const { riskCountedInputs } = await import('../../src/risk/riskManager.ts');
            expect(riskCountedInputs('eth').openPositions).toBe(1);
            // The bot keeps running and monitoring: the position is open, registered with anti-rug, and polled.
            expect(openBuyRows(sc)).toBe(1);
            expect(sc.graph.registry.getRegisteredPositions('eth').some((p) => p.tradeId === pos.tradeId)).toBe(true);
            const fromTimeline = sc.timeline.entries.length;
            await stepFor(10_000);
            expect(exitStateWrites(sc, fromTimeline)).toContain(pos.tradeId);
        },
    );

    it('a held position after a failed exit refuses a deliberate buy of its token at the guard step', { timeout: 60_000 }, async () => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2' })) as Scenario<'v2'>;
        const pos = await heldPosition(sc);
        // The position's exit failed and the wallet still holds it (D-23: the buy row stays 'pending').
        sc.graph.db.prepare("UPDATE exit_state SET exit_status = 'exit_failed_held' WHERE trade_id = ?").run(pos.tradeId);
        const fromLog = recordedLogs().length;
        const verdict = sc.graph.bot.checkDeliberateBuyGuards(sc.ctx, instructionFor(sc.token));
        sc.graph.bot.releaseDeliberateHold(verdict);
        expect({ refusals: verdict.refusals, held: opEntries('deliberate.skip.held', fromLog).map((e) => [e.where, e.reason, e.tradeId]) }).toEqual({
            refusals: ['held'],
            held: [['before-confirmation', 'open-position', pos.tradeId]],
        });
    });

    it(
        'a deliberate buy of a token with an unresolved buy intent is refused at the guard step, before the typed confirmation',
        { timeout: 60_000 },
        async () => {
            const sc = (await createScenario({ chain: 'eth', dexType: 'v2' })) as Scenario<'v2'>;
            // A buy of the token whose outcome is still open (an earlier process's intent, 'claimed').
            const intentId = Number(
                sc.graph.dbModule.insertBuyIntent.run({
                    chain: 'eth',
                    token: sc.token.toLowerCase(),
                    wallet: sc.wallet.address,
                    source: 'snipe',
                    poolType: 'v2',
                    dexName: sc.dex.name,
                    feeTier: null,
                    pairOrPool: sc.pair,
                    amountInWei: parseEther('0.01').toString(),
                    createdBlock: sc.node.head,
                }).lastInsertRowid,
            );
            const fromLog = recordedLogs().length;
            const verdict = sc.graph.bot.checkDeliberateBuyGuards(sc.ctx, instructionFor(sc.token));
            sc.graph.bot.releaseDeliberateHold(verdict);
            expect({ refusals: verdict.refusals, held: opEntries('deliberate.skip.held', fromLog).map((e) => [e.where, e.reason, e.intentId]) }).toEqual({
                refusals: ['held'],
                held: [['before-confirmation', 'intent-unresolved', intentId]],
            });
        },
    );

    it(
        'a deliberate buy of a token whose earlier buys are all closed or never landed is not refused as held and reaches the typed confirmation',
        { timeout: 120_000 },
        async () => {
            const sc = (await createScenario({ chain: 'eth', dexType: 'v2' })) as Scenario<'v2'>;
            sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
            // Three days ago: one buy of the token fully closed (its buy row 'sold', its sell row) and one buy
            // that never landed ('failed'). Old enough that no cooldown or daily-loss window sees them.
            const at = Math.floor(Date.now() / 1000) - 3 * 86_400;
            const insert = sc.graph.db.prepare(
                'INSERT INTO trades (token, chain, action, tx_hash, timestamp, amount_in, amount_out, status, buy_trade_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            );
            const closed = Number(
                insert.run(sc.token.toLowerCase(), 'eth', 'buy', `0x${'c1'.repeat(32)}`, at, parseEther('0.01').toString(), null, 'sold', null).lastInsertRowid,
            );
            insert.run(sc.token.toLowerCase(), 'eth', 'sell', `0x${'c2'.repeat(32)}`, at + 600, '1000', parseEther('0.012').toString(), 'sold', closed);
            insert.run(sc.token.toLowerCase(), 'eth', 'buy', `0x${'c3'.repeat(32)}`, at + 1200, parseEther('0.01').toString(), null, 'failed', null);
            const fromSubmit = sc.node.submitted.length;
            const fromLog = recordedLogs().length;
            const io = scriptedIo();
            let done = false;
            sc.graph.bot.runDeliberateBuy([sc.ctx], instructionFor(sc.token), io.io as never).then(
                () => (done = true),
                () => (done = true),
            );
            await driveChain(sc, { mode: 'land', until: () => done || io.reads() > 0, what: 'the deliberate step reaching its prompt', maxVirtualMs: 60_000 });
            const promptReads = io.reads();
            // The operator does not confirm (a line that is not the BUY phrase): nothing is sent.
            io.feed('no');
            await driveChain(sc, { mode: 'land', until: () => done, what: 'the deliberate step ending', maxVirtualMs: 60_000 });
            expect(opEntries('deliberate.skip.held', fromLog)).toEqual([]);
            expect(promptReads).toBe(1);
            expect(opEntries('deliberate-buy.banner', fromLog)).toHaveLength(1);
            expect(opEntries('deliberate.refused', fromLog).map((e) => e.reason)).toEqual(['confirmation']);
            expect(walletSubmissions(sc, fromSubmit)).toBe(0);
        },
    );

    it(
        'a direct executeDeliberateBuy call of a token with an open position is refused inside the nonce lock before its intent row, and nothing is sent',
        { timeout: 180_000 },
        async () => {
            const sc = (await createScenario({ chain: 'eth', dexType: 'v2' })) as Scenario<'v2'>;
            const pos = await heldPosition(sc);
            // Past SNIPE_COOLDOWN_MS since T's buy, so the signing-time guards pass and the held check decides.
            await driveChain(sc, { mode: 'land', until: () => false, what: 'past the cooldown', maxVirtualMs: 31_000 }).catch(() => undefined);
            sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
            const fromSubmit = sc.node.submitted.length;
            const fromLog = recordedLogs().length;
            let outcome: unknown;
            sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, parseEther('0.01'), sc.dex).then(
                (v: unknown) => (outcome = v),
                (e: unknown) => (outcome = e),
            );
            await driveChain(sc, { mode: 'land', until: () => outcome !== undefined, what: 'the deliberate buy settling', maxVirtualMs: 300_000 });
            await settleAntiRugArming(sc, 1);
            expect({
                outcome: (outcome as Error)?.name ?? String(outcome),
                held: opEntries('deliberate.skip.held', fromLog).map((e) => [e.where, e.reason, e.tradeId]),
            }).toEqual({
                outcome: 'DeliberateBuyRefused',
                held: [['in-lock', 'open-position', pos.tradeId]],
            });
            expect(walletSubmissions(sc, fromSubmit)).toBe(0);
            expect(deliberateIntents(sc)).toBe(0);
            expect(openBuyRows(sc)).toBe(1);
        },
    );
});
