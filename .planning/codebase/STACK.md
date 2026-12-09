# Technology Stack

**Analysis Date:** 2026-03-19

## Languages

**Primary:**
- TypeScript 5.8.3 - All source code (`src/**/*.ts`, `scripts/**/*.ts`, `hardhat.config.ts`)

**Secondary:**
- Solidity 0.8.28 - Smart contract files (`contracts/**/*.sol`)

## Runtime

**Environment:**
- Node.js 18+ (inferred from tsconfig target ES2022 and @types/node 18.18.5)

**Package Manager:**
- npm - No pnpm or yarn lockfiles present; standard `package.json` with `package-lock.json`

## Frameworks

**Core:**
- ethers.js 5.7.2 - Ethereum provider and contract interaction, wallet management
- Hardhat 2.26.0 - Smart contract development and testing framework

**Testing:**
- Mocha 10.0.10 (@types/mocha) - Test runner (via Hardhat)
- Chai 4.3.10 - Assertion library
- ethereum-waffle 3.4.4 - Ethereum testing utilities

**Build/Dev:**
- ts-node 10.9.2 - TypeScript execution for scripts
- TypeChain 6.1.6 (@typechain/hardhat) - Type-safe Ethereum contract bindings
- Prettier 3.10.2 + prettier-plugin-tailwindcss 0.8.1 - Formatter (Phase 25 plan 25-12): `npm run format` / `npm run format:check` over src, scripts, test, root *.{ts,mjs,cjs} and dashboard/src; config `.prettierrc.json`, exclusions `.prettierignore`; the one `fmt:` commit is listed in `.git-blame-ignore-revs`
- knip 6.55.0 and dependency-cruiser 18.9.1 - Unused-code and import-cycle checks (installed in 25-12; configured by later Phase 25 plans)

## Key Dependencies

**Critical:**
- @flashbots/ethers-provider-bundle 0.6.1 - MEV protection via Flashbots bundle relay; used in `src/utils/flashbots.ts` and `src/utils/txManager.ts`
- telegram 2.26.22 - Telegram client library for message listening and alerts; used in `src/telegramListener.ts` and `src/utils/notifier.ts`
- ethers 5.7.2 - Core Ethereum interaction (providers, contracts, wallets, transactions)
- axios 1.10.0 - HTTP client for external API calls (`src/utils/tokenSafety.ts` and `src/utils/notifier.ts`)

**Infrastructure:**
- @openzeppelin/contracts 5.4.0 - Standard ERC20 and other contract interfaces
- dotenv 17.2.0 - Environment variable management (`src/config.ts`)

**Development Only:**
- @nomicfoundation/hardhat-toolbox 2.0.2 - Bundled Hardhat plugins
- @nomicfoundation/hardhat-chai-matchers 1.0.6 - Enhanced Chai matchers for contract testing
- @nomicfoundation/hardhat-network-helpers 1.1.0 - Test network utilities
- @nomiclabs/hardhat-ethers 2.2.3 - Ethers.js integration for Hardhat
- @nomiclabs/hardhat-etherscan 3.1.8 - Etherscan verification and API access
- @nomiclabs/hardhat-waffle 2.0.6 - Waffle testing framework integration
- hardhat-gas-reporter 1.0.10 - Gas cost reporting in tests
- solidity-coverage 0.8.16 - Solidity code coverage analysis

## Configuration

**Environment:**
- Configuration source: `src/config.ts` loads from `process.env` via dotenv
- Key configs required:
  - `PRIVATE_KEY` - Wallet private key for transaction signing
  - `ALCHEMY_URL` - RPC endpoint for Sepolia (testnet)
  - `TELEGRAM_API_ID` - Telegram API credentials
  - `TELEGRAM_API_HASH` - Telegram API credentials
  - `TELEGRAM_SESSION` - Telegram session string (generate manually via telegram package's StringSession; no automated helper)
  - `TELEGRAM_BOT_TOKEN` - Telegram bot token for alerts
  - `TELEGRAM_CHAT_ID` - Telegram chat ID for notifications
  - `FLASHBOTS_AUTH_KEY` - Flashbots relay authentication key

**Build:**
- `tsconfig.json` - TypeScript configuration (ES2022 target, commonjs module)
- `tsconfig.bot.json` - Specialized config for bot compilation
- `hardhat.config.ts` - Hardhat configuration for contract deployment and testing

## Platform Requirements

**Development:**
- Node.js 18+
- TypeScript 5.8.3
- Git (for version control)

**Production:**
- Deployment target: Ethereum Sepolia testnet (via Alchemy RPC)
- Mainnet support indicated in `src/config.ts` but BSC endpoint also configured
- Requires active Telegram bot and Flashbots relay access

---

*Stack analysis: 2026-03-19*
