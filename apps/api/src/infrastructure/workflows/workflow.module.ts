import { Global, Module } from '@nestjs/common';
import { WorkflowClientService } from './workflow-client.service';

/** The Temporal client every program uses to start workflows. The queue consumer lives in WorkflowStartModule. */
@Global()
@Module({
  providers: [WorkflowClientService],
  exports: [WorkflowClientService],
})
export class WorkflowModule {}
