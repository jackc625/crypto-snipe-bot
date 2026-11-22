#!/usr/bin/env bash
# Usage: bash mkcard.sh <plan 24-NN> <slice> "<tasks>"   (notes at orchestrator/notes/<plan>-s<slice>.md)
# Writes <scratchpad>/card-<plan>-s<slice>.md : build-card.js output plus the commit-trailer block.
set -e
SP="${ORCH_SP:?set ORCH_SP to this session's scratchpad}"
cd /c/Users/jackc/WebstormProjects/crypto-snipe-bot
export PATH="/c/Users/jackc/AppData/Local/nvm/v22.16.0:$PATH"
N=.planning/phases/24-capital-safety-fixes/orchestrator/notes/$1-s$2.md
[ -f "$N" ] || { echo "no notes $N"; exit 2; }
OUTF="$SP/card-$1-s$2.md"
node .planning/phases/24-capital-safety-fixes/orchestrator/build-card.js "$1" "$2" "$3" "$N" > "$OUTF.tmp"
node -e '
const fs=require("fs");const f=process.argv[1];let s=fs.readFileSync(f+".tmp","utf8");
const blk="\n<commit_trailers>\nEnd every commit message with these two lines (after any Fixes:/Pinned-by: lines, same trailer block, no blank line inside it):\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\nClaude-Session: https://claude.ai/code/session_01LVgorQ35oCcq5tzH133jvx\n</commit_trailers>\n";
if(!s.includes("</per_bug>"))process.exit(3);
s=s.replace("</per_bug>\n","</per_bug>\n"+blk);fs.writeFileSync(f,s);fs.unlinkSync(f+".tmp");' "$OUTF"
grep -c "@@" "$OUTF" >/dev/null && { echo "UNRESOLVED"; exit 1; } || true
echo "$OUTF $(wc -c < "$OUTF") bytes"
