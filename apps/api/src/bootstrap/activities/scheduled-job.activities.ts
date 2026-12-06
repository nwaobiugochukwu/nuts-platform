import type { ScheduledJobActivityContract } from '@api/infrastructure/workflows/workflows/scheduled-job.workflow';
import type { ScheduledJobName } from '@api/infrastructure/workflows/workflows/scheduled-jobs.constants';
import { Injectable, Logger, type Type } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ProcessedEventService } from '@api/infrastructure/messaging/idempotency/processed-event.service';
import { OutboxRelay } from '@api/infrastructure/messaging/outbox/outbox.relay';
import { VendorSummaryJob } from '@api/modules/analytics/jobs/vendor-summary.job';
import { AbandonedCartPurgeJob } from '@api/modules/cart/jobs/abandoned-cart-purge.job';
import { VoucherClaimCleanupJob } from '@api/modules/discounts/jobs/voucher-claim-cleanup.job';
import { NotificationRetentionJob } from '@api/modules/notifications/jobs/notification-retention.job';
import { WebhookInboxService } from '@api/modules/payments/services/webhook-inbox.service';
import { ActivityRetentionJob } from '@api/modules/tracking/jobs/activity-retention.job';
import { ProductAffinityService } from '@api/modules/recommendations/services/product-affinity.service';
import { FulfillmentService } from '@api/modules/fulfillment/services/fulfillment.service';
import { StockLedgerCheckService } from '@api/modules/inventory/services/stock-ledger-check.service';

interface JobHandler {
  /** The provider that owns the job. */
  provider: Type<unknown>;
  /** Its public method; it keeps its own Redis lock as a second guard. */
  method: string;
}

/**
 * Maps every name in SCHEDULED_JOBS to the existing job method it runs. The compiler rejects a
 * missing name, and a spec checks that each handler resolves to a real method.
 */
export const SCHEDULED_JOB_HANDLERS = {
  'processed-event-cleanup': {
    provider: ProcessedEventService,
    method: 'pruneOldRecords',
  },
  'webhook-inbox-retention': {
    provider: WebhookInboxService,
    method: 'pruneProcessed',
  },
  'activity-retention': {
    provider: ActivityRetentionJob,
    method: 'pruneExpiredActivity',
  },
  'outbox-published-retention-cleanup': {
    provider: OutboxRelay,
    method: 'prunePublishedEvents',
  },
  'outbox-stalled-event-alert': {
    provider: OutboxRelay,
    method: 'reportStalledEvents',
  },
  'notification-retention': {
    provider: NotificationRetentionJob,
    method: 'handleRetentionCleanup',
  },
  'abandoned-cart-purge': {
    provider: AbandonedCartPurgeJob,
    method: 'purgeAbandonedCarts',
  },
  'voucher-claim-cleanup': {
    provider: VoucherClaimCleanupJob,
    method: 'purge',
  },
  'stock-ledger-check': {
    provider: StockLedgerCheckService,
    method: 'verify',
  },
  'fulfillment-late-drop-offs': {
    provider: FulfillmentService,
    method: 'markLateDropOffs',
  },
  'product-affinity-rebuild': {
    provider: ProductAffinityService,
    method: 'rebuild',
  },
  'vendor-weekly-summary': {
    provider: VendorSummaryJob,
    method: 'handleWeeklySummary',
  },
} as const satisfies Record<ScheduledJobName, JobHandler>;

/**
 * The activity behind `scheduledJobWorkflow`: looks the job up in the registry and calls its public
 * method. The jobs live in several modules, so they are resolved from the whole application
 * (`strict: false`) instead of being injected one by one.
 */
@Injectable()
export class ScheduledJobActivities implements ScheduledJobActivityContract {
  private readonly logger = new Logger(ScheduledJobActivities.name);

  constructor(private readonly moduleRef: ModuleRef) {}

  async runScheduledJob(job: string): Promise<void> {
    const handler = (
      SCHEDULED_JOB_HANDLERS as Record<string, JobHandler | undefined>
    )[job];
    if (!handler) throw new Error(`Unknown scheduled job "${job}"`);

    const instance = this.moduleRef.get<Record<string, unknown>>(
      handler.provider,
      { strict: false },
    );
    const run = instance[handler.method];
    if (typeof run !== 'function') {
      throw new Error(
        `Scheduled job "${job}" has no method ${handler.provider.name}.${handler.method}`,
      );
    }

    const startedAt = Date.now();
    await (run as () => Promise<void>).call(instance);
    this.logger.log(
      `Scheduled job ${job} finished in ${Date.now() - startedAt}ms.`,
    );
  }
}
