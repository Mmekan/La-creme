#!/usr/bin/env node
/* ============================================================
   upload-thumbs.mjs — puts the img-thumbs/ tree into the R2 bucket.

   Companion to tools/make-thumbs.mjs. That one only writes files; this
   one ships them, so a failed upload can be retried without
   re-encoding 297 photos.

   It talks to R2's S3-compatible endpoint directly over HTTPS and signs
   its own requests (AWS SigV4, ~60 lines, no dependencies) because
   wrangler isn't installed in this project and adding a 40MB CLI for
   one PUT loop isn't worth it.

   CREDENTIALS — create an R2 API token in the Cloudflare dashboard:
     R2 > Manage R2 API Tokens > Create API token
       permissions: Object Read & Write
       scope: this bucket only (la-creme-media)
   It hands you an Access Key ID and a Secret Access Key. Then:

     PowerShell:
       $env:R2_ACCOUNT_ID="<account id>"
       $env:R2_ACCESS_KEY_ID="<key id>"
       $env:R2_SECRET_ACCESS_KEY="<secret>"
       node tools/upload-thumbs.mjs --dry      # lists what it would send
       node tools/upload-thumbs.mjs            # sends it

   Options:
     --dry            show the work, upload nothing
     --limit=20       first N files only (a smoke test)
     --bucket=name    override la-creme-media
     --prefix=img/    only files under this key prefix

   Everything is uploaded with the key it has in img-thumbs/, so
   img-thumbs/img/offload/x-sm.webp lands at img/offload/x-sm.webp —
   exactly the name thumbUrl() in config.js asks for.
============================================================ */

import { createHash, createHmac } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const SRC_ROOT = resolve(root, 'img-thumbs');

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const limitArg = args.find(a => a.startsWith('--limit='));
const limit = limitArg ? Number(limitArg.split('=')[1]) : 0;
const bucketArg = args.find(a => a.startsWith('--bucket='));
const BUCKET = bucketArg ? bucketArg.split('=')[1] : 'la-creme-media';
const prefixArg = args.find(a => a.startsWith('--prefix='));
const prefix = prefixArg ? prefixArg.split('=')[1] : '';

/* Credentials come from the environment, or from a local
   tools/.r2-credentials file (gitignored) with three KEY=VALUE lines.
   The file exists so the secret never has to be pasted into a chat,
   pasted into a shell history, or typed twice:

     R2_ACCOUNT_ID=...
     R2_ACCESS_KEY_ID=...
     R2_SECRET_ACCESS_KEY=... */
async function loadCredentials() {
  const env = {
    account: process.env.R2_ACCOUNT_ID,
    keyId: process.env.R2_ACCESS_KEY_ID,
    secret: process.env.R2_SECRET_ACCESS_KEY,
  };
  if (env.account && env.keyId && env.secret) return env;

  let raw;
  try {
    raw = await readFile(join(root, 'tools/.r2-credentials'), 'utf8');
  } catch {
    return env;   // neither source — the check below explains it
  }
  const map = {};
  for (const line of raw.split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) map[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
  }
  return {
    account: env.account || map.R2_ACCOUNT_ID,
    keyId: env.keyId || map.R2_ACCESS_KEY_ID,
    secret: env.secret || map.R2_SECRET_ACCESS_KEY,
  };
}

const creds = await loadCredentials();
const ACCOUNT = creds.account;
const KEY_ID = creds.keyId;
const SECRET = creds.secret;

if (!dry && (!ACCOUNT || !KEY_ID || !SECRET)) {
  console.error('missing credentials. either:');
  console.error('  - set R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY, or');
  console.error('  - put them in tools/.r2-credentials (see the header of this file)');
  process.exit(1);
}

/* ---------- walk img-thumbs/ ---------- */

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await walk(full));
    else out.push(full);
  }
  return out;
}

let files;
try {
  files = await walk(SRC_ROOT);
} catch {
  console.error(`nothing at ${SRC_ROOT} — run: node tools/make-thumbs.mjs`);
  process.exit(1);
}

files = files
  .filter(f => !prefix || relative(SRC_ROOT, f).replace(/\\/g, '/').startsWith(prefix))
  .slice(0, limit || undefined);

if (!files.length) {
  console.log('no files to upload');
  process.exit(0);
}

/* ---------- SigV4 ---------- */

const sha256 = buf => createHash('sha256').update(buf).digest('hex');
const hmac = (key, str) => createHmac('sha256', key).update(str).digest();

// Every path segment is encoded, but the slashes between them are not.
const encodeKey = key => key.split('/').map(seg =>
  encodeURIComponent(seg).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
).join('/');

const CONTENT_TYPES = {
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
};

async function put(key, body, contentType) {
  const host = `${ACCOUNT}.r2.cloudflarestorage.com`;
  const path = `/${BUCKET}/${encodeKey(key)}`;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');  // 20261202T170000Z
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256(body);

  // Signed headers must be sorted by name; host is signed because R2 is
  // addressed by a virtual-host bucket URL rather than a path.
  const canonicalHeaders =
    `host:${host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = [
    'PUT', path, '', canonicalHeaders, signedHeaders, payloadHash,
  ].join('\n');

  const scope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256', amzDate, scope, sha256(Buffer.from(canonicalRequest)),
  ].join('\n');

  let signingKey = hmac(`AWS4${SECRET}`, dateStamp);
  signingKey = hmac(signingKey, 'auto');       // R2's region
  signingKey = hmac(signingKey, 's3');
  signingKey = hmac(signingKey, 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');

  const res = await fetch(`https://${host}${path}`, {
    method: 'PUT',
    headers: {
      host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      'content-type': contentType,
      // Match what the originals already serve (checked on the live
      // bucket). Unsigned on purpose — it isn't in signedHeaders, and
      // R2 only requires the headers it was told to sign.
      'cache-control': 'public, max-age=31536000, immutable',
      authorization:
        `AWS4-HMAC-SHA256 Credential=${KEY_ID}/${scope}, ` +
        `SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
    body,
  });

  if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
}

/* ---------- run ---------- */

const kb = n => `${Math.round(n / 1024)}KB`;
console.log(`${files.length} file(s) → r2://${BUCKET}/${prefix || ''}${dry ? '   (dry run)' : ''}\n`);

let sent = 0, failed = 0, bytes = 0;
const PARALLEL = 4;

let cursor = 0;
await Promise.all(Array.from({ length: PARALLEL }, async () => {
  while (cursor < files.length) {
    const file = files[cursor++];
    const key = relative(SRC_ROOT, file).replace(/\\/g, '/');
    try {
      const info = await stat(file);
      if (!dry) {
        const body = await readFile(file);
        const ext = key.slice(key.lastIndexOf('.')).toLowerCase();
        await put(key, body, CONTENT_TYPES[ext] || 'application/octet-stream');
        bytes += body.length;
      }
      sent++;
      console.log(`  ${dry ? 'would put' : 'put '} ${key}  ${kb(info.size)}`);
    } catch (err) {
      failed++;
      console.error(`  FAIL ${key} — ${err.message}`);
    }
  }
}));

console.log(`\n${dry ? 'would upload' : 'uploaded'} ${sent}, failed ${failed}${bytes ? `, ${(bytes / 1048576).toFixed(1)}MB` : ''}`);
if (failed) process.exitCode = 1;
