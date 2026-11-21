// test/realpath/triage/AUD-ROOT-012.test.ts
// Phase 24 plan 24-23 Task 5 (card OD-58, D-120): AUD-ROOT-012 (24-REVIEW.md WR-35, S3).
//
// The finding: .env.example's note on MAX_TOTAL_EXPOSURE says amounts are summed across chains
// ("Sums raw native amounts across chains (ETH + BNB)"). Since plan 24-09 the cap is compared per
// native currency (src/riskManager.ts exposureWeiCountedFor, D-21: never ETH plus BNB), so an
// operator who sizes the cap from the note believes it is a combined limit, while up to the cap in
// ETH and the cap in BNB can be deployed at once.
//
// How: the shipped .env.example read with fs, the MAX_TOTAL_EXPOSURE line and its continuation
// comment lines (the lines up to the next setting).
//   Correct:  the note says the cap is compared per native currency, the ETH chains sharing one
//             total and BNB its own, and does not say amounts are summed across chains.
//   Observed: it says they are summed across chains.
//
// Reads one tracked file (.env.example, no secret). Only the harness mocks are in use
// (harness/setup.ts); nothing here mocks anything.

import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, it } from 'vitest';
import { REPO_ROOT } from '../../rails/spawnRailedChild';
import { knownBug } from '../harness/knownBug';

/** The MAX_TOTAL_EXPOSURE line and the comment-only lines right after it. */
function maxTotalExposureNote(): string {
    const lines = fs.readFileSync(path.join(REPO_ROOT, '.env.example'), 'utf8').split(/\r?\n/);
    const at = lines.findIndex((l) => l.startsWith('MAX_TOTAL_EXPOSURE='));
    if (at < 0) throw new Error('.env.example has no MAX_TOTAL_EXPOSURE line');
    const out = [lines[at]];
    for (let i = at + 1; i < lines.length && /^\s+#/.test(lines[i]); i++) out.push(lines[i]);
    return out.join('\n');
}

describe('AUD-ROOT-012: the .env.example note says MAX_TOTAL_EXPOSURE sums ETH and BNB', () => {
    it('the note says the cap is compared per native currency', (ctx) => {
        const note = maxTotalExposureNote();
        knownBug(ctx, 'AUD-ROOT-012', {
            claim: 'note-says-summed-across-chains',
            correct: { saysSummedAcrossChains: false, saysPerNativeCurrency: true, saysEthChainsShare: true, saysBnbOwn: true },
            observed: { saysSummedAcrossChains: true, saysPerNativeCurrency: false, saysEthChainsShare: false, saysBnbOwn: false },
            actual: {
                saysSummedAcrossChains: /sums raw native amounts across chains/i.test(note),
                saysPerNativeCurrency: /compared per native currency/i.test(note),
                saysEthChainsShare: /ETH chains \(eth, base, arb\) share one total/.test(note),
                saysBnbOwn: /BNB \(bsc\) has its own/.test(note),
            },
            expectedPlain: 'The MAX_TOTAL_EXPOSURE note says the cap is compared per native currency: the ETH chains share one total and BNB has its own.',
            actualPlain: 'The note says ETH and BNB amounts are summed, so an operator can deploy twice the exposure they intended.',
        });
    });
});
