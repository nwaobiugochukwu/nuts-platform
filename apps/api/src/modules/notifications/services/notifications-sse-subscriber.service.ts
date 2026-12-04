import { getErrorMessage } from '@api/common/utils/error-details.util';
import { REDIS_CLIENT } from '@api/infrastructure/cache/redis.constants';
import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import type Redis from 'ioredis';
import {
  NOTIFICATION_REDIS_CHANNEL,
  NotificationsService,
  type NotificationSseEvent,
} from './notifications.service';

/**
 * Listens for notifications that other nodes broadcast on Redis and feeds them to this node's live
 * streams (SSE). It opens a second Redis connection, so only the program that serves the streams
 * has it: NotificationsStreamModule is imported by AppModule alone, and the events program and
 * Temporal worker publish through the main Redis client without it.
 */
@Injectable()
export class NotificationsSseSubscriberService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(NotificationsSseSubscriberService.name);
  private subClient: Redis | null = null;

  constructor(
    private readonly notifications: NotificationsService,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis?: Redis,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.redis) return;
    try {
      const sub = this.redis.duplicate();
      this.subClient = sub;
      sub.on('error', (err) => {
        this.logger.warn(
          `Redis notification pub/sub subscriber error: ${getErrorMessage(err)}`,
        );
      });
      await sub.subscribe(NOTIFICATION_REDIS_CHANNEL);

      sub.on('message', (channel, message) => {
        if (channel !== NOTIFICATION_REDIS_CHANNEL) return;
        try {
          this.notifications.receiveRemote(
            JSON.parse(message) as NotificationSseEvent,
          );
        } catch (err) {
          this.logger.warn(
            `Failed to parse Redis notification pub/sub payload: ${getErrorMessage(err)}`,
          );
        }
      });

      this.logger.log('Notification Redis Pub/Sub subscriber connected.');
    } catch (err) {
      this.logger.warn(
        `Redis pub/sub initialization failed: ${getErrorMessage(err)}. Falling back to in-memory broadcast.`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.subClient) return;
    try {
      await this.subClient.unsubscribe(NOTIFICATION_REDIS_CHANNEL);
      await this.subClient.quit();
    } catch {
      // Ignore during shutdown
    }
    this.subClient = null;
  }
}
