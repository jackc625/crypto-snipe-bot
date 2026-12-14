// src/env/loadLegacyLogOrder.ts
//
// Phase 25 plan 25-15: CLEAN-04 (env part, SPEC R5) with D-03 (Phase 24 D-53). Load .env once, as an
// entry point's first import, holding LOG_LEVEL back. Before this loader, these entry points loaded
// src/utils/logger.ts (which reads LOG_LEVEL) before .env was loaded, so a LOG_LEVEL set only in .env
// was ignored; holding it back keeps that. A LOG_LEVEL set in the shell is still honored, as before.
// Phase 29 decides LOG_LEVEL (OD-10) and removes this module. The rules are in loadEnv.ts. This
// module exports nothing: it exists only for its side effect.

import { loadEnvOnce } from './loadEnv.ts';

loadEnvOnce({ holdBack: ['LOG_LEVEL'] });
