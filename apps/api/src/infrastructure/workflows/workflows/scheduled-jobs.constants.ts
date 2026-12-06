// Pure constants (imported by workflow code and by the schedule registration): no imports at all.

/** Every Temporal Schedule id starts with this, so registration can find and clean up its own schedules. */
export const SCHEDULE_ID_PREFIX = 'job:';

export interface ScheduledJobDefinition {
  /** Stable id of the job; the schedule id is `job:<name>`. Never rename one: it would orphan the old schedule. */
  name: string;
  /** Five-field cron expression (minute hour day-of-month month day-of-week). */
  cron: string;
  /** IANA timezone the cron is evaluated in. */
  timezone: string;
  /** One of TASK_QUEUES (workflow.config.ts); a spec checks it. */
  taskQueue: string;
  /** SKIP: a tick that arrives while the previous run is still going is dropped. */
  overlap: 'SKIP';
  /** The activity's start-to-close timeout, in minutes. Longer than the job's own lock. */
  timeoutMinutes: number;
  description: string;
}

/**
 * The scheduled jobs that used to be `@Cron` decorators. The cron and timezone are copied from the
 * decorators; where a decorator set no timezone the process timezone applied, which in every
 * deployment is UTC, so UTC is stated here.
 */
export const SCHEDULED_JOBS = [
  {
    name: 'processed-event-cleanup',
    cron: '50 3 * * *',
    timezone: 'Africa/Lagos',
    taskQueue: 'nuts-default',
    overlap: 'SKIP',
    timeoutMinutes: 15,
    description:
      'Forget processed-event records older than the retention window',
  },
  {
    name: 'webhook-inbox-retention',
    cron: '55 3 * * *',
    timezone: 'Africa/Lagos',
    taskQueue: 'nuts-default',
    overlap: 'SKIP',
    timeoutMinutes: 15,
    description: 'Delete processed payment webhooks older than 30 days',
  },
  {
    name: 'activity-retention',
    cron: '30 3 * * *',
    timezone: 'Africa/Lagos',
    taskQueue: 'nuts-default',
    overlap: 'SKIP',
    timeoutMinutes: 60,
    description:
      'Prune expired shopper activity (views, searches, recent products)',
  },
  {
    name: 'outbox-published-retention-cleanup',
    cron: '0 3 * * *',
    timezone: 'Africa/Lagos',
    taskQueue: 'nuts-default',
    overlap: 'SKIP',
    timeoutMinutes: 15,
    description: 'Delete published outbox events older than 90 days',
  },
  {
    name: 'outbox-stalled-event-alert',
    cron: '*/5 * * * *',
    timezone: 'Africa/Lagos',
    taskQueue: 'nuts-default',
    overlap: 'SKIP',
    timeoutMinutes: 4,
    description: 'Report delayed, stuck or dead outbox events',
  },
  {
    name: 'notification-retention',
    cron: '0 0 * * *',
    timezone: 'Africa/Lagos',
    taskQueue: 'nuts-default',
    overlap: 'SKIP',
    timeoutMinutes: 30,
    description: 'Delete read notifications after 90 days and unread after 180',
  },
  {
    name: 'abandoned-cart-purge',
    cron: '0 0 * * *',
    timezone: 'UTC',
    taskQueue: 'nuts-default',
    overlap: 'SKIP',
    timeoutMinutes: 45,
    description: 'Delete carts untouched for 30 days',
  },
  {
    name: 'voucher-claim-cleanup',
    cron: '0 4 * * *',
    timezone: 'UTC',
    taskQueue: 'nuts-default',
    overlap: 'SKIP',
    timeoutMinutes: 20,
    description: 'Remove expired voucher reservations',
  },
  {
    name: 'stock-ledger-check',
    cron: '20 3 * * *',
    timezone: 'UTC',
    taskQueue: 'nuts-default',
    overlap: 'SKIP',
    timeoutMinutes: 10,
    description:
      'Prove every stock number equals the sum of its ledger lines; any difference raises an alert',
  },
  {
    name: 'fulfillment-late-drop-offs',
    cron: '*/15 * * * *',
    timezone: 'UTC',
    taskQueue: 'nuts-default',
    overlap: 'SKIP',
    timeoutMinutes: 5,
    description:
      'Mark vendor drop-offs that are past their due time as late, so NUTS House and the vendor see them',
  },
  {
    name: 'product-affinity-rebuild',
    cron: '17 * * * *',
    timezone: 'UTC',
    taskQueue: 'nuts-default',
    overlap: 'SKIP',
    timeoutMinutes: 15,
    description:
      'Rebuild the "bought together" table from delivered orders (related products and the for-you feed read it)',
  },
  {
    name: 'vendor-weekly-summary',
    cron: '0 8 * * 1',
    timezone: 'Africa/Lagos',
    taskQueue: 'nuts-comms',
    overlap: 'SKIP',
    timeoutMinutes: 45,
    description: 'Email every active vendor their weekly earnings summary',
  },
] as const satisfies readonly ScheduledJobDefinition[];

export type ScheduledJobName = (typeof SCHEDULED_JOBS)[number]['name'];

export const scheduleIdFor = (name: string): string =>
  `${SCHEDULE_ID_PREFIX}${name}`;
