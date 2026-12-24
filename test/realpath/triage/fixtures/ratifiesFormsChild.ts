// test/realpath/triage/fixtures/ratifiesFormsChild.ts
// Phase 24 plan 24-22 Task 4 (AUD-SCRIPTS-015, 24-REVIEW.md WR-57): the child process for
// AUD-SCRIPTS-015.test.ts. Started only through spawnRailedChild. A test may not start git itself
// (test/unit/rails/spawnSites.test.ts), so this child builds the throwaway history with the commit
// check's own Fixture (scripts/check-commit-taxonomy.ts: a repository under the OS temp folder, its
// own user, no system or global git config, no hooks) and runs the real judgeHistory on it. The real
// repository is never an input and is never written.
//
// The history: a register record for AUD-BUY-016, a first recording commit, then R, a re-record of
// the scenario under a non-behavior subject (a protected-change-not-behavior violation, the commit
// every Ratifies line below names). After R, one commit per form the review names, each carrying
// exactly one Ratifies-shaped line that does not validly ratify R:
//   short-sha           behavior: commit, `Ratifies: <7-char SHA>`
//   upper-case-hex      behavior: commit, `Ratifies: <SHA in upper case>`
//   two-spaces          behavior: commit, `Ratifies:  <SHA>`
//   lower-case-key      behavior: commit, `ratifies: <SHA>`
//   trailing-text       behavior: commit, `Ratifies: <SHA> (reason)`
//   non-behavior        chore: commit, `Ratifies: <SHA>`
//   side-branch         behavior: commit on a line forked before R (so it does not descend from
//                       R), `Ratifies: <SHA>`, merged back with a plain merge
//   behavior-merge      a behavior: merge commit carrying `Ratifies: <SHA>`
// It prints one line
//   FORMS_JUDGED {"r":"<sha>","forms":{"<form>":"<sha>",...},"violations":[{sha,code,message}],"ratified":[...]}
// and exits 0. Any setup failure prints FIXTURE_SETUP_ERROR <why> and exits 3.

import { Fixture, PROTECTED_DIR, judgeHistory } from '../../../../scripts/check-commit-taxonomy.ts';

const AUD = 'AUD-BUY-016';
const REC = PROTECTED_DIR;

function main(): void {
    const fx = new Fixture('aud-scripts-015', false);
    try {
        const edit = (rel: string, tail: string) => {
            fx.put(rel, `${fx.read(rel).toString('utf8')}${tail}\n`);
        };
        fx.put(`.planning/audit/findings/${AUD}.json`, `{"id":"${AUD}"}\n`);
        fx.put('src/app.ts', 'export const a = 0;\n');
        fx.commit('chore: start');
        fx.put(`${REC}.gitattributes`, '* text=auto eol=lf\n');
        fx.put(`${REC}a.jsonl`, '{"scenario":"a"}\n{"submitted":[]}\n');
        const first = fx.commit('test: first recordings');
        edit(`${REC}a.jsonl`, '{"edit":1}');
        const r = fx.commit(`test: re-record a for the ${AUD} fix`);

        const forms: Record<string, string> = {};
        let n = 0;
        const sourceCommit = (subject: string, body: string) => {
            fx.put('src/app.ts', `export const a = ${++n};\n`);
            return fx.commit(subject, body);
        };
        forms['short-sha'] = sourceCommit(`behavior: ratify with a short SHA (${AUD})`, `Ratifies: ${r.slice(0, 7)}`);
        forms['upper-case-hex'] = sourceCommit(`behavior: ratify with upper-case hex (${AUD})`, `Ratifies: ${r.toUpperCase()}`);
        forms['two-spaces'] = sourceCommit(`behavior: ratify with two spaces (${AUD})`, `Ratifies:  ${r}`);
        forms['lower-case-key'] = sourceCommit(`behavior: ratify with a lower-case key (${AUD})`, `ratifies: ${r}`);
        forms['trailing-text'] = sourceCommit(`behavior: ratify with trailing text (${AUD})`, `Ratifies: ${r} (reason)`);
        forms['non-behavior'] = sourceCommit(`chore: ratify from a non-behavior commit (${AUD})`, `Ratifies: ${r}`);

        // A ratifier on a line forked before R: it does not descend from what it names.
        fx.git('checkout', '-q', '-b', 'side', first);
        fx.put('src/side.ts', 'export const s = 1;\n');
        forms['side-branch'] = fx.commit(`behavior: ratify from a side line forked before R (${AUD})`, `Ratifies: ${r}`);
        fx.git('checkout', '-q', 'main');
        fx.git('merge', '-q', '--no-ff', '-m', 'chore: merge the side line', 'side');

        // A behavior: merge commit carrying a Ratifies line.
        fx.git('checkout', '-q', '-b', 'side2', 'main');
        fx.put('src/side2.ts', 'export const t = 1;\n');
        fx.commit('chore: a plain change on a second side line');
        fx.git('checkout', '-q', 'main');
        fx.git('merge', '-q', '--no-ff', '-m', `behavior: merge the second side line (${AUD})`, '-m', `Ratifies: ${r}`, 'side2');
        forms['behavior-merge'] = fx.git('rev-parse', 'HEAD');

        const j = judgeHistory(fx.dir, fx.env);
        console.log(
            `FORMS_JUDGED ${JSON.stringify({ r, forms, violations: j.violations.map((v) => ({ sha: v.sha, code: v.code, message: v.message })), ratified: j.ratified })}`,
        );
    } finally {
        fx.cleanup();
    }
}

try {
    main();
    process.exitCode = 0;
} catch (e) {
    console.log(`FIXTURE_SETUP_ERROR ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
    process.exitCode = 3;
}
