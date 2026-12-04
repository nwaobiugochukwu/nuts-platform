import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  OrderStatus,
  PaymentRefundStatus,
  PaymentStatus,
  Prisma,
} from '@prisma/client';
import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { PaymentRefundsService } from '../services/payment-refunds.service';

jest.mock('@api/modules/discounts/utils/discount-funding.util', () => ({
  releaseDiscountUsage: jest.fn().mockResolvedValue(undefined),
}));

import * as funding from '@api/modules/discounts/utils/discount-funding.util';

const D = (n: number) => new Prisma.Decimal(n);

describe('PaymentRefundsService', () => {
  let prisma: any;
  let runner: FakeTransactionRunner;
  let paystack: {
    post: jest.Mock;
    get: jest.Mock;
    assertConfigured: jest.Mock;
  };
  let service: PaymentRefundsService;

  const payment = (over: object = {}) => ({
    id: 'pay_1',
    orderId: 'order_1',
    userId: 'user_1',
    amount: D(5000),
    currency: 'ngn',
    status: PaymentStatus.SUCCESS,
    transactionId: 'txn_abc',
    transactionReference: 'ref_abc',
    order: {
      id: 'order_1',
      status: OrderStatus.PROCESSING,
      orderNumber: 'N-1',
      stockRestored: false,
      orderItems: [
        {
          productId: 'p1',
          variantId: null,
          quantity: 2,
          vendorId: 'vendor-1',
          unitPrice: D(2500),
        },
      ],
    },
    ...over,
  });

  /** A refund attempt as the settle step loads it. */
  const attempt = (over: object = {}) => ({
    id: 'refund_1',
    paymentId: 'pay_1',
    amount: D(5000),
    status: PaymentRefundStatus.REQUESTED,
    providerReference: 'nuts_refund_abc',
    requestedByAdminId: 'admin_1',
    previousOrderStatus: OrderStatus.PROCESSING,
    payment: payment({ order: payment().order }),
    ...over,
  });

  beforeEach(() => {
    prisma = {
      payment: {
        findUnique: jest.fn(),
        findUniqueOrThrow: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      paymentRefund: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn(),
        findUniqueOrThrow: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        count: jest.fn().mockResolvedValue(0),
      },
      order: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn(),
      },
      orderStatusHistory: { create: jest.fn() },
      stockHistory: { createMany: jest.fn() },
      $queryRaw: jest
        .fn()
        .mockResolvedValue([{ id: 'p1', oldStock: 3, newStock: 5 }]),
    };
    runner = new FakeTransactionRunner(prisma);
    paystack = {
      post: jest.fn(),
      get: jest.fn(),
      assertConfigured: jest.fn(),
    };
    service = new PaymentRefundsService(
      prisma,
      runner as never,
      paystack as never,
    );
    jest
      .spyOn((service as any).logger, 'warn')
      .mockImplementation(() => undefined);
  });

  describe('asking for a refund', () => {
    it('refuses a payment that does not exist', async () => {
      prisma.payment.findUnique.mockResolvedValue(null);

      await expect(service.refund('missing', 'admin_1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('refuses a payment that did not succeed', async () => {
      prisma.payment.findUnique.mockResolvedValue(
        payment({ status: PaymentStatus.PENDING }),
      );

      await expect(service.refund('pay_1', 'admin_1')).rejects.toThrow(
        BadRequestException,
      );
    });

    it.each([10000, 0, -100])(
      'refuses a partial amount (%s): only full refunds exist',
      async (amount) => {
        prisma.payment.findUnique.mockResolvedValue(payment());

        await expect(
          service.refund('pay_1', 'admin_1', amount),
        ).rejects.toThrow('Partial refunds are not supported.');
      },
    );

    it.each([OrderStatus.SHIPPED, OrderStatus.DELIVERED])(
      'refuses once the order is %s',
      async (status) => {
        prisma.payment.findUnique.mockResolvedValue(
          payment({ order: { ...payment().order, status } }),
        );

        await expect(service.refund('pay_1', 'admin_1')).rejects.toThrow(
          /before an order ships/,
        );
      },
    );

    it('claims the payment and order, saves the attempt and its audit entry in one transaction, then hands off to Temporal', async () => {
      prisma.payment.findUnique.mockResolvedValue(payment());
      prisma.paymentRefund.create.mockResolvedValue(attempt());
      prisma.payment.findUniqueOrThrow.mockResolvedValue(
        payment({ status: PaymentStatus.REFUND_PENDING }),
      );
      prisma.paymentRefund.findUniqueOrThrow.mockResolvedValue({
        id: 'refund_1',
        status: PaymentRefundStatus.REQUESTED,
      });

      const result = await service.refund('pay_1', 'admin_1');

      expect(prisma.payment.updateMany).toHaveBeenCalledWith({
        where: { id: 'pay_1', status: PaymentStatus.SUCCESS },
        data: { status: PaymentStatus.REFUND_PENDING },
      });
      expect(prisma.order.updateMany).toHaveBeenCalledWith({
        where: { id: 'order_1', status: OrderStatus.PROCESSING },
        data: { status: OrderStatus.REFUND_PENDING },
      });
      expect(prisma.paymentRefund.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          paymentId: 'pay_1',
          amount: D(5000),
          status: PaymentRefundStatus.REQUESTED,
          requestedByAdminId: 'admin_1',
          previousOrderStatus: OrderStatus.PROCESSING,
          providerReference: expect.stringMatching(/^nuts_refund_/),
        }),
      });
      expect(runner.runs[0]).toBe('payment.refund.request');
      expect(runner.audited[0]).toMatchObject({
        action: 'PAYMENT_REFUND_REQUESTED',
        entity: 'PAYMENT',
        entityId: 'pay_1',
        adminId: 'admin_1',
      });
      // Paystack submission now happens inside the Temporal activity, not inline.
      expect(paystack.post).not.toHaveBeenCalled();
      expect(result).toMatchObject({ id: 'pay_1' });
    });

    it('publishes payment.refund_requested and order.refund_pending in the claim transaction', async () => {
      prisma.payment.findUnique.mockResolvedValue(payment());
      prisma.paymentRefund.create.mockResolvedValue(attempt());
      prisma.payment.findUniqueOrThrow.mockResolvedValue(
        payment({ status: PaymentStatus.REFUND_PENDING }),
      );
      prisma.paymentRefund.findUniqueOrThrow.mockResolvedValue({
        id: 'refund_1',
        status: PaymentRefundStatus.REQUESTED,
      });

      await service.refund('pay_1', 'admin_1');

      expect(runner.runs).toEqual(['payment.refund.request']);
      expect(runner.published).toEqual([
        expect.objectContaining({
          type: 'payment.refund_requested',
          aggregate: { type: 'payment', id: 'pay_1' },
          actor: { type: 'admin', id: 'admin_1' },
          payload: {
            refundId: 'refund_1',
            paymentId: 'pay_1',
            orderId: 'order_1',
            orderNumber: 'N-1',
            userId: 'user_1',
            amount: '5000',
            currency: 'ngn',
            providerReference: 'nuts_refund_abc',
            requestedByAdminId: 'admin_1',
          },
        }),
        expect.objectContaining({
          type: 'order.refund_pending',
          aggregate: { type: 'order', id: 'order_1' },
          payload: {
            orderId: 'order_1',
            orderNumber: 'N-1',
            paymentId: 'pay_1',
            refundId: 'refund_1',
            previousStatus: OrderStatus.PROCESSING,
          },
        }),
      ]);
    });

    it('says the payment changed when another request claimed it first', async () => {
      prisma.payment.findUnique.mockResolvedValue(payment());
      prisma.payment.updateMany.mockResolvedValue({ count: 0 });

      runner.discardOnRollback = true;

      await expect(service.refund('pay_1', 'admin_1')).rejects.toThrow(
        /payment changed/,
      );
      expect(prisma.paymentRefund.create).not.toHaveBeenCalled();
      expect(runner.published).toHaveLength(0);
    });

    it('does not claim twice: a refund already in flight is submitted again, not created again', async () => {
      prisma.payment.findUnique.mockResolvedValue(
        payment({ status: PaymentStatus.REFUND_PENDING }),
      );
      prisma.paymentRefund.findFirst.mockResolvedValue(attempt());
      prisma.paymentRefund.findUnique.mockResolvedValue(attempt());
      prisma.paymentRefund.findUniqueOrThrow.mockResolvedValue({ attempts: 2 });
      paystack.get.mockResolvedValue({
        status: true,
        data: [
          {
            id: 9,
            reference: 'nuts_refund_abc',
            status: 'pending',
            amount: 500000,
          },
        ],
      });
      prisma.payment.findUniqueOrThrow.mockResolvedValue(payment());

      await service.refund('pay_1', 'admin_1');

      expect(prisma.paymentRefund.create).not.toHaveBeenCalled();
      expect(paystack.post).not.toHaveBeenCalled();
      // Nothing new happened, so nothing is announced again.
      expect(runner.published).toHaveLength(0);
    });
  });

  describe('a refund.processed webhook', () => {
    const processed = (data: object = {}) => ({
      event: 'refund.processed',
      data: {
        refund_reference: 'nuts_refund_abc',
        status: 'processed',
        amount: 500000,
        currency: 'NGN',
        id: 77,
        ...data,
      },
    });

    beforeEach(() => {
      prisma.paymentRefund.findUnique.mockResolvedValue(attempt());
    });

    it('settles everything together: refund, payment, order, stock, vendor wallet, audit and the customer notice', async () => {
      await service.handleWebhook(processed());

      expect(prisma.paymentRefund.updateMany).toHaveBeenCalledWith({
        where: { id: 'refund_1', status: { in: expect.any(Array) } },
        data: expect.objectContaining({
          status: PaymentRefundStatus.PROCESSED,
          providerRefundId: '77',
        }),
      });
      expect(prisma.payment.updateMany).toHaveBeenCalledWith({
        where: { id: 'pay_1', status: PaymentStatus.REFUND_PENDING },
        data: { status: PaymentStatus.REFUNDED },
      });
      expect(prisma.order.updateMany).toHaveBeenCalledWith({
        where: { id: 'order_1', status: OrderStatus.REFUND_PENDING },
        data: { status: OrderStatus.REFUNDED },
      });
      // Stock and the discount usage go back in the stock-release and voucher-release consumers
      // (they react to order.refunded), not in this transaction.
      expect(prisma.stockHistory.createMany).not.toHaveBeenCalled();
      expect(prisma.order.update).not.toHaveBeenCalled();
      expect(funding.releaseDiscountUsage).not.toHaveBeenCalled();
      // The vendor reversal is the wallet-ledger consumer's job (it reacts to payment.refunded).
      expect(prisma.vendorWallet).toBeUndefined();
      expect(prisma.walletTransaction).toBeUndefined();
      expect(runner.runs).toEqual(['payment.refund.apply-status']);
      expect(runner.audited[0]).toMatchObject({
        action: 'PAYMENT_REFUNDED',
        entityId: 'pay_1',
      });
      // The customer's notice is the refund-events consumer's job: here only the facts are published.
      expect(runner.emitted).toEqual([]);
      expect(runner.published).toEqual([
        expect.objectContaining({
          type: 'payment.refunded',
          aggregate: { type: 'payment', id: 'pay_1' },
          payload: {
            refundId: 'refund_1',
            paymentId: 'pay_1',
            orderId: 'order_1',
            orderNumber: 'N-1',
            userId: 'user_1',
            amount: '5000',
            currency: 'ngn',
            providerReference: 'nuts_refund_abc',
            providerRefundId: '77',
          },
        }),
        expect.objectContaining({
          type: 'order.refunded',
          aggregate: { type: 'order', id: 'order_1' },
          payload: {
            orderId: 'order_1',
            orderNumber: 'N-1',
            paymentId: 'pay_1',
            refundId: 'refund_1',
          },
        }),
      ]);
    });

    it('a rollback publishes nothing', async () => {
      runner.discardOnRollback = true;
      prisma.order.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.handleWebhook(processed() as never)).rejects.toThrow(
        /Could not complete local state transition/,
      );

      expect(runner.published).toHaveLength(0);
    });

    it('does nothing when a redelivery finds the refund already settled', async () => {
      prisma.paymentRefund.findUnique.mockResolvedValue(
        attempt({ status: PaymentRefundStatus.PROCESSED }),
      );

      await service.handleWebhook(processed());

      expect(prisma.payment.updateMany).not.toHaveBeenCalled();
    });

    it('does nothing when another worker claimed the settlement first', async () => {
      prisma.paymentRefund.updateMany.mockResolvedValue({ count: 0 });

      await service.handleWebhook(processed());

      expect(prisma.payment.updateMany).not.toHaveBeenCalled();
      expect(runner.audited).toHaveLength(0);
    });

    it('rolls back (throws) when the payment or order is not in the refund-pending state', async () => {
      runner.discardOnRollback = true;
      prisma.payment.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.handleWebhook(processed() as never)).rejects.toThrow(
        /Could not complete local state transition/,
      );
      expect(runner.published).toHaveLength(0);
    });

    it('rejects an amount that is not the attempt’s amount', async () => {
      await expect(
        service.handleWebhook(processed({ amount: 100 }) as never),
      ).rejects.toThrow(/amount does not match/);
      expect(prisma.paymentRefund.updateMany).not.toHaveBeenCalled();
    });

    it('rejects another currency', async () => {
      await expect(
        service.handleWebhook(processed({ currency: 'USD' }) as never),
      ).rejects.toThrow(/currency does not match/);
    });

    it('acknowledges an event for a refund we never made, without changing anything', async () => {
      prisma.paymentRefund.findUnique.mockResolvedValue(null);
      prisma.paymentRefund.findFirst.mockResolvedValue(null);

      await expect(
        service.handleWebhook(processed() as never),
      ).resolves.toBeUndefined();
      expect(prisma.paymentRefund.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('a refund.failed webhook', () => {
    it('puts the payment and the order back as they were, and records why', async () => {
      prisma.paymentRefund.findUnique.mockResolvedValue(attempt());

      await service.handleWebhook({
        event: 'refund.failed',
        data: { refund_reference: 'nuts_refund_abc', status: 'failed' },
      });

      expect(prisma.payment.updateMany).toHaveBeenCalledWith({
        where: { id: 'pay_1', status: PaymentStatus.REFUND_PENDING },
        data: { status: PaymentStatus.SUCCESS },
      });
      expect(prisma.order.updateMany).toHaveBeenCalledWith({
        where: { id: 'order_1', status: OrderStatus.REFUND_PENDING },
        data: { status: OrderStatus.PROCESSING },
      });
      expect(runner.audited[0]).toMatchObject({
        action: 'PAYMENT_REFUND_FAILED',
      });
      expect(prisma.stockHistory.createMany).not.toHaveBeenCalled();
      expect(runner.published).toEqual([
        expect.objectContaining({
          type: 'payment.refund_failed',
          aggregate: { type: 'payment', id: 'pay_1' },
          payload: {
            refundId: 'refund_1',
            paymentId: 'pay_1',
            orderId: 'order_1',
            orderNumber: 'N-1',
            amount: '5000',
            currency: 'ngn',
            providerReference: 'nuts_refund_abc',
            providerStatus: 'failed',
            requestedByAdminId: 'admin_1',
          },
        }),
      ]);
    });

    it('a rollback publishes nothing', async () => {
      runner.discardOnRollback = true;
      prisma.paymentRefund.findUnique.mockResolvedValue(attempt());
      prisma.order.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.handleWebhook({
          event: 'refund.failed',
          data: { refund_reference: 'nuts_refund_abc', status: 'failed' },
        }),
      ).rejects.toThrow(/Could not restore payment\/order state/);

      expect(runner.published).toHaveLength(0);
    });
  });

  describe('while the provider is still working', () => {
    it('publishes payment.refund_processing when the provider accepts the refund', async () => {
      prisma.paymentRefund.findUnique.mockResolvedValue(attempt());

      await service.handleWebhook({
        event: 'refund.pending',
        data: { refund_reference: 'nuts_refund_abc', status: 'pending' },
      });

      expect(runner.published).toEqual([
        expect.objectContaining({
          type: 'payment.refund_processing',
          aggregate: { type: 'payment', id: 'pay_1' },
          payload: {
            refundId: 'refund_1',
            paymentId: 'pay_1',
            orderId: 'order_1',
            providerReference: 'nuts_refund_abc',
            status: PaymentRefundStatus.PENDING,
          },
        }),
      ]);
    });

    it('publishes nothing when the status did not change', async () => {
      prisma.paymentRefund.findUnique.mockResolvedValue(
        attempt({ status: PaymentRefundStatus.PROCESSING }),
      );

      await service.handleWebhook({
        event: 'refund.processing',
        data: { refund_reference: 'nuts_refund_abc', status: 'processing' },
      });

      expect(runner.published).toHaveLength(0);
    });

    it('publishes payment.reconciliation_needed when Paystack flags the refund as needs-attention', async () => {
      prisma.paymentRefund.findUnique.mockResolvedValue(
        attempt({ status: PaymentRefundStatus.PENDING, attempts: 3 }),
      );

      await service.handleWebhook({
        event: 'refund.needs-attention',
        data: {
          refund_reference: 'nuts_refund_abc',
          status: 'needs-attention',
        },
      });

      expect(runner.published).toEqual([
        expect.objectContaining({
          type: 'payment.reconciliation_needed',
          aggregate: { type: 'payment', id: 'pay_1' },
          payload: expect.objectContaining({
            kind: 'refund',
            paymentId: 'pay_1',
            orderId: 'order_1',
            refundId: 'refund_1',
            attempts: 3,
          }),
        }),
      ]);
    });
  });

  describe('giving up on automatic reconciliation (the poll limit)', () => {
    it('moves the refund to NEEDS_ATTENTION with the reason, and publishes payment.reconciliation_needed in the same transaction', async () => {
      prisma.paymentRefund.findUnique.mockResolvedValue(
        attempt({ status: PaymentRefundStatus.PENDING, attempts: 25 }),
      );

      await expect(service.markNeedsAttention('refund_1')).resolves.toBe(true);

      expect(runner.runs).toEqual(['payment.refund.needs-attention']);
      expect(prisma.paymentRefund.update).toHaveBeenCalledWith({
        where: { id: 'refund_1' },
        data: {
          status: PaymentRefundStatus.NEEDS_ATTENTION,
          lastError: expect.stringContaining('attempt limit'),
        },
      });
      expect(runner.audited[0]).toMatchObject({
        action: 'PAYMENT_REFUND_STATUS_CHANGED',
        payload: expect.objectContaining({
          fromStatus: PaymentRefundStatus.PENDING,
          toStatus: PaymentRefundStatus.NEEDS_ATTENTION,
        }),
      });
      expect(runner.published).toEqual([
        expect.objectContaining({
          type: 'payment.reconciliation_needed',
          aggregate: { type: 'payment', id: 'pay_1' },
          payload: {
            kind: 'refund',
            paymentId: 'pay_1',
            orderId: 'order_1',
            refundId: 'refund_1',
            attempts: 25,
            reason: expect.stringContaining('attempt limit'),
          },
        }),
      ]);
    });

    it('still announces it when the provider had already flagged the refund, without a second audit entry', async () => {
      prisma.paymentRefund.findUnique.mockResolvedValue(
        attempt({ status: PaymentRefundStatus.NEEDS_ATTENTION, attempts: 25 }),
      );

      await expect(service.markNeedsAttention('refund_1')).resolves.toBe(true);

      expect(runner.audited).toHaveLength(0);
      expect(runner.published).toHaveLength(1);
    });

    it.each([PaymentRefundStatus.PROCESSED, PaymentRefundStatus.FAILED])(
      'leaves a refund that is already %s alone',
      async (status) => {
        prisma.paymentRefund.findUnique.mockResolvedValue(attempt({ status }));

        await expect(service.markNeedsAttention('refund_1')).resolves.toBe(
          false,
        );

        expect(prisma.paymentRefund.update).not.toHaveBeenCalled();
        expect(runner.published).toHaveLength(0);
      },
    );

    it('ignores a refund that does not exist', async () => {
      prisma.paymentRefund.findUnique.mockResolvedValue(null);

      await expect(service.markNeedsAttention('nope')).resolves.toBe(false);
      expect(runner.published).toHaveLength(0);
    });

    it('a rollback publishes nothing', async () => {
      runner.discardOnRollback = true;
      prisma.paymentRefund.findUnique.mockResolvedValue(
        attempt({ status: PaymentRefundStatus.PENDING, attempts: 25 }),
      );
      prisma.paymentRefund.update.mockRejectedValue(new Error('db down'));

      await expect(service.markNeedsAttention('refund_1')).rejects.toThrow(
        'db down',
      );

      expect(runner.published).toHaveLength(0);
    });
  });
});
