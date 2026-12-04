import {
  ScheduleAlreadyRunning,
  ScheduleOverlapPolicy,
  type ScheduleDescription,
  type ScheduleOptions,
  type ScheduleUpdateOptions,
} from '@temporalio/client';
import {
  SCHEDULE_ID_PREFIX,
  scheduleIdFor,
  type ScheduledJobDefinition,
} from '@api/infrastructure/workflows/workflows/scheduled-jobs.constants';

/** The slice of Temporal's ScheduleClient that registration uses, so a spec can mock it. */
export interface ScheduleClientLike {
  create(options: ScheduleOptions): Promise<unknown>;
  getHandle(scheduleId: string): {
    update(
      updateFn: (previous: ScheduleDescription) => ScheduleUpdateOptions,
    ): Promise<void>;
    delete(): Promise<void>;
  };
  list(): AsyncIterable<{ scheduleId: string }>;
}

export interface ScheduleSyncResult {
  created: string[];
  updated: string[];
  deleted: string[];
}

/** A missed run is only worth catching up on for a minute or so; the next tick is never far away. */
const CATCHUP_WINDOW_MS = 60_000;

function note(job: ScheduledJobDefinition): string {
  return `${job.description}. Managed by the API worker (SCHEDULED_JOBS); edits made here are overwritten on the next worker start.`;
}

function spec(job: ScheduledJobDefinition) {
  return {
    cronExpressions: [job.cron],
    timezone: job.timezone,
  };
}

function action(job: ScheduledJobDefinition) {
  return {
    type: 'startWorkflow' as const,
    workflowType: 'scheduledJobWorkflow',
    workflowId: scheduleIdFor(job.name),
    taskQueue: job.taskQueue,
    args: [{ job: job.name }],
  };
}

function policies(job: ScheduledJobDefinition) {
  return {
    overlap: ScheduleOverlapPolicy[job.overlap],
    catchupWindow: CATCHUP_WINDOW_MS,
    pauseOnFailure: false,
  };
}

/**
 * Makes Temporal's schedules match `jobs`: creates the missing ones, updates the existing ones
 * (keeping a pause an operator set), and deletes `job:`-prefixed schedules that are no longer
 * listed. Safe to run on every start and from several workers at once; any Temporal error is thrown.
 */
export async function syncSchedules(
  client: ScheduleClientLike,
  jobs: readonly ScheduledJobDefinition[],
): Promise<ScheduleSyncResult> {
  const result: ScheduleSyncResult = { created: [], updated: [], deleted: [] };

  for (const job of jobs) {
    const scheduleId = scheduleIdFor(job.name);
    try {
      await client.create({
        scheduleId,
        spec: spec(job),
        action: action(job),
        policies: policies(job),
        memo: { job: job.name },
        state: { note: note(job) },
      });
      result.created.push(scheduleId);
    } catch (error) {
      if (!(error instanceof ScheduleAlreadyRunning)) throw error;
      await client.getHandle(scheduleId).update((previous) => ({
        spec: spec(job),
        action: action(job),
        policies: policies(job),
        state: { ...previous.state, note: note(job) },
      }));
      result.updated.push(scheduleId);
    }
  }

  const wanted = new Set(jobs.map((job) => scheduleIdFor(job.name)));
  for await (const summary of client.list()) {
    if (!summary.scheduleId.startsWith(SCHEDULE_ID_PREFIX)) continue;
    if (wanted.has(summary.scheduleId)) continue;
    await client.getHandle(summary.scheduleId).delete();
    result.deleted.push(summary.scheduleId);
  }

  return result;
}
