import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  applyStockChange,
  applyStockChanges,
  type StockChange,
  type StockChangeResult,
} from '../utils/stock-ledger.util';

/**
 * The one way to change a stock quantity (see `stock-ledger.util.ts` for the rules). Callers pass the
 * transaction they are already in, so the stock change commits or rolls back with the order, refund or
 * edit that caused it.
 */
@Injectable()
export class StockService {
  apply(
    tx: Prisma.TransactionClient,
    change: StockChange,
  ): Promise<StockChangeResult> {
    return applyStockChange(tx, change);
  }

  applyAll(
    tx: Prisma.TransactionClient,
    changes: readonly StockChange[],
    options?: { stopAtFirstRefusal?: boolean },
  ): Promise<StockChangeResult[]> {
    return applyStockChanges(tx, changes, options);
  }
}
