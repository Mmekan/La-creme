# Hero Arc — rotating photo semi-circle

**Status:** Phases 0–3 built (background, static arc, rotation engine).
Phase 4 verification outstanding: the arc was reported as not rendering on
localhost and that is still unresolved — see "Open issue" at the bottom.
**Owner:** La Crème site (`index.html` / `index.css` / `index.js`)

## Goal

Replace the hero's dark wine-to-ink gradient with a rich crimson red, and add a
semi-circle photo ribbon on the right edge that cycles images from the existing
gallery, sitting under the hero text.

## Phase 0 — Locked decisions

### Red background (locked)

User's chosen values — a gradient, not a flat fill, for dimension without an
extra background image:

```css
.hero{
  background: linear-gradient(
    120deg,
    #85020F 0%,
    #A80722 48%,
    #D30420 100%
  );
}
```

Base colour: `#9C1027` (deep crimson). The current `.hero` background
(`index.css:253`) goes: `radial-gradient` ×2 + `linear-gradient(160deg,
--wine-deep, --wine, --ink)`. The ink tail is what reads muddy — this replaces
all three layers.

Decision: keep the gold radial glows on top of the new gradient so the area
around the arc still blooms, or drop them if they flatten the crimson. Resolve
at Phase 1 against a real render.

### Arc geometry (locked)

Derived from the user's screenshot:

- Circle centred off-canvas right: `x ≈ 1.3 × viewport width`, `y ≈ 0.42 × hero height`
- Radius `≈ 1.05 × viewport width`
- Visible crescent: right `~35%` of the viewport
- Slots: portrait tiles in a vertical ribbon, right edge cropped by the crescent
- Gold rim: `~4px` solid edge plus a soft outer bloom, following the curve

### Slots (locked)

- Desktop: 6 visible slots
- Mobile (<768px): full arc, **3 slots** — keep the crescent, fewer tiles, with a
  soft red scrim behind the H1 so text stays readable

### Photo pool (locked)

**Whole gallery.** Every `GALLERY_ITEMS` entry in `gallery-data.js:28` that has an
`image`; video entries excluded. Items added later (including live manifest
uploads) are eligible automatically — nothing to maintain.

### Flow timing (locked)

- Hold: **2.5s** per photo
- Crossfade: **~900ms**
- Slot offsets staggered **~1s** apart, so changes ripple down the arc instead of
  flashing together

### Constraints noted in Phase 0

- `GALLERY_ITEMS` is already loaded on the homepage before `index.js`, so the arc
  shares the gallery's photo pool with no duplication.
- `.hero` is already `position:relative; overflow:hidden`, and `.hero-content`
  is at `z-index:2` — the arc layer takes `z-index:0` with no structural change.
- Gallery media are full-size R2 files (only the two news photos have `-sm`
  variants). Performance may need small thumbs before shipping.
- `index.css:19` already kills animations under `prefers-reduced-motion`, so the
  arc gets a frozen-still fallback for free.

## Round 2 — category bands, scrim, splash (2026-12-02)

The owner saw the first build and gave specific feedback. All of it is
implemented; none of it is committed.

**1. Each band of the crescent is now bound to a set of gallery categories**
(not one shuffled pool):

| band | categories |
|---|---|
| 1 (top) | Cakes for Men, Cakes for Boys |
| 2 (middle) | Small Chops, Cakes for Women |
| 3 (bottom) | Cakes for Girls, Catering & Events |

A phone shows one slot per band (3). Anything wider shows two per band (6), in
the same top-to-bottom order, so the three sections survive on desktop. Each
band rotates randomly inside its own pool only, capped at 14 images per band.
The mapping is `LINE_CATEGORIES` at the top of `heroArcRotation()` in
`index.js` — the only place it lives.

**Not in the arc:** Wedding Cakes, Traditional Wedding Cakes, Anniversary, and
the plain `Cakes` bucket. They remain in the full gallery. Asked the owner
whether weddings should join a band.

**2. The veiled / purple look was the old scrim, not the hero colour.** It was
`rgba(133,2,15,.55)` laid straight over the photos — a desaturated maroon over
cream cake reads as mauve. Replaced with two lighter layers on `.hero::after`,
now at *every* width (it used to exist only under 768px, which is why the
headline went invisible on a desktop):

- a soft crimson radial behind the copy, giving the H1 its own ground, and
- a warm red wash (`rgba(211,4,32,0.05 → 0.16)`) over the tiles that warms
  rather than greys them.

