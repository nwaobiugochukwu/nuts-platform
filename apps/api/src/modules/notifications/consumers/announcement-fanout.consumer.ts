import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { parseEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import { ProcessedEventService } from '@api/infrastructure/messaging/idempotency/processed-event.service';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { RabbitMQService } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.service';
import {
  DELIVERY_BATCH_SIZE,
  FANOUT_TIME_BUDGET_MS,
} from '@api/modules/announcements/constants/announcement-delivery.constants';
import {
  audienceProblem,
  destinationProblem,
} from '@api/modules/announcements/utils/announcement-validation.util';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AnnouncementAudience, AnnouncementStatus, ROLE } from '@prisma/client';
import { NotificationsService } from '../services/notifications.service';

const HANDLED_TYPES = [DomainEvents.ANNOUNCEMENT_PUBLISHED] as const;

interface AnnouncementPublishedPayload {
  announcementId?: string;
  continuation?: { resumeAfter?: string; sequence?: number };
}

/**
 * Notifies the audience of an announcement once it has been claimed for delivery
 * (`announcement.published`). The admin service used to do this inline in the request process, so
 * a crash left the row PUBLISHING forever and every error became FAILED with no retry.
 *
 * Delivery is resumable and idempotent. Recipients are processed in ascending id order, in chunks;
 * every notification has a per-recipient-per-announcement dedupe key, so a repeated chunk inserts
 * nothing. The cursor is derived from those notifications (the highest recipient already notified),
 * so a retry, a redelivery or a re-claimed stalled lease continues where the last run stopped
 * instead of starting over. Each chunk also moves the row's lease forward. When the audience is
 * exhausted the row becomes PUBLISHED with its recipient count.
 *
 * Each run is time-boxed (FANOUT_TIME_BUDGET_MS, below the queue handler timeout). When the budget
 * is spent and recipients may remain, the run stops cleanly (the last chunk already persisted the
 * cursor) and publishes a continuation, `announcement.published` with `trigger: 'continuation'`, in
 * one transaction. The current message then succeeds, so a continuation never counts as a failed
 * attempt. A duplicate continuation is harmless: it resumes from the cursor, or is a no-op once the
 * row is PUBLISHED; two overlapping runs are kept correct by the dedupe keys.
 *
 * A transient failure (database, broker) is rethrown so the queue retries it. Only a failure that a
 * retry cannot fix (an audience that is no longer allowed, a destination that is not valid) marks
 * the row FAILED and publishes `announcement.failed`, in one transaction.
 */
