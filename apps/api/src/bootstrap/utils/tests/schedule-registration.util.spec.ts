import {
  ScheduleAlreadyRunning,
  ScheduleOverlapPolicy,
} from '@temporalio/client';
import { SCHEDULED_JOBS } from '@api/infrastructure/workflows/workflows/scheduled-jobs.constants';
import { syncSchedules } from '../schedule-registration.util';

/** A fake schedule store behaving like Temporal: create rejects an existing id. */
function fakeClient(existing: string[] = []) {
  const ids = new Set(existing);
  const handles = new Map<string, { update: jest.Mock; delete: jest.Mock }>();
  const handle = (id: string) => {
    if (!handles.has(id)) {
      handles.set(id, {
        update: jest.fn((fn: (prev: unknown) => unknown) => {
          fn({ state: { paused: true, note: 'old' } });
          return Promise.resolve();
        }),
        delete: jest.fn(() => {
          ids.delete(id);
          return Promise.resolve();
        }),
      });
    }
    return handles.get(id)!;
  };
  const client = {
    create: jest.fn((options: { scheduleId: string }) => {
      if (ids.has(options.scheduleId)) {
        return Promise.reject(
          new ScheduleAlreadyRunning('exists', options.scheduleId),
        );
      }
      ids.add(options.scheduleId);
      return Promise.resolve();
    }),
    getHandle: jest.fn((id: string) => handle(id)),
    list: jest.fn(() => ({
      [Symbol.asyncIterator]: () => {
        const queue = [...ids].map((scheduleId) => ({ scheduleId }));
        return {
          next: () =>
            Promise.resolve(
              queue.length
                ? { value: queue.shift()!, done: false as const }
                : { value: undefined, done: true as const },
            ),
        };
      },
    })),
  };
  return { client, handles, ids };
}

describe('syncSchedules', () => {
  it('creates every missing schedule with the job cron, timezone, SKIP overlap and no pause-on-failure', async () => {
    const { client } = fakeClient();

    const result = await syncSchedules(client, SCHEDULED_JOBS);

    expect(result.created).toHaveLength(SCHEDULED_JOBS.length);
    expect(result.updated).toEqual([]);
    const purge = client.create.mock.calls
      .map(([options]) => options as any)
      .find((o) => o.scheduleId === 'job:abandoned-cart-purge');
    expect(purge).toMatchObject({
      spec: { cronExpressions: ['0 0 * * *'], timezone: 'UTC' },
      action: {
        type: 'startWorkflow',
        workflowType: 'scheduledJobWorkflow',
        taskQueue: 'nuts-default',
        args: [{ job: 'abandoned-cart-purge' }],
      },
      policies: {
        overlap: ScheduleOverlapPolicy.SKIP,
        pauseOnFailure: false,
      },
      memo: { job: 'abandoned-cart-purge' },
    });
    expect(purge.policies.catchupWindow).toBeDefined();
    expect(purge.state.note).toContain('SCHEDULED_JOBS');
  });

  it('updates a schedule that already exists, keeping its paused state', async () => {
    const { client, handles } = fakeClient(['job:voucher-claim-cleanup']);
    let updated: any;
    handles.set('job:voucher-claim-cleanup', {
      update: jest.fn((fn: (prev: unknown) => unknown) => {
        updated = fn({ state: { paused: true, note: 'old' } });
        return Promise.resolve();
      }),
      delete: jest.fn(),
    });

    const result = await syncSchedules(client, SCHEDULED_JOBS);

    expect(result.updated).toEqual(['job:voucher-claim-cleanup']);
    expect(result.created).toHaveLength(SCHEDULED_JOBS.length - 1);
    expect(updated.spec).toEqual({
      cronExpressions: ['0 4 * * *'],
      timezone: 'UTC',
    });
    expect(updated.state.paused).toBe(true);
    expect(updated.state.note).not.toBe('old');
  });

  it('deletes stale job: schedules and leaves other schedules alone', async () => {
    const { client, handles, ids } = fakeClient([
      'job:retired-job',
      'someone-elses-schedule',
    ]);

    const result = await syncSchedules(client, SCHEDULED_JOBS);

    expect(result.deleted).toEqual(['job:retired-job']);
    expect(handles.get('job:retired-job')!.delete).toHaveBeenCalledTimes(1);
    expect(ids.has('someone-elses-schedule')).toBe(true);
    expect(handles.has('someone-elses-schedule')).toBe(false);
  });

  it('is idempotent: a second run creates and deletes nothing', async () => {
    const { client } = fakeClient();
    await syncSchedules(client, SCHEDULED_JOBS);

    const second = await syncSchedules(client, SCHEDULED_JOBS);

    expect(second.created).toEqual([]);
    expect(second.deleted).toEqual([]);
    expect(second.updated).toHaveLength(SCHEDULED_JOBS.length);
  });

  it('surfaces a Temporal error instead of swallowing it', async () => {
    const { client } = fakeClient();
    client.create.mockRejectedValueOnce(new Error('temporal unreachable'));

    await expect(
      syncSchedules(client as never, SCHEDULED_JOBS),
    ).rejects.toThrow('temporal unreachable');
  });
});
