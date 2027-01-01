/* Zählkern der Besucherzahlen (Tiry 01.01.2027: „nicht abhängig von meinem PC“). Dasselbe Programm läuft
   - in der Cloud: Worker „besucher“ (tools/besucher/worker.mjs), zählt in dem Moment, in dem jemand die Analyse öffnet,
   - als Reserve auf dem PC: cf_abruf.js.
   Zählregeln nur hier ändern, FASSUNG hochzählen und beide neu ausliefern. Nichts hier gibt Adressen einzelner Besucher weiter.
   kern({ tok, zone, zeichen, sag, pause, zugleich, hoechstens }) → { tagHolen, eigenPruefen, … } */
'use strict';
const FASSUNG = 7; // hochzählen, wenn sich der Filter ändert: gespeicherte Tage werden dann einmal neu gezählt
const sleep = ms => ms ? new Promise(r => setTimeout(r, ms)) : Promise.resolve();
module.exports = { FASSUNG, kern(O) {
const TOK = O.tok, ZONE = O.zone, PAUSE = O.pause || 0, sag = O.sag || (() => {});
let FRAGEN = 0;
/* ---------- Zeit: Tage nach deutscher Uhr ---------- */
const FORM = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
const teile = (d) => Object.fromEntries(FORM
  .formatToParts(d).filter(p => p.type !== 'literal').map(p => [p.type, p.value]));
const UHR = new Map(), uhr = d => { const q = Math.floor(d / 36e5); let x = UHR.get(q); if (!x) { const p = teile(new Date(q * 36e5)); UHR.set(q, x = [p.year + '-' + p.month + '-' + p.day, +p.hour]); } return x; }; // je Stunde nur einmal umrechnen
const tagVon = d => uhr(d)[0], stundeVon = d => uhr(d)[1];
const plus = (k, n) => { const x = new Date(k + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
/* Beginn eines Kalendertags in Berlin als UTC-Zeitpunkt (Sommer-/Winterzeit richtig) */
function mitternacht(k) { for (const off of [-1, -2, 0, -3]) { const t = new Date(Date.parse(k + 'T00:00:00Z') + off * 36e5); if (tagVon(t) === k && stundeVon(t) === 0) return t; } return new Date(k + 'T00:00:00Z'); }

/* ---------- Cloudflare GraphQL ---------- */
async function gql(query, variables) {
  if (++FRAGEN > (O.hoechstens || 1e9)) throw Object.assign(new Error('zu viele Abfragen'), { hart: 1 });
  const r = await fetch('https://api.cloudflare.com/client/v4/graphql', { method: 'POST',
    headers: { authorization: 'Bearer ' + TOK, 'content-type': 'application/json' }, body: JSON.stringify({ query, variables }) });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch (_) { throw new Error('Cloudflare antwortet ' + r.status + ': ' + ohneAdresse(t).slice(0, 200)); }
  if (r.status === 401 || r.status === 403) throw Object.assign(new Error('Cloudflare lehnt den API-Token ab (' + r.status + '). Token braucht „Zone → Analytics → Read“ für velo-center.de.'), { hart: 1 });
  if (j.errors && j.errors.length) throw new Error(ohneAdresse(j.errors.map(e => e.message).join(' | ')).slice(0, 400)); // Protokoll ist öffentlich: nie Adressen
  return j.data;
}
const BOTS = ['bot', 'Bot', 'BOT', 'crawl', 'Crawl', 'spider', 'Spider', 'slurp', 'Slurp', 'HeadlessChrome', 'Lighthouse', 'python', 'Python', 'curl', 'wget', 'Wget', 'Go-http', 'Java/', 'axios', 'node-fetch', 'facebookexternalhit', 'Preview', 'monitor', 'Monitor', 'scan', 'Scan', 'GPT', 'Claude', 'Perplexity', 'compatible', 'velo-center-wache', 'n8n', 'node'];
let MIT_UA = true; // falls Cloudflare den User-Agent-Filter ablehnt, ohne ihn weiter
/* Echte Besucher (Tiry 22.12.2026): am 21./22.12. waren rund 9 von 10 „Besuchen“ Programme – der eigene Wächter, Skripte, n8n, Kopierer aus USA/Japan/Kanada.
   Deshalb zählen nur Browser, die sich wie Browser verhalten: HTTP/2 oder HTTP/3 (jeder heutige Browser; Skripte nutzen meist HTTP/1.1),
   Kennung „Mozilla/5.0 (…“, aus Deutschland und den Nachbarländern. Der eigene Admin zählt nicht mit. */
/* Eigene Geräte (Tiry 27.12.2026): Handys und PCs von Tiry, Familie und Laden zählen nicht mit. Keine feste IP-Liste, denn die Anschlüsse wechseln ständig:
   Eigene Geräte rufen /eigen.webp auf (nur dort, wo einmal der Admin offen war – dort meldet sich /eigen-sw.js an –, dazu dieser PC bei jedem Lauf). Kundengeräte tun das nie.
   Wer die Datei an einem Tag geholt hat, dessen Anschluss fällt für diesen Tag aus allen Zahlen. Die Anschlüsse bleiben nur im Speicher dieses Laufs:
   nie ausgeben (das Protokoll ist öffentlich!), nie speichern. Gespeichert wird nur, wie viele es waren und wie viele Besuche wegfielen. */
const EIGENDATEI = '/eigen.webp';
const EIGENAB = '2026-12-27'; // davor gab es die Meldung nicht: diese Tage enthalten eigene Besuche
let ROBOTER = []; // Bedingungen des gerade gezählten Tags, siehe roboterSetzen
let EIGENSTOER = false, EIGEN = [], IPFELD = null, IPART = ''; // EIGEN: Bedingungen des gerade gezählten Tags · IPART: 'netz' (IPv6 ganzes Heimnetz) oder 'genau'
const und = () => { const A = (MIT_UA ? BOTS.map(s => ({ userAgent_notlike: '%' + s + '%' })) : []).concat(EIGEN, ROBOTER); return A.length ? { AND: A } : {}; };
const LAENDER = ['DE', 'FR', 'CH', 'AT', 'LU', 'BE', 'NL'];
const ECHT = { clientRequestHTTPProtocol_in: ['HTTP/2', 'HTTP/3'], clientCountryName_in: LAENDER, userAgent_like: 'Mozilla/5.0 (%', userAgent_notlike: '%Mac OS X 10.15; rv:148.0%' };
const filter = (a, b, ohneAdmin = true) => Object.assign({ datetime_geq: a.toISOString(), datetime_lt: b.toISOString(), requestSource: 'eyeball',
  clientRequestHTTPMethodName: 'GET', edgeResponseContentTypeName: 'html', edgeResponseStatus_in: [200, 304] }, ECHT, ohneAdmin ? { clientRequestPath_notlike: '/admin%' } : {},
  und());
/* Ausführlicher (Tiry 27.12.2026): Jeder Bereich der Homepage lädt eigene Bilder, sobald ihn jemand öffnet – diese Abrufe laufen ohnehin über den Server.
   Je Bereich bzw. Konfigurator-Schritt steht hier eine Datei, die nur dort geladen wird (gemessen am 27.12.2026 auf PC und Handy, ohne Scrollen, auch nicht durch das Menü).
   Kein Zähl-Skript, kein Zähl-Bild. live_bauen.py bricht ab, wenn eine dieser Dateien fehlt. Der Browser merkt sich Bilder ein paar Stunden: Die Zahlen sind Mindestwerte. */
const ZEICHEN = O.zeichen;
const datei = (a, b, f) => Object.assign(roh(a, b), { edgeResponseStatus_in: [200, 304] }, ECHT, f, und());
/* Einzelne Auswertungen – jede für sich, damit ein vom Tarif abgelehntes Feld nicht alles kippt */
const TEILE = {
  /* Besuche, Stunden, Seiten, Länder, Geräte, Browser, eigene Links und Kontakt-Klicks kommen NICHT von hier, sondern alle aus einer Abfrage (grundHolen) */
  /* Neu 21.12.2026 – alles nur Abrufe auf dem eigenen Server, nichts auf den Geräten der Besucher: */
  // Rad-Detailansichten: die Großansicht lädt das Rad-Bild in Originalgröße (Liste/Karten nur -400/-640/-960)
  ra: ['count dimensions { clientRequestPath }', 'orderBy: [count_DESC]', 400, (a, b) => Object.assign(roh(a, b), ECHT, { clientRequestPath_like: '/img/bestand/%' }, und())],
  // Wer liest die Seite: Google, Bing, ChatGPT, Claude, Perplexity …
  ki: ['count dimensions { userAgent }', 'orderBy: [count_DESC]', 200, (a, b) => Object.assign(roh(a, b, true), { edgeResponseContentTypeName: 'html', OR: KIBOTS.map(([, m]) => ({ userAgent_like: '%' + m + '%' })) })],
  // Nicht gefundene Adressen (kaputte Links)
  e: ['count dimensions { clientRequestPath }', 'orderBy: [count_DESC]', 30, (a, b) => Object.assign(roh(a, b), { edgeResponseStatus: 404 }, EIGEN.length || ROBOTER.length ? { AND: EIGEN.concat(ROBOTER) } : {})],
  /* Neu 27.12.2026 */
  z: ['count dimensions { clientRequestPath }', 'orderBy: [count_DESC]', 60, (a, b) => datei(a, b, { clientRequestPath_in: Object.values(ZEICHEN).map(x => x.d) })],
  // Konfigurator: Lackbild = Modell und Farbe (Vorgabe beim Öffnen ist immer Farbe 01)
  vl: ['count dimensions { clientRequestPath }', 'orderBy: [count_DESC]', 300, (a, b) => datei(a, b, { clientRequestPath_like: '/vk/l/2%' })]
};
const EXTRA = new Set(['z', 'vl']); // fällt eine davon aus, bleiben die Grundzahlen trotzdem aktuell
const roh = (a, b, alle) => Object.assign({ datetime_geq: a.toISOString(), datetime_lt: b.toISOString(), clientRequestHTTPMethodName: 'GET' }, alle ? {} : { requestSource: 'eyeball', edgeResponseStatus_in: [200, 304, 404] });
const KIBOTS = [['Google', 'Googlebot'], ['Google (KI)', 'Google-Extended'], ['Bing / Copilot', 'bingbot'], ['ChatGPT', 'GPTBot'], ['ChatGPT', 'OAI-SearchBot'], ['ChatGPT', 'ChatGPT-User'],
  ['Claude', 'ClaudeBot'], ['Claude', 'Claude-User'], ['Claude', 'Claude-SearchBot'], ['Perplexity', 'PerplexityBot'], ['Perplexity', 'Perplexity-User'], ['Apple (Siri)', 'Applebot'],
  ['DuckDuckGo', 'DuckDuckBot'], ['Meta (KI)', 'meta-externalagent'], ['Amazon (Alexa)', 'Amazonbot'], ['Gemini', 'Gemini'], ['Mistral', 'MistralAI'], ['You.com', 'YouBot']];
const ABGELEHNT = new Set(), AUSFALL = new Set(); // AUSFALL: nur diesmal gestört → der Tag bleibt „teil“ und wird beim nächsten Lauf nachgeholt
/* GraphQL-Literal (Filter direkt in der Abfrage – kein Typname nötig) */
const lit = v => Array.isArray(v) ? '[' + v.map(lit).join(', ') + ']' : v && typeof v === 'object' ? '{ ' + Object.entries(v).map(([k, x]) => k + ': ' + lit(x)).join(', ') + ' }' : JSON.stringify(v);
async function teil(name, a, b) {
  if (ABGELEHNT.has(name)) return null;
  const [felder, sort, n, fx] = TEILE[name];
  const q = () => 'query($z: string) { viewer { zones(filter: { zoneTag: $z }) { x: httpRequestsAdaptiveGroups(limit: ' + (n || 1) + ', filter: ' + lit((fx || filter)(a, b)) + ' ' + sort + ') { ' + felder + ' } } } }';
  for (let v = 0; v < 3; v++) {
    try { const gr = (felder.match(/^count dimensions \{ (clientRequestPath) \}$/) || [])[1]; if (gr && name !== 'e') return await zeilen((x, y) => (fx || filter)(x, y), 'count', gr, a, b, n); /* Bereiche, Räder, Konfigurator: ebenfalls genau zählen statt hochrechnen */
      const d = await gql(q(), { z: ZONE }); const z = d && d.viewer && d.viewer.zones && d.viewer.zones[0]; if (!z) throw Object.assign(new Error('Zone ' + ZONE + ' nicht gefunden – CF_ZONE_ID prüfen und ob der Token für diese Zone gilt.'), { hart: 1 }); return z.x || []; }
    catch (e) {
      if (e.hart) throw e;
      const m = e.message || '';
      if (MIT_UA && /userAgent|\bAND\b/.test(m) && !/clientIp/i.test(m)) { MIT_UA = false; sag('Hinweis: User-Agent-Filter abgelehnt – Bots werden nur über „eyeball“ ausgefiltert.'); continue; }
      if (/unknown field|cannot query field|not allowed|does not have access|quota|limit.*exceed|not authorized for/i.test(m) && !/rate/i.test(m)) { ABGELEHNT.add(name); sag('Hinweis: „' + name + '“ liefert der Tarif nicht (' + m.slice(0, 120) + ') – übersprungen.'); return null; }
      if (v === 2) { if (!EXTRA.has(name)) throw e; ABGELEHNT.add(name); AUSFALL.add(name); sag('Hinweis: „' + name + '“ nicht geholt (' + m.slice(0, 160) + ').'); return null; } await sleep(1500 * (v + 1));
    }
  }
}
const karte = (L, key, wert) => { const o = {}; (L || []).forEach(x => { const k = String((x.dimensions || {})[key] || '').trim() || '–'; o[k] = (o[k] || 0) + wert(x); }); return o; };
const pfad = p => { p = String(p || '/').split('?')[0].replace(/\/index\.html?$/, '/'); if (!/\.[a-z0-9]{2,5}$/i.test(p) && !p.endsWith('/')) p += '/'; return p.slice(0, 120); };
/* nur Bilder in Originalgröße = Großansicht eines Rads; Schlüssel = Dateiname ohne Endung */
const rad = L => { const o = {}; (L || []).forEach(x => { const m = String(x.dimensions.clientRequestPath || '').match(/^\/img\/bestand\/([^/]+)\.webp$/); if (m && !/-(400|640|960)$/.test(m[1])) o[m[1]] = (o[m[1]] || 0) + x.count; }); return kappen(o, 80); };
const bots = L => { const o = {}; (L || []).forEach(x => { const ua = String(x.dimensions.userAgent || ''); const t = KIBOTS.find(([, m]) => ua.toLowerCase().includes(m.toLowerCase())); if (t) o[t[0]] = (o[t[0]] || 0) + x.count; }); return o; };
/* Tiry 21.12.2026: nur echte alte Seiten-Links – Lückensucher und Datei-Fehlgriffe von Robotern weglassen */
const echtLink = p => { p = String(p || '').toLowerCase(); return !/^\/(cdn-cgi|\.well-known)\//.test(p) && !/\/\.|wp-|wordpress|xmlrpc|actuator|phpmyadmin|cgi-bin|vendor\/|\/admin|\/api\/|config|backup|\.(php|asp|aspx|jsp|sql|env|zip|gz|tar|bak|ya?ml|json|xml|txt|log|ini|js|css|map|webp|png|jpe?g|gif|svg|ico|mp4|webm|woff2?|pdf)$/.test(p); };
const kappen = (o, n) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n));

/* IPv6: jedes Gerät hat eigene, wechselnde Adressen, das Heimnetz (erste vier Blöcke) bleibt gleich. Kurzform „::“ in diesen Blöcken: beide Schreibweisen */
const netze = ip => { if (!ip.includes(':')) return []; const [l, re] = ip.toLowerCase().split('::'), L = l ? l.split(':') : []; if (re === undefined || L.length >= 4) return L.length >= 4 ? [L.slice(0, 4).join(':') + ':'] : [];
  if (L.length < 2) return []; const R = re ? re.split(':') : [], v = [...L, ...new Array(Math.max(0, 8 - L.length - R.length)).fill('0'), ...R]; const voll = v.slice(0, 4).join(':') + ':'; return v.slice(L.length, 4).every(x => x === '0') ? [voll, L.join(':') + '::'] : [voll]; };
const ohneIp = ips => { const N = new Set(), G = new Set(); ips.forEach(ip => { const n = IPART === 'netz' ? netze(ip) : []; if (n.length) n.forEach(x => N.add(x)); else G.add(ip); });
  return { aus: [...[...N].map(n => ({ [IPFELD + '_notlike']: n + '%' })), ...[...G].map(g => ({ [IPFELD + '_neq']: g }))], nur: [...[...N].map(n => ({ [IPFELD + '_like']: n + '%' })), ...[...G].map(g => ({ [IPFELD]: g }))] }; };
const abfrage = async (f, felder, n) => { const d = await gql('query($z: string) { viewer { zones(filter: { zoneTag: $z }) { x: httpRequestsAdaptiveGroups(limit: ' + n + ', filter: ' + lit(f) + ') { ' + felder + ' } } } }', { z: ZONE }); return d.viewer.zones[0].x || []; };
const ohneAdresse = m => String(m).replace(/[0-9a-f]*:[0-9a-f:]{3,}|\d+\.\d+\.\d+\.\d+/gi, '…');
/* Was erlaubt der Tarif? Mit Übungs-Adressen prüfen, dann ist jede spätere Abfrage sicher. */
const ABLEHNUNG = /unknown (field|arg|argument|input)|cannot query|not have access|not authorized for|not allowed|not defined|undefined field|no such/i;
async function eigenPruefen() {
  const b = new Date(), a = new Date(b - 36e5);
  for (const feld of ['clientIp', 'clientIP']) for (const art of ['netz', 'genau']) for (let v = 0; v < 4; v++) {
    IPFELD = feld; IPART = art;
    try { EIGEN = ohneIp(['192.0.2.1', '2001:db8:1:2:3:4:5:6']).aus; await abfrage(filter(a, b), 'count', 1); await abfrage({ datetime_geq: a.toISOString(), datetime_lt: b.toISOString(), clientRequestPath: EIGENDATEI }, 'count dimensions { ' + feld + ' }', 1); EIGEN = []; sag('Eigene Geräte: Tarif erlaubt den Filter (' + feld + ', ' + art + ').'); return; }
    catch (e) { EIGEN = []; const nein = ABLEHNUNG.test(e.message || ''); sag('Eigene Geräte: ' + feld + '/' + art + (nein ? ' abgelehnt – ' : ' gestört – ') + ohneAdresse(e.message).slice(0, 160)); if (nein) break;
      // nur gestört, nicht abgelehnt: nichts Schlechteres nehmen, abgeschlossene Tage bleiben „teil“ und werden nachgeholt
      if (v === 3) { IPFELD = null; EIGENSTOER = true; return; } await sleep(2000 * (v + 1)); }
  }
  EIGEN = []; IPFELD = null;
}
/* Eigene Anschlüsse des Tags holen → { n: Anschlüsse, vi: weggelassene Besuche }; null = nicht ermittelbar */
async function eigenSetzen(k, a, b) {
  EIGEN = []; if (!IPFELD || k < EIGENAB) return null;
  for (let v = 0; v < 3; v++) try {
    const L = await abfrage({ datetime_geq: a.toISOString(), datetime_lt: b.toISOString(), clientRequestPath: EIGENDATEI }, 'count dimensions { ' + IPFELD + ' }', 60);
    const ips = [...new Set(L.map(x => String(x.dimensions[IPFELD] || '')).filter(x => /^[0-9a-f.:]+$/i.test(x)))]; if (!ips.length) return { n: 0, vi: 0 };
    const o = ohneIp(ips), m = await zeilen((x, y) => Object.assign(filter(x, y), { OR: o.nur }), 'count sum { visits }', 'datetimeHour', a, b, 100);
    EIGEN = o.aus; return { n: o.aus.length, vi: m.reduce((q, x) => q + ((x.sum || {}).visits || 0), 0) };
  } catch (e) { EIGEN = []; if (v === 2) { sag('Eigene Geräte diesmal nicht ermittelt: ' + ohneAdresse(e.message)); return null; } await sleep(1500 * (v + 1)); }
}
/* Getarnte Roboter (Tiry 29.12.2026): An dem Tag holte ein Programm aus Belgien rund 300 Seiten mit der Kennung eines normalen Chrome – die Anzeige sprang von 23 auf 321.
   Am Verhalten erkennbar: Ein Browser lädt zu einer Seite Dutzende Bilder, Schriften und Skripte, ein Abholprogramm nur die Seite.
   Verglichen wird je Stunde, Land und Browser-Kennung, also ohne Adressen einzelner Besucher. Auffällige Gruppen fallen genau für diese Stunde aus allen Zahlen.
   Rückgabe { n: Gruppen, vi: weggelassene Besuche }; null = diesmal nicht ermittelbar (Tag bleibt „teil“) */
const istRoboter = (seiten, dateien) => (seiten >= 4 && !dateien) || (seiten >= 8 && dateien < 2 * seiten);
/* EINE Datenquelle für alle Besuchszahlen (Tiry 01.01.2027: „links 70, die Stunden ergeben zusammen nur 42“).
   Vorher fragte das Programm Gesamtzahl, Stunden, Länder und Geräte einzeln ab. Cloudflare beantwortet jede Frage aus einer eigenen, wechselnden Stichprobe und rechnet hoch
   (developers.cloudflare.com/analytics/faq/graphql-api-inconsistent-results), deshalb passten die Zahlen nicht zusammen. Jetzt: eine Abfrage mit allen Merkmalen, alles Weitere wird daraus gerechnet.
   sampleInterval 1 = wirklich jeder Aufruf gezählt. Ist er größer oder die Antwort voll, wird der Zeitraum geteilt, bis genau gezählt wird (kleinstes Stück 15 Minuten). */
let GESCHAETZT = false, TEILUNG = 0;
async function zeilen(f, felder, dims, a, b, n) {
  const L = await abfrage(f(a, b), felder + ' avg { sampleInterval } dimensions { ' + dims + ' }', n);
  const hoch = L.some(x => ((x.avg || {}).sampleInterval || 1) > 1), voll = L.length >= n;
  if (!hoch && !voll) return L;
  if (b - a <= 9e5 || FRAGEN > (O.hoechstens || 1e9) - 14) { GESCHAETZT = true; return L; } // in der Cloud sind höchstens 50 Abfragen je Aufruf erlaubt: dann lieber als „hochgerechnet“ kennzeichnen als gar nichts zeigen
  TEILUNG++; const m = new Date(a.getTime() + Math.max(9e5, Math.round((b - a) / 2 / 9e5) * 9e5)); await sleep(PAUSE);
  const x = await zeilen(f, felder, dims, a, m, n); await sleep(PAUSE); return x.concat(await zeilen(f, felder, dims, m, b, n));
}
const nochmal = async fn => { for (let v = 0; ; v++) try { return await fn(); } catch (e) { if (e.hart || v === 2) throw e; await sleep(1500 * (v + 1)); } };
/* Seiten, deren Skript bei JEDEM Aufruf google.json frisch holt (cache: no-store). Kommt dazu weder die Datei noch irgendein Bild oder Skript, war es kein Browser. */
const HAUPT = /^\/(service|hersteller|lager|isy-experte|isy-treffen|e-dreiraeder|kontakt|impressum|datenschutz)?\/?$/;
async function grundHolen(a, b) {
  GESCHAETZT = false; TEILUNG = 0; ROBOTER = [];
  const gr = ['datetimeHour', 'clientCountryName', 'userAgent'], key = x => gr.map(q => x.dimensions[q]).join('|');
  const nach = async f => { if (!O.zugleich) await sleep(PAUSE); return f(); };
  const pM = nochmal(() => zeilen((x, y) => filter(x, y, false), 'count sum { visits }', gr.join(' ') + ' clientRequestPath clientDeviceType userAgentBrowser userAgentOS', a, b, 5000)); if (!O.zugleich) await pM;
  const datF = (x, y) => Object.assign(roh(x, y), { edgeResponseStatus_in: [200, 304] }, ECHT, { edgeResponseContentTypeName_neq: 'html' }, und());
  const pF = nach(() => nochmal(() => zeilen((x, y) => Object.assign(datF(x, y), { AND: (und().AND || []).concat(['txt', 'xml', 'json'].map(e => ({ clientRequestPath_notlike: '%.' + e }))) }), 'count', gr.join(' '), a, b, 5000))); if (!O.zugleich) await pF;
  const pG = nach(() => nochmal(() => zeilen((x, y) => Object.assign(roh(x, y), ECHT, { clientRequestPath: '/google.json' }, und()), 'count', gr.join(' '), a, b, 5000)));
  const [M, F, G] = await Promise.all([pM, pF, pG]);
  const f = {}, g = {}, S = {}; F.forEach(x => f[key(x)] = (f[key(x)] || 0) + x.count); G.forEach(x => g[key(x)] = (g[key(x)] || 0) + x.count);
  M.forEach(x => { const q = S[key(x)] = S[key(x)] || { n: 0, haupt: 0, vi: 0, d: x.dimensions }; q.n += x.count; q.vi += (x.sum || {}).visits || 0; if (HAUPT.test(x.dimensions.clientRequestPath)) q.haupt += x.count; });
  const rob = Object.entries(S).filter(([k, q]) => istRoboter(q.n, f[k] || 0) || (q.haupt && !g[k] && !f[k])), weg = new Set(rob.map(([k]) => k));
  // dieselben Gruppen auch aus Bereichen, Rädern und Konfigurator nehmen; die 40 größten genügen, die übrigen laden ohnehin keine Bilder
  ROBOTER = rob.sort((x, y) => y[1].n - x[1].n).slice(0, 40).map(([, q]) => { const t = Date.parse(q.d.datetimeHour); return { OR: [{ clientCountryName_neq: q.d.clientCountryName }, { userAgent_neq: q.d.userAgent }, { datetime_lt: new Date(t).toISOString() }, { datetime_geq: new Date(t + 36e5).toISOString() }] }; });
  const gross = rob.filter(([, q]) => q.n >= 4), klein = rob.filter(([, q]) => q.n < 4);
  gross.forEach(([k, q]) => sag('Roboter erkannt: ' + tagVon(new Date(q.d.datetimeHour)) + ' ' + stundeVon(new Date(q.d.datetimeHour)) + ' Uhr · ' + q.d.clientCountryName + ' · ' + q.n + ' Seiten, ' + (f[k] || 0) + ' Dateien'));
  if (klein.length) sag('Einzelne Abrufe ohne Browser (kein Skript, kein Bild): ' + klein.reduce((x, [, q]) => x + q.vi, 0) + ' Besuche');
  return { M: M.filter(x => !weg.has(key(x))), ro: { n: rob.length, vi: rob.reduce((x, [, q]) => x + q.vi, 0) }, geschaetzt: GESCHAETZT, teilung: TEILUNG };
}
/* Alle Besuchszahlen aus denselben Zeilen: Stunden, Seiten, Geräte, Länder ergeben deshalb immer genau die Gesamtzahl */
function grundRechnen(k, M) {
  const h = new Array(24).fill(0), hv = new Array(24).fill(0), hm = new Array(24).fill(0), kh = new Array(24).fill(0), o = { p: {}, pe: {}, l: {}, g: {}, b: {}, o: {}, gk: {}, vo: {} };
  const plus1 = (q, x, n) => { if (n) q[x] = (q[x] || 0) + n; }; let pv = 0, vi = 0;
  M.forEach(x => { const d = x.dimensions, t = new Date(d.datetimeHour), st = stundeVon(t), weg = String(d.clientRequestPath || '/'), v = (x.sum || {}).visits || 0, n = x.count; if (tagVon(t) !== k) return;
    const go = weg.match(/^\/(go|von)\/([a-z0-9-]+)/); if (go) { plus1(go[1] === 'go' ? o.gk : o.vo, go[2], n); if (go[1] === 'go' && !/^(instagram|facebook|tiktok|wa-teilen)$/.test(go[2])) kh[st] += n; }
    if (/^\/admin/.test(weg)) return;
    pv += n; vi += v; h[st] += n; hv[st] += v; if (d.clientDeviceType === 'mobile') hm[st] += n;
    plus1(o.p, pfad(weg), n); plus1(o.pe, pfad(weg), v); plus1(o.l, d.clientCountryName || '–', v); plus1(o.g, d.clientDeviceType || '–', v); plus1(o.b, d.userAgentBrowser || '–', v); plus1(o.o, d.userAgentOS || '–', v); });
  const rest = (q, n) => { const E = Object.entries(q).sort((x, y) => y[1] - x[1]), r = E.slice(n).reduce((x, y) => x + y[1], 0); return Object.fromEntries(E.slice(0, n).concat(r ? [['andere', r]] : [])); };
  const R = { pv, vi, h, hv, hm, kh, p: kappen(o.p, 40), pe: rest(o.pe, 40), l: rest(o.l, 20), g: o.g, b: rest(o.b, 10), o: rest(o.o, 10), gk: o.gk, vo: o.vo };
  const su = q => Object.values(q).reduce((x, y) => x + y, 0), falsch = ['hv', 'pe', 'l', 'g', 'b', 'o'].filter(q => su(R[q]) !== vi);
  if (falsch.length) throw new Error('Summenprobe falsch (' + falsch.join(', ') + ')'); // nie eine Anzeige speichern, die sich selbst widerspricht
  return R;
}
async function tagHolen(k, bisJetzt) {
  const a = mitternacht(k), b = bisJetzt ? new Date(Math.min(Date.now(), mitternacht(plus(k, 1)).getTime())) : mitternacht(plus(k, 1));
  const R = {}, ei = await eigenSetzen(k, a, b), stoer = k >= EIGENAB && !ei && (IPFELD || EIGENSTOER);
  const grund = await grundHolen(a, b), G = grundRechnen(k, grund.M);
  if (O.zugleich) await Promise.all(Object.keys(TEILE).map(async name => { R[name] = await teil(name, a, b); }));
  else for (const name of Object.keys(TEILE)) { R[name] = await teil(name, a, b); await sleep(PAUSE); /* Cloudflare erlaubt ~300 Abfragen / 5 Min. */ }
  /* nur Schlüssel mit Werten, damit das Dokument klein bleibt */
  const zz = {}; (R.z || []).forEach(x => { const e = Object.entries(ZEICHEN).find(([, q]) => q.d === x.dimensions.clientRequestPath); if (e && k >= e[1].ab) zz[e[0]] = (zz[e[0]] || 0) + x.count; });
  const vm = {}, vc = {}; (R.vl || []).forEach(x => { const m = String(x.dimensions.clientRequestPath).match(/^\/vk\/l\/(\d{3})-(\d+)-(\d{2})\.webp$/); if (!m) return; if (m[3] !== '01') vc[m[3]] = (vc[m[3]] || 0) + x.count; else if (/^(153|51)$/.test(m[2])) vm[m[1]] = (vm[m[1]] || 0) + x.count; /* nur die Rahmenform beim Öffnen, sonst zählt ein Wechsel der Form doppelt */ });
  sag('Summenprobe ' + k + ': ' + G.vi + ' Besuche = Stunden = Seiten = Länder = Geräte' + (grund.geschaetzt ? ' · teilweise hochgerechnet' : ' · voll gezählt') + (grund.teilung ? ' (Zeitraum ' + grund.teilung + '-mal geteilt)' : '') + ' · ohne Browser weggelassen ' + grund.ro.vi);
  return { f: FASSUNG, ...(ei ? { ei } : {}), ro: grund.ro, ...(grund.geschaetzt ? { sch: 1 } : {}), ...(!bisJetzt && (AUSFALL.size || stoer) ? { teil: 1 } : {}), ...(R.z ? { z: zz, vm, vc } : {}), ...G,
    ra: rad(R.ra), ki: bots(R.ki), e: kappen(karte((R.e || []).filter(x => echtLink(x.dimensions.clientRequestPath)), 'clientRequestPath', x => x.count), 20) };
}
return { FASSUNG, tagVon, stundeVon, plus, mitternacht, gql, tagHolen, eigenPruefen, ohneAdresse, EIGENDATEI, ABGELEHNT,
  stand: () => ({ ip: IPFELD, eigenStoer: EIGENSTOER, ua: MIT_UA, fragen: FRAGEN }), ipFest: (feld, art) => { IPFELD = feld; IPART = art; } };
} };
