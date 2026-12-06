import { DomainEvents } from '../events/domain-events.constants';

export const RABBITMQ_EXCHANGES = {
  TOPIC: 'nuts.events',
  DLX: 'nuts.dlx',
} as const;

export const RABBITMQ_QUEUES = {
  EMAILS: 'q.nuts.emails',
  NOTIFICATIONS: 'q.nuts.notifications',
  ANALYTICS: 'q.nuts.analytics',
  VENDOR_EVENTS: 'q.nuts.vendor-events',
  INVENTORY: 'q.nuts.inventory',
  AUDIT: 'q.nuts.audit',
  ORDER_EVENTS: 'q.nuts.order-events',
  PAYMENT_WEBHOOKS: 'q.nuts.payment-webhooks',
  USER_EMAILS: 'q.nuts.user-emails',
  ORDER_CONFIRMATION_EMAILS: 'q.nuts.order-confirmation-emails',
  REFERRAL_REWARDS: 'q.nuts.referral-rewards',
  REVIEW_AGGREGATES: 'q.nuts.review-aggregates',
  WORKFLOWS: 'q.nuts.workflows',
  REFUND_EVENTS: 'q.nuts.refund-events',
  STOCK_RELEASE: 'q.nuts.stock-release',
  FULFILLMENT_DELIVERY: 'q.nuts.fulfillment-delivery',
  VOUCHER_RELEASE: 'q.nuts.voucher-release',
  WALLET_LEDGER: 'q.nuts.wallet-ledger',
  WALLET_EVENTS: 'q.nuts.wallet-events',
  USER_LIFECYCLE: 'q.nuts.user-lifecycle',
  VENDOR_LIFECYCLE: 'q.nuts.vendor-lifecycle',
  PRODUCT_ALERTS: 'q.nuts.product-alerts',
  WISHLIST_ALERTS: 'q.nuts.wishlist-alerts',
  ANNOUNCEMENT_FANOUT: 'q.nuts.announcement-fanout',
  SECURITY_ALERTS: 'q.nuts.security-alerts',
  CACHE_INVALIDATION: 'q.nuts.cache-invalidation',
  OPS_ALERTS: 'q.nuts.ops-alerts',
  WF_ORDER_PAYMENT: 'q.nuts.wf-order-payment',
  WF_REFUND: 'q.nuts.wf-refund',
  WF_PAYMENT_VERIFICATION: 'q.nuts.wf-payment-verification',
  WF_CART_RECOVERY: 'q.nuts.wf-cart-recovery',
  WF_ACCOUNT_DELETION: 'q.nuts.wf-account-deletion',
  WF_ANNOUNCEMENT: 'q.nuts.wf-announcement',
  DLQ: 'q.nuts.dlq',
} as const;

/**
 * Routing keys for commands (do this) and for the few feeds that are not domain events. Domain
 * events (facts such as `order.shipped`) are listed in `DomainEvents` and use their own name as
 * the routing key.
 */
export const RABBITMQ_ROUTING_KEYS = {
  NOTIFICATION_DISPATCH: 'notification.dispatch',
  EMAIL_DISPATCH: 'email.dispatch',
  INVENTORY_ADJUST: 'inventory.adjust',
  VENDOR_FOLLOWED: 'vendor.followed',
  VENDOR_UNFOLLOWED: 'vendor.unfollowed',
  AUDIT_EVENT: 'audit.event',
  WORKFLOW_START: 'workflow.start',
} as const;

/**
 * Each work queue belongs to one consumer, and is bound only to the exact keys that consumer
 * handles. No wildcards: a wildcard such as `order.*` would deliver every future order event to
 * a consumer that cannot read it. Cron jobs publish to a queue by its own name, so each queue is
 * also bound under that name until they publish commands instead.
 */
export const QUEUE_BINDINGS: Record<
  Exclude<(typeof RABBITMQ_QUEUES)[keyof typeof RABBITMQ_QUEUES], 'q.nuts.dlq'>,
  readonly string[]
