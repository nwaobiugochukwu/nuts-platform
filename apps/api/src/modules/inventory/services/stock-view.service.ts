import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import type {
  StockHistoryLineDto,
  StockListDto,
  StockRowDto,
} from '../dto/stock-view.dto';

const productSelect = {
  id: true,
  name: true,
  sku: true,
  hasVariants: true,
  stock: true,
  houseStock: true,
  lowStockThreshold: true,
  isActive: true,
  vendor: { select: { id: true, storeName: true } },
  variants: {
    where: { isDeleted: false },
    orderBy: { createdAt: 'asc' },
    select: { id: true, options: true, stock: true, houseStock: true },
  },
} satisfies Prisma.ProductSelect;

type ProductRow = Prisma.ProductGetPayload<{ select: typeof productSelect }>;

/** "Size: M, Color: Black" from a variant's options, in either stored format. */
export function variantLabel(options: unknown): string | null {
  if (Array.isArray(options)) {
    const parts = options
      .filter(
        (o): o is { name: unknown; value: unknown } =>
          typeof o === 'object' && o !== null && 'name' in o && 'value' in o,
      )
      .map((o) => `${String(o.name)}: ${String(o.value)}`);
    return parts.length ? parts.join(', ') : null;
  }
  if (options && typeof options === 'object') {
    const parts = Object.entries(options as Record<string, unknown>).map(
      ([name, value]) => `${name}: ${String(value)}`,
    );
    return parts.length ? parts.join(', ') : null;
  }
  return null;
}

export function toStockRows(product: ProductRow): StockRowDto[] {
  const base = {
    productId: product.id,
    name: product.name,
    sku: product.sku,
    vendor: product.vendor,
    lowStockThreshold: product.lowStockThreshold,
    isActive: product.isActive,
  };
  if (product.hasVariants) {
    return product.variants.map((variant) => ({
      ...base,
      variantId: variant.id,
      variantLabel: variantLabel(variant.options),
      total: variant.stock,
      atNutsHouse: variant.houseStock,
      withVendor: variant.stock - variant.houseStock,
    }));
  }
  return [
    {
      ...base,
      variantId: null,
      variantLabel: null,
      total: product.stock,
      atNutsHouse: product.houseStock,
      withVendor: product.stock - product.houseStock,
    },
  ];
}

/**
 * Read models for the stock screens: how much of each product is at NUTS House and how much is with the
 * vendor, and the ledger lines that explain it. Reads only. `vendorId` limits everything to one vendor.
 */
@Injectable()
export class StockViewService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    params: { search?: string; page?: number; limit?: number },
    vendorId?: string,
  ): Promise<StockListDto> {
    const page = Math.max(1, params.page ?? 1);
    const limit = Math.min(100, Math.max(1, params.limit ?? 25));
    const search = params.search?.trim();
    const where: Prisma.ProductWhereInput = {
      isDeleted: false,
      ...(vendorId ? { vendorId } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { sku: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [products, totalProducts] = await Promise.all([
      this.prisma.product.findMany({
        where,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
        select: productSelect,
      }),
      this.prisma.product.count({ where }),
    ]);
    return {
      items: products.flatMap(toStockRows),
      page,
      limit,
      totalProducts,
    };
  }

  /** The ledger lines of one product or variant, newest first. A vendor sees only their own products. */
  async history(
    params: { productId: string; variantId?: string; limit?: number },
    vendorId?: string,
  ): Promise<StockHistoryLineDto[]> {
    const product = await this.prisma.product.findFirst({
      where: { id: params.productId, ...(vendorId ? { vendorId } : {}) },
      select: { id: true },
    });
    if (!product) throw new NotFoundException('Product not found');

    const lines = await this.prisma.stockHistory.findMany({
      where: {
        productId: params.productId,
        variantId: params.variantId ?? null,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: Math.min(200, Math.max(1, params.limit ?? 50)),
      select: {
        id: true,
        createdAt: true,
        reason: true,
        pool: true,
        adjustment: true,
        oldStockQuantity: true,
        newStockQuantity: true,
        orderId: true,
        actorType: true,
        description: true,
      },
    });

    const orderIds = [
      ...new Set(
        lines.map((l) => l.orderId).filter((id): id is string => !!id),
      ),
    ];
    const orders = orderIds.length
      ? await this.prisma.order.findMany({
          where: { id: { in: orderIds } },
          select: { id: true, orderNumber: true },
        })
      : [];
    const numbers = new Map(orders.map((o) => [o.id, o.orderNumber]));

    return lines.map((line) => ({
      id: line.id,
      createdAt: line.createdAt,
      reason: line.reason,
      pool: line.pool,
      adjustment: line.adjustment,
      oldStock: line.oldStockQuantity,
      newStock: line.newStockQuantity,
      orderNumber: line.orderId ? (numbers.get(line.orderId) ?? null) : null,
      actorType: line.actorType,
      note: line.description,
    }));
  }
}
