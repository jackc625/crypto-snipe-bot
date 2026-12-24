// test/realpath/modules/buy/deliberateBuyAffordability.test.ts
// Phase 28 plan 28-18 (TEST-06, D-07, D-08, D-09): the deliberate buy's affordability checks on the real path
// (src/execution/deliberateExecute.ts executeDeliberateBuy: the entry gate enforceEntryExitAffordability, and the
// public leg's live re-check in src/execution/deliberateBuy.steps.publicleg.ts, both through the real
// checkEntryExitAffordability, src/risk/affordability.ts). Rewritten from test/unit/bot/deliberateBuyAffordability.test.ts,
// which faked the database, ethers' Contract, the tx manager's private leg, the reconciliation, the settle helper
// and the anti-rug and exit modules, and cast a hand-built context and DEX.
//
// CR-01 (21.3-06): the gate prices the deliberate amount itself, never chain.snipeAmount (0.01 ETH in
// test/.env.test), so these cases buy 0.05 ETH where it matters. HI-01: a base-fee rise between the entry gate and
// the public broadcast aborts the public buy. The fees and the balance are real reads of the simulated node (its
// latest block's base fee, eth_maxPriorityFeePerGas, eth_getBalance). The old HI-01 "calm gas" case is covered by
// test/realpath/characterization/deliberateBuyBody.test.ts (28-PRUNE-LIST.md).
//
// The world (as deliberateBuyBody.test.ts): an ETH uniswap-v2 scenario (Flashbots) whose factory answers getPair,
// one private attempt (DELIBERATE_BUY_PRIVATE_ATTEMPTS 1), a 5 s confirm window. Only the harness mocks are in use
// (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { formatEther, parseEther } from 'ethers';
import { encodeResult, type Submitted } from '../../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { driveChain } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { opEntries, opLogged, waitAntiRugArmed } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { missBundlesUntil } from '../../triage/fixtures/AUD-TX-002-lock.ts';
import { must } from '../../../helpers/must.ts';

const GWEI = 1_000_000_000n;
/** The ETH scenario's latest-block base fee and eth_maxPriorityFeePerGas (harness/world.ts CHAIN_NODE.eth). */
const BASE_FEE = 10n * GWEI;
const PRIORITY_FEE = 1n * GWEI;
/** The deliberate amount: five times ETH_SNIPE_AMOUNT (0.01), so a floor priced on the snipe amount differs (CR-01). */
const DELIBERATE = parseEther('0.05');
const SNIPE = parseEther('0.01');
const NOT_LANDED = 'buy.private.not-landed';

/**
 * The deliberate entry floor the gate must price for `amount` at the scenario's fees (src/risk/affordability.ts):
 * amount + worst-case buy gas (maxGasLimit at 2 x base + priority) + the guaranteed public sell with its approval
 * (maxGasLimit + 60k at base x EXIT_GATE_SELL_GAS_BUFFER 2) + the deliberate public-buy reserve (maxGasLimit at
 * base x DELIBERATE_BUY_GAS_BUFFER 2) + the chain's gas cushion.
 */
function deliberateFloor(sc: Scenario, amount: bigint): bigint {
    const gasLimit = sc.ctx.chain.gas.maxGasLimit;
    return (
        amount +
        gasLimit * (2n * BASE_FEE + PRIORITY_FEE) +
        (gasLimit + 60_000n) * 2n * BASE_FEE +
        gasLimit * 2n * BASE_FEE +
        parseEther(sc.ctx.chain.gasBuffer)
    );
}

async function world(): Promise<Scenario<'v2'>> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { MEV_CONFIRM_WINDOW_MS: '5000', DELIBERATE_BUY_PRIVATE_ATTEMPTS: '1' } });
    sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
    return sc;
}

interface Buy {
    done: () => boolean;
    value: () => string | null | undefined;
}

/** The bot's deliberate buy of the scenario token for `amount`, run in the background. */
function buy(sc: Scenario<'v2'>, amount: bigint): Buy {
    let done = false;
    let value: string | null | undefined;
    sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, amount, sc.dex).then(
        (v: string | null) => {
            done = true;
            value = v;
        },
        () => {
            done = true;
        },
    );
    return { done: () => done, value: () => value };
}

function walletSends(sc: Scenario, route: Submitted['route']): Submitted[] {
    const w = sc.wallet.address.toLowerCase();
    return sc.node.submitted.filter((s) => s.route === route && (s.tx.from ?? '').toLowerCase() === w && (s.tx.to ?? '').toLowerCase() !== w);
}

function buyRows(sc: Scenario): Array<{ tx_hash: string; amount_in: string; status: string }> {
    return sc.graph.db.prepare("SELECT tx_hash, amount_in, status FROM trades WHERE action = 'buy' AND token = ?").all(sc.token.toLowerCase()) as Array<{
        tx_hash: string;
        amount_in: string;
        status: string;
    }>;
}

function deliberateIntents(sc: Scenario): number {
    return (sc.graph.db.prepare("SELECT COUNT(*) AS n FROM buy_intents WHERE source = 'deliberate'").get() as { n: number }).n;
}

