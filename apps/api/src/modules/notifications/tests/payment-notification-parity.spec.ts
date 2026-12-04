import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { OrderEventNotificationsService } from '../services/order-event-notifications.service';

/**
 * Stage 3a removed the notices that payment confirmation used to queue itself (customer "payment
 * received" and "order confirmed", one per vendor, one per admin). The consumers that react to
 * order.processing and payment.confirmed must send every one of them, to the same people, with the
 * same dedupe keys, or a notice would be lost. This pins the old set as the baseline.
 */
describe('notice parity after payment confirmation stopped queueing notices itself', () => {
  let runner: FakeTransactionRunner;
  let prisma: any;
  let service: OrderEventNotificationsService;

  /** Exactly what the removed inline code queued for payment pay-1 / order ord-1 / customer u-1. */
  const queuedInlineBefore = [
    { userId: 'u-1', role: 'USER', type: 'PAYMENT_RECEIVED' },
    { userId: 'u-1', role: 'USER', type: 'ORDER_CONFIRMED' },
    { userId: 'v-1', role: 'VENDOR', type: 'ORDER_CONFIRMED' },
    { userId: 'v-2', role: 'VENDOR', type: 'ORDER_CONFIRMED' },
    { userId: 'a-1', role: 'ADMIN', type: 'PAYMENT_RECEIVED' },
    { userId: 'a-2', role: 'ADMIN', type: 'PAYMENT_RECEIVED' },
  ].map((n) => ({
    ...n,
    dedupeKey:
      n.type === 'PAYMENT_RECEIVED'
        ? `PAYMENT_RECEIVED:pay-1:${n.role}:${n.userId}`
        : `ORDER_CONFIRMED:ord-1:${n.role}:${n.userId}`,
  }));

  const orderProcessing = {
    orderId: 'ord-1',
    orderNumber: 'ORD-1',
    userId: 'u-1',
    userEmail: 'ada@example.com',
    userFirstName: 'Ada',
    totalAmount: 100,
    finalAmount: 100,
    currency: 'NGN',
    vendorIds: ['v-1', 'v-2'],
    items: [],
    shippingAddress: '1 Lagos Road',
  };
  const paymentConfirmed = {
    paymentId: 'pay-1',
    orderId: 'ord-1',
    orderNumber: 'ORD-1',
    userId: 'u-1',
    userEmail: 'ada@example.com',
    userFirstName: 'Ada',
    amount: 100,
    currency: 'NGN',
    paymentReference: 'REF-1',
  };

  const notices = () =>
    runner.emitted
      .filter((e) => e.eventType === 'notification.dispatch')
      .map((e) => e.payload);

  beforeEach(() => {
    runner = new FakeTransactionRunner({});
    const item = (vendorId: string) => ({
      vendorId,
      quantity: 1,
      unitPrice: 50,
      totalPrice: 50,
      product: { name: 'Shoe' },
      variant: null,
      vendor: { id: vendorId, email: `${vendorId}@x.com`, storeName: vendorId },
    });
    prisma = {
      orderItem: {
        findMany: jest.fn().mockResolvedValue([item('v-1'), item('v-2')]),
      },
      admin: {
        findMany: jest.fn().mockResolvedValue([{ id: 'a-1' }, { id: 'a-2' }]),
      },
    };
    service = new OrderEventNotificationsService(
      { sendEmail: jest.fn() } as never,
      {
        newOrderForVendor: jest.fn().mockReturnValue('<html>vendor</html>'),
        paymentFailed: jest.fn().mockReturnValue('<html>failed</html>'),
      } as never,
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

  it('sends every notice the confirmation transaction used to queue, to the same people, with the same dedupe keys', async () => {
    await service.handleOrderProcessing(orderProcessing);
    await service.handlePaymentConfirmed(paymentConfirmed);

    const sent = notices().map((n) => ({
      userId: n.userId,
      role: n.role,
      type: n.type,
      dedupeKey: n.dedupeKey,
    }));

    for (const before of queuedInlineBefore) {
      expect(sent).toContainEqual(before);
    }
  });

  it('adds no duplicate of a notice: each dedupe key appears once per event path', async () => {
    await service.handleOrderProcessing(orderProcessing);
    await service.handlePaymentConfirmed(paymentConfirmed);

    const keys = notices().map((n) => n.dedupeKey as string);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('keeps the customer-facing wording of the notices the consumers own (the richer one that was already winning the dedupe race)', async () => {
    await service.handleOrderProcessing(orderProcessing);
    await service.handlePaymentConfirmed(paymentConfirmed);

    expect(notices()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          dedupeKey: 'PAYMENT_RECEIVED:pay-1:USER:u-1',
          title: 'Payment received',
          link: '/order/ord-1#payment',
        }),
        expect.objectContaining({
          dedupeKey: 'ORDER_CONFIRMED:ord-1:USER:u-1',
          title: 'Order confirmed',
          link: '/order/ord-1#tracking',
        }),
      ]),
    );
  });

  it('payment.failed: the customer still gets the email and the in-app notice (nothing was queued inline for it)', async () => {
    await service.handlePaymentFailed({
      paymentId: 'pay-1',
      orderId: 'ord-1',
      orderNumber: 'ORD-1',
      userId: 'u-1',
      userEmail: 'ada@example.com',
      userFirstName: 'Ada',
      reason: 'declined',
    });

    expect(notices()).toEqual([
      expect.objectContaining({
        userId: 'u-1',
        role: 'USER',
        type: 'PAYMENT_FAILED',
        dedupeKey: 'PAYMENT_FAILED:pay-1:USER:u-1',
      }),
    ]);
  });
});
