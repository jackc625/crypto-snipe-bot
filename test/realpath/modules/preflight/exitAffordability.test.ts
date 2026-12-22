// test/realpath/modules/preflight/exitAffordability.test.ts
// The buy-time entry affordability gate (src/risk/affordability.ts checkEntryExitAffordability, exported
// through src/ops/preflight/index.ts; Phase 21.2 plan 21.2-08, STOP-THE-LINE-04-A, D-EXIT-AFFORDABILITY-GATE):
// never enter a position the wallet cannot guarantee an exit from. The gate refuses unless
//   balance >= snipeValue + worstCaseBuyGas + worstCasePublicSellGas (+ worstCasePublicBuyGas, deliberate) + cushion
// where worstCaseBuyGas = maxGasLimit x (2 x base fee + priority fee) (plan 24-12, AUD-TX-007) and
// worstCasePublicSellGas = (maxGasLimit + 60k approval) x (base fee x EXIT_GATE_SELL_GAS_BUFFER), a normal-priced
// public sell. It fails closed on any read error.
//
// Phase 28 plan 28-28 Task 2 (TEST-06, D-07, D-10): moved here from test/unit/preflight/exitAffordability.test.ts,
// which faked the database module, the transaction manager, the notifier and the logger, and cast a hand-built
// chain with a provider fake (getBalance, getFeeData, getBlock) to the chain type 22 times. Its fee reads need a
// chain, so each case runs the real gate on the scenario's ETH chain context: the wallet balance, the latest block's
// base fee and the priority fee are the fake node's answers (eth_getBalance, eth_getBlockByNumber,
// eth_maxPriorityFeePerGas), a failed read is the node's JSON-RPC error, and the buffers go through the scenario
// overrides. The pure computeWorstCasePublicExitGas case moved with its file.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it, vi } from 'vitest';
import { parseEther, parseUnits } from 'ethers';
import { createScenario, stepFor, stepUntil, type Scenario } from '../../harness/world.ts';
import type { PreflightChain, PreflightResult } from '../../../../src/ops/preflight/index.ts';
import { must } from '../../../helpers/must.ts';

const TEST_TIMEOUT_MS = 60_000;

// The fee market of each case: a 20 gwei base fee (one mined block) and a 10 gwei priority fee, so real ethers'
// getFeeData answers maxFeePerGas = 2 x 20 + 10 = 50 gwei, the most the buy can be submitted at.
const BASE_FEE_WEI = parseUnits('20', 'gwei');
const PRIORITY_WEI = parseUnits('10', 'gwei');
const MAX_FEE_WEI = 2n * BASE_FEE_WEI + PRIORITY_WEI;
const APPROVAL_GAS = 60_000n;

// EXIT_GATE_SELL_GAS_BUFFER and DELIBERATE_BUY_GAS_BUFFER defaults (src/config/envNumber.ts ENV_NUMBER_SPECS).
const EXIT_GATE_BUFFER_DEFAULT = 2.0;
const DELIBERATE_BUY_BUFFER_DEFAULT = 2.0;

interface GateWorld {
    sc: Scenario;
    chain: PreflightChain;
    /** The real gate on the scenario's chain, under virtual time. */
    gate: (mode?: 'snipe' | 'deliberate', buyValueWei?: bigint) => Promise<PreflightResult>;
    /** Set the wallet's balance on the node, then let ethers' 250 ms request cache of an earlier read expire. */
    fund: (wei: bigint) => Promise<void>;
}

/** An ETH scenario at the test's fee market, the gate bound to its real chain context. */
async function gateWorld(overrides?: Record<string, string>): Promise<GateWorld> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides });
    sc.node.setFees({ maxPriorityFeePerGas: PRIORITY_WEI });
    sc.node.mine({ include: [], baseFeePerGas: BASE_FEE_WEI });
    const { checkEntryExitAffordability } = await import('../../../../src/ops/preflight/index.ts');
    const chain: PreflightChain = { ...sc.ctx.chain, httpProvider: sc.ctx.httpProvider, wallet: sc.ctx.wallet };
    return {
        sc,
        chain,
        gate: (mode, buyValueWei) => stepUntil(checkEntryExitAffordability(chain, mode, buyValueWei)),
        fund: async (wei) => {
            sc.node.setBalance(sc.wallet.address, wei);
            await stepFor(1_000);
        },
    };
}

/** The base fee scaled by a buffer, as the gate's fractional-bigint multiplier does it. */
function buffered(buffer: number): bigint {
    return (BASE_FEE_WEI * BigInt(Math.round(buffer * 100))) / 100n;
}

