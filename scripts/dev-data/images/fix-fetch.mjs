// Finds candidate photos on Wikimedia Commons for a handful of product types (used to fix the ORIGINAL products' images).
//
//   NODE_OPTIONS="--dns-result-order=ipv4first --network-family-autoselection-attempt-timeout=5000" \
//     node scripts/dev-data/images/fix-fetch.mjs <workdir> <queries.json>
//
// queries.json: { "<key>": ["search query", ...], ... }. Same filters as fetch-candidates.mjs (large JPEGs, public domain / CC0 / CC BY only).
// Writes <workdir>/fix-candidates.json and one contact sheet per key: <workdir>/sheets/fix-<key>.jpg for visual review. Uploads nothing.
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { contactSheet } from './sheet-lib.mjs';

const work = path.resolve(process.argv[2]);
const queries = JSON.parse(await fs.readFile(path.resolve(process.argv[3]), 'utf8'));
const PER = Number(process.env.PER_TYPE ?? 10);
const UA = { 'User-Agent': 'nuts-seed-script/1.0 (local dev seed images)' };
const BAD_TITLE = /(diagram|map|logo|icon|flag|stamp|poster|drawing|illustration|painting|sketch|screenshot|cover|schematic|chart|\.svg|\.png|\.gif|museum|postcard|engraving|manuscript|coin|banknote)/i;
const okLicense = (l) => !!l && /^(CC0|Public domain|PD|CC BY(?! ?-?(SA|NC|ND)))/i.test(l.trim()) && !/(SA|NC|ND)/i.test(l.replace(/^CC BY/i, ''));

async function search(q) {
  const u = 'https://commons.wikimedia.org/w/api.php?' + new URLSearchParams({
    action: 'query', format: 'json', generator: 'search', gsrnamespace: '6', gsrsearch: `${q} filetype:bitmap`, gsrlimit: '40',
    prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiurlwidth: '1000', iiextmetadatafilter: 'LicenseShortName|Artist|ImageDescription',
  });
  for (let a = 0; a < 3; a++) {
    const r = await fetch(u, { headers: UA });
    if (r.ok) return Object.values((await r.json()).query?.pages ?? {});
    await new Promise((res) => setTimeout(res, 1500 * (a + 1)));
  }
  return [];
}

await fs.mkdir(path.join(work, 'fixcand'), { recursive: true });
await fs.mkdir(path.join(work, 'sheets'), { recursive: true });
const all = [];
for (const [key, qs] of Object.entries(queries)) {
  const seen = new Set();
  const picked = [];
  for (const q of qs) {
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
    if (picked.length >= PER) break;
  }
  const items = [];
  let n = 0;
  for (const { p, i, lic } of picked.slice(0, PER)) {
    n++;
    const file = path.join(work, 'fixcand', `${key}-${n}.jpg`);
    try {
      const r = await fetch(i.thumburl, { headers: UA });
      if (!r.ok) throw new Error(String(r.status));
      await fs.writeFile(file, Buffer.from(await r.arrayBuffer()));
    } catch (e) { n--; continue; }
    all.push({ id: `${key}-${n}`, type: key, file, title: p.title, source: i.descriptionurl, license: lic,
      artist: (i.extmetadata?.Artist?.value ?? '').replace(/<[^>]+>/g, '').trim().slice(0, 120), width: i.width, height: i.height });
    items.push({ buf: await fs.readFile(file), label: `${key}-${n} ${p.title.replace(/^File:/, '').slice(0, 30)}` });
    await new Promise((res) => setTimeout(res, 120));
  }
  if (items.length) await contactSheet(items, path.join(work, 'sheets', `fix-${key}.jpg`), { cols: 5, cell: 300 });
  console.log(`${key}: ${items.length} candidates`);
}
await fs.writeFile(path.join(work, 'fix-candidates.json'), JSON.stringify(all, null, 2));
