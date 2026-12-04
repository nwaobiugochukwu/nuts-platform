import { Module } from '@nestjs/common';
import { HeartbeatWatchdogService } from './heartbeat-watchdog.service';

/** Imported by AppModule only: the HTTP program watches the other programs' heartbeats. */
@Module({ providers: [HeartbeatWatchdogService] })
export class HeartbeatWatchdogModule {}
