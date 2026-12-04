import { proxyActivities } from '@temporalio/workflow';
import { SCHEDULED_JOBS } from './scheduled-jobs.constants';
import { reportFailureAndRethrow } from './workflow-failure.util';

/** The activity this workflow calls; implemented in bootstrap/activities/scheduled-job.activities.ts. */
export interface ScheduledJobActivityContract {
  runScheduledJob(job: string): Promise<void>;
}

export interface ScheduledJobInput {
  /** A name from SCHEDULED_JOBS. */
  job: string;
}

const DEFAULT_TIMEOUT_MINUTES = 30;

/**
 * Runs one scheduled job (the former @Cron jobs). A Temporal Schedule starts it on the job's cron,
 * with workflow id `job:<name>-<timestamp>`; the schedule's SKIP overlap policy drops a tick that
 * arrives while the previous run is still going. The job itself keeps its Redis lock as a second guard.
 */
export async function scheduledJobWorkflow(
  input: ScheduledJobInput,
): Promise<void> {
  const timeoutMinutes =
    SCHEDULED_JOBS.find((job) => job.name === input.job)?.timeoutMinutes ??
    DEFAULT_TIMEOUT_MINUTES;
  const { runScheduledJob } = proxyActivities<ScheduledJobActivityContract>({
    startToCloseTimeout: `${timeoutMinutes} minutes`,
    retry: {
      maximumAttempts: 3,
      initialInterval: '30 seconds',
      backoffCoefficient: 2,
    },
  });
  try {
    await runScheduledJob(input.job);
  } catch (error) {
    await reportFailureAndRethrow(error);
  }
}
