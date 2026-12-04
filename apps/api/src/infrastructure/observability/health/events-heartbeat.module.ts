import { Module } from '@nestjs/common';
import { EventsHeartbeatService } from './events-heartbeat.service';

@Module({ providers: [EventsHeartbeatService] })
export class EventsHeartbeatModule {}
