import { Global, Module } from '@nestjs/common';
import { StockLedgerCheckService } from './services/stock-ledger-check.service';
import { StockService } from './services/stock.service';

/** The stock ledger and the one service that changes quantities. Global: any module that sells or edits stock uses it. */
@Global()
@Module({
  providers: [StockService, StockLedgerCheckService],
  exports: [StockService, StockLedgerCheckService],
})
export class InventoryModule {}
