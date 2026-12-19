# Orynex Liquid Glass

**Real refracting glass for the web.** Not a blurred box: a thick, rounded lens. The page behind it
stays sharp in the middle and bends harder and harder towards the rim, with a faint colour fringe
at the edge, a crescent of light on top and a soft shadow below. It's the same glass
[Orynex](https://github.com/70cacao/Orynex) draws on the Windows desktop, now free for your
website.

**Made by Micha Noel Donges · Orynex AI**

**[Get Orynex](https://github.com/70cacao/Orynex)** (the free Windows AI desktop assistant this glass comes from) ·
**[Orynex on YouTube](https://www.youtube.com/@OrynexAI-Assistant)** · **[Live demo](https://70cacao.github.io/orynex-liquid-glass/)**

![The lens, the pill, the card and the dock over moving type](docs/demo-colour.jpg)

| Over page content (SVG lens) | On the graphics card (WebGL) |
|---|---|
| ![Glass over text and a grid](docs/demo-text.jpg) | ![WebGL glass with merging drops](docs/demo-gpu.jpg) |

- **One file**, `orynex-glass.js`: no dependencies, no build step, nothing loaded from the network.
- **Two modes**: bend real page content (text, images, video) in Chromium browsers **and in Safari,
  on iPhone and iPad**, or run the lens as a WebGL shader on the GPU in **every** browser.
- **Liquid**: drops of glass flow into each other and plop apart, live on the GPU.
- **Fast**: automatic quality, measured at 60–80 fps with a moving background (RTX 2050, Chrome).
- **Phones**: the real lens on Android (Chrome, Samsung Internet, Edge, Opera, Brave) and on iPhone and
  iPad (mirror mode), with a lens budget and automatic quality steps for slower phones, and touch
  dragging in the demo.
- **Clean fallback**: Firefox gets frosted glass automatically in the DOM mode, or the lens via WebGL
  when the glass lies over a picture you name (`data-orynex-backdrop`).

## Try it

**Live: https://70cacao.github.io/orynex-liquid-glass/** (Chrome, Edge, Safari, iPhone, iPad). Or download the
repo and open `index.html` (a double-click is enough). Drag the glass around, scroll text under it, click the icons in the dock, open the *GPU* section
and pull the drops into each other.

## Use it in 30 seconds

```html
<nav class="topbar" data-orynex-glass>…</nav>

<script src="orynex-glass.js"></script>
<script>OrynexGlass.attachAll();</script>
```

```css
.topbar { position: fixed; top: 16px; left: 50%; transform: translateX(-50%);
          height: 54px; padding: 0 22px; border-radius: 999px; }
```

That's it: every element with `data-orynex-glass` becomes a lens shaped by its own size and
`border-radius`. More in [`examples/`](examples/): a plain page with a glass navbar
([`basic.html`](examples/basic.html)) and a WebGL hero with draggable, merging glass
([`webgl-hero.html`](examples/webgl-hero.html)).

### Let your AI do it

Tell Claude (or any coding agent):

> Read https://github.com/70cacao/orynex-liquid-glass/blob/main/FOR-CLAUDE.md and add Orynex
> Liquid Glass to my site's navbar.

[`FOR-CLAUDE.md`](FOR-CLAUDE.md) explains the modes, the rules that make or break the effect,
framework snippets (React/Next, Vue, Svelte, plain HTML) and how to check the result. For Claude
Code there is also a ready skill in [`skill/orynex-liquid-glass/`](skill/orynex-liquid-glass/):
copy that folder into your project's `.claude/skills/`.

## API

```js
OrynexGlass.attach(el)            // lens on one element → { update(), detach() }
OrynexGlass.attach(el, { backdrop: img })  // …and where the SVG lens can't run, bend that img/video/canvas with WebGL
OrynexGlass.attachAll(selector)   // every match, now and later (default "[data-orynex-glass]")
OrynexGlass.detach(el)
OrynexGlass.configure({ bend, gloss, fringe, quality, softCorners, followPointer, enabled, mapScale, webglBackdrop, mirror })
OrynexGlass.webgl(canvas, { source, shapes, overscan, tint, onFrame, animate })
OrynexGlass.supported             // can this browser bend page content?
OrynexGlass.mode                  // "lens" (Chromium), "mirror" (Safari, iPhone, iPad) or "frosted"
OrynexGlass.build                 // build id of the file (phones cache: check you run the new one)
OrynexGlass.refresh()             // rebuild everything (after big page changes)
OrynexGlass.level / .fps          // quality in use, measured frame rate
OrynexGlass.modeOf(el)            // "lens" | "webgl" | "frosted" | "none"
OrynexGlass.mobile                // phone or tablet (touch screen without a mouse)
```

The attribute `data-orynex-backdrop="#hero-img"` does the same as the `backdrop` option for
`attachAll()`.

CSS variables: `--og-tint` (0–1), `--og-tint-rgb`, and `data-og-theme="light"` for light pages.

## How it works

The lens is a rounded profile across the pane's short side, like a glass rod: no refraction in the
middle, growing smoothly towards the rim, reaching right across on small pills (so what lies on the
other side shows up there, mirrored), a slight magnification about the centre, red/green/blue bent
by slightly different amounts at the very edge, and light that is brighter where the background is
bright.

- **DOM mode** computes that lens once per element size into small displacement maps and runs it
  as an SVG filter (`feDisplacementMap`) inside `backdrop-filter`. The browser then bends the real
  page behind the element. Light and shade are static CSS layers, so only the displacement runs
  per frame. Large panes get "soft corners": deep inside, the bending direction comes from a field
  rounded by the lens depth, so the picture doesn't crease along the corner diagonals.
- **Safari, iPhone and iPad (mirror mode)**: WebKit accepts `backdrop-filter: url(#…)` but draws
  nothing with it, while it runs the very same SVG filter in a plain CSS `filter`. So each glass
  element gets a live copy of the page behind it (a clone of `<body>`'s content in a shadow root,
  inert and hidden from screen readers), laid exactly over the real page and kept in step with
  scrolling, dragging, resizing and DOM changes; that copy goes through the same lens filter.
  Videos and canvases are copied as pictures, iframes stay empty. Every browser on iPhone and iPad
  is WebKit, and iPadOS' "Macintosh" user agent is recognised by its touch points. A real iPhone is
  pickier than desktop WebKit: the filter is written in `objectBoundingBox` units, the copy is
  scrolled into place (never moved by a CSS transform) and nothing inside it gets a layer of its own.
  Content that the page itself moves with a CSS `transform` is left out of the copy on iOS (see
  [`FOR-CLAUDE.md`](FOR-CLAUDE.md), "Tested on a real iPhone").
- **WebGL mode** is the same maths as a fragment shader (a port of Orynex' desktop HLSL shader).
  All shapes form one distance field; shapes with `merge > 0` combine through a smooth minimum, so
  drops grow a neck, melt together and tear apart again, every frame.

### Performance

Measured with the demo page and a moving background (frames per second):

| Quality | Headless Edge (software) | Chrome, RTX 2050 |
|---|---|---|
| `high` (the exact desktop look) | 6 | — |
| `balanced` (with colour fringe) | 51 | 61 |
| `fast` (no fringe) | 128 | 79 |

Phone emulation (Pixel, 412 x 915 at DPR 2.63, CPU throttled 4x, RTX 2050, headless Chrome without a
frame cap, so the numbers show headroom, not a phone's real frame rate):

| Quality | fps over the moving demo | Lenses |
|---|---|---|
| `balanced` | 49 | 8 |
| `fast` | 114 | 8 |
| `lean` | 125 | 6 (the rest frosted) |

Building the lens maps for the four demo panes took 517 ms at `mapScale: 2` and 1092 ms at 3 (same
throttling); at DPR 3 both look the same (mean difference 0.4 of 255), so maps stay at 2x on phones.

Rules of thumb: up to ~6 lens elements (~4 on phones), large panels as plain frosted glass, animate with
`transform` instead of size.

Mirror mode (Safari, iPhone, iPad) costs nothing while nothing moves. While the page behind a glass
moves, every lens element repaints its copy and runs the filter, so the number of lens elements
matters more there. In WebKit emulation on a PC (software rendering, so only the ratios mean
anything) the demo ran at 30–40 % of the frame rate of plain frosted glass; on a real iPhone it
has not been measured yet. `auto` quality drops to `fast` on its own when the frame rate falls. On
iPhone and iPad the demo starts with a still background for that reason.

## Browser support

| | DOM mode (`attach`) | `attach` + `backdrop` (glass over an img/video/canvas) | WebGL mode (`webgl`) |
|---|---|---|---|
| Chrome, Edge, Opera, Brave, Arc (desktop) | Real lens | Real lens | Yes |
| Chrome, Samsung Internet, Edge, Opera, Brave (Android) | Real lens | Real lens | Yes |
| Safari (macOS), every browser on iPhone and iPad | Real lens (mirror mode)¹ | Lens via WebGL | Yes |
| Firefox (desktop and Android) | Frosted fallback | Lens via WebGL | Yes |

SVG filters inside `backdrop-filter` are a Chromium (Blink) feature. The library detects the engine
by feature (`navigator.userAgentData`, then the user agent string on plain `http://` pages) and checks
that `backdrop-filter: url()` parses. In WebKit it runs the same filter over a live copy of the page
instead (mirror mode, see *How it works*); everywhere else it falls back to frosted glass on its own.
On phones it keeps panes larger than a third of the screen frosted and steps the quality down
(`balanced` → `fast` → `lean`) when the frame rate drops. Android was tested with Chrome's phone
emulation, mirror mode in WebKit with iPhone and iPad emulation (Playwright) and on a real iPhone 12
(iOS 27.2.1, Chrome for iOS); see [`FOR-CLAUDE.md`](FOR-CLAUDE.md) for what the copy cannot show.

¹ Works on a real iPhone over normal content (text, images, grids, canvases). Content the page moves
with a CSS `transform` (transform animations, rotated or translated elements) does not show inside the
glass on iOS; move such content with `left`/`top`/`margin` when `OrynexGlass.mode === "mirror"` (the
demo does this for its moving background). The dock's merging drops still show artefacts on iOS.

## License

**Free for private and commercial use, as part of your product.** You may build it into commercial
websites, apps, games and client work. You may **not** sell it as (or as the main part of) a
product of its own, such as a UI kit, template, plugin, effect pack or glass generator, and you may
not pass it off as your own. Keep the copyright header in `orynex-glass.js`. A link back is
appreciated but not required.

This is a source-available license written for this project, not an OSI open-source license.
Read the full terms in [`LICENSE`](LICENSE). Need something else? Open an issue.

## Credits

Created by **Micha Noel Donges · Orynex AI**. The lens model comes from Orynex, the Windows 11 AI
desktop assistant, where it runs as a native shader behind the bar, the island and the widgets.

- **Orynex** (download, free): https://github.com/70cacao/Orynex
- **YouTube**, short clips of what Orynex can do: https://www.youtube.com/@OrynexAI-Assistant

If you use it, a little *"Glass by Orynex"* link makes our day:

```html
<a href="https://github.com/70cacao/orynex-liquid-glass">Glass by Orynex</a>
```
