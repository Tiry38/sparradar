"""Bild-Prüfer (KI): passt das Foto wirklich zum Artikel? Gibt es ein besseres Foto desselben Artikels?

Anlass 29.11. (Tiry): kaufDA lieferte zum Lidl-„Buttercroissant“ das Bild eines Eis am Stiel im Croissant.

Ablauf (läuft in angebote.yml nach den Showroom-Bildern):
  1. Für jedes Angebot Kandidaten sammeln: eigenes Bild, weitere Bilder (`ims`) und Fotos DESSELBEN Artikels
     aus anderen Quellen – andere Märkte/Angebote, names-img.json, img-extra.json. Gleicher Artikel heißt:
     gleiche Wörter aus Marke + Name; ohne Marke darf der Kandidat zusätzlich nur eine Marke tragen
     („Buttercroissant“ ↔ „MEINE BACKWELT Buttercroissant“). Nie ein ähnliches anderes Produkt.
  2. KI-Vergleich Bild ↔ Text mit CLIP (mehrsprachig, xlm-roberta-base-ViT-B-32, laion5b) – versteht Deutsch.
  3. Tausch, wenn ein Kandidat deutlich besser zum Namen passt (+ RISE) als das eigene Bild, oder wenn das eigene
     Bild klar zu einem anderen Artikel desselben Markts passt (Verdacht) und ein Kandidat da ist.
     Verdacht ohne Kandidat: nur Log + Liste `sus` (keine automatische Löschung).
  4. Gedächtnis docs/data/img-ai.json {v, at, k:{Schlüssel: [Tag, s_eigen, Ersatz|"" , s_ersatz, Grund]}, sus:{…}}
     – jedes Paar Bild+Name nur einmal. apply() setzt die Ersatzbilder bei jedem Abruf sofort wieder
     (fetch_offers.write_offers), Original bleibt in `ims` und `ai.u`.

Aufruf: python fetcher/bildcheck.py  (SR_BC_MINUTES Zeitbudget, Standard 25; SR_BC_MAX neue Prüfungen, Standard 6000)
"""
import datetime as dt
import hashlib
import io
import json
import os
import re
import sys
import time
import urllib.request

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
DATA = os.path.join(ROOT, "docs", "data")
MEMO = os.path.join(DATA, "img-ai.json")
UA = "SparRadar/1.0 (private Angebots-App; +https://tiry38.github.io/sparradar/)"
RISE = 0.035      # so viel besser muss ein Ersatz zum Namen passen
MIN_S = 0.20      # Ersatz muss mindestens so gut passen
SUS_GAP = 0.06    # Verdacht: Bild passt so viel besser zu einem anderen Artikel …
SUS_RANK = 12     # … und der eigene Name steht nicht unter den besten 12 des Markts
KEEP_DAYS = 60
VERSION = 5


def log(*a):
    print("[bildcheck]", *a, flush=True)


def norm(s):
    s = (s or "").lower()
    for a, b in (("ä", "ae"), ("ö", "oe"), ("ü", "ue"), ("ß", "ss")):
        s = s.replace(a, b)
    return re.sub(r"[^a-z0-9]+", "", s)


def words(s):
    return {norm(w) for w in re.findall(r"[a-zäöüß0-9]+", (s or "").lower()) if len(norm(w)) > 1}


def img_id(u):
    return re.sub(r"\.\w+$", "", str(u or "").split("?")[0].rsplit("/", 1)[-1])


def orig_img(o):
    if isinstance(o.get("ai"), dict) and o["ai"].get("u"):
        return o["ai"]["u"]
    if isinstance(o.get("sr"), dict) and o["sr"].get("u"):
        return o["sr"]["u"]
    return o.get("img")


