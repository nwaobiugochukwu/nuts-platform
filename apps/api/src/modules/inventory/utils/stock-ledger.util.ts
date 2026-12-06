import { Prisma, StockMovementReason, StockPool } from '@prisma/client';

/**
 * The stock ledger. This file is the ONLY place that changes a stock quantity: every change is one guarded
 * update of the quantity plus one immutable ledger line (`stock_history`), in the caller's transaction, so
 * the quantity and its explanation can never disagree. `scripts/check-architecture.mjs` fails the build if
 * any other file changes a quantity.
 *
 * Rules enforced here and by the database:
 * - a quantity never goes below zero (a guarded update, and a CHECK constraint behind it);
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

/** Applies one change in the caller's transaction. See the rules at the top of this file. */
export async function applyStockChange(
  tx: Prisma.TransactionClient,
  change: StockChange,
): Promise<StockChangeResult> {
  assertValid(change);
  const { quantity, purchasableOnly } = change;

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

  const guard = purchasableOnly
    ? Prisma.sql`AND "isActive" = true AND "isDeleted" = false`
    : Prisma.empty;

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
      SET "stock" = "stock" + ${quantity}, "updatedAt" = NOW()
      WHERE "id" = ${change.variantId}
        AND "stock" + ${quantity} >= 0
        ${guard}
      RETURNING "productId", ("stock" - ${quantity}) AS "oldStock", "stock" AS "newStock"
    `);
    if (rows.length === 1) row = { ...rows[0], variantId: change.variantId };
  } else {
    const rows = await tx.$queryRaw<
      Array<{ productId: string; oldStock: number; newStock: number }>
    >(Prisma.sql`
      UPDATE "products"
      SET "stock" = "stock" + ${quantity}, "updatedAt" = NOW()
      WHERE "id" = ${change.productId}
        AND "stock" + ${quantity} >= 0
        ${guard}
      RETURNING "id" AS "productId", ("stock" - ${quantity}) AS "oldStock", "stock" AS "newStock"
    `);
    if (rows.length === 1) row = { ...rows[0], variantId: null };
  }

  if (!row) return explainRefusal(tx, change);

  await tx.stockHistory.create({
    data: {
      productId: row.productId,
      variantId: row.variantId,
      adjustment: quantity,
      oldStockQuantity: row.oldStock,
      newStockQuantity: row.newStock,
      description: change.note ?? STOCK_REASON_TEXT[change.reason],
      reason: change.reason,
      pool: change.pool ?? StockPool.VENDOR,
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

/** Why a guarded update changed nothing: the row is not there, or it does not have enough. */
async function explainRefusal(
  tx: Prisma.TransactionClient,
  change: StockChange,
): Promise<StockChangeResult> {
  const row = change.variantId
    ? await tx.productVariant.findUnique({
        where: { id: change.variantId },
        select: { stock: true, isActive: true, isDeleted: true },
      })
    : await tx.product.findUnique({
        where: { id: change.productId },
        select: { stock: true, isActive: true, isDeleted: true },
      });
  if (!row) return { status: 'missing' };
  if (change.purchasableOnly && (!row.isActive || row.isDeleted)) {
    return { status: 'insufficient', available: 0 };
  }
  return { status: 'insufficient', available: Math.max(0, row.stock) };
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
      results[index] = await explainRefusal(tx, change);
      continue;
    }
    const result = await applyStockChange(tx, change);
    results[index] = result;
    if (result.status === 'insufficient' || result.status === 'missing')
      refused = true;
  }
  return results;
}

/**
 * Sets a quantity to an exact number (a vendor typing "40" into a stock field, or a product that becomes a
 * variant product and must hold none). The row is locked first, so the difference is worked out against
 * the real current quantity and two edits at once cannot both win; the difference is then one ledger line.
 */
export async function setStockTo(
  tx: Prisma.TransactionClient,
  input: Omit<StockChange, 'quantity' | 'purchasableOnly'> & { target: number },
): Promise<StockChangeResult | { status: 'unchanged'; stock: number }> {
  if (!Number.isInteger(input.target) || input.target < 0) {
    throw new Error('A stock target needs a whole number, zero or more');
  }
  const { target, ...change } = input;
  const rows = change.variantId
    ? await tx.$queryRaw<Array<{ stock: number }>>(
        Prisma.sql`SELECT "stock" FROM "product_variants" WHERE "id" = ${change.variantId} FOR UPDATE`,
      )
    : await tx.$queryRaw<Array<{ stock: number }>>(
        Prisma.sql`SELECT "stock" FROM "products" WHERE "id" = ${change.productId} FOR UPDATE`,
      );
  if (rows.length !== 1) return { status: 'missing' };
  const current = Number(rows[0].stock);
  const quantity = target - current;
  if (quantity === 0) return { status: 'unchanged', stock: current };
  return applyStockChange(tx, { ...change, quantity });
}
