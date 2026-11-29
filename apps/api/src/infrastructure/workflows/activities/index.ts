import type { SampleActivities } from './sample.activities';
import type { OrderPaymentExpiryActivities } from './order-payment-expiry.activities';
import type { RefundReconcileActivities } from './refund-reconcile.activities';
import type { AnnouncementPublishActivities } from './announcement-publish.activities';
import type { CartRecoveryActivities } from './cart-recovery.activities';
import type { AccountDeletionActivities } from './account-deletion.activities';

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
