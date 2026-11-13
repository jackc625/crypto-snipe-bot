# API Surface

> Generated from `.planning/intel/api-map.json`. Do not edit by hand.

## `GET /health`

- **method:** GET
- **path:** /health
- **params:** 
- **file:** src/api/routes/health.ts
- **description:** Unauthenticated health status incl. chains and Telegram status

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
- **description:** Stop a chain (auth)

## `POST /api/chains/:name/start`

- **method:** POST
- **path:** /api/chains/:name/start
- **params:** name
- **file:** src/api/routes/chains.ts
- **description:** Restart a chain (auth)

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
- **description:** Sell all open positions (auth)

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

## `GET /api/anti-rug/events/:chain`

- **method:** GET
- **path:** /api/anti-rug/events/:chain
- **params:** chain
- **file:** src/api/routes/antiRug.ts
- **description:** Recent anti-rug events (auth)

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
- **params:** 
- **file:** package.json
- **description:** Only bot start path: takes the per-wallet lock, then loads src/bot.ts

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
