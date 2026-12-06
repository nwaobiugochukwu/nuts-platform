import { Global, Module } from '@nestjs/common';
import { AdminStockController } from './controllers/admin-stock.controller';
import { VendorStockController } from './controllers/vendor-stock.controller';
import { StockViewService } from './services/stock-view.service';
import { StockLedgerCheckService } from './services/stock-ledger-check.service';
import { StockService } from './services/stock.service';

/** The stock ledger and the one service that changes quantities. Global: any module that sells or edits stock uses it. */
@Global()
@Module({
  controllers: [VendorStockController, AdminStockController],
  providers: [StockService, StockLedgerCheckService, StockViewService],
  exports: [StockService, StockLedgerCheckService],
})
export class InventoryModule {}
