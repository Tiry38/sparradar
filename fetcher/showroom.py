"""Showroom-Bilder: macht aus Prospekt-Ausschnitten und winzigen Prospekt-Bildern
saubere Produktfotos im Stil der Markt-Fotos (freigestellt, weißer Grund, mittig,
weicher Schatten, quadratisch 600 px).

Ablauf je Angebot:
  1. Bild laden (offers-cdn / bonial / zookauf), bei `cr` den Ausschnitt nehmen.
  2. Hintergrund per KI entfernen (rembg, Modell isnet-general-use; Fallback u2netp).
  3. Größtes zusammenhängendes Objekt behalten (Preisschilder/Text fallen weg),
     kleine Reste raus, Kante weich.
  4. Auf 600x600 weiß setzen (Produkt ~84 % der Fläche), Schatten darunter,
     kleine Bilder schonend hochgerechnet + nachgeschärft.
  5. Ergebnis docs/img/sr/<hash>.jpg, Gedächtnis docs/data/showroom.json
     {Quell-Schlüssel: {f: Datei, q: Güte, at: Tag}} – jedes Bild nur einmal.

Unsichere Ergebnisse (zu wenig Objekt, zu zerfasert) werden nicht genutzt (q=0).
Aufruf: python fetcher/showroom.py  (liest/schreibt docs/data/offers.json)
Umgebung: SR_SR_MAX (Standard 400 neue Bilder je Lauf), SR_SR_MINUTES (25).
"""
import datetime as dt
import hashlib
import io
import json
import os
import sys
import time
import urllib.request

try:  # Bildverarbeitung nur für die Erzeugung; apply()/restore() brauchen sie nicht
    import cv2
    import numpy as np
except ImportError:  # pragma: no cover
    cv2 = np = None

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
DOCS = os.path.join(ROOT, "docs")
OUT = os.path.join(DOCS, "img", "sr")
MEMO = os.path.join(DOCS, "data", "showroom.json")
OFFERS = os.path.join(DOCS, "data", "offers.json")
UA = "SparRadar/1.0 (private Angebots-App; +https://tiry38.github.io/sparradar/)"
SIZE = 600
LOWPX = 300
HOSTS = ("offers-cdn.net/", "content-media.bonial.biz/", "file-upload.zookauf.de/")
KEEP_DAYS = 45
BASE = "https://tiry38.github.io/sparradar/img/sr/"  # absolute Adresse (App lässt nur https-Bilder zu)


def log(*a):
    print("[showroom]", *a, flush=True)


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read()


def key_of(o):
    cr = o.get("cr")
    c = ",".join(f"{float(v):.1f}" for v in cr) if cr and len(cr) == 4 else ""
    return o["img"] + ("#" + c if c else "")


def wants(o):
    u = o.get("img") or ""
    if not any(h in u for h in HOSTS) or o.get("io"):
        return False
    if o.get("cr") and len(o["cr"]) == 4:
        return True
    iw = o.get("iw")
    return bool(iw and max(iw) < LOWPX)


_SESS = None


def session():
    global _SESS
    if _SESS is None:
        from rembg import new_session
        for m in ("isnet-general-use", "u2netp"):
            try:
                _SESS = new_session(m)
                log("Modell", m)
                break
            except Exception as e:  # Modell-Download gescheitert
                log("Modell", m, "fehlt:", e)
    return _SESS


def crop(img, cr):
    h, w = img.shape[:2]
    t, r, b, l = (float(v) / 100 for v in cr)
    y0, y1 = int(h * t), int(h * (1 - b))
    x0, x1 = int(w * l), int(w * (1 - r))
    if y1 - y0 < 20 or x1 - x0 < 20:
        return None
    return img[y0:y1, x0:x1]


def _rembg(bgr):
    from rembg import remove
    ok, enc = cv2.imencode(".png", bgr)
    out = remove(enc.tobytes(), session=session(), post_process_mask=True)
    im = cv2.imdecode(np.frombuffer(out, np.uint8), cv2.IMREAD_UNCHANGED)
    return im[:, :, 3] if im is not None and im.ndim == 3 and im.shape[2] == 4 else None


