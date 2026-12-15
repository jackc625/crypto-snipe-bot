// Splits files changed since a base into mechanical-only (specifier .ts endings, __dirname/__filename/require.main
// forms, telegram index.js subpaths, whitespace/line wrapping) and substantive. Code files only.
const {execFileSync}=require('child_process');const git=(...a)=>execFileSync('git',a,{encoding:'utf8',maxBuffer:1<<28});
const base=process.argv[2];
const files=git('diff','--name-only','--diff-filter=AMR',base,'HEAD','--','src','test','scripts','dashboard/src','contracts/scripts','.planning/audit/tools','vitest.config.ts','eslint.config.mjs','.github','package.json','tsconfig.json','knip.json').trim().split('\n').filter(Boolean);
const norm=s=>s.replace(/\r\n/g,'\n')
 .replace(/(['"`])(\.{1,2}\/[^'"`\n]*?)\.ts\1/g,'$1$2$1')
 .replace(/telegram\/(sessions|events)\/index\.js/g,'telegram/$1')
 .replace(/import\.meta\.dirname/g,'__dirname').replace(/import\.meta\.filename/g,'__filename').replace(/import\.meta\.main/g,'require.main === module')
 .replace(/\s+/g,'');
const mech=[],subst=[],added=[];
for(const f of files){let old;try{old=git('show',`${base}:${f}`)}catch{added.push(f);continue}
 const cur=require('fs').readFileSync(f,'utf8');(norm(old)===norm(cur)?mech:subst).push(f)}
require('fs').writeFileSync(process.argv[3],[...subst,...added].join('\n')+'\n');
console.log(`changed ${files.length}: mechanical-only ${mech.length}, substantive ${subst.length}, added ${added.length}`);
