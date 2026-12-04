/** One line of an order, as the emails and notices show it. */
export interface OrderEventItem {
  productName: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  variantOptions?: { name: string; value: string }[];
}

/**
 * Who the order belongs to. All three are null when the customer account was deleted after the
 * order was placed: the fact is still published (stock and vouchers must still be released), and
 * the consumers that notify the customer skip it.
 */
export interface OrderCustomerFields {
  userId: string | null;
  userEmail: string | null;
  userFirstName: string | null;
}

/** The order was created by checkout (stock reserved, payment row PENDING). Amounts are numbers in `currency`. */
export interface OrderPlacedPayload {
  orderId: string;
  orderNumber: string;
  userId: string | null;
  totalAmount: number;
  finalAmount: number;
  currency: string;
  /** The cart checkout consumed, so the cart-recovery workflow can be closed. Absent on older events. */
  cartId?: string;
}

/** An order moved to PROCESSING: the customer-facing summary the vendor and admin notices are built from. */
export interface OrderProcessingPayload extends OrderCustomerFields {
  orderId: string;
  orderNumber: string;
  totalAmount: number;
  finalAmount: number;
  currency: string;
  vendorIds: string[];
  items: OrderEventItem[];
  shippingAddress: string;
}

/** Payment settled and the order moved PENDING to PROCESSING in the same transaction. */
export interface OrderPaidPayload extends OrderProcessingPayload {
  paymentId: string;
}

export interface OrderConfirmedPayload extends OrderCustomerFields {
  orderId: string;
  orderNumber: string;
}

export interface OrderShippedPayload extends OrderCustomerFields {
  orderId: string;
  orderNumber: string;
  vendorEmails: { vendorId: string; email: string; storeName: string }[];
  trackingNumber?: string;
  items: OrderEventItem[];
}

export interface OrderDeliveredPayload extends OrderCustomerFields {
  orderId: string;
  orderNumber: string;
  items: OrderEventItem[];
}

export interface OrderCancelledPayload extends OrderCustomerFields {
  orderId: string;
  orderNumber: string;
  reason?: string;
  refundProcessed: boolean;
  /** The status the order was cancelled from. Stock is handed back from every status after checkout deducted it. */
  previousStatus?: string;
  items: OrderEventItem[];
}

/** The payment window ran out and the system cancelled the unpaid order (instead of `order.cancelled`). */
export interface OrderExpiredPayload extends OrderCustomerFields {
  orderId: string;
  orderNumber: string;
  reason: string;
  previousStatus?: string;
  items: OrderEventItem[];
}

export interface OrderShippingAddressChangedPayload {
  orderId: string;
  orderNumber: string;
  /** The customer who changed it. */
  changedBy: string;
  shippingAddress: string;
}

export interface PaymentConfirmedPayload {
  paymentId: string;
  orderId: string;
  orderNumber: string;
  userId: string;
  userEmail: string;
  userFirstName: string | null;
  amount: number;
  currency: string;
  paymentReference: string;
}

export interface PaymentFailedPayload {
  paymentId: string;
  orderId: string;
  orderNumber: string;
  userId: string;
  userEmail: string;
  userFirstName: string | null;
  reason?: string;
}

export interface ReferralRewardCreditedPayload {
  referralId: string;
  referrerId: string;
  referrerEmail: string;
  referredUserId: string;
  referrerName: string;
  orderId: string;
  rewardAmount: number;
  referredRewardAmount: number;
  currency: string;
}

export interface LowStockDetectedPayload {
  productId: string;
  productName: string;
  vendorId: string;
  vendorEmail: string;
  vendorStoreName: string;
  currentStock: number;
  variantId?: string;
  variantName?: string;
}

export interface NewOrderForVendorPayload {
  orderId: string;
  orderNumber: string;
  vendorId: string;
  vendorEmail: string;
  vendorStoreName: string;
  customerName: string;
  items: {
    productName: string;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
    variantOptions?: { name: string; value: string }[];
  }[];
  totalAmount: number;
  currency: string;
}

