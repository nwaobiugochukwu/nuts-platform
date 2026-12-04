import { Module } from '@nestjs/common';
import { ReviewAggregateConsumer } from './consumers/review-aggregate.consumer';
import { ReviewAggregateService } from './services/review-aggregate.service';

/**
 * Consumer wiring for the events program (group `catalog`): this domain's queue consumers, and nothing else.
 * Feature modules never provide consumers, so the api process does not load them
 * (see bootstrap/events.module.ts).
 */
@Module({
  providers: [ReviewAggregateConsumer, ReviewAggregateService],
})
export class ReviewsConsumersModule {}
