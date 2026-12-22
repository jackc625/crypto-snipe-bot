// test/realpath/triage/AUD-DASH-023.test.ts
// Phase 24 plan 24-28 Task 8: AUD-DASH-023 (24-REVIEW.md IN-44, the copy-state part only), the dry-run panel's copy
// button says "copied" when the clipboard write was refused.
//
// The site (dashboard/src/components/anti-rug/FrontrunDistributionPanel.tsx CopyAddress): copy() calls
// `void navigator.clipboard.writeText(address)` and sets "copied" at once. writeText returns a promise that rejects
// when the browser refuses the write (no permission, the page not focused, an insecure context); `void` drops it, so
// the button reads "copied" while nothing was copied, and the try/catch never sees the refusal.
//
// Proof: the component's own copy handler, taken from its source with the TypeScript parser and run
// (fixtures/AUD-DASH-016-dashboard-eval.ts; no renderer, the one allowed source check) with a clipboard whose
// writeText rejects as a browser's does (a DOMException-shaped NotAllowedError); what the handler set once its work
// settled.
//   Correct:  "copied" is never set; the button reports the failure.
//   Observed before the fix: "copied" is set.
// Since the 24-28 fix the handler awaits dashboard/src/lib/copyText.ts copyText(write, address) and sets what it
// answered ('copied' only on success, 'failed' otherwise); the claim runs the same handler (now calling it) with the
// same refusing clipboard: a fixedBug.
//
// Nothing here touches data/, .env or the network. Only the harness mocks are in use (harness/setup.ts); nothing here
// mocks anything.

import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { dashboardSource, functionNamed, nodesUnder } from './fixtures/AUD-DASH-012-dashboard-source.ts';
import { evalNode } from './fixtures/AUD-DASH-016-dashboard-eval.ts';
import { copyText } from '../../../dashboard/src/lib/copyText.ts';
import * as ts from 'typescript';
import { must } from '../../helpers/must.ts';

/** A clipboard whose write is refused, as a browser refuses it. The rejection is handled here so it is never unhandled. */
function refusingClipboard(): { writeText: (t: string) => Promise<void>; writes: string[] } {
    const writes: string[] = [];
    return {
        writes,
        writeText: (t: string) => {
            writes.push(t);
            const p = Promise.reject(Object.assign(new Error('Write permission denied.'), { name: 'NotAllowedError' }));
            p.catch(() => undefined);
            return p;
        },
    };
}

/** Run CopyAddress's copy handler with the refusing clipboard; every state it set, once its work settled. */
async function copyWithRefusal(scope: Record<string, unknown> = {}): Promise<{ writes: string[]; set: unknown[] }> {
    const panel = dashboardSource('components/anti-rug/FrontrunDistributionPanel.tsx');
    const comp = functionNamed(panel, 'CopyAddress');
    expect(comp, 'CopyAddress').toBeDefined();
    const copyDecl = nodesUnder(must(comp, 'comp')).find((n): n is ts.VariableDeclaration => ts.isVariableDeclaration(n) && n.name.getText() === 'copy');
    expect(copyDecl?.initializer, "CopyAddress's copy handler").toBeDefined();
    const clipboard = refusingClipboard();
    const set: unknown[] = [];
    const record = (v: unknown) => set.push(v);
    const copy = evalNode(must(must(copyDecl, 'copyDecl').initializer, 'copyDecl.initializer'), {
        navigator: { clipboard },
        address: '0x2222222222222222222222222222222222222222',
        setCopied: record,
        setCopyState: record,
        setTimeout: () => 0,
        ...scope,
    }) as () => unknown;
    await copy();
    for (let i = 0; i < 5; i++) await Promise.resolve();
    return { writes: clipboard.writes, set };
}

describe('AUD-DASH-023: the copy button says "copied" when the clipboard refused the write', () => {
    it('copied-on-refused-write: with the clipboard write refused, the handler sets "copied"', async (ctx) => {
        const { writes, set } = await copyWithRefusal({ copyText });
        // Setup fact: the handler did ask the clipboard to write the address.
        expect(writes).toEqual(['0x2222222222222222222222222222222222222222']);

        // closes-finding: AUD-DASH-023
        fixedBug(ctx, 'AUD-DASH-023', {
            claim: 'copied-on-refused-write',
            correct: { copiedShown: false },
            actual: { copiedShown: set.includes(true) || set.includes('copied') },
        });
    });
});
