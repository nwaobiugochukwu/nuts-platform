import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  AnnouncementAudience,
  AnnouncementStatus,
  NotificationPriority,
  Prisma,
  ROLE,
} from '@prisma/client';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import type { TransactionContext } from '@api/infrastructure/database/transaction-runner.service';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import type { EventActor } from '@api/infrastructure/messaging/events/event-envelope.types';
import {
  CreateAdminAnnouncementDto,
  QueryAdminAnnouncementsDto,
  ScheduleAdminAnnouncementDto,
  UpdateAdminAnnouncementDto,
  type CampaignAnnouncementAudience,
} from '../dto/admin-announcement.dto';
import { summarizeError } from '@api/infrastructure/messaging/events/ops-event.util';
import { PUBLISHING_LEASE_MS } from '../constants/announcement-delivery.constants';
import {
  audienceProblem,
  destinationProblem,
} from '../utils/announcement-validation.util';
import { auditDetails } from '@api/modules/audit/utils/audit-details.util';

type Trigger = 'manual' | 'scheduled' | 'recovery';

@Injectable()
export class AdminAnnouncementsService {
  private readonly logger = new Logger(AdminAnnouncementsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly transactions: TransactionRunnerService,
  ) {}

  async list(query: QueryAdminAnnouncementsDto) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const search = query.search?.trim();
    const where: Prisma.AnnouncementWhereInput = {
      ...(query.audience ? { audience: query.audience } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: 'insensitive' } },
              { message: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.announcement.findMany({
        where,
        include: {
          createdByAdmin: {
            select: { id: true, email: true, firstName: true, lastName: true },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.announcement.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  async getAudienceCounts() {
    const [users, vendors] = await Promise.all([
      this.prisma.user.count({ where: { isActive: true, role: ROLE.USER } }),
      this.prisma.vendor.count({ where: { isActive: true, isApproved: true } }),
    ]);
    return { users, vendors };
  }

  async getOverview() {
    const [audienceCounts, activeCampaigns, published] = await Promise.all([
      this.getAudienceCounts(),
      this.prisma.announcement.count({
        where: {
          status: {
            in: [
              AnnouncementStatus.DRAFT,
              AnnouncementStatus.SCHEDULED,
              AnnouncementStatus.PUBLISHING,
            ],
          },
        },
      }),
      this.prisma.announcement.aggregate({
        where: { status: AnnouncementStatus.PUBLISHED },
        _sum: { recipientCount: true },
      }),
    ]);

    return {
      ...audienceCounts,
      activeCampaigns,
      recipientsReached: published._sum.recipientCount ?? 0,
    };
  }

  async createDraft(dto: CreateAdminAnnouncementDto, adminId: string) {
    this.assertCampaignAudience(dto.audience);
    const link = dto.link?.trim() || null;
    this.assertDestination(dto.audience, link);

    const announcement = await this.transactions.run(
      async (ctx) => {
        const created = await ctx.tx.announcement.create({
          data: {
            title: dto.title.trim(),
            message: dto.message.trim(),
            audience: dto.audience,
            priority: dto.priority ?? NotificationPriority.MEDIUM,
            link,
            createdByAdminId: adminId,
          },
        });
        await ctx.publish({
          type: DomainEvents.ANNOUNCEMENT_DRAFTED,
          aggregate: { type: 'announcement', id: created.id },
          actor: this.actor(adminId),
          payload: {
            announcementId: created.id,
            audience: created.audience,
            adminId,
          },
        });
        return created;
      },
      { name: 'announcement.create', preset: 'short' },
    );

    auditDetails({
      entityId: announcement.id,
      payload: {
        title: announcement.title,
        audience: announcement.audience,
      },
    });
    return announcement;
  }

  async updateDraft(
    id: string,
    dto: UpdateAdminAnnouncementDto,
    adminId?: string,
  ) {
    const current = await this.getAnnouncementOrThrow(id);
    this.assertEditable(current.status);
    const audience = dto.audience ?? current.audience;
    const link =
      dto.link !== undefined ? dto.link?.trim() || null : current.link;
    this.assertCampaignAudience(audience);
    this.assertDestination(audience, link);

    const saved = await this.transactions.run(
      async (ctx) => {
        const updated = await ctx.tx.announcement.updateMany({
          where: {
            id,
            status: {
              in: [AnnouncementStatus.DRAFT, AnnouncementStatus.SCHEDULED],
            },
          },
          data: {
            status: AnnouncementStatus.DRAFT,
            scheduledAt: null,
            lastError: null,
            ...(dto.title !== undefined && { title: dto.title.trim() }),
            ...(dto.message !== undefined && { message: dto.message.trim() }),
            ...(dto.audience !== undefined && { audience: dto.audience }),
            ...(dto.priority !== undefined && { priority: dto.priority }),
            ...(dto.link !== undefined && { link: dto.link?.trim() || null }),
          },
        });
        if (updated.count === 0) {
          throw new ConflictException(
            'The announcement changed before it could be updated',
          );
        }
        const row = await this.getAnnouncementOrThrow(id, ctx.tx);
        await ctx.publish({
          type: DomainEvents.ANNOUNCEMENT_UPDATED,
          aggregate: { type: 'announcement', id },
          actor: this.actor(adminId),
          payload: {
            announcementId: id,
            audience: row.audience,
            ...(adminId && { adminId }),
          },
        });
        return row;
      },
      { name: 'announcement.update', preset: 'short' },
    );

    auditDetails({
      entityId: saved.id,
      payload: {
        status: saved.status,
        audience: saved.audience,
      },
    });
    return saved;
  }

  async schedule(
    id: string,
    dto: ScheduleAdminAnnouncementDto,
    adminId?: string,
  ) {
    const scheduledAt = new Date(dto.scheduledAt);
    if (!Number.isFinite(scheduledAt.getTime()) || scheduledAt <= new Date()) {
      throw new BadRequestException(
        'Choose a future date and time to schedule this announcement',
      );
    }

    const current = await this.getAnnouncementOrThrow(id);
    this.assertEditable(current.status);
    this.assertCampaignAudience(current.audience);
    this.assertDestination(current.audience, current.link);
    const isReschedule = current.status === AnnouncementStatus.SCHEDULED;

    const saved = await this.transactions.run(
      async (ctx) => {
        const scheduled = await ctx.tx.announcement.updateMany({
          where: {
            id,
            status: {
              in: [AnnouncementStatus.DRAFT, AnnouncementStatus.SCHEDULED],
            },
          },
          data: {
            status: AnnouncementStatus.SCHEDULED,
            scheduledAt,
            processingAt: null,
            lastError: null,
          },
        });
        if (scheduled.count === 0) {
          throw new ConflictException(
            'The announcement changed before it could be scheduled',
          );
        }
        const row = await this.getAnnouncementOrThrow(id, ctx.tx);
        const payload = {
          announcementId: id,
          audience: row.audience,
          scheduledAt: scheduledAt.toISOString(),
          ...(adminId && { adminId }),
        };
        if (isReschedule) {
          await ctx.publish({
            type: DomainEvents.ANNOUNCEMENT_RESCHEDULED,
            aggregate: { type: 'announcement', id },
            actor: this.actor(adminId),
            payload: {
              ...payload,
              ...(current.scheduledAt && {
                previousScheduledAt: current.scheduledAt.toISOString(),
              }),
            },
          });
        } else {
          await ctx.publish({
            type: DomainEvents.ANNOUNCEMENT_SCHEDULED,
            aggregate: { type: 'announcement', id },
            actor: this.actor(adminId),
            payload,
          });
        }
        // The durable Temporal timer is set (or replaced) by the announcement-publish trigger consumer
        // from announcement.scheduled / announcement.rescheduled.
        return row;
      },
      { name: 'announcement.schedule', preset: 'short' },
    );

    auditDetails({
      entityId: id,
      payload: { scheduledAt: scheduledAt.toISOString() },
    });
    return saved;
  }

  async publishNow(id: string, adminId?: string) {
    const current = await this.getAnnouncementOrThrow(id);
    this.assertCampaignAudience(current.audience);
    this.assertDestination(current.audience, current.link);
    if (
      current.status === AnnouncementStatus.PUBLISHED ||
      current.status === AnnouncementStatus.ARCHIVED
    ) {
      throw new ConflictException(
        'This announcement can no longer be published',
      );
    }

    const saved = await this.transactions.run(
      async (ctx) => {
        const now = new Date();
        const claimed = await ctx.tx.announcement.updateMany({
          where: {
            id,
            status: {
              in: [
                AnnouncementStatus.DRAFT,
                AnnouncementStatus.SCHEDULED,
                AnnouncementStatus.FAILED,
              ],
            },
          },
          data: {
            status: AnnouncementStatus.PUBLISHING,
            scheduledAt: null,
            processingAt: now,
            lastError: null,
          },
        });

        if (claimed.count === 1) {
          await this.publishClaimed(
            ctx,
            current.audience,
            id,
            'manual',
            adminId,
          );
        } else {
          const latest = await this.getAnnouncementOrThrow(id, ctx.tx);
          if (latest.status !== AnnouncementStatus.PUBLISHING) {
            throw new ConflictException(
              'The announcement status changed before it could be published',
            );
          }
          // Already being delivered: take it over only when that delivery stalled.
          await this.reclaimStale(ctx, latest, now, adminId);
        }
        return this.getAnnouncementOrThrow(id, ctx.tx);
      },
      { name: 'announcement.publish-now', preset: 'short' },
    );

    auditDetails({
      entityId: id,
      payload: { audience: current.audience },
    });
    return saved;
  }

  async archive(id: string, adminId?: string) {
    const current = await this.getAnnouncementOrThrow(id);
    if (
      current.status === AnnouncementStatus.PUBLISHING ||
      current.status === AnnouncementStatus.ARCHIVED
    ) {
      throw new ConflictException(
        'This announcement cannot be archived in its current state',
      );
    }

    const saved = await this.transactions.run(
      async (ctx) => {
        const archived = await ctx.tx.announcement.updateMany({
          where: {
            id,
            status: {
              in: [
                AnnouncementStatus.DRAFT,
                AnnouncementStatus.SCHEDULED,
                AnnouncementStatus.PUBLISHED,
                AnnouncementStatus.FAILED,
              ],
            },
          },
          data: {
            status: AnnouncementStatus.ARCHIVED,
            scheduledAt: null,
          },
        });
        if (archived.count === 0) {
          throw new ConflictException(
            'The announcement changed before it could be archived',
          );
        }
        await ctx.publish({
          type: DomainEvents.ANNOUNCEMENT_ARCHIVED,
          aggregate: { type: 'announcement', id },
          actor: this.actor(adminId),
          payload: {
            announcementId: id,
            audience: current.audience,
            previousStatus: current.status,
            ...(adminId && { adminId }),
          },
        });
        return this.getAnnouncementOrThrow(id, ctx.tx);
      },
      { name: 'announcement.archive', preset: 'short' },
    );

    auditDetails({
      entityId: id,
      payload: { previousStatus: current.status },
    });
    return saved;
  }

  /**
   * Called by the announcement workflow when publishing gave up after its retries. Moves a row that
   * is still SCHEDULED or PUBLISHING to FAILED, records a short sanitized reason and publishes
   * `announcement.failed`, all in one transaction. A row in any other state (already published,
   * archived, rescheduled, or already failed) is left alone, so a repeat is a no-op.
   */
  async markDeliveryFailed(id: string, reason: string): Promise<boolean> {
    const summary = summarizeError(reason);
    return this.transactions.run(
      async (ctx) => {
        const row = await ctx.tx.announcement.findUnique({
          where: { id },
          select: { audience: true },
        });
        if (!row) return false;
        const failed = await ctx.tx.announcement.updateMany({
          where: {
            id,
            status: {
              in: [AnnouncementStatus.SCHEDULED, AnnouncementStatus.PUBLISHING],
            },
          },
          data: {
            status: AnnouncementStatus.FAILED,
            processingAt: null,
            lastError: summary,
          },
        });
        if (failed.count === 0) return false;
        await ctx.publish({
          type: DomainEvents.ANNOUNCEMENT_FAILED,
          aggregate: { type: 'announcement', id },
          actor: { type: 'system' },
          payload: {
            announcementId: id,
            audience: row.audience,
            reason: summary,
          },
        });
        await ctx.audit({
          action: 'ANNOUNCEMENT_DELIVERY_FAILED',
          entity: 'Announcement',
          entityId: id,
          payload: { error: summary },
        });
        return true;
      },
      { name: 'announcement.workflow-fail', preset: 'short' },
    );
  }

  /**
   * Entry point of the Temporal activity when a scheduled announcement's timer fires. It only
   * claims the row (SCHEDULED and due -> PUBLISHING) and publishes `announcement.published` in
   * the same transaction; the announcement-fanout consumer notifies the audience. Safe to call
   * again: a row that is already PUBLISHING, PUBLISHED, ARCHIVED, drafted again or not due is a
   * no-op, and a PUBLISHING row whose lease expired (a stalled delivery) is published again so a
   * retry recovers it. Errors are not swallowed, so Temporal retries.
   */
  async deliverScheduled(id: string): Promise<void> {
    await this.transactions.run(
      async (ctx) => {
        const now = new Date();
        const claimed = await ctx.tx.announcement.updateMany({
          where: {
            id,
            status: AnnouncementStatus.SCHEDULED,
            scheduledAt: { lte: now },
          },
          data: {
            status: AnnouncementStatus.PUBLISHING,
            processingAt: now,
            lastError: null,
          },
        });
        const row = await ctx.tx.announcement.findUnique({ where: { id } });
        if (!row) {
          this.logger.warn(
            `Announcement ${id} no longer exists; nothing to deliver.`,
          );
          return;
        }
        if (claimed.count === 1) {
          await this.publishClaimed(
            ctx,
            row.audience,
            id,
            'scheduled',
            row.createdByAdminId ?? undefined,
          );
          return;
        }
        if (row.status === AnnouncementStatus.PUBLISHING) {
          await this.reclaimStale(
            ctx,
            row,
            now,
            row.createdByAdminId ?? undefined,
          );
          return;
        }
        this.logger.log(
          `Announcement ${id} is ${row.status}${row.scheduledAt ? ` (scheduled ${row.scheduledAt.toISOString()})` : ''}; scheduled delivery skipped.`,
        );
      },
      { name: 'announcement.deliver-scheduled', preset: 'short' },
    );
  }

  /** Publishes `announcement.published` for a row this transaction just claimed. */
  private async publishClaimed(
    ctx: TransactionContext,
    audience: AnnouncementAudience,
    id: string,
    trigger: Trigger,
    adminId?: string,
  ): Promise<void> {
    await ctx.publish({
      type: DomainEvents.ANNOUNCEMENT_PUBLISHED,
      aggregate: { type: 'announcement', id },
      actor: this.actor(adminId),
      payload: {
        announcementId: id,
        audience,
        trigger,
        ...(adminId && { adminId }),
      },
    });
  }

  /**
   * A PUBLISHING row whose lease ran out (its fan-out stalled or was lost) is claimed again by
   * moving the lease forward with a conditional update, then published again. The fan-out resumes
   * where it stopped and never duplicates a notification. A live lease is left alone.
   */
  private async reclaimStale(
    ctx: TransactionContext,
    row: { id: string; audience: AnnouncementAudience },
    now: Date,
    adminId?: string,
  ): Promise<void> {
    const reclaimed = await ctx.tx.announcement.updateMany({
      where: {
        id: row.id,
        status: AnnouncementStatus.PUBLISHING,
        OR: [
          { processingAt: null },
          {
            processingAt: { lt: new Date(now.getTime() - PUBLISHING_LEASE_MS) },
          },
        ],
      },
      data: { processingAt: now },
    });
    if (reclaimed.count === 1) {
      await this.publishClaimed(ctx, row.audience, row.id, 'recovery', adminId);
    }
  }

  private actor(adminId?: string): EventActor {
    return adminId ? { type: 'admin', id: adminId } : { type: 'system' };
  }

  private async getAnnouncementOrThrow(
    id: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const announcement = await client.announcement.findUnique({
      where: { id },
    });
    if (!announcement) throw new NotFoundException('Announcement not found');
    return announcement;
  }

  private assertEditable(status: AnnouncementStatus): void {
    if (
      status !== AnnouncementStatus.DRAFT &&
      status !== AnnouncementStatus.SCHEDULED
    ) {
      throw new ConflictException(
        'Only draft or scheduled announcements can be edited',
      );
    }
  }

  private assertCampaignAudience(
    audience: AnnouncementAudience,
  ): asserts audience is CampaignAnnouncementAudience {
    const problem = audienceProblem(audience);
    if (problem) throw new BadRequestException(problem);
  }

  private assertDestination(
    audience: AnnouncementAudience,
    link: string | null | undefined,
  ): void {
    const problem = destinationProblem(audience, link);
    if (problem) throw new BadRequestException(problem);
  }
}
