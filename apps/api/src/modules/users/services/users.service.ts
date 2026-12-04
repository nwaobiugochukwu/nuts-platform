// users.service.ts

import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, ROLE } from '@prisma/client';
import * as bcrypt from 'bcrypt';

import { CacheService } from '@api/infrastructure/cache/cache.service';
import { mapDeleteBlockedByHistory } from '@api/common/utils/prisma-error.util';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import {
  AuditLogService,
  type AuditChanges,
} from '@api/modules/audit/services/audit-log.service';
import { BCRYPT_COST_FACTOR } from '@api/common/constants/bcrypt.constants';
import { DEFAULT_ACCOUNT_DELETION_GRACE_DAYS } from '../constants/account-lifecycle.constants';

import { AdminSuspendDto } from '../dto/admin-suspend.dto';
import { ChangePasswordDto } from '../dto/change-password.dto';
import { DeactivateAccountResponseDto } from '../dto/deactivate-account-response.dto';
import { PermanentDeleteOutcome } from '../types/permanent-delete-outcome.types';
import { QueryUserDto } from '../dto/query-user.dto';
import { SuspendUserResponseDto } from '../dto/suspend-user-response.dto';
import { UpdateUserDto } from '../dto/update-user.dto';
import { UserListItemResponseDto } from '../dto/user-list-item-response.dto';
import { UserResponseDto } from '../dto/user-response.dto';
import {
  calculateSuspensionExpiry,
  formatSuspensionReason,
} from '../utils/suspension.util';

import { PaginationMetaDto } from '@api/common/dto/pagination-meta.dto';
import {
  buildCursorMeta,
  buildCursorWhere,
  getCursorPagination,
} from '@api/common/utils/cursor-pagination.util';
import { buildPaginationMeta } from '@api/common/utils/pagination-meta.util';
import { getPagination } from '@api/common/utils/pagination.util';
import { auditDetails } from '@api/modules/audit/utils/audit-details.util';

