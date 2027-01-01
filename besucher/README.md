# Besucherzahlen in der Cloud (gehört nicht zu SparRadar)

Kleiner, eigener Cloudflare-Worker für den Admin von www.velo-center.de. Liegt nur hier, weil in diesem Repo der Cloudflare-Zugang
zum Hochladen hinterlegt ist (Kevin, 01.01.2027). Er berührt weder App noch Sync-Speicher. Ausgegeben werden nur Summen und nur an angemeldete Admins.

**Quelle:** `Tiry38/Tiry`, Zweig `ccr-3eb19331-x85sok`, `velocenter-homepage/tools/besucher/` und `tools/cf_kern.js`.
Änderungen dort machen, mit `tools/besucher/kopieren.sh <sparradar>` hierher kopieren, auf `main` pushen: Der Ablauf `besucher.yml` lädt hoch und prüft.
