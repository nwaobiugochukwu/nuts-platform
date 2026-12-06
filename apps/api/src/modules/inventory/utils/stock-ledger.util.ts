import { Prisma, StockMovementReason, StockPool } from '@prisma/client';

/**
 * The stock ledger. This file is the ONLY place that changes a stock quantity: every change is one guarded
 * update of the quantity plus one immutable ledger line (`stock_history`), in the caller's transaction, so
 * the quantity and its explanation can never disagree. `scripts/check-architecture.mjs` fails the build if
 * any other file changes a quantity.
 *
 * Two pools hold the stock of one product or variant: stock at NUTS House (`houseStock`, counted by NUTS
 * House staff) and stock still with the vendor. `stock` is what a customer can buy: both together. The
 * vendor's part is `stock - houseStock`. A change names the pool it applies to; an order takes from NUTS
 * House first (see `allocateStockLines`).
 *
 * Rules enforced here and by the database:
 * - a pool never goes below zero (a guarded update, and CHECK constraints behind it);
 * - every change has a reason from a fixed list;
 * - a change carrying an idempotency key is recorded once, however many times it is attempted;
 * - several changes are applied in a fixed order, so concurrent callers cannot deadlock;
 * - a product with variants holds no stock itself (its variants do).
 */
export interface StockChange {
  productId: string;
  /** Set for a variant's stock; omitted for a product without variants. */
  variantId?: string | null;
  /** Positive adds stock, negative removes it. Never zero. */
  quantity: number;
  reason: StockMovementReason;
  /** The pool the change applies to. Vendor stock unless it says NUTS_HOUSE. */
  pool?: StockPool;
  /** The order that caused it, when one did. */
  orderId?: string;
  actorType?: 'user' | 'vendor' | 'admin' | 'system';
  actorId?: string;
  /** Shown in the history; a standard sentence for the reason is used when omitted. */
  note?: string;
  /** Recorded once however often it is attempted (retries, redelivered messages). */
  idempotencyKey?: string;
  /** For a purchase: refuse an inactive or deleted product or variant, and report its stock as zero. */
  purchasableOnly?: boolean;
}

export type StockChangeResult =
  | {
      status: 'applied';
      productId: string;
      variantId: string | null;
      oldStock: number;
      newStock: number;
    }
  | { status: 'duplicate' }
  | { status: 'insufficient'; available: number }
  | { status: 'missing' };

export const STOCK_REASON_TEXT: Record<StockMovementReason, string> = {
  OPENING_BALANCE: 'Opening balance when the stock ledger started',
  LEGACY: 'Recorded before the stock ledger',
  PRODUCT_CREATED: 'Stock when the product was created',
  VENDOR_SET: 'Stock changed by the vendor',
  ADMIN_ADJUSTMENT: 'Stock adjusted by an administrator',
  ORDER_PLACED: 'Stock reserved for an order at checkout',
  ORDER_CANCELLED: 'Stock returned: order cancelled',
  ORDER_EXPIRED: 'Stock returned: order expired unpaid',
  ORDER_REFUNDED: 'Stock returned: order refunded',
  STOCK_IN: 'Stock counted in at NUTS House',
  COUNT_CORRECTION: 'Stock corrected after a count',
  DAMAGE: 'Stock written off as damaged',
  LOSS: 'Stock written off as lost',
  FOUND: 'Stock found',
  RETURN_RESTOCK: 'Stock returned after a customer return',
};

/** The order in which rows are locked: the same for everyone, so two callers cannot deadlock. */
export function lockKey(
  change: Pick<StockChange, 'productId' | 'variantId'>,
): string {
  return change.variantId ?? change.productId;
}

export function sortForLocking<
  T extends Pick<StockChange, 'productId' | 'variantId'>,
>(changes: readonly T[]): T[] {
  return [...changes].sort((a, b) => lockKey(a).localeCompare(lockKey(b)));
}

function assertValid(change: StockChange): void {
  if (!Number.isInteger(change.quantity) || change.quantity === 0) {
    throw new Error('A stock change needs a whole, non-zero quantity');
  }
}

/** How a pool's quantity is guarded, and what the update does to the two columns. */
function poolSql(pool: StockPool, quantity: number) {
  if (pool === StockPool.NUTS_HOUSE) {
    return {
      set: Prisma.sql`"stock" = "stock" + ${quantity}, "houseStock" = "houseStock" + ${quantity}`,
      guard: Prisma.sql`"houseStock" + ${quantity} >= 0`,
    };
  }
  return {
    set: Prisma.sql`"stock" = "stock" + ${quantity}`,
    // The vendor's part is stock minus houseStock.
    guard: Prisma.sql`("stock" - "houseStock") + ${quantity} >= 0`,
  };
}

