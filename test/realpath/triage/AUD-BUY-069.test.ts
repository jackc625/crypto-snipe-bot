// test/realpath/triage/AUD-BUY-069.test.ts
// Phase 27 plan 27-33 (operator ruling D-43): AUD-BUY-069, registered from the 27-24 D-13 finding F27-BUY-001 (its
// Phase 27 alias). On BSC (bloXroute), after the deliberate buy's private attempt stays open, the bot cancels its nonce
// with a 0-value transfer to the wallet; once that cancel mined, the public fallback is signed on the same (already
// used) nonce and the node refuses it. The public fallback never runs and nothing is bought.
//
// The sites: src/execution/deliberateBuy.steps.ts records the cancel in the intent's signed hashes (cancel: true);
// src/execution/deliberateBuy.steps.publicleg.ts pins the public leg's nonce to the intent row's nonce whenever anything
// was signed privately (the cancel counts), and populates the public swap with that nonce.
//
// Proof on the real path, moved here from test/realpath/characterization/deliberateBuyBody.test.ts (27-24, commit
// d9f82a3d; D-43), with the same harness, the same assertion and the same recorded values: the bot's own deliberate
// buy (executeDeliberateBuy) on a BSC v2 scenario with one private attempt and a 5 s confirm window, a block every 3 s
// that includes the wallet's accepted cancel and public sends. The pin case (119:20, the cancel arm) keeps a plain
// assertion of today's value, so the branch stays pinned there.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { parseEther } from 'ethers';
import { encodeResult, type Submitted } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { knownBug } from '../harness/knownBug.ts';
import { createScenario, stepFor, type Scenario, type ScenarioChain } from '../harness/world.ts';
import { opEntries } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

const AMOUNT = parseEther('0.01');
const NOT_LANDED = 'buy.private.not-landed';

interface Buy {
    done(): boolean;
    value(): string | null | undefined;
    error(): unknown;
}

async function world(overrides: Record<string, string> = {}, chain: ScenarioChain = 'eth'): Promise<Scenario<'v2'>> {
    const sc = await createScenario({
        chain,
        dexType: 'v2',
        overrides: { MEV_CONFIRM_WINDOW_MS: '5000', DELIBERATE_BUY_PRIVATE_ATTEMPTS: '1', ...overrides },
    });
    sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
    return sc;
}

/** The bot's deliberate buy of `token` (default: the scenario token), run in the background. */
function buy(sc: Scenario<'v2'>, token = sc.token, dex = sc.dex): Buy {
    let done = false;
    let value: string | null | undefined;
    let error: unknown;
    sc.graph.bot.executeDeliberateBuy(sc.ctx, token, AMOUNT, dex).then(
        (v: string | null) => {
            done = true;
            value = v;
        },
        (e: unknown) => {
            done = true;
            error = e;
        },
    );
    return { done: () => done, value: () => value, error: () => error };
}

function walletSends(sc: Scenario, route: Submitted['route']): Submitted[] {
    const w = sc.wallet.address.toLowerCase();
    return sc.node.submitted.filter((s) => s.route === route && (s.tx.from ?? '').toLowerCase() === w && (s.tx.to ?? '').toLowerCase() !== w);
}

function buyRows(sc: Scenario, token: string): Array<{ id: number; tx_hash: string; status: string }> {
    return sc.graph.db.prepare("SELECT id, tx_hash, status FROM trades WHERE action = 'buy' AND token = ? ORDER BY id").all(token.toLowerCase()) as Array<{
        id: number;
        tx_hash: string;
        status: string;
    }>;
}

describe('AUD-BUY-069: the BSC deliberate buy after a cancelled private nonce', () => {
    it("signs its public leg on the cancel's used nonce, which the node refuses: nothing is bought (alias F27-BUY-001)", { timeout: 240_000 }, async (ctx) => {
        const sc = await world({}, 'bsc');
        sc.node.setBalance(sc.wallet.address, parseEther('10'));
        const w = sc.wallet.address.toLowerCase();
        const cancels = (): Submitted[] =>
            sc.node.submitted.filter((s) => s.route === 'public' && (s.tx.from ?? '').toLowerCase() === w && (s.tx.to ?? '').toLowerCase() === w);
        const fromLog = recordedLogs().length;
        const b = buy(sc);
        const end = Date.now() + 240_000;
        let next = Date.now() + 3_000;
        while (!b.done()) {
            if (Date.now() >= end) throw new Error('the BSC deliberate buy did not end');
            await stepFor(250, 50);
            if (Date.now() >= next) {
                const include = cancels()
                    .filter((s) => s.status === 'accepted')
                    .map((s) => s.hash);
                const pubs = walletSends(sc, 'public')
                    .filter((s) => s.status === 'accepted')
                    .map((s) => s.hash);
                sc.node.mine({ include: [...include, ...pubs] });
                next = Date.now() + 3_000;
            }
        }
        expect(cancels()).toHaveLength(1);
        const cancel = must(cancels()[0], 'cancel');
        expect(sc.node.statusOf(cancel.hash)).toBe('mined');
        const row = sc.graph.db.prepare("SELECT state, resolution_reason, signed_hashes FROM buy_intents WHERE source = 'deliberate'").get() as {
            state: string;
            resolution_reason: string;
            signed_hashes: string;
        };
        expect(JSON.parse(row.signed_hashes)).toEqual(
            expect.arrayContaining([expect.objectContaining({ hash: cancel.hash, nonce: cancel.tx.nonce, cancel: true })]),
        );
        expect(opEntries('bloxroute.cancel.mined', fromLog)).toHaveLength(1);
        expect(opEntries(NOT_LANDED, fromLog)).toHaveLength(1);
        expect(opEntries('buy.fallback.public.submit', fromLog)).toHaveLength(1);
        expect(row).toMatchObject({ state: 'not-landed', resolution_reason: `cancelled: ${cancel.hash}` });
        expect(buyRows(sc, sc.token)).toEqual([]);
        const err = b.error();
        knownBug(ctx, 'AUD-BUY-069', {
            claim: 'deliberate-public-leg-pinned-to-cancelled-nonce',
            correct: { publicBuySent: true, refusedByNode: false },
            observed: { publicBuySent: false, refusedByNode: true },
            actual: { publicBuySent: walletSends(sc, 'public').length > 0, refusedByNode: String(err).includes('nonce has already been used') },
            expectedPlain:
                "After the bloXroute nonce cancel mined (the private attempt can no longer land), the deliberate buy's public fallback is signed on the wallet's next nonce and broadcast",
            actualPlain:
                "The public leg is pinned to the intent row's nonce, which is the cancel's (already used) nonce: the node refuses the broadcast (nonce has already been used), the deliberate buy throws after alerting that it is buying publicly, and nothing is bought",
        });
    });
});
