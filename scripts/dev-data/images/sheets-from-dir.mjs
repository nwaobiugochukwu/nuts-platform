// Builds review sheets from already-downloaded candidates (cand/<type>-<n>.jpg) for the given type keys.
//   node sheets-from-dir.mjs <workdir> <outprefix> <type-key>...
import fs from 'node:fs/promises';
import path from 'node:path';
import { contactSheet } from './sheet-lib.mjs';
const [work, prefix, ...keys] = process.argv.slice(2);
const files = (await fs.readdir(path.join(work, 'cand'))).filter((f) => keys.some((k) => f.startsWith(k + '-') && /^\d+\.jpg$/.test(f.slice(k.length + 1)))).sort(
  (a, b) => keys.findIndex((k) => a.startsWith(k + '-')) - keys.findIndex((k) => b.startsWith(k + '-')) || a.localeCompare(b, undefined, { numeric: true }));
const items = [];
for (const f of files) items.push({ buf: await fs.readFile(path.join(work, 'cand', f)), label: f.replace('.jpg', '') });
let s = 0;
for (let i = 0; i < items.length; i += 15) { s++; await contactSheet(items.slice(i, i + 15), `${prefix}-${String(s).padStart(2, '0')}.jpg`, { cols: 5, cell: 300 }); }
console.log(`${items.length} images -> ${s} sheets`);