The H1 also carries a soft dark halo (`text-shadow`) as a second guard.

**Round 3 — the veil got deliberately heavy.** The owner's position: the tiles
are not content, they are texture that keeps someone on the page. So the arc is
now darkened on purpose:

- `.hero-arc-ribbon::after` — `mix-blend-mode: multiply` with a saturated
  crimson ramp, heaviest at the crescent's inner edge (beside the copy) and
  clearing toward the dream edge. Multiply is the key: it converts cream cake
  to deep crimson instead of the mauve an alpha-maroon wash produced.
- It lives on the ribbon (50vw), not the disc (300vh) — a percentage gradient
  across the disc puts the whole visible slice inside its first stop and reads
  as one flat band.
- `.hero::after` deepened alongside it: radial
  `rgba(94,2,16,.86 → 0)` and a right-hand wash to `rgba(116,4,20,.34)`.

Knobs: raise the red stops in the ribbon veil to go darker, lower to go softer.

**Round 5 — the live glitch, and why the geometry changed.** On the live site
the arc's edge flickered between curved and straight, appearing and
disappearing, *on every photo change*. Cause: the crescent was a 300vh disc with
`border-radius: 50%`, `overflow: hidden` and a blurred box-shadow ring. A
rounded, clipped, blurred layer three screens wide can't stay rasterised on a
phone GPU; each crossfade invalidated it, and the re-raster briefly drew it
unclipped — hence the straight edge.

Replaced with geometry that never exceeds the hero's box:

- `--arc-bulge` / `--arc-r` / `--arc-cx` on `.hero` (JS writes px; CSS carries
  vw/vh fallbacks),
