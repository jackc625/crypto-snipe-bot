// src/config/schema/core.ts
//
// Phase 27 plan 27-15 (QUAL-04, D-05): the schema part for the core settings: the wallet key, the RPC
// endpoints, the enabled chains, logging, the database path and the network. Required flags and
// descriptions are carried unchanged from the required-key list (ALCHEMY_URL is still required here;
// 27-17 makes it the alias of ETH_RPC_URL under OD-63).

import { stringFields } from './fields.ts';

export const CORE_STRINGS = stringFields({
    PRIVATE_KEY: { required: true, type: 'text', description: 'Wallet private key for signing transactions' },
    ALCHEMY_URL: { required: true, type: 'url', description: 'Alchemy RPC endpoint URL (legacy, use ETH_RPC_URL instead)' },
    ENABLED_CHAINS: { required: false, type: 'list', description: 'Comma-separated enabled chains: eth,bsc,base,arb (default: eth)' },
    ETH_RPC_URL: { required: false, type: 'url', description: 'Ethereum HTTP RPC URL (required if eth enabled)' },
    ETH_WS_URL: { required: false, type: 'url', description: 'Ethereum WebSocket RPC URL' },
    BSC_RPC_URL: { required: false, type: 'url', description: 'BSC HTTP RPC URL (required if bsc enabled)' },
    BSC_WS_URL: { required: false, type: 'url', description: 'BSC WebSocket RPC URL' },
    BASE_RPC_URL: { required: false, type: 'url', description: 'Base HTTP RPC URL (required if base enabled)' },
    BASE_WS_URL: { required: false, type: 'url', description: 'Base WebSocket RPC URL' },
    ARB_RPC_URL: { required: false, type: 'url', description: 'Arbitrum HTTP RPC URL (required if arb enabled)' },
    ARB_WS_URL: { required: false, type: 'url', description: 'Arbitrum WebSocket RPC URL' },
    LOG_LEVEL: { required: false, type: 'choice', description: 'Logging level: debug, info, warn, error (default: info)' },
    DB_PATH: { required: false, type: 'text', description: 'SQLite database file path (default: ./data/bot.db)' },
    NETWORK: { required: false, type: 'choice', description: 'Target network: sepolia (default), mainnet (legacy)' },
});
