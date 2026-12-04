// Step 2 of the image pipeline: upload the VISUALLY VERIFIED candidates to Cloudinary and write manifest.json.
//
//   NODE_OPTIONS="--dns-result-order=ipv4first --network-family-autoselection-attempt-timeout=5000" \
//     node scripts/dev-data/images/upload-images.mjs <workdir> [--dry]
//
// Inputs   <workdir>/candidates.json   (from fetch-candidates.mjs)
//          <workdir>/verified.json     { "<type-key>": [1, 3, "other-type-2"], ... }  approved by eye; a string reassigns
//                                      a candidate that was found for a different type
//          <workdir>/existing.json     [{ url, name }]  images already on Cloudinary (reused, never re-uploaded)
//          types.json                  (types with an "existing" list reuse those Cloudinary assets)
// Uploads  resized copies (max 1200px, ~200 KB) to nuts-development/seed/products-large with tag nuts-seed-large,
//          deterministic public ids, skipping any that already exist. Credentials come from apps/api/.env.development
//          and are never printed. Each stored URL is verified to answer HTTP 200 with an image content type.
// Output   scripts/dev-data/images/manifest.json
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const work = path.resolve(process.argv[2] ?? './work');
const dry = process.argv.includes('--dry');
const FOLDER = 'nuts-development/seed/products-large';
const TAG = 'nuts-seed-large';

const env = Object.fromEntries((await fs.readFile(path.join(repo, 'apps/api/.env.development'), 'utf8'))
  .split(/\r?\n/).filter((l) => /^CLOUDINARY_/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '')]));
const require = createRequire(path.join(repo, 'apps/api/package.json'));
const { v2: cloudinary } = require('cloudinary');
cloudinary.config({ cloud_name: env.CLOUDINARY_CLOUD_NAME, api_key: env.CLOUDINARY_API_KEY, api_secret: env.CLOUDINARY_API_SECRET, secure: true });

const types = JSON.parse(await fs.readFile(path.join(here, 'types.json'), 'utf8'));
const cands = new Map(JSON.parse(await fs.readFile(path.join(work, 'candidates.json'), 'utf8')).map((c) => [c.id, c]));
const verified = JSON.parse(await fs.readFile(path.join(work, 'verified.json'), 'utf8'));
const existing = JSON.parse(await fs.readFile(path.join(work, 'existing.json'), 'utf8'));
const manifest = [];
let uploaded = 0, bytesUp = 0, reused = 0;

async function shrink(file) {
  for (const q of [80, 72, 64, 56, 48]) {
    const buf = await sharp(file).rotate().resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: q, mozjpeg: true }).toBuffer();
    if (buf.length <= 230_000 || q === 48) return buf;
  }
}
async function check(url) {
  const r = await fetch(url, { method: 'HEAD' });
  const ct = r.headers.get('content-type') ?? '';
  if (!r.ok || !ct.startsWith('image/')) throw new Error(`bad asset ${url} -> ${r.status} ${ct}`);
  return Number(r.headers.get('content-length') ?? 0);
}

for (const t of types) {
  // 1. reuse of images already on Cloudinary (checked by eye earlier)
  for (const id of t.existing ?? []) {
    const row = existing.find((e) => e.url.includes(id));
    if (!row) { console.log(`MISSING existing image ${id} for ${t.key}`); continue; }
    await check(row.url);
    manifest.push({ id: `${t.key}-e${id.slice(0, 6)}`, type: t.key, category: t.category ?? null, kind: t.logo ? 'logo' : 'product', origin: 'existing-cloudinary',
      public_id: row.url.split('/upload/')[1].replace(/^v\d+\//, '').replace(/\.[a-z]+$/, ''), url: row.url, source: 'pre-existing asset in nuts-development/seed/products',
      license: 'n/a (already hosted by the project)', artist: null, verified_visually: true });
    reused++;
  }
  // 2. approved Wikimedia Commons candidates
  for (const v of verified[t.key] ?? []) {
    const cid = typeof v === 'number' ? `${t.key}-${v}` : v; // a string reassigns a candidate found for another type
    const c = cands.get(cid);
    if (!c) { console.log(`unknown candidate ${cid}`); continue; }
    const publicId = `${FOLDER}/${c.id}`;
    let res = null;
    try { res = await cloudinary.api.resource(publicId); } catch (e) { if (e?.error?.http_code !== 404 && e?.http_code !== 404) throw e; }
    if (res) reused++;
    else if (dry) console.log(`would upload ${publicId}`);
    else {
      const buf = await shrink(c.file);
      res = await new Promise((ok, no) => cloudinary.uploader.upload_stream({ public_id: publicId, overwrite: false, unique_filename: false, use_filename: false, resource_type: 'image', tags: [TAG] },
        (err, r) => (err ? no(err) : ok(r))).end(buf));
      uploaded++; bytesUp += res.bytes;
    }
    if (!res) continue;
    await check(res.secure_url);
    manifest.push({ id: c.id, type: t.key, category: t.category ?? null, kind: t.logo ? 'logo' : 'product', origin: 'wikimedia-commons', public_id: res.public_id,
      url: res.secure_url, bytes: res.bytes, width: res.width, height: res.height, source: c.source, license: c.license, artist: c.artist, title: c.title, verified_visually: true });
  }
}
await fs.writeFile(path.join(here, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify({ manifestImages: manifest.length, uploadedNow: uploaded, reusedOrExisting: reused, bytesUploadedNow: bytesUp, mbUploadedNow: +(bytesUp / 1048576).toFixed(2) }));