- the curve is a `mask-image: radial-gradient(circle …)` on `.hero-arc`,
- the gold rim is a ring `radial-gradient` on a separate `.hero-arc-rim` layer
  (it can't live inside the masked element or the mask would cut it off),
- the ribbon is positioned at `--arc-bulge` directly, with no disc wrapper,
- slot images get `transform: translateZ(0)` + `will-change: opacity` so a fade
  repaints the image, not the ribbon.

Mask and rim read the same three properties, so the cut edge and the gold line
cannot drift apart. The veil's multiply is unchanged.

**Round 4 — three tiles sitewide, veil eased.** Six tiles read as busy even on a
large display, so `CFG.slots` is **3 at every width** — one per band, which is
also what makes each band legible. Four remains the ceiling if a big display
ever needs one (bands then split 2/1/1, which is why three is the comfortable
number). Knock-ons handled:

- the phone breakpoint no longer rebuilds (slot count is width-independent);
  crossing 768px just re-measures the bulge,
- the ribbon dropped from 120vh to 105vh — at three tiles, 120% would have
  cropped the outer two by a third each,
- the `:nth-child(n+4)` hide rule is gone (nothing to hide).

The veil came back **lighter and less flat**: the two near-identical heavy stops
became a six-stop ramp (`rgba(172,28,46,.80)` → transparent), and both scrims
were eased about 0.06-0.08 alpha. Multiply is still what keeps the photos
crimson rather than mauve.

**3. Loading screen** (`#splash` in `index.html`, `.splash` in `index.css`).
White field, the crest, three dots in wine / gold / white (the white dot needs
a hairline ink ring to exist on white). Nothing else. It fades at **3s** on its
own via CSS, so it can never trap a visitor if JS dies; `splashGate()` in
`index.js` removes the node once `load` fires (capped at 4.5s) and after the
3.6s minimum, and records `lcSplashSeen` so a reload in the same tab skips it.
A tiny inline script in `<head>` sets `html.splash-seen` before first paint.

**3a. The three seconds are working time.** The arc does its fetching behind
the curtain instead of after it:

- all six tiles in the first build request `fetchpriority="high"`, so they beat
  the below-the-fold images (the about photo is already `loading="lazy"`), and
- once those six have landed (or 2.5s passed), `warmTheRest()` pulls the
  remaining ~14-per-band pool in the background, 160ms apart, keeping the
  `Image` objects referenced so the requests aren't collected.

So the first crossfades after the splash have nothing left to download.
The splash is now **2.5s** (CSS delay + `SPLASH_MS`, together with the
0.6s fade).

**3b. Small image variants (`-sm.webp`).** The arc was pulling ~120KB
full-size originals for tiles it shows at 150-200px. New pipeline:

- `tools/make-thumbs.mjs` — reads `gallery-data.js` itself (no JS
  parser, no page globals), downloads each photo from R2, resizes with
  ffmpeg to 560px webp q62 into a mirror tree under `img-thumbs/`.
  Resumable, retries transport errors, never retries a 404.
  Built: **296 files, 37MB → 9MB (24% of the originals)**.
- `tools/upload-thumbs.mjs` — PUTs that tree into `la-creme-media`
  over R2's S3 endpoint with self-signed SigV4 (no wrangler, no deps).
  Credentials come from env vars or a gitignored
  `tools/.r2-credentials`. Has `--dry`, `--limit`, `--prefix`.
- `thumbUrl()` in `config.js` derives `foo.jpg → foo-sm.webp`; both the
  initial tiles and the warmed pool ask for it, each with an
  `onerror` fallback to the original.

**Uploaded 2026-12-02**: 296 objects, 9.0MB, 0 failures — every file in
`img-thumbs/` is now at the same key in `la-creme-media`, verified
serving `image/webp` with `cache-control: public, max-age=31536000,
immutable` (matching the originals). `THUMB_VARIANTS_READY` in
`config.js` is `true`.

To regenerate after adding photos to the gallery:

```
node tools/make-thumbs.mjs          # resumable, skips what exists
node tools/upload-thumbs.mjs
```

Credentials for the second step live in gitignored
`tools/.r2-credentials` (R2 API token, Object Read & Write, bucket
scoped to `la-creme-media`).

**Still open:** the shape itself (gentle bow, short/wide tiles, soft gold rim)
— the owner hasn't said whether that geometry is now right. And the rotation
still pulls full-size gallery images; small variants would cut mobile weight.

## Phase 1 — Background swap

Replace the `background` block on `.hero` (`index.css:253`) with the locked
gradient. Decide there whether the two gold radial glows stay. Nothing else
changes: `.hero-content`, scroll cue, CTAs, `#home` observer all untouched.

Acceptance: hero is structurally identical; only the red changes.

## Phase 2 — Arc layer (markup + CSS, static photos)

Add one empty `.hero-arc` container inside `.hero` (absolute, right, full height,
`z-index:0`), shape it with `border-radius:50%` + negative right offset and
`overflow:hidden` so photos clip to the crescent, and add the gold rim.
Fill with 5–6 hardcoded `<img>` slots to prove the composition at desktop and
phone widths.

Acceptance: matches the screenshot composition, static.

## Phase 3 — Rotation engine

One small module in `index.js`: pool from `GALLERY_ITEMS` entries with an
`image`; per slot, pick a random photo not currently shown, preload, crossfade
in, hold 2.5s, fade out, repeat. Staggered offsets. Pause on
`visibilitychange`; honour `prefers-reduced-motion` by freezing. Config object
at the top (`SLOT_COUNT`, `HOLD_MS`, `FADE_MS`, `STAGGER_MS`) so tuning stays
one-line.

Acceptance: continuous flow, no jank, no repeated neighbours.

## Resolved: "the arc renders as nothing"

The arc was never broken. The page being inspected wasn't this file: it is
opened over `file:///C:/xampp/htdocs/La%20creme/index.html` (no Apache in the
loop), and the browser was painting a cached copy of the document. The console
check proved it — `.hero-arc` only came back `false` because that markup wasn't
in the rendered document at all.

What the detour cost, and what to take from it:

- Two CSS rewrites were spent on a symptom that had nothing to do with CSS.
  The cheap check that would have caught it in one step was asking for
  `location.href` / `!!document.querySelector('.hero-arc')` **before** touching
  any styling.
- `file://` documents are cached hard by Chrome and a normal reload often does
  not re-validate them. When a change doesn't appear: open a fresh tab, add a
  query string, or use a private window. (A local Apache URL would avoid this
  entirely.)
- A screenshot settled the colour question immediately: the old gradient is
  dark → bright → dark top-to-bottom, the new one is dark top-left → bright
  bottom-right.

The `clip-path` + `drop-shadow` version was replaced by the plain disc during
the detour. That's still the better implementation — no exotic features, and
the geometry is now written in px from the measured hero.

## Phase 4 — Polish & verify

- Text contrast over the arc at phone widths (scrim if needed)
- Mobile performance: small thumbs if full-size R2 images are too heavy
- Regression pass: nav `past-hero` toggle, mobile dock reveal, ticker, CTAs,
  gallery page