export interface VendorPaymentConfirmedPayload {
  vendorId: string;
  vendorEmail: string;
  vendorStoreName: string;
  amount: number;
  currency: string;
  transactionReference: string;
}

export interface VendorWeeklySummaryPayload {
  vendorId: string;
  /** The week summarised, as calendar dates (YYYY-MM-DD). */
  period: { start: string; end: string };
}

export interface UserRegisteredPayload {
  userId: string;
  email: string;
  firstName: string | null;
  authProvider: 'LOCAL' | 'GOOGLE';
  hasReferral: boolean;
}

export interface UserPasswordChangedPayload {
  userId: string;
  email: string;
  firstName: string | null;
  role: 'USER' | 'VENDOR';
  via: string;
}

export interface UserLoginFromNewDevicePayload {
  userId: string;
  email: string;
  firstName: string | null;
  device: string;
  ip?: string | null;
  signedInAt: string;
}

/** A user's account was deactivated: by the user (grace period starts) or by an admin soft delete (`adminId`, grace already over). */
export interface UserDeactivatedPayload {
  userId: string;
  deactivatedAt: string;
  graceEndsAt: string;
  adminId?: string;
}

export interface UserSuspendedPayload {
  userId: string;
  reason?: string;
  adminId?: string;
  /** ISO time the suspension ends; null when it is indefinite. */
  suspendedUntil: string | null;
}

export interface UserReactivatedPayload {
  userId: string;
  via: 'SELF' | 'ADMIN' | 'SUSPENSION_EXPIRED';
}

export interface UserDeletionRequestedPayload {
  userId: string;
  requestedBy: 'USER' | 'ADMIN';
}

/** Personal data was cleared. `hadHistory`: orders, carts, payments or wallet rows exist, so the row is kept. */
export interface UserAnonymisedPayload {
  userId: string;
  hadHistory: boolean;
}

/** The account is gone. `rowRemoved` is false when an anonymised row had to stay for history that must be kept. */
export interface UserDeletedPayload {
  userId: string;
  rowRemoved: boolean;
}

export interface UserProfileUpdatedPayload {
  userId: string;
  /** Names of the changed fields only, never values. */
  fields: string[];
}

export interface VendorRegisteredPayload {
  vendorId: string;
  email: string;
  storeName: string;
  firstName: string | null;
  authProvider: 'LOCAL' | 'GOOGLE';
}

export interface VendorApprovedPayload {
  vendorId: string;
  email: string;
  storeName: string;
  firstName: string | null;
  adminId?: string;
  /** The store's public slug, so the cache-invalidation consumer can drop the store's cache entries. */
  storeSlug?: string;
}

export interface VendorStatusChangedPayload {
  vendorId: string;
  /** Who made the change. */
  by: 'VENDOR' | 'ADMIN';
  adminId?: string;
  /** The store's public slug (see VendorApprovedPayload). */
  storeSlug?: string;
}

export interface VendorVerifiedPayload {
  vendorId: string;
  adminId?: string;
  /** The store's public slug (see VendorApprovedPayload). */
  storeSlug?: string;
}

export interface VendorDeletedPayload {
  vendorId: string;
  /** The deleted store's public slug (see VendorApprovedPayload). */
  storeSlug?: string;
}

/**
 * A product lifecycle fact. `slugs` lists every slug whose cached page must go (both the old and the
 * new one when the slug changed) and `vendorStoreSlug` the owning store's slug; both are optional so
 * the cache-invalidation consumer falls back to the broad product keys when they are missing.
 */
export interface ProductFactPayload {
  productId: string;
  vendorId?: string;
  slugs?: string[];
  vendorStoreSlug?: string;
}

/** Stock of a product or one variant changed. `slug` and `vendorStoreSlug` are optional cache hints (see ProductFactPayload). */
export interface StockAdjustedPayload {
  productId: string;
  variantId?: string;
  oldStock: number;
  newStock: number;
  reason: string;
  slug?: string;
  vendorStoreSlug?: string;
}

export interface VendorProfileUpdatedPayload {
  vendorId: string;
  /** Names of the changed fields only, never values. */
  fields: string[];
  storeSlug: string;
  /** Set when the change renamed the store, so caches and search can drop the old slug. */
  previousStoreSlug?: string;
}

