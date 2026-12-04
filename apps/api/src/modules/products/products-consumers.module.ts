import { Module } from '@nestjs/common';
import { NotificationsModule } from '@api/modules/notifications/notifications.module';
import { InventoryConsumer } from './consumers/inventory.consumer';
import { LowStockConsumer } from './consumers/low-stock.consumer';

/**
 * Consumer wiring for the events program (group `catalog`): this domain's queue consumers, and nothing else.
 * Feature modules never provide consumers, so the api process does not load them
 * (see bootstrap/events.module.ts).
 */
@Module({
  imports: [NotificationsModule],
  providers: [InventoryConsumer, LowStockConsumer],
})
export class ProductsConsumersModule {}
