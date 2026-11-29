import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import { validateEnv } from '@api/config/env.validation';
import { pinoLoggerConfig } from '@api/config/logger.config';
import { PrismaModule } from '@api/infrastructure/database/prisma.module';
import { RabbitMQModule } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.module';
import { MailModule } from '@api/infrastructure/mail/mail.module';
import { AuditModule } from '@api/modules/audit/audit.module';
import { RedisModule } from '@api/infrastructure/cache/redis.module';
import { CacheModule } from '@api/infrastructure/cache/cache.module';
import { OutboxModule } from '@api/infrastructure/messaging/outbox/outbox.module';
import { IdempotencyModule } from '@api/infrastructure/messaging/idempotency/idempotency.module';
import { TransactionModule } from '@api/infrastructure/database/transaction.module';
import { MetricsModule } from '@api/infrastructure/observability/metrics/metrics.module';
import { CloudinaryModule } from '@api/infrastructure/storage/cloudinary.module';
import { ResilienceModule } from '@api/infrastructure/resilience/resilience.module';
import { SampleActivities } from '@api/infrastructure/workflows/activities/sample.activities';
import { OrderPaymentExpiryActivities } from '@api/modules/orders/activities/order-payment-expiry.activities';
import { RefundReconcileActivities } from '@api/modules/payments/activities/refund-reconcile.activities';
import { AnnouncementPublishActivities } from '@api/modules/announcements/activities/announcement-publish.activities';
import { CartRecoveryActivities } from '@api/modules/cart/activities/cart-recovery.activities';
import { AccountDeletionActivities } from '@api/modules/users/activities/account-deletion.activities';
// Feature modules: only the services activities need, not the full HTTP layer.
import { OrdersModule } from '@api/modules/orders/orders.module';
import { PaymentsModule } from '@api/modules/payments/payments.module';
import { AnnouncementsModule } from '@api/modules/announcements/announcements.module';
import { UsersModule } from '@api/modules/users/users.module';

/**
 * A deliberately slim module for the Temporal worker process: it loads only
 * what activities need, not the whole HTTP application. Add the feature
 * modules (and their providers) that new activities depend on here.
 */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    LoggerModule.forRoot(pinoLoggerConfig()),
    PrismaModule,
    RedisModule,
    CacheModule,
    RabbitMQModule,
    OutboxModule,
    IdempotencyModule,
    TransactionModule,
    MetricsModule,
    AuditModule,
    ResilienceModule,
    MailModule,
    CloudinaryModule,
    OrdersModule,
    PaymentsModule,
    AnnouncementsModule,
    UsersModule,
  ],
  providers: [
    SampleActivities,
    OrderPaymentExpiryActivities,
    RefundReconcileActivities,
    AnnouncementPublishActivities,
    CartRecoveryActivities,
    AccountDeletionActivities,
  ],
})
export class WorkflowWorkerModule {}
