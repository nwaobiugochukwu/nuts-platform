import { Module } from '@nestjs/common';
import { CartRecoveryTriggerConsumer } from './consumers/cart-recovery-trigger.consumer';

/**
 * Consumer wiring for the events program (group `lifecycle`): this domain's queue consumers, and nothing else.
 * Feature modules never provide consumers, so the api process does not load them
 * (see bootstrap/events.module.ts).
 */
@Module({
  providers: [CartRecoveryTriggerConsumer],
})
export class CartConsumersModule {}