def _fill(m):
    """Löcher in einer Maske schließen (alles, was vom Rand nicht erreichbar ist)."""
    inv = (m == 0).astype(np.uint8)
    pad = np.pad(inv, 1, constant_values=1)
    ff = np.zeros((pad.shape[0] + 2, pad.shape[1] + 2), np.uint8)
    cv2.floodFill(pad, ff, (0, 0), 2)
    return np.where(pad[1:-1, 1:-1] == 1, 1, m).astype(np.uint8)


def _flat_bg(bgr):
    """Maske der flachen Hintergrundfarben (weiß, Prospekt-Karten, Farbflächen)."""
    lab = cv2.cvtColor(bgr, cv2.COLOR_BGR2LAB).astype(np.float32)
    mu = cv2.blur(lab, (7, 7))
    sd = np.sqrt(np.maximum(cv2.blur(lab * lab, (7, 7)) - mu * mu, 0)).sum(2)
    q = (lab // 12).astype(np.int32)
    code = q[:, :, 0] * 10000 + q[:, :, 1] * 100 + q[:, :, 2]
    flat = sd < 9
    vals, cnt = np.unique(code[flat], return_counts=True)
    bg = np.zeros(code.shape, bool)
    for v, c in zip(vals, cnt):
        if c > 0.04 * code.size:
            bg |= code == v
    # Ränder der Flächen gleicher Farbe mitnehmen
    bg = cv2.dilate(bg.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
    return bg & (sd < 14), sd


def page_tiles(bgr):
    """Angebots-Kacheln einer Prospektseite (Foto + Text + Preis hängen zusammen):
    [(x0,y0,x1,y1), Maske] aller großen Nicht-Hintergrund-Flächen."""
    h, w = bgr.shape[:2]
    bg, _ = _flat_bg(bgr)
    fg = (~bg).astype(np.uint8)
    k = max(5, int(min(h, w) * 0.012) | 1)
    fg = cv2.morphologyEx(fg, cv2.MORPH_OPEN, np.ones((k, k), np.uint8))
    fg = cv2.morphologyEx(fg, cv2.MORPH_CLOSE, np.ones((k + 2, k + 2), np.uint8))
    n, lab, st, _ = cv2.connectedComponentsWithStats(fg, 8)
    out = []
    for i in range(1, n):
        x, y, ww, hh, ar = st[i]
        if ar < 0.004 * h * w or (ww > 0.95 * w and hh > 0.95 * h):
            continue
        out.append((x, y, x + ww, y + hh))
    return out


def photo_region(tiles, box):
    """Bereich des Produktfotos zum Text-/Preis-Kasten: die Kachel, in der der
    Kasten steckt, und darin der Teil über (oder unter) dem Kasten."""
    bx0, by0, bx1, by1 = box
    ba = max(1, (bx1 - bx0) * (by1 - by0))
    best, bi = None, 0
    for x0, y0, x1, y1 in tiles:
        ix = max(0, min(x1, bx1) - max(x0, bx0))
        iy = max(0, min(y1, by1) - max(y0, by0))
        f = ix * iy / ba
        if f > bi:
            best, bi = (x0, y0, x1, y1), f
    if not best or bi < 0.5:
        return None
    x0, y0, x1, y1 = best
    th, bh, bw = y1 - y0, by1 - by0, bx1 - bx0
    if by0 - y0 >= 0.3 * th:  # Foto über dem Kasten (Regelfall)
        ry0, ry1 = y0, min(y1, by0 + int(bh * 0.35))
    elif y1 - by1 >= 0.3 * th:  # Foto darunter
        ry0, ry1 = by1, y1
    else:
        return None
    # waagrecht: nicht weiter als die Kachel, nicht viel breiter als der Kasten
    rx0, rx1 = max(x0, bx0 - int(bw * 0.25)), min(x1, bx1 + int(bw * 0.25))
    if ry1 - ry0 < 40 or rx1 - rx0 < 40:
        return None
    return (rx0, ry0, rx1, ry1)


def _white_border(bgr):
    b = np.concatenate([bgr[:3].reshape(-1, 3), bgr[-3:].reshape(-1, 3),
                        bgr[:, :3].reshape(-1, 3), bgr[:, -3:].reshape(-1, 3)])
    return float((b.min(1) > 228).mean()) > 0.9


def cutout(bgr, flyer=False):
    """BGRA mit freigestelltem Hauptobjekt + Güte 0..1.
    flyer = Ausschnitt aus einer Prospektseite (Foto mit Resten von Text)."""
    h, w = bgr.shape[:2]
    if max(h, w) < 420:  # kleine Bilder vorher schonend vergrößern
        f = 420 / max(h, w)
        bgr = cv2.resize(bgr, None, fx=f, fy=f, interpolation=cv2.INTER_CUBIC)
        h, w = bgr.shape[:2]
    q = 1.0
    frac_box = 1
    if flyer:
        a = _rembg(bgr)
        if a is None:
            return None, 0
        m = (a > 128).astype(np.uint8)
        n, lab, st, _ = cv2.connectedComponentsWithStats(m, 8)
        if n <= 1:
            return None, 0
        ar = st[1:, cv2.CC_STAT_AREA]
        top = 1 + int(np.argmax(ar))
        tx, ty, tw, th = st[top, :4]
        keep = np.zeros_like(m)
        for i in range(1, n):  # Hauptobjekt + was mit ihm in einer Reihe steht
            x, y, ww, hh, ai = st[i]
            if i == top or (ai >= 0.25 * ar.max() and y < ty + th and y + hh > ty):
                keep[lab == i] = 1
        # Eindeutig? Weggelassenes darf nicht zu groß sein (zweites Produkt/Text)
        if m.sum() - keep.sum() > 0.5 * keep.sum():
            q *= 0.5
        a = np.where(keep > 0, a, 0).astype(np.uint8)
    elif _white_border(bgr):
        # Produktfoto auf Weiß: Hintergrund = vom Rand erreichbares Weiß
        # Weißer Grund = Leinwand-Weiß: Bild als Rechteck übernehmen (nichts
        # wegschneiden, auch weiße Dosen bleiben ganz), Ränder auf Weiß ausblenden
        nw = (bgr.min(2) < 240).astype(np.uint8)
        ys, xs = np.where(nw > 0)
        if not len(xs):
            return None, 0
        bgr = bgr[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
        h, w = bgr.shape[:2]
        a = np.full((h, w), 255, np.uint8)
    else:
        a = _rembg(bgr)
        if a is None:
            return None, 0
    m = (a > 128).astype(np.uint8)
    n, lab, st, _ = cv2.connectedComponentsWithStats(m, 8)
    if n <= 1:
        return None, 0
    areas = st[1:, cv2.CC_STAT_AREA]
    keep = np.zeros_like(m)
    for i in range(1, n):
        if st[i, cv2.CC_STAT_AREA] >= 0.04 * areas.max():
            keep[lab == i] = 1
    keep = cv2.dilate(keep, np.ones((3, 3), np.uint8))
    a = np.where(keep > 0, a, 0).astype(np.uint8)
    ys, xs = np.where(a > 20)
    if not len(xs):
        return None, 0
    frac = (a > 128).sum() / a.size
    fill = (a > 128).sum() / max(1, (xs.max() - xs.min() + 1) * (ys.max() - ys.min() + 1))
    cutout.box = (xs.min() / w, ys.min() / h, (xs.max() + 1) / w, (ys.max() + 1) / h)
    im = np.dstack([bgr, a])[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    if frac < 0.08:
        q *= frac / 0.08
    if fill < 0.4:
        q *= fill / 0.4
    if min(im.shape[:2]) < 40:
        q *= 0.3
    return im, round(float(q), 2)


def stage(rgba):
    """Freigestelltes Objekt auf weißen Showroom-Grund mit weichem Schatten."""
    h, w = rgba.shape[:2]
    box = int(SIZE * 0.84)
    s = min(box / w, box / h)
    interp = cv2.INTER_AREA if s < 1 else cv2.INTER_LANCZOS4
    obj = cv2.resize(rgba, (max(1, int(w * s)), max(1, int(h * s))), interpolation=interp)
    if s > 1.2:  # hochgerechnet -> sanft nachschärfen
        rgb = obj[:, :, :3].astype(np.float32)
        blur = cv2.GaussianBlur(rgb, (0, 0), 1.2)
        obj[:, :, :3] = np.clip(rgb * 1.6 - blur * 0.6, 0, 255).astype(np.uint8)
    oh, ow = obj.shape[:2]
    canvas = np.full((SIZE, SIZE, 3), 255, np.float32)
    x0 = (SIZE - ow) // 2
    y0 = (SIZE - oh) // 2 - int(SIZE * 0.02)
    # Bodenschatten (Ellipse unter dem Objekt)
    sh = np.zeros((SIZE, SIZE), np.float32)
    cy = min(SIZE - 8, y0 + oh + 4)
    cv2.ellipse(sh, (SIZE // 2, cy), (int(ow * 0.42), max(6, int(SIZE * 0.022))), 0, 0, 360, 1, -1)
    sh = cv2.GaussianBlur(sh, (0, 0), 14) * 0.22
    # Kontaktschatten (Form des Objekts, leicht versetzt, weich)
    cs = np.zeros((SIZE, SIZE), np.float32)
    al = obj[:, :, 3].astype(np.float32) / 255
    solid = al * (obj[:, :, :3].min(2) < 240)  # Schatten nur vom Nicht-Weißen
    solid = cv2.morphologyEx(solid, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))
    yy, xx = y0 + 6, x0
    hh = max(0, min(oh, SIZE - yy))
    cs[yy:yy + hh, xx:xx + ow] = solid[:hh, :ow]
    cs = cv2.GaussianBlur(cs, (0, 0), 10) * 0.12
    shade = np.clip(sh + cs, 0, 0.35)
    canvas *= (1 - shade[:, :, None])
    roi = canvas[y0:y0 + oh, x0:x0 + ow]
    a = al[:, :, None]
    roi[:] = roi * (1 - a) + obj[:, :, :3].astype(np.float32) * a
    return canvas.astype(np.uint8)


_PAGES = {}


def flyer_cut(o):
    """Produktfoto zu einem Prospekt-Angebot (cr = Text-/Preis-Kasten) suchen
    und freistellen. Seite in groß (il), Kacheln je Seite zwischengespeichert."""
    il = o.get("il") or ""
    url = il if ("offers-cdn.net/" in il or "zookauf" in il) else o["img"]
    if url not in _PAGES:
        if len(_PAGES) > 12:
            _PAGES.pop(next(iter(_PAGES)))
        page = cv2.imdecode(np.frombuffer(get(url), np.uint8), cv2.IMREAD_COLOR)
        if page is None:
            raise ValueError("Seite unlesbar")
        _PAGES[url] = (page, page_tiles(page))
    page, tiles = _PAGES[url]
    h, w = page.shape[:2]
    t, r, b, l = (float(v) / 100 for v in o["cr"])
    box = (int(w * l), int(h * t), int(w * (1 - r)), int(h * (1 - b)))
    # Zookauf: Ausschnitt = ganze Karte mit Foto; Scheck-In: Kasten = Text + Preis
    if o.get("s") == "zookauf":
        # Zookauf-Karten: Foto steckt zwischen Überschrift, Text und Preisen –
        # KI lässt dort Schrift stehen (geprüft 29.11.) -> Original behalten
        return None, 0
    reg = photo_region(tiles, box)
    if not reg:
        return None, 0
    x0, y0, x1, y1 = reg
    cut, q = cutout(page[y0:y1, x0:x1].copy(), True)
    if cut is None:
        return None, 0
    fx0, fy0, fx1, fy1 = cutout.box
    rw, rh = x1 - x0, y1 - y0
    ox0, oy0, ox1, oy1 = x0 + fx0 * rw, y0 + fy0 * rh, x0 + fx1 * rw, y0 + fy1 * rh
    bh = box[3] - box[1]
    # Plausibel? Foto muss direkt am Kasten stehen und den Bereich ausfüllen
    if reg[1] < box[1] and oy1 < box[1] - 0.6 * bh:
        q *= 0.3  # Lücke zum Text -> wohl Foto eines anderen Angebots
    if (oy1 - oy0) < 0.4 * rh and (ox1 - ox0) < 0.5 * rw:
        q *= 0.4  # nur ein Schnipsel (z. B. Etikett einer durchsichtigen Schale)
    cx = (ox0 + ox1) / 2
    if not (box[0] - 0.15 * (box[2] - box[0]) <= cx <= box[2] + 0.15 * (box[2] - box[0])):
        q *= 0.4
    return cut, round(q, 2)


def load_json(p, d):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return d


def save_json(p, data):
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, p)


def restore(offers):
    """Showroom-Bild wieder durch das Original ersetzen (vor jedem Neuaufbau)."""
    for o in offers:
        sr = o.pop("sr", None)
        if isinstance(sr, dict) and sr.get("u"):
            o["img"] = sr["u"]
            for k in ("ims", "iw"):
                if sr.get(k):
                    o[k] = sr[k]
                else:
                    o.pop(k, None)


def apply(offers, memo=None):
    """Setzt Showroom-Bilder als img; Original + alte Bilder bleiben in sr/ims."""
    if memo is None:
        memo = load_json(MEMO, {})
    n = 0
    for o in offers:
        if o.get("sr") or not wants(o):
            continue
        m = memo.get(key_of(o))
        if not m or m.get("q", 0) < 0.85 or not m.get("f") or not os.path.exists(os.path.join(OUT, m["f"])):
            continue
        orig = o["img"]
        o["sr"] = {"u": orig, "ims": o.get("ims"), "iw": o.get("iw")}
        o["img"] = BASE + m["f"]
        o["iw"] = [SIZE, SIZE]
        o["ims"] = ([o["img"], orig] + [u for u in (o.get("ims") or []) if u not in (orig, o["img"])])[:8]
        n += 1
    return n


def main():
    t0 = time.time()
    lim = int(os.environ.get("SR_SR_MAX", "400"))
    mins = float(os.environ.get("SR_SR_MINUTES", "25"))
    os.makedirs(OUT, exist_ok=True)
    memo = load_json(MEMO, {})
    data = load_json(OFFERS, None)
    if not data:
        log("keine offers.json")
        return
    offers = data["offers"]
    today = dt.date.today().isoformat()
    todo, seen = [], set()
    for o in offers:
        if o.get("sr") or not wants(o):
            continue
        k = key_of(o)
        if k in seen:
            continue
        seen.add(k)
        if k in memo:
            memo[k]["at"] = today
        else:
            todo.append(o)
    log(len(todo), "neue Bilder,", len(memo), "im Gedächtnis")
    made = bad = 0
    for o in todo[:lim]:
        if time.time() - t0 > mins * 60:
            log("Zeitgrenze erreicht")
            break
        k = key_of(o)
        try:
            if o.get("cr") and len(o["cr"]) == 4:
                cut, q = flyer_cut(o)
            else:
                img = cv2.imdecode(np.frombuffer(get(o["img"]), np.uint8), cv2.IMREAD_COLOR)
                if img is None:
                    raise ValueError("Bild unlesbar")
                cut, q = cutout(img)
            if cut is None or q < 0.85:
                memo[k] = {"f": "", "q": q, "at": today}
                bad += 1
                continue
            out = stage(cut)
            f = hashlib.sha1(k.encode()).hexdigest()[:16] + ".jpg"
            cv2.imwrite(os.path.join(OUT, f), out, [cv2.IMWRITE_JPEG_QUALITY, 80,
                                                    cv2.IMWRITE_JPEG_OPTIMIZE, 1])
            memo[k] = {"f": f, "q": q, "at": today}
            made += 1
        except Exception as e:
            memo[k] = {"f": "", "q": 0, "at": today, "e": str(e)[:80]}
            bad += 1
    # Aufräumen: Einträge/Dateien, die lange nicht mehr gebraucht wurden
    old = (dt.date.today() - dt.timedelta(days=KEEP_DAYS)).isoformat()
    for k in [k for k, v in memo.items() if v.get("at", "") < old]:
        f = memo.pop(k).get("f")
        if f:
            try:
                os.remove(os.path.join(OUT, f))
            except OSError:
                pass
    used = apply(offers, memo)
    save_json(MEMO, memo)
    save_json(OFFERS, data)
    log(f"neu {made}, unbrauchbar {bad}, im Einsatz {used}, {time.time() - t0:.0f} s")


if __name__ == "__main__":
    sys.exit(main())
