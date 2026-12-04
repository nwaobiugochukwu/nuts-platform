import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { HeartbeatService, STARTUP_GRACE_MS } from './heartbeat.service';

/**
 * Runs in the HTTP program only (AppModule). If, after a grace period, the programs it relies on
 * are not beating (for example a server that only started the api), it says so loudly.
 */
@Injectable()
export class HeartbeatWatchdogService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(HeartbeatWatchdogService.name);
  private graceTimer: NodeJS.Timeout | null = null;

  constructor(private readonly heartbeat: HeartbeatService) {}

  onApplicationBootstrap(): void {
    this.graceTimer = setTimeout(
      () => void this.warnIfMissing(),
      STARTUP_GRACE_MS,
    );
    this.graceTimer.unref();
  }

  async warnIfMissing(): Promise<void> {
    const status = await this.heartbeat.status();
    if (status.ok) return;
    this.logger.error(
      `Background programs are not running: ${status.problems.join('; ')}. ` +
        'Start events and workflows (docker compose --profile <env> up -d), or run the single-process debug role (PROCESS_ROLE=all).',
    );
  }

  onModuleDestroy(): void {
    if (this.graceTimer) clearTimeout(this.graceTimer);
  }
}
