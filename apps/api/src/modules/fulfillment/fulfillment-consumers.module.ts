import { Module } from '@nestjs/common';
import { FulfillmentParcelConsumer } from './consumers/fulfillment-parcel.consumer';
import { FulfillmentModule } from './fulfillment.module';

/**
 * Consumer wiring for the events program (group `orders`): this domain's queue consumers, and nothing
 * else. Feature modules never provide consumers, so the api process does not load them.
 */
@Module({
  imports: [FulfillmentModule],
  providers: [FulfillmentParcelConsumer],
})
export class FulfillmentConsumersModule {}
