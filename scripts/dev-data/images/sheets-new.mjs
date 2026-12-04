// Builds review sheets for finished-but-not-yet-sheeted types (uses fetch.log and reviewed.txt in the workdir).
//   node sheets-new.mjs <workdir> <batchname>
import fs from 'node:fs/promises';
import path from 'node:path';
import { contactSheet } from './sheet-lib.mjs';
const [work, batch] = process.argv.slice(2);
const log = await fs.readFile(path.join(work, 'fetch.log'), 'utf8');
const done = new Set((await fs.readFile(path.join(work, 'reviewed.txt'), 'utf8').catch(() => '')).split('\n').filter(Boolean));
const keys = [...log.matchAll(/^([a-z0-9-]+): (\d+) candidates/gm)].filter((m) => +m[2] > 0).map((m) => m[1]).filter((k, i, a) => a.indexOf(k) === i && !done.has(k));
const files = (await fs.readdir(path.join(work, 'cand'))).filter((f) => keys.some((k) => new RegExp(`^${k}-\\d+\\.jpg$`).test(f)))
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
const items = [];
for (const f of files) items.push({ buf: await fs.readFile(path.join(work, 'cand', f)), label: f.replace('.jpg', '') });
await fs.mkdir(path.join(work, 'review'), { recursive: true });
let s = 0;
for (let i = 0; i < items.length; i += 15) { s++; await contactSheet(items.slice(i, i + 15), path.join(work, 'review', `${batch}-${String(s).padStart(2, '0')}.jpg`), { cols: 5, cell: 300 }); }
await fs.appendFile(path.join(work, 'reviewed.txt'), keys.join('\n') + '\n');
console.log(`${items.length} images, ${s} sheets, types: ${keys.join(',')}`);
