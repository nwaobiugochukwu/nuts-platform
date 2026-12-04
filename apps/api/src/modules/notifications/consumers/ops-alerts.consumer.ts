import { REDIS_CLIENT } from '@api/infrastructure/cache/redis.constants';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { parseEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import type {
  AnnouncementFailedPayload,
  DlqMessageDeadLetteredPayload,
  OutboxEventDeadPayload,
  OutboxEventStalledPayload,
  PaymentWebhookFailedPayload,
  WorkflowFailedPayload,
} from '@api/infrastructure/messaging/events/event-payloads.types';
import { summarizeError } from '@api/infrastructure/messaging/events/ops-event.util';
import { ProcessedEventService } from '@api/infrastructure/messaging/idempotency/processed-event.service';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import {
  RABBITMQ_QUEUES,
  RABBITMQ_ROUTING_KEYS,
} from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { RabbitMQService } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.service';
import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { NotificationPriority, NotificationType, ROLE } from '@prisma/client';
import type Redis from 'ioredis';

/**
 * `payment.reconciliation_needed` is deliberately not bound here: the refund-events consumer already
 * notifies the admins about it, and binding it again would send each admin a second notice.
 */
const HANDLED_TYPES = [
  DomainEvents.DLQ_MESSAGE_DEAD_LETTERED,
  DomainEvents.OUTBOX_EVENT_DEAD,
  DomainEvents.OUTBOX_EVENT_STALLED,
  DomainEvents.PAYMENT_WEBHOOK_FAILED,
  DomainEvents.ANNOUNCEMENT_FAILED,
  DomainEvents.WORKFLOW_FAILED,
] as const;

/** At most one notice per (event type, key) in this window; repeats are counted, not sent. */
export const OPS_ALERT_WINDOW_SECONDS = 10 * 60;
/** How long a count of suppressed repeats waits for the next notice before it is forgotten. */
const SUPPRESSED_COUNT_TTL_SECONDS = 60 * 60;

const gateKey = (type: string, key: string) =>
  `nuts:ops-alert:gate:${type}:${key}`;
const suppressedKey = (type: string, key: string) =>
  `nuts:ops-alert:suppressed:${type}:${key}`;

interface Alert {
  /** What the rate limit groups by, together with the event type: a queue name, an event type... */
  key: string;
  title: string;
  message: string;
  link: string;
  metadata: Record<string, unknown>;
}

/**
 * Tells every active admin in the app when the platform itself has a problem: a message went to the
 * dead-letter queue, an outbox row died or stalled, a payment webhook keeps failing, an
 * announcement failed to deliver, or a workflow ended in failure. The notices carry names, counts and ids only, never a message body
 * or anything about a customer.
 *
 * A flood must not become spam: at most one notice per event type and key (the queue, the event
 * type, the provider, the announcement, the workflow type) every 10 minutes, kept as a Redis key with a TTL. Repeats
 * inside the window are counted and the count is added to the next notice. If Redis is unreachable
 * the notice is sent anyway (a duplicate is better than silence). Redelivery is skipped by event
 * id, and every notice carries a dedupe key built from the event id.
 */
@Injectable()
export class OpsAlertsConsumer implements OnModuleInit {
  private readonly logger = new Logger(OpsAlertsConsumer.name);

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly prisma: PrismaService,
    private readonly transactions: TransactionRunnerService,
    private readonly processed: ProcessedEventService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.rabbitmq.consume<unknown>(
      RABBITMQ_QUEUES.OPS_ALERTS,
      async (raw) => {
        const event = parseEnvelope(raw, {
          type: HANDLED_TYPES,
          supportedVersions: [1],
        });
        await this.processed.runOnce('ops-alerts', event.eventId, () =>
          this.handle(event.type, event.eventId, event.payload),
        );
      },
    );
  }

  private async handle(
    type: string,
    eventId: string,
    payload: unknown,
  ): Promise<void> {
    const alert = this.describe(type, payload);
    const suppressed = await this.acquire(type, alert.key);
    if (suppressed === null) return; // inside the window: counted, not sent
    try {
      const admins = await this.activeAdmins();
      await this.enqueue(type, eventId, alert, admins, suppressed);
    } catch (error) {
      // Nothing was sent: free the window so the retry is not mistaken for a repeat.
      await this.release(type, alert.key, suppressed);
      throw error;
    }
  }

  private describe(type: string, payload: unknown): Alert {
    switch (type) {
      case DomainEvents.DLQ_MESSAGE_DEAD_LETTERED: {
        const p = payload as DlqMessageDeadLetteredPayload;
        if (!p.queue) {
          throw new PermanentConsumerError('dlq event has no queue');
        }
        return {
          key: p.queue,
          title: 'A message was dead-lettered',
          message: `A message on ${p.queue}${p.eventType ? ` (${p.eventType})` : ''} was moved to the dead-letter queue (${p.reason}, ${p.attempts} retries): ${p.errorName}. Look at the queue before the message is lost.`,
          link: '/admin/platform',
          metadata: {
            queue: p.queue,
            routingKey: p.routingKey,
            eventType: p.eventType,
            messageId: p.messageId,
            attempts: p.attempts,
            reason: p.reason,
          },
        };
      }
      case DomainEvents.OUTBOX_EVENT_DEAD: {
        const p = payload as OutboxEventDeadPayload;
        if (!p.eventType) {
          throw new PermanentConsumerError('outbox dead event has no type');
        }
        return {
          key: p.eventType,
          title: 'An event could not be published',
          message: `An outbox ${p.eventType} event was marked DEAD after ${p.attempts} attempts and will not be sent until it is replayed (npm run outbox -- replay). Last error: ${summarizeError(p.lastError)}`,
          link: '/admin/platform',
          metadata: {
            outboxEventId: p.outboxEventId,
            eventType: p.eventType,
            attempts: p.attempts,
          },
        };
      }
      case DomainEvents.OUTBOX_EVENT_STALLED: {
        const p = payload as OutboxEventStalledPayload;
        return {
          key: 'relay',
          title: 'The event outbox is stalled',
          message: `The outbox has delayed or stuck events: ${p.pending} waiting, ${p.stuck} stuck, ${p.dead} dead; the oldest is ${Math.round(p.oldestAgeSeconds / 60)} minutes old. Broker ${p.brokerAvailable ? 'is reachable' : 'is NOT reachable'}.`,
          link: '/admin/platform',
          metadata: {
            pending: p.pending,
            stuck: p.stuck,
            dead: p.dead,
            oldestAgeSeconds: p.oldestAgeSeconds,
            brokerAvailable: p.brokerAvailable,
          },
        };
      }
      case DomainEvents.PAYMENT_WEBHOOK_FAILED: {
        const p = payload as PaymentWebhookFailedPayload;
        return {
          key: p.provider,
          title: 'A payment webhook is failing',
          message: `A ${p.provider} ${p.eventType} webhook failed to process (attempt ${p.attempts})${p.reason ? `: ${summarizeError(p.reason)}` : ''}. A payment may not be reflected in its order until it is processed.`,
          link: '/admin/order',
          metadata: {
            inboxId: p.inboxId,
            provider: p.provider,
            eventType: p.eventType,
            attempts: p.attempts,
          },
        };
      }
      case DomainEvents.ANNOUNCEMENT_FAILED: {
        const p = payload as AnnouncementFailedPayload;
        return {
          key: p.announcementId,
          title: 'An announcement failed to deliver',
          message: `Announcement ${p.announcementId} (${p.audience}) failed to deliver: ${summarizeError(p.reason)}`,
          link: '/admin/announcements',
          metadata: {
            announcementId: p.announcementId,
            audience: p.audience,
          },
        };
      }
      case DomainEvents.WORKFLOW_FAILED: {
        const p = payload as WorkflowFailedPayload;
        if (!p.workflowType) {
          throw new PermanentConsumerError('workflow failure has no type');
        }
        return {
          key: p.workflowType,
          title: 'A workflow failed',
          message: `Workflow ${p.workflowType} (${p.workflowId}) on ${p.taskQueue} ended in failure after its retries ran out: ${summarizeError(p.reason)}. Look at it in Temporal.`,
          link: '/admin/platform',
          metadata: {
            workflowType: p.workflowType,
            workflowId: p.workflowId,
            taskQueue: p.taskQueue,
          },
        };
      }
      default:
        throw new PermanentConsumerError(`No handler for ${type}`);
    }
  }

  /**
   * Claims the window for (type, key). Returns how many repeats were suppressed since the last notice
   * (0 or more) when this event may notify, or null when it is a repeat inside the window.
   */
  private async acquire(type: string, key: string): Promise<number | null> {
    try {
      const won = await this.redis.set(
        gateKey(type, key),
        '1',
        'EX',
        OPS_ALERT_WINDOW_SECONDS,
        'NX',
      );
      if (won !== 'OK') {
        const count = await this.redis.incr(suppressedKey(type, key));
        if (count === 1) {
          await this.redis.expire(
            suppressedKey(type, key),
            SUPPRESSED_COUNT_TTL_SECONDS,
          );
        }
        return null;
      }
      const previous = await this.redis.getdel(suppressedKey(type, key));
      return Number(previous) || 0;
    } catch (error) {
      this.logger.warn(
        `Ops alert rate limit unavailable (${error instanceof Error ? error.message : 'unknown'}); notifying without it`,
      );
      return 0;
    }
  }

  private async release(
    type: string,
    key: string,
    suppressed: number,
  ): Promise<void> {
    try {
      await this.redis.del(gateKey(type, key));
      if (suppressed > 0) {
        await this.redis.incrby(suppressedKey(type, key), suppressed);
      }
    } catch {
      // The retry may be treated as a repeat; the notice is lost, not duplicated.
    }
  }

  private async activeAdmins(): Promise<string[]> {
    const admins = await this.prisma.admin.findMany({
      where: { isActive: true },
      select: { id: true },
    });
    return admins.map((admin) => admin.id);
  }

  /** The notices are queued as `notification.dispatch` commands in one transaction, all or none. */
  private async enqueue(
    type: string,
    eventId: string,
    alert: Alert,
    admins: string[],
    suppressed: number,
  ): Promise<void> {
    if (admins.length === 0) return;
    const message =
      suppressed > 0
        ? `${alert.message} (${suppressed} similar alert${suppressed === 1 ? ' was' : 's were'} held back in the last 10 minutes.)`
        : alert.message;
    await this.transactions.run(
      async (ctx) => {
        for (const adminId of admins) {
          const dedupeKey = `OPS_ALERT:${type}:${eventId}:ADMIN:${adminId}`;
          await ctx.emit(
            'notification',
            dedupeKey,
            RABBITMQ_ROUTING_KEYS.NOTIFICATION_DISPATCH,
            {
              userId: adminId,
              role: ROLE.ADMIN,
              type: NotificationType.SYSTEM_ANNOUNCEMENT,
              title: alert.title,
              message,
              priority: NotificationPriority.HIGH,
              link: alert.link,
              metadata: { ...alert.metadata, eventId, suppressed },
              dedupeKey,
            },
          );
        }
      },
      { name: 'ops-alerts.notify' },
    );
  }
}
