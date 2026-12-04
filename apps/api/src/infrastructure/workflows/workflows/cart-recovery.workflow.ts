import {
  defineSignal,
  proxyActivities,
  setHandler,
  sleep,
  condition,
} from '@temporalio/workflow';
import { reportFailureAndRethrow } from './workflow-failure.util';

/** The activities this workflow calls; implemented in modules/cart/activities. */
export interface CartRecoveryActivityContract {
  isCartAbandoned(cartId: string): Promise<boolean>;
  sendAbandonedCartReminder(cartId: string, userId: string): Promise<void>;
}

export interface CartRecoveryInput {
  cartId: string;
  userId: string;
  /** How long to wait after the last cart activity before sending the first reminder (ms). */
  reminderDelayMs: number;
}

/** Sent when the user modifies the cart so the timer resets. */
export const cartActivitySignal =
  defineSignal<[{ updatedAtMs: number }]>('cartActivity');
/** Sent when the cart is checked out or manually abandoned so the workflow stops. */
export const cartClosedSignal = defineSignal('cartClosed');

const { sendAbandonedCartReminder, isCartAbandoned } =
  proxyActivities<CartRecoveryActivityContract>({
    startToCloseTimeout: '30 seconds',
    retry: {
      maximumAttempts: 3,
      initialInterval: '10 seconds',
      backoffCoefficient: 2,
    },
  });

/**
 * W7 — Abandoned cart recovery.
 *
 * Started (via signalWithStart) each time the cart is modified. Any further
 * cart modification sends the `cartActivity` signal which resets the timer.
 * After `reminderDelayMs` of inactivity the workflow checks whether the cart is
 * still abandoned, sends a reminder if so, and exits.
 *
 * Workflow ID: `cart-recovery:<cartId>` (one per cart; already-running workflow
 * resets its timer on each signal instead of starting a second run).
 */
export async function cartRecoveryWorkflow(
  input: CartRecoveryInput,
): Promise<void> {
  let closed = false;
  let lastActivityMs = Date.now();

  setHandler(cartClosedSignal, () => {
    closed = true;
  });

  setHandler(cartActivitySignal, ({ updatedAtMs }) => {
    lastActivityMs = updatedAtMs;
  });

  while (!closed) {
    const sleepMs = lastActivityMs + input.reminderDelayMs - Date.now();
    if (sleepMs > 0) {
      // Wake early only when a cartActivity signal moved the last-activity time since this sleep began.
      const seenActivityMs = lastActivityMs;
      const timedOut = await Promise.race([
        sleep(sleepMs).then(() => true),
        condition(() => closed || lastActivityMs !== seenActivityMs).then(
          () => false,
        ),
      ]);
      if (!timedOut) continue;
    }
    if (closed) return;

    try {
      const abandoned = await isCartAbandoned(input.cartId);
      if (!abandoned) return;

      await sendAbandonedCartReminder(input.cartId, input.userId);
    } catch (error) {
      await reportFailureAndRethrow(error);
    }
    return;
  }
}
