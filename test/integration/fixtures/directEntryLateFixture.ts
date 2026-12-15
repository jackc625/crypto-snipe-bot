// The wrong order, as a control (plan 22-13): the side-effect import runs before the guard.
import './importMarker.ts';
import { refuseIfDirectEntry } from '../../../src/guards/directEntry.ts';

refuseIfDirectEntry(import.meta.filename);
