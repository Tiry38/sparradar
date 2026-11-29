/* SparRadar FX (v162, Tiry 21.11., Skill „modern-awwwards-web-design“)
   Liegt nach app.js und ändert nur Bewegung und Tiefe – keine App-Logik.
   1 WebGL-Shader-Hintergrund (Aurora mit Körnung, steht still – Tiry 21.11.)
   2 Lenis: träges, weiches Scrollen (nur PC mit Maus)
   3 Eigener Cursor mit Text („Ansehen“, „Öffnen“) – nur PC
   4 Magnetische Knöpfe mit elastischem Nachfedern – nur PC
   5 Reveal: Karten/Flächen erscheinen per Clip-Path-Maske, versetzt, mit leichter 3D-Drehung
   6 Kinetic Typography: Überschriften fahren Wort für Wort aus einer Maske, ziehen beim Scrollen zusammen
   Bei „weniger Bewegung“: nur ein ruhiges Standbild des Hintergrunds, sonst nichts. */
(() => {
  "use strict";
  const RM = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const FINE = matchMedia("(hover:hover) and (pointer:fine)").matches;
  const G = window.gsap, ST = window.ScrollTrigger;
  const root = document.documentElement;
  if (G && ST) G.registerPlugin(ST);
  root.classList.add("fx");
  if (FINE) root.classList.add("fx-fine");

  /* ---------- 1 Shader-Hintergrund ---------- */
  (function shader() {
    const cv = document.createElement("canvas");
    cv.id = "fxbg"; cv.setAttribute("aria-hidden", "true");
    const gl = cv.getContext("webgl", { alpha: false, antialias: false, depth: false, powerPreference: "low-power" });
    if (!gl || !gl.getExtension("OES_standard_derivatives")) return;
    const vs = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";
    const fs = `#extension GL_OES_standard_derivatives : enable
precision highp float;
uniform vec2 r;uniform float t;uniform vec2 m;uniform float d;
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);vec2 u=f*f*(3.-2.*f);
 return mix(mix(h(i),h(i+vec2(1.,0.)),u.x),mix(h(i+vec2(0.,1.)),h(i+vec2(1.,1.)),u.x),u.y);}
float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<5;i++){v+=a*n(p);p=p*2.03+vec2(1.7,9.2);a*=.5;}return v;}
float gw(vec2 p,vec2 c,float s){vec2 q=p-c;return exp(-dot(q,q)/(s*s));}
void main(){
 /* v167 (Tiry 29.11.: „dunkel, edel, futuristisch, wie 2070, nicht grün“):
    Obsidian-Schwarz mit Indigo-/Cyan-Nebel, Sternenstaub, Horizont-Licht und
    feinem Perspektiv-Raster unten, Radar-Ringe oben rechts. Steht still (ein Bild). */
 vec2 uv=gl_FragCoord.xy/r;float ar=r.x/r.y;vec2 p=vec2(uv.x*ar,uv.y);
 float px=1./r.y;
 /* Grundton: oben minimal heller (Tiefe) */
 vec3 base=mix(mix(vec3(.93,.94,.965),vec3(.965,.968,.98),uv.y),mix(vec3(.010,.011,.018),vec3(.022,.026,.045),uv.y),d);
 vec3 col=base;
 float w=fbm(p*1.8+vec2(3.1,7.4));float w2=fbm(p*4.2-vec2(1.3,2.2));
 /* Nebel: Indigo, Cyan, Violett, ein Hauch Smaragd (Marke) */
 vec3 n1=mix(vec3(.80,.82,.98),vec3(.14,.12,.42),d);
 vec3 n2=mix(vec3(.78,.93,.97),vec3(.02,.30,.40),d);
 vec3 n3=mix(vec3(.93,.84,.97),vec3(.30,.06,.34),d);
 vec3 n4=mix(vec3(.84,.95,.90),vec3(.02,.20,.13),d);
 col=mix(col,n1,gw(p,vec2(.12*ar,.92),.58)*(.55+.45*w)*mix(.55,.55,d));
 col=mix(col,n2,gw(p,vec2(.95*ar,.80),.50)*(.50+.50*w2)*mix(.50,.45,d));
 col=mix(col,n3,gw(p,vec2(.80*ar,.12),.42)*(.45+.55*w)*mix(.35,.30,d));
 col=mix(col,n4,gw(p,vec2(.05*ar,.10),.40)*(.5+.5*w2)*mix(.30,.28,d));
 /* Sternenstaub (nur dunkel), zwei Ebenen */
 for(int k=0;k<2;k++){float sc=k==0?90.:170.;vec2 g=gl_FragCoord.xy/(r.y/sc);vec2 id=floor(g);vec2 f=fract(g)-.5;
  float rnd=h(id+float(k)*17.);if(rnd>.965){vec2 o=vec2(h(id+3.1),h(id+7.7))-.5;float dd=length(f-o*.6);
  float b=smoothstep(.09,0.,dd)*(rnd-.965)/.035;col+=vec3(.75,.85,1.)*b*(k==0?.55:.30)*d*smoothstep(.25,.6,uv.y);}}
 /* Horizont-Licht + Perspektiv-Raster unten */
 float hz=.30;float dy=hz-uv.y;
 vec3 gc=mix(vec3(.35,.45,.70),vec3(.30,.85,1.),d);
 col+=gc*exp(-abs(dy)*48.)*mix(.10,.16,d)*smoothstep(0.,.5,1.-abs(uv.x-.5)*1.4);
 col+=gc*exp(-abs(dy)*9.)*mix(.03,.05,d);
 if(dy>0.){float z=.22/dy;float x=(uv.x-.5)*ar*z;
  float lx=abs(fract(x*1.6)-.5)/(1.6*fwidth(x));
  float lz=abs(fract(z*.9)-.5)/(.9*fwidth(z));
  float ln=1.-min(min(lx,lz),1.);
  float fade=smoothstep(0.,.06,dy)*exp(-z*.10)*smoothstep(.0,.25,1.-abs(uv.x-.5)*1.1);
  col=mix(col,gc,ln*fade*mix(.10,.22,d));}
 /* Radar oben rechts (SparRadar): feine Ringe + Sweep */
 vec2 rc=vec2(.90*ar,1.02);vec2 rq=p-rc;float rho=length(rq);float rf=exp(-rho*1.6);
 float ring=1.-smoothstep(0.,1.4*px,abs(fract(rho*7.+.5)-.5)/7.);
 vec3 rcol=mix(vec3(.40,.45,.65),vec3(.55,.85,1.),d);
 col=mix(col,rcol,ring*rf*mix(.10,.16,d));
 float ang=atan(rq.y,rq.x);float a2=mod(ang+2.55,6.2832);float sw=exp(-a2*2.2)*smoothstep(0.,.04,a2)*smoothstep(1.,.25,rho);
 col=mix(col,rcol,sw*rf*mix(.07,.12,d));
 /* Vignette + Körnung gegen Streifen */
 float vg=smoothstep(1.25,.35,length((uv-.5)*vec2(ar*.8,1.)));
 col*=mix(1.,.55+.45*vg,d);
 col+=(h(gl_FragCoord.xy*1.3)-.5)*mix(.012,.016,d);
 gl_FragColor=vec4(col,1.);}`;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null; };
    const v = sh(gl.VERTEX_SHADER, vs), f = sh(gl.FRAGMENT_SHADER, fs);
    if (!v || !f) return;
    const pr = gl.createProgram(); gl.attachShader(pr, v); gl.attachShader(pr, f); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return;
    gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(pr, "p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const U = k => gl.getUniformLocation(pr, k), uR = U("r"), uT = U("t"), uM = U("m"), uD = U("d");
    const dk = matchMedia("(prefers-color-scheme: dark)");
    const SCALE = Math.min(devicePixelRatio || 1, 2); // steht still -> einmal scharf in voller Auflösung zeichnen
    const size = () => { cv.width = Math.max(2, Math.round(innerWidth * SCALE)); cv.height = Math.max(2, Math.round(innerHeight * SCALE)); gl.viewport(0, 0, cv.width, cv.height); };
    size(); addEventListener("resize", size, { passive: true });
    document.body.prepend(cv);
    root.classList.add("fx-gl");
    // Tiry 21.11.: Hintergrund steht still – ein Bild, neu gezeichnet nur bei Größen- oder Hell/Dunkel-Wechsel
    const draw = () => {
      gl.uniform2f(uR, cv.width, cv.height); gl.uniform1f(uT, 20.); gl.uniform2f(uM, .5, .5);
      gl.uniform1f(uD, root.dataset.theme === "dark" || (root.dataset.theme !== "light" && dk.matches) ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    draw();
    addEventListener("resize", () => requestAnimationFrame(draw), { passive: true });
    dk.addEventListener?.("change", draw);
    new MutationObserver(draw).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    cv.addEventListener("webglcontextlost", e => { e.preventDefault(); cv.remove(); root.classList.remove("fx-gl"); });
  })();

  if (RM || !G) return;

  /* ---------- 2 Lenis (PC) ---------- */
  if (FINE && window.Lenis && ST) {
    const lenis = new Lenis({ lerp: .11, wheelMultiplier: 1, smoothWheel: true,
      prevent: node => !!(node.closest && node.closest(".sheet,.scrim,#qSugg,.sugg,.lightbox,#lightbox,textarea,select")) });
    lenis.on("scroll", ST.update);
    G.ticker.add(t => lenis.raf(t * 1000)); G.ticker.lagSmoothing(0);
    // offenes Fenster: Seite dahinter steht still
    const open = () => [...document.querySelectorAll(".scrim")].some(s => !s.hidden && s.getClientRects().length && getComputedStyle(s).visibility !== "hidden" && getComputedStyle(s).display !== "none");
    let was = null;
    new MutationObserver(() => { const o = open(); if (o !== was) { was = o; o ? lenis.stop() : lenis.start(); } })
      .observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "class", "style"] });
    window.__lenis = lenis;
  }

  /* ---------- 3 Eigener Cursor (PC) – aus (29.11., Tiry: „Maus soll ganz normal sein“) ---------- */
  if (false) {
    const dot = document.createElement("div"), ring = document.createElement("div");
    dot.id = "fxdot"; ring.id = "fxring"; dot.setAttribute("aria-hidden", "true"); ring.setAttribute("aria-hidden", "true");
    ring.innerHTML = "<span></span>"; document.body.append(ring, dot);
    const lab = ring.firstChild;
    const dx = G.quickTo(dot, "x", { duration: .08, ease: "power3" }), dy = G.quickTo(dot, "y", { duration: .08, ease: "power3" });
    const rx = G.quickTo(ring, "x", { duration: .5, ease: "power3" }), ry = G.quickTo(ring, "y", { duration: .5, ease: "power3" });
    let mode = "";
    addEventListener("pointermove", e => {
      if (e.pointerType !== "mouse") return;
      root.classList.add("fx-cur");
      dx(e.clientX); dy(e.clientY); rx(e.clientX); ry(e.clientY);
      const t = e.target.closest ? e.target : null;
      const m = !t ? "" : t.closest(".kv") ? "Öffnen" : t.closest("button,a,[role=tab],select,label,summary,.chip") ? "btn" : t.closest(".grid>.card,.witem,.drow[data-detail]") ? "Ansehen" : t.closest("input,textarea") ? "text" : "";
      if (m !== mode) { mode = m; ring.dataset.m = m === "Öffnen" || m === "Ansehen" ? "label" : m; lab.textContent = m === "Öffnen" || m === "Ansehen" ? m : ""; }
    }, { passive: true });
    document.addEventListener("pointerleave", () => root.classList.remove("fx-cur"));
    addEventListener("pointerdown", () => ring.classList.add("down"), { passive: true });
    addEventListener("pointerup", () => ring.classList.remove("down"), { passive: true });
  }

  /* ---------- 4 Magnetische Knöpfe (PC) – aus, Maus normal (29.11.) ---------- */
  if (false) {
    const SEL = ".btn,#zoomBtn,.scanbtn,#openFilter,#openFilter2,.totop,.kv-stamp";
    let cur = null, qx, qy;
    const release = el => { el.classList.remove("fx-m"); G.to(el, { x: 0, y: 0, duration: .9, ease: "elastic.out(1,0.32)", overwrite: true, onComplete: () => G.set(el, { clearProps: "x,y" }) }); };
    addEventListener("pointermove", e => {
      if (e.pointerType !== "mouse") return;
      const el = e.target.closest ? e.target.closest(SEL) : null;
      if (cur && cur !== el) { release(cur); cur = null; }
      if (!el) return;
      if (el !== cur) { cur = el; el.classList.add("fx-m"); qx = G.quickTo(el, "x", { duration: .45, ease: "power3" }); qy = G.quickTo(el, "y", { duration: .45, ease: "power3" }); }
      const r = el.getBoundingClientRect(), k = el.classList.contains("kv-stamp") ? .22 : .32;
      qx((e.clientX - (r.left + r.width / 2)) * k); qy((e.clientY - (r.top + r.height / 2)) * k);
    }, { passive: true });
    document.addEventListener("pointerleave", () => { if (cur) { release(cur); cur = null; } });
  }

  /* ---------- 5 Reveal + 6 Kinetic Typography ---------- */
  if (!ST) return;
  const REV = ".grid>.card,.panel,.tip,.witem,.wk,.cart,.receipt,.empty";
  const HEAD = ".meta h2,.sec-h,.panel>h2:first-child,.panel>h3:first-child,.wkbox h3";
  const typing = () => document.activeElement && document.activeElement.matches && document.activeElement.matches("input,textarea");
  function splitHead(h) {
    if (h.dataset.fx || h.children.length || !h.textContent.trim()) return null;
    h.dataset.fx = "1";
    const txt = h.textContent.trim();
    h.setAttribute("aria-label", txt);
    h.innerHTML = txt.split(/\s+/).map(w => `<span class="fxw" aria-hidden="true"><span>${w.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]))}</span></span>`).join(" ");
    return h;
  }
  let pend = false;
  function scan() {
    pend = false;
    ST.getAll().forEach(t => { if (t.trigger && !t.trigger.isConnected) t.kill(); }); // Auslöser entfernter Karten aufräumen
    const fresh = [...document.querySelectorAll(REV)].filter(el => !el.dataset.fx && !el.closest(".sheet"));
    fresh.forEach(el => el.dataset.fx = "1");
    const heads = [...document.querySelectorAll(HEAD)].filter(h => !h.closest(".sheet")).map(splitHead).filter(Boolean);
    if (typing()) { ST.refresh(); return; } // beim Tippen in der Suche nichts einfliegen lassen
    if (fresh.length) {
      G.set(fresh, { clipPath: "inset(22% 0% 0% 0% round 24px)", y: 46, rotateX: -10, transformPerspective: 1000, transformOrigin: "50% 0%", opacity: 0 });
      ST.batch(fresh, {
        start: "top 94%", once: true,
        onEnter: b => G.to(b, { clipPath: "inset(0% 0% 0% 0% round 24px)", y: 0, rotateX: 0, opacity: 1, duration: .95, ease: "expo.out", stagger: .07, overwrite: true,
          onComplete() { G.set(this.targets(), { clearProps: "clipPath,transform,opacity,transformPerspective,transformOrigin" }); } })
      });
    }
    heads.forEach(h => {
      const words = h.querySelectorAll(".fxw>span");
      G.fromTo(words, { yPercent: 115, rotate: 4 }, { yPercent: 0, rotate: 0, duration: 1, ease: "expo.out", stagger: .06,
        scrollTrigger: { trigger: h, start: "top 96%", once: true } });
      if (h.matches(".meta h2")) G.fromTo(h, { letterSpacing: "-0.015em" }, { letterSpacing: "-0.04em", ease: "none",
        scrollTrigger: { trigger: h, start: "top 85%", end: "top 15%", scrub: .6 } });
    });
    ST.refresh();
  }
  const mo = new MutationObserver(() => { if (!pend) { pend = true; requestAnimationFrame(scan); } });
  const go = () => { const m = document.querySelector("main"); if (m) mo.observe(m, { childList: true, subtree: true }); scan(); };
  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", go) : go();
})();
