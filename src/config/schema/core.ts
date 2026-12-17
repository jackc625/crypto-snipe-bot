// src/config/schema/core.ts
//
// Phase 27 plan 27-15 (QUAL-04, D-05): the schema part for the core settings: the wallet key, the RPC
// endpoints, the enabled chains, logging, the database path and the network. Required flags and
// descriptions are carried unchanged from the required-key list.
//
// Phase 27 plan 27-17 (AC-28, OD-63, AUD-DB-011): ETH_RPC_URL is the documented key, required when eth
// is enabled, and ALCHEMY_URL is its alias (no longer required on its own): the boot refuses only when
// eth is enabled and neither is set, and every reader takes the value from resolveEthRpcUrl.

import { enabledChainNames } from './base.ts';
import { stringFields } from './fields.ts';

export const CORE_STRINGS = stringFields({
    PRIVATE_KEY: { required: true, format: 'privateKey', type: 'text', description: 'Wallet private key for signing transactions' },
    ALCHEMY_URL: { required: false, format: 'httpUrl', type: 'url', description: 'Alias of ETH_RPC_URL (legacy name): read only when ETH_RPC_URL is unset' },
    ENABLED_CHAINS: { required: false, format: 'chainList', type: 'list', description: 'Comma-separated enabled chains: eth,bsc,base,arb (default: eth)' },
    ETH_RPC_URL: {
        required: false,
        format: 'httpUrl',
        requiredWhen: (env) => enabledChainNames(env).includes('eth'),
        alias: 'ALCHEMY_URL',
        type: 'url',
        description: 'Ethereum HTTP RPC URL (required when eth is enabled; ALCHEMY_URL is its alias)',
    },
    ETH_WS_URL: { required: false, format: 'wsUrl', type: 'url', description: 'Ethereum WebSocket RPC URL' },
    BSC_RPC_URL: { required: false, format: 'httpUrl', type: 'url', description: 'BSC HTTP RPC URL (required if bsc enabled)' },
    BSC_WS_URL: { required: false, format: 'wsUrl', type: 'url', description: 'BSC WebSocket RPC URL' },
    BASE_RPC_URL: { required: false, format: 'httpUrl', type: 'url', description: 'Base HTTP RPC URL (required if base enabled)' },
    BASE_WS_URL: { required: false, format: 'wsUrl', type: 'url', description: 'Base WebSocket RPC URL' },
    ARB_RPC_URL: { required: false, format: 'httpUrl', type: 'url', description: 'Arbitrum HTTP RPC URL (required if arb enabled)' },
    ARB_WS_URL: { required: false, format: 'wsUrl', type: 'url', description: 'Arbitrum WebSocket RPC URL' },
    LOG_LEVEL: {
        required: false,
        format: 'choice',
        allowed: ['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent'],
        match: 'exact',
        type: 'choice',
        description: 'Logging level: debug, info, warn, error (default: info)',
    },
    DB_PATH: { required: false, type: 'text', description: 'SQLite database file path (default: ./data/bot.db)' },
    NETWORK: {
        required: false,
        format: 'choice',
        allowed: ['sepolia', 'mainnet', 'bsc'],
        match: 'lowercase',
        type: 'choice',
        description: 'Target network: sepolia (default), mainnet (legacy)',
    },
    // Phase 27 plan 27-16 (F-27-16-01, AC-27): the chain registry reads these overrides; .env.example
    // documents them, and 27-15 left them out of the schema. Descriptions as .env.example gives them.
    ETH_HONEYPOT_CHECKER_ADDRESS: {
        required: false,
        format: 'address',
        type: 'text',
        description: 'override of the committed ETH HoneypotChecker address (default: unset = the committed address)',
    },
    BSC_HONEYPOT_CHECKER_ADDRESS: {
        required: false,
        format: 'address',
        type: 'text',
        description: 'BSC HoneypotChecker address (default: unset = none committed, so an enabled bsc refuses to start)',
    },
    BASE_HONEYPOT_CHECKER_ADDRESS: {
        required: false,
        format: 'address',
        type: 'text',
        description: 'Base HoneypotChecker address (default: unset = none committed, so an enabled base refuses to start)',
    },
    ARB_HONEYPOT_CHECKER_ADDRESS: {
        required: false,
        format: 'address',
        type: 'text',
        description: 'Arbitrum HoneypotChecker address (default: unset = none committed, so an enabled arb refuses to start)',
    },
});
