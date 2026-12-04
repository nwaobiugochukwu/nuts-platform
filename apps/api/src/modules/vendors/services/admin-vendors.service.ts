import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { VendorProfileDto } from '@api/modules/vendors/dto/vendor-response.dto';
import { VendorStatusResponseDto } from '@api/modules/vendors/dto/vendor-status-response.dto';
import { assertVendorHasNoHistory } from '@api/modules/vendors/utils/vendor-history.util';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import {
  TransactionRunnerService,
  type TransactionContext,
} from '@api/infrastructure/database/transaction-runner.service';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { buildPaginationMeta } from '@api/common/utils/pagination-meta.util';
import { getPagination } from '@api/common/utils/pagination.util';
import { QueryAdminVendorsDto } from '../dto/query-admin-vendors.dto';
import { auditDetails } from '@api/modules/audit/utils/audit-details.util';

const vendorSelect = {
  id: true,
  email: true,
  storeName: true,
  storeSlug: true,
  storeDescription: true,
  businessPhone: true,
  businessEmail: true,
  storeLogoUrl: true,
  storeLogoAltText: true,
  isVerified: true,
  isActive: true,
  isApproved: true,
  firstName: true,
  lastName: true,
  phone: true,
  createdAt: true,
  updatedAt: true,
} as const;

type VendorSelectPayload = Prisma.VendorGetPayload<{
  select: typeof vendorSelect;
}>;

/** Columns returned by every status transition â€” enough for the response, audit and cache keys. */
const statusSelect = {
  id: true,
  isActive: true,
  isApproved: true,
  isVerified: true,
  updatedAt: true,
  email: true,
  storeName: true,
  storeSlug: true,
  firstName: true,
} as const;

type StatusField = 'isActive' | 'isApproved' | 'isVerified';

interface StatusTransition {
  action: string;
  field: StatusField;
  value: boolean;
  /** Extra columns written atomically with the flag (e.g. session revocation). */
  extraData?: Prisma.VendorUpdateInput;
}

@Injectable()
export class AdminVendorsService {
  private readonly vendorSelect = vendorSelect;

  constructor(
    private readonly prisma: PrismaService,
    private readonly transactions: TransactionRunnerService,
  ) {}

  async findAll(query: QueryAdminVendorsDto): Promise<{
    data: VendorProfileDto[];
    meta: ReturnType<typeof buildPaginationMeta>;
  }> {
    const {
      page = 1,
      limit = 10,
      search,
      isActive,
      isApproved,
      isVerified,
    } = query;

    const where: Prisma.VendorWhereInput = {};

    const trimmedSearch = search?.trim();
    if (trimmedSearch) {
      where.OR = [
        { email: { contains: trimmedSearch, mode: 'insensitive' } },
        { storeName: { contains: trimmedSearch, mode: 'insensitive' } },
        { storeSlug: { contains: trimmedSearch, mode: 'insensitive' } },
        { firstName: { contains: trimmedSearch, mode: 'insensitive' } },
        { lastName: { contains: trimmedSearch, mode: 'insensitive' } },
        { businessEmail: { contains: trimmedSearch, mode: 'insensitive' } },
        { businessPhone: { contains: trimmedSearch, mode: 'insensitive' } },
        { phone: { contains: trimmedSearch, mode: 'insensitive' } },
        { storeDescription: { contains: trimmedSearch, mode: 'insensitive' } },
      ];
    }

    if (isActive !== undefined) {
      where.isActive = isActive;
    }

    if (isApproved !== undefined) {
      where.isApproved = isApproved;
    }

    if (isVerified !== undefined) {
      where.isVerified = isVerified;
    }

    const [total, vendors] = await Promise.all([
      this.prisma.vendor.count({ where }),
      this.prisma.vendor.findMany({
        where,
        select: this.vendorSelect,
        // Secondary key keeps pagination stable when createdAt collides.
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...getPagination(page, limit),
      }),
    ]);

    return {
      data: vendors.map((vendor) => this.toVendorProfile(vendor)),
      meta: buildPaginationMeta(total, page, limit),
    };
  }

  async findOne(id: string): Promise<VendorProfileDto> {
    const vendor = await this.prisma.vendor.findUnique({
      where: { id },
      select: this.vendorSelect,
    });

    if (!vendor) {
      throw new NotFoundException('Vendor not found');
    }

    return this.toVendorProfile(vendor);
  }

  approve(adminId: string, id: string): Promise<VendorStatusResponseDto> {
    return this.transitionStatus(adminId, id, {
      action: 'APPROVE_VENDOR',
      field: 'isApproved',
      value: true,
      extraData: { tokenVersion: { increment: 1 } },
    });
  }

  verify(adminId: string, id: string): Promise<VendorStatusResponseDto> {
    return this.transitionStatus(adminId, id, {
      action: 'VERIFY_VENDOR',
      field: 'isVerified',
      value: true,
    });
  }

  deactivate(adminId: string, id: string): Promise<VendorStatusResponseDto> {
    return this.transitionStatus(adminId, id, {
      action: 'DEACTIVATE_VENDOR',
      field: 'isActive',
      value: false,
      // Revoke every live session atomically with the flag flip.
      extraData: {
        refreshToken: null,
        refreshTokenId: null,
        tokenVersion: { increment: 1 },
      },
    });
  }

  reactivate(adminId: string, id: string): Promise<VendorStatusResponseDto> {
    return this.transitionStatus(adminId, id, {
      action: 'REACTIVATE_VENDOR',
      field: 'isActive',
      value: true,
      extraData: { tokenVersion: { increment: 1 } },
    });
  }

