// test/fork/helpers/redactForkUrl.ts
// Phase 24 plan 24-04 (Pitfall 9) — the one redactor for fork failure text.
//
// The archive RPC URL in ETH_FORK_RPC_URL holds an API key. Any failure text an operator may be
// asked to paste into the chat (a failed hardhat_reset, a Hardhat compile or startup error, a
// capture-script error) passes through this module first.
//
// Like its sibling forkRpcUrl.ts this file has NO runtime imports, so it loads anywhere (the
// Vitest main process, a fork worker, a plain ts-node script) without pulling in Hardhat or ethers.
//
// Task 1 lands the minimal redactForkError with its final signature; Task 2 completes the module.

const MARK = '<redacted-fork-url>';

function scrub(text: string, url?: string): string {
    if (typeof url !== 'string' || url === '') return text;
    return text.split(url).join(MARK);
}

/** One line of error text with the fork URL removed. */
export function redactForkError(err: unknown, url?: string): string {
    let text: string;
    if (err instanceof Error) text = err.message;
    else if (typeof err === 'string') text = err;
    else text = String(err);
    return scrub(text.replace(/\s*[\r\n]+\s*/g, ' '), url);
}
