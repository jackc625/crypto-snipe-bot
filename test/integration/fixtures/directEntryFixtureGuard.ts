// The guard for directEntryFixture.ts, in the shape of src/guards/directEntry.ts for src/bot.ts (plan 22-13).
import * as path from 'path';
import { refuseIfDirectEntry } from '../../../src/guards/directEntry.ts';

refuseIfDirectEntry(path.join(import.meta.dirname, 'directEntryFixture.ts'));
