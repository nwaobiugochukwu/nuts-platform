import {
  condition,
  defineSignal,
  isCancellation,
  proxyActivities,
  setHandler,
} from '@temporalio/workflow';
import {
  PAYMENT_VERIFICATION_INTERVALS_MS,
  PAYMENT_VERIFICATION_MAX_ATTEMPTS,
} from './payment-verification.constants';
import { reportFailureAndRethrow } from './workflow-failure.util';

/** What one verification found: `settled` is any final state (paid, failed, or handed to a person). */
export type PaymentVerificationOutcome = 'settled' | 'pending';

/** The activities this workflow calls; implemented in modules/payments/activities. */
export interface PaymentVerificationActivityContract {
  verifyPendingPayment(
    paymentId: string,
    attempt?: number,
  ): Promise<PaymentVerificationOutcome>;
  markChargeNeedsReview(
    paymentId: string,
    reason: string,
    attempts: number,
  ): Promise<void>;
}

export interface PaymentVerificationInput {
  paymentId: string;
}

/** Sent when `payment.confirmed` or `payment.failed` arrives: nothing is left to verify. */
export const paymentSettledSignal = defineSignal('paymentSettled');

// A Paystack outage must not kill the workflow, so the verify activity is retried for a while;
// if it still fails, that check counts as "still pending" and the next interval tries again.
const { verifyPendingPayment } =
  proxyActivities<PaymentVerificationActivityContract>({
    startToCloseTimeout: '60 seconds',
    retry: {
      maximumAttempts: 5,
      initialInterval: '30 seconds',
      backoffCoefficient: 2,
      maximumInterval: '10 minutes',
    },
  });

const { markChargeNeedsReview } =
  proxyActivities<PaymentVerificationActivityContract>({
    startToCloseTimeout: '30 seconds',
    retry: {
      maximumAttempts: 3,
      initialInterval: '5 seconds',
      backoffCoefficient: 2,
    },
  });

/**
 * Payment verification.
 *
 * Started by `payment.initiated`. Waits the first interval, then asks the provider (through the same
 * settle path the webhook uses) whether the payment really went through, so a customer who paid but
 * whose webhook or redirect never arrived is not left stuck. A payment still pending is checked again
 * at widening intervals (15 min, 1 h, 6 h, 24 h); after the last check it is flagged for a person with
 * `payment.reconciliation_needed` (kind `charge`). The `paymentSettled` signal (sent on
 * `payment.confirmed` / `payment.failed`) ends the workflow at once with no further calls.
 *
 * Workflow ID: `payment-verification:<paymentId>`.
 */
export async function paymentVerificationWorkflow(
  input: PaymentVerificationInput,
): Promise<void> {
  let settled = false;
  setHandler(paymentSettledSignal, () => {
    settled = true;
  });

  try {
    for (
      let attempt = 1;
      attempt <= PAYMENT_VERIFICATION_MAX_ATTEMPTS;
      attempt++
    ) {
      const interval = PAYMENT_VERIFICATION_INTERVALS_MS[attempt - 1];
      if (await condition(() => settled, interval)) return;

      let outcome: PaymentVerificationOutcome = 'pending';
      try {
        outcome = await verifyPendingPayment(input.paymentId, attempt);
      } catch (error) {
        if (isCancellation(error)) throw error;
        // Provider unreachable for this whole round: treat as pending and try again later.
      }
      if (outcome === 'settled') return;
    }

    if (settled) return;
    await markChargeNeedsReview(
      input.paymentId,
      `The payment was still unresolved after ${PAYMENT_VERIFICATION_MAX_ATTEMPTS} verification checks.`,
      PAYMENT_VERIFICATION_MAX_ATTEMPTS,
    );
  } catch (error) {
    await reportFailureAndRethrow(error);
  }
}
