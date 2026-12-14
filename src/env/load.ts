// src/env/load.ts
//
// Phase 25 plan 25-15: CLEAN-04 (env part, SPEC R5). Load .env once, as an entry point's first
// import: `import './env/load';`. The plain variant: every key the file sets and the shell does not
// reaches process.env, LOG_LEVEL included. Entry points where .env's LOG_LEVEL was ignored before
// this loader import loadLegacyLogOrder.ts instead (D-03). The rules are in loadEnv.ts. This module
// exports nothing: it exists only for its side effect.

import { loadEnvOnce } from './loadEnv.ts';

loadEnvOnce();
