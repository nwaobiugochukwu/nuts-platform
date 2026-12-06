import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import {
  StoreDropOffStatus,
  DeliveryStatus,
  Prisma,
  StockMovementReason,
  StockPool,
} from '@prisma/client';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { OrderStatusService } from '@api/modules/orders/services/order-status.service';
import {
  canNutsHouseCheckIn,
  canVendorDropOff,
  dropOffDueAt,
  NUTS_HOUSE_DELIVERY_STEPS,
  isDeliveryDelayed,
  isLate,
  orderStatusForDelivery,
  deliveryStatusFromDropOffs,
  type NutsHouseDeliveryStep,
} from '../utils/fulfillment-status.util';

/** What a drop-off looks like to the vendor and NUTS House. */
const dropOffSelect = {
  id: true,
  status: true,
  dueAt: true,
  droppedOffAt: true,
  checkedInAt: true,
  checkInNote: true,
  vendor: { select: { id: true, storeName: true } },
  delivery: {
    select: {
      id: true,
      status: true,
      order: {
        select: {
          id: true,
          orderNumber: true,
          orderItems: {
            select: {
              vendorId: true,
              quantity: true,
              productSnapshot: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.StoreDropOffSelect;

type DropOffRow = Prisma.StoreDropOffGetPayload<{
  select: typeof dropOffSelect;
}>;

function toDropOffView(row: DropOffRow) {
  const items = row.delivery.order.orderItems
    .filter((item) => item.vendorId === row.vendor.id)
    .map((item) => {
      const snapshot = item.productSnapshot as { name?: string } | null;
      return { name: snapshot?.name ?? 'Item', quantity: item.quantity };
    });
  return {
    id: row.id,
    status: row.status,
    dueAt: row.dueAt,
    droppedOffAt: row.droppedOffAt,
    checkedInAt: row.checkedInAt,
    note: row.checkInNote,
    vendor: row.vendor,
    deliveryId: row.delivery.id,
    deliveryStatus: row.delivery.status,
    orderId: row.delivery.order.id,
    orderNumber: row.delivery.order.orderNumber,
    items,
  };
}

/**
 * Fulfillment: one delivery per paid order, one drop-off per vendor on it. Vendors hand their items to
 * NUTS House, NUTS House checks them in, packs, dispatches and delivers; the order status follows the delivery
 * (see `fulfillment-status.util.ts`). Everything that changes a drop-off or a delivery is a conditional
 * update inside a transaction, so two people acting at once cannot both win.
 */
@Injectable()
export class FulfillmentService {
  private readonly logger = new Logger(FulfillmentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly transactions: TransactionRunnerService,
    private readonly orderStatus: OrderStatusService,
  ) {}

  /** Creates the delivery and the drop-offs for a paid order. Safe to call again: an order has one delivery. */
  async createForOrder(orderId: string, paidAt = new Date()): Promise<boolean> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        delivery: { select: { id: true } },
        orderItems: { select: { productId: true, vendorId: true } },
      },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (order.delivery) return false;
    if (order.orderItems.length === 0) return false;

    // A vendor owes NUTS House a drop-off only for stock the order took from the vendor's own pool. The order's
    // ledger lines say which pool each unit came from; an order placed before the ledger has none, so every
    // vendor on it owes a drop-off, as before.
    const taken = await this.prisma.stockHistory.findMany({
      where: { orderId, reason: StockMovementReason.ORDER_PLACED },
      select: { productId: true, pool: true },
    });
    const vendorByProduct = new Map(
      order.orderItems.map((item) => [item.productId, item.vendorId]),
    );
    const vendorIds =
      taken.length === 0
        ? [...new Set(order.orderItems.map((i) => i.vendorId))]
        : [
            ...new Set(
              taken
                .filter((line) => line.pool === StockPool.VENDOR)
                .map((line) => vendorByProduct.get(line.productId))
                .filter((id): id is string => Boolean(id)),
            ),
          ];

    try {
      await this.transactions.run(
        async (ctx) => {
          const delivery = await ctx.tx.delivery.create({
            data: {
              orderId,
              trackingToken: randomBytes(24).toString('hex'),
              // Everything came from NUTS House's own stock: nothing to wait for.
              status:
                vendorIds.length === 0
                  ? DeliveryStatus.READY_TO_PACK
                  : DeliveryStatus.AWAITING_ITEMS,
            },
            select: { id: true },
          });
          if (vendorIds.length > 0) {
            await ctx.tx.storeDropOff.createMany({
              data: vendorIds.map((vendorId) => ({
                deliveryId: delivery.id,
                vendorId,
                dueAt: dropOffDueAt(paidAt),
              })),
            });
          }
        },
        { name: 'fulfillment.create-delivery' },
      );
      return true;
    } catch (error) {
      // Another delivery of the same event created it first.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return false;
      }
      throw error;
    }
  }

  // ---------------------------------------------------------------------------
  // Vendors
  // ---------------------------------------------------------------------------

  async listForVendor(vendorId: string, status?: StoreDropOffStatus) {
    const rows = await this.prisma.storeDropOff.findMany({
      where: { vendorId, ...(status ? { status } : {}) },
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
      take: 100,
      select: dropOffSelect,
    });
    return rows.map(toDropOffView);
  }

  /** The vendor says the items are at NUTS House. NUTS House still has to check them in. */
  async vendorMarkDroppedOff(vendorId: string, dropOffId: string) {
    const dropOff = await this.prisma.storeDropOff.findFirst({
      where: { id: dropOffId, vendorId },
      select: { id: true, status: true },
    });
    if (!dropOff) throw new NotFoundException('Drop-off not found');
    if (!canVendorDropOff(dropOff.status)) {
      throw new BadRequestException(
        'These items were already handed over or have been dealt with.',
      );
    }

    const updated = await this.prisma.storeDropOff.updateMany({
      where: { id: dropOffId, status: dropOff.status },
      data: {
        status: StoreDropOffStatus.DROPPED_OFF,
        droppedOffAt: new Date(),
      },
    });
    if (updated.count !== 1) {
      throw new ConflictException(
        'This drop-off just changed. Refresh and retry.',
      );
    }
    return this.viewDropOff(dropOffId);
  }

  // ---------------------------------------------------------------------------
  // NUTS House
  // ---------------------------------------------------------------------------

  /** Everything NUTS House is waiting for or has to act on, oldest due first. */
  async inbound(status?: StoreDropOffStatus) {
    const rows = await this.prisma.storeDropOff.findMany({
      where: {
        status: status ?? {
          in: [
            StoreDropOffStatus.AWAITING_DROP_OFF,
            StoreDropOffStatus.LATE,
            StoreDropOffStatus.DROPPED_OFF,
            StoreDropOffStatus.REJECTED,
          ],
        },
        delivery: { status: DeliveryStatus.AWAITING_ITEMS },
      },
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
      take: 200,
      select: dropOffSelect,
    });
    return rows.map(toDropOffView);
  }

  /** Deliveries NUTS House can pack, dispatch or deliver. */
  async deliveries(status: DeliveryStatus) {
    const deliveries = await this.prisma.delivery.findMany({
      where: { status },
      orderBy: { createdAt: 'asc' },
      take: 200,
      select: {
        id: true,
        status: true,
        packedAt: true,
        dispatchedAt: true,
        deliveredAt: true,
        order: {
          select: { id: true, orderNumber: true, shippingAddress: true },
        },
        dropOffs: { select: { vendor: { select: { storeName: true } } } },
      },
    });
    return deliveries.map((p) => ({
      id: p.id,
      status: p.status,
      packedAt: p.packedAt,
      dispatchedAt: p.dispatchedAt,
      deliveredAt: p.deliveredAt,
      orderId: p.order.id,
      orderNumber: p.order.orderNumber,
      shippingAddress: p.order.shippingAddress,
      vendors: p.dropOffs.map((h) => h.vendor.storeName),
    }));
  }

  /** NUTS House looks at the items and accepts or rejects them. Everything accepted makes the delivery ready to pack. */
  async nutsHouseCheckIn(
    dropOffId: string,
    result: 'ACCEPTED' | 'REJECTED',
    note: string | undefined,
  ) {
    await this.transactions.run(
      async (ctx) => {
        const dropOff = await ctx.tx.storeDropOff.findUnique({
          where: { id: dropOffId },
          select: { id: true, status: true, deliveryId: true },
        });
        if (!dropOff) throw new NotFoundException('Drop-off not found');
        if (!canNutsHouseCheckIn(dropOff.status)) {
          throw new BadRequestException(
            'Only items the vendor has handed over can be checked in.',
          );
        }
        if (result === 'REJECTED' && !note?.trim()) {
          throw new BadRequestException('Say why the items were rejected.');
        }

        const updated = await ctx.tx.storeDropOff.updateMany({
          where: { id: dropOffId, status: StoreDropOffStatus.DROPPED_OFF },
          data: {
            status:
              result === 'ACCEPTED'
                ? StoreDropOffStatus.ACCEPTED
                : StoreDropOffStatus.REJECTED,
            checkedInAt: new Date(),
            checkInNote: note?.trim() || null,
          },
        });
        if (updated.count !== 1) {
          throw new ConflictException(
            'This drop-off just changed. Refresh and retry.',
          );
        }

        const delivery = await ctx.tx.delivery.findUniqueOrThrow({
          where: { id: dropOff.deliveryId },
          select: { status: true, dropOffs: { select: { status: true } } },
        });
        const next = deliveryStatusFromDropOffs(
          delivery.status,
          delivery.dropOffs,
        );
        if (next !== delivery.status) {
          await ctx.tx.delivery.update({
            where: { id: dropOff.deliveryId },
            data: { status: next },
          });
        }
      },
      { name: 'fulfillment.check-in' },
    );
    return this.viewDropOff(dropOffId);
  }

  /**
   * Pack, dispatch or deliver a delivery. Idempotent: repeating a step that already happened only makes
   * sure the order status caught up, which is how a failed order update is recovered by retrying.
   */
  async nutsHouseStep(deliveryId: string, step: NutsHouseDeliveryStep) {
    const rule = NUTS_HOUSE_DELIVERY_STEPS[step];
    const delivery = await this.prisma.delivery.findUnique({
      where: { id: deliveryId },
      select: { id: true, status: true, orderId: true },
    });
    if (!delivery) throw new NotFoundException('Delivery not found');

    const alreadyThere = delivery.status === rule.to;
    if (!alreadyThere) {
      if (!(rule.from as readonly DeliveryStatus[]).includes(delivery.status)) {
        throw new BadRequestException(
          `A delivery that is ${delivery.status.toLowerCase().replace(/_/g, ' ')} cannot be ${step === 'pack' ? 'packed' : step === 'dispatch' ? 'sent out' : 'delivered'}.`,
        );
      }
      const now = new Date();
      const updated = await this.prisma.delivery.updateMany({
        where: { id: deliveryId, status: delivery.status },
        data: {
          status: rule.to,
          ...(step === 'pack' ? { packedAt: now } : {}),
          ...(step === 'dispatch' ? { dispatchedAt: now } : {}),
          ...(step === 'deliver' ? { deliveredAt: now } : {}),
        },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'This delivery just changed. Refresh and retry.',
        );
      }
    }

    const nextOrderStatus = orderStatusForDelivery(rule.to);
    if (nextOrderStatus) {
      await this.orderStatus.transition({
        orderId: delivery.orderId,
        nextStatus: nextOrderStatus,
        note: `Delivery ${rule.to.toLowerCase().replace(/_/g, ' ')}`,
      });
    }
    return { id: deliveryId, status: rule.to };
  }

  /** Marks drop-offs that are past their due time as late. Run by a schedule; returns how many. */
  async markLateDropOffs(now = new Date()): Promise<number> {
    const due = await this.prisma.storeDropOff.findMany({
      where: {
        status: StoreDropOffStatus.AWAITING_DROP_OFF,
        dueAt: { lt: now },
      },
      select: { id: true, status: true, dueAt: true },
      take: 500,
    });
    const ids = due.filter((h) => isLate(h, now)).map((h) => h.id);
    if (ids.length === 0) return 0;
    const result = await this.prisma.storeDropOff.updateMany({
      where: { id: { in: ids }, status: StoreDropOffStatus.AWAITING_DROP_OFF },
      data: { status: StoreDropOffStatus.LATE, lateAt: now },
    });
    if (result.count > 0) {
      this.logger.warn(`${result.count} dropOff(s) are past their due time`);
    }
    return result.count;
  }

  // ---------------------------------------------------------------------------
  // The customer
  // ---------------------------------------------------------------------------

  /** The order's delivery for its owner: where it is and what each vendor has done. */
  async forCustomer(userId: string, orderId: string) {
    const delivery = await this.prisma.delivery.findFirst({
      where: { orderId, order: { userId } },
      select: {
        status: true,
        packedAt: true,
        dispatchedAt: true,
        deliveredAt: true,
        // Only used to say whether something is running late; where an item came from is never sent.
        dropOffs: { select: { status: true } },
      },
    });
    if (!delivery)
      throw new NotFoundException('No delivery for this order yet');
    return {
      status: delivery.status,
      packedAt: delivery.packedAt,
      dispatchedAt: delivery.dispatchedAt,
      deliveredAt: delivery.deliveredAt,
      delayed: isDeliveryDelayed(delivery.status, delivery.dropOffs),
    };
  }

  private async viewDropOff(id: string) {
    const row = await this.prisma.storeDropOff.findUniqueOrThrow({
      where: { id },
      select: dropOffSelect,
    });
    return toDropOffView(row);
  }
}
