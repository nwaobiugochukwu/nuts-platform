import type { SampleActivities } from '@api/infrastructure/workflows/activities/sample.activities';
import type { OrderPaymentExpiryActivities } from '@api/modules/orders/activities/order-payment-expiry.activities';
import type { RefundReconcileActivities } from '@api/modules/payments/activities/refund-reconcile.activities';
import type { AnnouncementPublishActivities } from '@api/modules/announcements/activities/announcement-publish.activities';
import type { CartRecoveryActivities } from '@api/modules/cart/activities/cart-recovery.activities';
import type { AccountDeletionActivities } from '@api/modules/users/activities/account-deletion.activities';

/**
 * The activity implementations a worker serves, keyed by the names workflows
 * call through `proxyActivities`. Add each new activity provider here.
 */
export function buildActivities(
  sample: SampleActivities,
  orderExpiry: OrderPaymentExpiryActivities,
  refund: RefundReconcileActivities,
  announcement: AnnouncementPublishActivities,
  cartRecovery: CartRecoveryActivities,
  accountDeletion: AccountDeletionActivities,
) {
  return {
    // Sample
    echo: (message: string) => sample.echo(message),
    // W1 — order payment expiry
    cancelExpiredOrder: (orderId: string) =>
      orderExpiry.cancelExpiredOrder(orderId),
    // W2 — refund reconcile
    checkAndSettleRefund: (refundId: string) =>
      refund.checkAndSettleRefund(refundId),
    isRefundTerminal: (refundId: string) => refund.isRefundTerminal(refundId),
    // W6 — announcement publish
    publishAnnouncement: (announcementId: string) =>
      announcement.publishAnnouncement(announcementId),
    // W7 — cart recovery
    isCartAbandoned: (cartId: string) => cartRecovery.isCartAbandoned(cartId),
    sendAbandonedCartReminder: (cartId: string, userId: string) =>
      cartRecovery.sendAbandonedCartReminder(cartId, userId),
    // W8 — account deletion
    isAccountDeactivated: (userId: string) =>
      accountDeletion.isAccountDeactivated(userId),
    deleteUserAccount: (userId: string) =>
      accountDeletion.deleteUserAccount(userId),
  };
}
