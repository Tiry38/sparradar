/* Besucherzahlen in der Cloud (Tiry 01.01.2027). Kein PC zählt mit.
   - alle 5 Minuten im Hintergrund (scheduled): fertige Stunden genau abzählen und behalten, danach fehlende Tage. Ist nichts zu tun, passiert nichts.
   - dazwischen alle 5 Minuten: „heute“ einmal ganz, liegt als /stand sofort bereit.
   - /heute: fertige Stunden + jetzt frisch gezählte laufende Stunde. /tage: alle abgeschlossenen Tage.
   Öffentlich ist nur die Adresse. Daten gibt es nur mit gültiger Admin-Anmeldung der Homepage, und auch dann nur Summen, nie Adressen einzelner Besucher.
   Der Cloudflare-Schlüssel (nur „Analytics lesen“) liegt im Speicher SPEICHER dieses Kontos. Er kommt einmal von cf_takt.js und wird nie ausgegeben.
   Cloudflare erlaubt kostenlos 50 Abfragen je Aufruf: deshalb in Schritten (hoechstens 47). */
import K from './cf_kern.js';
import zeichen from './zeichen.js';

const VON = /^https:\/\/(www\.)?velo-center\.de$/, PROJEKT = 'velo-center-web';
const DOK = `https://firestore.googleapis.com/v1/projects/${PROJEKT}/databases/(default)/documents/analyse/cf?mask.fieldPaths=ts`;
const geprueft = new Map(); // Anmeldung → gültig bis, nur im Arbeitsspeicher
let letzt = null; // fertiges Ergebnis, 15 s lang für weitere Zuschauer. Nur Daten, nie eine laufende Zählung: die gehört bei Cloudflare fest zu einem Aufruf

