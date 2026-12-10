#!/usr/bin/env bash
# Block commits that include 0-byte (empty) files, except for explicit
# placeholder names (.gitkeep, .keep, .gitignore) which are intentional.
#
# Override: `git commit --no-verify` if you really want an empty file.
# Manual run: `bash scripts/check-empty-files.sh`
#
# ─────────────────────────────────────────────────────────────────────
# INSTALL (run once per clone):
#
#   printf '#!/usr/bin/env bash\nexec "$(git rev-parse --show-toplevel)/scripts/check-empty-files.sh"\n' \
#     > .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit
#
# UNINSTALL:
#
#   rm .git/hooks/pre-commit
#
# The hook is intentionally NOT auto-installed (`.git/hooks/` is per-clone
# and not tracked). If a hook framework is adopted later, point it at
# this script.
# ─────────────────────────────────────────────────────────────────────

set -eu

# Files that are intentionally empty.
# .gitkeep / .keep — standard placeholder convention
# .gitignore       — sometimes parent .gitignore files get touched empty
ALLOW_REGEX='(^|/)(\.gitkeep|\.keep|\.gitignore)$'

# Judge what will be committed: the staged blob, never the working-tree file
# (AUD-SCRIPTS-010). Staged paths are repo-root relative, so work from the
# repo root; a run from a subfolder then gives the same answer.
cd "$(git rev-parse --show-toplevel)" || exit 1

# Collect paths added or modified in the commit (no deletions), NUL-delimited
# so a name with a space, a newline or a non-ASCII letter arrives as itself
# (no core.quotePath quoting). A failed listing refuses the commit instead of
# passing it unchecked. When invoked manually with no staged files, we exit 0.
staged_list=$(mktemp)
trap 'rm -f "$staged_list"' EXIT
if ! git diff --cached --name-only -z --diff-filter=AM > "$staged_list"; then
  echo "ERROR: could not list the staged files; refusing to commit unchecked." >&2
  exit 1
fi

empties=()
while IFS= read -r -d '' f; do
  # Skip allow-listed names.
  if [[ "$f" =~ $ALLOW_REGEX ]]; then
    continue
  fi
  # A gitlink (mode 160000, a submodule's commit) is not a file in this
  # repository: skip only that. Read the mode from the index entry itself.
  mode=$(git ls-files -s -z -- "$f" | head -c 6)
  if [ "$mode" = "160000" ]; then
    continue
  fi
  # Size of the staged blob. ":0:<path>" names stage 0 explicitly, so the
  # rest is always a literal path (":2:notes.txt" alone would read as stage
  # 2 of notes.txt). Any failure refuses the commit (25-REVIEW IN-30).
  if ! size=$(git cat-file -s ":0:$f" 2>/dev/null); then
    echo "ERROR: could not read the staged size of $f; refusing to commit unchecked." >&2
    exit 1
  fi
  if [ "$size" = "0" ]; then
    empties+=("$f")
  fi
done < "$staged_list"

if [ "${#empties[@]}" -gt 0 ]; then
  echo "ERROR: refusing to commit ${#empties[@]} empty file(s):" >&2
  for f in "${empties[@]}"; do
    echo "  - $f" >&2
  done
  echo "" >&2
  echo "If you really want to commit an empty placeholder, either:" >&2
  echo "  1. Rename it to .gitkeep / .keep (allow-listed), OR" >&2
  echo "  2. Override with: git commit --no-verify" >&2
  exit 1
fi

exit 0