def key(o):
    u = orig_img(o) or ""
    # prospektewoche-Ausschnitte heißen immer item_N – mit Stand „?v=“ als Schlüssel, sonst gilt ein altes Urteil
    # nach einem neu eingelesenen Prospekt für ein ganz anderes Bild (02.12.)
    iid = u if "_crops/" in u else (img_id(u) or u)
    raw = f"{o.get('s')}|{norm(o.get('b'))}|{norm(o.get('n'))}|{iid}"
    return hashlib.sha1(raw.encode()).hexdigest()[:14]


def load_memo():
    try:
        with open(MEMO, encoding="utf-8") as f:
            m = json.load(f)
        if isinstance(m, dict) and m.get("v") == VERSION:
            m.setdefault("k", {})
            m.setdefault("sus", {})
            return m
    except (OSError, ValueError):
        pass
    return {"v": VERSION, "k": {}, "sus": {}}


def apply(offers, memo=None):
    """Ersatzbilder aus dem Gedächtnis setzen (ohne KI, schnell). Gibt die Zahl der Tausche zurück."""
    m = memo or load_memo()
    k = m.get("k") or {}
    n = 0
    for o in offers:
        if not o.get("img"):
            continue
        e = k.get(key(o))
        if not e or not e[2] or o.get("img") == e[2]:
            continue
        orig = orig_img(o)
        o["ims"] = [u for u in dict.fromkeys([*(o.get("ims") or []), o["img"]]) if u and u != e[2]][:8]
        o["ai"] = {"u": orig, "s": [e[1], e[3]], "w": e[4]}
        o["img"] = e[2]
        o.pop("il", None)
        o.pop("cr", None)  # Ausschnitt gehörte zum alten Bild
        o["iw"] = [600, 600]
        n += 1
    return n


# ---------------------------------------------------------------- KI-Teil (nur im Workflow mit torch/open_clip)

def get(u):
    if u.startswith("https://tiry38.github.io/sparradar/"):
        p = os.path.join(ROOT, "docs", u.split("/sparradar/", 1)[1])
        with open(p, "rb") as f:
            return f.read()
    req = urllib.request.Request(u, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=25) as r:
        return r.read(8_000_000)


