import { Module } from '@nestjs/common';
import { TrackingModule } from './tracking.module';
import { RecommendationsWarmerModule } from '@api/modules/recommendations/recommendations-warmer.module';
import { TrackingConsumer } from './consumers/tracking.consumer';

/**
 * Consumer wiring for the events program (group `analytics`): this domain's queue consumers, and nothing else.
 * Feature modules never provide consumers, so the api process does not load them
 * (see bootstrap/events.module.ts).
 */
@Module({
  imports: [TrackingModule, RecommendationsWarmerModule],
  providers: [TrackingConsumer],
})
export class TrackingConsumersModule {}