/* Anmeldung prüfen: Form und Ablauf hier, Echtheit und Rechte entscheidet Firebase (nur wer analyse/cf lesen darf, ist Admin) */
export async function darf(req, f = fetch) {
  const t = (req.headers.get('Authorization') || '').replace(/^Bearer /, '');
  if (!/^[\w-]{10,}\.[\w-]{20,}\.[\w-]{20,}$/.test(t) || t.length > 4000) return false;
  let p; try { p = JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch { return false; }
  if (p.aud !== PROJEKT || !(p.exp * 1000 > Date.now())) return false;
  if (geprueft.get(t) > Date.now()) return true;
  const r = await f(DOK, { headers: { authorization: 'Bearer ' + t }, signal: AbortSignal.timeout(8000) }); await r.body?.cancel?.();
  if (r.status !== 200) return false;
  if (geprueft.size > 50) geprueft.clear();
  geprueft.set(t, Math.min(Date.now() + 3e5, p.exp * 1000)); return true;
}
const schluessel = async env => { const s = await env.SPEICHER.get('schluessel', 'json'); if (!s) throw Object.assign(new Error('Schlüssel fehlt'), { code: 503 }); return s; };
export function zaehler(s) { const k = K.kern({ tok: s.token, zone: s.zone, zeichen, hoechstens: 46 }); k.ipFest('clientIp', 'netz'); return k; }
const ERSTER = '2026-12-20'; // davor lief die Homepage nicht über Cloudflare
const lies = (env, n) => env.SPEICHER.get(n, 'json'), merke = (env, n, d, t) => env.SPEICHER.put(n, JSON.stringify(d), t ? { expirationTtl: t * 86400 } : {});
async function weiter(env, t, nurFest) { const k = zaehler(await schluessel(env)), r = await k.schritt(t, await lies(env, 'st:' + t), nurFest); if (r.neu) await merke(env, 'st:' + t, r.st, 40); return r; }
async function heute(env) {
  const t = K.kern({}).tagVon(new Date()), r = await weiter(env, t, false);
  return r.tag ? { ts: Date.now(), f: K.FASSUNG, ip: 1, heute: { ...r.tag, k: t, bis: Date.now() - 30000 } } : { ts: Date.now(), rest: r.rest };
}
/* ein Schritt im Hintergrund: zuerst heute, sonst der jüngste fehlende Tag der letzten 29 (so lange hält Cloudflare die Daten) */
export async function hintergrund(env) {
  const k = K.kern({}), t = k.tagVon(new Date()), st = await lies(env, 'st:' + t), da = st && st.f === K.FASSUNG ? Object.keys(st.S).length : 0;
  const um = Math.floor((Date.now() - 18e5 - k.mitternacht(t)) / 36e5); if (da < um) { const r = await weiter(env, t, true); return 'heute, ' + r.rest + ' Stunden offen'; }
  const D = await lies(env, 'tage') || {};
  for (let i = 1; i <= 29; i++) { const q = k.plus(t, -i); if (q < ERSTER) break; if (D[q] && D[q].f === K.FASSUNG) continue; if (i === 1 && Date.now() < k.mitternacht(t).getTime() + 72e5) continue;
    const r = await weiter(env, q, true); if (r.tag) { const D2 = await lies(env, 'tage') || {}; D2[q] = r.tag; await merke(env, 'tage', D2); } return q + ', ' + (r.tag ? r.tag.vi + ' Besuche' : r.rest + ' Stunden offen'); }
  return 'alles gezählt';
}
export default {
  async fetch(req, env) {
    const von = req.headers.get('Origin') || '', gut = VON.test(von), u = new URL(req.url);
    const kopf = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Origin',
      ...(gut ? { 'Access-Control-Allow-Origin': von, 'Access-Control-Allow-Headers': 'Authorization', 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Max-Age': '86400' } : {}) };
    const aus = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: kopf });
    if (req.method === 'OPTIONS') return new Response(null, { status: gut ? 204 : 403, headers: kopf });
    try {
      if (!await darf(req)) return aus({ fehler: 'nicht angemeldet' }, 401);
      if (req.method === 'GET' && u.pathname === '/heute') {
        if (!letzt || letzt.rest || Date.now() - letzt.ts > 15000) letzt = await heute(env);
        return aus(letzt);
      }
      if (req.method === 'GET' && u.pathname === '/stand') return aus(await lies(env, 'heute') || {});
      if (req.method === 'GET' && u.pathname === '/tage') return aus({ D: await lies(env, 'tage') || {} });
      if (req.method === 'POST' && u.pathname === '/schluessel' && !von) { // nur von cf_takt.js, nie aus einem Browser
        const d = JSON.parse((await req.text()).slice(0, 1000));
        if (!/^[\w-]{20,200}$/.test(d.token) || !/^[0-9a-f]{32}$/.test(d.zone)) return aus({ fehler: 'Form' }, 400);
        const alt = await env.SPEICHER.get('schluessel', 'json'); if (alt && alt.token === d.token && alt.zone === d.zone) return aus({ ok: 'unverändert' });
        if (alt && alt.zone !== d.zone) return aus({ fehler: 'andere Zone' }, 403);
        const k = zaehler(d), b = new Date(); await k.gql('query($z: string) { viewer { zones(filter: { zoneTag: $z }) { x: httpRequestsAdaptiveGroups(limit: 1, filter: { datetime_geq: "' + new Date(b - 36e5).toISOString() + '", datetime_lt: "' + b.toISOString() + '" }) { count } } } }', { z: d.zone });
        await env.SPEICHER.put('schluessel', JSON.stringify({ token: d.token, zone: d.zone })); return aus({ ok: 'gespeichert' });
      }
      return aus({ fehler: 'unbekannt' }, 404);
    } catch (e) { console.log('Fehler: ' + K.kern({}).ohneAdresse(e.message || e).slice(0, 200)); return aus({ fehler: 'gerade nicht möglich' }, e.code === 503 ? 503 : 502); }
  },
  async scheduled(ev, env) { try { if (/^2/.test(ev.cron)) { const h = await heute(env); if (h.heute) await merke(env, 'heute', h); console.log(h.heute ? 'heute ' + h.heute.vi : 'heute, ' + h.rest + ' Stunden offen'); } else console.log(await hintergrund(env)); } catch (e) { console.log('Hintergrund: ' + K.kern({}).ohneAdresse(e.message || e).slice(0, 200)); } }
};
