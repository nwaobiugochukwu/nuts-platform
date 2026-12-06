import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AdminScope, Prisma, ROLE } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { BCRYPT_COST_FACTOR } from '@api/common/constants/bcrypt.constants';
import {
  CreateAdminStaffDto,
  QueryAdminStaffDto,
  UpdateAdminStaffStatusDto,
  AdminStaffResponseDto,
} from '../dto/admin-staff.dto';
import { auditDetails } from '@api/modules/audit/utils/audit-details.util';

const GOVERNANCE_AUDIT_LOG_SELECT = {
  id: true,
  action: true,
  entity: true,
  entityId: true,
  adminId: true,
  payload: true,
  ipAddress: true,
  createdAt: true,
} as const;

type GovernanceAuditLog = Prisma.AuditLogGetPayload<{
  select: typeof GOVERNANCE_AUDIT_LOG_SELECT;
}>;

export const ADMIN_STAFF_SELECT = {
  id: true,
  email: true,
  role: true,
  scope: true,
  isActive: true,
  firstName: true,
  lastName: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class StaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly transactions: TransactionRunnerService,
  ) {}

  // ---------------------------------------------------------------------------
  // STAFF GOVERNANCE
  // ---------------------------------------------------------------------------

  async getStaffList(query: QueryAdminStaffDto): Promise<{
    items: AdminStaffResponseDto[];
    total: number;
    page: number;
    limit: number;
  }> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const skip = (page - 1) * limit;

    const where: Prisma.AdminWhereInput = query.search
      ? {
          OR: [
            { email: { contains: query.search.trim(), mode: 'insensitive' } },
            {
              firstName: { contains: query.search.trim(), mode: 'insensitive' },
            },
            {
              lastName: { contains: query.search.trim(), mode: 'insensitive' },
            },
          ],
        }
      : {};

    const [items, total] = await Promise.all([
      this.prisma.admin.findMany({
        where,
        select: ADMIN_STAFF_SELECT,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.admin.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  async createStaff(
    dto: CreateAdminStaffDto,
    createdBy?: string,
  ): Promise<AdminStaffResponseDto> {
    const normalizedEmail = dto.email.trim().toLowerCase();

    const existing = await this.prisma.admin.findUnique({
      where: { email: normalizedEmail },
      select: { id: true },
    });

    if (existing) {
      throw new ConflictException('An admin with this email already exists');
    }

    const hashedPassword = await bcrypt.hash(dto.password, BCRYPT_COST_FACTOR);

    const staff = await this.transactions.run(
      async (ctx) => {
        const created = await ctx.tx.admin.create({
          data: {
            email: normalizedEmail,
            password: hashedPassword,
            role: ROLE.ADMIN,
            scope: dto.scope ?? AdminScope.FULL,
            firstName: dto.firstName?.trim() ?? null,
            lastName: dto.lastName?.trim() ?? null,
            isActive: true,
          },
          select: ADMIN_STAFF_SELECT,
        });
        await ctx.publish({
          type: 'staff.created',
          aggregate: { type: 'staff', id: created.id },
          actor: createdBy
            ? { type: 'admin', id: createdBy }
            : { type: 'system' },
          payload: {
            staffId: created.id,
            role: created.role,
            ...(createdBy ? { createdBy } : {}),
          },
        });
        return created;
      },
      { name: 'staff.create' },
    );

    auditDetails({
      entityId: staff.id,
      payload: { email: staff.email, role: staff.role, scope: staff.scope },
    });

    return staff;
  }

  /**
   * Changes what an admin account may use. The account's sessions are revoked (token version +1) so it
   * has to sign in again; the cached account stamp (about a minute) is the only delay.
   */
  async updateStaffScope(
    targetAdminId: string,
    scope: AdminScope,
    performingAdminId: string,
  ): Promise<AdminStaffResponseDto> {
    if (targetAdminId === performingAdminId && scope !== AdminScope.FULL) {
      throw new BadRequestException('You cannot limit your own admin account');
    }
    const admin = await this.prisma.admin.findUnique({
      where: { id: targetAdminId },
      select: { id: true, scope: true },
    });
    if (!admin) throw new NotFoundException('Admin staff not found');
    if (admin.scope === scope) {
      return this.prisma.admin.findUniqueOrThrow({
        where: { id: targetAdminId },
        select: ADMIN_STAFF_SELECT,
      });
    }

    const updated = await this.prisma.admin.update({
      where: { id: targetAdminId },
      data: {
        scope,
        refreshToken: null,
        refreshTokenId: null,
        tokenVersion: { increment: 1 },
      },
      select: ADMIN_STAFF_SELECT,
    });

    auditDetails({
      action: 'ADMIN_STAFF_SCOPE_CHANGED',
      entityId: targetAdminId,
      payload: {
        email: updated.email,
        previousScope: admin.scope,
        newScope: scope,
      },
    });
    return updated;
  }

  async updateStaffStatus(
    targetAdminId: string,
    dto: UpdateAdminStaffStatusDto,
    performingAdminId: string,
  ): Promise<AdminStaffResponseDto> {
    if (targetAdminId === performingAdminId && !dto.isActive) {
      throw new BadRequestException(
        'You cannot deactivate your own admin account',
      );
    }

    const admin = await this.prisma.admin.findUnique({
      where: { id: targetAdminId },
      select: { id: true, email: true, isActive: true },
    });

    if (!admin) {
      throw new NotFoundException('Admin staff not found');
    }

    const updated = await this.transactions.run(
      async (ctx) => {
        const row = await ctx.tx.admin.update({
          where: { id: targetAdminId },
          data: {
            isActive: dto.isActive,
            // Invalidate all existing tokens if deactivating
            ...(!dto.isActive
              ? {
                  refreshToken: null,
                  refreshTokenId: null,
                  tokenVersion: { increment: 1 },
                }
              : {}),
          },
          select: ADMIN_STAFF_SELECT,
        });
        if (admin.isActive !== dto.isActive) {
          await ctx.publish({
            type: 'staff.status_changed',
            aggregate: { type: 'staff', id: targetAdminId },
            actor: { type: 'admin', id: performingAdminId },
            payload: {
              staffId: targetAdminId,
              active: dto.isActive,
              changedBy: performingAdminId,
            },
          });
        }
        return row;
      },
      { name: 'staff.status' },
    );

    auditDetails({
      action: dto.isActive
        ? 'ADMIN_STAFF_ACTIVATED'
        : 'ADMIN_STAFF_DEACTIVATED',
      entityId: targetAdminId,
      payload: {
        email: updated.email,
        previousActive: admin.isActive,
        newActive: dto.isActive,
      },
    });

    return updated;
  }

  async getGovernanceAuditLogs(limit = 50): Promise<GovernanceAuditLog[]> {
    return this.prisma.auditLog.findMany({
      take: Math.min(limit, 100),
      orderBy: { createdAt: 'desc' },
      select: GOVERNANCE_AUDIT_LOG_SELECT,
    });
  }
}
