import { Injectable, OnModuleInit } from '@nestjs/common';
import { DomainEvents } from '../events/domain-events.constants';
import { isOpsEvent } from '../events/ops-event.util';
import { RABBITMQ_QUEUES } from '../rabbitmq/rabbitmq.constants';
import { RabbitMQService } from '../rabbitmq/rabbitmq.service';
import type { DeadLetterReport } from '../rabbitmq/rabbitmq.service';
import { OutboxService } from './outbox.service';

/**
 * Turns "a message was dead-lettered" into a `dlq.message_dead_lettered` event. The broker service
 * cannot publish through the outbox itself (the outbox relay depends on it), so it calls this
 * listener. Publishing is best effort through the standalone helper (one outbox row): when the
 * database is down the report is lost with a warning from the caller, and dead-lettering is
 * unaffected. Messages from the ops-alerts queue and ops events themselves are skipped, so a
 * failing alert can never raise another alert (no loop).
 */
@Injectable()
export class DlqEventListener implements OnModuleInit {
  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly outbox: OutboxService,
  ) {}

  onModuleInit(): void {
    this.rabbitmq.setDeadLetterListener((report) => this.publish(report));
  }

  async publish(report: DeadLetterReport): Promise<void> {
    if (report.queue === RABBITMQ_QUEUES.OPS_ALERTS) return;
    if (isOpsEvent(report.eventType)) return;
    await this.outbox.publishStandalone({
      type: DomainEvents.DLQ_MESSAGE_DEAD_LETTERED,
      aggregate: { type: 'dlq', id: report.queue },
      payload: report,
    });
  }
}
