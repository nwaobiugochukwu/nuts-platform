import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { HandoverStatus, ParcelStatus, Prisma } from '@prisma/client';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { OrderStatusService } from '@api/modules/orders/services/order-status.service';
import {
  canHubCheckIn,
  canVendorHandOver,
  handoverDueAt,
  HUB_PARCEL_STEPS,
  isLate,
  orderStatusForParcel,
  parcelStatusFromHandovers,
  type HubParcelStep,
} from '../utils/fulfillment-status.util';

/** What a handover looks like to the vendor and the hub. */
const handoverSelect = {
  id: true,
  status: true,
  dueAt: true,
  handedOverAt: true,
  checkedInAt: true,
  checkInNote: true,
  vendor: { select: { id: true, storeName: true } },
  parcel: {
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
} satisfies Prisma.ParcelHandoverSelect;

type HandoverRow = Prisma.ParcelHandoverGetPayload<{
  select: typeof handoverSelect;
}>;

function toHandoverView(row: HandoverRow) {
  const items = row.parcel.order.orderItems
    .filter((item) => item.vendorId === row.vendor.id)
    .map((item) => {
      const snapshot = item.productSnapshot as { name?: string } | null;
      return { name: snapshot?.name ?? 'Item', quantity: item.quantity };
    });
  return {
    id: row.id,
    status: row.status,
    dueAt: row.dueAt,
    handedOverAt: row.handedOverAt,
    checkedInAt: row.checkedInAt,
    note: row.checkInNote,
    vendor: row.vendor,
    parcelId: row.parcel.id,
    parcelStatus: row.parcel.status,
    orderId: row.parcel.order.id,
    orderNumber: row.parcel.order.orderNumber,
    items,
  };
}

/**
 * Fulfillment: one parcel per paid order, one handover per vendor on it. Vendors hand their items to
 * the hub, the hub checks them in, packs, dispatches and delivers; the order status follows the parcel
 * (see `fulfillment-status.util.ts`). Everything that changes a handover or a parcel is a conditional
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

  /** Creates the parcel and the handovers for a paid order. Safe to call again: an order has one parcel. */
  async createForOrder(orderId: string, paidAt = new Date()): Promise<boolean> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        parcel: { select: { id: true } },
        orderItems: { select: { vendorId: true } },
      },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (order.parcel) return false;

    const vendorIds = [...new Set(order.orderItems.map((i) => i.vendorId))];
    if (vendorIds.length === 0) return false;

    try {
      await this.transactions.run(
        async (ctx) => {
          const parcel = await ctx.tx.parcel.create({
            data: {
              orderId,
              trackingToken: randomBytes(24).toString('hex'),
            },
            select: { id: true },
          });
          await ctx.tx.parcelHandover.createMany({
            data: vendorIds.map((vendorId) => ({
              parcelId: parcel.id,
              vendorId,
              dueAt: handoverDueAt(paidAt),
            })),
          });
        },
        { name: 'fulfillment.create-parcel' },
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

  async listForVendor(vendorId: string, status?: HandoverStatus) {
    const rows = await this.prisma.parcelHandover.findMany({
      where: { vendorId, ...(status ? { status } : {}) },
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
      take: 100,
      select: handoverSelect,
    });
    return rows.map(toHandoverView);
  }

  /** The vendor says the items are at the hub. The hub still has to check them in. */
  async vendorHandOver(vendorId: string, handoverId: string) {
    const handover = await this.prisma.parcelHandover.findFirst({
      where: { id: handoverId, vendorId },
      select: { id: true, status: true },
    });
    if (!handover) throw new NotFoundException('Handover not found');
    if (!canVendorHandOver(handover.status)) {
      throw new BadRequestException(
        'These items were already handed over or have been dealt with.',
      );
    }

    const updated = await this.prisma.parcelHandover.updateMany({
      where: { id: handoverId, status: handover.status },
      data: { status: HandoverStatus.HANDED_OVER, handedOverAt: new Date() },
    });
    if (updated.count !== 1) {
      throw new ConflictException(
        'This handover just changed. Refresh and retry.',
      );
    }
    return this.viewHandover(handoverId);
  }

  // ---------------------------------------------------------------------------
  // The hub
  // ---------------------------------------------------------------------------

  /** Everything the hub is waiting for or has to act on, oldest due first. */
  async inbound(status?: HandoverStatus) {
    const rows = await this.prisma.parcelHandover.findMany({
      where: {
        status: status ?? {
          in: [
            HandoverStatus.AWAITING_HANDOVER,
            HandoverStatus.LATE,
            HandoverStatus.HANDED_OVER,
            HandoverStatus.REJECTED,
          ],
        },
        parcel: { status: ParcelStatus.AWAITING_ITEMS },
      },
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
      take: 200,
      select: handoverSelect,
    });
    return rows.map(toHandoverView);
  }

  /** Parcels the hub can pack, dispatch or deliver. */
  async parcels(status: ParcelStatus) {
    const parcels = await this.prisma.parcel.findMany({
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
        handovers: { select: { vendor: { select: { storeName: true } } } },
      },
    });
    return parcels.map((p) => ({
      id: p.id,
      status: p.status,
      packedAt: p.packedAt,
      dispatchedAt: p.dispatchedAt,
      deliveredAt: p.deliveredAt,
      orderId: p.order.id,
      orderNumber: p.order.orderNumber,
      shippingAddress: p.order.shippingAddress,
      vendors: p.handovers.map((h) => h.vendor.storeName),
    }));
  }

  /** The hub looks at the items and accepts or rejects them. Everything accepted makes the parcel ready to pack. */
  async hubCheckIn(
    handoverId: string,
    result: 'ACCEPTED' | 'REJECTED',
    note: string | undefined,
  ) {
    await this.transactions.run(
      async (ctx) => {
        const handover = await ctx.tx.parcelHandover.findUnique({
          where: { id: handoverId },
          select: { id: true, status: true, parcelId: true },
        });
        if (!handover) throw new NotFoundException('Handover not found');
        if (!canHubCheckIn(handover.status)) {
          throw new BadRequestException(
            'Only items the vendor has handed over can be checked in.',
          );
        }
        if (result === 'REJECTED' && !note?.trim()) {
          throw new BadRequestException('Say why the items were rejected.');
        }

        const updated = await ctx.tx.parcelHandover.updateMany({
          where: { id: handoverId, status: HandoverStatus.HANDED_OVER },
          data: {
            status:
              result === 'ACCEPTED'
                ? HandoverStatus.ACCEPTED
                : HandoverStatus.REJECTED,
            checkedInAt: new Date(),
            checkInNote: note?.trim() || null,
          },
        });
        if (updated.count !== 1) {
          throw new ConflictException(
            'This handover just changed. Refresh and retry.',
          );
        }

        const parcel = await ctx.tx.parcel.findUniqueOrThrow({
          where: { id: handover.parcelId },
          select: { status: true, handovers: { select: { status: true } } },
        });
        const next = parcelStatusFromHandovers(parcel.status, parcel.handovers);
        if (next !== parcel.status) {
          await ctx.tx.parcel.update({
            where: { id: handover.parcelId },
            data: { status: next },
          });
        }
      },
      { name: 'fulfillment.check-in' },
    );
    return this.viewHandover(handoverId);
  }

  /**
   * Pack, dispatch or deliver a parcel. Idempotent: repeating a step that already happened only makes
   * sure the order status caught up, which is how a failed order update is recovered by retrying.
   */
  async hubStep(parcelId: string, step: HubParcelStep) {
    const rule = HUB_PARCEL_STEPS[step];
    const parcel = await this.prisma.parcel.findUnique({
      where: { id: parcelId },
      select: { id: true, status: true, orderId: true },
    });
    if (!parcel) throw new NotFoundException('Parcel not found');

    const alreadyThere = parcel.status === rule.to;
    if (!alreadyThere) {
      if (!(rule.from as readonly ParcelStatus[]).includes(parcel.status)) {
        throw new BadRequestException(
          `A parcel that is ${parcel.status.toLowerCase().replace(/_/g, ' ')} cannot be ${step === 'pack' ? 'packed' : step === 'dispatch' ? 'sent out' : 'delivered'}.`,
        );
      }
      const now = new Date();
      const updated = await this.prisma.parcel.updateMany({
        where: { id: parcelId, status: parcel.status },
        data: {
          status: rule.to,
          ...(step === 'pack' ? { packedAt: now } : {}),
          ...(step === 'dispatch' ? { dispatchedAt: now } : {}),
          ...(step === 'deliver' ? { deliveredAt: now } : {}),
        },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'This parcel just changed. Refresh and retry.',
        );
      }
    }

    const nextOrderStatus = orderStatusForParcel(rule.to);
    if (nextOrderStatus) {
      await this.orderStatus.transition({
        orderId: parcel.orderId,
        nextStatus: nextOrderStatus,
        note: `Parcel ${rule.to.toLowerCase().replace(/_/g, ' ')}`,
      });
    }
    return { id: parcelId, status: rule.to };
  }

  /** Marks handovers that are past their due time as late. Run by a schedule; returns how many. */
  async markLateHandovers(now = new Date()): Promise<number> {
    const due = await this.prisma.parcelHandover.findMany({
      where: {
        status: HandoverStatus.AWAITING_HANDOVER,
        dueAt: { lt: now },
      },
      select: { id: true, status: true, dueAt: true },
      take: 500,
    });
    const ids = due.filter((h) => isLate(h, now)).map((h) => h.id);
    if (ids.length === 0) return 0;
    const result = await this.prisma.parcelHandover.updateMany({
      where: { id: { in: ids }, status: HandoverStatus.AWAITING_HANDOVER },
      data: { status: HandoverStatus.LATE, lateAt: now },
    });
    if (result.count > 0) {
      this.logger.warn(`${result.count} handover(s) are past their due time`);
    }
    return result.count;
  }

  // ---------------------------------------------------------------------------
  // The customer
  // ---------------------------------------------------------------------------

  /** The order's parcel for its owner: where it is and what each vendor has done. */
  async forCustomer(userId: string, orderId: string) {
    const parcel = await this.prisma.parcel.findFirst({
      where: { orderId, order: { userId } },
      select: {
        status: true,
        packedAt: true,
        dispatchedAt: true,
        deliveredAt: true,
        handovers: {
          orderBy: { createdAt: 'asc' },
          select: {
            status: true,
            dueAt: true,
            checkedInAt: true,
            vendor: { select: { storeName: true } },
          },
        },
      },
    });
    if (!parcel) throw new NotFoundException('No parcel for this order yet');
    return {
      status: parcel.status,
      packedAt: parcel.packedAt,
      dispatchedAt: parcel.dispatchedAt,
      deliveredAt: parcel.deliveredAt,
      vendors: parcel.handovers.map((h) => ({
        storeName: h.vendor.storeName,
        status: h.status,
        dueAt: h.dueAt,
        atHubAt: h.checkedInAt,
      })),
    };
  }

  private async viewHandover(id: string) {
    const row = await this.prisma.parcelHandover.findUniqueOrThrow({
      where: { id },
      select: handoverSelect,
    });
    return toHandoverView(row);
  }
}
