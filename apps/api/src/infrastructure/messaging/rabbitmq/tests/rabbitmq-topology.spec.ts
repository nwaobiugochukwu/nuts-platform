import * as amqp from 'amqplib';
import {
  QUEUE_BINDINGS,
  RABBITMQ_EXCHANGES,
  RABBITMQ_QUEUES,
  RABBITMQ_ROUTING_KEYS,
} from '../rabbitmq.constants';
import { RabbitMQService } from '../rabbitmq.service';
import { DomainEvents } from '../../events/domain-events.constants';

jest.mock('amqplib');

describe('RabbitMQ topology', () => {
  const channel = {
    on: jest.fn(),
    assertExchange: jest.fn().mockResolvedValue(undefined),
    assertQueue: jest.fn().mockResolvedValue(undefined),
    bindQueue: jest.fn().mockResolvedValue(undefined),
    unbindQueue: jest.fn().mockResolvedValue(undefined),
    prefetch: jest.fn().mockResolvedValue(undefined),
    consume: jest.fn().mockResolvedValue({ consumerTag: 't' }),
    cancel: jest.fn().mockResolvedValue(undefined),
    close: jest.fn().mockResolvedValue(undefined),
  };
  const connection = {
    on: jest.fn(),
    createConfirmChannel: jest.fn().mockResolvedValue(channel),
    close: jest.fn().mockResolvedValue(undefined),
  };

  const connect = async () => {
    (amqp.connect as jest.Mock).mockResolvedValue(connection);
    const service = new RabbitMQService({
      get: (key: string, fallback?: string) =>
        key === 'RABBITMQ_ENABLED' ? 'true' : fallback,
    } as never);
    jest
      .spyOn((service as any).logger, 'log')
      .mockImplementation(() => undefined);
    await service.onModuleInit();
    return service;
  };

  beforeEach(() => jest.clearAllMocks());

  it('binds every work queue to exactly its declared keys and to the events exchange', async () => {
    const service = await connect();

    const bound = channel.bindQueue.mock.calls.map(
      ([queue, exchange, key]) => `${queue}|${exchange}|${key}`,
    );
    const expected = Object.entries(QUEUE_BINDINGS).flatMap(([queue, keys]) =>
      keys.map((key) => `${queue}|${RABBITMQ_EXCHANGES.TOPIC}|${key}`),
    );
    for (const binding of expected) expect(bound).toContain(binding);
    // the other bindings are the dead-letter queue and the three shared retry queues
    expect(bound).toHaveLength(expected.length + 1 + 3);
    await service.onModuleDestroy();
  });

  it('declares three shared retry queues, each fed by its own fanout exchange, and one per consumer no more', async () => {
    const service = await connect();

    const declared = channel.assertQueue.mock.calls.map(([name]) => name);
    for (const label of ['10s', '1m', '10m']) {
      expect(declared).toContain(`q.nuts.retry.${label}`);
      expect(channel.assertExchange).toHaveBeenCalledWith(
        `nuts.retry.${label}`,
        'fanout',
        expect.anything(),
      );
      expect(channel.bindQueue).toHaveBeenCalledWith(
        `q.nuts.retry.${label}`,
        `nuts.retry.${label}`,
        '',
      );
    }
    expect(declared.filter((n: string) => n.includes('.retry.'))).toHaveLength(
      3,
    );
    await service.onModuleDestroy();
  });

  it('gives the shared queues a delay and no dead-letter routing key, so a message returns to the queue named by its routing key', async () => {
    const service = await connect();

    const args = (name: string) =>
      (
        channel.assertQueue.mock.calls.find(([n]) => n === name) as unknown as [
          string,
          { arguments: Record<string, unknown> },
        ]
      )[1].arguments;
    expect(args('q.nuts.retry.1m')).toEqual({
      'x-message-ttl': 60_000,
      'x-dead-letter-exchange': '',
    });
    await service.onModuleDestroy();
  });
});

