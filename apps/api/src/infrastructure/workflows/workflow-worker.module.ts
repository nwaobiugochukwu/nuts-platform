import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import { validateEnv } from '../../config/env.validation';
import { pinoLoggerConfig } from '../../config/logger.config';
import { PrismaModule } from '../database/prisma.module';
import { RabbitMQModule } from '../messaging/rabbitmq/rabbitmq.module';
import { MailModule } from '../mail/mail.module';
import { SampleActivities } from './activities/sample.activities';
import { OrderPaymentExpiryActivities } from './activities/order-payment-expiry.activities';
import { RefundReconcileActivities } from './activities/refund-reconcile.activities';
import { AnnouncementPublishActivities } from './activities/announcement-publish.activities';
import { CartRecoveryActivities } from './activities/cart-recovery.activities';
import { AccountDeletionActivities } from './activities/account-deletion.activities';
// Feature modules: only the services activities need, not the full HTTP layer.
import { OrdersModule } from '../../modules/orders/orders.module';
import { PaymentsModule } from '../../modules/payments/payments.module';
import { AnnouncementsModule } from '../../modules/announcements/announcements.module';
import { UsersModule } from '../../modules/users/users.module';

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
    RabbitMQModule,
    MailModule,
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