/** Applies one change in the caller's transaction. See the rules at the top of this file. */
export async function applyStockChange(
  tx: Prisma.TransactionClient,
  change: StockChange,
): Promise<StockChangeResult> {
  assertValid(change);
  const { quantity, purchasableOnly } = change;
  const pool = change.pool ?? StockPool.VENDOR;

  if (change.idempotencyKey) {
    // Serialise attempts with the same key, then see whether it was already recorded.
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${change.idempotencyKey}))`,
    );
    const seen = await tx.stockHistory.findUnique({
      where: { idempotencyKey: change.idempotencyKey },
      select: { id: true },
    });
    if (seen) return { status: 'duplicate' };
  }

  const active = purchasableOnly
    ? Prisma.sql`AND "isActive" = true AND "isDeleted" = false`
    : Prisma.empty;
  const { set, guard } = poolSql(pool, quantity);

  let row:
    | {
        productId: string;
        variantId: string | null;
        oldStock: number;
        newStock: number;
      }
    | undefined;

  if (change.variantId) {
    const rows = await tx.$queryRaw<
      Array<{ productId: string; oldStock: number; newStock: number }>
    >(Prisma.sql`
      UPDATE "product_variants"
      SET ${set}, "updatedAt" = NOW()
      WHERE "id" = ${change.variantId}
        AND ${guard}
        ${active}
      RETURNING "productId", ("stock" - ${quantity}) AS "oldStock", "stock" AS "newStock"
    `);
    if (rows.length === 1) row = { ...rows[0], variantId: change.variantId };
  } else {
    const rows = await tx.$queryRaw<
      Array<{ productId: string; oldStock: number; newStock: number }>
    >(Prisma.sql`
      UPDATE "products"
      SET ${set}, "updatedAt" = NOW()
      WHERE "id" = ${change.productId}
        AND ${guard}
        ${active}
      RETURNING "id" AS "productId", ("stock" - ${quantity}) AS "oldStock", "stock" AS "newStock"
    `);
    if (rows.length === 1) row = { ...rows[0], variantId: null };
  }

  if (!row) return explainRefusal(tx, change, pool);

  await tx.stockHistory.create({
    data: {
      productId: row.productId,
      variantId: row.variantId,
      adjustment: quantity,
      oldStockQuantity: row.oldStock,
      newStockQuantity: row.newStock,
      description: change.note ?? STOCK_REASON_TEXT[change.reason],
      reason: change.reason,
      pool,
      orderId: change.orderId ?? null,
      idempotencyKey: change.idempotencyKey ?? null,
      actorType: change.actorType ?? null,
      createdBy: change.actorId ?? null,
    },
  });

  return {
    status: 'applied',
    productId: row.productId,
    variantId: row.variantId,
    oldStock: Number(row.oldStock),
    newStock: Number(row.newStock),
  };
}

/**
 * Why a guarded update changed nothing: the row is not there, or the pool does not have enough.
 * `available` is what the pool holds (or, for a purchase across both pools, what could be bought).
 */
async function explainRefusal(
  tx: Prisma.TransactionClient,
  change: Pick<StockChange, 'productId' | 'variantId' | 'purchasableOnly'>,
  scope: StockPool | 'total',
): Promise<
  { status: 'insufficient'; available: number } | { status: 'missing' }
> {
  const select = {
    stock: true,
    houseStock: true,
    isActive: true,
    isDeleted: true,
  } as const;
  const row = change.variantId
    ? await tx.productVariant.findUnique({
        where: { id: change.variantId },
        select,
      })
    : await tx.product.findUnique({
        where: { id: change.productId },
        select,
      });
  if (!row) return { status: 'missing' };
  if (change.purchasableOnly && (!row.isActive || row.isDeleted)) {
    return { status: 'insufficient', available: 0 };
  }
  const held =
    scope === 'total'
      ? row.stock
      : scope === StockPool.NUTS_HOUSE
        ? row.houseStock
        : row.stock - row.houseStock;
  return { status: 'insufficient', available: Math.max(0, held) };
}

/**
 * Applies several changes in the fixed lock order. Results come back in the order the changes were
 * given. With `stopAtFirstRefusal` a refusal stops the rest (their rows are not locked for nothing).
 */
export async function applyStockChanges(
  tx: Prisma.TransactionClient,
  changes: readonly StockChange[],
  options: { stopAtFirstRefusal?: boolean } = {},
): Promise<StockChangeResult[]> {
  const indexed = changes.map((change, index) => ({ change, index }));
  const ordered = [...indexed].sort((a, b) =>
    lockKey(a.change).localeCompare(lockKey(b.change)),
  );
  const results: StockChangeResult[] = new Array<StockChangeResult>(
    changes.length,
  );
  let refused = false;
  for (const { change, index } of ordered) {
    if (refused && options.stopAtFirstRefusal) {
      // Do not take another row lock: report what is there without locking it.
      results[index] = await explainRefusal(
        tx,
        change,
        change.pool ?? StockPool.VENDOR,
      );
      continue;
    }
    const result = await applyStockChange(tx, change);
    results[index] = result;
    if (result.status === 'insufficient' || result.status === 'missing') {
      refused = true;
    }
  }
  return results;
}

/** One line of an order: how many units of a product or variant to take, from NUTS House first. */
export interface StockAllocationLine {
  productId: string;
  variantId?: string | null;
  /** How many units to take (positive). */
  quantity: number;
  reason: StockMovementReason;
  orderId?: string;
  actorType?: StockChange['actorType'];
  actorId?: string;
  note?: string;
  /** Becomes `<key>:house` and `<key>:vendor` on the ledger lines, so a repeat is recorded once. */
  idempotencyKey?: string;
  purchasableOnly?: boolean;
}

export type StockAllocationResult =
  | {
      status: 'applied';
      productId: string;
      variantId: string | null;
      /** Units taken from NUTS House. */
      fromHouse: number;
      /** Units taken from the vendor's own stock: these need a store drop-off. */
      fromVendor: number;
      oldStock: number;
      newStock: number;
    }
  | { status: 'duplicate' }
  | { status: 'insufficient'; available: number }
  | { status: 'missing' };

/**
 * Takes the units of one line, from NUTS House first and then from the vendor's own stock, as one or two
 * ledger lines (one per pool). The row is locked first, so the split is worked out against the real
 * quantities and two buyers cannot both be given the last unit.
 */
export async function allocateStockLine(
  tx: Prisma.TransactionClient,
  line: StockAllocationLine,
): Promise<StockAllocationResult> {
  if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
    throw new Error('A stock allocation needs a whole, positive quantity');
  }
  const rows = line.variantId
    ? await tx.$queryRaw<
        Array<{
          stock: number;
          houseStock: number;
          isActive: boolean;
          isDeleted: boolean;
        }>
      >(
        Prisma.sql`SELECT "stock", "houseStock", "isActive", "isDeleted" FROM "product_variants" WHERE "id" = ${line.variantId} FOR UPDATE`,
      )
    : await tx.$queryRaw<
        Array<{
          stock: number;
          houseStock: number;
          isActive: boolean;
          isDeleted: boolean;
        }>
      >(
        Prisma.sql`SELECT "stock", "houseStock", "isActive", "isDeleted" FROM "products" WHERE "id" = ${line.productId} FOR UPDATE`,
      );
  if (rows.length !== 1) return { status: 'missing' };
  const row = rows[0];
  if (line.purchasableOnly && (!row.isActive || row.isDeleted)) {
    return { status: 'insufficient', available: 0 };
  }
  const stock = Number(row.stock);
  if (stock < line.quantity) {
    return { status: 'insufficient', available: Math.max(0, stock) };
  }

  const fromHouse = Math.min(Number(row.houseStock), line.quantity);
  const fromVendor = line.quantity - fromHouse;
  const base = {
    productId: line.productId,
    variantId: line.variantId ?? null,
    reason: line.reason,
    ...(line.orderId ? { orderId: line.orderId } : {}),
    ...(line.actorType ? { actorType: line.actorType } : {}),
    ...(line.actorId ? { actorId: line.actorId } : {}),
    ...(line.note ? { note: line.note } : {}),
    ...(line.purchasableOnly ? { purchasableOnly: true } : {}),
  };

  let last: StockChangeResult | undefined;
  let duplicate = false;
  const take = async (pool: StockPool, units: number, suffix: string) => {
    if (units === 0) return;
    const result = await applyStockChange(tx, {
      ...base,
      pool,
      quantity: -units,
      ...(line.idempotencyKey
        ? { idempotencyKey: `${line.idempotencyKey}:${suffix}` }
        : {}),
    });
    if (result.status === 'duplicate') duplicate = true;
    else last = result;
  };
  await take(StockPool.NUTS_HOUSE, fromHouse, 'house');
  await take(StockPool.VENDOR, fromVendor, 'vendor');

  if (duplicate) return { status: 'duplicate' };
  if (last?.status === 'insufficient' || last?.status === 'missing') {
    // Cannot happen while the row is locked; if it does, nothing must be half done.
    throw new Error('Stock changed while it was being allocated');
  }
  return {
    status: 'applied',
    productId: line.productId,
    variantId: line.variantId ?? null,
    fromHouse,
    fromVendor,
    oldStock: stock,
    newStock: stock - line.quantity,
  };
}

/**
 * Allocates several lines in the fixed lock order. Results come back in the order given. Once a line is
 * refused the rest are only read, not locked, so the caller can report every shortfall in one answer.
 */
export async function allocateStockLines(
  tx: Prisma.TransactionClient,
  lines: readonly StockAllocationLine[],
  options: { stopAtFirstRefusal?: boolean } = {},
): Promise<StockAllocationResult[]> {
  const indexed = lines.map((line, index) => ({ line, index }));
  const ordered = [...indexed].sort((a, b) =>
    lockKey(a.line).localeCompare(lockKey(b.line)),
  );
  const results: StockAllocationResult[] = new Array<StockAllocationResult>(
    lines.length,
  );
  let refused = false;
  for (const { line, index } of ordered) {
    if (refused && options.stopAtFirstRefusal) {
      // Reported as what is there; the caller compares it with what was asked for.
      results[index] = await explainRefusal(tx, line, 'total');
      continue;
    }
    const result = await allocateStockLine(tx, line);
    results[index] = result;
    if (result.status === 'insufficient' || result.status === 'missing') {
      refused = true;
    }
  }
  return results;
}

/**
 * Sets one pool of a product or variant to an exact number (a vendor typing "40" into their stock field, or a
 * product that becomes a variant product and must hold none). The row is locked first, so the difference is
 * worked out against the real current quantity and two edits at once cannot both win; the difference is then
 * one ledger line. For a product that must hold none overall, use `setStockToZero`.
 */
export async function setStockTo(
  tx: Prisma.TransactionClient,
  input: Omit<StockChange, 'quantity' | 'purchasableOnly'> & { target: number },
): Promise<StockChangeResult | { status: 'unchanged'; stock: number }> {
  if (!Number.isInteger(input.target) || input.target < 0) {
    throw new Error('A stock target needs a whole number, zero or more');
  }
  const { target, ...change } = input;
  const pool = change.pool ?? StockPool.VENDOR;
  const rows = change.variantId
    ? await tx.$queryRaw<Array<{ stock: number; houseStock: number }>>(
        Prisma.sql`SELECT "stock", "houseStock" FROM "product_variants" WHERE "id" = ${change.variantId} FOR UPDATE`,
      )
    : await tx.$queryRaw<Array<{ stock: number; houseStock: number }>>(
        Prisma.sql`SELECT "stock", "houseStock" FROM "products" WHERE "id" = ${change.productId} FOR UPDATE`,
      );
  if (rows.length !== 1) return { status: 'missing' };
  const stock = Number(rows[0].stock);
  const house = Number(rows[0].houseStock);
  const current = pool === StockPool.NUTS_HOUSE ? house : stock - house;
  const quantity = target - current;
  if (quantity === 0) return { status: 'unchanged', stock };
  return applyStockChange(tx, { ...change, pool, quantity });
}

/**
 * Takes a product's whole stock to zero in both pools (a product that becomes a variant product holds none
 * itself). Each pool's part is its own ledger line.
 */
export async function setStockToZero(
  tx: Prisma.TransactionClient,
  input: Omit<StockChange, 'quantity' | 'purchasableOnly' | 'pool'>,
): Promise<{ status: 'unchanged' | 'applied' | 'missing' }> {
  const rows = input.variantId
    ? await tx.$queryRaw<Array<{ stock: number; houseStock: number }>>(
        Prisma.sql`SELECT "stock", "houseStock" FROM "product_variants" WHERE "id" = ${input.variantId} FOR UPDATE`,
      )
    : await tx.$queryRaw<Array<{ stock: number; houseStock: number }>>(
        Prisma.sql`SELECT "stock", "houseStock" FROM "products" WHERE "id" = ${input.productId} FOR UPDATE`,
      );
  if (rows.length !== 1) return { status: 'missing' };
  const stock = Number(rows[0].stock);
  const house = Number(rows[0].houseStock);
  if (stock === 0) return { status: 'unchanged' };
  if (house > 0) {
    await applyStockChange(tx, {
      ...input,
      pool: StockPool.NUTS_HOUSE,
      quantity: -house,
    });
  }
  if (stock - house > 0) {
    await applyStockChange(tx, {
      ...input,
      pool: StockPool.VENDOR,
      quantity: -(stock - house),
    });
  }
  return { status: 'applied' };
}
