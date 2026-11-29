#!/bin/bash
# auftrags-verstaerker – Hook für SessionStart ("start") und UserPromptSubmit ("prompt").
# Erkennt Erstell-Aufträge (Deutsch + Englisch, tolerant bei Tippfehlern) und befiehlt Claude,
# sie vor der Arbeit zum Meister-Auftrag auszuschreiben. Blockiert nie, kein Netz, Exit immer 0.
# Läuft mit bash unter Linux, macOS und Git Bash (Windows); jq optional.
modus="${1:-prompt}"
eingabe=$(cat 2>/dev/null || true)
hier=$(cd "$(dirname "$0")" 2>/dev/null && pwd)
skilldatei="$hier/../skills/auftrags-verstaerker/SKILL.md"

feld() { # $1 = Feldname, liest aus $eingabe (jq, sonst sed – z. B. Git Bash ohne jq)
  if command -v jq >/dev/null 2>&1 && printf '%s' "$eingabe" | jq -r --arg f "$1" '.[$f] // empty' 2>/dev/null; then
    return 0
  fi
  printf '%s' "$eingabe" | tr '\n' ' ' | sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\"\(\([^\"\\\\]\|\\\\.\)*\)\".*/\1/p" | sed 's/\\n/ /g; s/\\"/"/g; s/\\\\/\\/g'
}
json_esc() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }

# Doppelt-Schutz: läuft der Hook zweimal (Plugin + Projekt-Eintrag), meldet nur der erste.
einmal() { # $1 = Schlüssel
  sperre="${TMPDIR:-/tmp}/auftrags-verstaerker"
  mkdir -p "$sperre" 2>/dev/null || return 0
  find "$sperre" -mindepth 1 -maxdepth 1 -mmin +2 -exec rm -rf {} + 2>/dev/null
  mkdir "$sperre/$1" 2>/dev/null
}

sitzung=$(feld session_id | tr -cd 'A-Za-z0-9_-')
[ -z "$sitzung" ] && sitzung=ohne

if [ "$modus" = "start" ]; then
  quelle=$(feld source | tr -cd 'a-z')
  einmal "s-$sitzung-${quelle:-x}" || exit 0
  printf '{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"%s"}}\n' \
    "AUFTRAGS-VERSTAERKER aktiv (Tiry-Regel): Jede Nachricht von Tiry mit einem Erstell-Auftrag (bauen, erstellen, schreiben, gestalten, Redesign, Bild, Video, Post, Seite, App, Text, Newsletter ...) wird VOR der Arbeit mit dem Skill auftrags-verstaerker zu einem ausfuehrlichen Meister-Auftrag ausgeschrieben, dann genau so umgesetzt und geprueft. Reine Fragen nicht. Der Hook meldet sich bei jedem Auftrag; Skill-Datei: $(json_esc "$skilldatei")"
  exit 0
fi

