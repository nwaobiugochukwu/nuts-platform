// Uploads the hand-checked replacement photos for the ORIGINAL products to Cloudinary and appends them to manifest.json.
//
//   NODE_OPTIONS="--dns-result-order=ipv4first --network-family-autoselection-attempt-timeout=5000" \
//     node scripts/dev-data/images/fix-upload.mjs <workdir> <id,id,...> [--dry]
//
// <workdir> holds fix-candidates-round*.json (from fix-fetch.mjs); later rounds win for the same id. Each chosen id is resized
// (max 1200px, ~200 KB), uploaded to nuts-development/seed/products-large as fix-<id> with tag nuts-seed-large (skipped when the public id
// already exists in the manifest), and its stored URL is checked for HTTP 200 + an image content type. Existing manifest entries are never
// changed. Credentials come from apps/api/.env.development and are never printed. Writes <workdir>/uploaded.json (id -> secure URL).
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const work = path.resolve(process.argv[2]);
const ids = process.argv[3].split(',');
const dry = process.argv.includes('--dry');
const FOLDER = 'nuts-development/seed/products-large';
const TAG = 'nuts-seed-large';

const env = Object.fromEntries((await fs.readFile(path.join(repo, 'apps/api/.env.development'), 'utf8'))
  .split(/\r?\n/).filter((l) => /^CLOUDINARY_/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '')]));
const require = createRequire(path.join(repo, 'apps/api/package.json'));
const { v2: cloudinary } = require('cloudinary');
cloudinary.config({ cloud_name: env.CLOUDINARY_CLOUD_NAME, api_key: env.CLOUDINARY_API_KEY, api_secret: env.CLOUDINARY_API_SECRET, secure: true });

const cands = new Map();
for (const f of (await fs.readdir(work)).filter((n) => /^fix-candidates-round\d+\.json$/.test(n)).sort()) {
  for (const c of JSON.parse(await fs.readFile(path.join(work, f), 'utf8'))) cands.set(c.id, c);
}
const manifestPath = path.join(here, 'manifest.json');
const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));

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
}

const out = {};
let bytes = 0;
for (const id of ids) {
  const c = cands.get(id);
  if (!c) throw new Error(`unknown candidate ${id}`);
  const publicId = `${FOLDER}/fix-${id}`;
  const known = manifest.find((m) => m.public_id === publicId);
  if (known) { out[id] = known.url; console.log(`reuse ${id}`); continue; }
  const buf = await shrink(c.file);
  if (dry) { console.log(`dry ${id} ${buf.length} bytes`); continue; }
  const res = await cloudinary.uploader.upload(`data:image/jpeg;base64,${buf.toString('base64')}`, {
    public_id: publicId, overwrite: false, resource_type: 'image', tags: [TAG], context: { source: c.source.slice(0, 200), license: c.license },
  });
  await check(res.secure_url);
  bytes += res.bytes;
  out[id] = res.secure_url;
  manifest.push({ id: `fix-${id}`, type: c.type, category: null, kind: 'product', origin: 'wikimedia-commons', public_id: publicId, url: res.secure_url,
    bytes: res.bytes, width: res.width, height: res.height, source: c.source, license: c.license, artist: c.artist, title: c.title, verified_visually: true });
  console.log(`uploaded ${id} ${res.bytes} bytes`);
}
if (!dry) {
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  await fs.writeFile(path.join(work, 'uploaded.json'), JSON.stringify(out, null, 2));
}
console.log(`done: ${Object.keys(out).length} images, ${bytes} bytes uploaded`);
