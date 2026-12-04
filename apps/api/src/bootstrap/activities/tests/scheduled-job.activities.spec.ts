import { SCHEDULED_JOBS } from '@api/infrastructure/workflows/workflows/scheduled-jobs.constants';
import {
  SCHEDULED_JOB_HANDLERS,
  ScheduledJobActivities,
} from '../scheduled-job.activities';

describe('ScheduledJobActivities', () => {
  const build = (instances: Map<unknown, Record<string, unknown>>) => {
    const moduleRef = {
      get: jest.fn((token: unknown) => instances.get(token)),
    };
    return {
      moduleRef,
      activities: new ScheduledJobActivities(moduleRef as never),
    };
  };

  it('has a handler for every scheduled job, and only for those', () => {
    expect(Object.keys(SCHEDULED_JOB_HANDLERS).sort()).toEqual(
      SCHEDULED_JOBS.map((job) => job.name).sort(),
    );
  });

  it.each(Object.entries(SCHEDULED_JOB_HANDLERS))(
    '%s points at a public method of its provider',
    (_name, handler) => {
      expect(
        typeof (
          handler.provider.prototype as unknown as Record<string, unknown>
        )[handler.method],
      ).toBe('function');
    },
  );

  it('calls the registered method on the resolved provider', async () => {
    const run = jest.fn().mockResolvedValue(undefined);
    const handler = SCHEDULED_JOB_HANDLERS['abandoned-cart-purge'];
    const { activities, moduleRef } = build(
      new Map([[handler.provider, { [handler.method]: run }]]),
    );

    await activities.runScheduledJob('abandoned-cart-purge');

    expect(moduleRef.get).toHaveBeenCalledWith(handler.provider, {
      strict: false,
    });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('lets a job failure propagate so Temporal retries it', async () => {
    const handler = SCHEDULED_JOB_HANDLERS['vendor-weekly-summary'];
    const { activities } = build(
      new Map([
        [
          handler.provider,
          { [handler.method]: jest.fn().mockRejectedValue(new Error('boom')) },
        ],
      ]),
    );
    await expect(
      activities.runScheduledJob('vendor-weekly-summary'),
    ).rejects.toThrow('boom');
  });

  it('throws for an unknown job', async () => {
    const { activities } = build(new Map());
    await expect(activities.runScheduledJob('no-such-job')).rejects.toThrow(
      'Unknown scheduled job "no-such-job"',
    );
  });

  it('throws when the provider lacks the method', async () => {
    const handler = SCHEDULED_JOB_HANDLERS['voucher-claim-cleanup'];
    const { activities } = build(new Map([[handler.provider, {}]]));
    await expect(
      activities.runScheduledJob('voucher-claim-cleanup'),
    ).rejects.toThrow('has no method');
  });
});
