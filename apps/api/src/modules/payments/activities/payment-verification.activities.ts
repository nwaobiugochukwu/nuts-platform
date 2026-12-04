import type {
  PaymentVerificationActivityContract,
  PaymentVerificationOutcome,
} from '@api/infrastructure/workflows/workflows/payment-verification.workflow';
import { Injectable, Logger } from '@nestjs/common';
import { PaymentConfirmationService } from '@api/modules/payments/services/payment-confirmation.service';

@Injectable()
export class PaymentVerificationActivities implements PaymentVerificationActivityContract {
  private readonly logger = new Logger(PaymentVerificationActivities.name);

  constructor(private readonly confirmation: PaymentConfirmationService) {}

  /**
   * Asks the provider about a payment that is still pending, through the same settle path the
   * webhook uses. Money received for an order that is no longer pending is never settled here: it is
   * flagged for a person and the workflow ends. A provider error is thrown so Temporal retries.
   */
  async verifyPendingPayment(
    paymentId: string,
    attempt = 0,
  ): Promise<PaymentVerificationOutcome> {
    const result = await this.confirmation.verifyPendingForWorkflow(paymentId);
    if (result === 'needs_review') {
      await this.confirmation.flagChargeForReview(
        paymentId,
        'The payment was received for an order that is no longer pending (cancelled or expired); it was not settled automatically and needs a refund or manual handling.',
        attempt,
      );
      this.logger.error(
        `Payment ${paymentId} was paid for a dead order and was flagged for review.`,
      );
      return 'settled';
    }
    return result;
  }

  /** The final attempt found the payment unresolved: tell the admins. */
  async markChargeNeedsReview(
    paymentId: string,
    reason: string,
    attempts: number,
  ): Promise<void> {
    const flagged = await this.confirmation.flagChargeForReview(
      paymentId,
      reason,
      attempts,
    );
    if (flagged) {
      this.logger.error(
        `Payment ${paymentId} could not be verified after ${attempts} attempts and was flagged for review.`,
      );
    }
  }
}
