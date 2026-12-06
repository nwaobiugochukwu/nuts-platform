import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  StoreDropOffStatus,
  OrderStatus,
  DeliveryStatus,
  Prisma,
} from '@prisma/client';
import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { FulfillmentService } from '../services/fulfillment.service';

describe('FulfillmentService', () => {
  let prisma: any;
  let tx: any;
  let runner: FakeTransactionRunner;
  let orderStatus: { transition: jest.Mock };
  let service: FulfillmentService;

  beforeEach(() => {
    tx = {
      delivery: {
        create: jest.fn().mockResolvedValue({ id: 'delivery-1' }),
        findUniqueOrThrow: jest.fn(),
        update: jest.fn(),
      },
      storeDropOff: {
        createMany: jest.fn(),
        findUnique: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    prisma = {
      order: { findUnique: jest.fn() },
      delivery: {
        findUnique: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      stockHistory: { findMany: jest.fn().mockResolvedValue([]) },
      storeDropOff: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        findUniqueOrThrow: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    runner = new FakeTransactionRunner(tx);
    orderStatus = { transition: jest.fn().mockResolvedValue('ord-1') };
    service = new FulfillmentService(
      prisma,
      runner as never,
      orderStatus as never,
    );
    jest
      .spyOn((service as any).logger, 'warn')
      .mockImplementation(() => undefined);
  });

  describe('createForOrder', () => {
    const paid = new Date('2026-12-05T10:00:00Z');

    const orderOf = (items: Array<[string, string]>) =>
      prisma.order.findUnique.mockResolvedValue({
        id: 'ord-1',
        delivery: null,
        orderItems: items.map(([productId, vendorId]) => ({
          productId,
          vendorId,
        })),
      });

    it('an order placed before the ledger (no ledger lines): one drop-off per vendor, due 24 hours after payment', async () => {
      orderOf([
        ['p1', 'v1'],
        ['p2', 'v1'],
        ['p3', 'v2'],
      ]);

      const created = await service.createForOrder('ord-1', paid);

      expect(created).toBe(true);
      const deliveryData = tx.delivery.create.mock.calls[0][0].data;
      expect(deliveryData.orderId).toBe('ord-1');
      expect(deliveryData.trackingToken).toMatch(/^[0-9a-f]{48}$/);
      expect(deliveryData.status).toBe('AWAITING_ITEMS');
      const dropOffs = tx.storeDropOff.createMany.mock.calls[0][0].data;
      expect(dropOffs.map((h: any) => h.vendorId)).toEqual(['v1', 'v2']);
      expect(dropOffs[0].dueAt.toISOString()).toBe('2026-12-06T10:00:00.000Z');
    });

    it('a vendor owes a drop-off only for stock the order took from the vendor’s own pool', async () => {
      orderOf([
        ['p1', 'v1'],
        ['p2', 'v2'],
      ]);
      prisma.stockHistory.findMany.mockResolvedValue([
        { productId: 'p1', pool: 'NUTS_HOUSE' }, // v1's item came from NUTS House
        { productId: 'p2', pool: 'VENDOR' }, // v2's item must be dropped off
      ]);

      await service.createForOrder('ord-1', paid);

      const dropOffs = tx.storeDropOff.createMany.mock.calls[0][0].data;
      expect(dropOffs.map((h: any) => h.vendorId)).toEqual(['v2']);
      expect(tx.delivery.create.mock.calls[0][0].data.status).toBe(
        'AWAITING_ITEMS',
      );
    });

    it('an order that took everything from NUTS House has no drop-offs and is ready to pack at once', async () => {
      orderOf([
        ['p1', 'v1'],
        ['p2', 'v2'],
      ]);
      prisma.stockHistory.findMany.mockResolvedValue([
        { productId: 'p1', pool: 'NUTS_HOUSE' },
        { productId: 'p2', pool: 'NUTS_HOUSE' },
      ]);

      expect(await service.createForOrder('ord-1', paid)).toBe(true);

      expect(tx.storeDropOff.createMany).not.toHaveBeenCalled();
      expect(tx.delivery.create.mock.calls[0][0].data.status).toBe(
        'READY_TO_PACK',
      );
    });

    it('a line split across both pools makes the vendor owe a drop-off for the vendor part', async () => {
      orderOf([['p1', 'v1']]);
      prisma.stockHistory.findMany.mockResolvedValue([
        { productId: 'p1', pool: 'NUTS_HOUSE' },
        { productId: 'p1', pool: 'VENDOR' },
      ]);

      await service.createForOrder('ord-1', paid);

      expect(tx.storeDropOff.createMany.mock.calls[0][0].data).toHaveLength(1);
    });

    it('does nothing when the order already has a delivery', async () => {
      prisma.order.findUnique.mockResolvedValue({
        id: 'ord-1',
        delivery: { id: 'p' },
        orderItems: [{ vendorId: 'v1' }],
      });
      expect(await service.createForOrder('ord-1', paid)).toBe(false);
      expect(runner.runs).toEqual([]);
    });

    it('treats a duplicate-delivery race as already done', async () => {
      prisma.order.findUnique.mockResolvedValue({
        id: 'ord-1',
        delivery: null,
        orderItems: [{ productId: 'p1', vendorId: 'v1' }],
      });
      tx.delivery.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'x',
        }),
      );
      expect(await service.createForOrder('ord-1', paid)).toBe(false);
    });

    it('refuses an order that does not exist', async () => {
      prisma.order.findUnique.mockResolvedValue(null);
      await expect(service.createForOrder('nope')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('vendorMarkDroppedOff', () => {
    const view = {
      id: 'h1',
      status: StoreDropOffStatus.DROPPED_OFF,
      dueAt: new Date(),
      droppedOffAt: new Date(),
      checkedInAt: null,
      checkInNote: null,
      vendor: { id: 'v1', storeName: 'Store' },
      delivery: {
        id: 'p1',
        status: DeliveryStatus.AWAITING_ITEMS,
        order: {
          id: 'o1',
          orderNumber: 'ORD-1',
          orderItems: [
            { vendorId: 'v1', quantity: 2, productSnapshot: { name: 'Shoe' } },
            { vendorId: 'v2', quantity: 1, productSnapshot: { name: 'Bag' } },
          ],
        },
      },
    };

    it('marks the vendor’s own outstanding drop-off as handed over and shows only their items', async () => {
      prisma.storeDropOff.findFirst.mockResolvedValue({
        id: 'h1',
        status: StoreDropOffStatus.AWAITING_DROP_OFF,
      });
      prisma.storeDropOff.findUniqueOrThrow.mockResolvedValue(view);

      const result = await service.vendorMarkDroppedOff('v1', 'h1');

      expect(prisma.storeDropOff.updateMany).toHaveBeenCalledWith({
        where: { id: 'h1', status: StoreDropOffStatus.AWAITING_DROP_OFF },
        data: {
          status: StoreDropOffStatus.DROPPED_OFF,
          droppedOffAt: expect.any(Date),
        },
      });
      expect(result.items).toEqual([{ name: 'Shoe', quantity: 2 }]);
    });

    it('does not find another vendor’s drop-off', async () => {
      prisma.storeDropOff.findFirst.mockResolvedValue(null);
      await expect(
        service.vendorMarkDroppedOff('v9', 'h1'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('refuses a drop-off that was already handed over', async () => {
      prisma.storeDropOff.findFirst.mockResolvedValue({
        id: 'h1',
        status: StoreDropOffStatus.ACCEPTED,
      });
      await expect(
        service.vendorMarkDroppedOff('v1', 'h1'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('reports a lost race as a conflict', async () => {
      prisma.storeDropOff.findFirst.mockResolvedValue({
        id: 'h1',
        status: StoreDropOffStatus.AWAITING_DROP_OFF,
      });
      prisma.storeDropOff.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.vendorMarkDroppedOff('v1', 'h1'),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('nutsHouseCheckIn', () => {
    const accepted = (
      statuses: StoreDropOffStatus[],
      deliveryStatus = DeliveryStatus.AWAITING_ITEMS,
    ) => {
      tx.storeDropOff.findUnique.mockResolvedValue({
        id: 'h1',
        status: StoreDropOffStatus.DROPPED_OFF,
        deliveryId: 'p1',
      });
      tx.delivery.findUniqueOrThrow.mockResolvedValue({
        status: deliveryStatus,
        dropOffs: statuses.map((status) => ({ status })),
      });
      prisma.storeDropOff.findUniqueOrThrow.mockResolvedValue({
        id: 'h1',
        status: StoreDropOffStatus.ACCEPTED,
        dueAt: new Date(),
        droppedOffAt: new Date(),
        checkedInAt: new Date(),
        checkInNote: null,
        vendor: { id: 'v1', storeName: 'S' },
        delivery: {
          id: 'p1',
          status: deliveryStatus,
          order: { id: 'o', orderNumber: 'N', orderItems: [] },
        },
      });
    };

    it('makes the delivery ready to pack when the last drop-off is accepted', async () => {
      accepted([StoreDropOffStatus.ACCEPTED, StoreDropOffStatus.ACCEPTED]);
      await service.nutsHouseCheckIn('h1', 'ACCEPTED', undefined);
      expect(tx.delivery.update).toHaveBeenCalledWith({
        where: { id: 'p1' },
        data: { status: DeliveryStatus.READY_TO_PACK },
      });
    });

    it('leaves the delivery waiting while another vendor has not delivered', async () => {
      accepted([
        StoreDropOffStatus.ACCEPTED,
        StoreDropOffStatus.AWAITING_DROP_OFF,
      ]);
      await service.nutsHouseCheckIn('h1', 'ACCEPTED', undefined);
      expect(tx.delivery.update).not.toHaveBeenCalled();
    });

    it('asks for a reason when items are rejected', async () => {
      tx.storeDropOff.findUnique.mockResolvedValue({
        id: 'h1',
        status: StoreDropOffStatus.DROPPED_OFF,
        deliveryId: 'p1',
      });
      await expect(
        service.nutsHouseCheckIn('h1', 'REJECTED', '  '),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(tx.storeDropOff.updateMany).not.toHaveBeenCalled();
    });

    it('only checks in what was handed over', async () => {
      tx.storeDropOff.findUnique.mockResolvedValue({
        id: 'h1',
        status: StoreDropOffStatus.AWAITING_DROP_OFF,
        deliveryId: 'p1',
      });
      await expect(
        service.nutsHouseCheckIn('h1', 'ACCEPTED', undefined),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('nutsHouseStep', () => {
    it('packs a delivery that is ready, without touching the order', async () => {
      prisma.delivery.findUnique.mockResolvedValue({
        id: 'p1',
        status: DeliveryStatus.READY_TO_PACK,
        orderId: 'o1',
      });
      await service.nutsHouseStep('p1', 'pack');
      expect(prisma.delivery.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'p1', status: DeliveryStatus.READY_TO_PACK },
          data: expect.objectContaining({ status: DeliveryStatus.PACKED }),
        }),
      );
      expect(orderStatus.transition).not.toHaveBeenCalled();
    });

    it('ships the order when a packed delivery goes out, and delivers it on arrival', async () => {
      prisma.delivery.findUnique.mockResolvedValueOnce({
        id: 'p1',
        status: DeliveryStatus.PACKED,
        orderId: 'o1',
      });
      await service.nutsHouseStep('p1', 'dispatch');
      expect(orderStatus.transition).toHaveBeenLastCalledWith(
        expect.objectContaining({
          orderId: 'o1',
          nextStatus: OrderStatus.SHIPPED,
        }),
      );

      prisma.delivery.findUnique.mockResolvedValueOnce({
        id: 'p1',
        status: DeliveryStatus.OUT_FOR_DELIVERY,
        orderId: 'o1',
      });
      await service.nutsHouseStep('p1', 'deliver');
      expect(orderStatus.transition).toHaveBeenLastCalledWith(
        expect.objectContaining({
          orderId: 'o1',
          nextStatus: OrderStatus.DELIVERED,
        }),
      );
    });

    it('refuses a step out of order', async () => {
      prisma.delivery.findUnique.mockResolvedValue({
        id: 'p1',
        status: DeliveryStatus.AWAITING_ITEMS,
        orderId: 'o1',
      });
      await expect(
        service.nutsHouseStep('p1', 'dispatch'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.delivery.updateMany).not.toHaveBeenCalled();
    });

    it('repeating a step that already happened only re-applies the order status', async () => {
      prisma.delivery.findUnique.mockResolvedValue({
        id: 'p1',
        status: DeliveryStatus.OUT_FOR_DELIVERY,
        orderId: 'o1',
      });
      await service.nutsHouseStep('p1', 'dispatch');
      expect(prisma.delivery.updateMany).not.toHaveBeenCalled();
      expect(orderStatus.transition).toHaveBeenCalledWith(
        expect.objectContaining({ nextStatus: OrderStatus.SHIPPED }),
      );
    });

    it('reports a lost race as a conflict', async () => {
      prisma.delivery.findUnique.mockResolvedValue({
        id: 'p1',
        status: DeliveryStatus.READY_TO_PACK,
        orderId: 'o1',
      });
      prisma.delivery.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.nutsHouseStep('p1', 'pack')).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });

  describe('forCustomer', () => {
    it('tells the customer only the status, the times and whether it is delayed, never which store or why', async () => {
      prisma.delivery.findFirst = jest.fn().mockResolvedValue({
        status: DeliveryStatus.AWAITING_ITEMS,
        packedAt: null,
        dispatchedAt: null,
        deliveredAt: null,
        dropOffs: [{ status: StoreDropOffStatus.LATE }],
      });

      const view = await service.forCustomer('u1', 'o1');

      expect(view).toEqual({
        status: DeliveryStatus.AWAITING_ITEMS,
        packedAt: null,
        dispatchedAt: null,
        deliveredAt: null,
        delayed: true,
      });
      expect(JSON.stringify(view)).not.toMatch(/store|vendor|NUTS House|drop/i);
    });

    it('does not show another customer\u2019s delivery', async () => {
      prisma.delivery.findFirst = jest.fn().mockResolvedValue(null);
      await expect(service.forCustomer('u2', 'o1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.delivery.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { orderId: 'o1', order: { userId: 'u2' } },
        }),
      );
    });
  });

  describe('markLateDropOffs', () => {
    it('marks past-due awaiting drop-offs late and says how many', async () => {
      const now = new Date('2026-12-05T12:00:00Z');
      prisma.storeDropOff.findMany.mockResolvedValue([
        {
          id: 'a',
          status: StoreDropOffStatus.AWAITING_DROP_OFF,
          dueAt: new Date('2026-12-05T10:00:00Z'),
        },
        {
          id: 'b',
          status: StoreDropOffStatus.AWAITING_DROP_OFF,
          dueAt: new Date('2026-12-05T13:00:00Z'),
        },
      ]);
      prisma.storeDropOff.updateMany.mockResolvedValue({ count: 1 });

      expect(await service.markLateDropOffs(now)).toBe(1);
      expect(prisma.storeDropOff.updateMany).toHaveBeenCalledWith({
        where: {
          id: { in: ['a'] },
          status: StoreDropOffStatus.AWAITING_DROP_OFF,
        },
        data: { status: StoreDropOffStatus.LATE, lateAt: now },
      });
    });

    it('does nothing when nothing is late', async () => {
      expect(await service.markLateDropOffs(new Date())).toBe(0);
      expect(prisma.storeDropOff.updateMany).not.toHaveBeenCalled();
    });
  });
});
