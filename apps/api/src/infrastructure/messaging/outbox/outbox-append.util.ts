import { currentRequestId } from '@api/common/request-context/request-context.util';
import { OutboxStatus, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { DomainEvent } from '../events/domain-events.constants';
import type { TypedEventInput } from '../events/event-catalog.types';
import { buildEnvelope } from '../events/event-envelope.util';

/**
 * Writes one enveloped event as a PENDING outbox row inside the given transaction and returns its
 * id. It does not wake the relay (the caller does, after COMMIT). Kept free of any service so the
 * relay itself can publish an operations event in the transaction that marks a row DEAD without a
 * circular dependency on `OutboxService`.
 */
export async function appendEnvelopeRow<K extends DomainEvent>(
  tx: Prisma.TransactionClient,
  input: TypedEventInput<K>,
): Promise<string> {
  const eventId = randomUUID();
  const envelope = buildEnvelope(input, {
    eventId,
    requestId: currentRequestId(),
  });
  await tx.outboxEvent.create({
    data: {
      id: eventId,
      aggregateType: input.aggregate.type,
      aggregateId: input.aggregate.id,
      eventType: input.type,
      payload: envelope as unknown as Prisma.InputJsonValue,
      status: OutboxStatus.PENDING,
    },
  });
  return eventId;
}
