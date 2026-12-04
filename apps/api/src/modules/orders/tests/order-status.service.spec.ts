import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { OrderStatus, PaymentStatus, Prisma } from '@prisma/client';
import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { OrderStatusService } from '../services/order-status.service';

jest.mock('@api/modules/discounts/utils/discount-funding.util', () => ({
  loadVendorFundedDiscounts: jest.fn().mockResolvedValue(new Map()),
  releaseDiscountUsage: jest.fn().mockResolvedValue(undefined),
  computeVendorEarnings: jest.requireActual(
    '@api/modules/discounts/utils/discount-funding.util',
  ).computeVendorEarnings,
}));

import * as funding from '@api/modules/discounts/utils/discount-funding.util';

const D = (n: number) => new Prisma.Decimal(n);

describe('OrderStatusService', () => {
  let tx: any;
  let runner: FakeTransactionRunner;
  let service: OrderStatusService;

  const orderRow = (over: object = {}) => ({
    id: 'ord-1',
    orderNumber: 'ORD-1',
    userId: 'u-1',
    status: OrderStatus.PROCESSING,
    stockRestored: false,
    payment: null,
    user: { id: 'u-1', email: 'buyer@example.com', firstName: 'Ada' },
    orderItems: [
      {
        productId: 'p1',
        variantId: null,
        quantity: 2,
        vendorId: 'v-1',
        unitPrice: D(50),
        totalPrice: D(100),
        product: { name: 'Red Shoe' },
        variant: null,
        vendor: { id: 'v-1', email: 'v@shop.com', storeName: 'Shop' },
      },
    ],
    totalAmount: D(100),
    finalAmount: D(100),
    shippingAddress: '1 Lagos Road',
    ...over,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    tx = {
      order: {
        findUnique: jest.fn().mockResolvedValue(orderRow()),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn(),
      },
      payment: { update: jest.fn() },
      orderStatusHistory: { create: jest.fn() },
      stockHistory: { createMany: jest.fn() },
      $queryRaw: jest.fn(),
    };
    (funding.loadVendorFundedDiscounts as jest.Mock).mockResolvedValue(
      new Map(),
    );
    runner = new FakeTransactionRunner(tx);
    service = new OrderStatusService(runner as never);
  });

  const go = (nextStatus: OrderStatus, extra: object = {}) =>
    service.transition({
      orderId: 'ord-1',
      nextStatus,
      changedByAdminId: 'admin-1',
      ...extra,
    });

  describe('moving an order to the next status', () => {
    it('changes the status only if it is still what we read, and records who did it', async () => {
      await go(OrderStatus.SHIPPED, { note: ' left the depot ' });

      expect(runner.runs).toEqual(['order.transition-status']);
      expect(tx.order.updateMany).toHaveBeenCalledWith({
        where: { id: 'ord-1', status: OrderStatus.PROCESSING },
        data: { status: OrderStatus.SHIPPED },
      });
      expect(tx.orderStatusHistory.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          orderId: 'ord-1',
          fromStatus: OrderStatus.PROCESSING,
          toStatus: OrderStatus.SHIPPED,
          changedByAdminId: 'admin-1',
        }),
      });
    });

    it('does nothing when the order is already in that status', async () => {
      tx.order.findUnique.mockResolvedValue(
        orderRow({ status: OrderStatus.SHIPPED }),
      );

      await go(OrderStatus.SHIPPED);

      expect(tx.order.updateMany).not.toHaveBeenCalled();
      expect(runner.emitted).toHaveLength(0);
    });

    it('says the order does not exist', async () => {
      tx.order.findUnique.mockResolvedValue(null);

      await expect(go(OrderStatus.SHIPPED)).rejects.toThrow(NotFoundException);
    });

    it('turns a status the state machine does not allow into a bad request, changing nothing', async () => {
      tx.order.findUnique.mockResolvedValue(
        orderRow({ status: OrderStatus.DELIVERED }),
      );

      await expect(go(OrderStatus.PROCESSING)).rejects.toThrow(
        BadRequestException,
      );
      expect(tx.order.updateMany).not.toHaveBeenCalled();
    });

    it.each([OrderStatus.REFUNDED, OrderStatus.REFUND_PENDING])(
      'refuses %s: only the refund process may set a refund status',
      async (status) => {
        tx.order.findUnique.mockResolvedValue(
          orderRow({ status: OrderStatus.DELIVERED }),
        );

        await expect(go(status)).rejects.toThrow(BadRequestException);
        expect(tx.order.updateMany).not.toHaveBeenCalled();
      },
    );

    it('asks the caller to retry when another request changed the status first', async () => {
      tx.order.updateMany.mockResolvedValue({ count: 0 });

      await expect(go(OrderStatus.SHIPPED)).rejects.toThrow(ConflictException);
      expect(tx.orderStatusHistory.create).not.toHaveBeenCalled();
    });

    it('publishes the status event in the same transaction and queues no notice itself', async () => {
      await go(OrderStatus.SHIPPED);

      expect(runner.emitted).toEqual([]);
      expect(runner.published.map((e) => e.type)).toEqual(['order.shipped']);
      expect(runner.published[0]).toMatchObject({
        aggregate: { type: 'order', id: 'ord-1' },
        payload: expect.objectContaining({
          orderId: 'ord-1',
          userId: 'u-1',
          userEmail: 'buyer@example.com',
        }),
      });
    });

    it('publishes nothing when the change rolls back', async () => {
      runner.discardOnRollback = true;
      tx.order.updateMany.mockResolvedValue({ count: 0 });

      await expect(go(OrderStatus.SHIPPED)).rejects.toThrow(ConflictException);
      expect(runner.published).toEqual([]);
    });
  });

  describe('cancelling', () => {
    it('refuses to cancel a paid order: it must go through a refund', async () => {
      tx.order.findUnique.mockResolvedValue(
        orderRow({
          status: OrderStatus.PENDING,
          payment: { id: 'pay-1', status: PaymentStatus.SUCCESS },
        }),
      );

      await expect(go(OrderStatus.CANCELLED)).rejects.toThrow(
        /refund workflow/,
      );
      expect(tx.order.updateMany).not.toHaveBeenCalled();
    });

    it('fails the unpaid payment and publishes order.cancelled; stock and discount go back in the consumers, not inline', async () => {
      tx.order.findUnique.mockResolvedValue(
        orderRow({
          status: OrderStatus.PENDING,
          payment: { id: 'pay-1', status: PaymentStatus.PENDING },
        }),
      );

      await go(OrderStatus.CANCELLED);

      expect(tx.payment.update).toHaveBeenCalledWith({
        where: { id: 'pay-1' },
        data: { status: PaymentStatus.FAILED },
      });
      expect(tx.stockHistory.createMany).not.toHaveBeenCalled();
      expect(tx.$queryRaw).not.toHaveBeenCalled();
      expect(funding.releaseDiscountUsage).not.toHaveBeenCalled();
      expect(runner.published).toEqual([
        expect.objectContaining({
          type: 'order.cancelled',
          payload: expect.objectContaining({
            orderId: 'ord-1',
            previousStatus: OrderStatus.PENDING,
            refundProcessed: false,
          }),
        }),
      ]);
    });

    it('publishes order.expired instead of order.cancelled for a system expiry', async () => {
      tx.order.findUnique.mockResolvedValue(
        orderRow({
          status: OrderStatus.PENDING,
          payment: { id: 'pay-1', status: PaymentStatus.PENDING },
        }),
      );

      await service.transition({
        orderId: 'ord-1',
        nextStatus: OrderStatus.CANCELLED,
        note: 'Payment window expired (Temporal timer)',
        expiry: { reason: 'Payment window expired (Temporal timer)' },
      });

      expect(runner.published.map((e) => e.type)).toEqual(['order.expired']);
      expect(runner.published[0]).toMatchObject({
        actor: { type: 'system' },
        payload: expect.objectContaining({
          orderId: 'ord-1',
          reason: 'Payment window expired (Temporal timer)',
          previousStatus: OrderStatus.PENDING,
        }),
      });
    });

    it('still publishes for an order whose customer account is gone, so stock and vouchers are handed back', async () => {
      tx.order.findUnique.mockResolvedValue(
        orderRow({ status: OrderStatus.PENDING, userId: null, user: null }),
      );

      await go(OrderStatus.CANCELLED);

      expect(runner.published).toEqual([
        expect.objectContaining({
          type: 'order.cancelled',
          payload: expect.objectContaining({
            orderId: 'ord-1',
            userId: null,
            userEmail: null,
          }),
        }),
      ]);
    });

    it('cancels a CONFIRMED order and publishes it with the status it came from', async () => {
      tx.order.findUnique.mockResolvedValue(
        orderRow({ status: OrderStatus.CONFIRMED }),
      );

      await go(OrderStatus.CANCELLED);

      expect(runner.published[0]).toMatchObject({
        type: 'order.cancelled',
        payload: expect.objectContaining({
          previousStatus: OrderStatus.CONFIRMED,
        }),
      });
    });
  });

  describe('the other explicit moves', () => {
    it('publishes order.confirmed for a move to CONFIRMED', async () => {
      tx.order.findUnique.mockResolvedValue(
        orderRow({ status: OrderStatus.PENDING }),
      );

      await go(OrderStatus.CONFIRMED);

      expect(runner.published).toEqual([
        expect.objectContaining({
          type: 'order.confirmed',
          payload: {
            orderId: 'ord-1',
            orderNumber: 'ORD-1',
            userId: 'u-1',
            userEmail: 'buyer@example.com',
            userFirstName: 'Ada',
          },
        }),
      ]);
    });

    it('publishes order.processing (not order.paid) for a later explicit move to PROCESSING', async () => {
      tx.order.findUnique.mockResolvedValue(
        orderRow({
          status: OrderStatus.CONFIRMED,
          payment: { currency: 'NGN' },
        }),
      );

      await go(OrderStatus.PROCESSING);

      expect(runner.published.map((e) => e.type)).toEqual(['order.processing']);
      expect(runner.published[0].payload).toMatchObject({
        orderId: 'ord-1',
        vendorIds: ['v-1'],
        currency: 'NGN',
        shippingAddress: '1 Lagos Road',
      });
    });
  });

  describe('delivering', () => {
    beforeEach(() => {
      tx.order.findUnique.mockResolvedValue(
        orderRow({
          status: OrderStatus.SHIPPED,
          orderItems: [
            {
              productId: 'p1',
              variantId: null,
              quantity: 1,
              vendorId: 'v-1',
              unitPrice: D(100),
              totalPrice: D(100),
              product: { name: 'Item' },
              variant: null,
              vendor: { id: 'v-1', email: 'v-1@shop.com', storeName: 'v-1' },
            },
            {
              productId: 'p2',
              variantId: null,
              quantity: 1,
              vendorId: 'v-2',
              unitPrice: D(100),
              totalPrice: D(100),
              product: { name: 'Item' },
              variant: null,
              vendor: { id: 'v-2', email: 'v-2@shop.com', storeName: 'v-2' },
            },
          ],
        }),
      );
    });

    it('moves no vendor money itself: it publishes order.delivered for the wallet-ledger consumer', async () => {
      await go(OrderStatus.DELIVERED);

      expect(runner.published.map((e) => e.type)).toEqual(['order.delivered']);
      expect(funding.loadVendorFundedDiscounts).not.toHaveBeenCalled();
      expect(tx.walletTransaction).toBeUndefined();
      expect(tx.vendorWallet).toBeUndefined();
    });
  });

  describe('the status event payloads', () => {
    it.each([
      [OrderStatus.PROCESSING, OrderStatus.SHIPPED, 'order.shipped'],
      [OrderStatus.SHIPPED, OrderStatus.DELIVERED, 'order.delivered'],
      [OrderStatus.PENDING, OrderStatus.CANCELLED, 'order.cancelled'],
    ])(
      '%s to %s publishes %s with the order and its lines',
      async (from, to, type) => {
        tx.order.findUnique.mockResolvedValue(orderRow({ status: from }));

        await go(to);

        expect(tx.order.findUnique).toHaveBeenCalledTimes(2);
        expect(runner.published).toHaveLength(1);
        expect(runner.published[0]).toMatchObject({
          type,
          aggregate: { type: 'order', id: 'ord-1' },
          payload: expect.objectContaining({
            orderId: 'ord-1',
            userEmail: 'buyer@example.com',
            items: [
              expect.objectContaining({ productName: 'Red Shoe', quantity: 2 }),
            ],
          }),
        });
      },
    );

    it('publishes nothing for a refund status: it is refused, and the refund workflow owns those events', async () => {
      tx.order.findUnique.mockResolvedValue(
        orderRow({ status: OrderStatus.REFUND_PENDING }),
      );

      await expect(go(OrderStatus.REFUNDED)).rejects.toThrow(
        BadRequestException,
      );

      expect(runner.published).toEqual([]);
    });
  });
});