text=$(feld prompt)
[ -z "$text" ] && exit 0
case "$text" in /*) exit 0 ;; esac   # Slash-Befehle nicht anfassen

norm=$(printf '%s' "$text" | head -c 4000 | sed 's/Ä/ae/g; s/ä/ae/g; s/Ö/oe/g; s/ö/oe/g; s/Ü/ue/g; s/ü/ue/g; s/ß/ss/g' | tr '[:upper:]' '[:lower:]')

treffer=$(printf '%s\n' "$norm" | awk '
function osa(a, b,   la, lb, i, j, d, c, x) {
  la = length(a); lb = length(b)
  for (i = 0; i <= la; i++) d[i, 0] = i
  for (j = 0; j <= lb; j++) d[0, j] = j
  for (i = 1; i <= la; i++) for (j = 1; j <= lb; j++) {
    c = (substr(a, i, 1) == substr(b, j, 1)) ? 0 : 1
    x = d[i-1, j] + 1; if (d[i, j-1] + 1 < x) x = d[i, j-1] + 1; if (d[i-1, j-1] + c < x) x = d[i-1, j-1] + c
    if (i > 1 && j > 1 && substr(a, i, 1) == substr(b, j-1, 1) && substr(a, i-1, 1) == substr(b, j, 1) && d[i-2, j-2] + 1 < x) x = d[i-2, j-2] + 1
    d[i, j] = x
  }
  return d[la, lb]
}
function unscharf(t, liste,   n, w, k, L) {
  if (length(t) < 5) return 0
  n = split(liste, w, " ")
  for (k = 1; k <= n; k++) { L = length(w[k]); if (L < 5) continue
    if (length(t) - L > 1 || L - length(t) > 1) continue
    if (osa(t, w[k]) <= 1) return 1 }
  return 0
}
BEGIN {
  # A: Erstell-Verben (eindeutig)
  reA = "^(bau|baue|bauen|baust|baut|gebaut|aufbauen|umbauen|nachbauen|neubau|erstell|erstelle|erstellen|erstellst|erstellt|schreib|schreibe|schreiben|schreibst|schreibt|verfass|verfasse|verfassen|formulier|formuliere|formulieren|gestalt|gestalte|gestalten|gestaltest|design|designe|designen|designst|redesign|redesignen|entwirf|entwerfe|entwerfen|programmier|programmiere|programmieren|coden|entwickel|entwickle|entwickeln|generier|generiere|generieren|zeichne|zeichnen|male|malen|produzier|produziere|produzieren|animier|animiere|animieren|render|rendere|rendern|schneide|schneiden|texte|texten|bastel|bastle|basteln|build|builds|create|creates|write|writes|draft|generate|develop|implement|implementier|implementiere|implementieren|programm-?ier.*)$"
  fuzA = "erstellen erstelle schreiben schreibe gestalten gestalte designen designe redesign programmieren programmiere entwickeln entwickle generieren generiere formulieren formuliere entwerfen produzieren animieren implementieren create generate develop implement"
  # B: Veraendern/Aufwerten
  reB = "^(moderni.*|moderner|modern|ueberarbeit.*|verbesser.*|optimier.*|umbau|umgestalt.*|aufhuebsch.*|aufpeppen|aufwerten|neu|neue|neuer|neues|neuen|aender.*|anpass.*|erweiter.*|polier.*|improve|redo|rework|refactor|revamp|upgrade|modernize|modernise)$"
  fuzB = "modernisieren modernisiere moderner ueberarbeiten ueberarbeite verbessern verbessere optimieren optimiere erweitern erweitere"
  # C: Dinge, die entstehen
  reC = "^(bild|bilder|foto|fotos|grafik|grafiken|video|videos|reel|reels|story|storys|stories|clip|clips|post|posts|posting|beitrag|beitraege|seite|seiten|webseite|website|homepage|landingpage|startseite|unterseite|app|apps|webapp|programm|programme|tool|tools|plugin|plugins|skill|skills|skript|script|scripts|text|texte|newsletter|mail|email|e-mail|mails|flyer|plakat|poster|banner|logo|logos|icon|icons|praesentation|folie|folien|slides|prompt|prompts|artikel|anzeige|werbung|kampagne|dashboard|spiel|game|addon|add-on|oberflaeche|layout|animation|vorlage|template|image|picture|page|site|landing|brief|angebot|sticker|aufkleber|visitenkarte|signatur|menue|widget|thumbnail|insta|instagram|tiktok|facebook|youtube)$"
  sufC = "(video|videos|bild|bilder|foto|post|seite|text|texte|grafik|plakat|flyer|banner|logo|programm|newsletter|beitrag|reel|story|kampagne|anzeige|praesentation|vorlage)$"
  fuzC = "newsletter homepage webseite website landingpage praesentation programm plakat banner poster grafik video bilder beitrag instagram"
  # M: Bitte an Claude
  reM = "^(du|dir|mir|uns|bitte|kannst|koenntest|wuerdest|mach|mache|machen|machst|mal|brauch|brauche|will|moechte|haette|gern|gerne|fuer|zum|zur|you|me|please|can|could|make|need|want|for)$"
  # R: hoefliche Bitte als Frage ("Kannst du mir ... machen?")
  reR = "^(kannst|koenntest|wuerdest|magst|can|could|would)$"
  # N: Auskunft statt Erstellen ("erklaer mir", "sag mir")
  reN = "^(erklaer|erklaere|erklaeren|sag|sage|sagen|nenn|nenne|explain|tell)$"
  # Q: Frage-Woerter am Anfang
  reQ = "^(wie|was|wann|wo|woher|wohin|wer|wem|wen|warum|wieso|weshalb|welche|welcher|welches|welchen|wieviel|wieviele|ist|sind|gibt|hat|haben|stimmt|lohnt|darf|soll|how|what|when|where|who|why|which|is|are|does|do)$"
}
{
  zeile = zeile " " $0
}
END {
  roh = zeile
  gsub(/[^a-z0-9?-]+/, " ", zeile)
  n = split(zeile, t, " ")
  frage = (roh ~ /\?[[:space:]]*$/) ? 1 : 0
  w1 = t[1]; gsub(/[^a-z-]/, "", w1); if (w1 ~ reQ) frage = 1
  A = B = C = M = R = N = 0
  for (i = 1; i <= n && i <= 400; i++) {
    w = t[i]; gsub(/[^a-z-]/, "", w); if (w == "") continue
    if (w ~ reA || unscharf(w, fuzA)) A = 1
    if (w ~ reB || unscharf(w, fuzB)) B = 1
    if (w ~ reC || (length(w) > 6 && w ~ sufC && w != "kontext") || unscharf(w, fuzC)) C = 1
    if (w ~ reM) M = 1
    if (w ~ reR) R = 1
    if (w ~ reN) N = 1
  }
  ok = 0
  if (A && (!frage || M)) ok = 1
  if (B && (C || M) && (!frage || M)) ok = 1
  if (C && M && (!frage || R)) ok = 1
  if (N && !A) ok = 0
  if (n < 2 && !A) ok = 0
  print ok
}')

[ "$treffer" = "1" ] || exit 0
schluessel=$(printf '%s' "$text" | cksum | tr -cd '0-9')
einmal "p-$sitzung-$schluessel" || exit 0

kontext="AUFTRAGS-VERSTAERKER (Tiry-Regel, Pflicht, ohne Nachfrage): Diese Nachricht ist ein Erstell-Auftrag.
1. Lade SOFORT den Skill auftrags-verstaerker (als Plugin: auftrags-verstaerker:auftrags-verstaerker) und befolge ihn. Fehlt er im Skill-Werkzeug, lies diese Datei: $skilldatei
2. Werkzeuge zuerst: werkzeug-scout und find-skills laden, SearchSkills/SearchPlugins nutzen und Passendes benutzen. Bei Visuellem zusaetzlich zukunfts-design, design-taste-frontend, modern-awwwards-web-design. Bei Texten humanizer. Bei Tirys Projekten tiry-projekte.
3. Schreibe VOR der Arbeit aus Tirys kurzer Nachricht einen extrem ausfuehrlichen Meister-Auftrag: Ziel in einem Satz, Zielgruppe, echter Projekt-Kontext, jede Funktion mit Bedienwegen, Sonderfaellen und Fehlerzustaenden, mind. 3 echte Innovationen, Design-Jahrgang 2070, KEINE KI-Elemente (Milliarden-Test auf jedes Element), Text wie von einem Menschen, Bilder sauber freigestellt und scharf, pruefbare Abnahme-Kriterien.
4. Zeig den Meister-Auftrag kurz und setze ihn SOFORT genau so um. Nur bei echter Entscheidung EINE Ja/Nein-Frage mit Vorschlag. Will Tiry ausdruecklich nur einen Prompt, ist der Meister-Auftrag das Ergebnis - dann nichts bauen.
5. Pruefen: Screenshots Handy + Desktop, Abnahme-Kriterien abhaken, jedes Element gegen die Verbotsliste. Erst dann fertig."
esc=$(json_esc "$kontext" | awk 'BEGIN{ORS="\\n"} {print}' | sed 's/\\n$//')
printf '{"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":"%s"}}\n' "$esc"
exit 0