export interface ReviewCreatedPayload {
  reviewId: string;
  productId: string;
  userId: string;
  rating: number;
}

export interface ReviewDeletedPayload {
  reviewId: string;
  productId: string;
  userId: string;
}

export interface PaymentWebhookReceivedPayload {
  inboxId: string;
  provider: string;
  eventType: string;
}

export interface PaymentWebhookProcessedPayload {
  inboxId: string;
  provider: string;
  eventType: string;
}

/** One failed processing attempt of a stored webhook; the queue retries it, `attempts` counts the failures so far. */
export interface PaymentWebhookFailedPayload {
  inboxId: string;
  provider: string;
  eventType: string;
  attempts: number;
  reason?: string;
}

/** A Paystack checkout was started for the order (the payment link and reference are stored). Amounts are decimal strings. */
export interface PaymentInitiatedPayload {
  paymentId: string;
  orderId: string;
  orderNumber: string;
  userId: string | null;
  amount: string;
  currency: string;
  reference: string;
}

export interface PaymentRefundRequestedPayload {
  refundId: string;
  paymentId: string;
  orderId: string;
  orderNumber: string;
  userId: string | null;
  amount: string;
  currency: string;
  providerReference: string;
  requestedByAdminId: string | null;
}

/** The provider accepted the refund and is working on it (`status` is the local refund state it moved to). */
export interface PaymentRefundProcessingPayload {
  refundId: string;
  paymentId: string;
  orderId: string;
  providerReference: string;
  status: 'PENDING' | 'PROCESSING';
}

export interface PaymentRefundedPayload {
  refundId: string;
  paymentId: string;
  orderId: string;
  orderNumber: string;
  userId: string | null;
  amount: string;
  currency: string;
  providerReference: string;
  providerRefundId: string | null;
}

export interface PaymentRefundFailedPayload {
  refundId: string;
  paymentId: string;
  orderId: string;
  orderNumber: string;
  amount: string;
  currency: string;
  providerReference: string;
  providerStatus: string;
  requestedByAdminId: string | null;
  reason?: string;
}

/** Something about a payment needs a person to look at it: a refund that will not settle, or a charge left unresolved. */
export interface PaymentReconciliationNeededPayload {
  /**
   * `vendor_wallet`: a refund could not be taken back from a vendor's earnings because they were
   * already settled to the available balance, so someone must adjust the wallet by hand.
   */
  kind: 'refund' | 'charge' | 'vendor_wallet';
  vendorId?: string;
  paymentId: string;
  orderId?: string;
  refundId?: string;
  attempts?: number;
  reason: string;
}

export interface OrderRefundPendingPayload {
  orderId: string;
  orderNumber: string;
  paymentId: string;
  refundId: string;
  previousStatus: string;
}

export interface OrderRefundedPayload {
  orderId: string;
  orderNumber: string;
  paymentId: string;
  refundId: string;
}

/** Published in the flat shape (no envelope) until the vendor-follow consumer moves to the envelope. */
export interface VendorFollowPayload {
  userId: string;
  vendorId: string;
}

/**
 * A product's price changed. `continuation` is present only when the wishlist-alerts consumer used
 * its time budget on a popular product and re-publishes the same fact to resume after `resumeAfter`
 * (the last wishlist item id handled). Every other consumer must ignore events that carry it: they
 * have already seen the original.
 */
export interface ProductPriceChangedPayload {
  productId: string;
  oldPrice: string;
  newPrice: string;
  continuation?: WishlistAlertContinuation;
}

/** Where a time-boxed wishlist alert run stopped. */
export interface WishlistAlertContinuation {
  resumeAfter?: string;
  sequence: number;
}

export interface ProductLowStockDetectedPayload {
  productId: string;
  currentStock: number;
  variantId?: string;
}

/** A product (or one variant) went from out of stock to in stock. `continuation`: see ProductPriceChangedPayload. */
export interface ProductRestockedPayload {
  productId: string;
  variantId?: string;
  continuation?: WishlistAlertContinuation;
}

