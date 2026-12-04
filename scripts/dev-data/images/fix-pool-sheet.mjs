import fs from 'node:fs/promises';
import sharp from 'sharp';
import { contactSheet } from './sheet-lib.mjs';
const m = JSON.parse(await fs.readFile('/home/ugo/projects/NUTS/scripts/dev-data/images/manifest.json', 'utf8'));
const types = ['leather-duffel','benin-head','benin-plaque','wooden-mask','smoked-fish','honey-jar','chili-powder','spice-collection','handmade-soap','shea-butter','coral-necklace','wooden-stool','agbada','perfume-bottle','dried-chilies','kaftan','shirt-dress','adire-textile'];
const rows = m.filter((x) => types.includes(x.type));
console.log(rows.length, 'pool images');
const W = '/home/ugo/nuts-image-fix-work/';
await fs.mkdir(W + 'pool', { recursive: true });
const items = [];
for (const x of rows) {
  const r = await fetch(x.url.replace('/upload/', '/upload/w_600,c_limit/'));
  const buf = Buffer.from(await r.arrayBuffer());
  items.push({ buf, label: x.id });
}
const per = 15;
for (let s = 0; s * per < items.length; s++) {
  await contactSheet(items.slice(s * per, (s + 1) * per), `${W}pool/pool-${s + 1}.jpg`, { cols: 5, cell: 300 });
}
console.log('sheets', Math.ceil(items.length / per));
