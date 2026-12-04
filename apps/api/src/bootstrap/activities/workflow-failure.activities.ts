import type {
  WorkflowFailureActivityContract,
  WorkflowFailureReport,
} from '@api/infrastructure/workflows/workflows/workflow-failure.util';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { summarizeError } from '@api/infrastructure/messaging/events/ops-event.util';
import { OutboxService } from '@api/infrastructure/messaging/outbox/outbox.service';
import { Injectable } from '@nestjs/common';

/**
 * Publishes `workflow.failed` when a workflow's activity retries ran out. One outbox row through the
 * standalone helper; the ops-alerts consumer tells the admins. The reason is sanitized and cut short
 * here, so no personal data from an error message reaches the event.
 */
@Injectable()
export class WorkflowFailureActivities implements WorkflowFailureActivityContract {
  constructor(private readonly outbox: OutboxService) {}

  async reportWorkflowFailure(report: WorkflowFailureReport): Promise<void> {
    await this.outbox.publishStandalone({
      type: DomainEvents.WORKFLOW_FAILED,
      aggregate: { type: 'workflow', id: report.workflowId },
      actor: { type: 'system' },
      payload: {
        workflowType: report.workflowType,
        workflowId: report.workflowId,
        taskQueue: report.taskQueue,
        reason: summarizeError(report.reason),
      },
    });
  }
}
