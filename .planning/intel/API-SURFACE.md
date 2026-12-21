# API Surface

> Generated from `.planning/intel/api-map.json`. Do not edit by hand.

> **Warning:** api-map.json is stale (>24 hours old). Data below may be out of date.

## `GET /health`

- **method:** GET
- **path:** /health
- **params:** 
- **file:** src/api/routes/health.ts
- **description:** Unauthenticated health status incl. chains and Telegram status

## `GET /api/health/detail`

- **method:** GET
- **path:** /api/health/detail
- **params:** 
- **file:** src/api/routes/health.ts
- **description:** Each chain's anti-rug protection state and the stuck-wallet quarantine (auth; healthDetailRoutes, 24-28 AUD-API-026)

## `POST /api/auth/login`

- **method:** POST
- **path:** /api/auth/login
- **params:** apiKey
- **file:** src/api/routes/auth.ts
- **description:** Dashboard login via loginHandler in src/api/middleware/auth.ts; unauthenticated; sets session cookie

## `GET /api/positions`

- **method:** GET
- **path:** /api/positions
- **params:** 
- **file:** src/api/routes/positions.ts
- **description:** Open positions with live prices (auth)

## `GET /api/trades`

- **method:** GET
- **path:** /api/trades
- **params:** chain, from, to, outcome, page, limit
- **file:** src/api/routes/trades.ts
- **description:** Paginated trade history (auth)

## `GET /api/trades/export`

- **method:** GET
- **path:** /api/trades/export
- **params:** chain, from, to, outcome
- **file:** src/api/routes/trades.ts
- **description:** Export trade history (auth)

## `GET /api/risk/exposure`

- **method:** GET
- **path:** /api/risk/exposure
- **params:** 
- **file:** src/api/routes/risk.ts
- **description:** Portfolio exposure (auth)

## `GET /api/risk/pnl`

- **method:** GET
- **path:** /api/risk/pnl
- **params:** range
- **file:** src/api/routes/risk.ts
- **description:** PnL and chart data (auth)

## `GET /api/risk/limits`

- **method:** GET
- **path:** /api/risk/limits
- **params:** 
- **file:** src/api/routes/risk.ts
- **description:** Configured risk limits (auth)

## `GET /api/chains`

- **method:** GET
- **path:** /api/chains
- **params:** 
- **file:** src/api/routes/chains.ts
- **description:** List chain contexts and status (auth)

## `POST /api/chains/:name/stop`

- **method:** POST
- **path:** /api/chains/:name/stop
- **params:** name
- **file:** src/api/routes/chains.ts
- **description:** Stop a chain's new buys; the Stop is persisted and survives a restart (chain_stop table, D-259); anti-rug stays armed for held positions (auth)

## `POST /api/chains/:name/start`

- **method:** POST
- **path:** /api/chains/:name/start
- **params:** name
- **file:** src/api/routes/chains.ts
- **description:** Start a stopped chain again and clear its persisted Stop (auth)

## `POST /api/controls/force-sell/:tradeId`

- **method:** POST
- **path:** /api/controls/force-sell/:tradeId
- **params:** tradeId
- **file:** src/api/routes/controls.ts
- **description:** Force-sell one position (auth)

## `POST /api/controls/emergency-sell`

- **method:** POST
- **path:** /api/controls/emergency-sell
- **params:** 
- **file:** src/api/routes/controls.ts
- **description:** Emergency Sell All: pauses buying first, then starts (or joins) the one bounded background job that sells every open position; answers at once with jobId, reused, addedCount, positionCount and paused (auth; src/api/emergencyJob.ts)

## `GET /api/controls/jobs/current`

- **method:** GET
- **path:** /api/controls/jobs/current
- **params:** 
- **file:** src/api/routes/controls.ts
- **description:** The Emergency Sell All job running now, or null, so a dashboard reload re-attaches the job panel (auth; 24-28 AUD-DASH-019)

## `GET /api/controls/jobs/:jobId`

- **method:** GET
- **path:** /api/controls/jobs/:jobId
- **params:** jobId
- **file:** src/api/routes/controls.ts
- **description:** One Emergency Sell All job's progress; 404 for an unknown id (auth; src/api/emergencyJob.ts)

## `POST /api/controls/pause`

- **method:** POST
- **path:** /api/controls/pause
- **params:** reason, pausedBy
- **file:** src/api/routes/controls.ts
- **description:** Pause new entries (auth)

## `POST /api/controls/resume`

- **method:** POST
- **path:** /api/controls/resume
- **params:** 
- **file:** src/api/routes/controls.ts
- **description:** Resume entries (auth)

## `GET /api/controls/pause`

- **method:** GET
- **path:** /api/controls/pause
- **params:** 
- **file:** src/api/routes/controls.ts
- **description:** Pause state (auth)

## `POST /api/anti-rug/circuit-breaker/:chain/reset`

- **method:** POST
- **path:** /api/anti-rug/circuit-breaker/:chain/reset
- **params:** chain
- **file:** src/api/routes/antiRug.ts
- **description:** Reset anti-rug circuit breaker (auth)

## `GET /api/anti-rug/circuit-breaker`

- **method:** GET
- **path:** /api/anti-rug/circuit-breaker
- **params:** 
- **file:** src/api/routes/antiRug.ts
- **description:** Every standing (persisted) anti-rug circuit-breaker trip per chain (auth)

## `GET /api/anti-rug/events/:chain`

