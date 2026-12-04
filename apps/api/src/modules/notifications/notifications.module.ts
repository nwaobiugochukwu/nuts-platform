import { UnsubscribeController } from './controllers/unsubscribe.controller';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RabbitMQModule } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.module';
import { PrismaModule } from '@api/infrastructure/database/prisma.module';
import { NotificationsController } from './controllers/notifications.controller';
import { NotificationsService } from './services/notifications.service';
import { NotificationsSseController } from './controllers/notifications-sse.controller';
import { WebPushService } from './services/web-push.service';
import { PushSubscriptionsController } from './controllers/push-subscriptions.controller';
import { NotificationPreferencesService } from './services/notification-preferences.service';
import { NotificationPreferencesController } from './controllers/notification-preferences.controller';
import { NotificationRetentionJob } from './jobs/notification-retention.job';

@Module({
  imports: [RabbitMQModule, AuthModule, PrismaModule],
  controllers: [
    NotificationPreferencesController,
    UnsubscribeController,
    PushSubscriptionsController,
    NotificationsSseController,
    NotificationsController,
  ],
  providers: [
    NotificationsService,
    WebPushService,
    NotificationPreferencesService,
    NotificationRetentionJob,
  ],
  exports: [
    NotificationsService,
    WebPushService,
    NotificationPreferencesService,
  ],
})
export class NotificationsModule {}
