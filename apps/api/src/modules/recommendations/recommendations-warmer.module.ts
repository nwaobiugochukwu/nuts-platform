import { Module } from '@nestjs/common';
import { TrackingModule } from '@api/modules/tracking/tracking.module';
import { RecommendationsModule } from './recommendations.module';
import { PersonalizedFeedWarmerService } from './services/personalized-feed-warmer.service';

/** Wiring for the events program: lets the feed recompute itself after shopper activity is stored. */
@Module({
  imports: [RecommendationsModule, TrackingModule],
  providers: [PersonalizedFeedWarmerService],
})
export class RecommendationsWarmerModule {}
