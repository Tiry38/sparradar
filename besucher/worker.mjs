/* Besucherzahlen in der Cloud (Tiry 01.01.2027): zählt in dem Moment, in dem jemand im Admin die Analyse öffnet, ohne PC.
   Öffentlich ist nur die Adresse. Daten gibt es nur mit gültiger Admin-Anmeldung der Homepage, und auch dann nur Summen, nie Adressen einzelner Besucher.
   Der Cloudflare-Schlüssel (nur „Analytics lesen“) liegt im Speicher SPEICHER dieses Kontos. Er kommt vom PC-Lauf (cf_takt.js) und wird nie ausgegeben. */
import K from './cf_kern.js';
import zeichen from './zeichen.js';

const VON = /^https:\/\/(www\.)?velo-center\.de$/, PROJEKT = 'velo-center-web';
const DOK = `https://firestore.googleapis.com/v1/projects/${PROJEKT}/databases/(default)/documents/analyse/cf?mask.fieldPaths=ts`;
const geprueft = new Map(); // Anmeldung → gültig bis, nur im Arbeitsspeicher
let lauf = null; // mehrere Zuschauer gleichzeitig teilen sich eine Zählung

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
export function zaehler(s) { const k = K.kern({ tok: s.token, zone: s.zone, zeichen, pause: 0, zugleich: true, hoechstens: 42 }); k.ipFest('clientIp', 'netz'); return k; }
async function heute(env) {
  const k = zaehler(await schluessel(env)), t = k.tagVon(new Date());
  const d = await k.tagHolen(t, true); if (d.pv === undefined || (!d.ei && k.stand().ip)) throw new Error('unvollständig');
  return { ts: Date.now(), f: K.FASSUNG, ip: 1, heute: { ...d, k: t, bis: Date.now() } };
}
async function tag(env, t) {
  const da = await env.SPEICHER.get('tag:' + t, 'json'); if (da && da.f === K.FASSUNG) return da;
  const k = zaehler(await schluessel(env)), h = k.tagVon(new Date()); if (t >= h || t < k.plus(h, -29)) return null;
  const d = await k.tagHolen(t, false); if (!d.teil && d.pv) await env.SPEICHER.put('tag:' + t, JSON.stringify(d), { expirationTtl: 120 * 86400 });
  return d;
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
        if (!lauf || Date.now() - lauf.t > 15000) { const l = lauf = { t: Date.now(), p: heute(env) }; l.p.catch(() => { if (lauf === l) lauf = null; }); }
        return aus(await lauf.p);
      }
      const m = req.method === 'GET' && u.pathname.match(/^\/tag\/(20\d\d-\d\d-\d\d)$/);
      if (m) { const d = await tag(env, m[1]); return d ? aus(d) : aus({ fehler: 'kein Tag' }, 404); }
      if (req.method === 'POST' && u.pathname === '/schluessel' && !von) { // nur vom PC-Lauf, nie aus einem Browser
        const d = JSON.parse((await req.text()).slice(0, 1000));
        if (!/^[\w-]{20,200}$/.test(d.token) || !/^[0-9a-f]{32}$/.test(d.zone)) return aus({ fehler: 'Form' }, 400);
        const alt = await env.SPEICHER.get('schluessel', 'json'); if (alt && alt.token === d.token && alt.zone === d.zone) return aus({ ok: 'unverändert' });
        if (alt && alt.zone !== d.zone) return aus({ fehler: 'andere Zone' }, 403);
        const k = zaehler(d), b = new Date(); await k.gql('query($z: string) { viewer { zones(filter: { zoneTag: $z }) { x: httpRequestsAdaptiveGroups(limit: 1, filter: { datetime_geq: "' + new Date(b - 36e5).toISOString() + '", datetime_lt: "' + b.toISOString() + '" }) { count } } } }', { z: d.zone });
        await env.SPEICHER.put('schluessel', JSON.stringify({ token: d.token, zone: d.zone })); return aus({ ok: 'gespeichert' });
      }
      return aus({ fehler: 'unbekannt' }, 404);
    } catch (e) { console.log('Fehler: ' + K.kern({}).ohneAdresse(e.message || e).slice(0, 200)); return aus({ fehler: 'gerade nicht möglich' }, e.code || 502); }
  },
  /* jede Nacht den abgeschlossenen Tag sichern, damit nichts verloren geht, auch wenn wochenlang niemand hineinschaut */
  async scheduled(ev, env) { const k = K.kern({}), h = k.tagVon(new Date()); for (const n of [1, 2]) try { await tag(env, k.plus(h, -n)); } catch (e) { console.log('Nacht: ' + k.ohneAdresse(e.message || e).slice(0, 200)); } }
};
