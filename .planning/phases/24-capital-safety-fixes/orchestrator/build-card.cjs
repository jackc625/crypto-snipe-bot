// Orchestrator helper (phase 24, operator ruling D-120). Not part of the bot.
// Usage: node build-card.cjs <plan e.g. 24-17> <slice e.g. 3> "<tasks e.g. Task 10>" <notes file> > card.md
// Builds the one-page executor card from executor-card-template.md, binding the supplied-root pin (#4254).
const fs = require('fs');
const path = require('path');
const HERE = __dirname;
const ROOT = 'C:/Users/jackc/WebstormProjects/crypto-snipe-bot';
const [plan, slice, tasks, notesPath] = process.argv.slice(2);
if (!/^24-\d{2}$/.test(plan || '') || !/^\d+$/.test(slice || '') || !tasks || !notesPath) {
  console.error('usage: node build-card.cjs 24-NN <slice> "<tasks>" <notes file>');
  process.exit(2);
}
if (!fs.existsSync(path.join(ROOT, '.planning/phases/24-capital-safety-fixes', plan + '-PLAN.md'))) { console.error('no plan file for ' + plan); process.exit(2); }
const pin = fs.readFileSync(path.join(HERE, 'root-pin-guard.template.sh'), 'utf8')
  .replace("PINNED_ROOT='{PINNED_ROOT}'", `PINNED_ROOT='${ROOT}'`).replace(/\s+$/, '');
const notes = fs.readFileSync(notesPath, 'utf8').replace(/\s+$/, '');
const out = fs.readFileSync(path.join(HERE, 'executor-card-template.md'), 'utf8')
  .split('@@ROOTPIN@@').join(pin).split('@@NOTES@@').join(notes)
  .split('@@PLAN@@').join(plan).split('@@SLICE@@').join(slice).split('@@TASKS@@').join(tasks);
if (/@@|PINNED_ROOT='\{PINNED_ROOT\}'/.test(out)) { console.error('UNRESOLVED MARKER'); process.exit(1); }
process.stdout.write(out);
