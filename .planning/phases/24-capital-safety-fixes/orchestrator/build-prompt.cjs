// Orchestrator helper (phase 24 execute-phase, sequential executors). Not part of the bot.
// Usage: node build-prompt.cjs <plan-id e.g. 24-05> <tdd-applicable true|false> > prompt.md
// Builds the gsd-executor dispatch prompt from executor-prompt-template.md in this folder,
// binding the supplied-root pin (#4254), the TDD line and the prior-SUMMARY list. Plan-specific
// notes are read from notes/<plan-id>.md in this folder when that file exists.
const fs = require('fs');
const path = require('path');
const HERE = __dirname;
const ROOT = 'C:/Users/jackc/WebstormProjects/crypto-snipe-bot';
const plan = process.argv[2];
const tdd = process.argv[3];
if (!/^24-\d{2}$/.test(plan || '') || !/^(true|false)$/.test(tdd || '')) {
  console.error('usage: node build-prompt.cjs 24-NN <true|false>');
  process.exit(2);
}
const phaseDir = '.planning/phases/24-capital-safety-fixes';
if (!fs.existsSync(path.join(ROOT, phaseDir, plan + '-PLAN.md'))) { console.error('no plan file for ' + plan); process.exit(2); }
const priorList = fs.readdirSync(path.join(ROOT, phaseDir)).filter((f) => /^24-\d{2}-SUMMARY\.md$/.test(f)).sort();
const prior = priorList.length
  ? priorList.map((f) => '${PROJECT_ROOT}/' + phaseDir + '/' + f).join(' ')
  : '(none yet: this is the first Phase 24 plan)';
const pin = fs.readFileSync(path.join(HERE, 'root-pin-guard.template.sh'), 'utf8')
  .replace("PINNED_ROOT='{PINNED_ROOT}'", `PINNED_ROOT='${ROOT}'`).replace(/\s+$/, '');
const tddLine = tdd === 'true'
  ? 'This plan IS TDD-applicable (phase.tdd-applicable = true): ALSO read C:/Users/jackc/.claude/gsd-core/references/tdd.md in full and follow its RED/GREEN/REFACTOR procedure.'
  : 'This plan is not a TDD plan (phase.tdd-applicable = false); tdd.md is not required. Its RED-first discipline comes from 24-FIX-PROTOCOL.md section 3.';
const notesFile = path.join(HERE, 'notes', plan + '.md');
const specific = fs.existsSync(notesFile)
  ? '\nPlan-specific notes from the orchestrator for ' + plan + ':\n' + fs.readFileSync(notesFile, 'utf8').replace(/\s+$/, '')
  : '';
let t = fs.readFileSync(path.join(HERE, 'executor-prompt-template.md'), 'utf8');
t = t.split('@@ROOTPIN@@').join(pin).split('@@PHASE_DIR@@').join(phaseDir)
  .split('@@PLAN_FILE@@').join(plan + '-PLAN.md').split('@@PRIOR_SUMMARIES@@').join(prior)
  .split('@@TDD_LINE@@').join(tddLine).split('@@PLAN_SPECIFIC@@').join(specific).split('24-NN').join(plan);
const head = `<objective>\nExecute plan ${plan.split('-')[1]} of phase 24-capital-safety-fixes.\n[gsd:dispatch phase="24" plan="${plan}"]\nCommit each task atomically. Create SUMMARY.md.\n</objective>\n\n`;
const tail = `\n\n<success_criteria>\n- [ ] All tasks executed (or a checkpoint returned per operator_rules 6)\n- [ ] Each task committed individually, by explicit pathspec, in the 24-FIX-PROTOCOL.md section 2 commit conventions\n- [ ] SUMMARY.md created in plan directory (with Self-Check)\n- [ ] STATE.md updated with position and decisions\n- [ ] ROADMAP.md updated with plan progress (via \`roadmap update-plan-progress\`)\n- [ ] Full railed suite on Node 22 run (FOREGROUND) and reported; the plan's register, census, flip and mock gates run and reported; src/, scripts/ and dashboard/ clean\n</success_criteria>\n`;
const out = head + t + tail;
if (/@@|PINNED_ROOT='\{PINNED_ROOT\}'|\$\{(TDD_APPLICABLE|CONTEXT_WINDOW|AGENT_SKILLS)/.test(out)) { console.error('UNRESOLVED MARKER'); process.exit(1); }
process.stdout.write(out);
