#!/bin/bash
# Tests for what every account shares at each start (share_account in
# libexec/cca-manage.sh): the shared state, the share list and skills.
# Run: bash tests/share.test.sh
set -uo pipefail
# shellcheck source=tests/lib.sh
. "$(dirname "$0")/lib.sh"

H() { echo "$HOME/.claude"; }
T() { echo "$HOME/.claude-two"; }
link() { readlink "$1" || echo none; }

setup
"$CCA" 2 2>"$WORK/err"
check "a start links the account's task lists and agent teams to the shared ones" \
  "$HOME/.claude-shared/tasks $HOME/.claude-shared/teams none" \
  "$(link "$(T)/tasks") $(link "$(T)/teams") $(link "$(H)/tasks")"
check "a start links the share list's items ~/.claude has" "$(H)/settings.json $(H)/CLAUDE.md" \
  "$(link "$(T)/settings.json") $(link "$(T)/CLAUDE.md")"
check "and makes its folders in ~/.claude when nobody has them, so the first write is shared" \
  "$(H)/agents $(H)/rules $(H)/output-styles $(H)/workflows yes" \
  "$(link "$(T)/agents") $(link "$(T)/rules") $(link "$(T)/output-styles") $(link "$(T)/workflows") $([[ -d "$(H)/rules" ]] && echo yes)"
check "a file nobody has yet stays absent" "no no" \
  "$([[ -e "$(T)/keybindings.json" || -L "$(T)/keybindings.json" ]] && echo yes || echo no) $([[ -e "$(H)/keybindings.json" ]] && echo yes || echo no)"
check "nothing is reported when all is in order" "" "$(cat "$WORK/err")"
"$CCA" 1 2>/dev/null
check "and ~/.claude's at a start of its own" "$HOME/.claude-shared/tasks" "$(link "$(H)/tasks")"

setup
echo '{"bindings":[]}' > "$(T)/keybindings.json"
mkdir -p "$(T)/themes" && echo '{}' > "$(T)/themes/dark.json"
"$CCA" 2 2>/dev/null
check "an item only the account has becomes the shared copy" \
  "$(H)/keybindings.json {\"bindings\":[]} $(H)/themes {}" \
  "$(link "$(T)/keybindings.json") $(cat "$(H)/keybindings.json") $(link "$(T)/themes") $(cat "$(H)/themes/dark.json")"

setup
mkdir -p "$(H)/agents" "$(T)/agents"
echo mine > "$(H)/agents/a.md"; echo theirs > "$(T)/agents/b.md"
"$CCA" 2 2>"$WORK/err"
check "an item both hold is left as it is and reported" "theirs 1" \
  "$(cat "$(T)/agents/b.md") $(grep -c 'merge .*agents' "$WORK/err")"
rm "$(T)/agents/b.md"
"$CCA" 2 2>/dev/null
check "once emptied it is linked" "$(H)/agents" "$(link "$(T)/agents")"

setup
mkdir -p "$(T)/rules" "$HOME/elsewhere"
rmdir "$(T)/rules" && ln -s "$HOME/elsewhere" "$(T)/rules"
"$CCA" 2 2>"$WORK/err"
check "a link the person pointed elsewhere is kept and named" "$HOME/elsewhere 1" \
  "$(link "$(T)/rules") $(grep -c 'not .*/rules; left as it is' "$WORK/err")"

setup
printf '# top\n-agents\nextra.json\n' > "$CCA_ROOT/share.conf"
echo '{}' > "$(H)/extra.json"
"$CCA" 2 2>/dev/null
check "share.conf adds names and -name drops a default" "$(H)/extra.json none" \
  "$(link "$(T)/extra.json") $(link "$(T)/agents")"

setup
mkdir -p "$(H)/skills/mine" "$(H)/skills/synced/org-a/x" "$(T)/skills/synced/org-b/y" "$(T)/skills/made-here" "$(H)/skills/.trash"
echo s > "$(H)/skills/mine/SKILL.md"; echo t > "$(T)/skills/made-here/SKILL.md"
"$CCA" 2 2>/dev/null
check "each skill of ~/.claude is linked in, and one made on the account is shared" \
  "$(H)/skills/mine $(H)/skills/made-here t" \
  "$(link "$(T)/skills/mine") $(link "$(T)/skills/made-here") $(cat "$(H)/skills/made-here/SKILL.md")"
check "each account keeps its own synced skills and dot folders" "org-b none" \
  "$(ls "$(T)/skills/synced") $(link "$(T)/skills/.trash")"
rm -rf "$(H)/skills/mine"
"$CCA" 2 2>/dev/null
check "a skill removed from ~/.claude leaves the account too" "no" \
  "$([[ -L "$(T)/skills/mine" ]] && echo yes || echo no)"

setup
CLAUDE_ACCOUNT=2 "$CCA" "$CCA_CLAUDE" --output-format stream-json < /dev/null 2>/dev/null
check "an editor start shares too" "$(H)/agents" "$(link "$(T)/agents")"

finish