/** Land the private attempt at its slot and wait for the run to end; returns the one signed private buy. */
async function landPrivate(sc: Scenario<'v2'>, b: Buy): Promise<Submitted> {
    await driveChain(sc, { mode: 'land', until: b.done, what: 'the deliberate buy landing privately', maxVirtualMs: 120_000 });
    const sent = walletSends(sc, 'bundle');
    expect(sent).toHaveLength(1);
    return must(sent[0], 'the private deliberate buy');
}

describe('deliberate-buy affordability on the real path (CR-01, HI-01)', () => {
    it(
        'CR-01: a 0.05 deliberate buy (above the 0.01 snipe amount) on a wallet 1 wei short of its own floor is refused at the entry gate: nothing signed, no intent',
        { timeout: 60_000 },
        async () => {
            const sc = await world();
            const floor = deliberateFloor(sc, DELIBERATE);
            // Setup fact: the same balance covers the floor priced at the snipe amount (what the pre-fix gate priced).
            expect(floor - 1n).toBeGreaterThan(deliberateFloor(sc, SNIPE));
            sc.node.setBalance(sc.wallet.address, floor - 1n);
            const fromLog = recordedLogs().length;
            const b = buy(sc, DELIBERATE);
            await stepUntilTrue(b.done, { what: 'the deliberate buy ending', maxSteps: 5_000 });

            expect(b.value()).toBeNull();
            const refused = opEntries('entry.exit-affordability.refused', fromLog);
            expect(refused.map((e) => e.details)).toEqual([
                expect.objectContaining({ mode: 'deliberate', snipeValue: '0.05', floor: formatEther(floor), balance: formatEther(floor - 1n) }),
            ]);
            expect(deliberateIntents(sc)).toBe(0);
            expect(sc.node.submitted).toHaveLength(0);
            expect(buyRows(sc)).toEqual([]);
        },
    );

    it('CR-01 counter-case: the same balance passes the gate for a buy of the snipe amount, which is signed and lands', { timeout: 120_000 }, async () => {
        const sc = await world();
        sc.node.setBalance(sc.wallet.address, deliberateFloor(sc, DELIBERATE) - 1n);
        const fromLog = recordedLogs().length;
        const b = buy(sc, SNIPE);
        const p1 = await landPrivate(sc, b);

        expect(opEntries('entry.exit-affordability.refused', fromLog)).toEqual([]);
        expect(p1.tx.value).toBe(SNIPE);
        expect(b.value()).toBe(p1.hash);
        expect(buyRows(sc)).toEqual([{ tx_hash: p1.hash, amount_in: SNIPE.toString(), status: 'pending' }]);
        await waitAntiRugArmed(sc);
    });

    it(
        'CR-01: a 0.05 deliberate buy the wallet can afford passes the gate and is signed and lands for 0.05 (no false refusal)',
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            sc.node.setBalance(sc.wallet.address, deliberateFloor(sc, DELIBERATE) + parseEther('1'));
            const fromLog = recordedLogs().length;
            const b = buy(sc, DELIBERATE);
            const p1 = await landPrivate(sc, b);

            expect(opEntries('entry.exit-affordability.refused', fromLog)).toEqual([]);
            expect(p1.tx.value).toBe(DELIBERATE);
            expect(b.value()).toBe(p1.hash);
            expect(buyRows(sc)).toEqual([{ tx_hash: p1.hash, amount_in: DELIBERATE.toString(), status: 'pending' }]);
            await waitAntiRugArmed(sc);
        },
    );

    it(
        'HI-01: the base fee rises 50x between the entry gate and the public broadcast: the live re-check aborts the public buy fail-closed (nothing public sent, nothing bought, alerted)',
        { timeout: 120_000 },
        async () => {
            const sc = await world();
            // A thin margin above the floor at the calm base fee: the entry gate passes.
            sc.node.setBalance(sc.wallet.address, deliberateFloor(sc, DELIBERATE) + parseEther('0.001'));
            // The guard's token balance read (after the private leg reported not landed, before the re-check) is held
            // while a block with a 50x base fee is mined.
            const held = sc.node.hold('eth_call', { to: sc.token, selector: 'balanceOf(address)', after: () => opLogged(NOT_LANDED) });
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const b = buy(sc, DELIBERATE);
            await missBundlesUntil(sc, { until: () => held.heldCount === 1, what: "the guard's token balance read", maxVirtualMs: 300_000 });
            sc.node.mine({ include: [], baseFeePerGas: 50n * BASE_FEE });
            await stepFor(1_000, 50);
            held.release();
            await stepUntilTrue(b.done, { what: 'the deliberate buy ending', maxSteps: 20_000 });

            expect(b.value()).toBeNull();
            expect(opEntries('entry.exit-affordability.refused', fromLog)).toEqual([]);
            expect(walletSends(sc, 'bundle')).toHaveLength(1);
            const refused = opEntries('buy.fallback.affordability.refused', fromLog);
            expect(refused.map((e) => [e.amountIn, (e.details as { baseFeeWei?: unknown } | undefined)?.baseFeeWei])).toEqual([
                [DELIBERATE.toString(), (50n * BASE_FEE).toString()],
            ]);
            const alerts = recordedAlerts()
                .slice(fromAlert)
                .map((a) => a.message);
            expect(alerts.filter((m) => m.startsWith('*[DELIBERATE BUY → PUBLIC ABORTED]* live affordability re-check failed'))).toHaveLength(1);
            expect(walletSends(sc, 'public')).toEqual([]);
            expect(buyRows(sc)).toEqual([]);
        },
    );
});
