/*!
 * Orynex Liquid Glass v1.0.0
 * Made by Micha Noel Donges · Orynex AI
 * https://github.com/70cacao/orynex-liquid-glass
 * Licensed under the Orynex Liquid Glass License 1.0 — see LICENSE.
 *
 * A thick, rounded glass lens for the web: clear and sharp in the middle, light bending more and
 * more towards the rim, a faint colour fringe right at the edge, a crescent of light at the top and
 * a soft inner shadow at the bottom. The same lens Orynex draws on the Windows desktop.
 *
 * Two ways to put it on a page:
 *   1. OrynexGlass.attach(el)      — real page content behind the element bends (text, images, video).
 *                                    SVG filter inside `backdrop-filter`: Chromium only (Chrome, Edge,
 *                                    Opera, Brave, Arc). Other browsers get a clean frosted fallback.
 *   2. OrynexGlass.webgl(canvas)   — a WebGL shader on the graphics card, every browser (incl. Safari
 *                                    and Firefox). Bends an image, video or canvas you hand it.
 *
 * No dependencies, no build step, no network. One file.
 */
(function (global) {
  "use strict";

  var doc = global.document;
  var SVGNS = "http://www.w3.org/2000/svg";
  var VERSION = "1.0.0";

  /* ==========================================================================================
     Can this browser run SVG filters inside backdrop-filter? Only Chromium does.
     ========================================================================================== */
  var ua = (global.navigator && navigator.userAgent) || "";
  var brands = (global.navigator && navigator.userAgentData && navigator.userAgentData.brands) || [];
  var CHROMIUM = brands.some(function (b) { return /Chromium/.test(b.brand); }) ||
    (/Chrome\/\d+/.test(ua) && !/CriOS|EdgiOS|FxiOS/.test(ua));

  /* ==========================================================================================
     Settings (1 = the Orynex design; 0 = off; 2 = twice)
     ========================================================================================== */
  var settings = {
    enabled: true,        // false = always the frosted fallback
    bend: 1,              // refraction strength
    gloss: 1,             // light crescent + gloss band
    fringe: 1,            // colour fringe at the rim
    quality: "auto",      // "auto" | "fast" | "balanced" | "high"
    softCorners: true,    // no crease along the corner diagonals of large panes
    followPointer: true,  // the gloss band leans a little towards the pointer
  };
  var lensOn = function () { return CHROMIUM && settings.enabled; };

  /* ==========================================================================================
     The lens (same maths as Orynex' lens.ts and its desktop HLSL shader)
     ========================================================================================== */
  var FRINGE = [1.06, 1, 0.94];   // red sampled a little further out than green, blue a little less
  var REFRACT = 0.28;             // how strongly the slope bends: the glass's "thickness"
  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function dprNow() { return Math.min(2, Math.max(1, Math.round(global.devicePixelRatio || 1))); }

  /** Lens depth: the whole short half of a pill, only the outer 64 px of a large card. */
  function lensRadius(w, h) { return Math.min(Math.min(w, h) / 2, 64); }
  /** Magnification about the centre: 10 % on a small pill, 3 % on a large card. */
  function magnification(w, h) { return 1 + 0.03 + 0.07 * clamp01((160 - Math.min(w, h)) / 100); }

  /** Signed distance to a rounded rectangle centred at (cx, cy), half size (hx, hy), radius rr. */
  function rrSdf(x, y, cx, cy, hx, hy, rr) {
    var qx = Math.abs(x - cx) - (hx - rr);
    var qy = Math.abs(y - cy) - (hy - rr);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rr;
  }

  /** Light, shade and fringe at one point (outward normal nx, ny). */
  function lightAt(depth, u, nx, ny, o, i) {
    var facing = Math.max(0, nx * -0.45 + ny * -0.89);          // light from the top left
    var band = Math.exp(-Math.pow((u - 0.16) / 0.12, 2));       // just inside the rim
    var crescent = Math.pow(facing, 1.6) * band;
    var edge = Math.max(0, 1 - depth / 1.4);                    // a thin bright edge all round
    o.li[i] = Math.min(1, 0.9 * crescent + 0.5 * edge);
    var ring = Math.max(0, 1 - u / 0.12);
    var down = Math.max(0, ny);
    o.sh[i] = Math.min(0.75, ring * (0.25 + 0.5 * down) + down * Math.max(0, 1 - u / 0.35) * 0.3);
    o.fr[i] = Math.pow(Math.max(0, 1 - u / 0.3), 2);
  }

  /**
   * A lens for any shape given as a distance field sdf(x, y) (negative inside).
   * R = lens depth, short = the shape's short side (limits how far it samples),
   * mag(px, py) = extra offset for the magnification, normal(px, py, depth, grad) = optional
   * custom normal.
   */
  function lensSampler(sdf, R, short, mag, normal) {
    var small = clamp01((160 - short) / 100);
    function grad(f, x, y) { return [f(x + 1, y) - f(x - 1, y), f(x, y + 1) - f(x, y - 1)]; }
    return function (px, py, o, i) {
      var depth = -sdf(px, py);
      var a = clamp01(depth + 0.5);
      o.al[i] = a;
      if (a <= 0) { o.dx[i] = o.dy[i] = o.fr[i] = o.li[i] = o.sh[i] = 0; return; }
      var g = normal ? normal(px, py, depth, grad) : grad(sdf, px, py);
      var nl = Math.hypot(g[0], g[1]) || 1;
      var nx = g[0] / nl, ny = g[1] / nl;
      var u = clamp01(depth / R);
      var z = Math.sqrt(Math.max(0, 1 - (1 - u) * (1 - u)));     // round profile: a glass rod
      var slope = Math.min((1 - u) / Math.max(z, 0.12), 8);      // none in the middle, steep at the rim
      // Never further than the opposite edge: a small pill bends right across (mirrored), a large
      // card only gently at its rim. A soft limit (tanh), so the curve stays smooth up to it.
      var reach = Math.max(1, Math.min(short - depth - 4, (0.9 + 1.3 * small) * R));
      var raw = R * REFRACT * slope;
      var off = reach * Math.tanh(raw / reach);
      var m = mag(px, py, depth, nx, ny);
      o.dx[i] = -nx * off + m[0];
      o.dy[i] = -ny * off + m[1];
      lightAt(depth, u, nx, ny, o, i);
    };
  }

  /** The lens of a rectangular pane w x h with corner radius r. */
  function paneSampler(w, h, r) {
    var hx = w / 2, hy = h / 2;
    var rr = Math.min(r, hx, hy);
    var R = lensRadius(w, h);
    var m = magnification(w, h);
    var outline = function (x, y) { return rrSdf(x, y, hx, hy, hx, hy, rr); };
    // Is the lens deeper than the corner radius, the height lines run into a sharp inner corner:
    // the direction jumps along the diagonal and the picture creases there. So deeper inside the
    // direction comes from a field rounded by the lens depth; at the rim it stays the real edge.
    var rs = Math.min(Math.max(rr, R), hx, hy);
    var soft = function (x, y) { return rrSdf(x, y, hx, hy, hx, hy, rs); };
    var normal = settings.softCorners && rs > rr + 0.5 ? function (x, y, depth, grad) {
      var a = grad(outline, x, y), b = grad(soft, x, y);
      var s = clamp01(depth / Math.max(1, rr));
      var t = s * s * (3 - 2 * s);
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    } : null;
    return lensSampler(outline, R, Math.min(w, h), function (px, py) {
      return [(hx - px) * (1 - 1 / m), (hy - py) * (1 - 1 / m)];
    }, normal);
  }

  /* ==========================================================================================
     Maps: field -> PNGs (displacement per colour channel, light, shade, mask)
     ========================================================================================== */
  var canvas = null, ctx = null;
  function png(W, H, bytes) {
    if (!canvas) { canvas = doc.createElement("canvas"); ctx = canvas.getContext("2d"); }
    canvas.width = W; canvas.height = H;
    var img = ctx.createImageData(W, H);
    img.data.set(bytes);
    ctx.putImageData(img, 0, 0);
    return canvas.toDataURL();
  }

  /** Sample a lens over a w x h box and encode it. fine = a second map for 1/100 px precision. */
  function buildMaps(w, h, sampler, fine) {
    var dpr = dprNow();
    var W = Math.max(1, Math.round(w * dpr)), H = Math.max(1, Math.round(h * dpr)), n = W * H;
    var o = { dx: new Float32Array(n), dy: new Float32Array(n), fr: new Float32Array(n), li: new Float32Array(n), sh: new Float32Array(n), al: new Float32Array(n) };
    for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) sampler((x + 0.5) / dpr, (y + 0.5) / dpr, o, y * W + x);
    var fmax = 1 + 0.06 * Math.max(1, settings.fringe);
    var span = 1, i;
    for (i = 0; i < n; i++) span = Math.max(span, Math.abs(o.dx[i]) * fmax, Math.abs(o.dy[i]) * fmax);
    var disp = [], rest = [];
    for (var ch = 0; ch < 3; ch++) {
      var k = (FRINGE[ch] - 1) * settings.fringe;
      var a = new Uint8ClampedArray(n * 4), b = fine ? new Uint8ClampedArray(n * 4) : null;
      for (i = 0; i < n; i++) {
        var f = 1 + k * o.fr[i];
        for (var c = 0; c < 2; c++) {
          var exact = (127 * (c ? o.dy[i] : o.dx[i]) * f) / span;
          var cv = Math.round(exact);
          a[i * 4 + c] = 128 + cv;
          if (b) b[i * 4 + c] = Math.round(128 + 254 * (exact - cv));
        }
        a[i * 4 + 2] = 128; a[i * 4 + 3] = 255;
        if (b) { b[i * 4 + 2] = 128; b[i * 4 + 3] = 255; }
      }
      disp.push(png(W, H, a));
      if (b) rest.push(png(W, H, b));
    }
    var L = new Uint8ClampedArray(n * 4), S = new Uint8ClampedArray(n * 4), M = new Uint8ClampedArray(n * 4);
    for (i = 0; i < n; i++) {
      L[i * 4] = L[i * 4 + 1] = L[i * 4 + 2] = 255;
      L[i * 4 + 3] = Math.round(255 * o.li[i] * o.al[i]);
      S[i * 4 + 3] = Math.round(255 * o.sh[i] * o.al[i]);
      M[i * 4] = M[i * 4 + 1] = M[i * 4 + 2] = 255;
      M[i * 4 + 3] = Math.round(255 * o.al[i]);
    }
    return { w: w, h: h, disp: disp, rest: rest, light: png(W, H, L), shade: png(W, H, S), mask: png(W, H, M), span: span };
  }

  /**
   * Quality levels (measured; see README "Performance"):
   *   high     = like Orynex: two samples + a fine map per colour (12 displacements), light inside the filter
   *   balanced = one displacement per colour (3), light and shade as CSS layers
   *   fast     = one displacement without fringe, light and shade as CSS layers
   */
  var QUALITY = {
    high: { ss: true, fine: true, mono: false, overlay: false, sat: true },
    balanced: { ss: false, fine: false, mono: false, overlay: true, sat: false },
    fast: { ss: false, fine: false, mono: true, overlay: true, sat: false },
  };
  var autoLevel = "balanced";
  function level() { return settings.quality === "auto" ? autoLevel : settings.quality; }
  function Q() { return QUALITY[level()] || QUALITY.balanced; }

  /** The inside of one SVG filter. mask = transparent outside the shape (free-form shapes). */
  function filterBody(m, opt) {
    var img = function (href, res) {
      return '<feImage href="' + href + '" x="0" y="0" width="' + m.w + '" height="' + m.h + '" preserveAspectRatio="none" result="' + res + '"/>';
    };
    var scale = 2 * m.span;
    var dm = function (input, map, s, base, out) {
      return '<feDisplacementMap in="' + input + '" in2="' + map + '" scale="' + (s * settings.bend).toFixed(4) + '" data-og-base="' + base.toFixed(4) +
        '" xChannelSelector="R" yChannelSelector="G" result="' + out + '"/>';
    };
    var finish = function (bent) {
      // Light and shade do not depend on what is behind: as CSS layers they cost nothing per frame.
      if (opt.overlay) return opt.mask ? img(m.mask, "mask") + '<feComposite in="' + bent + '" in2="mask" operator="in"/>' : "";
      var t = img(m.shade, "shade") + '<feComposite in="shade" in2="' + bent + '" operator="over" result="shaded"/>';
      t += img(m.light, "light");
      t += '<feComposite in="light" in2="shaded" operator="arithmetic" k1="' + (0.9 * settings.gloss).toFixed(2) + '" k2="' + (0.45 * settings.gloss).toFixed(2) +
        '" k3="1" k4="0" data-og-shine="1" result="lit"/>';
      if (opt.mask) t += img(m.mask, "mask") + '<feComposite in="lit" in2="mask" operator="in"/>';
      return t;
    };
    if (opt.mono) return img(m.disp[1], "m1") + dm("SourceGraphic", "m1", scale, scale, "bent") + finish("bent");
    var offs = opt.ss ? [[0, 0], [1, 1]] : [[0, 0]];
    var s = offs.map(function (o, k) { return '<feOffset in="SourceGraphic" dx="' + o[0] + '" dy="' + o[1] + '" result="s' + k + '"/>'; }).join("");
    for (var i = 0; i < 3; i++) {
      s += img(m.disp[i], "m" + i);
      if (opt.fine) s += img(m.rest[i], "f" + i);
      for (var k = 0; k < offs.length; k++) {
        if (opt.fine) {
          s += dm("s" + k, "m" + i, scale, scale, "e" + i + k);
          s += dm("e" + i + k, "f" + i, scale / 127, scale / 127, "d" + i + k);
        } else s += dm("s" + k, "m" + i, scale, scale, "d" + i + k);
      }
      s += opt.ss
        ? '<feComposite in="d' + i + '0" in2="d' + i + '1" operator="arithmetic" k2="0.5" k3="0.5" result="d' + i + '"/>'
        : '<feOffset in="d' + i + '0" result="d' + i + '"/>';
      var rows = ["1 0 0 0 0", "0 1 0 0 0", "0 0 1 0 0"].map(function (row, j) { return j === i ? row : "0 0 0 0 0"; }).join(" ");
      s += '<feColorMatrix in="d' + i + '" type="matrix" values="' + rows + ' 0 0 0 1 0" result="c' + i + '"/>';
    }
    s += '<feComposite in="c0" in2="c1" operator="arithmetic" k2="1" k3="1" result="rg"/>';
    s += '<feComposite in="rg" in2="c2" operator="arithmetic" k2="1" k3="1" result="bent"/>';
    return s + finish("bent");
  }

  var holder = null;
  function addFilter(id, w, h, body) {
    if (!holder) {
      holder = doc.createElementNS(SVGNS, "svg");
      holder.setAttribute("width", "0"); holder.setAttribute("height", "0");
      holder.setAttribute("aria-hidden", "true");
      holder.setAttribute("focusable", "false");
      holder.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;pointer-events:none";
      doc.body.appendChild(holder);
    }
    var f = doc.createElementNS(SVGNS, "filter");
    var attrs = { filterUnits: "userSpaceOnUse", primitiveUnits: "userSpaceOnUse", x: 0, y: 0, width: w, height: h, "color-interpolation-filters": "sRGB" };
    f.setAttribute("id", id);
    for (var k in attrs) f.setAttribute(k, String(attrs[k]));
    f.innerHTML = body;
    holder.appendChild(f);
  }
  function removeFilter(id) {
    if (!holder) return;
    var el = holder.querySelector("#" + CSS.escape(id));
    if (el) el.remove();
  }
  function satTail() { return Q().sat ? " saturate(1.2)" : ""; }
  /** Light and shade as CSS layers (or none, when they sit inside the filter). */
  function setOverlay(el, maps) {
    var on = Q().overlay && maps;
    el.style.setProperty("--og-lmap", on ? "url(" + maps.light + ")" : "none");
    el.style.setProperty("--og-smap", on ? "url(" + maps.shade + ")" : "none");
  }

  /* ==========================================================================================
     Base CSS (injected once)
     ========================================================================================== */
  var CSS_TEXT = [
    ":root{--og-x:38%;--og-y:0%;--og-k:1;--og-tint:0.08;--og-tint-rgb:12 12 14;",
    "--og-lit:rgba(255,255,255,.22);--og-dark:rgba(0,0,0,.32);--og-rim:rgba(255,255,255,.16);--og-glow:rgba(255,255,255,.16);",
    "--og-gloss:rgb(255 255 255/calc(.11*var(--og-k)));--og-spot:rgb(255 255 255/calc(.08*var(--og-k)))}",
    "[data-og-theme=light]{--og-lit:rgba(255,255,255,.95);--og-dark:rgba(0,0,0,.08);--og-rim:rgba(255,255,255,.7);--og-glow:rgba(255,255,255,.5);",
    "--og-gloss:rgb(255 255 255/calc(.4*var(--og-k)));--og-spot:rgb(255 255 255/calc(.3*var(--og-k)));--og-tint-rgb:255 255 255}",
    ".og-glass{",
    "background-image:linear-gradient(112deg,transparent calc(var(--og-x) - 22%),var(--og-gloss) var(--og-x),transparent calc(var(--og-x) + 16%)),",
    "radial-gradient(90% 120% at var(--og-x) calc(var(--og-y) - 40%),var(--og-spot),transparent 60%),",
    "linear-gradient(rgb(var(--og-tint-rgb)/var(--og-tint)),rgb(var(--og-tint-rgb)/var(--og-tint)));",
    "box-shadow:inset 1.5px 1.5px 0 -.5px var(--og-lit),inset -1.5px -1.5px 0 -.5px var(--og-dark),inset 0 0 0 .5px var(--og-rim),inset 0 0 22px -8px var(--og-glow),0 14px 34px -16px rgba(0,0,0,.5);",
    "-webkit-backdrop-filter:blur(16px) saturate(1.6);backdrop-filter:blur(16px) saturate(1.6)}",
    ".og-lens .og-glass{backdrop-filter:var(--og-filter,blur(0px))}",
    ".og-glass::before,.og-glass::after{content:\"\";position:absolute;inset:0;border-radius:inherit;pointer-events:none;background:none 0 0/100% 100% no-repeat;display:none}",
    ".og-lens .og-glass::before{display:block;background-image:var(--og-smap,none)}",
    ".og-lens .og-glass::after{display:block;background-image:var(--og-lmap,none);opacity:min(1,calc(.9*var(--og-k)))}",
    "@media (prefers-reduced-transparency:reduce){.og-glass{--og-tint:.85}}",
  ].join("");
  function injectCss() {
    if (doc.getElementById("orynex-glass-css")) return;
    var s = doc.createElement("style");
    s.id = "orynex-glass-css";
    s.textContent = CSS_TEXT;
    (doc.head || doc.documentElement).appendChild(s);
  }

  /* ==========================================================================================
     Panes: OrynexGlass.attach(el)
     ========================================================================================== */
  var made = new Map();    // key -> { id, maps }
  var paneOf = new Map();  // element -> key
  var attached = new Set();
  var sizes = null;
  var fitTimer = 0;
  var dirty = new Set();

  function radiusOf(el, w, h) {
    var v = getComputedStyle(el).borderTopLeftRadius || "0";
    var n = parseFloat(v) || 0;
    return Math.round(/%\s*$/.test(v) ? (Math.min(w, h) * n) / 100 : n);
  }

  function fit(el) {
    if (!lensOn()) return;
    var w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
    if (w < 16 || h < 16 || w > 4096 || h > 4096) return;
    var r = radiusOf(el, w, h);
    var key = [w, h, r, dprNow(), settings.fringe.toFixed(2), settings.softCorners ? 1 : 0, level()].join("x");
    var m = made.get(key);
    if (!m) {
      lastHeavy = performance.now();
      var id = "og-" + key.replace(/\./g, "_");
      var q = Q();
      var maps = buildMaps(w, h, paneSampler(w, h, r), q.fine);
      addFilter(id, w, h, filterBody(maps, { ss: q.ss, fine: q.fine, mono: q.mono, overlay: q.overlay, mask: false }));
      m = { id: id, maps: { light: maps.light, shade: maps.shade } };
      made.set(key, m);
    }
    paneOf.set(el, key);
    // Refer to the filter only once it exists: a missing filter switches the whole backdrop-filter off.
    el.style.setProperty("--og-filter", "url(#" + m.id + ")" + satTail());
    setOverlay(el, m.maps);
  }

  /** Remove filters no element uses any more. */
  function sweep() {
    var used = new Set(paneOf.values());
    made.forEach(function (m, key) { if (!used.has(key)) { removeFilter(m.id); made.delete(key); } });
  }

  function refitAll() {
    attached.forEach(fit);
    sweep();
  }

  function refitSoon(els) {
    els.forEach(function (el) { dirty.add(el); });
    clearTimeout(fitTimer);
    fitTimer = setTimeout(function () {
      dirty.forEach(function (el) { if (attached.has(el)) fit(el); });
      dirty.clear();
      sweep();
    }, 120);
  }

  function applyRootClass() { doc.documentElement.classList.toggle("og-lens", lensOn()); }

  /** Put the lens on one element. Returns { update(), detach() }. */
  function attach(el) {
    if (!el || attached.has(el)) return handle(el);
    injectCss();
    applyRootClass();
    startPointer();
    if (getComputedStyle(el).position === "static") el.style.position = "relative";
    el.classList.add("og-glass");
    attached.add(el);
    if (!sizes) sizes = new ResizeObserver(function (entries) { refitSoon(entries.map(function (e) { return e.target; })); });
    sizes.observe(el);
    fit(el);
    startMeter();
    return handle(el);
  }
  function handle(el) {
    return { element: el, update: function () { fit(el); sweep(); }, detach: function () { detach(el); } };
  }
  function detach(el) {
    if (!attached.has(el)) return;
    attached.delete(el);
    if (sizes) sizes.unobserve(el);
    el.classList.remove("og-glass");
    ["--og-filter", "--og-lmap", "--og-smap"].forEach(function (p) { el.style.removeProperty(p); });
    paneOf.delete(el);
    sweep();
  }

  /** Attach every element matching selector now and whenever one appears later. */
  var watching = null;
  function attachAll(selector) {
    selector = selector || "[data-orynex-glass]";
    var scan = function () { doc.querySelectorAll(selector).forEach(function (el) { attach(el); }); };
    var go = function () {
      scan();
      if (watching) return;
      var queued = 0;
      watching = new MutationObserver(function () {
        if (queued) return;
        queued = requestAnimationFrame(function () {
          queued = 0;
          scan();
          attached.forEach(function (el) { if (!el.isConnected) detach(el); });
        });
      });
      watching.observe(doc.body, { childList: true, subtree: true });
    };
    if (doc.body) go(); else doc.addEventListener("DOMContentLoaded", go, { once: true });
  }

  /* ==========================================================================================
     Gloss band leaning towards the pointer (a fifth of the way, one update per frame)
     ========================================================================================== */
  var pointerOn = false;
  function startPointer() {
    if (pointerOn || !settings.followPointer) return;
    pointerOn = true;
    if (global.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    var frame = 0, at = [38, 0], root = doc.documentElement;
    global.addEventListener("pointermove", function (e) {
      at = [38 + (clamp01(e.clientX / innerWidth) * 100 - 38) * 0.2, clamp01(e.clientY / innerHeight) * 20];
      if (frame) return;
      frame = requestAnimationFrame(function () {
        frame = 0;
        root.style.setProperty("--og-x", at[0].toFixed(1) + "%");
        root.style.setProperty("--og-y", at[1].toFixed(1) + "%");
      });
    }, { passive: true });
  }

  /* ==========================================================================================
     Auto quality: start balanced, drop to fast once if the page stays under 45 fps
     ========================================================================================== */
  var meterOn = false, fpsNow = 0, lastHeavy = 0;
  function startMeter() {
    if (meterOn) return;
    meterOn = true;
    var frames = 0, last = performance.now(), samples = [];
    doc.addEventListener("visibilitychange", function () { last = performance.now(); frames = 0; samples.length = 0; });
    (function tick(now) {
      frames++;
      if (now - last >= 1000) {
        fpsNow = Math.round((frames * 1000) / (now - last));
        frames = 0; last = now;
        // Do not judge while maps are being built (the page is busy then, not slow).
        var settled = !api.busy && now - lastHeavy > 2000;
        if (settings.quality === "auto" && autoLevel === "balanced" && lensOn() && attached.size && settled) {
          samples.push(fpsNow);
          if (samples.length >= 3) {
            var avg = samples.reduce(function (a, b) { return a + b; }, 0) / samples.length;
            samples.length = 0;
            if (avg < 45) {
              autoLevel = "fast";
              refitAll();
              global.dispatchEvent(new CustomEvent("orynexglass:quality", { detail: { level: "fast", fps: avg } }));
            }
          }
        } else samples.length = 0;
      }
      requestAnimationFrame(tick);
    })(last);
  }

  /** Change settings; every lens follows at once. */
  function configure(opts) {
    opts = opts || {};
    var rebuild = false;
    if ("fringe" in opts && opts.fringe !== settings.fringe) rebuild = true;
    if ("softCorners" in opts && !!opts.softCorners !== settings.softCorners) rebuild = true;
    if ("quality" in opts && opts.quality !== settings.quality) { rebuild = true; if (opts.quality === "auto") autoLevel = "balanced"; }
    for (var k in opts) if (k in settings) settings[k] = k === "softCorners" || k === "enabled" || k === "followPointer" ? !!opts[k] : opts[k];
    doc.documentElement.style.setProperty("--og-k", Number(settings.gloss).toFixed(2));
    doc.querySelectorAll("filter feDisplacementMap[data-og-base]").forEach(function (d) {
      d.setAttribute("scale", (Number(d.getAttribute("data-og-base")) * settings.bend).toFixed(4));
    });
    doc.querySelectorAll("filter [data-og-shine]").forEach(function (c) {
      c.setAttribute("k1", (0.9 * settings.gloss).toFixed(2));
      c.setAttribute("k2", (0.45 * settings.gloss).toFixed(2));
    });
    applyRootClass();
    if (rebuild) {
      refitAll();
      global.dispatchEvent(new CustomEvent("orynexglass:quality", { detail: { level: level() } }));
    } else if ("enabled" in opts && lensOn()) refitAll();
    return api.settings;
  }

  /* ==========================================================================================
     WebGL: OrynexGlass.webgl(canvas, options) — the lens on the graphics card
     ========================================================================================== */
  var MAX_SHAPES = 12;
  var VS = "attribute vec2 a; void main(){ gl_Position = vec4(a, 0.0, 1.0); }";
  var FS = [
    "precision highp float;",
    "uniform sampler2D src;",
    "uniform vec2 res;        // canvas, device px",
    "uniform float dpr;",
    "uniform vec4 srcRect;    // where the source lies: x, y, width, height (CSS px)",
    "uniform vec4 shp[" + MAX_SHAPES + "]; // centre x, y, half width, half height (CSS px)",
    "uniform vec4 shq[" + MAX_SHAPES + "]; // corner radius, merge (k), -, -",
    "uniform int count;",
    "uniform float strength, gloss, fringeK, soft;",
    "uniform vec4 tint;",
    "float rrect(vec2 p, vec2 c, vec2 h, float r) { vec2 q = abs(p - c) - (h - r); return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }",
    "float smin(float a, float b, float k) { if (k <= 0.0) return min(a, b); float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }",
    "float field(vec2 p, float useSoft) {",
    "  float d = 1e5;",
    "  for (int i = 0; i < " + MAX_SHAPES + "; i++) {",
    "    if (i >= count) break;",
    "    vec4 a = shp[i]; vec4 b = shq[i];",
    "    float s = min(a.z, a.w); float r = min(b.x, s); float rs = min(max(r, min(s, 64.0)), s);",
    "    d = smin(d, rrect(p, a.xy, a.zw, mix(r, rs, useSoft)), b.y);",
    "  }",
    "  return d;",
    "}",
    "vec3 tap(vec2 q) { vec2 uv = (q - srcRect.xy) / srcRect.zw; return texture2D(src, vec2(uv.x, 1.0 - uv.y)).rgb; }",
    "float tanh1(float x) { float e = exp(2.0 * clamp(x, -10.0, 10.0)); return (e - 1.0) / (e + 1.0); }",
    "void main() {",
    "  vec2 p = vec2(gl_FragCoord.x, res.y - gl_FragCoord.y) / dpr;",
    "  vec3 back = tap(p);",
    "  float depth = -field(p, 0.0);",
    "  float a = clamp(depth + 0.5, 0.0, 1.0);",
    "  if (a <= 0.0) { gl_FragColor = vec4(back, 1.0); return; }",
    "  vec4 na = shp[0]; vec4 nb = shq[0]; float best = 1e5;",
    "  for (int i = 0; i < " + MAX_SHAPES + "; i++) {",
    "    if (i >= count) break;",
    "    float di = rrect(p, shp[i].xy, shp[i].zw, min(shq[i].x, min(shp[i].z, shp[i].w)));",
    "    if (di < best) { best = di; na = shp[i]; nb = shq[i]; }",
    "  }",
    "  vec2 e = vec2(1.0, 0.0);",
    "  vec2 g = vec2(field(p + e.xy, 0.0) - field(p - e.xy, 0.0), field(p + e.yx, 0.0) - field(p - e.yx, 0.0));",
    "  if (soft > 0.5) {",
    "    vec2 gs = vec2(field(p + e.xy, 1.0) - field(p - e.xy, 1.0), field(p + e.yx, 1.0) - field(p - e.yx, 1.0));",
    "    g = mix(g, gs, smoothstep(0.0, max(1.0, min(nb.x, min(na.z, na.w))), depth));",
    "  }",
    "  vec2 n = g / max(length(g), 1e-5);",
    "  float shortSide = 2.0 * min(na.z, na.w);",
    "  float R = min(shortSide * 0.5, 64.0);",
    "  float u = clamp(depth / R, 0.0, 1.0);",
    "  float z = sqrt(max(0.0, 1.0 - (1.0 - u) * (1.0 - u)));",
    "  float slope = min((1.0 - u) / max(z, 0.12), 8.0);",
    "  float small = clamp((160.0 - shortSide) / 100.0, 0.0, 1.0);",
    "  float reach = max(1.0, min(shortSide - depth - 4.0, (0.9 + 1.3 * small) * R));",
    "  float off = reach * tanh1(0.28 * R * slope * strength / reach);",
    "  float m = 1.03 + 0.07 * small;",
    "  vec2 dd = -n * off + (na.xy - p) * (1.0 - 1.0 / m);",
    "  float fr = pow(clamp(1.0 - u / 0.3, 0.0, 1.0), 2.0) * fringeK;",
    "  vec3 col = vec3(tap(p + dd * (1.0 + 0.06 * fr)).r, tap(p + dd).g, tap(p + dd * (1.0 - 0.06 * fr)).b);",
    "  col = mix(col, tint.rgb, tint.a);",
    "  float facing = clamp(dot(n, vec2(-0.45, -0.89)), 0.0, 1.0);",
    "  float band = exp(-pow((u - 0.16) / 0.12, 2.0));",
    "  float light = min(1.0, 0.9 * pow(facing, 1.6) * band + 0.5 * clamp(1.0 - depth / 1.4, 0.0, 1.0));",
    "  float ring = clamp(1.0 - u / 0.12, 0.0, 1.0);",
    "  float shade = min(0.75, ring * (0.25 + 0.5 * max(0.0, n.y)) + max(0.0, n.y) * clamp(1.0 - u / 0.35, 0.0, 1.0) * 0.3);",
    "  col *= 1.0 - shade;",
    "  col = clamp(col + light * gloss * (0.45 + 0.9 * col), 0.0, 1.0);",
    "  gl_FragColor = vec4(mix(back, col, a), 1.0);",
    "}",
  ].join("\n");

  /**
   * options:
   *   source      HTMLImageElement | HTMLCanvasElement | HTMLVideoElement | ImageBitmap (same origin or CORS)
   *   shapes      [{ x, y, width, height, radius, merge }]  — x/y = centre, CSS px inside the canvas
   *   fit         "cover" (default) | "fill"
   *   overscan    1 = exact cover; > 1 leaves room to pan (setPan)
   *   dynamic     re-upload the source every frame (true for <video> automatically)
   *   tint        [r, g, b, a] in 0..1 laid into the glass (readability)
   *   onFrame     function(time, glass) called before every frame drawn; return true to keep animating
   *   animate     keep drawing every frame while visible (default: only when something changed)
   *   bend, gloss, fringe, softCorners — per-instance overrides of the global settings
   */
  function webgl(cv, options) {
    options = options || {};
    var gl = cv.getContext("webgl", { alpha: false, antialias: false, premultipliedAlpha: false, powerPreference: "high-performance" });
    if (!gl) return null;
    function sh(type, src) {
      var s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error("OrynexGlass shader: " + gl.getShaderInfoLog(s));
      return s;
    }
    var prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error("OrynexGlass link: " + gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, "a");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    var U = {};
    ["src", "res", "dpr", "srcRect", "shp", "shq", "count", "strength", "gloss", "fringeK", "soft", "tint"].forEach(function (n) { U[n] = gl.getUniformLocation(prog, n); });
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.uniform1i(U.src, 0);
    var dbg = gl.getExtension("WEBGL_debug_renderer_info");
    var renderer = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));

    var source = null, uploaded = false, W = 0, H = 0, dpr = 1, pan = [0, 0];
    var visible = true, raf = 0, destroyed = false;
    var shp = new Float32Array(MAX_SHAPES * 4), shq = new Float32Array(MAX_SHAPES * 4);
    var self = {
      gl: gl, canvas: cv, renderer: renderer,
      shapes: (options.shapes || []).slice(),
      options: options,
      setSource: function (s, dynamic) { source = s; options.dynamic = !!dynamic; uploaded = false; self.invalidate(); },
      setPan: function (x, y) { pan = [x, y]; self.invalidate(); },
      /** Index of the topmost shape under (x, y) in CSS px of the canvas, or -1. */
      hit: function (x, y) {
        for (var i = self.shapes.length - 1; i >= 0; i--) {
          var s = self.shapes[i], hx = s.width / 2, hy = s.height / 2;
          if (rrSdf(x, y, s.x, s.y, hx, hy, Math.min(s.radius == null ? Math.min(hx, hy) : s.radius, hx, hy)) < 0) return i;
        }
        return -1;
      },
      invalidate: function () { if (!raf && !drawing && visible && !destroyed) raf = requestAnimationFrame(draw); },
      render: function () { draw(performance.now()); },
      destroy: function () { destroyed = true; if (raf) cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); },
    };
    var isVideo = function () { return global.HTMLVideoElement && source instanceof HTMLVideoElement; };
    function size() {
      var r = cv.getBoundingClientRect();
      dpr = Math.min(2, global.devicePixelRatio || 1);
      W = Math.max(1, Math.round(r.width)); H = Math.max(1, Math.round(r.height));
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      gl.viewport(0, 0, cv.width, cv.height);
      self.invalidate();
    }
    function srcSize() {
      if (!source) return [1, 1];
      return [source.videoWidth || source.naturalWidth || source.width || 1, source.videoHeight || source.naturalHeight || source.height || 1];
    }
    var drawing = false;
    function draw(now) {
      raf = 0;
      if (destroyed) return;
      drawing = true;
      // onFrame may move shapes or the pan; returning true asks for the next frame too.
      var more = options.onFrame ? !!options.onFrame(now, self) : false;
      drawing = false;
      if (!source) return;
      if (isVideo() && source.readyState < 2) { self.invalidate(); return; }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      if (!uploaded || options.dynamic || isVideo()) {
        try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source); uploaded = true; }
        catch (err) { console.error("OrynexGlass: cannot read the source (cross-origin without CORS?)", err); return; }
      }
      var ss = srcSize(), rect;
      if (options.fit === "fill") rect = [pan[0], pan[1], W, H];
      else {
        var k = Math.max(W / ss[0], H / ss[1]) * (options.overscan || 1);
        var dw = ss[0] * k, dh = ss[1] * k;
        var mx = (dw - W) / 2, my = (dh - H) / 2;
        rect = [-mx + Math.max(-mx, Math.min(mx, pan[0])), -my + Math.max(-my, Math.min(my, pan[1])), dw, dh];
      }
      var n = Math.min(MAX_SHAPES, self.shapes.length);
      shp.fill(0); shq.fill(0);
      for (var i = 0; i < n; i++) {
        var s = self.shapes[i], hx = s.width / 2, hy = s.height / 2;
        shp.set([s.x, s.y, hx, hy], i * 4);
        shq.set([s.radius == null ? Math.min(hx, hy) : s.radius, s.merge || 0, 0, 0], i * 4);
      }
      var opt = function (k) { return k in options ? options[k] : settings[k]; };
      gl.uniform2f(U.res, cv.width, cv.height);
      gl.uniform1f(U.dpr, dpr);
      gl.uniform4f(U.srcRect, rect[0], rect[1], rect[2], rect[3]);
      gl.uniform4fv(U.shp, shp);
      gl.uniform4fv(U.shq, shq);
      gl.uniform1i(U.count, n);
      gl.uniform1f(U.strength, opt("bend"));
      gl.uniform1f(U.gloss, opt("gloss"));
      gl.uniform1f(U.fringeK, opt("fringe"));
      gl.uniform1f(U.soft, opt("softCorners") ? 1 : 0);
      var t = options.tint || [0, 0, 0, 0];
      gl.uniform4f(U.tint, t[0], t[1], t[2], t[3]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (more || options.animate || options.dynamic || isVideo()) self.invalidate();
    }
    var ro = new ResizeObserver(size);
    ro.observe(cv);
    var io = new IntersectionObserver(function (e) { visible = e[0].isIntersecting; self.invalidate(); });
    io.observe(cv);
    doc.addEventListener("visibilitychange", function () { self.invalidate(); });
    size();
    if (options.source) self.setSource(options.source, options.dynamic);
    return self;
  }

  /* ==========================================================================================
     Public API
     ========================================================================================== */
  var api = {
    version: VERSION,
    /** True when page content can really bend (SVG lens); otherwise attach() gives frosted glass. */
    supported: CHROMIUM,
    attach: attach,
    detach: detach,
    attachAll: attachAll,
    configure: configure,
    refresh: refitAll,
    webgl: webgl,
    get settings() { var o = {}; for (var k in settings) o[k] = settings[k]; return o; },
    get level() { return level(); },
    get fps() { return fpsNow; },
    /** Set true while doing heavy work, so auto quality does not misjudge the page. */
    busy: false,
    /** Building blocks for custom shapes (used by the demo's merging drops). */
    advanced: {
      rrSdf: rrSdf, lensSampler: lensSampler, paneSampler: paneSampler, buildMaps: buildMaps,
      filterBody: function (m, opt) { var q = Q(); opt = opt || {}; return filterBody(m, { ss: false, fine: false, mono: q.mono, overlay: q.overlay, mask: !!opt.mask }); },
      addFilter: addFilter, removeFilter: removeFilter, setOverlay: setOverlay, satTail: satTail,
      magnification: magnification, lensRadius: lensRadius, injectCss: injectCss,
      get lensOn() { return lensOn(); },
    },
  };
  global.OrynexGlass = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : this);
