// Removes ONLY Cloudinary assets that carry the tag nuts-seed-large (the large-seed image pool).
// Never touches other folders; the older nuts-development/seed/products assets are not tagged and stay.
//
//   node scripts/dev-data/images/cleanup-cloudinary.mjs            # dry run: lists what would be deleted
//   node scripts/dev-data/images/cleanup-cloudinary.mjs --delete   # actually deletes those assets
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const TAG = 'nuts-seed-large';
const env = Object.fromEntries((await fs.readFile(path.join(repo, 'apps/api/.env.development'), 'utf8'))
  .split(/\r?\n/).filter((l) => /^CLOUDINARY_/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '')]));
const { v2: cloudinary } = createRequire(path.join(repo, 'apps/api/package.json'))('cloudinary');
cloudinary.config({ cloud_name: env.CLOUDINARY_CLOUD_NAME, api_key: env.CLOUDINARY_API_KEY, api_secret: env.CLOUDINARY_API_SECRET, secure: true });

const ids = [];
let bytes = 0, cursor;
do {
  const r = await cloudinary.api.resources_by_tag(TAG, { max_results: 500, next_cursor: cursor });
  for (const a of r.resources) { ids.push(a.public_id); bytes += a.bytes; }
  cursor = r.next_cursor;
} while (cursor);
console.log(`${ids.length} assets tagged ${TAG}, ${(bytes / 1048576).toFixed(2)} MB`);
for (const id of ids) console.log(' ', id);
if (!process.argv.includes('--delete')) { console.log('Dry run only. Re-run with --delete to remove them.'); process.exit(0); }
for (let i = 0; i < ids.length; i += 100) await cloudinary.api.delete_resources(ids.slice(i, i + 100));
console.log('Deleted.');
