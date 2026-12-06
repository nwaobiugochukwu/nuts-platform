import { Module } from '@nestjs/common';
import { FulfillmentDeliveryConsumer } from './consumers/fulfillment-delivery.consumer';
import { FulfillmentModule } from './fulfillment.module';

/**
 * Consumer wiring for the events program (group `orders`): this domain's queue consumers, and nothing
 * else. Feature modules never provide consumers, so the api process does not load them.
 */
@Module({
  imports: [FulfillmentModule],
  providers: [FulfillmentDeliveryConsumer],
})
export class FulfillmentConsumersModule {}