/** Shopper activity bodies are owned by the tracking module's ShopperActivityBody type. */
export type ShopperActivityPayload = Record<string, unknown>;

/**
 * The fields of `shopper.cart_item_added` and `shopper.cart_item_removed` that the cart-recovery trigger
 * reads. A guest cart (no `userId`) cannot be reminded, so the trigger ignores it.
 */
export interface ShopperCartActivityPayload {
  userId?: string | null;
  cartId?: string | null;
}

/**
 * A vendor wallet ledger entry (`wallet.credited`, `wallet.debited`). Amounts are decimal strings
 * so no precision is lost; the balances are the wallet's figures right after this entry.
 */
export interface WalletLedgerPayload {
  walletId: string;
  vendorId: string;
  amount: string;
  currency: string;
  /** The ledger reason: SALE (credited pending), COMMISSION (settled to available), REFUND (reversed). */
  reason: string;
  /** The order the entry belongs to. */
  referenceId: string;
  balanceAfter: string;
  pendingBalanceAfter: string;
  lifetimeEarningsAfter: string;
}

/** Earnings moved from pending to the available balance when an order was delivered. */
export interface VendorEarningsAvailablePayload {
  walletId: string;
  vendorId: string;
  amount: string;
  currency: string;
  orderId: string;
  balanceAfter: string;
  pendingBalanceAfter: string;
}

/** Fields every announcement event carries. `adminId` is the admin who acted, when there was one. */
export interface AnnouncementEventBase {
  announcementId: string;
  /** The AnnouncementAudience the campaign targets. */
  audience: string;
  adminId?: string;
}

export type AnnouncementDraftedPayload = AnnouncementEventBase;
export type AnnouncementUpdatedPayload = AnnouncementEventBase;

export interface AnnouncementScheduledPayload extends AnnouncementEventBase {
  /** When delivery is due (ISO 8601). */
  scheduledAt: string;
}

export interface AnnouncementRescheduledPayload extends AnnouncementScheduledPayload {
  /** The time it was scheduled for before (ISO 8601), when known. */
  previousScheduledAt?: string;
}

export interface AnnouncementArchivedPayload extends AnnouncementEventBase {
  previousStatus: string;
}

/** The announcement was claimed for delivery; the fan-out consumer notifies the audience. */
export interface AnnouncementPublishedPayload extends AnnouncementEventBase {
  /**
   * `manual` (publish now), `scheduled` (its timer fired), `recovery` (a stalled delivery was
   * re-claimed) or `continuation` (the fan-out used its time budget and hands the rest to the next run).
   */
  trigger: 'manual' | 'scheduled' | 'recovery' | 'continuation';
  /**
   * Present only on a continuation: the highest recipient id notified when the previous run stopped
   * (informational; the consumer always re-derives its cursor from the notifications) and how many
   * continuations preceded this one. Absent on every other publisher, so older producers stay valid.
   */
  continuation?: { resumeAfter?: string; sequence: number };
}

export interface AnnouncementFailedPayload extends AnnouncementEventBase {
  reason: string;
}

/** A discount code was created, changed, switched on or off, or removed. Ids and non-sensitive fields only. */
export interface DiscountEventPayload {
  discountId: string;
  code: string;
  /** The DiscountCodeScope: PLATFORM or VENDOR. */
  scope: string;
  vendorId?: string;
  /** The columns an update changed (names only, never values). */
  changedFields?: string[];
}

/** An order consumed a discount code. */
export interface DiscountUsedPayload {
  discountId: string;
  userId: string;
  orderId: string;
  /** Decimal string. */
  discountAmount: string;
}

/** An unpaid, cancelled or refunded order gave a discount code back. */
export interface DiscountUsageReleasedPayload {
  discountId: string;
  userId: string;
  orderId: string;
}

export interface VoucherClaimedPayload {
  discountId: string;
  userId: string;
  /** When the reservation lapses (ISO 8601). */
  expiresAt: string;
}

export interface VoucherReleasedPayload {
  discountId: string;
  userId: string;
  /** USER (the shopper gave it up) or ORDER_RELEASED (its order was cancelled, expired, failed or refunded). */
  reason: 'USER' | 'ORDER_RELEASED';
  orderId?: string;
}

