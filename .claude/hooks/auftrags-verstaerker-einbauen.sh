#!/bin/bash
# Baut den Auftrags-Verstärker direkt in ein Repo ein (für Cloud-Sitzungen, die keine Repo-Marktplätze laden).
# Aufruf: bash einbauen.sh <Repo-Ordner>   – kopiert Skript + Skill nach .claude/ und ergänzt .claude/settings.json.
# Vorhandene Hooks und Einstellungen bleiben unverändert; zweiter Aufruf ändert nichts.
set -e
ziel="${1:-.}"; hier=$(cd "$(dirname "$0")" && pwd)
skript="$hier/auftrags-verstaerker.sh"            # liegt im Plugin unter scripts/, im Repo unter .claude/hooks/
skill="$hier/../skills/auftrags-verstaerker/SKILL.md"
command -v jq >/dev/null || { echo "jq fehlt"; exit 1; }
mkdir -p "$ziel/.claude/hooks" "$ziel/.claude/skills/auftrags-verstaerker"
[ "$(realpath "$skript")" = "$(realpath -m "$ziel/.claude/hooks/auftrags-verstaerker.sh")" ] || cp "$skript" "$ziel/.claude/hooks/auftrags-verstaerker.sh"
[ "$(realpath "$skill")" = "$(realpath -m "$ziel/.claude/skills/auftrags-verstaerker/SKILL.md")" ] || cp "$skill" "$ziel/.claude/skills/auftrags-verstaerker/SKILL.md"
[ "$(realpath "$0")" = "$(realpath -m "$ziel/.claude/hooks/auftrags-verstaerker-einbauen.sh")" ] || cp "$0" "$ziel/.claude/hooks/auftrags-verstaerker-einbauen.sh"
chmod +x "$ziel/.claude/hooks/auftrags-verstaerker.sh" "$ziel/.claude/hooks/auftrags-verstaerker-einbauen.sh"
datei="$ziel/.claude/settings.json"; [ -s "$datei" ] || echo '{}' > "$datei"
neu=$(jq --indent 2 '
  def hat($ev): ((.hooks[$ev] // []) | map(.hooks[]?.command) | map(select(test("auftrags-verstaerker.sh"))) | length) > 0;
  .hooks //= {}
  | if hat("SessionStart") then . else .hooks.SessionStart = ((.hooks.SessionStart // []) + [{"matcher":"startup|resume|clear|compact","hooks":[{"type":"command","command":"bash \"$CLAUDE_PROJECT_DIR/.claude/hooks/auftrags-verstaerker.sh\" start","timeout":10}]}]) end
  | if hat("UserPromptSubmit") then . else .hooks.UserPromptSubmit = ((.hooks.UserPromptSubmit // []) + [{"hooks":[{"type":"command","command":"bash \"$CLAUDE_PROJECT_DIR/.claude/hooks/auftrags-verstaerker.sh\" prompt","timeout":10}]}]) end
' "$datei")
printf '%s\n' "$neu" > "$datei"
echo "eingebaut: $ziel"
