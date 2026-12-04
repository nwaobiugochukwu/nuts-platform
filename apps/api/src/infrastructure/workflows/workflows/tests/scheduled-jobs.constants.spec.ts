import { TASK_QUEUES } from '../../workflow.config';
import {
  SCHEDULED_JOBS,
  SCHEDULE_ID_PREFIX,
  scheduleIdFor,
} from '../scheduled-jobs.constants';

const FIELD_BOUNDS: Array<[number, number]> = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
];

/** A tiny five-field cron validator: lists, ranges, steps and `*`; enough to catch a typo. */
function isValidCron(expression: string): boolean {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  return fields.every((field, index) => {
    const [min, max] = FIELD_BOUNDS[index];
    return field.split(',').every((part) => {
      const [range, step, extra] = part.split('/');
      if (extra !== undefined) return false;
      if (step !== undefined && !/^[1-9]\d*$/.test(step)) return false;
      if (range === '*') return true;
      const match = /^(\d+)(?:-(\d+))?$/.exec(range);
      if (!match) return false;
      const from = Number(match[1]);
      const to = match[2] === undefined ? from : Number(match[2]);
      return from >= min && to <= max && from <= to;
    });
  });
}

describe('SCHEDULED_JOBS', () => {
  it('has unique names', () => {
    const names = SCHEDULED_JOBS.map((job) => job.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it.each(SCHEDULED_JOBS.map((job) => [job.name, job] as const))(
    '%s has a valid cron, timezone, task queue and SKIP overlap',
    (_name, job) => {
      expect(isValidCron(job.cron)).toBe(true);
      expect(
        () => new Intl.DateTimeFormat('en', { timeZone: job.timezone }),
      ).not.toThrow();
      expect(Object.values(TASK_QUEUES) as string[]).toContain(job.taskQueue);
      expect(job.overlap).toBe('SKIP');
      expect(job.timeoutMinutes).toBeGreaterThan(0);
    },
  );

  it('the validator rejects malformed expressions', () => {
    expect(isValidCron('0 0 3 * * *')).toBe(false);
    expect(isValidCron('61 * * * *')).toBe(false);
    expect(isValidCron('*/0 * * * *')).toBe(false);
    expect(isValidCron('*/5 * * * *')).toBe(true);
  });

  it('builds schedule ids under the job: prefix', () => {
    expect(SCHEDULE_ID_PREFIX).toBe('job:');
    expect(scheduleIdFor('abandoned-cart-purge')).toBe(
      'job:abandoned-cart-purge',
    );
  });
});
