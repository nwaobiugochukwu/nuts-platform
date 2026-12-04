import {
  isCancellation,
  proxyActivities,
  workflowInfo,
} from '@temporalio/workflow';

/** What a workflow tells the platform when it is about to fail for good. */
export interface WorkflowFailureReport {
  workflowType: string;
  workflowId: string;
  taskQueue: string;
  /** The raw error message; the activity sanitizes and shortens it before it leaves the process. */
  reason: string;
}

/** Implemented in bootstrap/activities/workflow-failure.activities.ts; publishes the `workflow.failed` event. */
export interface WorkflowFailureActivityContract {
  reportWorkflowFailure(report: WorkflowFailureReport): Promise<void>;
}

const { reportWorkflowFailure } =
  proxyActivities<WorkflowFailureActivityContract>({
    startToCloseTimeout: '30 seconds',
    retry: { maximumAttempts: 3, initialInterval: '5 seconds' },
  });

/** The innermost message of an error chain: an ActivityFailure only says "Activity task failed". */
function rootMessage(error: unknown): string {
  let current: unknown = error;
  let message = 'Unknown error';
  for (let depth = 0; current && depth < 5; depth++) {
    if (current instanceof Error) {
      message = current.message || message;
      current = (current as { cause?: unknown }).cause;
    } else {
      message = typeof current === 'string' ? current : message;
      break;
    }
  }
  return message;
}

/**
 * Called from a workflow's catch block when the final failure of its key activity arrives. Reports
 * the failure (best effort: a failing report never replaces the original error) and rethrows the
 * original error so Temporal records the workflow as failed. A cancellation is not a failure and is
 * rethrown untouched.
 */
export async function reportFailureAndRethrow(error: unknown): Promise<never> {
  if (!isCancellation(error)) {
    const info = workflowInfo();
    try {
      await reportWorkflowFailure({
        workflowType: info.workflowType,
        workflowId: info.workflowId,
        taskQueue: info.taskQueue,
        reason: rootMessage(error),
      });
    } catch {
      // Best effort: the original error below is what matters.
    }
  }
  throw error;
}
