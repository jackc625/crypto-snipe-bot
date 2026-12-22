// test/realpath/modules/preflight/honeypotCheckerCode.test.ts
// The preflight HoneypotChecker code check (src/ops/preflight/checks/checker.ts checkHoneypotCheckerCode,
// OPS-LIVE-07, D-LIST-VERIFY): the chain's HoneypotChecker address must hold code; no address, or an address
// with none, fails with the remediation pointer.
//
// Phase 28 plan 28-28 Task 3 (TEST-06, D-07, D-10): moved here from test/unit/preflight/honeypotCheckerCode.test.ts,
// which faked the database module, the transaction manager, the notifier and the logger, and cast a hand-built
// chain with a getCode fake to the chain type. Here the real check runs on the scenario's ETH chain context: the
// checker address is the ETH template's, its code is the fake node's eth_getCode answer (none until the case sets
// it), and the chain with no address is the chain registry's own entry for BSC, disabled in this scenario, whose
// template has no checker address.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { createScenario, stepUntil, type Scenario } from '../../harness/world.ts';
import type { PreflightChain, PreflightResult } from '../../../../src/ops/preflight/index.ts';
import { must } from '../../../helpers/must.ts';

const TEST_TIMEOUT_MS = 60_000;
const CHECKER_CODE = '0x6080604052348015600f57600080fd5b50';

/** The real check on `config` (default the scenario's chain) with the scenario's provider and wallet. */
async function checkCode(sc: Scenario, config = sc.ctx.chain): Promise<PreflightResult> {
    const { checkHoneypotCheckerCode } = await import('../../../../src/ops/preflight/index.ts');
    const chain: PreflightChain = { ...config, httpProvider: sc.ctx.httpProvider, wallet: sc.ctx.wallet };
    return stepUntil(checkHoneypotCheckerCode(chain));
}

/** The node's eth_getCode reads so far, by address. */
function codeReads(sc: Scenario): string[] {
    return sc.node.callLog.filter((c) => c.method === 'eth_getCode').map((c) => String((c.params as unknown[])[0]).toLowerCase());
}

describe('checkHoneypotCheckerCode on the real path', () => {
    it(
        'fails when httpProvider.getCode(deployedAddress) returns 0x with remediation pointer to docs/operations/going-live.md',
        { timeout: TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            // The checker address holds no code on the node.
            const result = await checkCode(sc);
            expect(result.passed).toBe(false);
            expect(result.check).toBe('honeypot-checker-code');
            expect(result.details).toEqual({ address: sc.checker, code: '0x' });
            expect(result.reason).toBe(
                `HoneypotChecker has no code at ${sc.checker} (EOA / undeployed) — see docs/operations/going-live.md — run cd contracts && npx ts-node scripts/deploy-honeypot-checker.ts eth (contract deploys wait for Phase 30: do not run it before then)`,
            );
            expect(codeReads(sc)).toEqual([sc.checker.toLowerCase()]);
        },
    );

    it('passes when httpProvider.getCode(deployedAddress) returns non-empty bytecode (0x6080604052...)', { timeout: TEST_TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        sc.node.setCode(sc.checker, CHECKER_CODE);
        const result = await checkCode(sc);
        expect(result).toEqual({
            chain: 'eth',
            check: 'honeypot-checker-code',
            passed: true,
            reason: undefined,
            details: { address: sc.checker, code: CHECKER_CODE },
        });
        expect(codeReads(sc)).toEqual([sc.checker.toLowerCase()]);
    });

    it('fails when chainRegistry resolves honeypotChecker.deployedAddress === null', { timeout: TEST_TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const bsc = must(sc.registry.get('bsc'), 'the registry entry for bsc');
        expect(bsc.honeypotChecker.deployedAddress, 'BSC has no checker address in this scenario').toBeNull();
        const result = await checkCode(sc, bsc);
        expect(result.passed).toBe(false);
        expect(result.check).toBe('honeypot-checker-code');
        expect(result.chain).toBe('bsc');
        expect(result.details).toEqual({ address: null });
        expect(result.reason).toMatch(/^HoneypotChecker not deployed for bsc — see docs\/operations\/going-live\.md/);
        // No address, so no code read was made.
        expect(codeReads(sc)).toEqual([]);
    });
});
