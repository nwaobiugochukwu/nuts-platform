import { CacheService } from '@api/infrastructure/cache/cache.service';
import { parseEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { RabbitMQService } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.service';
import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  CACHE_INVALIDATION_EVENTS,
  cacheInvalidationFor,
} from '../utils/cache-invalidation-keys.util';

/**
 * Clears the shared cache entries a committed fact made stale. Services used to delete keys inline
 * after their write; now they commit the state and publish the fact, and this consumer reacts.
 * Which events clear which keys is the pure table in `cache-invalidation-keys.util.ts`.
 *
 * Deleting a key is idempotent, so no processed-event record is kept: a redelivery just deletes
 * keys that are already gone. `CacheService` swallows Redis errors (the cache fails open), which
 * would make a missed deletion look like success, so the message fails (and is retried, then
 * dead-lettered) when Redis is not reachable.
 *
 * Not reachable from here: the short in-process copy `CacheService` keeps of product, category and
 * vendor entries (5 seconds) and the category lookup `ProductCategoryResolverService` keeps in memory
 * live in the API process, and expire on their own.
 */
@Injectable()
export class CacheInvalidationConsumer implements OnModuleInit {
  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly cache: CacheService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.rabbitmq.consume<unknown>(
      RABBITMQ_QUEUES.CACHE_INVALIDATION,
      async (raw) => {
        const event = parseEnvelope<unknown>(raw, {
          type: CACHE_INVALIDATION_EVENTS,
          supportedVersions: [1],
        });
        await this.invalidate(event.type, event.payload);
      },
    );
  }

  private async invalidate(type: string, payload: unknown): Promise<void> {
    const plan = cacheInvalidationFor(type, payload);
    if (plan.keys.length === 0 && plan.patterns.length === 0) return;
    if (!this.cache.isAvailable()) {
      throw new Error(`Cache unavailable: cannot invalidate for ${type}`);
    }
    await this.cache.delMany(plan.keys);
    for (const pattern of plan.patterns) {
      await this.cache.delByPattern(pattern);
    }
  }
}
