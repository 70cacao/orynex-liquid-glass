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
 *                                    Chromium (Chrome, Edge, Opera, Brave, Arc, Samsung Internet; desktop
 *                                    and Android): SVG filter inside `backdrop-filter`. Safari, iPhone and
 *                                    iPad: the same filter over a live copy of the page behind the glass
 *                                    ("mirror" mode). Firefox gets a clean frosted fallback — or, if the
 *                                    element names an <img>/<video>/<canvas> behind it
 *                                    (data-orynex-backdrop), the same lens on that picture through WebGL.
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
  var BUILD = "2026-12-19.6";   // which file a phone really runs (caches!)

  /* ==========================================================================================
     Can this browser run SVG filters inside backdrop-filter? Only Chromium does.
     ========================================================================================== */
  var nav = global.navigator || {};
  var ua = nav.userAgent || "";
  var uad = nav.userAgentData || null;
  var brands = (uad && uad.brands) || [];
  var mq = function (q) { return !!(global.matchMedia && matchMedia(q).matches); };
  // Engine first, by feature: only Blink ships navigator.userAgentData with a "Chromium" brand (Chrome,
  // Edge, Samsung Internet, Opera, Brave, Vivaldi, Android WebView — desktop and Android alike). It is
  // missing on plain http:// pages (secure contexts only), so the user agent string stays as a fallback.
  // iOS browsers are all WebKit, whatever their name (CriOS, EdgiOS, ...).
  var BLINK = brands.some(function (b) { return /Chromium/.test(b.brand); }) ||
    (/Chrome\/\d+/.test(ua) && !/CriOS|EdgiOS|FxiOS|OPiOS|Opera Mini/.test(ua));
  // Then the property itself: an engine that cannot parse url() in backdrop-filter certainly cannot run it.
  var CAN_URL = !(global.CSS && CSS.supports) || CSS.supports("backdrop-filter", "url(#og)") || CSS.supports("-webkit-backdrop-filter", "url(#og)");
  var CHROMIUM = BLINK && CAN_URL;
  // Phones and tablets: a touch screen without a mouse (also Android tablets that send a desktop user agent).
  var MOBILE = !!(uad && uad.mobile) || /Android|Mobi/.test(ua) || (mq("(pointer: coarse)") && !mq("(any-pointer: fine)"));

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
    mapScale: 2,          // resolution of the lens maps per CSS px, at most the screen's (phones: 3 brings nothing visible)
    webglBackdrop: "auto",// elements with a backdrop source: "auto" = WebGL where the SVG lens can't run | "always" | "never"
    // mirror: "auto"     — added by the Safari / iPhone / iPad block below
  };
  var lensOn = function () { return CHROMIUM && !IOS && settings.enabled && settings.mirror !== true; };   // mirror hook (IOS: below)

  /* ==========================================================================================
     The lens (same maths as Orynex' lens.ts and its desktop HLSL shader)
     ========================================================================================== */
  var FRINGE = [1.06, 1, 0.94];   // red sampled a little further out than green, blue a little less
  var REFRACT = 0.28;             // how strongly the slope bends: the glass's "thickness"
  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  // Map resolution: the screen's pixel ratio, capped by settings.mapScale (default 2). Phones report 2.6–3.5;
  // the maps are smooth fields that the browser scales up, so 2 looks the same there and costs 2.25x less
  // than 3 to compute (measured on the demo at DPR 3: mean difference 0.4 of 255, not visible).
  function dprNow() { return Math.min(Math.max(1, Number(settings.mapScale) || 2), Math.max(1, Math.round(global.devicePixelRatio || 1))); }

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

  /** Sample a lens over a w x h box and encode it. fine = a second map for 1/100 px precision.
   *  scale = map pixels per CSS px (default: the screen's, capped by settings.mapScale).
   *  bbox = encode for a filter in objectBoundingBox units (mirror mode; default: whenever mirror mode is on). */
  function buildMaps(w, h, sampler, fine, scale, bbox) {
    if (bbox === undefined) bbox = mirrorOn();
    var dpr = scale > 0 ? Math.min(scale, dprNow()) : dprNow();
    var W = Math.max(1, Math.round(w * dpr)), H = Math.max(1, Math.round(h * dpr)), n = W * H;
    var o = { dx: new Float32Array(n), dy: new Float32Array(n), fr: new Float32Array(n), li: new Float32Array(n), sh: new Float32Array(n), al: new Float32Array(n) };
    for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) sampler((x + 0.5) / dpr, (y + 0.5) / dpr, o, y * W + x);
    var fmax = 1 + 0.06 * Math.max(1, settings.fringe);
    var span = 1, i;
    for (i = 0; i < n; i++) span = Math.max(span, Math.abs(o.dx[i]) * fmax, Math.abs(o.dy[i]) * fmax);
    // In objectBoundingBox units one displacement scale means scale x width across and scale x height down,
    // so each axis is normalised to its own span (both at least the real span: nothing clips).
    var mn = Math.min(w, h), spans = bbox ? [span * w / mn, span * h / mn] : [span, span];
    var disp = [], rest = [];
    for (var ch = 0; ch < 3; ch++) {
      var k = (FRINGE[ch] - 1) * settings.fringe;
      var a = new Uint8ClampedArray(n * 4), b = fine ? new Uint8ClampedArray(n * 4) : null;
      for (i = 0; i < n; i++) {
        var f = 1 + k * o.fr[i];
        for (var c = 0; c < 2; c++) {
          var exact = (127 * (c ? o.dy[i] : o.dx[i]) * f) / spans[c];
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
    return { w: w, h: h, disp: disp, rest: rest, light: png(W, H, L), shade: png(W, H, S), mask: png(W, H, M), span: span, bbox: !!bbox };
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
    // lean = fast, and big or surplus elements turn frosted (see overBudget): for slow phones.
    lean: { ss: false, fine: false, mono: true, overlay: true, sat: false, lean: true },
  };
  var autoLevel = "balanced";
  function level() { return settings.quality === "auto" ? autoLevel : settings.quality; }
  function Q() { return QUALITY[level()] || QUALITY.balanced; }

  /** The inside of one SVG filter. mask = transparent outside the shape (free-form shapes). */
  function filterBody(m, opt) {
    // m.bbox (mirror mode): every length relative to the element's box. The real iPhone (iOS 27) places a
    // userSpaceOnUse filter region somewhere else and then draws nothing; objectBoundingBox works there.
    var bw = m.bbox ? 1 : m.w, bh = m.bbox ? 1 : m.h;
    var img = function (href, res) {
      return '<feImage href="' + href + '" x="0" y="0" width="' + bw + '" height="' + bh + '" preserveAspectRatio="none" result="' + res + '"/>';
    };
    var scale = m.bbox ? 2 * m.span / Math.min(m.w, m.h) : 2 * m.span;
    var dm = function (input, map, s, base, out) {
      return '<feDisplacementMap in="' + input + '" in2="' + map + '" scale="' + (s * settings.bend).toFixed(6) + '" data-og-base="' + base.toFixed(6) +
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
    var offs = opt.ss ? [[0, 0], m.bbox ? [1 / m.w, 1 / m.h] : [1, 1]] : [[0, 0]];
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
  function addFilter(id, w, h, body, bbox) {
    if (bbox === undefined) bbox = mirrorOn();   // must match buildMaps / filterBody
    if (!holder) {
      holder = doc.createElementNS(SVGNS, "svg");
      holder.setAttribute("width", "0"); holder.setAttribute("height", "0");
      holder.setAttribute("aria-hidden", "true");
      holder.setAttribute("focusable", "false");
      holder.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;pointer-events:none";
      doc.body.appendChild(holder);
    }
    var f = doc.createElementNS(SVGNS, "filter");
    var attrs = bbox
      ? { filterUnits: "objectBoundingBox", primitiveUnits: "objectBoundingBox", x: 0, y: 0, width: 1, height: 1, "color-interpolation-filters": "sRGB" }
      : { filterUnits: "userSpaceOnUse", primitiveUnits: "userSpaceOnUse", x: 0, y: 0, width: w, height: h, "color-interpolation-filters": "sRGB" };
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
    // Over budget (phones, "lean"): frosted glass. Drawn by WebGL: the canvas brings its own light.
    ".og-lens .og-glass.og-frosted,.og-lens .og-glass.og-has-gl{-webkit-backdrop-filter:blur(16px) saturate(1.6);backdrop-filter:blur(16px) saturate(1.6)}",
    ".og-lens .og-glass.og-frosted::before,.og-lens .og-glass.og-frosted::after,.og-glass.og-has-gl::before,.og-glass.og-has-gl::after{display:none}",
    ".og-glass.og-has-gl{isolation:isolate}",
    ".og-gl{position:absolute;left:0;top:0;width:100%;height:100%;border-radius:inherit;pointer-events:none;z-index:-1;display:block}",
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

  /**
   * Lens budget: the lens costs GPU time in proportion to its area x pixel ratio², every frame the content
   * behind it moves. On phones (quality "auto") a pane larger than 35 % of the screen stays frosted glass;
   * at the "lean" level so does anything above 12 % of the screen, and at most six elements keep the lens
   * (the smallest ones).
   */
  function overBudget(w, h) {
    var view = Math.max(1, global.innerWidth * global.innerHeight), a = w * h;
    if (settings.quality === "auto" && MOBILE && a > 0.35 * view) return true;
    if (!Q().lean) return false;
    if (a > 0.12 * view) return true;
    var areas = [];
    attached.forEach(function (e) { if (!glPanes.has(e)) areas.push(Math.round(e.offsetWidth) * Math.round(e.offsetHeight)); });
    areas.sort(function (x, y) { return x - y; });
    return areas.length > 6 && a > areas[5];
  }
  function unlens(el, frosted) {
    mirrorUnmount(el);   // mirror hook: over budget or drawn by WebGL = no page copy either
    el.classList.toggle("og-frosted", !!frosted);
    el.style.removeProperty("--og-filter");
    setOverlay(el, null);
    paneOf.delete(el);
  }

  function fit(el) {
    if (!lensOn() && !mirrorOn()) return;   // mirror hook
    if (glPanes.has(el)) { unlens(el, false); return; }   // drawn by WebGL instead (backdrop elements)
    var w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
    if (w < 16 || h < 16 || w > 4096 || h > 4096) return;
    if (overBudget(w, h)) { unlens(el, true); return; }
    el.classList.remove("og-frosted");
    var r = radiusOf(el, w, h);
    var key = [w, h, r, dprNow(), settings.fringe.toFixed(2), settings.softCorners ? 1 : 0, level() === "lean" ? "fast" : level(), mirrorOn() ? "bb" : "us"].join("x");   // bb: mirror hook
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
    if (mirrorOn()) mirrorUse(el, m.id);   // mirror hook: Safari / iPhone / iPad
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

  function applyRootClass() {
    doc.documentElement.classList.toggle("og-lens", lensOn());
    doc.documentElement.classList.toggle("og-mirror-on", mirrorOn());   // mirror hook
  }

  /**
   * Put the lens on one element. Returns { update(), detach() }.
   * options.backdrop (or the attribute data-orynex-backdrop="#id"): an <img>, <video> or <canvas> that lies
   * behind the element. Where the SVG lens can't run (Firefox, Safari), that source is bent with WebGL.
   */
  function attach(el, options) {
    if (!el) return handle(el);
    if (options && options.backdrop) backdrops.set(el, options);
    if (attached.has(el)) { glSync(el); return handle(el); }
    injectCss();
    applyRootClass();
    startPointer();
    if (getComputedStyle(el).position === "static") el.style.position = "relative";
    el.classList.add("og-glass");
    attached.add(el);
    if (!sizes) {
      sizes = new ResizeObserver(function (entries) { refitSoon(entries.map(function (e) { return e.target; })); });
      // The lens budget depends on the screen size (phones turning, the URL bar folding away).
      global.addEventListener("resize", function () { if (MOBILE) refitSoon(Array.from(attached)); }, { passive: true });
    }
    sizes.observe(el);
    glSync(el);
    fit(el);
    startMeter();
    return handle(el);
  }
  function handle(el) {
    return {
      element: el,
      update: function () {
        glSync(el); fit(el); sweep();
        var p = glPanes.get(el);
        if (p) p.glass.setSource(p.src, p.opts.dynamic);   // the backdrop canvas was redrawn: upload it again
      },
      detach: function () { detach(el); },
    };
  }
  function detach(el) {
    if (!attached.has(el)) return;
    attached.delete(el);
    if (sizes) sizes.unobserve(el);
    glOff(el);
    el.classList.remove("og-glass", "og-frosted");
    mirrorUnmount(el);   // mirror hook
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
  var meterOn = false, fpsNow = 0, lastHeavy = 0, recovered = false;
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
        // balanced -> fast below 45 fps; fast -> lean below 28 fps (a 30 Hz battery saver alone does not trigger
        // it). lean -> fast once more if the page then runs at 50+ fps for 5 s: the start was slow (copies and
        // maps being built on a phone), not the page. [next level, threshold, seconds, down?]
        var next = autoLevel === "balanced" ? ["fast", 45, 3, true] : autoLevel === "fast" ? ["lean", 28, 3, true]
          : autoLevel === "lean" && !recovered ? ["fast", 50, 5, false] : null;
        if (settings.quality === "auto" && next && (lensOn() || mirrorOn()) && paneOf.size && settled) {   // mirror hook
          samples.push(fpsNow);
          if (samples.length >= next[2]) {
            var avg = samples.reduce(function (a, b) { return a + b; }, 0) / samples.length;
            samples.length = 0;
            if (next[3] ? avg < next[1] : avg >= next[1]) {
              if (!next[3]) recovered = true;
              autoLevel = next[0];
              lastHeavy = now;
              refitAll();
              global.dispatchEvent(new CustomEvent("orynexglass:quality", { detail: { level: autoLevel, fps: avg } }));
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
    if ("mapScale" in opts && opts.mapScale !== settings.mapScale) rebuild = true;
    if ("quality" in opts && opts.quality !== settings.quality) { rebuild = true; if (opts.quality === "auto") { autoLevel = "balanced"; recovered = false; } }
    for (var k in opts) if (k in settings) settings[k] = k === "softCorners" || k === "enabled" || k === "followPointer" ? !!opts[k] : opts[k];
    doc.documentElement.style.setProperty("--og-k", Number(settings.gloss).toFixed(2));
    doc.querySelectorAll("filter feDisplacementMap[data-og-base]").forEach(function (d) {
      d.setAttribute("scale", (Number(d.getAttribute("data-og-base")) * settings.bend).toFixed(6));
    });
    doc.querySelectorAll("filter [data-og-shine]").forEach(function (c) {
      c.setAttribute("k1", (0.9 * settings.gloss).toFixed(2));
      c.setAttribute("k2", (0.45 * settings.gloss).toFixed(2));
    });
    applyRootClass();
    attached.forEach(glSync);   // WebGL panes follow enabled / webglBackdrop / bend / gloss / fringe
    mirrorConfigure();   // mirror hook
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
    // Older phone GPUs (e.g. Mali-400) have no highp in fragment shaders: fall back instead of failing to compile.
    "#ifdef GL_FRAGMENT_PRECISION_HIGH",
    "precision highp float;",
    "#else",
    "precision mediump float;",
    "#endif",
    "uniform sampler2D src;",
    "uniform vec2 res;        // canvas, device px",
    "uniform float dpr;",
    "uniform vec4 srcRect;    // where the source lies: x, y, width, height (CSS px)",
    "uniform vec4 shp[" + MAX_SHAPES + "]; // centre x, y, half width, half height (CSS px)",
    "uniform vec4 shq[" + MAX_SHAPES + "]; // corner radius, merge (k), -, -",
    "uniform int count;",
    "uniform float strength, gloss, fringeK, soft;",
    "uniform vec4 tint;",
    "uniform float clear;     // 1 = transparent outside the shape and outside the source (glass on an element)",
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
    "float tanh1(float x) { float e = exp(2.0 * clamp(x, -5.0, 5.0)); return (e - 1.0) / (e + 1.0); }",
    "void main() {",
    "  vec2 p = vec2(gl_FragCoord.x, res.y - gl_FragCoord.y) / dpr;",
    "  vec3 back = tap(p);",
    "  float depth = -field(p, 0.0);",
    "  float a = clamp(depth + 0.5, 0.0, 1.0);",
    "  if (a <= 0.0) { gl_FragColor = vec4(back, 1.0 - clear); return; }",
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
    "  vec2 sp = (p - srcRect.xy) / srcRect.zw;",
    "  vec2 inSrc = clamp(min(sp, 1.0 - sp) * srcRect.zw + 0.5, 0.0, 1.0);   // 1 inside the source, soft 1 px edge",
    "  gl_FragColor = clear > 0.5 ? vec4(col, a * inSrc.x * inSrc.y) : vec4(mix(back, col, a), 1.0);",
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
   *   sourceRect  function(W, H, [srcW, srcH]) -> [x, y, width, height]: where the source lies, CSS px of the
   *               canvas (replaces fit/overscan/pan; used by attach() to bend what lies behind an element)
   *   transparent the canvas is see-through outside the shapes and outside the source
   *   maxDpr      resolution cap (default 2)
   *   onError     function(err) when the source cannot be read (cross-origin without CORS)
   */
  function webgl(cv, options) {
    options = options || {};
    var clear = !!options.transparent;
    var gl = cv.getContext("webgl", { alpha: clear, antialias: false, premultipliedAlpha: false, powerPreference: "high-performance" });
    if (!gl) return null;
    var U, tex, lost = false;
    function sh(type, src) {
      var s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error("OrynexGlass shader: " + gl.getShaderInfoLog(s));
      return s;
    }
    // Everything that lives on the GPU; run again after a lost context (Android drops them in the background).
    function init() {
      var prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
      gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error("OrynexGlass link: " + gl.getProgramInfoLog(prog));
      gl.useProgram(prog);
      var buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      var loc = gl.getAttribLocation(prog, "a");
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      U = {};
      ["src", "res", "dpr", "srcRect", "shp", "shq", "count", "strength", "gloss", "fringeK", "soft", "tint", "clear"].forEach(function (n) { U[n] = gl.getUniformLocation(prog, n); });
      tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.uniform1i(U.src, 0);
    }
    init();
    var onLost = function (e) { e.preventDefault(); lost = true; };
    var onRestored = function () { lost = false; init(); uploaded = false; gl.viewport(0, 0, cv.width, cv.height); self.invalidate(); };
    cv.addEventListener("webglcontextlost", onLost);
    cv.addEventListener("webglcontextrestored", onRestored);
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
      destroy: function () {
        destroyed = true; if (raf) cancelAnimationFrame(raf); ro.disconnect(); io.disconnect();
        doc.removeEventListener("visibilitychange", onVisible);
        cv.removeEventListener("webglcontextlost", onLost); cv.removeEventListener("webglcontextrestored", onRestored);
        // Free the context right away: browsers allow only a handful (phones fewer).
        var lose = gl.getExtension("WEBGL_lose_context"); if (lose) lose.loseContext();
      },
    };
    var isVideo = function () { return global.HTMLVideoElement && source instanceof HTMLVideoElement; };
    function size() {
      var r = cv.getBoundingClientRect();
      dpr = Math.min(options.maxDpr || 2, global.devicePixelRatio || 1);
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
      if (!source || lost) return;
      if (isVideo() && source.readyState < 2) { self.invalidate(); return; }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      if (!uploaded || options.dynamic || isVideo()) {
        try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source); uploaded = true; }
        catch (err) {
          if (options.onError) options.onError(err);
          else console.error("OrynexGlass: cannot read the source (cross-origin without CORS?)", err);
          return;
        }
      }
      var ss = srcSize(), rect;
      if (options.sourceRect) rect = options.sourceRect(W, H, ss);
      else if (options.fit === "fill") rect = [pan[0], pan[1], W, H];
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
      gl.uniform1f(U.clear, clear ? 1 : 0);
      if (clear) { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (mirrors.size) mirrorGl(cv);   // mirror hook: glass over this canvas gets the picture while it is readable
      if (more || options.animate || options.dynamic || isVideo()) self.invalidate();
    }
    mirrorRegisterGl(self);   // mirror hook
    var ro = new ResizeObserver(size);
    ro.observe(cv);
    var io = new IntersectionObserver(function (e) { visible = e[0].isIntersecting; self.invalidate(); });
    io.observe(cv);
    var onVisible = function () { self.invalidate(); };
    doc.addEventListener("visibilitychange", onVisible);
    size();
    if (options.source) self.setSource(options.source, options.dynamic);
    return self;
  }

  /* ==========================================================================================
     WebGL backdrop: attach(el, { backdrop }) where the SVG lens can't run (Firefox — also on Android —,
     Safari, old Chromium). A transparent canvas inside the element, behind its content, bends the part of
     the backdrop source (<img>, <video>, <canvas>) that lies under it. Where the element is not over the
     source it stays frosted glass. Real DOM content (text) can't be bent this way: no browser API hands
     page pixels to WebGL.
     ========================================================================================== */
  var glPanes = new Map();        // element -> pane
  var backdrops = new WeakMap();  // element -> attach() options that carry .backdrop
  var glFailed = new WeakSet();   // sources WebGL may not read (cross-origin without CORS)
  var GL_MAX = MOBILE ? 4 : 8;    // contexts are scarce: phones allow about 8 for the whole page
  var glRaf = 0, glIo = null;

  function backdropOf(el) {
    var o = backdrops.get(el), b = o && o.backdrop;
    if (!b && el.getAttribute) b = el.getAttribute("data-orynex-backdrop");
    if (typeof b === "string") { try { b = doc.querySelector(b); } catch (e) { b = null; } }
    return b && /^(IMG|VIDEO|CANVAS)$/.test(b.tagName) && !glFailed.has(b) ? b : null;
  }
  function glWanted(el) {
    if (!settings.enabled || settings.webglBackdrop === "never" || !attached.has(el)) return null;
    if (settings.webglBackdrop !== "always" && lensOn()) return null;
    return backdropOf(el);
  }
  function tintOf(el) {
    var cs = getComputedStyle(el);
    var rgb = (cs.getPropertyValue("--og-tint-rgb").trim() || "12 12 14").split(/[\s,/]+/).map(Number);
    var a = parseFloat(cs.getPropertyValue("--og-tint"));
    return [(rgb[0] || 0) / 255, (rgb[1] || 0) / 255, (rgb[2] || 0) / 255, isFinite(a) ? a : 0.08];
  }
  function glSync(el) {
    var src = glWanted(el), pane = glPanes.get(el);
    if (pane && pane.src !== src) { glOff(el); pane = null; }
    if (src && !pane && glPanes.size < GL_MAX) glOn(el, src);
    pane = glPanes.get(el);
    if (pane) { pane.opts.tint = tintOf(el); pane.key = ""; pane.glass.invalidate(); }
  }
  function glOn(el, src) {
    var cv = doc.createElement("canvas");
    cv.className = "og-gl";
    cv.setAttribute("aria-hidden", "true");
    el.insertBefore(cv, el.firstChild);
    var o = backdrops.get(el) || {};
    var pane = { el: el, src: src, cv: cv, rect: [0, 0, 1, 1], key: "", visible: true };
    pane.opts = {
      source: src, transparent: true, tint: tintOf(el),
      dynamic: !!o.dynamic || (el.hasAttribute && el.hasAttribute("data-orynex-backdrop-dynamic")),
      sourceRect: function () { return pane.rect; },
      onError: function () { glFailed.add(src); setTimeout(function () { glOff(el); }, 0); },
    };
    try { pane.glass = webgl(cv, pane.opts); } catch (e) { pane.glass = null; }
    if (!pane.glass) { cv.remove(); return; }
    glPanes.set(el, pane);
    el.classList.add("og-has-gl");
    if (lensOn() || mirrorOn()) unlens(el, false);
    if (!glIo) glIo = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { var p = glPanes.get(e.target); if (p) { p.visible = e.isIntersecting; p.key = ""; } });
    });
    glIo.observe(el);
    if (!glRaf) glRaf = requestAnimationFrame(glTick);
  }
  function glOff(el) {
    var p = glPanes.get(el);
    if (!p) return;
    glPanes.delete(el);
    if (glIo) glIo.unobserve(el);
    p.glass.destroy();
    p.cv.remove();
    el.classList.remove("og-has-gl");
    if ((lensOn() || mirrorOn()) && attached.has(el)) fit(el);
  }
  /** Where an <img>/<video>/<canvas> draws its picture (object-fit, object-position), viewport CSS px. */
  function pictureBox(src, r) {
    var cs = getComputedStyle(src), px = function (v) { return parseFloat(v) || 0; };
    var x = r.left + px(cs.borderLeftWidth) + px(cs.paddingLeft), y = r.top + px(cs.borderTopWidth) + px(cs.paddingTop);
    var w = r.width - px(cs.borderLeftWidth) - px(cs.paddingLeft) - px(cs.borderRightWidth) - px(cs.paddingRight);
    var h = r.height - px(cs.borderTopWidth) - px(cs.paddingTop) - px(cs.borderBottomWidth) - px(cs.paddingBottom);
    var iw = src.videoWidth || src.naturalWidth || src.width || 1, ih = src.videoHeight || src.naturalHeight || src.height || 1;
    var fitMode = cs.objectFit || "fill", k;
    if (fitMode === "cover") k = Math.max(w / iw, h / ih);
    else if (fitMode === "contain") k = Math.min(w / iw, h / ih);
    else if (fitMode === "none") k = 1;
    else if (fitMode === "scale-down") k = Math.min(1, w / iw, h / ih);
    else return [x, y, w, h];
    var dw = iw * k, dh = ih * k, pos = (cs.objectPosition || "50% 50%").split(/\s+/);
    var at = function (v, free) { return /%$/.test(v) ? (free * parseFloat(v)) / 100 : px(v); };
    return [x + at(pos[0] || "50%", w - dw), y + at(pos[1] || "50%", h - dh), dw, dh];
  }
  /** Once per frame: follow scrolling, dragging and resizing; redraw only what moved. */
  function glTick() {
    glRaf = 0;
    glPanes.forEach(function (p) {
      if (!p.visible) return;
      var el = p.el, e = el.getBoundingClientRect(), s = p.src.getBoundingClientRect();
      var w = el.clientWidth, h = el.clientHeight, ox = e.left + el.clientLeft, oy = e.top + el.clientTop;
      var key = [ox, oy, w, h, s.left, s.top, s.width, s.height].map(function (v) { return v.toFixed(1); }).join();
      if (key === p.key) return;
      p.key = key;
      var b = pictureBox(p.src, s);
      p.rect = [b[0] - ox, b[1] - oy, b[2], b[3]];
      p.glass.shapes = [{ x: w / 2, y: h / 2, width: w, height: h, radius: radiusOf(el, w, h) }];
      p.glass.invalidate();
    });
    if (glPanes.size) glRaf = requestAnimationFrame(glTick);
  }
  /** What an attached element shows right now: "lens" | "mirror" | "webgl" | "frosted" | "none". */
  function modeOf(el) {
    if (!attached.has(el)) return "none";
    if (glPanes.has(el)) return "webgl";
    if (!paneOf.has(el)) return "frosted";
    return lensOn() ? "lens" : mirrorOn() && mirrors.has(el) ? "mirror" : "frosted";
  }

  /* ==========================================================================================
     Safari, iPhone and iPad: the mirror lens
     ------------------------------------------------------------------------------------------
     WebKit parses `backdrop-filter: url(#lens)` but draws nothing with it (CSS.supports even says
     yes). It does run the very same SVG filter in a plain CSS `filter`. So in WebKit every glass
     element gets a live copy of the page behind it: a clone of <body>'s content in a shadow root,
     laid exactly over the real page and kept in step with scrolling, dragging, resizing and DOM
     changes. That copy goes through the lens filter fit() builds: same maps, same look.
     Every browser on iPhone and iPad is WebKit (Safari, Chrome, Firefox, Edge); iPadOS reports
     "Macintosh", so touch Macs count as iPad. Desktop Safari takes the same path.
     ========================================================================================== */
  var IOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && !!global.navigator && navigator.maxTouchPoints > 1);
  var WEBKIT = IOS || (!CHROMIUM && /AppleWebKit\//.test(ua) && !/Chrome\/|Chromium\/|Android/.test(ua));
  var SHADOW_OK = !!(global.Element && Element.prototype.attachShadow) && typeof global.ResizeObserver === "function" &&
    typeof global.MutationObserver === "function";
  settings.mirror = "auto";   // "auto" = WebKit only; true = everywhere (testing in Chrome); false = off
  // How the copy is moved under the glass: "scroll" (default) or "position" (left/top). Never a CSS transform:
  // a real iPhone (iOS 27) draws nothing, or nothing bent, for a filtered element whose large content is moved
  // by a transform (test page, owner's screenshots), while scrolled or positioned content works.
  settings.mirrorMove = "scroll";
  var MIRROR_PAD = 2048;   // room around the copy so the view can always scroll to it
  function mirrorOn() {
    var m = settings.mirror;
    return settings.enabled && SHADOW_OK && (m === true || (m === "auto" && WEBKIT));
  }

  var mirrors = new Map();         // element -> mirror state
  var glOwn = new Set();           // our webgl() instances: they hand their picture over right after drawing
  var glCanvases = new WeakSet();
  var SKIP_TAG = /^(script|style|link|template|noscript|meta|title|base)$/i;
  var MEDIA_TAG = /^(video|canvas)$/i, EMBED_TAG = /^(iframe|object|embed|audio|frame|frameset|portal)$/i;

  /** The glass material (tint, gloss band, rim) moves from the element onto a layer above the copy. */
  function skinCss() {
    var m = /\.og-glass\{background-image:([^;]+);box-shadow:([^;]+);/.exec(CSS_TEXT);
    return m ? "background-image:" + m[1] + ";box-shadow:" + m[2] : "";
  }
  function injectMirrorCss() {
    if (doc.getElementById("orynex-glass-mirror-css")) return;
    var s = doc.createElement("style");
    s.id = "orynex-glass-mirror-css";
    s.textContent = [
      ".og-mirror-on .og-mirrored{-webkit-backdrop-filter:none;backdrop-filter:none;background-image:none;isolation:isolate}",
      ".og-mirror-on .og-glass.og-mirrored::before{display:block;background-image:var(--og-smap,none)}",
      ".og-mirror-on .og-glass.og-mirrored::after{display:block;background-image:var(--og-lmap,none);opacity:min(1,calc(.9*var(--og-k)))}",
      ".og-mbox{position:absolute;top:0;right:0;bottom:0;left:0;margin:0;padding:0;border:0;border-radius:inherit;overflow:hidden;pointer-events:none;z-index:-1;display:none}",
      ".og-mirror-on .og-mirrored>.og-mbox{display:block}",
      ".og-mview{position:absolute;left:0;top:0;width:100%;height:100%;overflow:hidden;pointer-events:none}",
      ".og-mskin{position:absolute;top:0;right:0;bottom:0;left:0;border-radius:inherit;pointer-events:none;" + skinCss() + "}",
    ].join("");
    (doc.head || doc.documentElement).appendChild(s);
  }

  /** Inline !important styles that page CSS cannot undo; re-applied after a style attribute is copied. */
  var forced = new WeakMap();
  function force(el, props) {
    var all = forced.get(el) || {};
    for (var k in props) { all[k] = props[k]; el.style.setProperty(k, props[k], "important"); }
    forced.set(el, all);
  }
  function reforce(el) { var all = forced.get(el); if (all) for (var k in all) el.style.setProperty(k, all[k], "important"); }

  function mirrorMount(el, opt) {
    if (mirrors.has(el)) return mirrors.get(el);
    // Glass that names a picture behind it is drawn by WebGL instead (attach(el, { backdrop })).
    if (!doc.body || !doc.body.contains(el) || el.hasAttribute("data-orynex-backdrop") || backdrops.has(el) || glPanes.has(el)) return null;
    injectMirrorCss();
    var box = doc.createElement("div");
    box.className = "og-mbox";
    box.setAttribute("aria-hidden", "true");
    box.setAttribute("inert", "");
    var view = doc.createElement("div");
    view.className = "og-mview";
    box.appendChild(view);
    if (!opt || opt.skin !== false) { var skin = doc.createElement("div"); skin.className = "og-mskin"; box.appendChild(skin); }
    var root = view.attachShadow({ mode: "open" });
    var sheet = doc.createElement("style");
    root.appendChild(sheet);
    var st = { el: el, box: box, view: view, move: el.getAttribute("data-og-move") || settings.mirrorMove, root: root, sheet: sheet, links: [], html: null, body: null, map: new Map(), media: [], fixed: [],
      id: "", built: false, tx: NaN, ty: NaN, bw: -1, bh: -1 };
    el.appendChild(box);
    mirrors.set(el, st);
    startMirrorWatch();
    mirrorRebuildSoon(0);
    return st;
  }
  function mirrorUnmount(el) {
    var st = mirrors.get(el);
    if (!st) return;
    mirrors.delete(el);
    st.box.remove();
    el.classList.remove("og-mirrored");
  }
  /** Called by fit() with the element's lens filter. */
  function mirrorUse(el, id) {
    var st = mirrors.get(el) || mirrorMount(el);
    if (!st) return;
    st.id = id;
    applyMirrorFilter(st);
    kick(150);
  }
  function applyMirrorFilter(st) {
    if (!st.id || !st.built) return;
    var f = "url(#" + st.id + ")" + satTail();
    if (st.view.style.filter !== f) st.view.style.filter = f;
    st.el.classList.add("og-mirrored");
  }
  function mirrorConfigure() {
    if (!mirrorOn()) { Array.from(mirrors.keys()).forEach(mirrorUnmount); return; }
    attached.forEach(function (el) { if (!mirrors.has(el)) fit(el); });
    mirrors.forEach(applyMirrorFilter);
  }
  function mirrorRefresh() { if (mirrors.size) mirrorRebuildSoon(0); }

  /* ---------- The page CSS, as one text for the copies (same-origin sheets read rule by rule) ---------- */
  function pageCss() {
    var out = [], links = [];
    function rules(list) {
      var a = [];
      for (var i = 0; i < list.length; i++) {
        var r = list[i];
        if (r.type === 3) {   // @import
          var inner = null;
          try { inner = r.styleSheet ? rules(r.styleSheet.cssRules) : null; } catch (e) { inner = null; }
          if (inner == null) { if (r.href) links.push(r.href); continue; }
          var mt = r.media && r.media.mediaText;
          a.push(mt ? "@media " + mt + "{" + inner + "}" : inner);
        } else a.push(r.cssText);
      }
      return a.join("\n");
    }
    var sheets = doc.styleSheets;
    for (var i = 0; i < sheets.length; i++) {
      var s = sheets[i], t = null;
      if (s.disabled || (s.ownerNode && s.ownerNode.id === "orynex-glass-mirror-css")) continue;
      try { t = rules(s.cssRules); } catch (e) { t = null; }
      if (t == null) { if (s.href) links.push(s.href); continue; }
      var media = s.media && s.media.mediaText;
      out.push(media && media !== "all" ? "@media " + media + "{" + t + "}" : t);
    }
    // :root never matches inside a copy; the copy's stand-in <html> does.
    return { text: out.join("\n").replace(/:root\b/g, "html"), links: links };
  }
  // Inside a copy nothing gets a layer of its own: a real iPhone draws a filtered element unbent when a
  // descendant has will-change (or a backdrop-filter) — test page 3, case 11.
  var GUARD_CSS = "\n:host{all:initial}*{pointer-events:none!important;will-change:auto!important;-webkit-backdrop-filter:none!important;backdrop-filter:none!important}";

  /* ---------- Building the copies ---------- */
  var rebuildTimer = 0, fixedNow = new Map(), mirrorError = null;
  function mirrorRebuildSoon(ms) {
    clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(rebuildMirrors, ms == null ? 200 : ms);
  }
  function rebuildMirrors() {
    rebuildTimer = 0;
    if (!mirrors.size || !doc.body) return;
    lastHeavy = performance.now();
    var css = pageCss();
    var fixed = new Map();   // every position:fixed element of the page -> its z-index
    var glassOut = new Set();   // glass that is out of flow: never part of a copy
    var walker = doc.createTreeWalker(doc.body, 1, function (n) {
      if (SKIP_TAG.test(n.localName) || n === holder) return 2;
      var cs = getComputedStyle(n);
      if (cs.position === "fixed") fixed.set(n, parseInt(cs.zIndex, 10) || 0);
      if (!attached.has(n) && !mirrors.has(n)) return 1;
      if (cs.position === "fixed" || cs.position === "absolute") glassOut.add(n);
      return 2;   // nothing inside a glass element is behind it
    });
    while (walker.nextNode()) { /* the filter above does the work */ }
    fixed.glassOut = glassOut;
    fixedNow = fixed;
    mirrors.forEach(function (st) {
      if (!st.el.isConnected) return;
      // One copy that fails must not take the others down; that glass simply stays frosted.
      try { buildMirror(st, css, fixed); } catch (err) { mirrorError = err; if (global.console) console.error("OrynexGlass mirror:", err); }
    });
    mirrors.forEach(applyMirrorFilter);   // first: a hidden view cannot be scrolled into place
    syncAll();
    mirrors.forEach(syncAnims);
    glOwn.forEach(function (g) { g.invalidate(); });
    kick(300);
  }

  function canvasColor() {
    var h = getComputedStyle(doc.documentElement), b = getComputedStyle(doc.body);
    var clear = function (s) { return /^(transparent|rgba\(0, 0, 0, 0\))$/.test(s.backgroundColor) && s.backgroundImage === "none"; };
    if (!clear(h)) return null;                       // the page's own html { background } applies to the stand-in
    return clear(b) ? "Canvas" : b.backgroundColor;   // body background is the canvas colour
  }

  function buildMirror(st, css, fixed) {
    var el = st.el, body = doc.body, top = el;
    while (top.parentElement && top.parentElement !== body) top = top.parentElement;
    var ctx = { el: el, top: top, myZ: parseInt(getComputedStyle(top).zIndex, 10) || 0, fixed: fixed, map: new Map(), media: [], fixedPairs: [], scrollers: [],
      reuse: new Map(st.media.map(function (p) { return [p[0], p[1]]; })) };   // keep canvas copies: no new canvas memory per rebuild
    st.top = top; st.myZ = ctx.myZ;
    var html = doc.createElement("html"), fb = doc.createElement("body");
    copyAttrs(doc.documentElement, html);
    copyAttrs(body, fb);
    html.appendChild(fb);
    for (var n = body.firstChild; n; n = n.nextSibling) cloneInto(n, fb, ctx);
    var bg = canvasColor();
    force(html, { display: "block", position: "absolute", left: "0", top: "0", width: "100%", height: "100%", margin: "0", padding: "0", border: "0",
      overflow: "visible", transform: "none", filter: "none", "min-width": "0", "min-height": "0", "max-width": "none", "max-height": "none" });
    if (bg) force(html, { "background-color": bg, "background-image": "none" });
    force(fb, { position: "absolute", left: "0", top: "0", right: "auto", bottom: "auto", margin: "0", "box-sizing": "border-box", overflow: "visible",
      "min-width": "0", "min-height": "0", "max-width": "none", "max-height": "none" });
    ctx.fixedPairs.forEach(function (p) { force(p[1], { position: "absolute", margin: "0", right: "auto", bottom: "auto", transform: "none", "box-sizing": "border-box" }); });
    // Swap in the new copy (style text only when it changed: WebKit then keeps the parsed sheet).
    var text = css.text + GUARD_CSS;
    if (st.sheet.textContent !== text) st.sheet.textContent = text;
    if (st.links.join("\n") !== css.links.join("\n")) {
      st.root.querySelectorAll("link").forEach(function (l) { l.remove(); });
      css.links.forEach(function (href) { var l = doc.createElement("link"); l.rel = "stylesheet"; l.href = href; st.root.insertBefore(l, st.sheet); });
      st.links = css.links;
    }
    if (doc.adoptedStyleSheets && "adoptedStyleSheets" in st.root) try { st.root.adoptedStyleSheets = doc.adoptedStyleSheets.slice(); } catch (e) { /* older WebKit */ }
    if (st.html) st.root.replaceChild(html, st.html); else st.root.appendChild(html);
    st.html = html; st.body = fb; st.map = ctx.map; st.media = ctx.media; st.fixed = ctx.fixedPairs;
    st.tx = st.ty = NaN; st.bw = st.bh = -1;
    st.built = true;
    ctx.scrollers.forEach(function (p) { p[1].scrollTop = p[0].scrollTop; p[1].scrollLeft = p[0].scrollLeft; });
    var g = el.getBoundingClientRect();
    st.media.forEach(function (p) { if (!glCanvases.has(p[0]) && overlaps(p[0].getBoundingClientRect(), g)) copyMedia(p); });
  }

  /** html/body attributes onto their stand-ins (no event handlers; body keeps its forced layout). */
  function copyAttrs(from, to) {
    var i, a;
    for (i = to.attributes.length - 1; i >= 0; i--) { a = to.attributes[i].name; if (a !== "style" && !from.hasAttribute(a)) to.removeAttribute(a); }
    for (i = 0; i < from.attributes.length; i++) {
      a = from.attributes[i];
      if (/^on/i.test(a.name) || a.name === "style") continue;
      to.setAttribute(a.name, a.value);
    }
    if (from === doc.body) { to.setAttribute("style", from.getAttribute("style") || ""); reforce(to); }
  }

  /** Does the fixed element o lie in front of this glass (or hold it)? Then it is not behind it. */
  function inFront(o, z, ctx) {
    return o.contains(ctx.el) || z > ctx.myZ || (z === ctx.myZ && !!(ctx.top.compareDocumentPosition(o) & 4));
  }

  function cloneInto(o, parent, ctx) {
    if (o.nodeType === 3 || o.nodeType === 4) { parent.appendChild(o.cloneNode(false)); return; }
    if (o.nodeType !== 1) return;
    var tag = o.localName;
    if (SKIP_TAG.test(tag) || o === holder || (o.classList && o.classList.contains("og-mbox"))) return;
    var z = ctx.fixed.get(o);
    if (ctx.fixed.glassOut.has(o) || (z !== undefined && inFront(o, z, ctx))) return;   // out of flow: leaving it out moves nothing
    var c;
    if (MEDIA_TAG.test(tag)) {
      c = ctx.reuse && ctx.reuse.get(o);
      if (c) sizeStandIn(o, c); else c = standIn(o, "canvas");
      ctx.media.push([o, c, getComputedStyle(o).objectFit || "fill"]);
    }
    else if (EMBED_TAG.test(tag) || o.hasAttribute("data-og-skip")) {
      c = standIn(o, "span");   // never load a second iframe, play audio twice or start a widget again
      if (!EMBED_TAG.test(tag)) force(c, { visibility: "hidden" });
    } else c = o.cloneNode(false);
    parent.appendChild(c);
    ctx.map.set(o, c);
    if (z !== undefined) ctx.fixedPairs.push([o, c]);
    if (c.localName !== tag) return;
    if (attached.has(o) || mirrors.has(o)) {
      // Glass inside the content: keep its room, not its look.
      c.classList.remove("og-glass", "og-mirrored");
      force(c, { visibility: "hidden", "backdrop-filter": "none", "-webkit-backdrop-filter": "none" });
    }
    if (c.hasAttribute("autofocus")) c.removeAttribute("autofocus");
    if (tag === "img" && c.getAttribute("loading") === "lazy") c.removeAttribute("loading");
    for (var k = o.firstChild; k; k = k.nextSibling) cloneInto(k, c, ctx);
    if (tag === "input" || tag === "textarea" || tag === "select") { try { c.value = o.value; c.checked = o.checked; } catch (e) { /* file inputs */ } }
    if (o.scrollTop || o.scrollLeft) ctx.scrollers.push([o, c]);
  }

  /** A <canvas> (for video/canvas) or <span> standing in for an element that must not be cloned. */
  function standIn(o, tag) {
    var c = doc.createElement(tag);
    if (tag === "canvas") { c.width = 1; c.height = 1; }   // grows only while it lies under a glass
    for (var i = 0; i < o.attributes.length; i++) {
      var a = o.attributes[i];
      if (/^(id|class|style|title|dir|lang|hidden)$|^data-|^aria-/i.test(a.name)) c.setAttribute(a.name, a.value);
    }
    sizeStandIn(o, c);
    return c;
  }
  function sizeStandIn(o, c) {
    var cs = getComputedStyle(o);
    force(c, { "box-sizing": "border-box", width: o.offsetWidth + "px", height: o.offsetHeight + "px",
      display: cs.display === "inline" ? "inline-block" : cs.display });
  }
  /** A canvas copy that left the glass gives its memory back (iOS has a hard limit for all canvases). */
  function releaseMedia(p) {
    var c = p[1];
    if (c.width > 1 || c.height > 1) { c.width = 1; c.height = 1; p.done = false; }
  }

  /** Copy a video frame or a canvas picture into its stand-in, fitted like object-fit. */
  function copyMedia(p) {
    var o = p[0], c = p[1];
    var sw = o.videoWidth || o.width, sh = o.videoHeight || o.height, w = c.clientWidth, h = c.clientHeight;
    if (!sw || !sh || !w || !h) return;
    var k = Math.min(2, global.devicePixelRatio || 1), W = Math.round(w * k), H = Math.round(h * k);
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    var g = c.getContext("2d");
    if (!g) return;
    var fit = p[2], s;
    var dw = W, dh = H;
    if (fit === "contain" || fit === "cover" || fit === "scale-down" || fit === "none") {
      s = fit === "cover" ? Math.max(W / sw, H / sh) : fit === "none" ? k : Math.min(W / sw, H / sh);
      if (fit === "scale-down") s = Math.min(s, k);
      dw = sw * s; dh = sh * s;
    }
    try { g.clearRect(0, 0, W, H); g.drawImage(o, (W - dw) / 2, (H - dh) / 2, dw, dh); p.done = true; } catch (e) { /* not ready */ }
  }
  function overlaps(a, b) { return !(a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom); }
  /** Videos (while playing) and foreign canvases (a few times a second) under a glass. */
  function liveMedia(now) {
    var live = false;
    mirrors.forEach(function (st) {
      var g = null;
      for (var i = 0; i < st.media.length; i++) {
        var p = st.media[i], o = p[0];
        if (glCanvases.has(o)) continue;
        var video = o.localName === "video", playing = video && !o.paused && !o.ended && o.readyState >= 2;
        if (video && !playing && p.done) continue;
        if (!g) g = st.el.getBoundingClientRect();
        if (!overlaps(o.getBoundingClientRect(), g)) { releaseMedia(p); continue; }
        live = true;
        if (!video && now - (p.t || 0) < 200) continue;
        p.t = now;
        copyMedia(p);
      }
    });
    return live;
  }
  /** webgl() hook: right after it drew (its picture is only readable now). */
  function mirrorGl(cv) {
    mirrors.forEach(function (st) {
      for (var i = 0; i < st.media.length; i++) {
        if (st.media[i][0] !== cv) continue;
        if (overlaps(cv.getBoundingClientRect(), st.el.getBoundingClientRect())) copyMedia(st.media[i]); else releaseMedia(st.media[i]);
      }
    });
  }
  function mirrorRegisterGl(g) {
    glOwn.add(g);
    glCanvases.add(g.canvas);
    var destroy = g.destroy;
    g.destroy = function () { glOwn.delete(g); destroy(); };
  }

  /* ---------- Keeping the copies in place ---------- */
  function syncMirror(st) {
    if (!st.built) return;
    var el = st.el, r = el.getBoundingClientRect(), b = doc.body.getBoundingClientRect();
    // Untransformed top-left of the padding box (a centred scale or a translate keep the centre).
    var ox = r.left + (r.width - el.offsetWidth) / 2 + el.clientLeft, oy = r.top + (r.height - el.offsetHeight) / 2 + el.clientTop;
    var tx = b.left - ox, ty = b.top - oy;
    if (b.width !== st.bw || b.height !== st.bh) {
      st.bw = b.width; st.bh = b.height;
      force(st.body, { width: b.width + "px", height: b.height + "px" });
      if (st.move === "scroll") force(st.html, { width: (2 * MIRROR_PAD + b.width) + "px", height: (2 * MIRROR_PAD + b.height) + "px" });
      st.tx = NaN;
    }
    if (st.move === "scroll") {
      // The copy sits MIRROR_PAD into a larger stand-in <html>; the view scrolls to the right spot and the
      // copy takes the sub-pixel rest as its left/top. The scroll position is checked every time: a hidden
      // view (before its filter is ready) or a rebuild loses it.
      var sx = Math.round(MIRROR_PAD - tx), sy = Math.round(MIRROR_PAD - ty);
      if (tx !== st.tx || ty !== st.ty) { st.tx = tx; st.ty = ty; force(st.body, { left: (sx + tx).toFixed(2) + "px", top: (sy + ty).toFixed(2) + "px" }); }
      if (Math.round(st.view.scrollLeft) !== sx) st.view.scrollLeft = sx;
      if (Math.round(st.view.scrollTop) !== sy) st.view.scrollTop = sy;
    } else if (tx !== st.tx || ty !== st.ty) {
      st.tx = tx; st.ty = ty;
      if (st.move === "transform") force(st.body, { transform: "translate(" + tx.toFixed(2) + "px," + ty.toFixed(2) + "px)" });   // the old way (tests only)
      else force(st.body, { left: tx.toFixed(2) + "px", top: ty.toFixed(2) + "px" });
    }
    for (var i = 0; i < st.fixed.length; i++) {
      var p = st.fixed[i], q = p[0].getBoundingClientRect(), par = p[1].offsetParent;
      if (!par) continue;
      var pr = par.getBoundingClientRect();
      var L = (q.left - pr.left - par.clientLeft).toFixed(2), T = (q.top - pr.top - par.clientTop).toFixed(2);
      if (p.L === L && p.T === T && p.W === q.width && p.H === q.height) continue;
      p.L = L; p.T = T; p.W = q.width; p.H = q.height;
      force(p[1], { left: L + "px", top: T + "px", width: q.width + "px", height: q.height + "px" });
    }
  }
  function syncAll() { mirrors.forEach(syncMirror); }

  var loopRaf = 0, loopUntil = 0, animating = new Set();
  function kick(ms) {
    if (!mirrors.size) return;
    var until = performance.now() + (ms || 300);
    if (until > loopUntil) loopUntil = until;
    if (!loopRaf) loopRaf = requestAnimationFrame(mirrorLoop);
  }
  function mirrorLoop(now) {
    loopRaf = 0;
    syncAll();
    var live = liveMedia(now);
    animating.forEach(function (t) { if (!t.isConnected) animating.delete(t); });
    if (live || animating.size || now < loopUntil) loopRaf = requestAnimationFrame(mirrorLoop);
  }

  /** CSS and script animations of the copy run on the same clock as the page's. */
  function syncAnims(st) {
    if (!st.built || !st.html.getAnimations || !doc.body.getAnimations) return;
    try {
      var byTarget = new Map();
      st.html.getAnimations({ subtree: true }).forEach(function (a) {
        var t = a.effect && a.effect.target;
        if (!t) return;
        if (!byTarget.has(t)) byTarget.set(t, []);
        byTarget.get(t).push(a);
      });
      var name = function (a) { return a.animationName || a.transitionProperty || a.id || ""; };
      doc.body.getAnimations({ subtree: true }).forEach(function (a) {
        var e = a.effect, t = e && e.target;
        if (!t || t.getRootNode() !== doc) return;
        var c = st.map.get(t);
        if (!c) return;
        var pseudo = e.pseudoElement || "", list = byTarget.get(c) || [], m = null;
        for (var i = 0; i < list.length; i++) if (name(list[i]) === name(a) && (list[i].effect.pseudoElement || "") === pseudo) { m = list[i]; break; }
        var scripted = !a.animationName && !a.transitionProperty;
        if (!m && scripted && e.getKeyframes) {
          var timing = e.getTiming();
          if (pseudo) timing.pseudoElement = pseudo;
          m = c.animate(e.getKeyframes(), timing);
          m.id = a.id;
          if (!byTarget.has(c)) byTarget.set(c, []);
          byTarget.get(c).push(m);
        }
        if (!m) return;
        if (scripted) { if (a.playState === "paused") m.pause(); else if (a.playState === "running" && m.playState !== "running") m.play(); }
        m.playbackRate = a.playbackRate;
        if (a.currentTime != null) m.currentTime = a.currentTime;
      });
    } catch (err) { /* older WebKit: the copy's animations simply run on their own */ }
  }
  var animTimer = 0;
  function syncAnimsSoon() { clearTimeout(animTimer); animTimer = setTimeout(function () { mirrors.forEach(syncAnims); }, 60); }

  function glassOf(t) {
    for (var p = t; p && p !== doc.body; p = p.parentNode) if (attached.has(p) || mirrors.has(p)) return p;
    return null;
  }
  function holdsGlass(t) {
    var hit = false;
    if (t && t.nodeType === 1) mirrors.forEach(function (st) { if (!hit && t.contains(st.el)) hit = true; });
    return hit;
  }

  function onMutate(list) {
    if (!mirrors.size) return;
    var rebuild = false, pos = false, roots = false, anims = false, patch = new Set();
    var used = function (n) { var u = false; mirrors.forEach(function (st) { if (!u && st.map.has(n)) u = true; }); return u; };
    for (var i = 0; i < list.length; i++) {
      var r = list[i], t = r.target;
      var host = r.type === "characterData" ? t.parentNode : t;
      if (!host || (holder && (host === holder || holder.contains(host)))) continue;   // our own filters
      if (doc.head && doc.head.contains(host)) {
        // Stylesheets added, removed or edited: the copies need the new CSS (a new <title> does not).
        var sheetish = function (n) { return n.localName && /^(style|link)$/i.test(n.localName); };
        if (sheetish(host) || (r.type === "childList" && Array.prototype.some.call(r.addedNodes, sheetish)) ||
          (r.type === "childList" && Array.prototype.some.call(r.removedNodes, sheetish))) rebuild = true;
        continue;
      }
      if (r.type === "attributes") {
        if (t === doc.documentElement || t === doc.body) {
          // <html style> holds CSS variables (they reach the copies by inheritance anyway).
          if (!(t === doc.documentElement && r.attributeName === "style")) { roots = true; pos = true; }
          continue;
        }
        if (/^(style|link)$/i.test(t.localName)) { rebuild = true; continue; }
        pos = true;
        if (glassOf(t)) continue;
        var nm = r.attributeName;
        mirrors.forEach(function (st) {
          var c = st.map.get(t);
          if (!c) return;
          if (c.localName === t.localName) {
            var v = t.getAttribute(nm);
            if (v == null) c.removeAttribute(nm); else c.setAttribute(nm, v);
          } else if (nm === "class" || nm === "style") c.setAttribute(nm, t.getAttribute(nm) || "");
          if (nm === "style") reforce(c);
        });
        if (nm === "class" || nm === "style") {
          anims = true;
          // An element that just became (or stopped being) position:fixed needs a new copy.
          var isFixed = getComputedStyle(t).position === "fixed";
          if (isFixed !== fixedNow.has(t)) rebuild = true;
        }
        continue;
      }
      var g = glassOf(host);
      if (g) {
        var st = mirrors.get(g);
        if (st && st.box.parentNode !== g) g.appendChild(st.box);   // the element's content was replaced
        continue;
      }
      if (host === doc.body) {
        var nodes = Array.prototype.slice.call(r.addedNodes).concat(Array.prototype.slice.call(r.removedNodes));
        if (nodes.every(function (n) { return n.nodeType === 8 || n === holder || (n.localName && /^(script|noscript|template)$/i.test(n.localName)); })) continue;
        rebuild = true;
        continue;
      }
      if (used(host)) {
        // New text or children inside the content: patch that element in every copy, unless the change
        // brings something that needs the full treatment (media, glass, fixed elements).
        var heavy = Array.prototype.some.call(r.addedNodes, function (n) {
          return n.nodeType === 1 && (MEDIA_TAG.test(n.localName) || EMBED_TAG.test(n.localName) || attached.has(n) || getComputedStyle(n).position === "fixed" ||
            !!(n.querySelector && n.querySelector("video,canvas,iframe,object,embed,audio,[data-orynex-glass],.og-glass")));
        });
        if (heavy || patch.size > 20) rebuild = true; else patch.add(host);
      }
    }
    if (!rebuild) patch.forEach(patchChildren);
    if (roots) mirrors.forEach(function (st) { if (st.html) { copyAttrs(doc.documentElement, st.html); copyAttrs(doc.body, st.body); } });
    if (roots || anims) syncAnimsSoon();
    if (rebuild) mirrorRebuildSoon();
    if (pos) kick(300);
  }

  /** Replace the copied children of one element (a text or a list that changed). */
  function patchChildren(o) {
    if (!o.isConnected) return;
    mirrors.forEach(function (st) {
      var c = st.map.get(o);
      if (!c || !st.built || c.localName !== o.localName) return;
      while (c.firstChild) c.removeChild(c.firstChild);
      var ctx = { el: st.el, top: st.top, myZ: st.myZ, fixed: fixedNow, map: st.map, media: st.media, fixedPairs: st.fixed, scrollers: [] };
      for (var k = o.firstChild; k; k = k.nextSibling) cloneInto(k, c, ctx);
    });
    kick(100);
  }

  var watchOn = false;
  function startMirrorWatch() {
    if (watchOn) return;
    watchOn = true;
    new MutationObserver(onMutate).observe(doc.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    doc.addEventListener("scroll", function (e) {
      var t = e.target;
      if (t && t.nodeType === 1) mirrors.forEach(function (st) { var c = st.map.get(t); if (c) { c.scrollTop = t.scrollTop; c.scrollLeft = t.scrollLeft; } });
      syncAll();   // same frame as the scroll
      kick(200);
    }, { capture: true, passive: true });
    global.addEventListener("resize", function () { syncAll(); kick(400); mirrorRebuildSoon(250); });
    if (global.visualViewport) {
      visualViewport.addEventListener("resize", function () { kick(300); });
      visualViewport.addEventListener("scroll", function () { kick(300); });
    }
    // Glass that moves by a CSS transition or animation (its own or an ancestor's).
    ["transitionrun", "animationstart"].forEach(function (ev) {
      doc.addEventListener(ev, function (e) { if (holdsGlass(e.target)) { animating.add(e.target); kick(100); } if (ev === "animationstart") syncAnimsSoon(); }, true);
    });
    ["transitionend", "transitioncancel", "animationend", "animationcancel"].forEach(function (ev) {
      doc.addEventListener(ev, function (e) { if (animating.delete(e.target)) kick(80); }, true);
    });
    new ResizeObserver(function () { kick(200); }).observe(doc.body);
    if (doc.fonts && doc.fonts.addEventListener) doc.fonts.addEventListener("loadingdone", function () { kick(400); });
    doc.addEventListener("visibilitychange", function () { if (!doc.hidden) { syncAnimsSoon(); kick(300); } });
  }

  /* ==========================================================================================
     Public API
     ========================================================================================== */
  var api = {
    version: VERSION,
    build: BUILD,
    /** True when page content can really bend here (Chromium: SVG lens; Safari, iPhone, iPad: mirror lens). */
    get supported() { return (CHROMIUM && !IOS) || (WEBKIT && SHADOW_OK); },
    /** "lens" (Chromium), "mirror" (Safari, iPhone, iPad) or "frosted" (fallback) — what attach() does right now. */
    get mode() { return lensOn() ? "lens" : mirrorOn() ? "mirror" : "frosted"; },
    /** True on phones and tablets (touch screen without a mouse): smaller lens budget, fewer WebGL panes. */
    mobile: MOBILE,
    /** What one element shows: "lens" | "mirror" | "webgl" | "frosted" | "none". */
    modeOf: modeOf,
    attach: attach,
    detach: detach,
    attachAll: attachAll,
    configure: configure,
    refresh: function () { refitAll(); mirrorRefresh(); },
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
      /** Mirror lens (WebKit) for a custom element such as the demo's drops: { setFilter(id), detach() }. */
      get mirrorOn() { return mirrorOn(); },
      /** The last error while building a mirror copy (null if none). */
      get mirrorError() { return mirrorError; },
      mirror: function (el) {
        return {
          setFilter: function (id) {
            if (!mirrorOn()) return;
            var st = mirrors.get(el) || mirrorMount(el, { skin: false });
            if (st) { st.id = id; applyMirrorFilter(st); }
          },
          detach: function () { mirrorUnmount(el); },
        };
      },
    },
  };
  global.OrynexGlass = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : this);
