<!-- generated-by: gsd-doc-writer -->
# Development

This guide covers setting up `crypto-snipe-bot` for local development, the available build and test scripts, and the project's code style and contribution conventions. For first-time setup and a quick start, see `README.md`. For system design, see `docs/ARCHITECTURE.md`. For environment variables and configuration, see `docs/CONFIGURATION.md`.

## Local setup

This is a private repository (`"private": true` in `package.json`), so contributors typically clone directly rather than fork.

1. Clone the repository and enter the project directory:
   ```bash
   git clone <repo-url>
   cd crypto-snipe-bot
   ```
2. Install dependencies on the Node version in `.nvmrc`. CI runs plain `npm ci` (peer-dependency checks on, no extra flag), so do the same locally to install exactly the committed lockfile:
   ```bash
   npm ci
   ```
3. Copy the environment template and populate secrets and per-chain RPC endpoints:
   ```bash
   cp .env.example .env
   ```
   At minimum `PRIVATE_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`, `TELEGRAM_SESSION`, and `DASHBOARD_API_KEY` must be set before the bot will start. See `docs/CONFIGURATION.md` for the full variable reference.
4. Check the types (the dashboard is checked too, so install its packages first):
   ```bash
   npm ci --prefix dashboard && npm run typecheck
   ```
5. Run the bot with Node 26's `node.exe` by full path. Node runs the TypeScript files directly, so there is no compile step. In Git Bash:
   ```bash
   cd /c/Users/jackc/WebstormProjects/crypto-snipe-bot && C:/Users/jackc/AppData/Local/nvm/v26.15.0/node.exe src/main.ts
   ```
   In PowerShell:
   ```powershell
   cd C:\Users\jackc\WebstormProjects\crypto-snipe-bot; & "C:\Users\jackc\AppData\Local\nvm\v26.15.0\node.exe" src/main.ts
   ```
   To stop it, press `Ctrl+C` once and wait for the prompt; a returned prompt means the bot has exited.

Use the Node version in `.nvmrc` (26.15.0; `engines.node` is `>=26.15.0`). CI runs that version: every job in `.github/workflows/test.yml` reads `.nvmrc` through `node-version-file`. The TypeScript target is ES2022 (`tsconfig.json`). The project is ES modules (`"type": "module"` in `package.json`): a relative import names its file, `.ts` included, and only syntax Node can strip is allowed (no enums, no parameter properties).

Smart-contract work uses the standalone `contracts/` package: Hardhat 2.26.0 with Solidity `0.8.28` (see `contracts/hardhat.config.ts`), installed with `cd contracts && npm ci`. Fork tests (`npm run test:fork`) start Hardhat from that package and require `ETH_FORK_RPC_URL` in the shell; it is never read from `.env`.

## Build commands

All commands are defined in `package.json` `scripts` and run via `npm run <name>` (or `npm test` for the default test script).

| Command | Description |
| --- | --- |
| `npm run typecheck` | Type-checks the root project and the dashboard with TypeScript 7, then the root project with TypeScript 6. Writes no files. |
| `npm test` | Runs the default Vitest suite (unit + integration + realpath; the fork project is not included) with the verbose reporter. |
| `npm run test:unit` | Runs only the `unit` Vitest project (`test/unit/**/*.test.ts`, 5s timeout). |
| `npm run test:integration` | Runs only the `integration` Vitest project (`test/integration/**/*.test.ts`, 15s timeout). |
| `npm run test:realpath` | Runs only the `realpath` Vitest project (`test/realpath/**/*.test.ts`, 15s timeout): the real bot modules on a fake chain. |
| `npm run test:fork` | Runs the `fork` Vitest project through `scripts/run-fork-suite.ts` (`test/fork/**/*.test.ts`, 120s timeout, requires `ETH_FORK_RPC_URL` in the shell); fails when no node-talking fork test executed. |
| `npm run test:all` | Runs every Vitest project, fork included (not the same as `npm test`). |
| `npm run test:coverage` | Runs the `unit` and `integration` projects with the v8 coverage provider; writes reports to `./coverage`. |

