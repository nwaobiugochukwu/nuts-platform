import type { DomainEvent } from './domain-events.constants';
import type { EventActor } from './event-envelope.types';
import type {
  AnnouncementArchivedPayload,
  AnnouncementDraftedPayload,
  AnnouncementFailedPayload,
  AnnouncementPublishedPayload,
  AnnouncementRescheduledPayload,
  AnnouncementScheduledPayload,
  AnnouncementUpdatedPayload,
  CartClearedPayload,
  CartReminderSentPayload,
  DiscountEventPayload,
  DiscountUsageReleasedPayload,
  DiscountUsedPayload,
  NotificationPreferencesChangedPayload,
  DlqMessageDeadLetteredPayload,
  OutboxEventDeadPayload,
  OutboxEventStalledPayload,
  CartAbandonedPayload,
  WorkflowFailedPayload,
  PlatformConfigChangedPayload,
  PushDeliveryFailedPayload,
  SecurityAccountLockedPayload,
  SecurityTokenReuseDetectedPayload,
  StaffCreatedPayload,
  VoucherClaimExpiredPayload,
  VoucherClaimedPayload,
  VoucherReleasedPayload,
  OrderCancelledPayload,
  OrderConfirmedPayload,
  OrderDeliveredPayload,
  OrderExpiredPayload,
  OrderPaidPayload,
  OrderPlacedPayload,
  OrderProcessingPayload,
  OrderShippedPayload,
  OrderShippingAddressChangedPayload,
  OrderRefundPendingPayload,
  OrderRefundedPayload,
  PaymentConfirmedPayload,
  PaymentFailedPayload,
  PaymentInitiatedPayload,
  PaymentReconciliationNeededPayload,
  PaymentRefundFailedPayload,
  PaymentRefundProcessingPayload,
  PaymentRefundRequestedPayload,
  PaymentRefundedPayload,
  PaymentWebhookFailedPayload,
  PaymentWebhookProcessedPayload,
  PaymentWebhookReceivedPayload,
  ProductFactPayload,
  ProductLowStockDetectedPayload,
  ProductPriceChangedPayload,
  ProductRestockedPayload,
  ReferralRewardCreditedPayload,
  ReviewCreatedPayload,
  ReviewDeletedPayload,
  ShopperActivityPayload,
  StockAdjustedPayload,
  UserAnonymisedPayload,
  UserDeactivatedPayload,
  UserDeletedPayload,
  UserDeletionRequestedPayload,
  UserLoginFromNewDevicePayload,
  UserPasswordChangedPayload,
  UserProfileUpdatedPayload,
  UserReactivatedPayload,
  UserRegisteredPayload,
  UserSuspendedPayload,
  VendorApprovedPayload,
  VendorDeletedPayload,
  VendorEarningsAvailablePayload,
  VendorFollowPayload,
  VendorProfileUpdatedPayload,
  VendorRegisteredPayload,
  VendorStatusChangedPayload,
  VendorVerifiedPayload,
  VendorWeeklySummaryPayload,
  WalletLedgerPayload,
} from './event-payloads.types';

