// Step 1 of the image pipeline: find candidate photos for every product type on Wikimedia Commons.
//
//   NODE_OPTIONS="--dns-result-order=ipv4first --network-family-autoselection-attempt-timeout=5000" \
//     [ONLY=key,key] [QUERIES=overrides.json] [PER_TYPE=6] node scripts/dev-data/images/fetch-candidates.mjs <workdir>
//
// Keeps only large JPEGs under public-domain / CC0 / CC BY licenses (no SA / NC / ND), downloads a
// 1000px copy of each, writes <workdir>/candidates.json (with source URL, license and author) and
// numbered contact sheets <workdir>/sheets/sheet-NN.jpg for visual review. Nothing is uploaded here.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { contactSheet } from './sheet-lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const work = path.resolve(process.argv[2] ?? './work');
const PER_TYPE = Number(process.env.PER_TYPE ?? 6);
const UA = { 'User-Agent': 'nuts-seed-script/1.0 (local dev seed images)' };
const types = JSON.parse(await fs.readFile(path.join(here, 'types.json'), 'utf8'));
const only = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null;
// QUERIES=<file.json> replaces the search queries per type key, e.g. { "hoodie": ["incategory:\"Hoodies\""] }
const override = process.env.QUERIES ? JSON.parse(await fs.readFile(process.env.QUERIES, 'utf8')) : {};

const BAD_TITLE = /(diagram|map|logo|icon|flag|stamp|poster|drawing|illustration|painting|sketch|screenshot|cover|schematic|chart|\.svg|\.png|\.gif|museum|postcard|engraving|manuscript|coin|banknote)/i;
const okLicense = (l) => !!l && /^(CC0|Public domain|PD|CC BY(?! ?-?(SA|NC|ND)))/i.test(l.trim()) && !/(SA|NC|ND)/i.test(l.replace(/^CC BY/i, ''));

async function search(q) {
  const u = 'https://commons.wikimedia.org/w/api.php?' + new URLSearchParams({
    action: 'query', format: 'json', generator: 'search', gsrnamespace: '6', gsrsearch: `${q} filetype:bitmap`, gsrlimit: '30',
    prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiurlwidth: '1000', iiextmetadatafilter: 'LicenseShortName|Artist|ImageDescription',
  });
  for (let a = 0; a < 3; a++) {
    const r = await fetch(u, { headers: UA });
    if (r.ok) return Object.values((await r.json()).query?.pages ?? {});
    await new Promise((res) => setTimeout(res, 1500 * (a + 1)));
  }
  return [];
}

await fs.mkdir(path.join(work, 'cand'), { recursive: true });
await fs.mkdir(path.join(work, 'sheets'), { recursive: true });
const candidates = [];
for (const t of types) {
  if (only && !only.has(t.key)) continue;
  const seen = new Set();
  const picked = [];
  for (const q of override[t.key] ?? t.queries) {
    for (const p of await search(q)) {
      const i = p.imageinfo?.[0];
      if (!i || seen.has(p.pageid)) continue;
      const lic = i.extmetadata?.LicenseShortName?.value;
      const ar = i.width / i.height;
      if (i.mime !== 'image/jpeg' || i.width < 900 || i.height < 650 || ar < 0.55 || ar > 1.9) continue;
      if (BAD_TITLE.test(p.title) || !okLicense(lic)) continue;
      seen.add(p.pageid);
      picked.push({ p, i, lic });
    }
    if (picked.length >= PER_TYPE) break;
  }
  let n = 0;
  for (const { p, i, lic } of picked.slice(0, PER_TYPE)) {
    n++;
    const file = path.join(work, 'cand', `${t.key}-${n}.jpg`);
    try {
      const r = await fetch(i.thumburl, { headers: UA });
      if (!r.ok) throw new Error(String(r.status));
      await fs.writeFile(file, Buffer.from(await r.arrayBuffer()));
    } catch (e) { console.log(`skip ${t.key}-${n}: ${e.message}`); n--; continue; }
    candidates.push({
      id: `${t.key}-${n}`, type: t.key, file, title: p.title, source: i.descriptionurl, license: lic,
      artist: (i.extmetadata?.Artist?.value ?? '').replace(/<[^>]+>/g, '').trim().slice(0, 120),
      width: i.width, height: i.height,
    });
    await new Promise((res) => setTimeout(res, 120));
  }
  console.log(`${t.key}: ${n} candidates`);
}
await fs.writeFile(path.join(work, 'candidates.json'), JSON.stringify(candidates, null, 2));

const per = 15;
for (let s = 0; s * per < candidates.length; s++) {
  const items = [];
  for (const c of candidates.slice(s * per, (s + 1) * per)) items.push({ buf: await fs.readFile(c.file), label: c.id });
  await contactSheet(items, path.join(work, 'sheets', `sheet-${String(s + 1).padStart(2, '0')}.jpg`), { cols: 5, cell: 300 });
}
console.log(`total candidates: ${candidates.length}, sheets: ${Math.ceil(candidates.length / per)}`);
