import {
  REQUEST_ID_HEADER,
  sanitizeRequestId,
} from '@api/common/request-context/request-context.util';
import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { OutboxStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { DomainEvents } from '../events/domain-events.constants';
import { isOpsEvent, summarizeError } from '../events/ops-event.util';
import { RabbitMQService } from '../rabbitmq/rabbitmq.service';
import { appendEnvelopeRow } from './outbox-append.util';
import { isOutboxExhausted, outboxRetryDelayMs } from './outbox-backoff.util';
import {
  getErrorCode,
  getErrorMessage,
} from '@api/common/utils/error-details.util';

/** The stalled report becomes an ops event at most this often. */
export const STALLED_PUBLISH_INTERVAL_MS = 15 * 60 * 1000;

/** Immediate follow-up passes after wake hints that arrived mid-pass, before falling back to the poll. */
export const MAX_TRAILING_PASSES = 5;

@Injectable()
export class OutboxRelay {
  private readonly logger = new Logger(OutboxRelay.name);
  private isProcessing = false;
  /** A wake arrived while a pass was running; one more pass is owed. */
  private wakePending = false;
  private warnedMissingTable = false;
  private warnedBrokerUnavailable = false;
  private readonly staleClaimMs = 5 * 60 * 1000;
  private claimed = new Map<string, number>();
  private claimedTypes = new Map<string, string>();
  private lastStalledPublishAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly rabbitmq: RabbitMQService,
  ) {}

  /**
   * Signals the relay that a new outbox event has been persisted.
   * Wakes the relay immediately; the regular poll also catches events that
   * become visible only after the surrounding database transaction commits.
   */
  public notifyNewEvent(): void {
    // A wake mid-pass is not dropped: rows committed after that pass read the table need one more
    // pass. Any number of wakes during one pass owe just one.
    if (this.isProcessing) this.wakePending = true;
    void this.processOutboxEvents();
  }

  /**
   * Polls the outbox_events table for PENDING events when RabbitMQ is online.
   * Polls at a fixed interval so events appended inside an open transaction are
   * picked up on the next tick if the immediate wake-up ran before commit.
   */
  @Interval(10000)
  async processOutboxEvents(): Promise<void> {
    if (this.isProcessing) return;
    await this.runPass();
    // Follow-up passes for wakes that arrived mid-pass, capped so a constant stream of wakes cannot
    // monopolise the event loop; past the cap the poll takes over.
    for (let i = 0; this.wakePending && i < MAX_TRAILING_PASSES; i += 1) {
      this.wakePending = false;
      await this.runPass();
    }
    this.wakePending = false;
  }

  private async runPass(): Promise<void> {
    if (this.isProcessing) return;
    if (!this.rabbitmq.isAvailable()) {
      if (!this.warnedBrokerUnavailable) {
        this.logger.warn(
          'Outbox relay is paused because RabbitMQ is unavailable; pending events will be retried after the broker reconnects.',
        );
        this.warnedBrokerUnavailable = true;
      }
      return;
    }

    if (this.warnedBrokerUnavailable) {
      this.logger.log('RabbitMQ is available again; resuming outbox delivery.');
      this.warnedBrokerUnavailable = false;
    }

    this.isProcessing = true;

    try {
      const staleBefore = new Date(Date.now() - this.staleClaimMs);
      const pendingEvents = await this.prisma.$transaction(async (tx) => {
        const events = await tx.$queryRaw<
          Array<{
            id: string;
            eventType: string;
            payload: unknown;
            attempts: number;
          }>
        >`
          SELECT id, "eventType", payload, attempts
          FROM "outbox_events"
          WHERE (
              status = 'PENDING'
              OR (
                status = 'FAILED'
                AND (next_attempt_at IS NULL OR next_attempt_at <= now())
              )
              OR (status = 'PROCESSING' AND "updatedAt" < ${staleBefore})
            )
          ORDER BY "createdAt" ASC
          LIMIT 50
          FOR UPDATE SKIP LOCKED
        `;
        if (events.length > 0) {
          await tx.outboxEvent.updateMany({
            where: { id: { in: events.map((event) => event.id) } },
            data: { status: OutboxStatus.PROCESSING },
          });
        }
        return events;
      });
      this.claimed = new Map(
        pendingEvents.map((event) => [event.id, event.attempts]),
      );
      this.claimedTypes = new Map(
        pendingEvents.map((event) => [event.id, event.eventType]),
      );

      if (pendingEvents.length === 0) {
        return;
      }

      // The transaction above atomically claimed these rows under database locks.

      // 2. Publish concurrently to RabbitMQ
      const publishedIds: string[] = [];
      const failedIds: string[] = [];

      await Promise.all(
        pendingEvents.map(async (event) => {
          // Put the originating request id back on the message header.
          const requestId = sanitizeRequestId(
            (event.payload as { requestId?: unknown } | null)?.requestId,
          );
          const success = await this.rabbitmq.publish(
            event.eventType,
            event.payload,
            // The outbox row id is the message id: consumers use it to ignore a redelivery.
            {
              messageId: event.id,
              ...(requestId
                ? { headers: { [REQUEST_ID_HEADER]: requestId } }
                : {}),
            },
          );
          if (success) {
            publishedIds.push(event.id);
          } else {
            failedIds.push(event.id);
          }
        }),
      );

      // 3. Batch settle successful publishes in a single updateMany
      if (publishedIds.length > 0) {
        await this.prisma.outboxEvent.updateMany({
          where: { id: { in: publishedIds } },
          data: {
            status: OutboxStatus.PUBLISHED,
            processedAt: new Date(),
          },
        });
      }

      // 4. Failed publishes: back off, or give up and mark DEAD
      await this.settleFailures(
        failedIds,
        'RabbitMQ publish failed or disconnected',
      );
    } catch (err: unknown) {
      const errorMessage = getErrorMessage(err);
      if (this.claimed.size > 0) {
        await this.settleFailures(
          [...this.claimed.keys()],
          errorMessage.slice(0, 1000),
          true,
        ).catch((settleError: unknown) => {
          this.logger.error(
            `Failed settling claimed outbox rows: ${getErrorMessage(settleError)}`,
          );
        });
        this.claimed = new Map();
      }
      if (
        getErrorCode(err) === 'P2021' ||
        (errorMessage.includes('outbox_events') &&
          errorMessage.includes('does not exist'))
      ) {
        if (!this.warnedMissingTable) {
          this.logger.warn(
            'Table public.outbox_events does not exist yet. Relay is idling until migrations or prisma db push are executed.',
          );
          this.warnedMissingTable = true;
        }
        return;
      }
      this.logger.error(`Error in outbox relay execution: ${errorMessage}`);
    } finally {
      this.claimed = new Map();
      this.claimedTypes = new Map();
      this.isProcessing = false;
    }
  }

  /**
   * Records a failed publish for each id: the next attempt waits an exponentially growing,
   * jittered delay; after the last allowed attempt the row becomes DEAD (alerted on and
   * replayable with `npm run outbox -- replay`). `onlyProcessing` guards the crash path so a
   * row another relay already settled is left alone.
   */
  private async settleFailures(
    ids: string[],
    lastError: string,
    onlyProcessing = false,
  ): Promise<void> {
    await Promise.all(
      ids.map(async (id) => {
        const attemptsMade = (this.claimed.get(id) ?? 0) + 1;
        const dead = isOutboxExhausted(attemptsMade);
        const data = {
          status: dead ? OutboxStatus.DEAD : OutboxStatus.FAILED,
          attempts: { increment: 1 },
          lastError,
          nextAttemptAt: dead
            ? null
            : new Date(Date.now() + outboxRetryDelayMs(attemptsMade)),
        };
        const where = {
          id,
          ...(onlyProcessing ? { status: OutboxStatus.PROCESSING } : {}),
        };
        const eventType = this.claimedTypes.get(id);
        if (dead && eventType && !isOpsEvent(eventType)) {
          // The ops event is written in the same transaction as the status change, so a DEAD row
          // is never silent. An ops event that itself dies does not publish another (no loop).
          await this.prisma.$transaction(async (tx) => {
            const result = await tx.outboxEvent.updateMany({ where, data });
            if (result.count === 0) return;
            await appendEnvelopeRow(tx, {
              type: DomainEvents.OUTBOX_EVENT_DEAD,
              aggregate: { type: 'outbox', id },
              payload: {
                outboxEventId: id,
                eventType,
                attempts: attemptsMade,
                lastError: summarizeError(lastError),
              },
            });
          });
        } else {
          await this.prisma.outboxEvent.updateMany({ where, data });
        }
        if (dead) {
          this.logger.error(
            `Outbox event ${id} is DEAD after ${attemptsMade} attempts: ${lastError}`,
          );
        }
      }),
    );
  }

  /**
   * Events that exhausted every retry are kept for 180 days so they can be investigated and
   * replayed, then removed: their payloads can hold personal data and would otherwise live forever.
   */
  private async pruneDeadEvents(): Promise<void> {
    const cutoff = new Date(Date.now() - 180 * 24 * 60 * 60 * 1000);
    const result = await this.prisma.outboxEvent.deleteMany({
      where: { status: OutboxStatus.DEAD, createdAt: { lt: cutoff } },
    });
    if (result.count > 0) {
      this.logger.log(
        `Outbox retention removed ${result.count} dead event(s) older than 180 days.`,
      );
    }
  }

  // Run by the `outbox-published-retention-cleanup` Temporal Schedule (scheduled-jobs.constants.ts).
  async prunePublishedEvents(): Promise<void> {
    const retentionCutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);

    try {
      const expiredEvents = await this.prisma.outboxEvent.findMany({
        where: {
          status: OutboxStatus.PUBLISHED,
          processedAt: { lt: retentionCutoff },
        },
        select: { id: true },
        orderBy: { processedAt: 'asc' },
        take: 1000,
      });

      await this.pruneDeadEvents();
      if (expiredEvents.length === 0) return;

      const result = await this.prisma.outboxEvent.deleteMany({
        where: {
          id: { in: expiredEvents.map((event) => event.id) },
          status: OutboxStatus.PUBLISHED,
        },
      });

      this.logger.log(
        `Outbox retention removed ${result.count} published event(s) older than 90 days.`,
      );
    } catch (err: unknown) {
      this.logger.error(
        `Outbox retention cleanup failed: ${getErrorMessage(err)}`,
      );
    }
  }

  // Run by the `outbox-stalled-event-alert` Temporal Schedule (scheduled-jobs.constants.ts).
  async reportStalledEvents(): Promise<void> {
    try {
      const now = Date.now();
      const events = await this.prisma.outboxEvent.findMany({
        where: {
          OR: [
            {
              status: OutboxStatus.PENDING,
              createdAt: { lt: new Date(now - 2 * 60 * 1000) },
            },
            {
              status: OutboxStatus.PROCESSING,
              updatedAt: { lt: new Date(now - this.staleClaimMs) },
            },
            { status: OutboxStatus.DEAD },
          ],
        },
        orderBy: { createdAt: 'asc' },
        take: 20,
        select: {
          id: true,
          eventType: true,
          status: true,
          attempts: true,
          lastError: true,
          createdAt: true,
        },
      });
      if (events.length > 0) {
        this.publishStalledReport(events, now);
        this.logger.error(
          `Outbox reliability alert: sample contains ${events.length} delayed, stuck, or exhausted event(s) (maximum 20). RabbitMQ available: ${this.rabbitmq.isAvailable()}. PENDING rows with zero attempts have not been claimed by the relay. Sample: ${JSON.stringify(events)}`,
        );
      }
    } catch (error: unknown) {
      this.logger.warn(
        `Unable to inspect outbox health: ${getErrorMessage(error)}`,
      );
    }
  }

  /**
   * Publishes the stalled report as an ops event, at most once per interval even though the check
   * runs every 5 minutes and DEAD rows stay in the sample until they are replayed. Best effort:
   * the broker or database may be the thing that is unhealthy, so a failure only logs.
   */
  private publishStalledReport(
    events: Array<{
      id: string;
      eventType: string;
      status: OutboxStatus;
      attempts: number;
      createdAt: Date;
    }>,
    now: number,
  ): void {
    if (now - this.lastStalledPublishAt < STALLED_PUBLISH_INTERVAL_MS) return;
    this.lastStalledPublishAt = now;
    const count = (status: OutboxStatus) =>
      events.filter((event) => event.status === status).length;
    const oldest = Math.min(
      ...events.map((event) => event.createdAt.getTime()),
    );
    this.prisma
      .$transaction((tx) =>
        appendEnvelopeRow(tx, {
          type: DomainEvents.OUTBOX_EVENT_STALLED,
          aggregate: { type: 'outbox', id: 'relay' },
          payload: {
            pending: count(OutboxStatus.PENDING),
            stuck: count(OutboxStatus.PROCESSING),
            dead: count(OutboxStatus.DEAD),
            oldestAgeSeconds: Math.max(0, Math.round((now - oldest) / 1000)),
            brokerAvailable: this.rabbitmq.isAvailable(),
            sample: events.slice(0, 10).map((event) => ({
              outboxEventId: event.id,
              eventType: event.eventType,
              status: event.status,
              attempts: event.attempts,
            })),
          },
        }),
      )
      .catch((error: unknown) => {
        // Retry at the next check rather than waiting a whole interval.
        this.lastStalledPublishAt = 0;
        this.logger.warn(
          `Could not publish the outbox stalled report: ${getErrorMessage(error)}`,
        );
      });
  }
}