- **method:** GET
- **path:** /api/anti-rug/events/:chain
- **params:** chain
- **file:** src/api/routes/antiRug.ts
- **description:** Recent anti-rug events (auth)

## `GET /api/anti-rug/dry-run-events/:chain`

- **method:** GET
- **path:** /api/anti-rug/dry-run-events/:chain
- **params:** chain, limit
- **file:** src/api/routes/antiRug.ts
- **description:** Recorded anti-rug dry-run detections and their outcomes; limit is a whole number with a cap, 400 otherwise (auth)

## `GET /{*path}`

- **method:** GET
- **path:** /{*path}
- **params:** 
- **file:** src/api/server.ts
- **description:** SPA fallback serving dashboard/dist/index.html; 404 JSON if the dashboard is not built

## `WS /ws`

- **method:** WS
- **path:** /ws
- **params:** session cookie
- **file:** src/api/ws/handler.ts
- **description:** Session-validated upgrade; live events via src/api/ws/broadcaster.ts

## `CLI npm start`

- **method:** CLI
- **path:** src/main.ts
- **params:** --deliberate-buy, --chain, --token, --amount
- **file:** package.json
- **description:** Only bot start path: takes the machine-wide wallet process lock (src/utils/processLock.ts), then lazily requires src/bot.ts; optional one-shot --deliberate-buy instruction (parseMainArgs) runs executeDeliberateBuy after boot and resume

## `CLI npm run preflight`

- **method:** CLI
- **path:** scripts/preflight.ts
- **params:** 
- **file:** package.json
- **description:** Read-only cold-start checks; takes no process lock

## `CLI npm run pause|resume`

- **method:** CLI
- **path:** scripts/pause.ts, scripts/resume.ts
- **params:** 
- **file:** package.json
- **description:** Log in and call /api/controls/pause or /resume on the running bot; take no process lock

## `CLI npm run db:init`

- **method:** CLI
- **path:** scripts/db-init.ts
- **params:** --replace-empty
- **file:** package.json
- **description:** Only way to create the bot database; atomic build and rename

## `CLI npm run db:upgrade`

- **method:** CLI
- **path:** scripts/db-upgrade.ts
- **params:** --backup-root
- **file:** package.json
- **description:** Only way to upgrade the bot database: refused while a bot holds the wallet lock or any writer holds the database; takes a verified backup first, then runs every pending schema step and the legacy data upgrade in one exclusive transaction (runUpgradeTransaction, src/utils/dbUpgrade.ts)

## `CLI npm run check:vi-mock`

- **method:** CLI
- **path:** scripts/check-vi-mock-paths.ts
- **params:** --root
- **file:** package.json
- **description:** CI gate: every vi.mock-family specifier must resolve to a real module

## `CLI npm run test:realpath`

- **method:** CLI
- **path:** npm run test:realpath
- **params:** 
- **file:** vitest.config.ts
- **description:** Vitest realpath project: real modules over the test/realpath/harness seams (installSeams in test/realpath/harness/chain.ts)

## `CLI npm run check:realpath-mocks`

- **method:** CLI
- **path:** npm run check:realpath-mocks
- **params:** 
- **file:** scripts/check-realpath-mocks.ts
- **description:** CI gate: no mocks under test/realpath/; realpath project may carry only the ethers CommonJS alias

## `CLI npm run check:census`

- **method:** CLI
- **path:** npm run check:census
- **params:** 
- **file:** scripts/check-signing-census.ts
- **description:** CI gate: signing-call census vs scripts/signing-census-exceptions.json; --check-floor-history walks git history

## `CLI npm run check:commits`

- **method:** CLI
- **path:** npm run check:commits
- **params:** 
- **file:** scripts/check-commit-taxonomy.ts
- **description:** CI gate: commit messages cite AUD-<AREA>-<NNN> or OD-<n> IDs per taxonomy

## `CLI npm run check:recordings-compared`

- **method:** CLI
- **path:** npm run check:recordings-compared
- **params:** 
- **file:** scripts/check-recordings-compared.ts
- **description:** CI gate: tracked recordings under test/realpath/recordings/ were compared in the run (--sole-run)

## `CLI npm run recordings:update`

- **method:** CLI
- **path:** npm run recordings:update
- **params:** 
- **file:** scripts/update-recordings.ts
- **description:** Regenerate real-path recordings

## `CLI ts-node scripts/deliberate-buy.ts`

- **method:** CLI
- **path:** scripts/deliberate-buy.ts
- **params:** chain, tokenAddress, amountEth
- **file:** scripts/deliberate-buy.ts
- **description:** Thin launcher: spawns src/main.ts with --deliberate-buy --chain --token --amount and inherits stdio; signs nothing itself

## `CLI npm run backup:state`

- **method:** CLI
- **path:** scripts/backup-state.ts
- **params:** --self-check, --verify, --source, --dest, --expected-sha, --force-local
- **file:** package.json
- **description:** Raw-byte SHA-256-manifested backup of data/ and ignition/deployments/ to a dated folder outside the repo, plus a .tar.gz archive

## `CLI npm run baselines:capture`

- **method:** CLI
- **path:** scripts/capture-baselines.ts
- **params:** --phase, --out
- **file:** package.json
- **description:** Re-runnable baseline capture (npm ls/audit, eslint, test counts, coverage files, db and tree hashes)

## `CLI npm run test:fork`

- **method:** CLI
- **path:** vitest.config.ts
- **params:** 
- **file:** package.json
- **description:** Vitest fork project (mainnet-fork tests), excluded from npm test
