import {
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import type Redis from 'ioredis';
import {
  type BackgroundTarget,
  HEARTBEAT_INTERVAL_MS,
  HEARTBEAT_TTL_SECONDS,
  heartbeatKey,
} from './heartbeat.service';

/**
 * Sends the heartbeat of one background program to Redis every 30 s. A program has a beacon
 * because its root module imports the module that provides it (EventsHeartbeatModule in
 * EventsModule, WorkflowsHeartbeatModule in WorkflowsModule), not because of a runtime check.
 */
export abstract class HeartbeatBeaconService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(HeartbeatBeaconService.name);
  private timer: NodeJS.Timeout | null = null;

  protected constructor(
    private readonly target: BackgroundTarget,
    private readonly redis?: Redis,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.redis) return;
    void this.beat();
    this.timer = setInterval(() => void this.beat(), HEARTBEAT_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async beat(): Promise<void> {
    const redis = this.redis;
    if (!redis) return;
    try {
      await redis.set(
        heartbeatKey(this.target),
        String(Date.now()),
        'EX',
        HEARTBEAT_TTL_SECONDS,
      );
    } catch (error) {
      this.logger.warn(
        `Heartbeat write failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
