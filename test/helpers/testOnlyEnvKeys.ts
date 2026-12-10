// test/helpers/testOnlyEnvKeys.ts
// Phase 25 plan 25-11 (CLEAN-04, R8, AC-25, D-ENV-EXAMPLE; AUD-ROOT-004): the keys test/.env.test
// holds that .env.example does not list, because no code in src/, scripts/, contracts/hardhat.config.ts
// or contracts/scripts/*.ts reads them; only the test suite and its rails do. Each key carries the
// one-line reason it stays in the sentinel file.
//
// Read by test/unit/envExampleReadSync.test.ts and test/unit/rails/envExampleSync.test.ts: the
// sentinel file's key set is .env.example's keys (less the rails' essential keys, which the rails
// never set from test/.env.test) plus exactly these keys, and none of these keys is in .env.example.

export const TEST_ONLY_KEYS: Readonly<Record<string, string>> = Object.freeze({
    ALLOW_REAL_MAINNET: 'the fork shell tripwire (a rails FORK_SHELL_KEY) that only fork tests read, from the shell and never from .env',
    TEST_WALLET_PRIVATE_KEY: 'a fork-only throwaway key slot whose small-integer sentinel the recordings guard checks recordings never contain',
});
