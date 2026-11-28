#!/bin/bash
# god-skill-reminder: SessionStart – erinnert an Skill + Memory. Ohne Netz, endet immer mit 0.
input=$(cat 2>/dev/null || true)
src=$(printf '%s' "$input" | grep -o '"source"[[:space:]]*:[[:space:]]*"[a-z]*"' | head -1 | sed 's/.*"\([a-z]*\)"$/\1/')
base="🧠 god-skill-reminder: Vor der ersten Antwort den Skill god-skill-reminder laden (neben werkzeug-scout). Dann Memory lesen: Index im Gespräch bzw. memory_list mit include_preview=true, passende Notizen mit memory_read öffnen – feedback-Notizen zu früheren Fehlern zuerst. Tirys gespeicherte Regeln gelten dauerhaft."
case "$src" in
  resume)  extra=" Sitzung wird fortgesetzt: Seitdem können neue Notizen entstanden sein – Index neu lesen, nicht aus dem alten Verlauf annehmen." ;;
  compact) extra=" Kontext wurde gerade verdichtet: Prüfe die Zusammenfassung auf Korrekturen, Regeln, Vorlieben oder eigene Fehler, die noch nicht im Memory stehen, und speichere sie jetzt." ;;
  *)       extra="" ;;
esac
msg="$base$extra"
esc=$(printf '%s' "$msg" | sed 's/\\/\\\\/g; s/"/\\"/g')
printf '{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"%s"}}\n' "$esc"
exit 0