/** The snipe-mode floor priced on `buyValueWei` (default the chain's snipe amount). */
function expectedFloorWei(chain: PreflightChain, buffer = EXIT_GATE_BUFFER_DEFAULT, buyValueWei = parseEther(chain.snipeAmount)): bigint {
    const buyGas = chain.gas.maxGasLimit * MAX_FEE_WEI;
    const sellGas = (chain.gas.maxGasLimit + APPROVAL_GAS) * buffered(buffer);
    return buyValueWei + buyGas + sellGas + parseEther(chain.gasBuffer);
}

/** The deliberate mode's public-buy reserve: maxGasLimit x (base fee x DELIBERATE_BUY_GAS_BUFFER), no approval. */
function deliberateBuyReserveWei(chain: PreflightChain, buffer = DELIBERATE_BUY_BUFFER_DEFAULT): bigint {
    return chain.gas.maxGasLimit * buffered(buffer);
}

/** A details field the gate formats with ethers.formatEther, back in wei. */
function weiOf(result: PreflightResult, key: string): bigint {
    return parseEther(String(result.details?.[key]));
}

describe('checkEntryExitAffordability (buy-time entry gate) on the real path', () => {
    it('Test 1 (refuse thin): balance below the floor REFUSES the snipe (passed:false) + structured payload', { timeout: TEST_TIMEOUT_MS }, async () => {
        const w = await gateWorld();
        const floor = expectedFloorWei(w.chain);
        await w.fund(floor - 1n);
        const result = await w.gate();
        expect(result.passed).toBe(false);
        expect(result.check).toBe('entry-exit-affordability');
        expect(result.chain).toBe('eth');
        expect(result.reason).toMatch(/^entry-exit-affordability \(snipe\): wallet cannot guarantee an exit — balance /);
        expect(weiOf(result, 'balance')).toBe(floor - 1n);
        expect(weiOf(result, 'floor')).toBe(floor);
        // The worst-case PUBLIC sell gas term is surfaced in the payload, at the real base fee the node served.
        expect(weiOf(result, 'worstCasePublicSellGas')).toBe((w.chain.gas.maxGasLimit + APPROVAL_GAS) * buffered(EXIT_GATE_BUFFER_DEFAULT));
        expect(result.details).toMatchObject({ baseFeeWei: BASE_FEE_WEI.toString(), maxBuyFeeWei: MAX_FEE_WEI.toString() });
    });

    it('Test 2 (pass affordable): balance at/above the floor PASSES (snipe proceeds)', { timeout: TEST_TIMEOUT_MS }, async () => {
        const w = await gateWorld();
        const floor = expectedFloorWei(w.chain);
        await w.fund(floor);
        expect((await w.gate()).passed).toBe(true);
        await w.fund(floor + parseEther('1'));
        expect((await w.gate()).passed).toBe(true);
    });

    it('Test 3 (fail closed on RPC error): a balance fetch that throws REFUSES (does not proceed)', { timeout: TEST_TIMEOUT_MS }, async () => {
        const w = await gateWorld();
        await w.fund(parseEther('100'));
        w.sc.node.failNext('eth_getBalance');
        const result = await w.gate();
        expect(result.passed).toBe(false);
        expect(result.check).toBe('entry-exit-affordability');
        expect(result.reason).toMatch(/^entry-exit-affordability \(snipe\) check threw: .* — refusing buy \(fail-closed/);
        expect(typeof result.details?.err).toBe('string');
    });

    it('Test 3b (fail closed on RPC error): a fee read that throws REFUSES', { timeout: TEST_TIMEOUT_MS }, async () => {
        const w = await gateWorld();
        await w.fund(parseEther('100'));
        // The latest block (its base fee) is the gate's fee read; the node answers it with an error.
        w.sc.node.failNext('eth_getBlockByNumber');
        const result = await w.gate();
        expect(result.passed).toBe(false);
        expect(result.check).toBe('entry-exit-affordability');
        expect(result.reason).toMatch(
            /^entry-exit-affordability \(snipe\): Fee read refused on eth: .* Refusing buy \(fail-closed\) — see docs\/operations\/going-live\.md$/,
        );
        expect(result.details).toMatchObject({ mode: 'snipe', op: 'mev.fee.basefee-unavailable', feeMarket: 'eip1559' });
    });

    it('Test 4 (public-exit math): worstCasePublicSellGas = maxGasLimit × (baseFee × EXIT_GATE_SELL_GAS_BUFFER) + approvalGas (normal-priced, NOT a high private priority fee)', async () => {
        const { computeWorstCasePublicExitGas } = await import('../../../../src/ops/preflight/index.ts');
        const sellGasLimit = 300_000n;
        const approvalGasLimit = 60_000n;
        const got = computeWorstCasePublicExitGas({ baseFeeWei: BASE_FEE_WEI, sellGasLimit, approvalGasLimit, sellGasBuffer: 2.0 });
        expect(got).toBe((sellGasLimit + approvalGasLimit) * buffered(2.0));
        // It prices a NORMAL-priced public sell: the private sell ceiling (e.g. 25 gwei) is not in the term.
        const wrongTerm = (sellGasLimit + approvalGasLimit) * (BASE_FEE_WEI + parseUnits('25', 'gwei'));
        expect(got).toBeLessThan(wrongTerm);
    });

    it('refuses to load when EXIT_GATE_SELL_GAS_BUFFER has no numeric default (never a made-up multiplier)', async () => {
        vi.resetModules();
        const { ENV_NUMBER_SPECS } = await import('../../../../src/config/envNumber.ts');
        must(ENV_NUMBER_SPECS.EXIT_GATE_SELL_GAS_BUFFER, 'the EXIT_GATE_SELL_GAS_BUFFER spec').default = null;
        await expect(import('../../../../src/risk/affordability.ts')).rejects.toThrow(
            'affordability: EXIT_GATE_SELL_GAS_BUFFER has no numeric default in ENV_NUMBER_SPECS',
        );
        // Drop the changed module copies.
        vi.resetModules();
    });

    it('Test 4b (buffer is env-tunable): EXIT_GATE_SELL_GAS_BUFFER override flows into the gate floor', { timeout: TEST_TIMEOUT_MS }, async () => {
        const w = await gateWorld({ EXIT_GATE_SELL_GAS_BUFFER: '3.0' });
        // Funded exactly at the default-buffer floor: the higher buffer's floor refuses it.
        await w.fund(expectedFloorWei(w.chain, EXIT_GATE_BUFFER_DEFAULT));
        const result = await w.gate();
        expect(result.passed).toBe(false);
        expect(result.details?.sellGasBuffer).toBe(3);
        expect(weiOf(result, 'floor')).toBe(expectedFloorWei(w.chain, 3.0));
    });

    it('uses bigint precision (no float drift) — the floor is an exact wei BigInt', { timeout: TEST_TIMEOUT_MS }, async () => {
        const w = await gateWorld();
        const floor = expectedFloorWei(w.chain);
        await w.fund(floor);
        expect((await w.gate()).passed).toBe(true);
        await w.fund(floor - 1n);
        expect((await w.gate()).passed).toBe(false);
    });

    // 21.3-02 / STOP-THE-LINE-05-C / D-BUY-AFFORDABILITY-EXTEND: a DELIBERATE buy reserves its own worst-case
    // public-fallback buy gas; a genuine SNIPE has no public fallback, so it reserves none.
    describe('mode-aware public-BUY reserve (deliberate reserves, snipe exempt)', () => {
        it(
            'Test 5 (deliberate reserves / snipe exempt): SAME balance/fee PASSES snipe but FAILS deliberate (the extra reserve is real)',
            { timeout: TEST_TIMEOUT_MS },
            async () => {
                const w = await gateWorld();
                await w.fund(expectedFloorWei(w.chain));
                expect((await w.gate()).passed, 'the default mode is snipe').toBe(true);
                expect((await w.gate('snipe')).passed).toBe(true);
                const asDeliberate = await w.gate('deliberate');
                expect(asDeliberate.passed).toBe(false);
                expect(asDeliberate.check).toBe('entry-exit-affordability');
                expect(asDeliberate.reason).toMatch(/^entry-exit-affordability \(deliberate\): wallet cannot guarantee an exit/);
            },
        );

        it('Test 6 (term surfaced): deliberate details.worstCasePublicBuyGas > 0, snipe term is 0', { timeout: TEST_TIMEOUT_MS }, async () => {
            const w = await gateWorld();
            await w.fund(expectedFloorWei(w.chain) + parseEther('10'));
            const snipe = await w.gate('snipe');
            expect(snipe.passed).toBe(true);
            expect(weiOf(snipe, 'worstCasePublicBuyGas')).toBe(0n);
            expect(snipe.details?.mode).toBe('snipe');
            const deliberate = await w.gate('deliberate');
            expect(deliberate.passed).toBe(true);
            expect(deliberate.details?.mode).toBe('deliberate');
            const term = weiOf(deliberate, 'worstCasePublicBuyGas');
            expect(term > 0n).toBe(true);
            expect(term).toBe(deliberateBuyReserveWei(w.chain));
        });

        it('Test 7 (buffer controls the reserve): a larger DELIBERATE_BUY_GAS_BUFFER raises the deliberate floor', { timeout: TEST_TIMEOUT_MS }, async () => {
            // At the default buffer, a balance exactly at the deliberate floor passes.
            const atDefault = await gateWorld();
            const delibFloorDefault = expectedFloorWei(atDefault.chain) + deliberateBuyReserveWei(atDefault.chain, DELIBERATE_BUY_BUFFER_DEFAULT);
            await atDefault.fund(delibFloorDefault);
            expect((await atDefault.gate('deliberate')).passed).toBe(true);
            await atDefault.sc.dispose();

            // DELIBERATE_BUY_GAS_BUFFER=3.0: the reserve grows and the same balance refuses.
            const atHigher = await gateWorld({ DELIBERATE_BUY_GAS_BUFFER: '3.0' });
            await atHigher.fund(delibFloorDefault);
            const result = await atHigher.gate('deliberate');
            expect(result.passed).toBe(false);
            const grown = weiOf(result, 'worstCasePublicBuyGas');
            expect(grown).toBe(deliberateBuyReserveWei(atHigher.chain, 3.0));
            expect(grown > deliberateBuyReserveWei(atHigher.chain, DELIBERATE_BUY_BUFFER_DEFAULT)).toBe(true);
        });

        it(
            'Test 8 (no snipe regression): the snipe-mode floor is BYTE-FOR-BYTE the pre-21.3 floor (snipe + buyGas + publicSell + cushion)',
            { timeout: TEST_TIMEOUT_MS },
            async () => {
                const w = await gateWorld();
                const snipeFloor = expectedFloorWei(w.chain);
                await w.fund(snipeFloor);
                const atFloor = await w.gate('snipe');
                expect(atFloor.passed).toBe(true);
                expect(weiOf(atFloor, 'floor')).toBe(snipeFloor);
                await w.fund(snipeFloor - 1n);
                expect((await w.gate('snipe')).passed).toBe(false);
            },
        );

        it(
            'Test 9 (fail-closed preserved in deliberate): a balance fetch that throws REFUSES in deliberate mode too',
            { timeout: TEST_TIMEOUT_MS },
            async () => {
                const w = await gateWorld();
                await w.fund(parseEther('100'));
                w.sc.node.failNext('eth_getBalance');
                const result = await w.gate('deliberate');
                expect(result.passed).toBe(false);
                expect(result.reason).toMatch(/^entry-exit-affordability \(deliberate\) check threw: /);
                expect(typeof result.details?.err).toBe('string');
            },
        );
    });

    // 21.3-06 / CR-01: the gate prices the REAL deliberate amount (buyValueWei), not chain.snipeAmount.
    describe('CR-01 — the gate prices the REAL buyValueWei (deliberate), not snipeAmount', () => {
        /** The deliberate floor priced on `buyValueWei`. */
        function deliberateFloor(chain: PreflightChain, buyValueWei: bigint): bigint {
            return expectedFloorWei(chain, EXIT_GATE_BUFFER_DEFAULT, buyValueWei) + deliberateBuyReserveWei(chain);
        }

        it(
            'Test 10 (CR-01 core): a deliberate buyValueWei > snipeAmount that the wallet covers at the SNIPE floor but NOT at the DELIBERATE floor is REFUSED',
            { timeout: TEST_TIMEOUT_MS },
            async () => {
                const w = await gateWorld();
                const snipeValue = parseEther(w.chain.snipeAmount);
                const deliberateAmount = snipeValue * 10n;
                // Funded at the deliberate floor priced on the snipe amount: short by deliberateAmount - snipeValue.
                await w.fund(deliberateFloor(w.chain, snipeValue));
                const result = await w.gate('deliberate', deliberateAmount);
                expect(result.passed).toBe(false);
                expect(weiOf(result, 'snipeValue')).toBe(deliberateAmount);
            },
        );

        it(
            'Test 11 (CR-01 same wallet passes at the smaller snipe amount): the SAME wallet/fee PASSES when priced at the snipe amount',
            { timeout: TEST_TIMEOUT_MS },
            async () => {
                const w = await gateWorld();
                const snipeValue = parseEther(w.chain.snipeAmount);
                await w.fund(deliberateFloor(w.chain, snipeValue));
                expect((await w.gate('deliberate', snipeValue)).passed).toBe(true);
            },
        );

        it(
            'Test 12 (CR-01 default unchanged): buyValueWei omitted defaults to parseEther(snipeAmount) — snipe floor byte-for-byte unchanged',
            { timeout: TEST_TIMEOUT_MS },
            async () => {
                const w = await gateWorld();
                await w.fund(expectedFloorWei(w.chain));
                const atFloor = await w.gate('snipe');
                expect(atFloor.passed).toBe(true);
                expect(weiOf(atFloor, 'snipeValue')).toBe(parseEther(w.chain.snipeAmount));
                const atFloorExplicit = await w.gate('snipe', undefined);
                expect(atFloorExplicit.passed).toBe(true);
                expect(weiOf(atFloorExplicit, 'snipeValue')).toBe(parseEther(w.chain.snipeAmount));
            },
        );
    });
});
