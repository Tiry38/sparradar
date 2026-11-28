#!/bin/bash
# god-skill-reminder: UserPromptSubmit – erkennt Korrekturen/Regeln in Tirys Nachricht
# und erinnert Claude, sie sofort zu speichern. Blockiert nie, ohne Netz, endet immer mit 0.
input=$(cat 2>/dev/null || true)
if command -v jq >/dev/null 2>&1; then
  prompt=$(printf '%s' "$input" | jq -r '.prompt // empty' 2>/dev/null)
else
  prompt=$input
fi
[ -z "$prompt" ] && exit 0
re='(^|[^[:alpha:]])(nein|falsch|stimmt (so )?nicht|nicht so|nicht richtig|so nicht|hab ich (doch|dir|schon)|habe ich (doch|dir|schon)|wie (ich )?(schon )?gesagt|schon wieder|immer noch|ab (jetzt|sofort|heute)|k(ü|ue)nftig|in zukunft|von nun an|merk dir|merke dir|vergiss nicht|nie wieder|niemals|nie mehr|immer (wenn|zuerst|erst|so)|bitte nicht|nicht mehr|du hast (das |es )?vergessen|funktioniert (immer noch |noch )?nicht|geht (immer noch |noch )?nicht|klappt (immer noch |noch )?nicht|wirkt nicht|remember|don.t ever|always|never)([^[:alpha:]]|$)'
if printf '%s' "$prompt" | grep -qiE "$re"; then
  printf '%s\n' '{"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":"🧠 god-skill-reminder: Diese Nachricht enthält wahrscheinlich eine Korrektur, Regel oder Vorliebe von Tiry. Prüfe kurz: Ist es dauerhaft? Dann SOFORT als Notiz speichern (vorher memory_list: bestehende Notiz aktualisieren statt doppelt). War es ein Fehler von dir: feedback-Notiz mit Was passiert ist / Warum / How to apply. Danach normal weiterarbeiten."}}'
fi
exit 0
