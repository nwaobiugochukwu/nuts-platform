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
import { OUTBOX_WAKE_CHANNEL } from './outbox-wake.constants';
import { OutboxRelay } from './outbox.relay';

/**
 * Wakes the relay when another process says it appended outbox rows (a hint on Redis pub/sub).
 * It lives in OutboxRelayModule, so only the programs that run the relay have it; the api never
 * loads it. The hint carries no data and is best effort: if Redis is down or a hint is lost the
 * relay's own poll delivers the rows, so this class never throws and never stops the process.
 * A burst of hints is coalesced by the relay: a wake during a pass owes exactly one trailing pass.
 */
@Injectable()
export class OutboxWakeListener implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxWakeListener.name);
  private subClient: Redis | null = null;
  private warned = false;

  constructor(
    private readonly relay: OutboxRelay,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis?: Redis,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.redis) return;
    try {
      const sub = this.redis.duplicate();
      this.subClient = sub;
      // ioredis resubscribes to its channels by itself after a reconnect.
      sub.on('error', (err) => this.warnOnce(err));
      sub.on('ready', () => {
        if (this.warned) {
          this.logger.log('Outbox wake-up subscriber reconnected.');
          this.warned = false;
        }
      });
      sub.on('message', (channel) => {
        if (channel === OUTBOX_WAKE_CHANNEL) this.relay.notifyNewEvent();
      });
      await sub.subscribe(OUTBOX_WAKE_CHANNEL);
      this.logger.log('Outbox wake-up subscriber connected.');
    } catch (err) {
      this.warnOnce(err);
    }
  }

  async onModuleDestroy(): Promise<void> {
    const sub = this.subClient;
    this.subClient = null;
    if (!sub) return;
    try {
      await sub.unsubscribe(OUTBOX_WAKE_CHANNEL);
      await sub.quit();
    } catch {
      // Ignore during shutdown
    }
  }

  private warnOnce(err: unknown): void {
    if (this.warned) return;
    this.warned = true;
    this.logger.warn(
      `Outbox wake-up hint unavailable (${getErrorMessage(err)}); the relay keeps polling.`,
    );
  }
}
