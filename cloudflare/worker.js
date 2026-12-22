// SparRadar-Sync: kleiner Speicher für Familien-Codes (Einkaufszettel, Merkliste, Coupons).
// Jeder Code = eine zufällige ID (20 Zeichen, nicht erratbar). Kein Konto, keine Namen, keine Passwörter.
// Läuft kostenlos auf Cloudflare Workers + D1. Wird von .github/workflows/sync-server.yml automatisch eingerichtet.
const ORIGINS = ["https://tiry38.github.io", "http://localhost:8765", "http://127.0.0.1:8765"];
const MAX = 1_000_000;           // höchstens 1 MB pro Familie
const NEW_PER_DAY = 300;         // Schutz gegen Missbrauch: so viele neue Codes pro Tag insgesamt
const ID = /^[A-Za-z0-9]{20}$/;

function cors(req) {
  const o = req.headers.get("Origin") || "";
  return {
    "Access-Control-Allow-Origin": ORIGINS.includes(o) ? o : ORIGINS[0],
    "Access-Control-Allow-Methods": "GET, PUT, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
    "Cache-Control": "no-store",
  };
}
const json = (req, body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });

function newId() {
  const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789", out = [];
  while (out.length < 20) for (const x of crypto.getRandomValues(new Uint8Array(32))) if (x < 248 && out.length < 20) out.push(a[x % 62]);
  return out.join("");
}

