// test/rails/probes/tsProbe.ts
// Phase 22 plan 22-08 Task 1 — SAFE-02 probe: proves the NODE_OPTIONS rails preload reaches a
// TypeScript child started as `node <file>.ts`. Run ONLY as a railed child through test/rails/spawnRailedChild.ts. Prints one JSON line.

import { createRequire } from 'node:module';

const core = createRequire(import.meta.filename)('../core.cjs') as { railsStatus(): { installed: boolean; mode: string | null } };

const st = core.railsStatus();
process.stdout.write(JSON.stringify({ tsProbe: true, installed: st.installed, mode: st.mode }) + '\n');
