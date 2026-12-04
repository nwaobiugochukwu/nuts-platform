import fs from 'node:fs/promises';
import { contactSheet } from './sheet-lib.mjs';
const rows = JSON.parse(await fs.readFile(process.argv[2], 'utf8'));
const out = process.argv[3];
const seen = new Map();
for (const r of rows) { if (!seen.has(r.url)) seen.set(r.url, []); seen.get(r.url).push(r.name); }
const items = [];
let n = 0;
for (const [url, names] of seen) {
  n++;
  const t = url.replace('/upload/', '/upload/w_500,c_limit,q_auto/');
  const res = await fetch(t); const buf = Buffer.from(await res.arrayBuffer());
  items.push({ buf, label: `E${n} ${names[0].slice(0, 40)}` });
  console.log(`E${n}\t${url.split('/').pop()}\t${names.join(' || ').slice(0, 120)}`);
}
for (let i = 0; i < items.length; i += 12) await contactSheet(items.slice(i, i + 12), `${out}-${i / 12 + 1}.jpg`);
console.log('sheets', Math.ceil(items.length / 12));