const USER_ACTIVE_CACHE_TTL = 45;

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  private readonly profileSelect = {
    id: true,
    email: true,
    firstName: true,
    lastName: true,
    phone: true,
    isEmailVerified: true,
    createdAt: true,
    shippingAddresses: {
      where: {
        isDefault: true,
      },
      take: 1,
      select: {
        id: true,
        fullName: true,
        phone: true,
        street: true,
        city: true,
        state: true,
        country: true,
        isDefault: true,
      },
    },
  } as const;

  private readonly userSelect = {
    id: true,
    email: true,
    firstName: true,
    lastName: true,
    phone: true,
    isEmailVerified: true,
    isActive: true,
    deactivatedAt: true,
    scheduledPermanentDeleteAt: true,
    createdAt: true,
    updatedAt: true,
    shippingAddresses: {
      where: {
        isDefault: true,
      },
      take: 1,
      select: {
        id: true,
        fullName: true,
        phone: true,
        street: true,
        city: true,
        state: true,
        country: true,
        isDefault: true,
      },
    },
    referralCode: {
      select: {
        code: true,
      },
    },
  } as const;

  private readonly userListSelect = {
    id: true,
    email: true,
    firstName: true,
    lastName: true,
    phone: true,
    isEmailVerified: true,
    isActive: true,
    deactivatedAt: true,
    scheduledPermanentDeleteAt: true,
    deactivatedBy: true,
    deactivationReason: true,
    createdAt: true,
    updatedAt: true,
  } as const;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly cache: CacheService,
    private readonly auditLog: AuditLogService,
    private readonly transactions: TransactionRunnerService,
  ) {}

  async findOne(userId: string): Promise<UserResponseDto> {
    const user = await this.prisma.user.findUnique({
      where: {
        id: userId,
      },
      select: this.profileSelect,
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return this.toResponseDto(user);
  }

  async findAll(query: QueryUserDto): Promise<{
    data: UserListItemResponseDto[];
    meta:
      | PaginationMetaDto
      | ReturnType<typeof buildCursorMeta<UserListItemResponseDto>>;
  }> {
    const { page = 1, limit = 10, search, status, isActive, cursor } = query;

    const where: Prisma.UserWhereInput = {};

    if (status === 'ACTIVE') {
      where.isActive = true;
    } else if (status === 'INACTIVE') {
      where.isActive = false;
      where.deactivatedBy = null;
    } else if (status === 'BANNED' || status === 'SUSPENDED') {
      where.isActive = false;
      where.deactivatedBy = {
        not: null,
      };
    } else if (isActive !== undefined) {
      where.isActive = isActive;
    }

    const trimmedSearch = search?.trim();

    if (trimmedSearch) {
      where.OR = [
        {
          email: {
            contains: trimmedSearch,
            mode: 'insensitive',
          },
        },
        {
          firstName: {
            contains: trimmedSearch,
            mode: 'insensitive',
          },
        },
        {
          lastName: {
            contains: trimmedSearch,
            mode: 'insensitive',
          },
        },
        {
          phone: {
            contains: trimmedSearch,
            mode: 'insensitive',
          },
        },
      ];
    }

    const select = {
      ...this.userListSelect,
      deactivatedBy: true,
    } as const;

    if (cursor) {
      const { take, decodedCursor } = getCursorPagination(limit, cursor);

      const cursorWhere = decodedCursor
        ? buildCursorWhere(decodedCursor, 'desc')
        : [];

      const users = await this.prisma.user.findMany({
        where: {
          ...where,
          ...(cursorWhere.length > 0
            ? {
                AND: cursorWhere,
              }
            : {}),
        },
        select,
        orderBy: [
          {
            createdAt: 'desc',
          },
          {
            id: 'desc',
          },
        ],
        take,
      });

      const data = users.slice(0, limit) as UserListItemResponseDto[];

      const meta = buildCursorMeta(data, limit, (last) => ({
        createdAt: last.createdAt,
        id: last.id,
      }));

      return {
        data,
        meta,
      };
    }

    /*
     * Count and page query are independent and therefore run concurrently.
     * This keeps the normal page-based endpoint from paying the latency of
     * two sequential database round trips.
     */
    const [total, users] = await Promise.all([
      this.prisma.user.count({
        where,
      }),
      this.prisma.user.findMany({
        where,
        ...getPagination(page, limit),
        select,
        orderBy: {
          createdAt: 'desc',
        },
      }),
    ]);

    return {
      data: users,
      meta: buildPaginationMeta(total, page, limit),
    };
  }

  async update(userId: string, dto: UpdateUserDto): Promise<UserResponseDto> {
    const existing = await this.prisma.user.findUnique({
      where: {
        id: userId,
      },
    });

    if (!existing) {
      throw new NotFoundException('User not found');
    }

    this.assertAccountCanBeModified(
      existing.isActive,
      existing.scheduledPermanentDeleteAt,
    );

    const data: Prisma.UserUpdateInput = {};

    /*
     * Only include fields that were supplied by the client.
     * This avoids accidental overwrites and makes the audit diff precise.
     */
    for (const [key, value] of Object.entries(dto)) {
      if (value !== undefined) {
        data[key as keyof Prisma.UserUpdateInput] = value as never;
      }
    }

    const effectivePhone = dto.phone ?? dto.phoneNumber;
    if (effectivePhone !== undefined) {
      data.phone = effectivePhone;
    }
    delete (data as Record<string, unknown>).phoneNumber;

    if (dto.email && dto.email.trim().toLowerCase() !== existing.email) {
      const normalizedEmail = dto.email.trim().toLowerCase();

      const taken = await this.prisma.user.findUnique({
        where: {
          email: normalizedEmail,
        },
        select: {
          id: true,
        },
      });

      if (taken && taken.id !== userId) {
        throw new ConflictException('Email is already in use');
      }

      data.email = normalizedEmail;
    }

    if (Object.keys(data).length === 0) {
      const unchanged = await this.prisma.user.findUnique({
        where: {
          id: userId,
        },
        select: this.userSelect,
      });

      if (!unchanged) {
        throw new NotFoundException('User not found');
      }

      return this.toResponseDto(unchanged);
    }

    let updatedUser;

    try {
      updatedUser = await this.transactions.run(
        async (ctx) => {
          const row = await ctx.tx.user.update({
            where: {
              id: userId,
            },
            data,
            select: this.userSelect,
          });
          await ctx.publish({
            type: DomainEvents.USER_PROFILE_UPDATED,
            aggregate: { type: 'user', id: userId },
            actor: { type: 'user', id: userId },
            payload: { userId, fields: Object.keys(data) },
          });
          return row;
        },
        { name: 'user.update-profile', preset: 'short' },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Email is already in use');
      }

      throw error;
    }

    const changedFields: AuditChanges = {};

    for (const [key, value] of Object.entries(data)) {
      if (value === undefined) {
        continue;
      }

      const oldValue = existing[key as keyof typeof existing];

      if (oldValue !== value) {
        const safeOld =
          oldValue instanceof Date
            ? oldValue.toISOString()
            : (oldValue ?? null);
        const safeNew =
          value instanceof Date
            ? value.toISOString()
            : (value as AuditChanges[string]['new']);

        changedFields[key] = {
          old: safeOld,
          new: safeNew,
        };
      }
    }

    if (Object.keys(changedFields).length > 0) {
      auditDetails({
        entityId: userId,
        payload: {
          changes: changedFields,
        },
      });
    }

    return this.toResponseDto(updatedUser);
  }

  private toResponseDto(user: {
    id: string;
    email: string;
    firstName: string | null;
    lastName: string | null;
    phone: string | null;
    isEmailVerified?: boolean | null;
    createdAt: Date;
    shippingAddresses: Array<{
      id: string;
      fullName: string;
      phone: string;
      street: string;
      city: string;
      state: string;
      country: string;
      isDefault: boolean;
    }>;
    referralCode?: { code: string } | null;
  }): UserResponseDto {
    const defaultAddress = user.shippingAddresses[0] ?? null;
    const verified = user.isEmailVerified ?? false;

    return {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      phoneNumber: user.phone,
      isEmailVerified: verified,
      isVerified: verified,
      createdAt: user.createdAt,
      referralCode: user.referralCode?.code ?? null,
      shippingInformation: defaultAddress
        ? {
            id: defaultAddress.id,
            fullName: defaultAddress.fullName,
            phone: defaultAddress.phone,
            street: defaultAddress.street,
            city: defaultAddress.city,
            state: defaultAddress.state,
            country: defaultAddress.country,
            isDefault: true,
          }
        : null,
    };
  }

  async changePassword(userId: string, dto: ChangePasswordDto): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: {
        id: userId,
      },
      select: {
        id: true,
        password: true,
        isActive: true,
        scheduledPermanentDeleteAt: true,
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    this.assertAccountCanBeModified(
      user.isActive,
      user.scheduledPermanentDeleteAt,
    );

    if (!user.password) {
      throw new BadRequestException(
        'Cannot change password for accounts registered via Google Sign-In.',
      );
    }

    const currentPasswordValid = await bcrypt.compare(
      dto.currentPassword,
      user.password,
    );

    if (!currentPasswordValid) {
      throw new BadRequestException('Current password is incorrect');
    }

    const samePassword = await bcrypt.compare(dto.newPassword, user.password);

    if (samePassword) {
      throw new BadRequestException(
        'New password must be different from the current password',
      );
    }

    const password = await bcrypt.hash(dto.newPassword, BCRYPT_COST_FACTOR);

    await this.prisma.user.update({
      where: {
        id: userId,
      },
      data: {
        password,
        refreshToken: null,
        refreshTokenId: null,
        tokenVersion: { increment: 1 },
      },
    });

    auditDetails({
      entityId: userId,
    });
  }

  async deactivate(
    userId: string,
    options: { deletionRequested?: boolean } = {},
  ): Promise<DeactivateAccountResponseDto> {
    const user = await this.prisma.user.findUnique({
      where: {
        id: userId,
      },
      select: {
        id: true,
        role: true,
        isActive: true,
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (!user.isActive) {
      throw new BadRequestException('Account is already deactivated');
    }

    if (user.role === ROLE.ADMIN) {
      throw new ConflictException('Admin accounts cannot be self-deactivated');
    }

    const scheduledPermanentDeleteAt = this.computeScheduledDeletionDate();
    const deactivatedAt = new Date();

    // The state change and the facts commit together; the grace-period workflow and the notices follow from them.
    await this.transactions.run(
      async (ctx) => {
        const updated = await ctx.tx.user.updateMany({
          where: {
            id: userId,
            isActive: true,
          },
          data: {
            isActive: false,
            deactivatedAt,
            scheduledPermanentDeleteAt,
            deactivatedBy: null,
            deactivationReason: null,
            refreshToken: null,
            refreshTokenId: null,
            tokenVersion: { increment: 1 },
          },
        });

        if (updated.count !== 1) {
          throw new BadRequestException(
            'Account state changed before deactivation could be completed',
          );
        }

        await ctx.publish({
          type: DomainEvents.USER_DEACTIVATED,
          aggregate: { type: 'user', id: userId },
          actor: { type: 'user', id: userId },
          payload: {
            userId,
            deactivatedAt: deactivatedAt.toISOString(),
            graceEndsAt: scheduledPermanentDeleteAt.toISOString(),
          },
        });
        if (options.deletionRequested) {
          await ctx.publish({
            type: DomainEvents.USER_DELETION_REQUESTED,
            aggregate: { type: 'user', id: userId },
            actor: { type: 'user', id: userId },
            payload: { userId, requestedBy: 'USER' },
          });
        }
      },
      { name: 'user.deactivate', preset: 'short' },
    );

    await this.invalidateActiveAccountCache(userId);

    auditDetails({
      entityId: userId,
    });

    const graceDays = this.getDeletionGraceDays();

    // The grace-period deletion timer is started by the account-deletion trigger consumer from user.deactivated.

    return {
      message: `Account deactivated. It will be permanently deleted after ${graceDays} days unless you sign in again to reactivate.`,
      scheduledPermanentDeleteAt,
    };
  }

  async reactivate(email: string, password: string): Promise<UserResponseDto> {
    const normalizedEmail = email.trim().toLowerCase();

    const user = await this.prisma.user.findUnique({
      where: {
        email: normalizedEmail,
      },
    });

    if (
      !user ||
      !user.password ||
      !(await bcrypt.compare(password, user.password))
    ) {
      throw new BadRequestException('Invalid email or password');
    }

    if (user.isActive) {
      throw new BadRequestException('Account is already active');
    }

    if (this.isPastPermanentDeletion(user.scheduledPermanentDeleteAt)) {
      throw new BadRequestException(
        'Account grace period has ended and can no longer be reactivated',
      );
    }

    if (user.deactivatedBy) {
      throw new BadRequestException(
        'Your account was deactivated by an admin. Please contact support to reactivate.',
      );
    }

    const updatedUser = await this.transactions.run(
      async (ctx) => {
        const row = await ctx.tx.user.update({
          where: {
            id: user.id,
          },
          data: {
            isActive: true,
            deactivatedAt: null,
            scheduledPermanentDeleteAt: null,
            deactivatedBy: null,
            deactivationReason: null,
            tokenVersion: { increment: 1 },
          },
          select: this.userSelect,
        });
        await ctx.publish({
          type: DomainEvents.USER_REACTIVATED,
          aggregate: { type: 'user', id: user.id },
          actor: { type: 'user', id: user.id },
          payload: { userId: user.id, via: 'SELF' },
        });
        return row;
      },
      { name: 'user.reactivate', preset: 'short' },
    );

    await this.invalidateActiveAccountCache(user.id);

    // The deletion workflow is cancelled by the account-deletion trigger consumer from user.reactivated.

    auditDetails({
      entityId: user.id,
      userId: user.id,
    });

    return this.toResponseDto(updatedUser);
  }

  /**
   * Self-service "delete my account".
   *
   * An account with orders, carts, payments or wallet history is never hard-deleted: that
   * history must be kept. It is deactivated instead (the grace-period flow), and the caller is
   * told so. Only an account with no history at all is removed outright.
   */
  async permanentDelete(userId: string): Promise<PermanentDeleteOutcome> {
    const user = await this.prisma.user.findUnique({
      where: {
        id: userId,
      },
      select: {
        id: true,
        role: true,
        isActive: true,
        scheduledPermanentDeleteAt: true,
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (user.role === ROLE.ADMIN) {
      throw new ConflictException('Cannot permanently delete an admin account');
    }

    if (await this.userHasHistory(userId)) {
      return this.deactivateInsteadOfDelete(user);
    }

    try {
      await this.eraseAccount(userId, {
        hadHistory: false,
        requireDeactivated: false,
        requestedBy: 'USER',
      });
    } catch (error) {
      // A RESTRICT foreign key still holds something that must be kept (for example a voucher
      // usage record). Keep it and deactivate the account instead.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2003'
      ) {
        return this.deactivateInsteadOfDelete(user);
      }
      throw error;
    }

    await this.invalidateActiveAccountCache(userId);

    auditDetails({
      entityId: userId,
    });

    return { deleted: true };
  }

  private async deactivateInsteadOfDelete(user: {
    id: string;
    isActive: boolean;
    scheduledPermanentDeleteAt: Date | null;
  }): Promise<PermanentDeleteOutcome> {
    if (!user.isActive) {
      await this.transactions.run(
        (ctx) =>
          ctx.publish({
            type: DomainEvents.USER_DELETION_REQUESTED,
            aggregate: { type: 'user', id: user.id },
            actor: { type: 'user', id: user.id },
            payload: { userId: user.id, requestedBy: 'USER' },
          }),
        { name: 'user.deletion-requested', preset: 'short' },
      );
      return {
        deleted: false,
        deactivation: {
          message:
            'Your account is already deactivated. Your order and payment history is kept, so the account is not deleted outright.',
          scheduledPermanentDeleteAt:
            user.scheduledPermanentDeleteAt ??
            this.computeScheduledDeletionDate(),
        },
      };
    }

    return {
      deleted: false,
      deactivation: await this.deactivate(user.id, {
        deletionRequested: true,
      }),
    };
  }

  /** Orders, carts, payments, wallet ledger rows or money in the wallet. */
  private async userHasHistory(userId: string): Promise<boolean> {
    const [order, cart, payment, walletHistory] = await Promise.all([
      this.prisma.order.findFirst({ where: { userId }, select: { id: true } }),
      this.prisma.cart.findFirst({ where: { userId }, select: { id: true } }),
      this.prisma.payment.findFirst({
        where: { userId },
        select: { id: true },
      }),
      this.userHasWalletHistory(userId),
    ]);

    return !!order || !!cart || !!payment || walletHistory;
  }

  /** Ledger rows, or a balance with no ledger rows behind it. */
  private async userHasWalletHistory(userId: string): Promise<boolean> {
    const [ledgerRows, wallet] = await Promise.all([
      this.prisma.walletTransaction.count({
        where: { userWallet: { userId } },
      }),
      this.prisma.userWallet.findUnique({
        where: { userId },
        select: { balance: true },
      }),
    ]);

    return ledgerRows > 0 || (!!wallet && !wallet.balance.isZero());
  }

  async adminSuspend(
    adminId: string,
    userId: string,
    dtoOrReason: AdminSuspendDto | string,
  ): Promise<SuspendUserResponseDto> {
    const reason =
      typeof dtoOrReason === 'string' ? dtoOrReason : dtoOrReason.reason;
    const duration =
      typeof dtoOrReason === 'object' ? dtoOrReason.duration : undefined;
    const suspendedUntilIso =
      typeof dtoOrReason === 'object' ? dtoOrReason.suspendedUntil : undefined;

    const user = await this.prisma.user.findUnique({
      where: {
        id: userId,
      },
      select: {
        id: true,
        role: true,
        isActive: true,
        deactivatedBy: true,
        deactivationReason: true,
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (!user.isActive) {
      throw new BadRequestException(
        'Account is already suspended or deactivated',
      );
    }

    if (user.role === ROLE.ADMIN) {
      throw new ConflictException('Cannot suspend an admin account');
    }

    const suspendedUntil = calculateSuspensionExpiry(
      duration,
      suspendedUntilIso,
    );
    const isIndefinite = !suspendedUntil;
    const formattedReason = formatSuspensionReason(reason, suspendedUntil);

    await this.transactions.run(
      async (ctx) => {
        const updated = await ctx.tx.user.updateMany({
          where: {
            id: userId,
            isActive: true,
          },
          data: {
            isActive: false,
            deactivatedAt: new Date(),
            scheduledPermanentDeleteAt: null,
            deactivatedBy: adminId,
            deactivationReason: formattedReason,
            refreshToken: null,
            refreshTokenId: null,
            tokenVersion: { increment: 1 },
          },
        });

        if (updated.count !== 1) {
          throw new BadRequestException(
            'Account state changed before suspension could be completed',
          );
        }

        // Revoke all active user sessions immediately
        await ctx.tx.userAuthSession.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });

        await ctx.publish({
          type: DomainEvents.USER_SUSPENDED,
          aggregate: { type: 'user', id: userId },
          actor: { type: 'admin', id: adminId },
          payload: {
            userId,
            reason,
            adminId,
            suspendedUntil: suspendedUntil?.toISOString() ?? null,
          },
        });
      },
      { name: 'user.admin-suspend', preset: 'short' },
    );

    await this.invalidateActiveAccountCache(userId);

    auditDetails({
      entityId: userId,
      payload: {
        reason,
        duration: duration ?? (isIndefinite ? 'indefinite' : 'custom'),
        suspendedUntil: suspendedUntil?.toISOString() ?? null,
        isIndefinite,
      },
    });

    const message = suspendedUntil
      ? `Account suspended until ${suspendedUntil.toUTCString()}. Reason: ${reason}`
      : `Account suspended indefinitely. Reason: ${reason}`;

    return {
      message,
      suspendedUntil,
      isIndefinite,
      reason,
    };
  }

  // Alias for backward compatibility
  async adminDeactivate(
    adminId: string,
    userId: string,
    dtoOrReason: AdminSuspendDto | string,
  ): Promise<SuspendUserResponseDto> {
    return this.adminSuspend(adminId, userId, dtoOrReason);
  }

  async adminUnsuspend(userId: string): Promise<UserResponseDto> {
    const user = await this.prisma.user.findUnique({
      where: {
        id: userId,
      },
      select: {
        id: true,
        isActive: true,
        scheduledPermanentDeleteAt: true,
        deactivatedBy: true,
        deactivationReason: true,
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (user.isActive) {
      throw new BadRequestException('Account is already active');
    }

    const updatedUser = await this.transactions.run(
      async (ctx) => {
        const row = await ctx.tx.user.update({
          where: {
            id: userId,
          },
          data: {
            isActive: true,
            deactivatedAt: null,
            scheduledPermanentDeleteAt: null,
            deactivatedBy: null,
            deactivationReason: null,
            tokenVersion: { increment: 1 },
          },
          select: this.userSelect,
        });
        await ctx.publish({
          type: DomainEvents.USER_REACTIVATED,
          aggregate: { type: 'user', id: userId },
          payload: { userId, via: 'ADMIN' },
        });
        return row;
      },
      { name: 'user.admin-unsuspend', preset: 'short' },
    );

    await this.invalidateActiveAccountCache(userId);

    auditDetails({
      entityId: userId,
      payload: {
        previousReason: user.deactivationReason,
      },
    });

    return this.toResponseDto(updatedUser);
  }

  // Alias for backward compatibility
  async adminReactivate(userId: string): Promise<UserResponseDto> {
    return this.adminUnsuspend(userId);
  }

  async permanentRemove(
    userId: string,
    adminId?: string,
    ipAddress?: string,
    userAgent?: string,
    preloadedUser?: {
      id?: string;
      role: ROLE;
      orders: { id: string }[];
      carts: { id: string }[];
      payments: { id: string }[];
    },
  ): Promise<void> {
    const user =
      preloadedUser ??
      (await this.prisma.user.findUnique({
        where: {
          id: userId,
        },
        select: {
          id: true,
          role: true,
          orders: {
            select: {
              id: true,
            },
            take: 1,
          },
          carts: {
            select: {
              id: true,
            },
            take: 1,
          },
          payments: {
            select: {
              id: true,
            },
            take: 1,
          },
        },
      }));

    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (user.role === ROLE.ADMIN) {
      throw new ConflictException('Cannot permanently delete an admin account');
    }

    this.assertNoRelatedRecords(user);

    if (await this.userHasWalletHistory(userId)) {
      throw new ConflictException(
        'Cannot permanently delete user with existing wallet history',
      );
    }

    try {
      await this.eraseAccount(userId, {
        hadHistory: false,
        requireDeactivated: false,
      });
    } catch (error) {
      mapDeleteBlockedByHistory(
        error,
        'Cannot permanently delete user with history that must be kept',
      );
    }

    await this.invalidateActiveAccountCache(userId);

    await this.auditLog.log({
      action: 'ADMIN_PERMANENT_DELETE_USER',
      entity: 'User',
      entityId: userId,
      adminId,
      ipAddress,
      userAgent,
    });
  }

  async adminSoftDelete(userId: string, adminId?: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true, isActive: true },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (user.role === ROLE.ADMIN) {
      throw new ConflictException('Cannot delete an admin account');
    }

    const now = new Date();
    await this.transactions.run(
      async (ctx) => {
        await ctx.tx.user.update({
          where: { id: userId },
          data: {
            isActive: false,
            deactivatedAt: now,
            scheduledPermanentDeleteAt: now,
            deactivatedBy: adminId ?? 'ADMIN',
            deactivationReason: 'Account soft-deleted by Administrator',
            refreshToken: null,
            refreshTokenId: null,
            tokenVersion: { increment: 1 },
          },
        });

        // Revoke any active sessions
        await ctx.tx.userAuthSession.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: now },
        });

        // The grace period is already over: the deletion follows straight away.
        await ctx.publish({
          type: DomainEvents.USER_DEACTIVATED,
          aggregate: { type: 'user', id: userId },
          actor: adminId ? { type: 'admin', id: adminId } : undefined,
          payload: {
            userId,
            deactivatedAt: now.toISOString(),
            graceEndsAt: now.toISOString(),
            ...(adminId ? { adminId } : {}),
          },
        });
        await ctx.publish({
          type: DomainEvents.USER_DELETION_REQUESTED,
          aggregate: { type: 'user', id: userId },
          actor: adminId ? { type: 'admin', id: adminId } : undefined,
          payload: { userId, requestedBy: 'ADMIN' },
        });
      },
      { name: 'user.admin-soft-delete', preset: 'short' },
    );

    await this.invalidateActiveAccountCache(userId);

    auditDetails({
      entityId: userId,
    });
  }

  /**
   * Ends a deactivated account whose grace period is over. Called by the account-deletion
   * Temporal activity.
   *
   * An account with orders, carts, payments or wallet history is anonymised, not hard-deleted:
   * its personal data is cleared, its email is freed, its sessions, tokens and push subscriptions
   * are removed, and its orders and payments are kept with a null `userId`. An account with no
   * history at all is removed outright. `user.anonymised` and `user.deleted` are published in the
   * same transaction.
   *
   * Returns false only when there is nothing to do: the account is already gone, or it was
   * reactivated before the deadline. Every other failure is rethrown so Temporal retries.
   */
  async deleteSingleAccount(userId: string): Promise<boolean> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, isActive: true, role: true },
    });
    if (!user || user.isActive) return false;
    if (user.role === ROLE.ADMIN) {
      throw new ConflictException('Cannot delete an admin account');
    }

    const hadHistory = await this.userHasHistory(userId);
    try {
      const removed = await this.eraseAccount(userId, {
        hadHistory,
        requireDeactivated: true,
      });
      if (removed) await this.invalidateActiveAccountCache(userId);
      return removed;
    } catch (error) {
      // A RESTRICT foreign key (for example a voucher usage record) holds something that must be
      // kept: anonymise in place instead of removing the row.
      if (
        !hadHistory &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2003'
      ) {
        const removed = await this.eraseAccount(userId, {
          hadHistory: true,
          requireDeactivated: true,
        });
        if (removed) await this.invalidateActiveAccountCache(userId);
        return removed;
      }
      throw error;
    }
  }

  /**
   * Anonymises an account and, when it has no history, removes the row; one transaction with
   * `user.anonymised` and `user.deleted`. Returns false (and writes nothing) when the account is
   * gone, or is active although `requireDeactivated` is set (it was reactivated in the meantime).
   */
  private async eraseAccount(
    userId: string,
    options: {
      hadHistory: boolean;
      requireDeactivated: boolean;
      requestedBy?: 'USER' | 'ADMIN';
    },
  ): Promise<boolean> {
    const { hadHistory, requireDeactivated, requestedBy } = options;
    return this.transactions.run(
      async (ctx) => {
        const { tx } = ctx;
        const now = new Date();

        // Claims the account: nothing else changes if it was reactivated or removed meanwhile.
        const claimed = await tx.user.updateMany({
          where: {
            id: userId,
            ...(requireDeactivated ? { isActive: false } : {}),
          },
          data: {
            email: `deleted-${userId}@anonymised.invalid`,
            password: null,
            googleId: null,
            avatarUrl: null,
            firstName: null,
            lastName: null,
            phone: null,
            isEmailVerified: false,
            isActive: false,
            deactivatedBy: null,
            deactivationReason: null,
            scheduledPermanentDeleteAt: null,
            refreshToken: null,
            refreshTokenId: null,
            tokenVersion: { increment: 1 },
          },
        });
        if (claimed.count !== 1) return false;

        await tx.userAuthSession.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: now },
        });
        await tx.pushSubscription.deleteMany({ where: { userId } });
        await tx.shippingAddress.deleteMany({ where: { userId } });
        await tx.userKnownDevice.deleteMany({ where: { userId } });

        if (hadHistory) {
          // Orders and payments are kept for the record, no longer tied to a person
          // (Order.userId and Payment.userId are nullable in the schema; the cast only
          // covers a Prisma client generated before that migration).
          await tx.order.updateMany({
            where: { userId },
            data: { userId: null } as never,
          });
          await tx.payment.updateMany({
            where: { userId },
            data: { userId: null } as never,
          });
          await tx.cart.deleteMany({ where: { userId } });
        }

        if (requestedBy) {
          await ctx.publish({
            type: DomainEvents.USER_DELETION_REQUESTED,
            aggregate: { type: 'user', id: userId },
            actor: {
              type: requestedBy === 'ADMIN' ? 'admin' : 'user',
              id: userId,
            },
            payload: { userId, requestedBy },
          });
        }
        await ctx.publish({
          type: DomainEvents.USER_ANONYMISED,
          aggregate: { type: 'user', id: userId },
          actor: { type: 'system' },
          payload: { userId, hadHistory },
        });

        if (!hadHistory) await tx.user.delete({ where: { id: userId } });

        await ctx.publish({
          type: DomainEvents.USER_DELETED,
          aggregate: { type: 'user', id: userId },
          actor: { type: 'system' },
          payload: { userId, rowRemoved: !hadHistory },
        });
        return true;
      },
      { name: 'user.erase-account', preset: 'short' },
    );
  }

  async assertActiveAccount(userId: string): Promise<void> {
    const cacheKey = `user:active:${userId}`;

    const cached = await this.cache.get<{
      isActive: boolean;
      scheduledPermanentDeleteAt: string | null;
    }>(cacheKey);

    let isActive: boolean;
    let scheduledPermanentDeleteAt: Date | null;

    if (cached) {
      isActive = cached.isActive;

      scheduledPermanentDeleteAt = cached.scheduledPermanentDeleteAt
        ? new Date(cached.scheduledPermanentDeleteAt)
        : null;
    } else {
      const user = await this.prisma.user.findUnique({
        where: {
          id: userId,
        },
        select: {
          isActive: true,
          scheduledPermanentDeleteAt: true,
        },
      });

      if (!user) {
        throw new NotFoundException('User not found');
      }

      isActive = user.isActive;

      scheduledPermanentDeleteAt = user.scheduledPermanentDeleteAt;

      await this.cache.set(
        cacheKey,
        {
          isActive,
          scheduledPermanentDeleteAt:
            scheduledPermanentDeleteAt?.toISOString() ?? null,
        },
        USER_ACTIVE_CACHE_TTL,
      );
    }

    if (!isActive) {
      if (this.isPastPermanentDeletion(scheduledPermanentDeleteAt)) {
        throw new BadRequestException('Account has been permanently removed');
      }

      throw new BadRequestException(
        'Account is deactivated. Sign in again to reactivate before the scheduled deletion date.',
      );
    }
  }

  async invalidateActiveAccountCache(userId: string): Promise<void> {
    await this.cache.del(`user:active:${userId}`);
  }

  isPastPermanentDeletion(scheduledAt: Date | null): boolean {
    return !!scheduledAt && scheduledAt.getTime() <= Date.now();
  }

  private computeScheduledDeletionDate(): Date {
    const days = this.getDeletionGraceDays();

    const date = new Date();

    date.setDate(date.getDate() + days);

    return date;
  }

  private getDeletionGraceDays(): number {
    const configured = this.config.get<number>('ACCOUNT_DELETION_GRACE_DAYS');

    return configured && configured > 0
      ? configured
      : DEFAULT_ACCOUNT_DELETION_GRACE_DAYS;
  }

  private assertNoRelatedRecords(user: {
    role: ROLE;
    orders: { id: string }[];
    carts: { id: string }[];
    payments: { id: string }[];
  }): void {
    if (
      user.orders.length > 0 ||
      user.carts.length > 0 ||
      user.payments.length > 0
    ) {
      throw new ConflictException(
        'Cannot permanently delete user with existing orders, carts, or payments',
      );
    }
  }

  private assertAccountCanBeModified(
    isActive: boolean,
    scheduledPermanentDeleteAt: Date | null,
  ): void {
    if (isActive) {
      return;
    }

    if (this.isPastPermanentDeletion(scheduledPermanentDeleteAt)) {
      throw new BadRequestException('Account has been permanently removed');
    }

    throw new BadRequestException(
      'Account is deactivated. Sign in again to reactivate before the scheduled deletion date.',
    );
  }

  // ---------------------------------------------------------------------------
  // REFERRAL STATS
  // ---------------------------------------------------------------------------

  async getReferralStats(userId: string): Promise<{
    code: string | null;
    totalReferred: number;
    rewardedCount: number;
    pendingCount: number;
  }> {
    const [referralCode, referred] = await Promise.all([
      this.prisma.referralCode.findUnique({
        where: { userId },
        select: { code: true },
      }),
      this.prisma.referral.findMany({
        where: { referrerId: userId },
        select: { rewardGranted: true },
      }),
    ]);

    const totalReferred = referred.length;
    const rewardedCount = referred.filter((r) => r.rewardGranted).length;
    const pendingCount = totalReferred - rewardedCount;

    return {
      code: referralCode?.code ?? null,
      totalReferred,
      rewardedCount,
      pendingCount,
    };
  }
}
