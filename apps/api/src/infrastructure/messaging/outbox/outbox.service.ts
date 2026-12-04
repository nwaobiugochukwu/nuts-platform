import { currentRequestId } from '@api/common/request-context/request-context.util';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../../cache/redis.constants';
import { randomUUID } from 'node:crypto';
import { OutboxStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { appendEnvelopeRow } from './outbox-append.util';
import type { DomainEvent } from '../events/domain-events.constants';
import type { TypedEventInput } from '../events/event-catalog.types';
import { OutboxRelay } from './outbox.relay';
import {
  OUTBOX_WAKE_CHANNEL,
  OUTBOX_WAKE_PUBLISH_TIMEOUT_MS,
} from './outbox-wake.constants';

@Injectable()
export class OutboxService {
  private readonly logger = new Logger(OutboxService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly outboxRelay?: OutboxRelay,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis?: Redis,
  ) {}

  /**
   * Appends an outbox event inside an ongoing database transaction.
   * Guarantees atomic business mutation + event persistence.
   */
  async appendEvent(
    tx: Prisma.TransactionClient,
    aggregateType: string,
    aggregateId: string,
    eventType: string,
    payload: Record<string, unknown>,
    options: { wakeRelay?: boolean } = {},
  ): Promise<void> {
    const eventId = randomUUID();
    await tx.outboxEvent.create({
      data: {
        id: eventId,
        aggregateType,
        aggregateId,
        eventType,
        // Keep the event identity in the message so consumers can safely
        // deduplicate deliveries across retries and broker redeliveries.
        // The request that caused this event, so the relay can put it back on the message.
        payload: {
          ...payload,
          eventId,
          ...(currentRequestId() && !('requestId' in payload)
            ? { requestId: currentRequestId() }
            : {}),
        },
        status: OutboxStatus.PENDING,
      },
    });

    // Callers inside TransactionRunnerService pass wakeRelay: false and wake the relay
    // after COMMIT; waking it here would race the commit.
    if (options.wakeRelay !== false) this.wakeRelay();
  }

  /**
   * Appends a domain event, wrapped in the standard envelope (ADR 0007), inside an ongoing
   * transaction: it exists if and only if the business change commits. The event type is also
   * the routing key, and the outbox row id is the event id.
   */
  async appendEnvelope<K extends DomainEvent>(
    tx: Prisma.TransactionClient,
    input: TypedEventInput<K>,
    options: { wakeRelay?: boolean } = {},
  ): Promise<string> {
    const eventId = await appendEnvelopeRow(tx, input);
    if (options.wakeRelay !== false) this.wakeRelay();
    return eventId;
  }

  /**
   * Publishes a domain event from code that has no open transaction (a job, a consumer, a workflow
   * activity). The event is one outbox row, written atomically and relayed with the same retries
   * and dead-lettering as every other event, so nothing needs to call the broker directly for a
   * domain event. If the change it reports was written in a transaction, publish with `ctx.publish`
   * inside it instead, so the event exists if and only if the change does.
   */
  async publishStandalone<K extends DomainEvent>(
    input: TypedEventInput<K>,
  ): Promise<string> {
    return this.appendEnvelope(this.prisma, input);
  }

  /**
   * Wakes the relay now; call after the transaction that appended events committed. It wakes the
   * relay in this process if there is one, and sends the wake-up hint to the processes that do run
   * it (the api has no relay). The hint is fire and forget and never throws.
   */
  wakeRelay(): void {
    this.outboxRelay?.notifyNewEvent();
    this.publishWakeHint();
  }

  private publishWakeHint(): void {
    if (!this.redis) return;
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('wake-up hint timed out')),
          OUTBOX_WAKE_PUBLISH_TIMEOUT_MS,
        );
        timer.unref();
      });
      const publish = Promise.resolve(
        this.redis.publish(OUTBOX_WAKE_CHANNEL, String(Date.now())),
      );
      // Swallow a late rejection of the losing promise.
      publish.catch(() => undefined);
      void Promise.race([publish, timeout])
        .catch((err: unknown) => {
          this.logger.debug(
            `Outbox wake-up hint not sent: ${err instanceof Error ? err.message : String(err)}`,
          );
        })
        .finally(() => clearTimeout(timer));
    } catch (err) {
      clearTimeout(timer);
      this.logger.debug(
        `Outbox wake-up hint not sent: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
