import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { OrderStatus, PaymentStatus, Prisma } from '@prisma/client';
import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { OrderStatusService } from '../services/order-status.service';
import { OrdersService } from '../services/orders.service';

const D = (n: number) => new Prisma.Decimal(n);

describe('OrdersService', () => {
  let service: OrdersService;
  let prisma: any;
  let tx: any;
  let runner: FakeTransactionRunner;
  let usersService: { assertActiveAccount: jest.Mock };

  const fullOrder = (over: object = {}) => ({
    id: 'ord-1',
    orderNumber: 'ORD-1',
    userId: 'u-1',
    status: OrderStatus.PENDING,
    stockRestored: false,
    payment: { id: 'pay-1', status: PaymentStatus.PENDING },
    user: { id: 'u-1', email: 'customer@example.com', firstName: 'John' },
    totalAmount: D(100),
    finalAmount: D(100),
    shippingAddress: '1 Lagos Road',
    orderItems: [
      {
        productId: 'p-1',
        variantId: null,
        quantity: 2,
        vendorId: 'v-1',
        unitPrice: D(50),
        totalPrice: D(100),
        product: { name: 'Shoe' },
        variant: null,
        vendor: { id: 'v-1', email: 'v@shop.com', storeName: 'Shop' },
      },
    ],
    ...over,
  });

  beforeEach(() => {
    tx = {
      order: {
        findUnique: jest.fn().mockResolvedValue(fullOrder()),
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ orderNumber: 'ORD-1' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn(),
      },
      payment: { update: jest.fn() },
      orderStatusHistory: { create: jest.fn() },
    };
    runner = new FakeTransactionRunner(tx);
    prisma = {
      order: { findFirst: jest.fn(), findUnique: jest.fn() },
      orderItem: { findFirst: jest.fn(), findMany: jest.fn() },
    };
    usersService = {
      assertActiveAccount: jest.fn().mockResolvedValue(undefined),
    };

    service = new OrdersService(
      prisma,
      usersService as never,
      new OrderStatusService(runner as never),
      runner as never,
    );
    jest.spyOn((service as any).logger, 'log').mockImplementation(() => 0);
    jest.spyOn((service as any).logger, 'debug').mockImplementation(() => 0);
    jest.spyOn((service as any).logger, 'warn').mockImplementation(() => 0);
  });

  describe('cancelMine (Customer order cancellation)', () => {
    it('rejects cancellation if order was already paid (must use refund workflow)', async () => {
      prisma.order.findFirst.mockResolvedValue({
        id: 'ord-paid',
        userId: 'u-1',
        status: OrderStatus.PROCESSING,
        payment: { status: PaymentStatus.SUCCESS },
      });

      await expect(service.cancelMine('u-1', 'ord-paid')).rejects.toThrow(
        'A refund is required before cancellation.',
      );
    });

    it('cancels an unpaid pending order, fails its payment and publishes order.cancelled in the same transaction (stock goes back in the consumer)', async () => {
      prisma.order.findFirst.mockResolvedValue(fullOrder());
      jest.spyOn(service, 'findOne').mockResolvedValue({} as never);

      await service.cancelMine('u-1', 'ord-1');

      expect(tx.order.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'ord-1', status: OrderStatus.PENDING },
          data: { status: OrderStatus.CANCELLED },
        }),
      );
      expect(tx.payment.update).toHaveBeenCalledWith({
        where: { id: 'pay-1' },
        data: { status: PaymentStatus.FAILED },
      });
      expect(runner.published.map((e) => e.type)).toEqual(['order.cancelled']);
      expect(tx.order.update).not.toHaveBeenCalled();
    });
  });

  describe('cancelExpiredPendingOrder (Temporal expiry)', () => {
    it('publishes order.expired, and not order.cancelled, in the transaction that cancels the order', async () => {
      await expect(
        service.cancelExpiredPendingOrder('ord-1', 'Payment window expired'),
      ).resolves.toBe(true);

      expect(runner.published.map((e) => e.type)).toEqual(['order.expired']);
      expect(runner.published[0]).toMatchObject({
        payload: expect.objectContaining({
          orderId: 'ord-1',
          reason: 'Payment window expired',
        }),
      });
      expect(tx.orderStatusHistory.create).toHaveBeenCalledTimes(1);
    });

    it('returns false when the order was already paid and moved on (nothing to expire)', async () => {
      tx.order.updateMany.mockResolvedValue({ count: 0 });
      prisma.order.findUnique.mockResolvedValue({
        status: OrderStatus.PROCESSING,
        payment: { status: PaymentStatus.SUCCESS },
      });

      await expect(service.cancelExpiredPendingOrder('ord-1')).resolves.toBe(
        false,
      );
      expect(runner.published).toEqual([]);
    });

    it('returns false when the state machine refuses the move because the order is already delivered', async () => {
      tx.order.findUnique.mockResolvedValue(
        fullOrder({ status: OrderStatus.DELIVERED }),
      );
      prisma.order.findUnique.mockResolvedValue({
        status: OrderStatus.DELIVERED,
        payment: { status: PaymentStatus.SUCCESS },
      });

      await expect(service.cancelExpiredPendingOrder('ord-1')).resolves.toBe(
        false,
      );
    });

    it('rethrows an unexpected failure while the order is still pending, so Temporal retries it', async () => {
      tx.order.updateMany.mockRejectedValue(new Error('connection reset'));
      prisma.order.findUnique.mockResolvedValue({
        status: OrderStatus.PENDING,
        payment: { status: PaymentStatus.PENDING },
      });

      await expect(service.cancelExpiredPendingOrder('ord-1')).rejects.toThrow(
        'connection reset',
      );
    });

    it('rethrows when the order cannot be found at all', async () => {
      tx.order.findUnique.mockResolvedValue(null);
      prisma.order.findUnique.mockResolvedValue(null);

      await expect(service.cancelExpiredPendingOrder('ord-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('rethrows a lost race while the order is still pending (conflict), to be retried', async () => {
      tx.order.updateMany.mockResolvedValue({ count: 0 });
      prisma.order.findUnique.mockResolvedValue({
        status: OrderStatus.PENDING,
        payment: { status: PaymentStatus.PENDING },
      });

      await expect(service.cancelExpiredPendingOrder('ord-1')).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('updateShippingMine', () => {
    it('changes the address and publishes order.shipping_address_changed in the same transaction', async () => {
      const spy = jest
        .spyOn(service, 'findOne')
        .mockResolvedValue({ id: 'ord-1' } as never);

      await service.updateShippingMine('u-1', 'ord-1', '  2 Abuja Street  ');

      expect(tx.order.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'ord-1',
          userId: 'u-1',
          status: {
            in: [
              OrderStatus.PENDING,
              OrderStatus.CONFIRMED,
              OrderStatus.PROCESSING,
            ],
          },
        },
        data: { shippingAddress: '2 Abuja Street' },
      });
      expect(runner.published).toEqual([
        expect.objectContaining({
          type: 'order.shipping_address_changed',
          aggregate: { type: 'order', id: 'ord-1' },
          payload: {
            orderId: 'ord-1',
            orderNumber: 'ORD-1',
            changedBy: 'u-1',
            shippingAddress: '2 Abuja Street',
          },
        }),
      ]);
      expect(spy).toHaveBeenCalled();
    });

    it.each([
      OrderStatus.SHIPPED,
      OrderStatus.DELIVERED,
      OrderStatus.CANCELLED,
      OrderStatus.REFUND_PENDING,
      OrderStatus.REFUNDED,
    ])('refuses once the order is %s and publishes nothing', async (status) => {
      tx.order.updateMany.mockResolvedValue({ count: 0 });
      prisma.order.findFirst.mockResolvedValue({ status });

      await expect(
        service.updateShippingMine('u-1', 'ord-1', '2 Abuja Street'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(runner.published).toEqual([]);
    });

    it('says the order does not exist when it is not the customer’s', async () => {
      tx.order.updateMany.mockResolvedValue({ count: 0 });
      prisma.order.findFirst.mockResolvedValue(null);

      await expect(
        service.updateShippingMine('u-1', 'ord-x', '2 Abuja Street'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects an empty address', async () => {
      await expect(
        service.updateShippingMine('u-1', 'ord-1', '   '),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(tx.order.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('updateStatusForVendor (multi-vendor guard)', () => {
    it('refuses to ship or deliver when another vendor has items on the order', async () => {
      prisma.orderItem.findFirst.mockResolvedValue({ orderId: 'o-1' });
      prisma.orderItem.findMany.mockResolvedValue([
        { vendorId: 'v-1' },
        { vendorId: 'v-2' },
      ]);

      await expect(
        service.updateStatusForVendor('v-1', 'o-1', OrderStatus.DELIVERED),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('still rejects a vendor that has no items on the order', async () => {
      prisma.orderItem.findFirst.mockResolvedValue(null);

      await expect(
        service.updateStatusForVendor('v-9', 'o-1', OrderStatus.SHIPPED),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