describe('queue bindings as a design rule', () => {
  const allKeys = Object.values(QUEUE_BINDINGS).flat();

  it('uses no wildcard, so a new domain event can never reach a consumer that cannot read it', () => {
    expect(allKeys.filter((key) => /[*#]/.test(key))).toEqual([]);
  });

  it('gives every work queue a binding, and shares a key between queues only for domain events', () => {
    for (const queue of Object.values(RABBITMQ_QUEUES)) {
      if (queue === RABBITMQ_QUEUES.DLQ) continue;
      expect(QUEUE_BINDINGS[queue].length).toBeGreaterThan(0);
    }
    // A domain event may fan out to several consumers, each on its own queue. A command or a
    // queue-name key belongs to exactly one queue.
    const events = new Set<string>(Object.values(DomainEvents));
    const repeated = allKeys.filter(
      (key, index) => allKeys.indexOf(key) !== index && !events.has(key),
    );
    expect(repeated).toEqual([]);
  });

  it('delivers each domain event to exactly the consumers that react to it (fan-out is explicit)', () => {
    const events = new Set<string>(Object.values(DomainEvents));
    const consumers = new Map<string, string[]>();
    for (const [queue, keys] of Object.entries(QUEUE_BINDINGS)) {
      for (const key of keys) {
        if (events.has(key)) {
          consumers.set(key, [...(consumers.get(key) ?? []), queue].sort());
        }
      }
    }

    const Q = RABBITMQ_QUEUES;
    expect(Object.fromEntries(consumers)).toEqual({
      [DomainEvents.VENDOR_FOLLOWED]: [Q.VENDOR_EVENTS],
      [DomainEvents.VENDOR_UNFOLLOWED]: [Q.VENDOR_EVENTS],
      [DomainEvents.PAYMENT_WEBHOOK_RECEIVED]: [Q.PAYMENT_WEBHOOKS],
      [DomainEvents.USER_REGISTERED]: [Q.USER_EMAILS],
      [DomainEvents.USER_PASSWORD_CHANGED]: [Q.USER_EMAILS],
      [DomainEvents.USER_LOGIN_FROM_NEW_DEVICE]: [Q.USER_EMAILS],
      [DomainEvents.ORDER_PAID]: [
        Q.CACHE_INVALIDATION,
        Q.FULFILLMENT_DELIVERY,
        Q.ORDER_EVENTS,
        Q.WALLET_LEDGER,
        Q.WF_ORDER_PAYMENT,
      ].sort(),
      [DomainEvents.ORDER_PROCESSING]: [Q.ORDER_EVENTS],
      [DomainEvents.ORDER_SHIPPED]: [Q.ORDER_EVENTS],
      [DomainEvents.ORDER_DELIVERED]: [
        Q.ORDER_EVENTS,
        Q.REFERRAL_REWARDS,
        Q.WALLET_LEDGER,
      ].sort(),
      [DomainEvents.ORDER_CANCELLED]: [
        Q.ORDER_EVENTS,
        Q.STOCK_RELEASE,
        Q.VOUCHER_RELEASE,
      ].sort(),
      [DomainEvents.ORDER_EXPIRED]: [
        Q.ORDER_EVENTS,
        Q.STOCK_RELEASE,
        Q.VOUCHER_RELEASE,
      ].sort(),
      [DomainEvents.ORDER_REFUNDED]: [
        Q.STOCK_RELEASE,
        Q.VOUCHER_RELEASE,
      ].sort(),
      [DomainEvents.PAYMENT_CONFIRMED]: [
        Q.ORDER_CONFIRMATION_EMAILS,
        Q.ORDER_EVENTS,
        Q.WF_PAYMENT_VERIFICATION,
      ].sort(),
      [DomainEvents.PAYMENT_FAILED]: [
        Q.ORDER_EVENTS,
        Q.VOUCHER_RELEASE,
        Q.WF_PAYMENT_VERIFICATION,
      ].sort(),
      [DomainEvents.PAYMENT_INITIATED]: [Q.WF_PAYMENT_VERIFICATION],
      [DomainEvents.SHOPPER_PRODUCT_VIEWED]: [Q.ANALYTICS],
      [DomainEvents.SHOPPER_SEARCHED]: [Q.ANALYTICS],
      [DomainEvents.SHOPPER_STORE_VIEWED]: [Q.ANALYTICS],
      [DomainEvents.SHOPPER_CART_ITEM_ADDED]: [
        Q.ANALYTICS,
        Q.WF_CART_RECOVERY,
      ].sort(),
      [DomainEvents.SHOPPER_CART_ITEM_REMOVED]: [
        Q.ANALYTICS,
        Q.WF_CART_RECOVERY,
      ].sort(),
      [DomainEvents.SHOPPER_WISHLIST_ITEM_ADDED]: [Q.ANALYTICS],
      [DomainEvents.SHOPPER_WISHLIST_ITEM_REMOVED]: [Q.ANALYTICS],
      [DomainEvents.SHOPPER_SHELF_ITEM_SEEN]: [Q.ANALYTICS],
      [DomainEvents.SHOPPER_SHELF_ITEM_CLICKED]: [Q.ANALYTICS],
      [DomainEvents.SHOPPER_SHELF_ITEM_DISMISSED]: [Q.ANALYTICS],
      [DomainEvents.SHOPPER_CATEGORY_VIEWED]: [Q.ANALYTICS],
      [DomainEvents.REVIEW_CREATED]: [Q.REVIEW_AGGREGATES],
      [DomainEvents.REVIEW_UPDATED]: [Q.REVIEW_AGGREGATES],
      [DomainEvents.REVIEW_DELETED]: [Q.REVIEW_AGGREGATES],
      [DomainEvents.REFERRAL_REWARD_CREDITED]: [Q.ORDER_EVENTS],
      [DomainEvents.PRODUCT_LOW_STOCK_DETECTED]: [Q.PRODUCT_ALERTS],
      [DomainEvents.STOCK_RESERVED]: [Q.PRODUCT_ALERTS],
      [DomainEvents.PRODUCT_PRICE_CHANGED]: [
        Q.CACHE_INVALIDATION,
        Q.WISHLIST_ALERTS,
      ].sort(),
      [DomainEvents.PRODUCT_RESTOCKED]: [Q.WISHLIST_ALERTS],
      [DomainEvents.PAYMENT_REFUNDED]: [
        Q.REFUND_EVENTS,
        Q.WALLET_LEDGER,
      ].sort(),
      [DomainEvents.PAYMENT_REFUND_REQUESTED]: [Q.WF_REFUND],
      [DomainEvents.CART_CLEARED]: [Q.WF_CART_RECOVERY],
      [DomainEvents.ANNOUNCEMENT_SCHEDULED]: [Q.WF_ANNOUNCEMENT],
      [DomainEvents.ANNOUNCEMENT_RESCHEDULED]: [Q.WF_ANNOUNCEMENT],
      [DomainEvents.ANNOUNCEMENT_ARCHIVED]: [Q.WF_ANNOUNCEMENT],
      [DomainEvents.WALLET_CREDITED]: [Q.WALLET_EVENTS],
      [DomainEvents.WALLET_DEBITED]: [Q.WALLET_EVENTS],
      [DomainEvents.VENDOR_EARNINGS_AVAILABLE]: [Q.WALLET_EVENTS],
      [DomainEvents.PAYMENT_REFUND_FAILED]: [Q.REFUND_EVENTS],
      [DomainEvents.PAYMENT_RECONCILIATION_NEEDED]: [Q.REFUND_EVENTS],
      [DomainEvents.USER_DEACTIVATED]: [
        Q.USER_LIFECYCLE,
        Q.WF_ACCOUNT_DELETION,
      ].sort(),
      [DomainEvents.USER_SUSPENDED]: [Q.USER_LIFECYCLE],
      [DomainEvents.USER_REACTIVATED]: [
        Q.USER_LIFECYCLE,
        Q.WF_ACCOUNT_DELETION,
      ].sort(),
      [DomainEvents.USER_DELETION_REQUESTED]: [Q.USER_LIFECYCLE],
      [DomainEvents.USER_ANONYMISED]: [Q.USER_LIFECYCLE],
      [DomainEvents.ANNOUNCEMENT_PUBLISHED]: [Q.ANNOUNCEMENT_FANOUT],
      [DomainEvents.SECURITY_ACCOUNT_LOCKED]: [Q.SECURITY_ALERTS],
      [DomainEvents.SECURITY_TOKEN_REUSE_DETECTED]: [Q.SECURITY_ALERTS],
      [DomainEvents.DLQ_MESSAGE_DEAD_LETTERED]: [Q.OPS_ALERTS],
      [DomainEvents.OUTBOX_EVENT_DEAD]: [Q.OPS_ALERTS],
      [DomainEvents.OUTBOX_EVENT_STALLED]: [Q.OPS_ALERTS],
      [DomainEvents.PAYMENT_WEBHOOK_FAILED]: [Q.OPS_ALERTS],
      [DomainEvents.ANNOUNCEMENT_FAILED]: [Q.OPS_ALERTS],
      [DomainEvents.WORKFLOW_FAILED]: [Q.OPS_ALERTS],
      [DomainEvents.VENDOR_REGISTERED]: [Q.VENDOR_LIFECYCLE],
      [DomainEvents.VENDOR_APPROVED]: [
        Q.CACHE_INVALIDATION,
        Q.VENDOR_LIFECYCLE,
      ].sort(),
      [DomainEvents.VENDOR_REJECTED]: [Q.VENDOR_LIFECYCLE],
      [DomainEvents.PRODUCT_CREATED]: [Q.CACHE_INVALIDATION],
      [DomainEvents.PRODUCT_UPDATED]: [Q.CACHE_INVALIDATION],
      [DomainEvents.PRODUCT_PUBLISHED]: [Q.CACHE_INVALIDATION],
      [DomainEvents.PRODUCT_UNPUBLISHED]: [Q.CACHE_INVALIDATION],
      [DomainEvents.PRODUCT_DELETED]: [Q.CACHE_INVALIDATION],
      [DomainEvents.PRODUCT_VARIANT_ADDED]: [Q.CACHE_INVALIDATION],
      [DomainEvents.PRODUCT_VARIANT_CHANGED]: [Q.CACHE_INVALIDATION],
      [DomainEvents.PRODUCT_VARIANT_REMOVED]: [Q.CACHE_INVALIDATION],
      [DomainEvents.STOCK_ADJUSTED]: [Q.CACHE_INVALIDATION],
      [DomainEvents.STOCK_RELEASED]: [Q.CACHE_INVALIDATION],
      [DomainEvents.IMAGE_DELETED]: [Q.CACHE_INVALIDATION],
      [DomainEvents.CATEGORY_CREATED]: [Q.CACHE_INVALIDATION],
      [DomainEvents.CATEGORY_CHANGED]: [Q.CACHE_INVALIDATION],
      [DomainEvents.CATEGORY_DELETED]: [Q.CACHE_INVALIDATION],
      [DomainEvents.VENDOR_PROFILE_UPDATED]: [Q.CACHE_INVALIDATION],
      [DomainEvents.VENDOR_DELETED]: [Q.CACHE_INVALIDATION],
      [DomainEvents.DISCOUNT_CREATED]: [Q.CACHE_INVALIDATION],
      [DomainEvents.DISCOUNT_UPDATED]: [Q.CACHE_INVALIDATION],
      [DomainEvents.DISCOUNT_ACTIVATED]: [Q.CACHE_INVALIDATION],
      [DomainEvents.DISCOUNT_DEACTIVATED]: [Q.CACHE_INVALIDATION],
      [DomainEvents.DISCOUNT_DELETED]: [Q.CACHE_INVALIDATION],
      [DomainEvents.ORDER_PLACED]: [
        Q.CACHE_INVALIDATION,
        Q.WF_CART_RECOVERY,
        Q.WF_ORDER_PAYMENT,
      ].sort(),
      [DomainEvents.VENDOR_VERIFIED]: [
        Q.CACHE_INVALIDATION,
        Q.VENDOR_LIFECYCLE,
      ].sort(),
      [DomainEvents.VENDOR_DEACTIVATED]: [
        Q.CACHE_INVALIDATION,
        Q.VENDOR_LIFECYCLE,
      ].sort(),
      [DomainEvents.VENDOR_REACTIVATED]: [
        Q.CACHE_INVALIDATION,
        Q.VENDOR_LIFECYCLE,
      ].sort(),
    });
  });
});
