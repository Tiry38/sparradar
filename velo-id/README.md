# Velo-ID-Vermittler (gehört nicht zu SparRadar)

Kleiner, eigener Cloudflare-Worker für www.velo-center.de. Liegt nur hier, weil in diesem Repo der Cloudflare-Schlüssel
hinterlegt ist (Kevin, 26.12.2026). Er berührt weder App noch Sync-Speicher. Nimmt nur Teilenummern an, keine Kundendaten.

**Quelle:** `Tiry38/Tiry`, Zweig `ccr-3eb19331-x85sok`, `velocenter-homepage/tools/vdv/velo-id/worker.mjs`.
Änderungen dort machen, hierher kopieren, auf `main` pushen: Der Ablauf `velo-id.yml` lädt ihn hoch und prüft ihn.
