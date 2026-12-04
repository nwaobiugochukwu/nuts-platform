import { Module } from '@nestjs/common';
import { WorkflowsHeartbeatService } from './workflows-heartbeat.service';

@Module({ providers: [WorkflowsHeartbeatService] })
export class WorkflowsHeartbeatModule {}
