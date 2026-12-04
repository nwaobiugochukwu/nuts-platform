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
   * Called when the attempt limit is reached: the refund moves to NEEDS_ATTENTION and
   * `payment.reconciliation_needed` is published in one transaction, so the admins are told.
   * Returns true so the workflow exits.
   */
  async isRefundTerminal(refundId: string): Promise<boolean> {
    const marked = await this.refunds.markNeedsAttention(refundId);
    if (marked) {
      this.logger.error(
        `Refund ${refundId} reached the automatic reconciliation limit and was marked as needing attention.`,
      );
    }
    return true;
  }
}
