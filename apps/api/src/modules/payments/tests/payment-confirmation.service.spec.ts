import { OrderStatus, PaymentStatus, Prisma } from '@prisma/client';
import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { PaymentConfirmationService } from '../services/payment-confirmation.service';

const D = (n: number) => new Prisma.Decimal(n);

describe('PaymentConfirmationService', () => {
  let prisma: any;
  let runner: FakeTransactionRunner;
  let paystack: { verifyTransaction: jest.Mock };
  let service: PaymentConfirmationService;

  const pending = (over: object = {}) => ({
    id: 'pay-1',
    orderId: 'ord-1',
    userId: 'u-1',
    amount: D(100),
    currency: 'NGN',
    status: PaymentStatus.PENDING,
    transactionReference: 'REF-1',
    ...over,
  });
  const paid = (over: object = {}) => ({
    status: true,
    data: {
      id: 55,
      status: 'success',
      amount: 10000,
      currency: 'NGN',
      ...over,
    },
  });
  const order = (over: object = {}) => ({
    id: 'ord-1',
    orderNumber: 'ORD-1',
    status: OrderStatus.PROCESSING,
    user: { id: 'u-1', email: 'b@x.com', firstName: 'A' },
    payment: { currency: 'NGN' },
    totalAmount: D(100),
    finalAmount: D(100),
    shippingAddress: '1 Lagos Road',
    orderItems: [
      {
        productId: 'p1',
        vendorId: 'v-1',
        quantity: 2,
        unitPrice: D(50),
        totalPrice: D(100),
        recommendationContext: null,
        product: { name: 'Shoe' },
        variant: null,
        vendor: { id: 'v-1', email: 'v1@x.com', storeName: 'One' },
      },
      {
        productId: 'p2',
        vendorId: 'v-2',
        quantity: 1,
        unitPrice: D(0),
        totalPrice: D(0),
        recommendationContext: null,
        product: { name: 'Gift' },
        variant: null,
        vendor: { id: 'v-2', email: 'v2@x.com', storeName: 'Two' },
      },
    ],
    ...over,
  });

  beforeEach(() => {
    prisma = {
      payment: {
        findUnique: jest.fn().mockResolvedValue(pending()),
        findFirst: jest.fn(),
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue(pending({ status: PaymentStatus.SUCCESS })),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      order: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn().mockResolvedValue(order()),
      },
      orderStatusHistory: { create: jest.fn() },
      recommendationEvent: { createMany: jest.fn() },
      discountCodeUsage: { findMany: jest.fn().mockResolvedValue([]) },
      admin: {
        findMany: jest.fn().mockResolvedValue([{ id: 'a-1' }, { id: 'a-2' }]),
      },
    };
    runner = new FakeTransactionRunner(prisma);
    paystack = { verifyTransaction: jest.fn().mockResolvedValue(paid()) };
    service = new PaymentConfirmationService(
      prisma,
      runner as never,
      paystack as never,
    );
    jest
      .spyOn((service as any).logger, 'error')
      .mockImplementation(() => undefined);
  });

  it('records the charge once: payment, order, history, notices, audit', async () => {
    const result = await service.confirm('REF-1');

    expect(result).toMatchObject({ id: 'pay-1' });
    expect(runner.runs).toEqual(['payment.confirm']);
    expect(prisma.payment.updateMany).toHaveBeenCalledWith({
      where: { id: 'pay-1', status: PaymentStatus.PENDING },
      data: {
        status: PaymentStatus.SUCCESS,
        transactionId: '55',
        paymentMethod: 'paystack',
      },
    });
    expect(prisma.orderStatusHistory.create).toHaveBeenCalledTimes(1);
    // Vendor earnings are credited by the wallet-ledger consumer, from order.paid: nothing here.
    expect(prisma.vendorWallet).toBeUndefined();
    expect(prisma.walletTransaction).toBeUndefined();
    expect(runner.audited).toEqual([
      expect.objectContaining({
        action: 'PAYMENT_CONFIRMED',
        entityId: 'pay-1',
        userId: 'u-1',
        payload: expect.objectContaining({ settlementRequiresReview: false }),
      }),
    ]);
  });

  it('sends no notices itself: the customer, vendor and admin notices come from the consumers that react to order.paid and payment.confirmed', async () => {
    await service.confirm('REF-1');

    expect(runner.emitted).toEqual([]);
    expect(prisma.admin.findMany).not.toHaveBeenCalled();
  });

  it('publishes order.paid (the settlement fact, not order.processing) and payment.confirmed through the transaction', async () => {
    prisma.payment.findUnique
      .mockResolvedValueOnce(pending())
      .mockResolvedValue({
        ...pending(),
        user: { id: 'u-1', email: 'b@x.com', firstName: 'A' },
        order: { orderNumber: 'ORD-1' },
      });

    await service.confirm('REF-1');

    expect(runner.published.map((p) => p.type)).toEqual([
      'order.paid',
      'payment.confirmed',
    ]);
    expect(runner.published[0]).toMatchObject({
      aggregate: { type: 'order', id: 'ord-1' },
      payload: {
        orderId: 'ord-1',
        orderNumber: 'ORD-1',
        paymentId: 'pay-1',
        userId: 'u-1',
        userEmail: 'b@x.com',
        userFirstName: 'A',
        totalAmount: 100,
        finalAmount: 100,
        currency: 'NGN',
        vendorIds: ['v-1', 'v-2'],
        shippingAddress: '1 Lagos Road',
        items: [
          expect.objectContaining({ productName: 'Shoe', quantity: 2 }),
          expect.objectContaining({ productName: 'Gift', quantity: 1 }),
        ],
      },
    });
  });

  it('still publishes order.paid when the customer account is gone (the notice consumers skip it)', async () => {
    prisma.order.findUnique.mockResolvedValue(order({ user: null }));

    await service.confirm('REF-1');

    expect(runner.published[0]).toMatchObject({
      type: 'order.paid',
      payload: expect.objectContaining({
        orderId: 'ord-1',
        userId: null,
        userEmail: null,
      }),
    });
  });

  it('publishes nothing when the settlement rolls back', async () => {
    runner.discardOnRollback = true;
    prisma.orderStatusHistory.create.mockRejectedValue(
      new Error('ledger down'),
    );

    await expect(service.confirm('REF-1')).rejects.toThrow('ledger down');

    expect(runner.published).toEqual([]);
  });

  it('publishes no order.paid when the order was not pending (it did not move to PROCESSING)', async () => {
    prisma.order.updateMany.mockResolvedValue({ count: 0 });

    await service.confirm('REF-1');

    expect(runner.published.map((p) => p.type)).not.toContain('order.paid');
  });

  it('publishes order.paid with the shopper id (the cache-invalidation consumer clears the cart from it)', async () => {
    await service.confirm('REF-1');

    expect(runner.published).toContainEqual(
      expect.objectContaining({
        type: 'order.paid',
        payload: expect.objectContaining({ userId: 'u-1' }),
      }),
    );
  });

  it('a delivery that loses the race changes nothing and returns the current payment', async () => {
    prisma.payment.updateMany.mockResolvedValue({ count: 0 });
    prisma.payment.findUniqueOrThrow.mockResolvedValue(
      pending({ status: PaymentStatus.SUCCESS }),
    );

    await service.confirm('REF-1');

    expect(prisma.order.updateMany).not.toHaveBeenCalled();
    expect(runner.emitted).toHaveLength(0);
    expect(runner.audited).toHaveLength(0);
  });

  it('flags a charge that arrived after the payment had already gone terminal, for review', async () => {
    prisma.payment.updateMany.mockResolvedValue({ count: 0 });
    prisma.payment.findUniqueOrThrow.mockResolvedValue(
      pending({ status: PaymentStatus.FAILED }),
    );

    await service.confirm('REF-1');

    expect(runner.audited[0]).toMatchObject({
      action: 'PAYMENT_CAPTURED_AFTER_PAYMENT_TERMINAL',
      payload: expect.objectContaining({ settlementRequiresReview: true }),
    });
  });

  it('when the order was no longer pending, credits nobody, sends nothing and flags it for review', async () => {
    prisma.order.updateMany.mockResolvedValue({ count: 0 });

    await service.confirm('REF-1');

    expect(runner.emitted).toHaveLength(0);
    expect(runner.published).toHaveLength(0);
    expect(runner.audited[0]).toMatchObject({
      action: 'PAYMENT_CAPTURED_ORDER_NOT_PENDING',
      payload: expect.objectContaining({ settlementRequiresReview: true }),
    });
  });

  it.each([
    ['the amount is wrong', paid({ amount: 5 })],
    ['the currency is wrong', paid({ currency: 'USD' })],
  ])(
    'refuses a charge when %s, and marks the payment failed',
    async (_l, v) => {
      paystack.verifyTransaction.mockResolvedValue(v);

      await expect(service.confirm('REF-1')).resolves.toBeNull();

      expect(prisma.payment.updateMany).toHaveBeenCalledWith({
        where: { id: 'pay-1', status: PaymentStatus.PENDING },
        data: { status: PaymentStatus.FAILED },
      });
      expect(runner.runs).toContain('payment.mark-failed');
    },
  );

  describe('a charge that fails verification announces payment.failed', () => {
    const withCustomer = () =>
      prisma.payment.findUnique
        .mockResolvedValueOnce(pending())
        .mockResolvedValue({
          ...pending(),
          user: { id: 'u-1', email: 'b@x.com', firstName: 'A' },
          order: { orderNumber: 'ORD-1' },
        });

    it('when Paystack says the charge failed', async () => {
      withCustomer();
      paystack.verifyTransaction.mockResolvedValue({
        status: true,
        data: { status: 'failed' },
      });

      await service.confirm('REF-1');

      expect(runner.published).toHaveLength(1);
      expect(runner.published[0]).toMatchObject({
        type: 'payment.failed',
        aggregate: { type: 'payment', id: 'pay-1' },
        payload: {
          paymentId: 'pay-1',
          orderId: 'ord-1',
          orderNumber: 'ORD-1',
          userId: 'u-1',
          userEmail: 'b@x.com',
          reason: 'The payment provider reported the charge as failed.',
        },
      });
    });

    it('when the amount does not match, with a reason that does not reveal the amounts', async () => {
      withCustomer();
      paystack.verifyTransaction.mockResolvedValue(paid({ amount: 5 }));

      await service.confirm('REF-1');

      expect(runner.published).toHaveLength(1);
      expect(runner.published[0].payload).toMatchObject({
        reason: 'The payment could not be verified.',
      });
    });

    it('only once when the payment was already moved by another delivery', async () => {
      withCustomer();
      prisma.payment.updateMany.mockResolvedValue({ count: 0 });
      paystack.verifyTransaction.mockResolvedValue({
        status: true,
        data: { status: 'failed' },
      });

      await service.confirm('REF-1');

      expect(runner.published).toHaveLength(0);
    });

    it('and a rollback publishes nothing', async () => {
      runner.discardOnRollback = true;
      prisma.payment.findUnique
        .mockResolvedValueOnce(pending())
        .mockRejectedValue(new Error('database went away'));
      paystack.verifyTransaction.mockResolvedValue({
        status: true,
        data: { status: 'failed' },
      });

      await expect(service.confirm('REF-1')).rejects.toThrow(
        'database went away',
      );

      expect(runner.published).toHaveLength(0);
    });
  });

  it('marks the payment failed when Paystack says the charge failed', async () => {
    paystack.verifyTransaction.mockResolvedValue({
      status: true,
      data: { status: 'failed' },
    });

    await expect(service.confirm('REF-1')).resolves.toBeNull();

    expect(prisma.payment.updateMany).toHaveBeenCalledWith({
      where: { id: 'pay-1', status: PaymentStatus.PENDING },
      data: { status: PaymentStatus.FAILED },
    });
  });

  it('leaves it pending (null) when Paystack cannot say yet and there is no signed webhook', async () => {
    paystack.verifyTransaction.mockResolvedValue({ status: false });

    await expect(service.confirm('REF-1')).resolves.toBeNull();

    expect(prisma.payment.updateMany).not.toHaveBeenCalled();
  });

  it('does not touch a payment that is already settled', async () => {
    for (const status of [
      PaymentStatus.SUCCESS,
      PaymentStatus.REFUNDED,
      PaymentStatus.REFUND_PENDING,
    ]) {
      prisma.payment.findUnique.mockResolvedValue(pending({ status }));
      await service.confirm('REF-1');
    }

    expect(paystack.verifyTransaction).not.toHaveBeenCalled();
    expect(runner.runs).toHaveLength(0);
  });

  it('knows nothing of an unknown reference', async () => {
    prisma.payment.findUnique.mockResolvedValue(null);

    await expect(service.confirm('nope')).resolves.toBeNull();
  });

  it('settles a zero-total order without asking Paystack, only when the stored amount is zero', async () => {
    prisma.payment.findUnique.mockResolvedValue(pending({ amount: D(0) }));
    await service.confirm('REF-1', undefined, undefined, true);
    expect(paystack.verifyTransaction).not.toHaveBeenCalled();
    expect(runner.runs).toEqual(['payment.confirm']);

    // The same flag on a payment that does have an amount is not trusted.
    prisma.payment.findUnique.mockResolvedValue(pending());
    await service.confirm('REF-1', undefined, undefined, true);
    expect(paystack.verifyTransaction).toHaveBeenCalledTimes(1);
  });

  describe('marking a payment failed', () => {
    const failing = () => {
      prisma.payment.findFirst.mockResolvedValue({ id: 'pay-1' });
      prisma.payment.findUnique.mockResolvedValue({
        ...pending(),
        user: { id: 'u-1', email: 'b@x.com', firstName: 'A' },
        order: { orderNumber: 'ORD-1' },
      });
    };

    it('publishes payment.failed in the transaction that moved it', async () => {
      failing();

      await service.markFailed('REF-1', 'declined');

      expect(runner.runs).toEqual(['payment.mark-failed']);
      expect(runner.published[0]).toMatchObject({
        type: 'payment.failed',
        aggregate: { type: 'payment', id: 'pay-1' },
        payload: expect.objectContaining({ reason: 'declined' }),
      });
    });

    it('publishes nothing when another delivery moved it first, or there is nothing pending', async () => {
      failing();
      prisma.payment.updateMany.mockResolvedValue({ count: 0 });
      await service.markFailed('REF-1');

      prisma.payment.findFirst.mockResolvedValue(null);
      await service.markFailed('REF-2');

      expect(runner.published).toHaveLength(0);
    });
  });

  describe('verification rounds for the payment-verification workflow', () => {
    let statusAfter: PaymentStatus;
    const withOrder = (orderStatus: OrderStatus) => {
      statusAfter = PaymentStatus.PENDING;
      prisma.payment.findUnique.mockImplementation((args: any) => {
        const found = ((): unknown => {
          if (args.include?.user) {
            return {
              ...pending(),
              user: { id: 'u-1', email: 'b@x.com', firstName: 'A' },
              order: { orderNumber: 'ORD-1' },
            };
          }
          if (args.include?.order) {
            return { ...pending(), order: { status: orderStatus } };
          }
          if (args.select?.status) return { status: statusAfter };
          return pending();
        })();
        return Promise.resolve(found);
      });
    };

    it('says settled without asking Paystack when the payment is no longer pending', async () => {
      prisma.payment.findUnique.mockResolvedValue(
        pending({ status: PaymentStatus.SUCCESS }),
      );

      await expect(service.verifyPendingForWorkflow('pay-1')).resolves.toBe(
        'settled',
      );
      expect(paystack.verifyTransaction).not.toHaveBeenCalled();
    });

    it('settles through the same path as the webhook when Paystack says paid (payment.confirmed is published there)', async () => {
      withOrder(OrderStatus.PENDING);
      prisma.payment.updateMany.mockImplementation(() => {
        statusAfter = PaymentStatus.SUCCESS;
        return Promise.resolve({ count: 1 });
      });

      await expect(service.verifyPendingForWorkflow('pay-1')).resolves.toBe(
        'settled',
      );
      expect(runner.runs).toContain('payment.confirm');
      expect(runner.published.map((e) => e.type)).toContain(
        'payment.confirmed',
      );
      expect(paystack.verifyTransaction).toHaveBeenCalledWith('REF-1', {
        throwOnError: true,
      });
    });

    it('says pending when Paystack does not say paid or failed yet', async () => {
      withOrder(OrderStatus.PENDING);
      paystack.verifyTransaction.mockResolvedValue({
        status: true,
        data: { status: 'abandoned' },
      });

      await expect(service.verifyPendingForWorkflow('pay-1')).resolves.toBe(
        'pending',
      );
      expect(runner.published).toHaveLength(0);
    });

    it('lets a provider error through so the activity is retried', async () => {
      withOrder(OrderStatus.PENDING);
      paystack.verifyTransaction.mockRejectedValue(new Error('timeout'));

      await expect(service.verifyPendingForWorkflow('pay-1')).rejects.toThrow(
        'timeout',
      );
    });

    it('does NOT settle a payment whose order is dead: it asks for review', async () => {
      withOrder(OrderStatus.CANCELLED);

      await expect(service.verifyPendingForWorkflow('pay-1')).resolves.toBe(
        'needs_review',
      );
      expect(prisma.payment.updateMany).not.toHaveBeenCalled();
      expect(prisma.order.updateMany).not.toHaveBeenCalled();
      expect(runner.published).toHaveLength(0);
    });

    it('has nothing to do for a dead order that was never paid', async () => {
      withOrder(OrderStatus.CANCELLED);
      paystack.verifyTransaction.mockResolvedValue({
        status: true,
        data: { status: 'abandoned' },
      });

      await expect(service.verifyPendingForWorkflow('pay-1')).resolves.toBe(
        'settled',
      );
    });
  });

  describe('flagging a charge for review', () => {
    it('publishes payment.reconciliation_needed (kind charge) and leaves the status alone', async () => {
      await expect(
        service.flagChargeForReview('pay-1', 'unresolved', 4),
      ).resolves.toBe(true);

      expect(runner.runs).toEqual(['payment.flag-charge-for-review']);
      expect(runner.published).toHaveLength(1);
      expect(runner.published[0]).toMatchObject({
        type: 'payment.reconciliation_needed',
        aggregate: { type: 'payment', id: 'pay-1' },
        payload: {
          kind: 'charge',
          paymentId: 'pay-1',
          orderId: 'ord-1',
          attempts: 4,
          reason: 'unresolved',
        },
      });
      expect(prisma.payment.updateMany).not.toHaveBeenCalled();
    });

    it('publishes nothing when the payment was resolved meanwhile or does not exist', async () => {
      prisma.payment.findUnique.mockResolvedValue(
        pending({ status: PaymentStatus.SUCCESS }),
      );
      await expect(service.flagChargeForReview('pay-1', 'r', 4)).resolves.toBe(
        false,
      );

      prisma.payment.findUnique.mockResolvedValue(null);
      await expect(service.flagChargeForReview('pay-1', 'r', 4)).resolves.toBe(
        false,
      );
      expect(runner.published).toHaveLength(0);
    });
  });
});
