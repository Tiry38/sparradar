#!/bin/bash
# god-skill-reminder: PreCompact – Ausgabe wird Anweisung für die Zusammenfassung.
# Blockiert nie (Exit 0), ohne Netz.
cat >/dev/null 2>&1 || true
cat <<'TXT'
Gedächtnis-Regel (god-skill-reminder): Übernimm in die Zusammenfassung wörtlich und vollständig
1) jede Korrektur, Regel, Vorliebe und Entscheidung von Tiry aus diesem Gespräch,
2) jeden Fehler, den Claude gemacht hat, mit Ursache,
und markiere je Punkt, ob er schon als Memory-Notiz gespeichert wurde („gespeichert“) oder noch nicht („NOCH SPEICHERN“).
Nenne außerdem die offene Aufgabe und den letzten geprüften Stand.
TXT
exit 0
