#!/usr/bin/env node
// A drill for the stock ledger against the real development database: many buyers racing for the last few
// units must never oversell, and the same idempotency key sent many times at once must be recorded once.
// It borrows one real product, takes its stock to zero through the ledger, puts it back through the ledger
// (two lines per run, explained as a drill), and checks that the quantity still equals the sum of its lines.
//
//   docker exec nuts-dev-api node scripts/stock-race-drill.mjs     (or: npm run drill:stock)
//
// It talks to DATABASE_URL, so it only ever runs where the app itself runs. Exit code 0 means it passed.
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const { applyStockChange } = require('../dist/modules/inventory/utils/stock-ledger.util.js');

const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set'); process.exit(2); }
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 20 }) });

const failures = [];
const check = (ok, message) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${message}`); if (!ok) failures.push(message); };
const inTx = (fn) => prisma.$transaction(fn, { timeout: 30_000 });
const sumOfLines = async (productId) =>
  Number((await prisma.stockHistory.aggregate({ where: { productId, variantId: null }, _sum: { adjustment: true } }))._sum.adjustment ?? 0);

try {
  // A real, plain product with a few units and no orders in flight that this could disturb.
  const product = await prisma.product.findFirst({
    where: { hasVariants: false, isActive: true, isDeleted: false, stock: { gte: 3, lte: 8 } },
    select: { id: true, stock: true, name: true },
  });
  if (!product) { console.error('No suitable product found'); process.exit(2); }
  const start = product.stock;
  console.log(`Using "${product.name}" with ${start} in stock.\n`);
  check((await sumOfLines(product.id)) === start, 'before: stock equals the sum of its ledger lines');

  // 1. Race: start + 7 buyers each want one unit. Exactly `start` may succeed.
  const buyers = start + 7;
  const run = randomUUID();
  const results = await Promise.all(
    Array.from({ length: buyers }, (_, i) =>
      inTx((tx) => applyStockChange(tx, {
        productId: product.id, quantity: -1, reason: 'ORDER_PLACED', actorType: 'system',
        note: 'Stock race drill', purchasableOnly: true, idempotencyKey: `drill:${run}:buyer:${i}`,
      })),
    ),
  );
  const sold = results.filter((r) => r.status === 'applied').length;
  const refused = results.filter((r) => r.status === 'insufficient').length;
  check(sold === start, `race: exactly ${start} of ${buyers} buyers got a unit (got ${sold})`);
  check(refused === buyers - start, `race: the other ${buyers - start} were refused (got ${refused})`);
  const after = (await prisma.product.findUniqueOrThrow({ where: { id: product.id }, select: { stock: true } })).stock;
  check(after === 0, `race: stock is exactly zero, never negative (is ${after})`);

  // 2. The same key, sent at once: recorded once.
  const key = `drill:${run}:same-key`;
  const dupes = await Promise.all(
    Array.from({ length: 8 }, () =>
      inTx((tx) => applyStockChange(tx, {
        productId: product.id, quantity: 2, reason: 'ADMIN_ADJUSTMENT', actorType: 'system',
        note: 'Stock drill: repeated message', idempotencyKey: key,
      })),
    ),
  );
  check(dupes.filter((r) => r.status === 'applied').length === 1, 'idempotency: the same key sent 8 times at once was applied once');
  check(dupes.filter((r) => r.status === 'duplicate').length === 7, 'idempotency: the other 7 were recognised as repeats');

  // 3. Put it back through the ledger: take the 2 added above away, return the units the buyers took.
  await inTx((tx) => applyStockChange(tx, { productId: product.id, quantity: -2, reason: 'ADMIN_ADJUSTMENT', actorType: 'system', note: 'Stock drill: undo repeated message test' }));
  await inTx((tx) => applyStockChange(tx, { productId: product.id, quantity: start, reason: 'ADMIN_ADJUSTMENT', actorType: 'system', note: 'Stock drill: return the units used by the race test' }));
  const end = (await prisma.product.findUniqueOrThrow({ where: { id: product.id }, select: { stock: true } })).stock;
  check(end === start, `restored: stock is back to ${start} (is ${end})`);
  check((await sumOfLines(product.id)) === end, 'after: stock still equals the sum of its ledger lines');
} finally {
  await prisma.$disconnect();
}
if (failures.length) { console.error(`\n${failures.length} check(s) failed`); process.exit(1); }
console.log('\nAll checks passed.');
