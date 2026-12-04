import {
  defineSignal,
  proxyActivities,
  setHandler,
  sleep,
  condition,
} from '@temporalio/workflow';
import { reportFailureAndRethrow } from './workflow-failure.util';

/** The activities this workflow calls; implemented in modules/orders/activities. */
export interface OrderPaymentExpiryActivityContract {
  cancelExpiredOrder(orderId: string): Promise<void>;
}

export interface OrderPaymentExpiryInput {
  orderId: string;
  timeoutMs: number;
}

export const orderPaidSignal = defineSignal('orderPaid');

const { cancelExpiredOrder } =
  proxyActivities<OrderPaymentExpiryActivityContract>({
    startToCloseTimeout: '30 seconds',
    retry: {
      maximumAttempts: 3,
      initialInterval: '5 seconds',
      backoffCoefficient: 2,
    },
  });

/**
 * W1 — Order payment expiry.
 *
 * Started when an order is placed. Sleeps for the checkout TTL (default 15 min).
 * If `orderPaid` arrives first the workflow exits cleanly. Otherwise the order is
 * cancelled and reserved inventory is restored.
 *
 * Workflow ID: `order-payment:<orderId>` (unique per order, idempotent starts).
 */
export async function orderPaymentExpiryWorkflow(
  input: OrderPaymentExpiryInput,
): Promise<void> {
  let paid = false;
  setHandler(orderPaidSignal, () => {
    paid = true;
  });

  const timedOut = await Promise.race([
    sleep(input.timeoutMs).then(() => true),
    condition(() => paid).then(() => false),
  ]);

  if (!timedOut) return;

  try {
    await cancelExpiredOrder(input.orderId);
  } catch (error) {
    await reportFailureAndRethrow(error);
  }
}