  async delete(adminId: string, id: string): Promise<void> {
    await assertVendorHasNoHistory(
      this.prisma,
      id,
      'Deactivate the vendor instead.',
    );

    let vendor: {
      id: string;
      email: string;
      storeName: string;
      storeSlug: string;
    };
    try {
      vendor = await this.transactions.run(
        async (ctx) => {
          const row = await ctx.tx.vendor.delete({
            where: { id },
            select: {
              id: true,
              email: true,
              storeName: true,
              storeSlug: true,
            },
          });
          await ctx.publish({
            type: DomainEvents.VENDOR_DELETED,
            aggregate: { type: 'vendor', id },
            actor: { type: 'admin', id: adminId },
            payload: { vendorId: id, storeSlug: row.storeSlug },
          });
          return row;
        },
        { name: 'vendor.admin-delete', preset: 'short' },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2003'
      ) {
        throw new ConflictException(
          'This vendor gained order or wallet history while it was being deleted, and that history must be kept. Deactivate the vendor instead.',
        );
      }
      this.rethrowNotFound(error);
    }

    auditDetails({
      entityId: id,
      payload: {
        email: vendor.email,
        storeName: vendor.storeName,
      },
    });
  }

  /**
   * Single code path for every moderation flag change:
   *   1. read previous value (for the audit diff)
   *   2. atomic update (flag + any session-revocation columns)
   *   3. evict public caches + write audit log in parallel
   *
   * A missing vendor surfaces as 404 rather than an unhandled Prisma P2025 (500).
   */
  private async transitionStatus(
    adminId: string,
    id: string,
    transition: StatusTransition,
  ): Promise<VendorStatusResponseDto> {
    const { action, field, value, extraData } = transition;

    const before = await this.prisma.vendor.findUnique({
      where: { id },
      select: { [field]: true } as Record<StatusField, true>,
    });

    if (!before) {
      throw new NotFoundException('Vendor not found');
    }

    let vendor: Prisma.VendorGetPayload<{ select: typeof statusSelect }>;
    const previous = (before as Record<StatusField, boolean>)[field];
    try {
      vendor = await this.transactions.run(
        async (ctx) => {
          const row = await ctx.tx.vendor.update({
            where: { id },
            data: { ...extraData, [field]: value },
            select: statusSelect,
          });
          // Only a real change is a fact: repeating a moderation call must not send the vendor a second email.
          if (previous !== value) {
            await this.publishTransition(ctx, adminId, action, row);
          }
          return row;
        },
        { name: `vendor.admin-${action.toLowerCase()}`, preset: 'short' },
      );
    } catch (error) {
      // Vendor deleted between the read and the write.
      this.rethrowNotFound(error);
    }

    auditDetails({
      action,
      entityId: id,
      payload: {
        email: vendor.email,
        storeName: vendor.storeName,
        changes: {
          [field]: {
            old: (before as Record<StatusField, boolean>)[field],
            new: value,
          },
        },
      },
    });

    return {
      id: vendor.id,
      isActive: vendor.isActive,
      isApproved: vendor.isApproved,
      isVerified: vendor.isVerified,
      updatedAt: vendor.updatedAt,
    };
  }

  /** The fact for a moderation change, in the transaction that made it. */
  private async publishTransition(
    ctx: TransactionContext,
    adminId: string,
    action: string,
    vendor: Prisma.VendorGetPayload<{ select: typeof statusSelect }>,
  ): Promise<void> {
    const aggregate = { type: 'vendor', id: vendor.id };
    const actor = { type: 'admin' as const, id: adminId };
    switch (action) {
      case 'APPROVE_VENDOR':
        await ctx.publish({
          type: DomainEvents.VENDOR_APPROVED,
          aggregate,
          actor,
          payload: {
            vendorId: vendor.id,
            email: vendor.email,
            storeName: vendor.storeName,
            firstName: vendor.firstName || null,
            adminId,
            storeSlug: vendor.storeSlug,
          },
        });
        return;
      case 'VERIFY_VENDOR':
        await ctx.publish({
          type: DomainEvents.VENDOR_VERIFIED,
          aggregate,
          actor,
          payload: {
            vendorId: vendor.id,
            adminId,
            storeSlug: vendor.storeSlug,
          },
        });
        return;
      case 'DEACTIVATE_VENDOR':
        await ctx.publish({
          type: DomainEvents.VENDOR_DEACTIVATED,
          aggregate,
          actor,
          payload: {
            vendorId: vendor.id,
            by: 'ADMIN',
            adminId,
            storeSlug: vendor.storeSlug,
          },
        });
        return;
      case 'REACTIVATE_VENDOR':
        await ctx.publish({
          type: DomainEvents.VENDOR_REACTIVATED,
          aggregate,
          actor,
          payload: {
            vendorId: vendor.id,
            by: 'ADMIN',
            adminId,
            storeSlug: vendor.storeSlug,
          },
        });
        return;
    }
  }

  private rethrowNotFound(error: unknown): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2025'
    ) {
      throw new NotFoundException('Vendor not found');
    }
    throw error;
  }

  private toVendorProfile(vendor: VendorSelectPayload): VendorProfileDto {
    return {
      id: vendor.id,
      email: vendor.email,
      storeName: vendor.storeName,
      storeSlug: vendor.storeSlug,
      storeDescription: vendor.storeDescription,
      businessPhone: vendor.businessPhone,
      businessEmail: vendor.businessEmail,
      storeLogoUrl: vendor.storeLogoUrl,
      storeLogoAltText: vendor.storeLogoAltText,
      firstName: vendor.firstName,
      lastName: vendor.lastName,
      phone: vendor.phone,
      isVerified: vendor.isVerified,
      isActive: vendor.isActive,
      isApproved: vendor.isApproved,
      createdAt: vendor.createdAt,
      updatedAt: vendor.updatedAt,
    };
  }
}