def main():
    import torch
    import open_clip
    from PIL import Image
    from concurrent.futures import ThreadPoolExecutor

    t0 = time.time()
    budget = float(os.environ.get("SR_BC_MINUTES", "25")) * 60
    max_new = int(os.environ.get("SR_BC_MAX", "6000"))
    with open(os.path.join(DATA, "offers.json"), encoding="utf-8") as f:
        D = json.load(f)
    offers = D["offers"]
    memo = load_memo()
    today = dt.date.today().isoformat()
    cut = (dt.date.today() - dt.timedelta(days=KEEP_DAYS)).isoformat()
    memo["k"] = {a: b for a, b in memo["k"].items() if b and b[0] >= cut}
    memo["sus"] = {a: b for a, b in memo["sus"].items() if b and b.get("at", "") >= cut}

    def load_json(n):
        try:
            with open(os.path.join(DATA, n), encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            return {}

    # Fotos je Wort-Menge (Marke + Name): Angebote (keine Prospekt-Ausschnitte/Kleinstbilder) + Namens-Bilder
    pool = {}

    def crop(u):  # Prospekt-Ausschnitt mit Preis-/Text-Schnipseln: nie als Ersatz
        return "/_crops/" in u or "prospektewoche.de/images/prospekte" in u

    def add(ws, brand_ws, u, src):
        if not u or not u.startswith("https://") or len(ws) < 1 or crop(u):
            return
        pool.setdefault(frozenset(ws), []).append((u, frozenset(brand_ws), src))

    for o in offers:
        u = orig_img(o) if o.get("ai") else o.get("img")
        if not u or o.get("cr") or (o.get("iw") and max(o["iw"]) < 300):
            continue
        add(words(f"{o.get('b') or ''} {o.get('n')}"), words(o.get("b")), u, o.get("s"))
    for n, u in (load_json("names-img.json") or {}).items():
        add(words(n), set(), u, "names")
    for n, u in (load_json("img-extra.json") or {}).items():
        if isinstance(u, str):
            add(words(n), set(), u, "extra")

    BAD = load_json("img-bad.json") or {}

    def cands(o):
        # Ergebnis: (Bild, Quelle, fremd) – fremd = Allerwelts-Name aus anderem Markt (nur bei schlechtem eigenem Bild)
        own = words(f"{o.get('b') or ''} {o.get('n')}")
        out = [(u, src, not o.get("b") and src not in (o.get("s"), "names", "extra"))
               for u, _, src in pool.get(frozenset(own), [])]
        if not o.get("b"):  # ohne Marke: Kandidat darf genau eine Marke mehr tragen (Markenfoto desselben Artikels)
            for ws, lst in pool.items():
                if own < ws and len(ws - own) <= 3:
                    out += [(u, src, src != o.get("s")) for u, bw, src in lst if bw and ws - own <= bw]
        seen, res = set(), []
        for u in o.get("ims") or []:
            if u and not crop(u) and u not in seen and img_id(u) not in BAD and u != o.get("img"):
                seen.add(u)
                res.append((u, "ims", False))
        for u, src, fr in out:
            if u not in seen and img_id(u) not in BAD and u != o.get("img"):
                seen.add(u)
                res.append((u, src, fr))
        return res[:6]

    todo = [o for o in offers if o.get("img") and key(o) not in memo["k"]][:max_new]
    log(f"{len(offers)} Angebote, {len(todo)} neu zu prüfen")
    if not todo:
        save(memo)
        return

    model, _, pre = open_clip.create_model_and_transforms("xlm-roberta-base-ViT-B-32", pretrained="laion5b_s13b_b90k")
    tok = open_clip.get_tokenizer("xlm-roberta-base-ViT-B-32")
    model.eval()
    torch.set_num_threads(max(1, os.cpu_count() or 1))
    log(f"Modell geladen ({time.time() - t0:.0f} s)")

    def label(o):
        return re.sub(r"\s+", " ", f"{o.get('b') or ''} {o.get('n')}").strip()

    # Text-Vektoren: alle Namen (für den Verdacht: Vergleich mit allen Artikeln desselben Markts)
    names = sorted({label(o) for o in offers})
    nidx = {n: i for i, n in enumerate(names)}
    T = []
    with torch.no_grad():
        for i in range(0, len(names), 256):
            t = model.encode_text(tok([f"Ein Produktfoto: {n}" for n in names[i:i + 256]]))
            T.append(t / t.norm(dim=-1, keepdim=True))
    T = torch.cat(T)
    # Werbe-Detektor: Prospekt-Schnipsel mit Preis/Text vs. sauberes Produktfoto
    with torch.no_grad():
        A = model.encode_text(tok(["Ein Werbeprospekt-Ausschnitt mit Preisschild, Prozent-Rabatt und viel Text",
                                   "Ein freigestelltes Produktfoto auf weißem Hintergrund ohne Text"]))
        A = A / A.norm(dim=-1, keepdim=True)

    def ad(e):  # > 0 = eher Werbeschnipsel
        return float(e @ A[0] - e @ A[1])
    by_store = {}
    for o in offers:
        by_store.setdefault(o.get("s"), set()).add(nidx[label(o)])
    by_store = {s: torch.tensor(sorted(v)) for s, v in by_store.items()}
    log(f"Texte: {len(names)} ({time.time() - t0:.0f} s)")

    icache = {}

    def fetch(u):
        try:
            im = Image.open(io.BytesIO(get(u))).convert("RGB")
            im.thumbnail((448, 448))
            return u, im
        except Exception:
            return u, None

    def embed(urls):
        need = [u for u in dict.fromkeys(urls) if u not in icache]
        with ThreadPoolExecutor(8) as ex:
            got = list(ex.map(fetch, need))
        ok = [(u, im) for u, im in got if im is not None]
        for u, im in got:
            if im is None:
                icache[u] = None
        with torch.no_grad():
            for i in range(0, len(ok), 48):
                part = ok[i:i + 48]
                v = model.encode_image(torch.stack([pre(im) for _, im in part]))
                v = v / v.norm(dim=-1, keepdim=True)
                for (u, _), e in zip(part, v):
                    icache[u] = e

    swaps = sus = done = 0
    for i in range(0, len(todo), 64):
        if time.time() - t0 > budget:
            log("Zeitbudget erreicht – Rest beim nächsten Lauf")
            break
        chunk = todo[i:i + 64]
        cl = {id(o): cands(o) for o in chunk}
        embed([o["img"] for o in chunk] + [u for o in chunk for u, _, _ in cl[id(o)]])
        for o in chunk:
            e = icache.get(o["img"])
            if e is None:
                continue
            ti = nidx[label(o)]
            s_own = float(e @ T[ti])
            # Verdacht: passt das Bild klar besser zu anderen Artikeln desselben Markts?
            st = by_store.get(o.get("s"))
            sims = (T[st] @ e) if st is not None else None
            rank, best_other, best_name = 0, s_own, ""
            if sims is not None:
                rank = int((sims > s_own + 1e-6).sum())
                j = int(sims.argmax())
                best_other, best_name = float(sims[j]), names[int(st[j])]
            suspect = rank >= SUS_RANK and best_other - s_own >= SUS_GAP
            ad_own = ad(e)
            weak = crop(o["img"]) or bool(o.get("cr")) or bool(o.get("iw") and max(o["iw"]) < 300)
            best_u, best_s = "", -1.0
            for u, src, fr in cl[id(o)]:
                ce = icache.get(u)
                if ce is None or fr:  # nie ein ähnliches Produkt aus einem anderen Markt
                    continue
                if ad(ce) > min(ad_own + 0.015, max(ad_own, 0.0) + 0.01) - (0.02 if ad_own < 0 else 0):  # nie ein Werbeschnipsel statt eines saubereren Fotos
                    continue
                if not (suspect or weak) and ad(ce) > -0.01:  # eigenes Bild ok -> nur eindeutig saubere Fotos
                    continue
                s = float(ce @ T[ti])
                if s > best_s:
                    best_u, best_s = u, s
            why = ""
            if best_u and best_s >= MIN_S and (best_s >= s_own + RISE or (suspect and best_s > s_own)):
                why = "passt besser" if not suspect else f"Bild zeigt eher: {best_name}"
                swaps += 1
                log(f"  Tausch {o['s']} „{label(o)}“: {s_own:.3f} -> {best_s:.3f} ({why})")
            else:
                best_u, best_s = "", 0.0
            if suspect and not best_u:
                sus += 1
                memo["sus"][key(o)] = {"at": today, "s": o.get("s"), "n": label(o), "img": o["img"],
                                       "eher": best_name, "d": round(best_other - s_own, 3)}
                log(f"  Verdacht {o['s']} „{label(o)}“ – Bild passt eher zu „{best_name}“ (+{best_other - s_own:.3f}), kein Ersatz")
            memo["k"][key(o)] = [today, round(s_own, 4), best_u, round(best_s, 4), why]
            done += 1
    log(f"Geprüft: {done}, getauscht: {swaps}, Verdacht ohne Ersatz: {sus} ({time.time() - t0:.0f} s)")
    save(memo)
    n = apply(offers, memo)
    tmp = os.path.join(DATA, "offers.json.tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(D, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, os.path.join(DATA, "offers.json"))
    log(f"Ersatzbilder in offers.json: {n}")


def save(memo):
    memo["at"] = dt.datetime.now(dt.timezone.utc).isoformat(timespec="minutes")
    tmp = MEMO + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(memo, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, MEMO)


if __name__ == "__main__":
    sys.exit(main())