/** The payload each domain event carries. Live events match what is published today; planned events are a minimal documented shape that the migration of their area refines. */
export interface EventPayloads {
  'user.registered': UserRegisteredPayload;
  'user.otp_requested': { userId: string; email: string };
  'user.password_reset_requested': { userId: string; email: string };
  'user.password_changed': UserPasswordChangedPayload;
  'user.login_from_new_device': UserLoginFromNewDevicePayload;
  'user.suspended': UserSuspendedPayload;
  'user.reactivated': UserReactivatedPayload;
  'user.deletion_requested': UserDeletionRequestedPayload;
  'user.deleted': UserDeletedPayload;
  'user.profile_updated': UserProfileUpdatedPayload;
  'user.deactivated': UserDeactivatedPayload;
  'user.anonymised': UserAnonymisedPayload;
  'user.data_export_requested': { userId: string; exportId: string };
  'user.data_export_ready': { userId: string; exportId: string };
  'user.email_unsubscribed': { userId: string; category?: string };
  'user.consent_changed': {
    userId: string;
    category: string;
    granted: boolean;
  };
  'vendor.registered': VendorRegisteredPayload;
  'vendor.approved': VendorApprovedPayload;
  'vendor.rejected': { vendorId: string; reason?: string; adminId?: string };
  'vendor.verified': VendorVerifiedPayload;
  'vendor.deactivated': VendorStatusChangedPayload & { reason?: string };
  'vendor.reactivated': VendorStatusChangedPayload;
  'vendor.followed': VendorFollowPayload;
  'vendor.unfollowed': VendorFollowPayload;
  'vendor.weekly_summary_ready': VendorWeeklySummaryPayload;
  'vendor.earnings_available': VendorEarningsAvailablePayload;
  'vendor.profile_updated': VendorProfileUpdatedPayload;
  'vendor.deleted': VendorDeletedPayload;
  'product.created': ProductFactPayload;
  'product.updated': ProductFactPayload;
  'product.published': ProductFactPayload;
  'product.unpublished': ProductFactPayload;
  'product.deleted': ProductFactPayload;
  'product.price_changed': ProductPriceChangedPayload;
  'product.low_stock_detected': ProductLowStockDetectedPayload;
  'product.out_of_stock': { productId: string; variantId?: string };
  'product.restocked': ProductRestockedPayload;
  'product.variant_added': { productId: string; variantId: string };
  'product.variant_changed': { productId: string; variantId: string };
  'product.variant_removed': { productId: string; variantId: string };
  'stock.adjusted': StockAdjustedPayload;
  'stock.reserved': {
    productId: string;
    variantId?: string;
    quantity: number;
    orderId: string;
  };
  'stock.released': {
    productId: string;
    variantId?: string;
    quantity: number;
    orderId?: string;
  };
  'category.changed': { categoryId: string };
  'category.created': { categoryId: string };
  'category.deleted': { categoryId: string };
  'review.created': ReviewCreatedPayload;
  'review.updated': ReviewCreatedPayload;
  'review.deleted': ReviewDeletedPayload;
  'review.moderated': {
    reviewId: string;
    productId: string;
    action: string;
    adminId?: string;
  };
  'image.uploaded': { imageId: string; productId?: string };
  'image.processed': { imageId: string; productId?: string };
  'image.deleted': { imageId: string; productId?: string };
  'cart.abandoned': CartAbandonedPayload;
  'cart.checked_out': { cartId: string; userId: string; orderId?: string };
  'cart.cleared': CartClearedPayload;
  'cart.reminder_sent': CartReminderSentPayload;
  'order.placed': OrderPlacedPayload;
  'order.paid': OrderPaidPayload;
  'order.processing': OrderProcessingPayload;
  'order.shipped': OrderShippedPayload;
  'order.delivered': OrderDeliveredPayload;
  'order.cancelled': OrderCancelledPayload;
  'order.expired': OrderExpiredPayload;
  'order.confirmed': OrderConfirmedPayload;
  'order.refund_pending': OrderRefundPendingPayload;
  'order.refunded': OrderRefundedPayload;
  'order.shipping_address_changed': OrderShippingAddressChangedPayload;
  'payment.initiated': PaymentInitiatedPayload;
  'payment.confirmed': PaymentConfirmedPayload;
  'payment.failed': PaymentFailedPayload;
  'payment.refund_requested': PaymentRefundRequestedPayload;
  'payment.refunded': PaymentRefundedPayload;
  'payment.refund_failed': PaymentRefundFailedPayload;
  'payment.reconciliation_needed': PaymentReconciliationNeededPayload;
  'payment.webhook_received': PaymentWebhookReceivedPayload;
  'payment.webhook_processed': PaymentWebhookProcessedPayload;
  'payment.webhook_failed': PaymentWebhookFailedPayload;
  'payment.refund_processing': PaymentRefundProcessingPayload;
  'wallet.credited': WalletLedgerPayload;
  'wallet.debited': WalletLedgerPayload;
  'payout.requested': {
    payoutId: string;
    vendorId: string;
    amount: number;
    currency: string;
  };
  'payout.processed': { payoutId: string; vendorId: string };
  'payout.failed': { payoutId: string; vendorId: string; reason?: string };
  'discount.created': DiscountEventPayload;
  'discount.updated': DiscountEventPayload;
  'discount.activated': DiscountEventPayload;
  'discount.deactivated': DiscountEventPayload;
  'discount.deleted': DiscountEventPayload;
  'discount.expired': { discountId: string };
  'discount.used': DiscountUsedPayload;
  'discount.usage_released': DiscountUsageReleasedPayload;
  'voucher.claimed': VoucherClaimedPayload;
  'voucher.released': VoucherReleasedPayload;
  'voucher.claim_expired': VoucherClaimExpiredPayload;
  'referral.code_applied': {
    referralId: string;
    referrerId: string;
    referredUserId: string;
  };
  'referral.reward_credited': ReferralRewardCreditedPayload;
  'staff.created': StaffCreatedPayload;
  'staff.status_changed': {
    staffId: string;
    active: boolean;
    changedBy?: string;
  };
  'admin.setup_completed': { adminId: string };
  'push.delivery_failed': PushDeliveryFailedPayload;
  'notification.requested': { userId: string; role: string; type: string };
  'notification.preferences_changed': NotificationPreferencesChangedPayload;
  'push.subscription_added': { userId: string; subscriptionId: string };
  'push.subscription_removed': { userId: string; subscriptionId: string };
  'shopper.product_viewed': ShopperActivityPayload;
  'shopper.searched': ShopperActivityPayload;
  'shopper.store_viewed': ShopperActivityPayload;
  'shopper.cart_item_added': ShopperActivityPayload;
  'shopper.cart_item_removed': ShopperActivityPayload;
  'shopper.wishlist_item_added': ShopperActivityPayload;
  'shopper.wishlist_item_removed': ShopperActivityPayload;
  'shopper.shelf_item_seen': ShopperActivityPayload;
  'shopper.shelf_item_clicked': ShopperActivityPayload;
  'shopper.shelf_item_dismissed': ShopperActivityPayload;
  'shopper.category_viewed': ShopperActivityPayload;
  'shopper.history_claimed': ShopperActivityPayload;
  'announcement.published': AnnouncementPublishedPayload;
  'announcement.scheduled': AnnouncementScheduledPayload;
  'announcement.drafted': AnnouncementDraftedPayload;
  'announcement.updated': AnnouncementUpdatedPayload;
  'announcement.rescheduled': AnnouncementRescheduledPayload;
  'announcement.failed': AnnouncementFailedPayload;
  'announcement.archived': AnnouncementArchivedPayload;
  'platform.config_changed': PlatformConfigChangedPayload;
  'audit.recorded': { auditId: string };
  'cache.flushed': { scope: string; keysDeleted?: number };
  'search.index_rebuilt': { index: string };
  'security.bot_blocked': { ip?: string; score?: number };
  'security.rate_limited': { ip?: string; route?: string };
  'security.suspicious_activity': { userId?: string; reason: string };
  'security.account_locked': SecurityAccountLockedPayload;
  'security.token_reuse_detected': SecurityTokenReuseDetectedPayload;
  'dlq.message_dead_lettered': DlqMessageDeadLetteredPayload;
  'outbox.event_dead': OutboxEventDeadPayload;
  'outbox.event_stalled': OutboxEventStalledPayload;
  'workflow.failed': WorkflowFailedPayload;
  'workflow.stalled': {
    workflowId: string;
    workflowType: string;
    taskQueue: string;
    ageSeconds: number;
  };
}

// Fails to compile if an event is declared in DomainEvents but missing from EventPayloads, or the reverse.
type MissingPayloads = Exclude<DomainEvent, keyof EventPayloads>;
type UnknownPayloads = Exclude<keyof EventPayloads, DomainEvent>;
export const EVENT_PAYLOADS_ARE_COMPLETE: [
  MissingPayloads,
  UnknownPayloads,
] extends [never, never]
  ? true
  : never = true;

/** What `ctx.publish` and the outbox accept: the event name decides the payload type, so a wrong payload does not compile. */
export interface TypedEventInput<K extends DomainEvent> {
  type: K;
  version?: number;
  aggregate: { type: string; id: string };
  actor?: EventActor;
  occurredAt?: Date;
  payload: EventPayloads[K];
}
