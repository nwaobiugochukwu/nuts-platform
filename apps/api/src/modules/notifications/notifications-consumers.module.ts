import { Module } from '@nestjs/common';
import { NotificationsModule } from './notifications.module';
import { NotificationsConsumer } from './consumers/notifications.consumer';
import { EmailConsumer } from './consumers/email.consumer';
import { UserEmailsConsumer } from './consumers/user-emails.consumer';
import { VendorFollowConsumer } from './consumers/vendor-follow.consumer';
import { WishlistAlertsConsumer } from './consumers/wishlist-alerts.consumer';
import { UserLifecycleConsumer } from './consumers/user-lifecycle.consumer';
import { VendorLifecycleConsumer } from './consumers/vendor-lifecycle.consumer';
import { WalletEventsConsumer } from './consumers/wallet-events.consumer';
import { AnnouncementFanoutConsumer } from './consumers/announcement-fanout.consumer';
import { SecurityAlertsConsumer } from './consumers/security-alerts.consumer';
import { OrderEventsConsumer } from './consumers/order-events.consumer';
import { OrderEventNotificationsService } from './services/order-event-notifications.service';

/**
 * Consumer wiring for the events program (group `notifications`): this domain's queue consumers, and nothing else.
 * Feature modules never provide consumers, so the api process does not load them
 * (see bootstrap/events.module.ts).
 */
@Module({
  imports: [NotificationsModule],
  providers: [
    NotificationsConsumer,
    EmailConsumer,
    UserEmailsConsumer,
    VendorFollowConsumer,
    WishlistAlertsConsumer,
    UserLifecycleConsumer,
    VendorLifecycleConsumer,
    WalletEventsConsumer,
    AnnouncementFanoutConsumer,
    SecurityAlertsConsumer,
    OrderEventsConsumer,
    OrderEventNotificationsService,
  ],
})
export class NotificationsConsumersModule {}