`src/main.ts` takes the single-instance process lock and then starts the bot (see `README.md`). Starting `src/bot.ts` directly refuses before it loads anything. `npm start` runs the same `node src/main.ts`, but do not use it for real runs: under npm the prompt returns while the bot is still stopping, so closing the window then can end the bot in the middle of its shutdown. A script runs the same way, as `node scripts/<name>.ts`. There is no dedicated `lint` script — run ESLint directly (see below). Formatting uses Prettier: `npm run format` rewrites, `npm run format:check` checks.

Other project directories referenced by build tooling:
- `contracts/artifacts/`, `contracts/cache/`, `contracts/typechain-types/` — Hardhat/TypeChain generated output (git-ignored).
- `coverage/` — Vitest coverage reports (git-ignored).

## Code style

ESLint (flat config) is the single source of truth for lint rules. Prettier 3 owns formatting: `.prettierrc.json` holds the options and `.prettierignore` the excluded paths; run `npm run format` or `npm run format:check`. No Biome or `.editorconfig` file is configured.

- **Linter**: ESLint 10 with `typescript-eslint`. Config: `eslint.config.mjs`.
- **Config extends**: `tseslint.configs.recommendedTypeChecked` (type-aware rules; uses `projectService: true`).
- **Custom rules enforced**:
  - `@typescript-eslint/restrict-plus-operands` (error) with `allowNumberAndString: false` and `skipCompoundAssignments: false` — flags BigInt/Number mixing at lint time (internal rule ID `D-07`).
  - `@typescript-eslint/no-unsafe-argument` (warn).
- **Ignored paths**: `dist/`, `artifacts/`, `cache/`, `typechain-types/`, `node_modules/`, `contracts/` (its own package).

Run ESLint manually with:

```bash
npx eslint .
```

TypeScript is configured in strict mode (`"strict": true`) in the one root `tsconfig.json`, which covers `src/`, `test/` and `scripts/`. Type-check with:

```bash
npm run typecheck
```

### Two TypeScript versions

- `typescript7` is TypeScript 7.0.2, the type-check gate. It is always called by path (`node node_modules/typescript7/bin/tsc`). Never run `npx tsc`: it can start TypeScript 6 instead.
- `typescript` is an alias for `@typescript/typescript6` 6.0.2. ESLint and the tools that use the compiler API (the signing census and the mock gates, for example) load it, because typescript-eslint does not support TypeScript 7 yet.

Remove the TypeScript 6 alias once typescript-eslint supports TypeScript 7 (TOOL-F1), tracked in [typescript-eslint issue #10940](https://github.com/typescript-eslint/typescript-eslint/issues/10940).

The one `paths` entry in `tsconfig.json` gives both builds of `ethers` the same typings. Node ignores it. It goes away in Phase 29, when the Flashbots library is replaced (DEPS-05).

## Branch conventions

The default branch is `main` (renamed from `master` on 2026-11-06). The `Tests` CI workflow (`.github/workflows/test.yml`) triggers on pushes and pull requests targeting both `main` and `master`, so either is accepted as a base branch.

No branch-naming convention is documented in the repository. No `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, or `.github/PULL_REQUEST_TEMPLATE.md` exists at the time of writing. <!-- VERIFY: any team-internal branch-naming or commit-message conventions maintained outside this repository -->

## PR process

Because no PR template is committed, the following minimum expectations are derived from the CI configuration and repository state:

- Open a pull request against `main` or `master` (both trigger CI).
- CI must pass. The `Tests` workflow runs `npm ci`, then `npm run test:unit`, then `npm run test:integration` on the Node version in `.nvmrc` (Ubuntu).
- Fork tests (`npm run test:fork`) are **not** part of CI because they require an RPC fork URL; run them locally when changes touch on-chain execution paths (`src/exitEngine.ts`, chain-registry code, or anything that calls a provider).
- Run `npx eslint .` and `npm run typecheck` locally before opening the PR; they surface type and BigInt-safety regressions early.
- Never commit secrets. `.env`, `.env.*` (except `.env.example`), `cookies.txt`, `*.pem`, `*.key`, `data/`, and `.bot-state.json*` are all listed in `.gitignore`; verify any new credentials path is ignored before pushing.
- Audit merges carefully when resolving conflicts involving `src/bot.ts`, `src/config.ts`, or the exit engine — these modules carry critical state and have caused regressions during past merge commits.

<!-- VERIFY: reviewer assignment policy, required approvals, and merge strategy (squash/merge/rebase) configured on the remote -->