export interface VoucherClaimExpiredPayload {
  discountId: string;
  userId: string;
  /** When the reservation lapsed (ISO 8601). */
  expiresAt: string;
}

export interface CartClearedPayload {
  cartId: string;
  userId: string;
  /** How many lines the shopper removed. */
  itemCount: number;
}

export interface CartReminderSentPayload {
  cartId: string;
  userId: string;
  /** What was queued: the email and the in-app notice. */
  channels: Array<'email' | 'notification'>;
}

export interface SecurityAccountLockedPayload {
  /** Not known where the lock is applied (it is keyed by the sign-in identifier); the consumer resolves the account by email. */
  userId?: string;
  email: string;
  /** USER, VENDOR or ADMIN when the identifier says which; absent when it does not. */
  role?: 'USER' | 'VENDOR' | 'ADMIN';
  /** When the lock ends (ISO 8601). */
  until: string;
}

export interface SecurityTokenReuseDetectedPayload {
  userId: string;
  role: string;
  /** The device session that was revoked, when the reuse was tied to one. */
  sessionId?: string;
  /** SESSION (one device) or ALL_SESSIONS (every device of the account). */
  scope: 'SESSION' | 'ALL_SESSIONS';
}

export interface StaffCreatedPayload {
  staffId: string;
  role: string;
  createdBy?: string;
}

export interface NotificationPreferencesChangedPayload {
  userId: string;
  role: string;
  category?: string;
  /** The preference fields the request set (names only). */
  changed?: string[];
}

export interface PushDeliveryFailedPayload {
  userId: string;
  subscriptionId: string;
  statusCode?: number;
  /** GONE (the push service says it is unregistered) or UNSAFE_ENDPOINT. The subscription was removed. */
  reason?: 'GONE' | 'UNSAFE_ENDPOINT';
}

export interface PlatformConfigChangedPayload {
  key: string;
  updatedBy?: string;
  /** The switches that changed (names only). */
  changed?: string[];
}

/**
 * A message used up its retries (or could never succeed) and went to the dead-letter queue. Carries
 * where and why, never the message body or anything about the people in it.
 */
export interface DlqMessageDeadLetteredPayload {
  queue: string;
  /** The routing key the message arrived with (after a retry this is the queue name). */
  routingKey: string;
  /** The event type read from the message envelope, when it was one. */
  eventType?: string;
  /** The broker message id (the outbox row id for domain events). */
  messageId?: string;
  /** How many retries it had before it was dead-lettered. */
  attempts: number;
  reason: 'permanent' | 'retries-exhausted';
  errorName: string;
  /** The error message, redacted and cut short (no emails, long numbers or tokens). */
  errorSummary: string;
}

/** An outbox row used up its publish attempts and was marked DEAD (replay with `npm run outbox -- replay`). */
export interface OutboxEventDeadPayload {
  outboxEventId: string;
  eventType: string;
  attempts: number;
  /** The last publish error, redacted and cut short. */
  lastError: string;
}

/** The periodic outbox health report found delayed, stuck or dead rows. Counts and a small sample of ids and types. */
export interface OutboxEventStalledPayload {
  /** Rows in the sample that are PENDING for more than two minutes. */
  pending: number;
  /** Rows in the sample stuck in PROCESSING. */
  stuck: number;
  /** Rows in the sample that are DEAD. */
  dead: number;
  oldestAgeSeconds: number;
  brokerAvailable: boolean;
  sample: Array<{
    outboxEventId: string;
    eventType: string;
    status: string;
    attempts: number;
  }>;
}

/** The cart recovery workflow decided a cart is abandoned and queued the reminder. Ids and counts only. */
export interface CartAbandonedPayload {
  cartId: string;
  userId: string;
  itemCount: number;
}

/**
 * A Temporal workflow ended in failure after its activity retries ran out. Names and ids only: the
 * reason is a short sanitized summary (no emails, long numbers or tokens), never a payload.
 */
export interface WorkflowFailedPayload {
  workflowType: string;
  workflowId: string;
  taskQueue: string;
  reason: string;
}
