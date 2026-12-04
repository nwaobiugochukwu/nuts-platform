import { RecommendationRefreshService } from '@api/modules/tracking/services/recommendation-refresh.service';
import { Injectable, OnModuleInit, Optional } from '@nestjs/common';
import { PersonalizedFeedService } from './personalized-feed.service';

/**
 * After a shopper's burst of clicks has been stored and their cached feed cleared (in the events
 * program), recompute the feed there so the shopper's next read is a cache hit instead of a
 * multi-second recompute on the request. It is provided only by RecommendationsWarmerModule,
 * which the events program imports; the api never registers a warmer.
 */
@Injectable()
export class PersonalizedFeedWarmerService implements OnModuleInit {
  constructor(
    private readonly feed: PersonalizedFeedService,
    @Optional() private readonly refresh?: RecommendationRefreshService,
  ) {}

  onModuleInit(): void {
    this.refresh?.registerWarmer((actor) =>
      this.feed.forYou(
        actor.userId ?? undefined,
        actor.sessionId ?? undefined,
        actor.visitorId ?? undefined,
      ),
    );
  }
}
