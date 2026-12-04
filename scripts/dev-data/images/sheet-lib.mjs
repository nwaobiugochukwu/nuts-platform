// Shared helper: builds a labelled contact sheet (grid of thumbnails) so images can be reviewed in bulk.
import sharp from 'sharp';
export async function contactSheet(items, outPath, { cols = 4, cell = 360 } = {}) {
  const rows = Math.ceil(items.length / cols);
  const labelH = 34;
  const composites = [];
  for (let i = 0; i < items.length; i++) {
    const { buf, label } = items[i];
    const x = (i % cols) * cell, y = Math.floor(i / cols) * (cell + labelH);
    const thumb = await sharp(buf).resize(cell - 6, cell - 6, { fit: 'contain', background: '#ffffff' }).jpeg({ quality: 80 }).toBuffer();
    composites.push({ input: thumb, left: x + 3, top: y + 3 });
    const safe = String(label).replace(/&/g, '&amp;').replace(/</g, '&lt;').slice(0, 52);
    composites.push({ input: Buffer.from(`<svg width="${cell}" height="${labelH}"><rect width="${cell}" height="${labelH}" fill="#111"/><text x="6" y="23" font-size="16" font-family="sans-serif" fill="#fff">${safe}</text></svg>`), left: x, top: y + cell });
  }
  await sharp({ create: { width: cols * cell, height: rows * (cell + labelH), channels: 3, background: '#cccccc' } }).composite(composites).jpeg({ quality: 78 }).toFile(outPath);
}
