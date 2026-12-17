import { type PreflightChain, errorText, type PreflightResult } from '../../../risk/checkResult.ts';
import { REMEDIATION_DOC } from '../common.ts';

// ---------------------------------------------------------------------------
// HoneypotChecker code-at-address — D-LIST-VERIFY pattern
// ---------------------------------------------------------------------------

export async function checkHoneypotCheckerCode(chain: PreflightChain): Promise<PreflightResult> {
    const address = chain.honeypotChecker.deployedAddress;
    if (!address) {
        return {
            chain: chain.name,
            check: 'honeypot-checker-code',
            passed: false,
            reason: `HoneypotChecker not deployed for ${chain.name} — see ${REMEDIATION_DOC} — run cd contracts && npx ts-node scripts/deploy-honeypot-checker.ts ${chain.name} (contract deploys wait for Phase 30: do not run it before then)`,
            details: { address: null },
        };
    }
    try {
        const code = await chain.httpProvider.getCode(address);
        const passed = code !== '0x';
        return {
            chain: chain.name,
            check: 'honeypot-checker-code',
            passed,
            reason: passed
                ? undefined
                : `HoneypotChecker has no code at ${address} (EOA / undeployed) — see ${REMEDIATION_DOC} — run cd contracts && npx ts-node scripts/deploy-honeypot-checker.ts ${chain.name} (contract deploys wait for Phase 30: do not run it before then)`,
            details: { address, code },
        };
    } catch (err) {
        return {
            chain: chain.name,
            check: 'honeypot-checker-code',
            passed: false,
            reason: `getCode check threw: ${errorText(err)} — see ${REMEDIATION_DOC}`,
            details: { address, err: errorText(err) },
        };
    }
}