@Injectable()
export class AnnouncementFanoutConsumer implements OnModuleInit {
  private readonly logger = new Logger(AnnouncementFanoutConsumer.name);

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly transactions: TransactionRunnerService,
    private readonly processed: ProcessedEventService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.rabbitmq.consume<unknown>(
      RABBITMQ_QUEUES.ANNOUNCEMENT_FANOUT,
      async (raw) => {
        const event = parseEnvelope<AnnouncementPublishedPayload>(raw, {
          type: HANDLED_TYPES,
          supportedVersions: [1],
        });
        const { announcementId } = event.payload;
        if (!announcementId) {
          throw new PermanentConsumerError(
            `${event.type} has no announcementId`,
          );
        }
        const sequence = event.payload.continuation?.sequence ?? 0;
        await this.processed.runOnce('announcement-fanout', event.eventId, () =>
          this.fanOut(announcementId, sequence),
        );
      },
    );
  }

  /** Overridable clock (tests). */
  protected now(): number {
    return Date.now();
  }

  private async fanOut(id: string, sequence: number): Promise<void> {
    const startedAt = this.now();
    const announcement = await this.prisma.announcement.findUnique({
      where: { id },
    });
    if (!announcement) {
      this.logger.warn(`Announcement ${id} no longer exists; nothing to send.`);
      return;
    }
    if (announcement.status !== AnnouncementStatus.PUBLISHING) {
      // Already PUBLISHED (a redelivery), archived, or reset: nothing to do.
      return;
    }

    const problem =
      audienceProblem(announcement.audience) ??
      destinationProblem(announcement.audience, announcement.link);
    if (problem) {
      await this.markFailed(id, announcement.audience, problem);
      return;
    }

    const role: Extract<ROLE, 'USER' | 'VENDOR'> =
      announcement.audience === AnnouncementAudience.CUSTOMERS
        ? ROLE.USER
        : ROLE.VENDOR;
    const prefix = `announcement:${id}:${role}:`;

    // Resume after the highest recipient already notified.
    const last = await this.prisma.notification.findFirst({
      where: { dedupeKey: { startsWith: prefix } },
      orderBy: { userId: 'desc' },
      select: { userId: true },
    });
    let lastId: string | undefined = last?.userId;

    let chunks = 0;
    for (;;) {
      // Out of time with (probably) more to do: hand over. At least one chunk per run guarantees progress.
      if (chunks > 0 && this.now() - startedAt >= FANOUT_TIME_BUDGET_MS) {
        await this.scheduleContinuation(
          id,
          announcement.audience,
          lastId,
          sequence + 1,
        );
        return;
      }
      const recipients =
        role === ROLE.USER
          ? await this.prisma.user.findMany({
              where: {
                isActive: true,
                role: ROLE.USER,
                ...(lastId ? { id: { gt: lastId } } : {}),
              },
              select: { id: true },
              orderBy: { id: 'asc' },
              take: DELIVERY_BATCH_SIZE,
            })
          : await this.prisma.vendor.findMany({
              where: {
                isActive: true,
                isApproved: true,
                ...(lastId ? { id: { gt: lastId } } : {}),
              },
              select: { id: true },
              orderBy: { id: 'asc' },
              take: DELIVERY_BATCH_SIZE,
            });
      if (recipients.length === 0) break;

      await this.notifications.createAnnouncementBatch({
        announcementId: id,
        recipients: recipients.map(({ id: recipientId }) => recipientId),
        role,
        title: announcement.title,
        message: announcement.message,
        priority: announcement.priority,
        link: announcement.link,
      });

      chunks += 1;
      lastId = recipients[recipients.length - 1].id;
      // Move the lease forward so the delivery is not mistaken for a stalled one.
      const stillOurs = await this.prisma.announcement.updateMany({
        where: { id, status: AnnouncementStatus.PUBLISHING },
        data: { processingAt: new Date() },
      });
      if (stillOurs.count === 0) {
        this.logger.warn(`Announcement ${id} left PUBLISHING; stopping.`);
        return;
      }
      if (recipients.length < DELIVERY_BATCH_SIZE) break;
    }

    const recipientCount = await this.prisma.notification.count({
      where: { dedupeKey: { startsWith: prefix } },
    });
    await this.transactions.run(
      async (ctx) => {
        const completed = await ctx.tx.announcement.updateMany({
          where: { id, status: AnnouncementStatus.PUBLISHING },
          data: {
            status: AnnouncementStatus.PUBLISHED,
            publishedAt: new Date(),
            processingAt: null,
            recipientCount,
            lastError: null,
          },
        });
        if (completed.count === 0) return;
        await ctx.audit({
          action: 'ANNOUNCEMENT_PUBLISHED',
          entity: 'Announcement',
          entityId: id,
          adminId: announcement.createdByAdminId ?? undefined,
          payload: { audience: announcement.audience, recipientCount },
        });
      },
      { name: 'announcement-fanout.complete', preset: 'short' },
    );
  }

  /** Publishes the continuation (while the row is still PUBLISHING) in one transaction. */
  private async scheduleContinuation(
    id: string,
    audience: AnnouncementAudience,
    resumeAfter: string | undefined,
    sequence: number,
  ): Promise<void> {
    await this.transactions.run(
      async (ctx) => {
        const stillOurs = await ctx.tx.announcement.updateMany({
          where: { id, status: AnnouncementStatus.PUBLISHING },
          data: { processingAt: new Date() },
        });
        if (stillOurs.count === 0) return;
        await ctx.publish({
          type: DomainEvents.ANNOUNCEMENT_PUBLISHED,
          aggregate: { type: 'announcement', id },
          actor: { type: 'system' },
          payload: {
            announcementId: id,
            audience,
            trigger: 'continuation',
            continuation: { resumeAfter, sequence },
          },
        });
      },
      { name: 'announcement-fanout.continue', preset: 'short' },
    );
    this.logger.log(
      `Announcement ${id} fan-out time budget reached; continuation #${sequence} scheduled.`,
    );
  }

  /** A failure no retry can fix: record it on the row and tell the platform, in one transaction. */
  private async markFailed(
    id: string,
    audience: AnnouncementAudience,
    reason: string,
  ): Promise<void> {
    await this.transactions.run(
      async (ctx) => {
        const failed = await ctx.tx.announcement.updateMany({
          where: { id, status: AnnouncementStatus.PUBLISHING },
          data: {
            status: AnnouncementStatus.FAILED,
            processingAt: null,
            lastError: reason.slice(0, 1000),
          },
        });
        if (failed.count === 0) return;
        await ctx.publish({
          type: DomainEvents.ANNOUNCEMENT_FAILED,
          aggregate: { type: 'announcement', id },
          actor: { type: 'system' },
          payload: {
            announcementId: id,
            audience,
            reason: reason.slice(0, 500),
          },
        });
        await ctx.audit({
          action: 'ANNOUNCEMENT_DELIVERY_FAILED',
          entity: 'Announcement',
          entityId: id,
          payload: { error: reason.slice(0, 500) },
        });
      },
      { name: 'announcement-fanout.fail', preset: 'short' },
    );
    this.logger.error(`Announcement ${id} delivery failed: ${reason}`);
  }
}
