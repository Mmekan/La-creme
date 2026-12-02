#!/usr/bin/env node
/* ============================================================
   make-thumbs.mjs — builds the `-sm` variants the hero arc asks for.

   The gallery photos on R2 are full-size (100KB-2MB). The arc shows
   each one at roughly 150x90 CSS px, so a 560px-wide copy is more than
   enough even on a 2x screen and costs about a tenth of the bytes.
   Every original gets a twin beside it:

     img/offload/InShot_123.jpg  ->  img/offload/InShot_123-sm.jpg

   thumbUrl() in config.js derives that same name at runtime, and falls
   back to the original if the twin isn't there yet — so this can be run
   for a subset today and the site stays correct either way.

   Nothing is uploaded here. This writes a mirror tree under
   img-thumbs/, then tools/upload-thumbs.mjs puts those objects in the
   bucket. Keeping the two steps apart means a slow upload can be
   retried without re-encoding anything.

   Run:
     node tools/make-thumbs.mjs                 all gallery photos
     node tools/make-thumbs.mjs --only-arc      just the six hero bands
     node tools/make-thumbs.mjs --force         re-encode what exists
     node tools/make-thumbs.mjs --limit=20      a quick sample

   Resumable: an existing output is skipped, so re-running after an
   interruption continues where it stopped.
============================================================ */

import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const OUT_ROOT = resolve(root, 'img-thumbs');

// Matches LINE_CATEGORIES at the top of heroArcRotation() in index.js.
// Duplicated on purpose: this is a build-time tool and must not depend
// on the page's JS globals. Keep the two in step.
const ARC_CATEGORIES = [
  'Cakes for Men', 'Cakes for Boys',
  'Small Chops', 'Cakes for Women',
  'Cakes for Girls', 'Catering & Events',
];

/* 560px webp q62, measured against these photos: ~48KB against a ~120KB
   original, and less than half the decode work. The originals are
   already compressed 1080px Facebook exports, so the savings come from
   the smaller frame more than from the codec — 720px was within a few
   KB of the original and not worth the pass. */
const WIDTH = 560;     // ~2x the tile on a phone, still sharp on desktop
const QUALITY = 62;    // libwebp quality
const PARALLEL = 6;    // keep in step with the browser's per-host limit

const args = process.argv.slice(2);
const onlyArc = args.includes('--only-arc');
const force = args.includes('--force');
const limitArg = args.find(a => a.startsWith('--limit='));
const limit = limitArg ? Number(limitArg.split('=')[1]) : 0;

/* ---------- read the two files we need, without executing them ---------- */

const configSrc = await readFile(join(root, 'config.js'), 'utf8');
const base = configSrc.match(/R2_BASE_URL\s*=\s*'([^']+)'/);
if (!base) throw new Error('could not find R2_BASE_URL in config.js');
const R2_BASE_URL = base[1];

const gallerySrc = await readFile(join(root, 'gallery-data.js'), 'utf8');
// One item per {...} block; gallery entries never nest braces, so this
// split is enough and doesn't need a JS parser.
const items = [];
for (const block of gallerySrc.split('\n').join(' ').match(/\{[^{}]*\}/g) || []) {
  const img = block.match(/image:\s*mediaUrl\('([^']+)'\)/);
  if (!img) continue;
  const cat = block.match(/category:'([^']+)'/);
  items.push({ path: img[1], category: cat ? cat[1] : '' });
}

const seen = new Set();
const wanted = items.filter(it => {
  if (!it.path.startsWith('img/')) return false;
  if (onlyArc && !ARC_CATEGORIES.includes(it.category)) return false;
  if (seen.has(it.path)) return false;
  seen.add(it.path);
  return true;
}).slice(0, limit || undefined);

if (!wanted.length) {
  console.log('nothing to do — no matching images in gallery-data.js');
  process.exit(0);
}

