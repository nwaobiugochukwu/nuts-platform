import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  HandoverStatus,
  OrderStatus,
  ParcelStatus,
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
      parcel: {
        create: jest.fn().mockResolvedValue({ id: 'parcel-1' }),
        findUniqueOrThrow: jest.fn(),
        update: jest.fn(),
      },
      parcelHandover: {
        createMany: jest.fn(),
        findUnique: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    prisma = {
      order: { findUnique: jest.fn() },
      parcel: {
        findUnique: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      parcelHandover: {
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

    it('creates one parcel and one handover per vendor, due 24 hours after payment', async () => {
      prisma.order.findUnique.mockResolvedValue({
        id: 'ord-1',
        parcel: null,
        orderItems: [
          { vendorId: 'v1' },
          { vendorId: 'v1' },
          { vendorId: 'v2' },
        ],
      });

      const created = await service.createForOrder('ord-1', paid);

      expect(created).toBe(true);
      const parcelData = tx.parcel.create.mock.calls[0][0].data;
      expect(parcelData.orderId).toBe('ord-1');
      expect(parcelData.trackingToken).toMatch(/^[0-9a-f]{48}$/);
      const handovers = tx.parcelHandover.createMany.mock.calls[0][0].data;
      expect(handovers.map((h: any) => h.vendorId)).toEqual(['v1', 'v2']);
      expect(handovers[0].dueAt.toISOString()).toBe('2026-12-06T10:00:00.000Z');
    });

    it('does nothing when the order already has a parcel', async () => {
      prisma.order.findUnique.mockResolvedValue({
        id: 'ord-1',
        parcel: { id: 'p' },
        orderItems: [{ vendorId: 'v1' }],
      });
      expect(await service.createForOrder('ord-1', paid)).toBe(false);
      expect(runner.runs).toEqual([]);
    });

    it('treats a duplicate-parcel race as already done', async () => {
      prisma.order.findUnique.mockResolvedValue({
        id: 'ord-1',
        parcel: null,
        orderItems: [{ vendorId: 'v1' }],
      });
      tx.parcel.create.mockRejectedValue(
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

  describe('vendorHandOver', () => {
    const view = {
      id: 'h1',
      status: HandoverStatus.HANDED_OVER,
      dueAt: new Date(),
      handedOverAt: new Date(),
      checkedInAt: null,
      checkInNote: null,
      vendor: { id: 'v1', storeName: 'Store' },
      parcel: {
        id: 'p1',
        status: ParcelStatus.AWAITING_ITEMS,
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

    it('marks the vendor’s own outstanding handover as handed over and shows only their items', async () => {
      prisma.parcelHandover.findFirst.mockResolvedValue({
        id: 'h1',
        status: HandoverStatus.AWAITING_HANDOVER,
      });
      prisma.parcelHandover.findUniqueOrThrow.mockResolvedValue(view);

      const result = await service.vendorHandOver('v1', 'h1');

      expect(prisma.parcelHandover.updateMany).toHaveBeenCalledWith({
        where: { id: 'h1', status: HandoverStatus.AWAITING_HANDOVER },
        data: {
          status: HandoverStatus.HANDED_OVER,
          handedOverAt: expect.any(Date),
        },
      });
      expect(result.items).toEqual([{ name: 'Shoe', quantity: 2 }]);
    });

    it('does not find another vendor’s handover', async () => {
      prisma.parcelHandover.findFirst.mockResolvedValue(null);
      await expect(service.vendorHandOver('v9', 'h1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('refuses a handover that was already handed over', async () => {
      prisma.parcelHandover.findFirst.mockResolvedValue({
        id: 'h1',
        status: HandoverStatus.ACCEPTED,
      });
      await expect(service.vendorHandOver('v1', 'h1')).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('reports a lost race as a conflict', async () => {
      prisma.parcelHandover.findFirst.mockResolvedValue({
        id: 'h1',
        status: HandoverStatus.AWAITING_HANDOVER,
      });
      prisma.parcelHandover.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.vendorHandOver('v1', 'h1')).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });

  describe('hubCheckIn', () => {
    const accepted = (
      statuses: HandoverStatus[],
      parcelStatus = ParcelStatus.AWAITING_ITEMS,
    ) => {
      tx.parcelHandover.findUnique.mockResolvedValue({
        id: 'h1',
        status: HandoverStatus.HANDED_OVER,
        parcelId: 'p1',
      });
      tx.parcel.findUniqueOrThrow.mockResolvedValue({
        status: parcelStatus,
        handovers: statuses.map((status) => ({ status })),
      });
      prisma.parcelHandover.findUniqueOrThrow.mockResolvedValue({
        id: 'h1',
        status: HandoverStatus.ACCEPTED,
        dueAt: new Date(),
        handedOverAt: new Date(),
        checkedInAt: new Date(),
        checkInNote: null,
        vendor: { id: 'v1', storeName: 'S' },
        parcel: {
          id: 'p1',
          status: parcelStatus,
          order: { id: 'o', orderNumber: 'N', orderItems: [] },
        },
      });
    };

    it('makes the parcel ready to pack when the last handover is accepted', async () => {
      accepted([HandoverStatus.ACCEPTED, HandoverStatus.ACCEPTED]);
      await service.hubCheckIn('h1', 'ACCEPTED', undefined);
      expect(tx.parcel.update).toHaveBeenCalledWith({
        where: { id: 'p1' },
        data: { status: ParcelStatus.READY_TO_PACK },
      });
    });

    it('leaves the parcel waiting while another vendor has not delivered', async () => {
      accepted([HandoverStatus.ACCEPTED, HandoverStatus.AWAITING_HANDOVER]);
      await service.hubCheckIn('h1', 'ACCEPTED', undefined);
      expect(tx.parcel.update).not.toHaveBeenCalled();
    });

    it('asks for a reason when items are rejected', async () => {
      tx.parcelHandover.findUnique.mockResolvedValue({
        id: 'h1',
        status: HandoverStatus.HANDED_OVER,
        parcelId: 'p1',
      });
      await expect(
        service.hubCheckIn('h1', 'REJECTED', '  '),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(tx.parcelHandover.updateMany).not.toHaveBeenCalled();
    });

    it('only checks in what was handed over', async () => {
      tx.parcelHandover.findUnique.mockResolvedValue({
        id: 'h1',
        status: HandoverStatus.AWAITING_HANDOVER,
        parcelId: 'p1',
      });
      await expect(
        service.hubCheckIn('h1', 'ACCEPTED', undefined),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('hubStep', () => {
    it('packs a parcel that is ready, without touching the order', async () => {
      prisma.parcel.findUnique.mockResolvedValue({
        id: 'p1',
        status: ParcelStatus.READY_TO_PACK,
        orderId: 'o1',
      });
      await service.hubStep('p1', 'pack');
      expect(prisma.parcel.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'p1', status: ParcelStatus.READY_TO_PACK },
          data: expect.objectContaining({ status: ParcelStatus.PACKED }),
        }),
      );
      expect(orderStatus.transition).not.toHaveBeenCalled();
    });

    it('ships the order when a packed parcel goes out, and delivers it on arrival', async () => {
      prisma.parcel.findUnique.mockResolvedValueOnce({
        id: 'p1',
        status: ParcelStatus.PACKED,
        orderId: 'o1',
      });
      await service.hubStep('p1', 'dispatch');
      expect(orderStatus.transition).toHaveBeenLastCalledWith(
        expect.objectContaining({
          orderId: 'o1',
          nextStatus: OrderStatus.SHIPPED,
        }),
      );

      prisma.parcel.findUnique.mockResolvedValueOnce({
        id: 'p1',
        status: ParcelStatus.OUT_FOR_DELIVERY,
        orderId: 'o1',
      });
      await service.hubStep('p1', 'deliver');
      expect(orderStatus.transition).toHaveBeenLastCalledWith(
        expect.objectContaining({
          orderId: 'o1',
          nextStatus: OrderStatus.DELIVERED,
        }),
      );
    });

    it('refuses a step out of order', async () => {
      prisma.parcel.findUnique.mockResolvedValue({
        id: 'p1',
        status: ParcelStatus.AWAITING_ITEMS,
        orderId: 'o1',
      });
      await expect(service.hubStep('p1', 'dispatch')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.parcel.updateMany).not.toHaveBeenCalled();
    });

    it('repeating a step that already happened only re-applies the order status', async () => {
      prisma.parcel.findUnique.mockResolvedValue({
        id: 'p1',
        status: ParcelStatus.OUT_FOR_DELIVERY,
        orderId: 'o1',
      });
      await service.hubStep('p1', 'dispatch');
      expect(prisma.parcel.updateMany).not.toHaveBeenCalled();
      expect(orderStatus.transition).toHaveBeenCalledWith(
        expect.objectContaining({ nextStatus: OrderStatus.SHIPPED }),
      );
    });

    it('reports a lost race as a conflict', async () => {
      prisma.parcel.findUnique.mockResolvedValue({
        id: 'p1',
        status: ParcelStatus.READY_TO_PACK,
        orderId: 'o1',
      });
      prisma.parcel.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.hubStep('p1', 'pack')).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });

  describe('markLateHandovers', () => {
    it('marks past-due awaiting handovers late and says how many', async () => {
      const now = new Date('2026-12-05T12:00:00Z');
      prisma.parcelHandover.findMany.mockResolvedValue([
        {
          id: 'a',
          status: HandoverStatus.AWAITING_HANDOVER,
          dueAt: new Date('2026-12-05T10:00:00Z'),
        },
        {
          id: 'b',
          status: HandoverStatus.AWAITING_HANDOVER,
          dueAt: new Date('2026-12-05T13:00:00Z'),
        },
      ]);
      prisma.parcelHandover.updateMany.mockResolvedValue({ count: 1 });

      expect(await service.markLateHandovers(now)).toBe(1);
      expect(prisma.parcelHandover.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['a'] }, status: HandoverStatus.AWAITING_HANDOVER },
        data: { status: HandoverStatus.LATE, lateAt: now },
      });
    });

    it('does nothing when nothing is late', async () => {
      expect(await service.markLateHandovers(new Date())).toBe(0);
      expect(prisma.parcelHandover.updateMany).not.toHaveBeenCalled();
    });
  });
});
