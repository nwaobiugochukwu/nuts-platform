import type { RefundReconcileActivityContract } from '@api/infrastructure/workflows/workflows/refund-reconcile.workflow';
import { Injectable, Logger } from '@nestjs/common';
import { PaymentRefundsService } from '@api/modules/payments/services/payment-refunds.service';

@Injectable()
export class RefundReconcileActivities implements RefundReconcileActivityContract {
  private readonly logger = new Logger(RefundReconcileActivities.name);

  constructor(private readonly refunds: PaymentRefundsService) {}

  /**
   * Checks the refund status with Paystack and settles if terminal.
   * Returns true when the refund has reached a terminal state (no more polling needed).
   */
  async checkAndSettleRefund(refundId: string): Promise<boolean> {
    return this.refunds.reconcileOneForWorkflow(refundId);
  }

  /**
   * Called when the attempt limit is reached: logs a stall alert for operator review.
   * Returns true so the workflow exits.
   */
  isRefundTerminal(refundId: string): Promise<boolean> {
    this.logger.error(
      `Refund ${refundId} reached the automatic reconciliation limit (25 attempts) and needs operator review.`,
    );
    return Promise.resolve(true);
  }
}
