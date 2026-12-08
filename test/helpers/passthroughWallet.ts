// test/helpers/passthroughWallet.ts
// Phase 24 plan 24-26 (AUD-TX-039, D-04): the passthrough strategy signs every send first (populate,
// drop `from`, sign) and then broadcasts the signed bytes through the wallet's provider, the steps the
// wallet's own sendTransaction runs. A unit or integration mock wallet written for the old
// wallet.sendTransaction call keeps working through signThenBroadcast: the wallet gets
// populateTransaction, signTransaction and a provider whose broadcastTransaction calls the wallet's own
// `sendTransaction` mock with the populated transaction and answers what it answers (a response, or a
// throw). So the mock's calls still count the broadcasts and carry the populated fields (nonce, fees).

import { vi } from 'vitest';

let signed = 0;

export function signThenBroadcast<W extends { sendTransaction: (tx: never) => unknown }>(wallet: W): W {
    let populated: unknown;
    return Object.assign(wallet, {
        populateTransaction: vi.fn(async (tx: Record<string, unknown>) => {
            populated = { ...tx };
            return { ...tx };
        }),
        signTransaction: vi.fn(async () => {
            signed += 1;
            return `0x${signed.toString(16).padStart(8, '0')}`;
        }),
        provider: {
            broadcastTransaction: vi.fn(async () => (wallet.sendTransaction as (tx: unknown) => unknown)(populated)),
        },
    });
}
