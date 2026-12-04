import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { OrderEventNotificationsService } from '../services/order-event-notifications.service';

/**
 * Stage 3b removed the customer notice that OrderStatusService used to queue itself on shipped,
 * delivered and cancelled, and the order.cancelled that system expiry used to publish. The
 * consumers that react to the order events must send the same notices to the same people with the
 * same wording, link and dedupe keys, and order.paid must not repeat what payment.confirmed sends.
 */
describe('notice parity after order status changes stopped queueing notices themselves', () => {
  let runner: FakeTransactionRunner;
  let service: OrderEventNotificationsService;
  let prisma: any;

  /** Exactly what the removed `orderStatusNotification` queued, per status (order ord-1, customer u-1). */
  const inlineBefore = {
    shipped: {
      userId: 'u-1',
      role: 'USER',
      type: 'ORDER_SHIPPED',
      title: 'Order Shipped',
      message: 'Your order #ORD-1 has shipped.',
      priority: 'HIGH',
      link: '/order/ord-1',
      metadata: { orderId: 'ord-1' },
      dedupeKey: 'ORDER_SHIPPED:ord-1:USER:u-1',
    },
    delivered: {
      userId: 'u-1',
      role: 'USER',
      type: 'ORDER_DELIVERED',
      title: 'Order Delivered',
      message: 'Your order #ORD-1 has been delivered.',
      priority: 'HIGH',
      link: '/order/ord-1',
      metadata: { orderId: 'ord-1' },
      dedupeKey: 'ORDER_DELIVERED:ord-1:USER:u-1',
    },
    cancelled: {
      userId: 'u-1',
      role: 'USER',
      type: 'ORDER_CANCELLED',
      title: 'Order Cancelled',
      message: 'Your order #ORD-1 has been cancelled.',
      priority: 'HIGH',
      link: '/order/ord-1',
      metadata: { orderId: 'ord-1' },
      dedupeKey: 'ORDER_CANCELLED:ord-1:USER:u-1',
    },
  };

  const customer = {
    userId: 'u-1',
    userEmail: 'ada@example.com',
    userFirstName: 'Ada',
  };
  const base = { orderId: 'ord-1', orderNumber: 'ORD-1', ...customer };
  const items = [
    { productName: 'Shoe', quantity: 1, unitPrice: 50, totalPrice: 50 },
  ];
  const processing = {
    ...base,
    totalAmount: 100,
    finalAmount: 100,
    currency: 'NGN',
    vendorIds: ['v-1', 'v-2'],
    items,
    shippingAddress: '1 Lagos Road',
  };

  const notices = () =>
    runner.emitted
      .filter((e) => e.eventType === 'notification.dispatch')
      .map((e) => e.payload);
  const emails = () =>
    runner.emitted
      .filter((e) => e.eventType === 'email.dispatch')
      .map((e) => e.payload);
  const customerNotices = () => notices().filter((n) => n.role === 'USER');

  beforeEach(() => {
    runner = new FakeTransactionRunner({});
    const orderRow = {
      shippingAddress: '1 Lagos Road',
      orderItems: [
        {
          quantity: 1,
          unitPrice: 50,
          totalPrice: 50,
          product: { name: 'Shoe' },
          variant: null,
        },
      ],
    };
    const vendorItem = (vendorId: string) => ({
      vendorId,
      quantity: 1,
      unitPrice: 50,
      totalPrice: 50,
      product: { name: 'Shoe' },
      variant: null,
      vendor: { id: vendorId, email: `${vendorId}@x.com`, storeName: vendorId },
    });
    prisma = {
      order: { findUnique: jest.fn().mockResolvedValue(orderRow) },
      payment: {
        findFirst: jest.fn().mockResolvedValue({ currency: 'NGN' }),
      },
      orderItem: {
        findMany: jest
          .fn()
          .mockResolvedValue([vendorItem('v-1'), vendorItem('v-2')]),
      },
      admin: {
        findMany: jest.fn().mockResolvedValue([{ id: 'a-1' }, { id: 'a-2' }]),
      },
    };
    const templates = new Proxy(
      {},
      { get: () => jest.fn().mockReturnValue('<html></html>') },
    );
    service = new OrderEventNotificationsService(
      { sendEmail: jest.fn() } as never,
      templates as never,
      prisma as never,
      runner as never,
      { create: jest.fn() } as never,
      { canSend: jest.fn().mockResolvedValue(true) } as never,
    );
    for (const level of ['log', 'warn', 'error', 'debug'] as const) {
      jest
        .spyOn((service as any).logger, level)
        .mockImplementation(() => undefined);
    }
  });

  it('order.shipped: the customer gets the same inbox notice as the inline one did, plus the email', async () => {
    await service.handleOrderShipped({ ...base, vendorEmails: [], items });

    expect(customerNotices()).toEqual([inlineBefore.shipped]);
    expect(emails()).toEqual([
      expect.objectContaining({
        to: 'ada@example.com',
        type: 'order_shipped',
        userId: 'u-1',
      }),
    ]);
  });

  it('order.delivered: same inbox notice as before, plus the email', async () => {
    await service.handleOrderDelivered({ ...base, items });

    expect(customerNotices()).toEqual([inlineBefore.delivered]);
    expect(emails()).toEqual([
      expect.objectContaining({ type: 'order_delivered' }),
    ]);
  });

  it('order.cancelled: same inbox notice as before, plus the email', async () => {
    await service.handleOrderCancelled({
      ...base,
      refundProcessed: false,
      items,
    });

    expect(customerNotices()).toEqual([inlineBefore.cancelled]);
    expect(emails()).toEqual([
      expect.objectContaining({ type: 'order_cancelled' }),
    ]);
  });

  it('order.expired: the customer gets exactly the cancellation notice and email an expired order produced before (it used to arrive as order.cancelled)', async () => {
    await service.handleOrderExpired({
      ...base,
      reason: 'Payment window expired (Temporal timer)',
      items,
    });
    const afterNotices = customerNotices();
    const afterEmails = emails();

    runner.emitted.length = 0;
    await service.handleOrderCancelled({
      ...base,
      reason: undefined,
      refundProcessed: false,
      items,
    });

    expect(afterNotices).toEqual([inlineBefore.cancelled]);
    expect(afterNotices).toEqual(customerNotices());
    expect(afterEmails).toEqual(emails());
  });

  it('order.paid: sends everything the settlement-time order.processing sent (customer, each vendor, each admin), with the same keys', async () => {
    await service.handleOrderPaid({ ...processing, paymentId: 'pay-1' });
    const afterNotices = notices();
    const afterEmails = emails();

    runner.emitted.length = 0;
    await service.handleOrderProcessing(processing);

    expect(afterNotices).toEqual(notices());
    expect(afterEmails).toEqual(emails());
    expect(
      afterNotices.map((n) => [n.userId, n.role, n.type, n.dedupeKey]),
    ).toEqual([
      ['u-1', 'USER', 'ORDER_CONFIRMED', 'ORDER_CONFIRMED:ord-1:USER:u-1'],
      ['v-1', 'VENDOR', 'ORDER_CONFIRMED', 'ORDER_CONFIRMED:ord-1:VENDOR:v-1'],
      ['v-2', 'VENDOR', 'ORDER_CONFIRMED', 'ORDER_CONFIRMED:ord-1:VENDOR:v-2'],
      ['a-1', 'ADMIN', 'ORDER_PLACED', 'ORDER_PLACED:ord-1:ADMIN:a-1'],
      ['a-2', 'ADMIN', 'ORDER_PLACED', 'ORDER_PLACED:ord-1:ADMIN:a-2'],
    ]);
  });

  it('order.paid does not duplicate what payment.confirmed notifies: no dedupe key is shared', async () => {
    await service.handleOrderPaid({ ...processing, paymentId: 'pay-1' });
    const paidKeys = notices().map((n) => n.dedupeKey as string);

    runner.emitted.length = 0;
    await service.handlePaymentConfirmed({
      paymentId: 'pay-1',
      orderId: 'ord-1',
      orderNumber: 'ORD-1',
      userId: 'u-1',
      userEmail: 'ada@example.com',
      userFirstName: 'Ada',
      amount: 100,
      currency: 'NGN',
      paymentReference: 'REF-1',
    });
    const confirmedKeys = notices().map((n) => n.dedupeKey as string);

    expect(confirmedKeys.length).toBeGreaterThan(0);
    expect(paidKeys.filter((key) => confirmedKeys.includes(key))).toEqual([]);
    expect(
      confirmedKeys.every((key) => key.startsWith('PAYMENT_RECEIVED:')),
    ).toBe(true);
  });

  it.each([
    [
      'order.paid',
      (s: OrderEventNotificationsService) =>
        s.handleOrderPaid({
          ...processing,
          userId: null,
          userEmail: null,
          userFirstName: null,
          paymentId: 'pay-1',
        }),
    ],
    [
      'order.shipped',
      (s: OrderEventNotificationsService) =>
        s.handleOrderShipped({
          ...base,
          userId: null,
          userEmail: null,
          userFirstName: null,
          vendorEmails: [],
          items,
        }),
    ],
    [
      'order.delivered',
      (s: OrderEventNotificationsService) =>
        s.handleOrderDelivered({
          ...base,
          userId: null,
          userEmail: null,
          userFirstName: null,
          items,
        }),
    ],
    [
      'order.cancelled',
      (s: OrderEventNotificationsService) =>
        s.handleOrderCancelled({
          ...base,
          userId: null,
          userEmail: null,
          userFirstName: null,
          refundProcessed: false,
          items,
        }),
    ],
    [
      'order.expired',
      (s: OrderEventNotificationsService) =>
        s.handleOrderExpired({
          ...base,
          userId: null,
          userEmail: null,
          userFirstName: null,
          reason: 'x',
          items,
        }),
    ],
  ])(
    '%s for an order whose customer account is gone sends nothing (it published no event at all before)',
    async (_t, run) => {
      await run(service);

      expect(runner.emitted).toEqual([]);
    },
  );
});
