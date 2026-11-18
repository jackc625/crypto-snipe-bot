// test/unit/mainArgs.test.ts
// Phase 24 plan 24-13 Task 1 (AUD-BUY-001, OD-26, D-24): the bot's command line, src/main.ts
// parseMainArgs. A plain start has no instruction; `--deliberate-buy --chain --token --amount` is the
// one-shot deliberate buy (never stored); anything else refuses with MAIN_BAD_ARGS before the lock.
// Pure: it imports src/main.ts (which loads only the process lock module) and starts nothing.

import { describe, expect, it } from 'vitest';
import { getAddress, parseEther } from 'ethers';
import { parseMainArgs } from '../../src/main';

const TOKEN = '0x12970e6868f88f6557b76120662c1b3e50a646bf';
const ENV = { ENABLED_CHAINS: 'eth,base' } as NodeJS.ProcessEnv;

function refusal(argv: string[], env: NodeJS.ProcessEnv = ENV): { code: unknown; message: string } {
    try {
        parseMainArgs(argv, env);
    } catch (e) {
        return { code: (e as { code?: unknown }).code, message: (e as Error).message };
    }
    throw new Error(`parseMainArgs accepted ${JSON.stringify(argv)}`);
}

describe('src/main.ts parseMainArgs (D-24 deliberate-buy instruction)', () => {
    it('a plain start carries no instruction', () => {
        expect(parseMainArgs([], ENV)).toEqual({});
    });

    it('--deliberate-buy with an enabled chain, a valid token and a positive amount is the instruction (token checksummed, amount in wei)', () => {
        expect(parseMainArgs(['--deliberate-buy', '--chain', 'ETH', '--token', TOKEN, '--amount', '0.01'], ENV)).toEqual({
            deliberateBuy: { chain: 'eth', token: getAddress(TOKEN), amountWei: parseEther('0.01'), amountText: '0.01' },
        });
        expect(parseMainArgs(['--deliberate-buy', '--chain=base', `--token=${TOKEN}`, '--amount=1'], ENV).deliberateBuy).toMatchObject({ chain: 'base', amountWei: parseEther('1') });
    });

    it('ENABLED_CHAINS unset means eth only, as the chain registry reads it', () => {
        expect(parseMainArgs(['--deliberate-buy', '--chain', 'eth', '--token', TOKEN, '--amount', '0.01'], {}).deliberateBuy?.chain).toBe('eth');
        expect(refusal(['--deliberate-buy', '--chain', 'base', '--token', TOKEN, '--amount', '0.01'], {}).message).toMatch(/not an enabled chain/);
    });

    it.each([
        [['--deliberate-buy'], /needs --chain, --token and --amount/],
        [['--deliberate-buy', '--chain', 'eth', '--token', TOKEN], /needs --chain, --token and --amount/],
        [['--chain', 'eth', '--token', TOKEN, '--amount', '0.01'], /only accepted with --deliberate-buy/],
        [['--deliberate-buy', '--chain', 'bsc', '--token', TOKEN, '--amount', '0.01'], /not an enabled chain/],
        [['--deliberate-buy', '--chain', 'eth', '--token', '0x1234', '--amount', '0.01'], /not a valid address/],
        [['--deliberate-buy', '--chain', 'eth', '--token', '0x12970E6868f88f6557B76120662c1B3E50A646BF', '--amount', '0.01'], /not a valid address/],
        [['--deliberate-buy', '--chain', 'eth', '--token', TOKEN, '--amount', '0'], /must be above 0/],
        [['--deliberate-buy', '--chain', 'eth', '--token', TOKEN, '--amount', '-1'], /not a positive decimal|Refusing the command line/],
        [['--deliberate-buy', '--chain', 'eth', '--token', TOKEN, '--amount', '1e18'], /not a positive decimal/],
        [['--deliberate-buy', '--chain', 'eth', '--token', TOKEN, '--amount', '0.1234567890123456789'], /more than 18 decimals/],
        [['--deliberate-buy', '--chain', 'eth', '--token', TOKEN, '--amount', '0.01', '--force'], /Refusing the command line/],
        [['--deliberate-buy', '--chain', 'eth', '--token', TOKEN, '--amount', '0.01', 'extra'], /Refusing the command line/],
        [['--deliberate-buy=yes', '--chain', 'eth', '--token', TOKEN, '--amount', '0.01'], /Refusing the command line/],
    ])('%j refuses (MAIN_BAD_ARGS)', (argv, re) => {
        const r = refusal(argv as string[]);
        expect(r.code).toBe('MAIN_BAD_ARGS');
        expect(r.message).toMatch(re as RegExp);
        expect(r.message).toMatch(/Usage: npm start -- --deliberate-buy/);
    });
});
