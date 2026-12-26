/* Echte Velo-ID holen: setzt die gewählten Teile im Konfigurator von Velo de Ville und speichert sie dort,
   genau wie der Knopf „Velo ID speichern“. Nimmt nur Modell- und Teilenummern an, nie Angaben zum Kunden. */
const B = 'https://konfigurator.velo-de-ville.com/de-de';
const VON = /^https:\/\/(www\.)?velo-center\.de$/;
const letzte = new Map(); // einfache Bremse je Adresse, nur im Arbeitsspeicher

export async function holeId({ sku, produkt, wahl, teile, preis }, f = fetch) {
  const keks = {};
  const hol = async u => {
    const r = await f(B + u, { redirect: 'manual', signal: AbortSignal.timeout(20000), headers: { 'X-Requested-With': 'XMLHttpRequest', 'User-Agent': 'Mozilla/5.0 (velo-center.de)', Cookie: Object.entries(keks).map(e => e.join('=')).join('; ') } });
    for (const c of r.headers.getSetCookie()) { const [n, ...w] = c.split(';')[0].split('='); keks[n.trim()] = w.join('=') }
    if (r.status !== 200) throw Error('Hersteller antwortet mit ' + r.status);
    return r;
  };
  await (await hol(`/configure/${sku}.html`)).body?.cancel();
  for (const w of wahl) { const [q, a] = w.split('/'); await (await hol(`/bc/update/configuration/question/${q}/answer/${a}/product/${produkt}/`)).text() }
  /* Vor dem Speichern nachlesen: Stimmen Preis und jedes Teil? Sonst lieber keine ID als eine falsche */
  const glatt = s => s.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  const ue = (await (await hol(`/modal/configurationoverview/index/id/${sku}/`)).json()).html || '', da = [...ue.matchAll(/td-description[^>]*>([\s\S]*?)<\/td>/g)].map(m => glatt(m[1].replace(/<[^>]+>/g, ' ')));
  /* Ganzer Name, nicht nur enthalten: „Explora Moderate“ steckt auch in „Explora Moderate Wide“. Reifen kommen ohne den Teil ab dem Zollzeichen */
  const weg = teile.filter(n => !da.some(x => x === glatt(n) || x.startsWith(glatt(n) + '"')));
  if (weg.length) throw Error('Teil nicht übernommen: ' + weg.join(', '));
  const t = (await (await hol(`/modal/configurationsave/index/id/${sku}/`)).json()).html || '';
  const id = /V\d\d-ID-\d{6,10}/.exec(t), p = /class="price">\s*([\d.]+)(?:,\d+)?/.exec(t);
  if (!id || !p) throw Error('Keine ID erhalten');
  if (+p[1].replace(/\./g, '') !== preis) throw Error('Preis weicht ab: ' + p[1]);
  return { id: id[0] };
}

export function pruefe(d) {
  return d && /^027-[A-Z]{3}-[A-Z]{3}\d\d$/.test(d.sku) && Number.isInteger(d.produkt) && d.produkt > 0 && d.produkt < 1e6
    && Array.isArray(d.wahl) && d.wahl.length <= 40 && d.wahl.every(w => typeof w === 'string' && /^\d{5,8}\/\d{1,4}$/.test(w))
    && Number.isInteger(d.preis) && Array.isArray(d.teile) && d.teile.length <= 45 && d.teile.every(t => typeof t === 'string' && t.length < 90);
}

export default {
  async fetch(req, env, ctx) {
    const von = req.headers.get('Origin') || '', gut = VON.test(von);
    const kopf = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Vary: 'Origin', ...(gut ? { 'Access-Control-Allow-Origin': von, 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Max-Age': '86400' } : {}) };
    const aus = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: kopf });
    if (!gut) return aus({ fehler: 'nicht erlaubt' }, 403);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: kopf });
    if (req.method !== 'POST' || +(req.headers.get('Content-Length') || 0) > 5000) return aus({ fehler: 'ungültig' }, 400);
    let d; try { d = JSON.parse((await req.text()).slice(0, 5000)) } catch { return aus({ fehler: 'ungültig' }, 400) }
    if (!pruefe(d)) return aus({ fehler: 'ungültig' }, 400);
    /* Gleiches Rad, gleiche ID: spart dem Hersteller doppelte Einträge. Schlüssel aus ALLEN Angaben, sonst rutscht ein falscher Preis oder Teilename ungeprüft durch */
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([d.sku, d.produkt, d.wahl, d.teile, d.preis])));
    const merk = new Request('https://velo-id.intern/' + [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('')), lager = caches.default, da = await lager.match(merk);
    if (da) return aus(await da.json());
    /* Bei jeder Anfrage alles Ältere als 10 Minuten vergessen. Dazu eine Grenze für alle zusammen */
    const ip = req.headers.get('CF-Connecting-IP') || '', jetzt = Date.now(); let alle = 0;
    for (const [k, v] of letzte) { const n = v.filter(t => jetzt - t < 6e5); alle += n.length; if (n.length) letzte.set(k, n); else letzte.delete(k) }
    const L = letzte.get(ip) || [];
    if (L.length >= 12 || alle >= 150) return aus({ fehler: 'zu oft' }, 429);
    letzte.set(ip, [...L, jetzt]);
    try {
      const x = await holeId(d);
      ctx.waitUntil(lager.put(merk, new Response(JSON.stringify(x), { headers: { 'Cache-Control': 'max-age=86400' } })));
      return aus(x);
    } catch (e) { return aus({ fehler: String(e.message || e).slice(0, 120) }, 502) }
  }
};