const worker = {
  // Audit 06.11.: Datenbank-Fehler als lesbare Antwort mit CORS-Kopf (sonst sieht die App nur „Netzwerkfehler“)
  async fetch(req, env) {
    try { return await worker.route(req, env); }
    catch (e) { console.log("Fehler:", e && e.message); return json(req, { error: "Speicher gerade nicht erreichbar – bitte gleich nochmal." }, 503); }
  },
  async route(req, env) {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
    const url = new URL(req.url), db = env.DB, now = Date.now();
    const o = req.headers.get("Origin");
    if (o && !ORIGINS.includes(o)) return json(req, { error: "origin" }, 403);

    if (url.pathname === "/" || url.pathname === "/ping") return json(req, { ok: true, app: "SparRadar-Sync" });
    // Wann zuletzt nach neuen Prospekten gesucht wurde (zeigt die App oben neben „Stand“)
    if (url.pathname === "/tick") {
      const r = await db.prepare("SELECT at FROM sync WHERE id = '__tick'").first();
      return json(req, { at: r?.at || 0 });
    }

    if (url.pathname === "/new" && req.method === "POST") {
      const day = new Date().toISOString().slice(0, 10);
      const c = await db.prepare("SELECT COUNT(*) AS n FROM sync WHERE created >= ?").bind(Date.parse(day)).first();
      if ((c?.n || 0) >= NEW_PER_DAY) return json(req, { error: "Heute schon zu viele neue Codes – bitte morgen nochmal." }, 429);
      const id = newId();
      await db.prepare("INSERT INTO sync (id, data, created, at) VALUES (?, '{}', ?, ?)").bind(id, now, now).run();
      return json(req, { id });
    }

    const m = url.pathname.match(/^\/s\/([^/]+)$/);
    if (!m || !ID.test(m[1])) return json(req, { error: "not found" }, 404);
    const id = m[1];

    if (req.method === "GET") {
      const r = await db.prepare("SELECT data, at FROM sync WHERE id = ?").bind(id).first();
      if (!r) return json(req, { error: "Code unbekannt" }, 404);
      return json(req, { ...JSON.parse(r.data), rev: r.at }); // rev = Stand-Nummer, beim Speichern mitschicken
    }
    if (req.method === "PUT") {
      const body = await req.text();
      if (new TextEncoder().encode(body).length > MAX) return json(req, { error: "zu groß" }, 413); // Bytes, nicht Zeichen (Umlaute = 2 Bytes)
      try { JSON.parse(body); } catch { return json(req, { error: "kein JSON" }, 400); }
      // ?rev=…: nur speichern, wenn seit dem Lesen niemand anders gespeichert hat (sonst 409, die App liest neu und führt zusammen).
      // Ohne rev (ältere App-Versionen) wie bisher. Die Stand-Nummer steigt immer, auch bei zwei Schreibern in einer Millisekunde.
      const rev = Number(url.searchParams.get("rev")) || null;
      const r = await db.prepare("UPDATE sync SET data = ?1, at = MAX(?2, at + 1) WHERE id = ?3 AND (?4 IS NULL OR at = ?4)").bind(body, now, id, rev).run();
      if (!r.meta.changes) {
        const da = await db.prepare("SELECT at FROM sync WHERE id = ?").bind(id).first();
        return da ? json(req, { error: "veraltet", rev: da.at }, 409) : json(req, { error: "Code unbekannt" }, 404);
      }
      return json(req, { ok: true, at: now });
    }
    return json(req, { error: "method" }, 405);
  },
  // Aufräumen: Familien-Codes, die 1 Jahr lang niemand benutzt hat, werden gelöscht
  // Zusätzlich: Taktgeber für die GitHub-Abrufe. GitHubs eigene Zeitpläne kommen bei diesem Repo oft Stunden zu spät
  // oder gar nicht (01.11.: Morgen-Abruf fiel aus). Cloudflare-Cron ist pünktlich und startet die Abrufe per workflow_dispatch.
  // Braucht den Worker-Secret GH_TOKEN (fein-granularer GitHub-Schlüssel, nur dieses Repo, nur „Actions: Read and write“).
  async scheduled(ev, env, ctx) {
    if (ev.cron === "17 3 * * SUN") {
      await env.DB.prepare("DELETE FROM sync WHERE at < ?").bind(Date.now() - 365 * 864e5).run();
      return;
    }
    if (!env.GH_TOKEN) return;
    const d = new Date(ev.scheduledTime), h = d.getUTCHours(), wd = d.getUTCDay(), m = d.getUTCMinutes(); // 0 = So
    const due = [];
    // Kevins Wunsch (01.11.): neue Woche so schnell wie möglich -> Fr/Sa/So und Mo früh alle 5 min nachsehen
    // (Cron „*/5“, je Durchgang nur 6 Seitenaufrufe). Die großen Abrufe laufen weiter nur einmal pro Stunde (Takt :10).
    const full = m >= 10 && m < 15;
    if (full) {
      // Kevins Wunsch (01.11.): wer um 7 Uhr einkaufen geht, soll vorher reinschauen können -> Abruf 3:10 UTC
      // (Winter 4:10 Uhr, fertig ca. 4:45; Sommer 5:10 Uhr, fertig ca. 5:45). Geld-zurück danach um 4 UTC.
      if (h === 3) due.push("angebote.yml");
      if (h === 4) due.push("cashback.yml");
      if (h === 17 && [5, 6, 0].includes(wd)) due.push("angebote.yml");             // Fr, Sa, So abends
      if (h === 2 && wd === 0) due.push("artikelstamm.yml");                        // sonntags nachts
      // Kevins Wunsch (20.12.): nicht dauernd pumpen -> Bilder nur nach den großen Abrufen: täglich 5:10 UTC,
      // Fr/Sa/So zusätzlich 18:10 UTC (nach dem Abend-Abruf um 17:10). Vorher 6× am Tag mit GitHub-Reserve.
      if (h === 5 || (h === 18 && [5, 6, 0].includes(wd))) due.push("bilder.yml");
    }
    // Kevins Wunsch (19.12.): Prospekt-Wächter nur noch einmal pro Stunde (Takt :40), 4–21 UTC (Winter 5–22 Uhr),
    // damit der Heim-PC am Wochenende nicht dauernd arbeitet. Vorher Fr–So alle 5 min, sonst alle 15 min.
    // 20.12.: Neue Wochen-Prospekte kommen Fr–Mo (Aldi/Lidl/Rewe/Penny/Netto ab Sa/So, Kaufland Mo/Di) -> dann stündlich;
    // Di–Do kommt wenig Neues -> alle 3 Stunden (4, 7, 10, 13, 16, 19 UTC). Immer nur 4–21 UTC (Winter 5–22 Uhr).
    const pros = m >= 40 && m < 45 && h >= 4 && h <= 21 && ([5, 6, 0, 1].includes(wd) || h % 3 === 1);
    if (pros && !due.includes("angebote.yml")) due.push("prospekte.yml");         // Prospekt-Wächter
    ctx.waitUntil(Promise.all(due.map(f => fetch(`https://api.github.com/repos/Tiry38/sparradar/actions/workflows/${f}/dispatches`, {
      method: "POST",
      headers: { Authorization: "Bearer " + env.GH_TOKEN, Accept: "application/vnd.github+json", "User-Agent": "SparRadar-Taktgeber", "Content-Type": "application/json" },
      body: JSON.stringify({ ref: "main" }),
    }).then(async r => {
      console.log(f, r.status);
      if (r.ok && (f === "prospekte.yml" || f === "angebote.yml")) {  // Suche gestartet -> Zeit für die App merken
        const t = Date.now();
        await env.DB.prepare("INSERT INTO sync (id, data, created, at) VALUES ('__tick', '{}', ?, ?) ON CONFLICT(id) DO UPDATE SET at = excluded.at").bind(t, t).run();
      }
    }))));
  },
};
export default worker;
