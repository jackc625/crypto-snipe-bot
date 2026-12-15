// 26-REVIEW WR-03 (card OD-79, ruling D-20): the text the bot and its scripts show the operator names
// the D-07 start command, Node 26's node.exe on src/main.ts, never `npm start`. Plan 26-13 proved that
// under npm the prompt can return while the bot is still stopping, so docs/operations/going-live.md
// section 8 says not to use `npm start` for real runs. `npm start` may appear only as "not npm start".
// Static, over every .ts and .cjs file under src/ and scripts/: the alert, refusal and usage strings
// are also asserted where they are produced (globalRejection, AUD-DB-042, mainArgs, directEntryGuard).
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

function sourceFiles(dir: string): string[] {
    return fs
        .readdirSync(path.join(REPO_ROOT, dir), { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile() && /\.(ts|cjs)$/.test(e.name))
        .map((e) => path.relative(REPO_ROOT, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
        .sort();
}

describe('start command text (26-REVIEW WR-03, OD-79)', () => {
    it('src/ and scripts/ name npm start only to say not to use it', () => {
        const files = [...sourceFiles('src'), ...sourceFiles('scripts')];
        expect(files.length).toBeGreaterThan(100);
        const hits: string[] = [];
        for (const rel of files) {
            fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8')
                .split(/\r?\n/)
                .forEach((l, i) => {
                    if (l.replace(/not npm start/g, '').includes('npm start')) hits.push(`${rel}:${i + 1}`);
                });
        }
        expect(hits).toEqual([]);
    });
});