> = {
  // Low stock: the fact published with a stock change, and checkout taking stock (judged by the same low-stock rule).
  [RABBITMQ_QUEUES.PRODUCT_ALERTS]: [
    DomainEvents.PRODUCT_LOW_STOCK_DETECTED,
    DomainEvents.STOCK_RESERVED,
  ],
  [RABBITMQ_QUEUES.WISHLIST_ALERTS]: [
    DomainEvents.PRODUCT_PRICE_CHANGED,
    DomainEvents.PRODUCT_RESTOCKED,
  ],
  [RABBITMQ_QUEUES.EMAILS]: [
    RABBITMQ_QUEUES.EMAILS,
    RABBITMQ_ROUTING_KEYS.EMAIL_DISPATCH,
  ],
  [RABBITMQ_QUEUES.NOTIFICATIONS]: [
    RABBITMQ_QUEUES.NOTIFICATIONS,
    RABBITMQ_ROUTING_KEYS.NOTIFICATION_DISPATCH,
  ],
  // Everything a shopper does that analytics and recommendations learn from.
  [RABBITMQ_QUEUES.ANALYTICS]: [
    DomainEvents.SHOPPER_PRODUCT_VIEWED,
    DomainEvents.SHOPPER_SEARCHED,
    DomainEvents.SHOPPER_STORE_VIEWED,
    DomainEvents.SHOPPER_CART_ITEM_ADDED,
    DomainEvents.SHOPPER_CART_ITEM_REMOVED,
    DomainEvents.SHOPPER_WISHLIST_ITEM_ADDED,
    DomainEvents.SHOPPER_WISHLIST_ITEM_REMOVED,
    DomainEvents.SHOPPER_SHELF_ITEM_SEEN,
    DomainEvents.SHOPPER_SHELF_ITEM_CLICKED,
    DomainEvents.SHOPPER_SHELF_ITEM_DISMISSED,
    DomainEvents.SHOPPER_CATEGORY_VIEWED,
  ],
  [RABBITMQ_QUEUES.VENDOR_EVENTS]: [
    RABBITMQ_ROUTING_KEYS.VENDOR_FOLLOWED,
    RABBITMQ_ROUTING_KEYS.VENDOR_UNFOLLOWED,
  ],
  [RABBITMQ_QUEUES.INVENTORY]: [RABBITMQ_ROUTING_KEYS.INVENTORY_ADJUST],
  [RABBITMQ_QUEUES.AUDIT]: [RABBITMQ_ROUTING_KEYS.AUDIT_EVENT],
  // Welcome, password-changed and new-device emails.
  [RABBITMQ_QUEUES.USER_EMAILS]: [
    DomainEvents.USER_REGISTERED,
    DomainEvents.USER_PASSWORD_CHANGED,
    DomainEvents.USER_LOGIN_FROM_NEW_DEVICE,
  ],
  // Product rating summaries, recomputed whenever a review changes.
  [RABBITMQ_QUEUES.REVIEW_AGGREGATES]: [
    DomainEvents.REVIEW_CREATED,
    DomainEvents.REVIEW_UPDATED,
    DomainEvents.REVIEW_DELETED,
  ],
  // Referral rewards are granted when an order is delivered (money: one at a time, in order).
  [RABBITMQ_QUEUES.REFERRAL_REWARDS]: [DomainEvents.ORDER_DELIVERED],
  // The order confirmation email with its PDF invoice.
  [RABBITMQ_QUEUES.ORDER_CONFIRMATION_EMAILS]: [DomainEvents.PAYMENT_CONFIRMED],
  // Stored Paystack webhooks waiting to be applied (the webhook inbox).
  [RABBITMQ_QUEUES.PAYMENT_WEBHOOKS]: [DomainEvents.PAYMENT_WEBHOOK_RECEIVED],
  // Order, payment and referral facts that turn into emails and notifications.
  [RABBITMQ_QUEUES.ORDER_EVENTS]: [
    DomainEvents.ORDER_PAID,
    DomainEvents.ORDER_PROCESSING,
    DomainEvents.ORDER_SHIPPED,
    DomainEvents.ORDER_DELIVERED,
    DomainEvents.ORDER_CANCELLED,
    DomainEvents.ORDER_EXPIRED,
    DomainEvents.PAYMENT_CONFIRMED,
    DomainEvents.PAYMENT_FAILED,
    DomainEvents.REFERRAL_REWARD_CREDITED,
  ],
  [RABBITMQ_QUEUES.WORKFLOWS]: [RABBITMQ_ROUTING_KEYS.WORKFLOW_START],
  // Refund outcomes that turn into customer and admin notices (the rest of the refund lifecycle has no running consumer yet).
  [RABBITMQ_QUEUES.REFUND_EVENTS]: [
    DomainEvents.PAYMENT_REFUNDED,
    DomainEvents.PAYMENT_REFUND_FAILED,
    DomainEvents.PAYMENT_RECONCILIATION_NEEDED,
  ],
  // A paid order gets its delivery and one drop-off per vendor (idempotent per order).
  [RABBITMQ_QUEUES.FULFILLMENT_DELIVERY]: [DomainEvents.ORDER_PAID],
  // Stock goes back on the shelf when an order ends without being fulfilled (idempotent per order).
  [RABBITMQ_QUEUES.STOCK_RELEASE]: [
    DomainEvents.ORDER_CANCELLED,
    DomainEvents.ORDER_EXPIRED,
    DomainEvents.ORDER_REFUNDED,
  ],
  // The discount and voucher an order consumed go back when it will never be paid or was refunded.
  [RABBITMQ_QUEUES.VOUCHER_RELEASE]: [
    DomainEvents.ORDER_CANCELLED,
    DomainEvents.ORDER_EXPIRED,
    DomainEvents.ORDER_REFUNDED,
    DomainEvents.PAYMENT_FAILED,
  ],
  // Vendor earnings move on the ledger when an order is paid, delivered or refunded (money: one at a time, in order).
  [RABBITMQ_QUEUES.WALLET_LEDGER]: [
    DomainEvents.ORDER_PAID,
    DomainEvents.ORDER_DELIVERED,
    DomainEvents.PAYMENT_REFUNDED,
  ],
  // Vendor notices for money that reached the wallet.
  [RABBITMQ_QUEUES.WALLET_EVENTS]: [
    DomainEvents.WALLET_CREDITED,
    DomainEvents.WALLET_DEBITED,
    DomainEvents.VENDOR_EARNINGS_AVAILABLE,
  ],
  // Account state changes of a shopper (suspension, deactivation, reactivation, deletion, anonymisation).
  [RABBITMQ_QUEUES.USER_LIFECYCLE]: [
    DomainEvents.USER_DEACTIVATED,
    DomainEvents.USER_SUSPENDED,
    DomainEvents.USER_REACTIVATED,
    DomainEvents.USER_DELETION_REQUESTED,
    DomainEvents.USER_ANONYMISED,
  ],
  // An announcement that was claimed for delivery is fanned out to its audience in chunks (resumable, idempotent per recipient).
  [RABBITMQ_QUEUES.ANNOUNCEMENT_FANOUT]: [DomainEvents.ANNOUNCEMENT_PUBLISHED],
  // Security notices to the affected account: a lock after failed sign-ins, a replayed refresh token
  // (user.password_changed is not bound: the user-emails consumer already mails it).
  [RABBITMQ_QUEUES.SECURITY_ALERTS]: [
    DomainEvents.SECURITY_ACCOUNT_LOCKED,
    DomainEvents.SECURITY_TOKEN_REUSE_DETECTED,
  ],
  // Shared cache entries (and cached search queries) are cleared after the fact that made them stale
  // (modules/platform/utils/cache-invalidation-keys.util.ts holds the event to keys table). Clearing is idempotent.
  [RABBITMQ_QUEUES.CACHE_INVALIDATION]: [
    DomainEvents.PRODUCT_CREATED,
    DomainEvents.PRODUCT_UPDATED,
    DomainEvents.PRODUCT_PUBLISHED,
    DomainEvents.PRODUCT_UNPUBLISHED,
    DomainEvents.PRODUCT_DELETED,
    DomainEvents.PRODUCT_PRICE_CHANGED,
    DomainEvents.PRODUCT_VARIANT_ADDED,
    DomainEvents.PRODUCT_VARIANT_CHANGED,
    DomainEvents.PRODUCT_VARIANT_REMOVED,
    DomainEvents.STOCK_ADJUSTED,
    DomainEvents.STOCK_RELEASED,
    DomainEvents.IMAGE_DELETED,
    DomainEvents.CATEGORY_CREATED,
    DomainEvents.CATEGORY_CHANGED,
    DomainEvents.CATEGORY_DELETED,
    DomainEvents.VENDOR_PROFILE_UPDATED,
    DomainEvents.VENDOR_APPROVED,
    DomainEvents.VENDOR_VERIFIED,
    DomainEvents.VENDOR_DEACTIVATED,
    DomainEvents.VENDOR_REACTIVATED,
    DomainEvents.VENDOR_DELETED,
    DomainEvents.DISCOUNT_CREATED,
    DomainEvents.DISCOUNT_UPDATED,
    DomainEvents.DISCOUNT_ACTIVATED,
    DomainEvents.DISCOUNT_DEACTIVATED,
    DomainEvents.DISCOUNT_DELETED,
    DomainEvents.ORDER_PLACED,
    DomainEvents.ORDER_PAID,
  ],
  // Operations problems that tell the admins something needs a look: a message dead-lettered, an outbox row
  // that died or stalled, a payment webhook that keeps failing, an announcement that failed to deliver, a workflow that ended in failure.
  // payment.reconciliation_needed is not bound: the refund-events consumer already notifies the admins.
  [RABBITMQ_QUEUES.OPS_ALERTS]: [
    DomainEvents.DLQ_MESSAGE_DEAD_LETTERED,
    DomainEvents.OUTBOX_EVENT_DEAD,
    DomainEvents.OUTBOX_EVENT_STALLED,
    DomainEvents.PAYMENT_WEBHOOK_FAILED,
    DomainEvents.ANNOUNCEMENT_FAILED,
    DomainEvents.WORKFLOW_FAILED,
  ],
  // Vendor onboarding and moderation facts that turn into emails.
  [RABBITMQ_QUEUES.VENDOR_LIFECYCLE]: [
    DomainEvents.VENDOR_REGISTERED,
    DomainEvents.VENDOR_APPROVED,
    DomainEvents.VENDOR_REJECTED,
    DomainEvents.VENDOR_VERIFIED,
    DomainEvents.VENDOR_DEACTIVATED,
    DomainEvents.VENDOR_REACTIVATED,
  ],
  // Temporal workflow triggers: events that start, signal or cancel a workflow (the workflow-trigger consumers).
  // The order timer starts on order.placed and stops on order.paid (cancelled and refunded orders are not needed: the expiry activity is idempotent).
  [RABBITMQ_QUEUES.WF_ORDER_PAYMENT]: [
    DomainEvents.ORDER_PLACED,
    DomainEvents.ORDER_PAID,
  ],
  [RABBITMQ_QUEUES.WF_REFUND]: [DomainEvents.PAYMENT_REFUND_REQUESTED],
  // An initiated payment is verified on a timer; its outcome (confirmed or failed) ends the timer.
  [RABBITMQ_QUEUES.WF_PAYMENT_VERIFICATION]: [
    DomainEvents.PAYMENT_INITIATED,
    DomainEvents.PAYMENT_CONFIRMED,
    DomainEvents.PAYMENT_FAILED,
  ],
  // Cart activity resets the recovery timer; clearing the cart or placing the order closes it.
  [RABBITMQ_QUEUES.WF_CART_RECOVERY]: [
    DomainEvents.SHOPPER_CART_ITEM_ADDED,
    DomainEvents.SHOPPER_CART_ITEM_REMOVED,
    DomainEvents.CART_CLEARED,
    DomainEvents.ORDER_PLACED,
  ],
  // Grace period before an account is deleted: starts on deactivation, stops on reactivation.
  [RABBITMQ_QUEUES.WF_ACCOUNT_DELETION]: [
    DomainEvents.USER_DEACTIVATED,
    DomainEvents.USER_REACTIVATED,
  ],
  // The publish timer of a scheduled announcement: set, replaced or removed.
  [RABBITMQ_QUEUES.WF_ANNOUNCEMENT]: [
    DomainEvents.ANNOUNCEMENT_SCHEDULED,
    DomainEvents.ANNOUNCEMENT_RESCHEDULED,
    DomainEvents.ANNOUNCEMENT_ARCHIVED,
  ],
};
