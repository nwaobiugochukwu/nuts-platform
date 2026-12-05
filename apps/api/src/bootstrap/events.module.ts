import { DynamicModule, Module, type Type } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { RuntimeCoreModule } from './runtime-core.module';
import {
  ALL_EVENT_GROUPS,
  type ConsumerDomain,
  type EventGroup,
  domainsForGroups,
} from './event-groups.constants';
import { CacheModule } from '@api/infrastructure/cache/cache.module';
import { RedisModule } from '@api/infrastructure/cache/redis.module';
import { PrismaModule } from '@api/infrastructure/database/prisma.module';
import { TransactionModule } from '@api/infrastructure/database/transaction.module';
import { MailModule } from '@api/infrastructure/mail/mail.module';
import { DlqEventModule } from '@api/infrastructure/messaging/outbox/dlq-event.module';
import { IdempotencyModule } from '@api/infrastructure/messaging/idempotency/idempotency.module';
import { OutboxModule } from '@api/infrastructure/messaging/outbox/outbox.module';
import { OutboxRelayModule } from '@api/infrastructure/messaging/outbox/outbox-relay.module';
import { RabbitMQModule } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.module';
import { EventsHeartbeatModule } from '@api/infrastructure/observability/health/events-heartbeat.module';
import { HeartbeatModule } from '@api/infrastructure/observability/health/heartbeat.module';
import { MetricsModule } from '@api/infrastructure/observability/metrics/metrics.module';
import { ResilienceModule } from '@api/infrastructure/resilience/resilience.module';
import { CloudinaryModule } from '@api/infrastructure/storage/cloudinary.module';
import { WorkflowModule } from '@api/infrastructure/workflows/workflow.module';
import { WorkflowStartModule } from '@api/infrastructure/workflows/workflow-start.module';
import { AnnouncementsConsumersModule } from '@api/modules/announcements/announcements-consumers.module';
import { AuditConsumersModule } from '@api/modules/audit/audit-consumers.module';
import { AuditModule } from '@api/modules/audit/audit.module';
import { CartConsumersModule } from '@api/modules/cart/cart-consumers.module';
import { NotificationsConsumersModule } from '@api/modules/notifications/notifications-consumers.module';
import { OpsAlertsConsumersModule } from '@api/modules/notifications/ops-alerts-consumers.module';
import { FulfillmentConsumersModule } from '@api/modules/fulfillment/fulfillment-consumers.module';
import { OrdersConsumersModule } from '@api/modules/orders/orders-consumers.module';
import { PaymentsConsumersModule } from '@api/modules/payments/payments-consumers.module';
import { PlatformConsumersModule } from '@api/modules/platform/platform-consumers.module';
import { ProductsConsumersModule } from '@api/modules/products/products-consumers.module';
import { ReferralsConsumersModule } from '@api/modules/referrals/referrals-consumers.module';
import { ReviewsConsumersModule } from '@api/modules/reviews/reviews-consumers.module';
import { TrackingConsumersModule } from '@api/modules/tracking/tracking-consumers.module';
import { UsersConsumersModule } from '@api/modules/users/users-consumers.module';
import { WalletsConsumersModule } from '@api/modules/wallets/wallets-consumers.module';

/** Every consumer wiring module, by domain. The compiler rejects a domain with no module. */
export const CONSUMER_MODULES: Record<ConsumerDomain, Type<unknown>> = {
  orders: OrdersConsumersModule,
  fulfillment: FulfillmentConsumersModule,
  payments: PaymentsConsumersModule,
  wallets: WalletsConsumersModule,
  notifications: NotificationsConsumersModule,
  'ops-alerts': OpsAlertsConsumersModule,
  products: ProductsConsumersModule,
  platform: PlatformConsumersModule,
  reviews: ReviewsConsumersModule,
  referrals: ReferralsConsumersModule,
  tracking: TrackingConsumersModule,
  audit: AuditConsumersModule,
  'workflow-start': WorkflowStartModule,
  users: UsersConsumersModule,
  announcements: AnnouncementsConsumersModule,
  cart: CartConsumersModule,
};

/**
 * The root of the `events` program: RabbitMQ consumers and the outbox relay, no HTTP. It loads the
 * infrastructure the consumers need, the relay (with its 10-second poll), the dead-letter
 * reporter, the `events` heartbeat and the consumer wiring modules of the chosen groups, and
 * nothing else: no controllers and no feature module that is not a dependency of a consumer.
 *
 * Use `EventsModule.forGroups(groups)`; the bare class has no consumers.
 */
@Module({
  imports: [
    RuntimeCoreModule.forRoot(),
    // Runs the outbox relay's @Interval poll. The api does not import it.
    ScheduleModule.forRoot(),
    PrismaModule,
    RedisModule,
    CacheModule,
    RabbitMQModule,
    OutboxModule,
    OutboxRelayModule,
    DlqEventModule,
    IdempotencyModule,
    TransactionModule,
    MetricsModule,
    WorkflowModule,
    HeartbeatModule,
    EventsHeartbeatModule,
    ResilienceModule,
    MailModule,
    CloudinaryModule,
    AuditModule,
  ],
})
export class EventsModule {
  static forGroups(
    groups: readonly EventGroup[] = ALL_EVENT_GROUPS,
  ): DynamicModule {
    return {
      module: EventsModule,
      imports: domainsForGroups(groups).map(
        (domain) => CONSUMER_MODULES[domain],
      ),
    };
  }
}
