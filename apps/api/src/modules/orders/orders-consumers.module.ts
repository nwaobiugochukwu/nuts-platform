import { Module } from '@nestjs/common';
import { StockReleaseConsumer } from './consumers/stock-release.consumer';
import { VoucherReleaseConsumer } from './consumers/voucher-release.consumer';
import { OrderPaymentExpiryTriggerConsumer } from './consumers/order-payment-expiry-trigger.consumer';

/**
 * Consumer wiring for the events program (group `orders`): this domain's queue consumers, and nothing else.
 * Feature modules never provide consumers, so the api process does not load them
 * (see bootstrap/events.module.ts).
 */
@Module({
  providers: [
    StockReleaseConsumer,
    VoucherReleaseConsumer,
    OrderPaymentExpiryTriggerConsumer,
  ],
})
export class OrdersConsumersModule {}
