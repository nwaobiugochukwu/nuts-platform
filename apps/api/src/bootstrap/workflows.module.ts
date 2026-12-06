import { Module } from '@nestjs/common';
import { RuntimeCoreModule } from './runtime-core.module';
import { PrismaModule } from '@api/infrastructure/database/prisma.module';
import { RabbitMQModule } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.module';
import { MailModule } from '@api/infrastructure/mail/mail.module';
import { AuditModule } from '@api/modules/audit/audit.module';
import { RedisModule } from '@api/infrastructure/cache/redis.module';
import { CacheModule } from '@api/infrastructure/cache/cache.module';
import { OutboxModule } from '@api/infrastructure/messaging/outbox/outbox.module';
import { OutboxRelayModule } from '@api/infrastructure/messaging/outbox/outbox-relay.module';
import { IdempotencyModule } from '@api/infrastructure/messaging/idempotency/idempotency.module';
import { TransactionModule } from '@api/infrastructure/database/transaction.module';
import { HeartbeatModule } from '@api/infrastructure/observability/health/heartbeat.module';
import { WorkflowsHeartbeatModule } from '@api/infrastructure/observability/health/workflows-heartbeat.module';
import { MetricsModule } from '@api/infrastructure/observability/metrics/metrics.module';
import { CloudinaryModule } from '@api/infrastructure/storage/cloudinary.module';
import { ResilienceModule } from '@api/infrastructure/resilience/resilience.module';
import { WorkflowModule } from '@api/infrastructure/workflows/workflow.module';
import { SampleActivities } from '@api/infrastructure/workflows/activities/sample.activities';
import { OrderPaymentExpiryActivities } from '@api/modules/orders/activities/order-payment-expiry.activities';
import { RefundReconcileActivities } from '@api/modules/payments/activities/refund-reconcile.activities';
import { PaymentVerificationActivities } from '@api/modules/payments/activities/payment-verification.activities';
import { AnnouncementPublishActivities } from '@api/modules/announcements/activities/announcement-publish.activities';
import { CartRecoveryActivities } from '@api/modules/cart/activities/cart-recovery.activities';
import { AccountDeletionActivities } from '@api/modules/users/activities/account-deletion.activities';
import { WorkflowFailureActivities } from './activities/workflow-failure.activities';
import { ScheduledJobActivities } from './activities/scheduled-job.activities';
// Feature modules: only the services activities need, not the full HTTP layer.
import { OrdersModule } from '@api/modules/orders/orders.module';
import { PaymentsModule } from '@api/modules/payments/payments.module';
import { AnnouncementsModule } from '@api/modules/announcements/announcements.module';
import { UsersModule } from '@api/modules/users/users.module';
// Modules that own scheduled jobs (run through ScheduledJobActivities).
import { AnalyticsModule } from '@api/modules/analytics/analytics.module';
import { CartModule } from '@api/modules/cart/cart.module';
import { DiscountsModule } from '@api/modules/discounts/discounts.module';
import { NotificationsModule } from '@api/modules/notifications/notifications.module';
import { TrackingModule } from '@api/modules/tracking/tracking.module';
import { ProductAffinityModule } from '@api/modules/recommendations/product-affinity.module';
import { FulfillmentModule } from '@api/modules/fulfillment/fulfillment.module';
import { InventoryModule } from '@api/modules/inventory/inventory.module';

/**
 * A deliberately slim module for the workflows process: it loads only
 * what activities need, not the whole HTTP application. Add the feature
 * modules (and their providers) that new activities depend on here.
 */
@Module({
  imports: [
    RuntimeCoreModule.forRoot(),
    PrismaModule,
    RedisModule,
    CacheModule,
    RabbitMQModule,
    OutboxModule,
    // Wake-up after a standalone publish and the outbox maintenance jobs; no poll (no ScheduleModule).
    OutboxRelayModule,
    IdempotencyModule,
    TransactionModule,
    MetricsModule,
    HeartbeatModule,
    WorkflowsHeartbeatModule,
    AuditModule,
    ResilienceModule,
    WorkflowModule,
    MailModule,
    CloudinaryModule,
    OrdersModule,
    PaymentsModule,
    AnnouncementsModule,
    UsersModule,
    AnalyticsModule,
    CartModule,
    DiscountsModule,
    NotificationsModule,
    TrackingModule,
    ProductAffinityModule,
    FulfillmentModule,
    InventoryModule,
  ],
  providers: [
    SampleActivities,
    OrderPaymentExpiryActivities,
    RefundReconcileActivities,
    AnnouncementPublishActivities,
    CartRecoveryActivities,
    AccountDeletionActivities,
    WorkflowFailureActivities,
    PaymentVerificationActivities,
    ScheduledJobActivities,
  ],
})
export class WorkflowsModule {}
