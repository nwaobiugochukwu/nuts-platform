import { Module } from '@nestjs/common';
import { NotificationsModule } from './notifications.module';
import { NotificationsSseSubscriberService } from './services/notifications-sse-subscriber.service';

/** Wiring for the HTTP program (AppModule): relays notifications from other nodes to live SSE streams. */
@Module({
  imports: [NotificationsModule],
  providers: [NotificationsSseSubscriberService],
})
export class NotificationsStreamModule {}
