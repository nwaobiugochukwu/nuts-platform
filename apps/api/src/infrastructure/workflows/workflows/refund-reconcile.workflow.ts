import { proxyActivities, sleep } from '@temporalio/workflow';
import {
  REFUND_MAX_POLLS,
  REFUND_POLL_INTERVAL_MS,
} from './refund-reconcile.constants';
import { reportFailureAndRethrow } from './workflow-failure.util';

/** The activities this workflow calls; implemented in modules/payments/activities. */
export interface RefundReconcileActivityContract {
  checkAndSettleRefund(refundId: string): Promise<boolean>;
  isRefundTerminal(refundId: string): Promise<boolean>;
}

export interface RefundReconcileInput {
  refundId: string;
}

const { checkAndSettleRefund, isRefundTerminal } =
  proxyActivities<RefundReconcileActivityContract>({
    startToCloseTimeout: '60 seconds',
    retry: {
      maximumAttempts: 3,
      initialInterval: '10 seconds',
      backoffCoefficient: 2,
    },
  });

/**
 * W2 — Refund reconcile.
 *
 * Started when an admin initiates a refund. Polls Paystack every 5 minutes until
 * the refund reaches a terminal state (processed, failed, reversed). Each poll
 * increments the attempt counter; at 25 attempts the workflow logs a warning and
 * exits so an operator can intervene.
 *
 * Workflow ID: `refund:<refundId>` (idempotent starts; a webhook settling the
 * refund first causes the next poll to find a terminal state and exit cleanly).
 */
export async function refundReconcileWorkflow(
  input: RefundReconcileInput,
): Promise<void> {
  try {
    for (let attempt = 0; attempt < REFUND_MAX_POLLS; attempt++) {
      const terminal = await checkAndSettleRefund(input.refundId);
      if (terminal) return;
      if (attempt < REFUND_MAX_POLLS - 1) {
        await sleep(REFUND_POLL_INTERVAL_MS);
      }
    }
    // Reached the poll limit: the activity moves the refund to NEEDS_ATTENTION so an operator is told.
    await isRefundTerminal(input.refundId);
  } catch (error) {
    await reportFailureAndRethrow(error);
  }
}
