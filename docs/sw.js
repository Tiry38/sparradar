// SparRadar Service Worker: App offline verfügbar, Angebote immer frisch (Netz zuerst, sonst Cache)
const CACHE = "sparradar-v6"; // v6 (Audit 06.11.): Einträge ohne ?v=…, keine Fehlerseiten mehr im Offline-Speicher
const SHARE = "sr-share"; // geteilter Kassenbon (Teilen-Menü einer anderen App -> SparRadar), nur kurz auf dem Gerät
let hangs = 0; // wann das Netz zuletzt hing
const SHELL = ["./", "index.html", "manifest.webmanifest", "icon.svg"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== SHARE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  // „Teilen“ aus einer anderen App (z. B. digitaler Kassenbon): Datei/Text kurz ablegen, dann App mit ?bon=1 öffnen
  if (e.request.method === "POST" && url.origin === location.origin && url.pathname.endsWith("/share-target")) {
    e.respondWith((async () => {
      try {
        const fd = await e.request.formData(), c = await caches.open(SHARE);
        await Promise.all((await c.keys()).map(k => c.delete(k)));
        const f = fd.getAll("bon").find(x => x && x.size);
        if (f) await c.put("bon-file", new Response(f, { headers: { "Content-Type": f.type || "application/octet-stream", "X-Name": encodeURIComponent(f.name || "") } }));
        const t = [fd.get("title"), fd.get("text"), fd.get("url")].filter(Boolean).join("\n");
        if (t) await c.put("bon-text", new Response(t, { headers: { "Content-Type": "text/plain;charset=utf-8" } }));
      } catch (err) {}
      return Response.redirect(new URL("./?bon=1", url).href, 303);
    })());
    return;
  }
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  // Offline-Speicher ohne Suchteil (?v=155, ?bon=1 …): jede Datei nur einmal, alte Versionen werden ersetzt statt endlos gesammelt
  const key = url.origin + url.pathname;
  // am Browser-Cache vorbei, damit neue App-Versionen und Angebote sofort ankommen
  const net = fetch(new Request(e.request.url, { cache: "no-cache" }))
      .then(res => {
        hangs = 0;
        if (res.ok && res.status === 200) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(key, copy)).catch(() => {}); } // keine 404/Fehler speichern
        return res;
      })
      // offline: gespeicherte Fassung; nur Seitenaufrufe bekommen notfalls index.html (nie als Skript/JSON)
      .catch(() => caches.match(key).then(r => r || (e.request.mode === "navigate" ? caches.match("index.html") : Response.error())));
  // Netz hängt (Funkloch im Markt): nach 3 s die gespeicherte Fassung zeigen, im Hintergrund lädt es weiter.
  // Hängt es, warten die folgenden Dateien nur noch 0,3 s (sonst addieren sich Seite, Skript und Angebote).
  // Nur dieselbe Version (?v=…), damit nie neue Seite und alte Skripte zusammenkommen.
  const slow = new Promise(ok => setTimeout(() => caches.match(key).then(r => { if (r && (e.request.mode === "navigate" || r.url === e.request.url)) { hangs = Date.now(); ok(r); } }).catch(() => {}), Date.now() - hangs < 30000 ? 300 : 3000));
  e.waitUntil(net.catch(() => {}));
  e.respondWith(Promise.race([net, slow]));
});