// Keep in step with thumbUrl() in config.js: same name, -sm, .webp.
const thumbPath = rel => rel.replace(/\.(jpe?g|png)$/i, '-sm.webp');
const kb = n => `${Math.round(n / 1024)}KB`;

console.log(`${wanted.length} photo(s) → ${OUT_ROOT}`);
console.log(`width ${WIDTH}px, quality ${QUALITY}, ${PARALLEL} at a time\n`);

let done = 0, skipped = 0, failed = 0;
let bytesIn = 0, bytesOut = 0;
let tempSeq = 0;

// Six parallel fetches against a public bucket occasionally drop a
// connection (seen once while building this). Retry the transport
// errors and 5xx, but never a 404 — that means the original is gone and
// retrying won't help.
async function fetchImage(url, tries = 3) {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      if (res.status < 500) throw new Error(`HTTP ${res.status}`);
      if (i >= tries - 1) throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      if (i >= tries - 1) throw err;
    }
    await new Promise(r => setTimeout(r, 400 * (i + 1)));
  }
}

async function makeOne(item) {
  const outRel = thumbPath(item.path);
  const outAbs = join(OUT_ROOT, outRel);
  const label = outRel.replace(/^img\//, '');

  if (!force) {
    try {
      const s = await stat(outAbs);
      if (s.size > 0) { skipped++; return; }
    } catch { /* not there yet — carry on */ }
  }

  // One scratch pair per item: execFile has no stdin, so ffmpeg reads a
  // real file. The directory is unique per call, which is what keeps the
  // parallel workers from overwriting each other.
  let scratch = '';
  try {
    const buf = await fetchImage(`${R2_BASE_URL}/${item.path}`);

    scratch = await mkdtemp(join(tmpdir(), `lc-thumb-${tempSeq++}-`));
    const srcAbs = join(scratch, 'in.jpg');
    const resAbs = join(scratch, 'out.webp');
    await writeFile(srcAbs, buf);

    // min(560,iw) so a small original is never blown up; -2 keeps the
    // aspect ratio on an even height (jpeg subsampling wants even).
    await run('ffmpeg', [
      '-y', '-loglevel', 'error',
      '-i', srcAbs,
      '-vf', `scale='min(${WIDTH},iw)':-2:flags=lanczos`,
      '-c:v', 'libwebp', '-quality', String(QUALITY),
      '-map_metadata', '-1',   // drop EXIF/ICC baggage the tile can't use
      '-frames:v', '1',
      '-f', 'webp', resAbs,
    ], { maxBuffer: 8 * 1024 * 1024 });

    const out = await readFile(resAbs);
    await mkdir(dirname(outAbs), { recursive: true });
    await writeFile(outAbs, out);

    bytesIn += buf.length;
    bytesOut += out.length;
    done++;
    console.log(`  ${String(done + skipped + failed).padStart(3)}/${wanted.length}  ${label}  ${kb(buf.length)} → ${kb(out.length)}`);
  } catch (err) {
    failed++;
    // ffmpeg's reason is on stderr, which execFile keeps on the error
    // object — worth printing, it's usually "not a jpeg" or a decode.
    const why = String(err.stderr || err.message).trim().split('\n').filter(Boolean).pop();
    console.error(`  FAIL ${label} — ${why}`);
  } finally {
    if (scratch) await rm(scratch, { recursive: true, force: true });
  }
}

// Simple worker pool: PARALLEL fetches in flight, results pushed as they land.
let cursor = 0;
await Promise.all(Array.from({ length: PARALLEL }, async () => {
  while (cursor < wanted.length) await makeOne(wanted[cursor++]);
}));

console.log(`\nbuilt ${done}, skipped ${skipped}, failed ${failed}`);
if (bytesIn) {
  console.log(`bytes: ${kb(bytesIn)} in → ${kb(bytesOut)} out (${Math.round((bytesOut / bytesIn) * 100)}% of original)`);
}
if (failed) process.exitCode = 1;
console.log(`\nnext: node tools/upload-thumbs.mjs`);
