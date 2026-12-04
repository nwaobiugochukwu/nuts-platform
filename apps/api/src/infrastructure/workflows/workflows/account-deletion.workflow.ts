import {
  defineSignal,
  proxyActivities,
  setHandler,
  sleep,
  condition,
} from '@temporalio/workflow';
import { reportFailureAndRethrow } from './workflow-failure.util';

/** The activities this workflow calls; implemented in modules/users/activities. */
export interface AccountDeletionActivityContract {
  isAccountDeactivated(userId: string): Promise<boolean>;
  deleteUserAccount(userId: string): Promise<void>;
}

export interface AccountDeletionInput {
  userId: string;
  /** Grace period in milliseconds; default 60 days. */
  gracePeriodMs: number;
}

export const accountReactivatedSignal = defineSignal('accountReactivated');

const { deleteUserAccount, isAccountDeactivated } =
  proxyActivities<AccountDeletionActivityContract>({
    startToCloseTimeout: '5 minutes',
    retry: {
      maximumAttempts: 3,
      initialInterval: '30 seconds',
      backoffCoefficient: 2,
    },
  });

/**
 * W8 — Account deletion.
 *
 * Started when a user deactivates their account. Waits for the grace period
 * (default 60 days). If the user logs back in during the grace period they
 * send the `accountReactivated` signal and the workflow exits without deleting.
 * After the grace period the workflow confirms the account is still deactivated
 * and permanently deletes it.
 *
 * Workflow ID: `account-deletion:<userId>` (idempotent; a second deactivation
 * within the grace period does not restart the timer).
 */
export async function accountDeletionWorkflow(
  input: AccountDeletionInput,
): Promise<void> {
  let reactivated = false;
  setHandler(accountReactivatedSignal, () => {
    reactivated = true;
  });

  await Promise.race([
    sleep(input.gracePeriodMs),
    condition(() => reactivated),
  ]);

  if (reactivated) return;

  try {
    const stillDeactivated = await isAccountDeactivated(input.userId);
    if (!stillDeactivated) return;

    await deleteUserAccount(input.userId);
  } catch (error) {
    await reportFailureAndRethrow(error);
  }
}
