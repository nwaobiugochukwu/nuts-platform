import { Module } from '@nestjs/common';
import { WorkflowStartConsumer } from './workflow-start.consumer';

/** Consumer wiring for the events program (group `platform`): starts workflows from queued commands. */
@Module({ providers: [WorkflowStartConsumer] })
export class WorkflowStartModule {}
