import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { parseEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import type {
  AnnouncementArchivedPayload,
  AnnouncementRescheduledPayload,
} from '@api/infrastructure/messaging/events/event-payloads.types';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { RabbitMQService } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.service';
import { WorkflowClientService } from '@api/infrastructure/workflows/workflow-client.service';
import { TASK_QUEUES } from '@api/infrastructure/workflows/workflow.config';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

const HANDLED_TYPES = [
  DomainEvents.ANNOUNCEMENT_SCHEDULED,
  DomainEvents.ANNOUNCEMENT_RESCHEDULED,
  DomainEvents.ANNOUNCEMENT_ARCHIVED,
] as const;

type Payload = Partial<AnnouncementRescheduledPayload> &
  Partial<AnnouncementArchivedPayload>;

/**
 * Owns the publish timer of a scheduled announcement (workflow `announcement:<id>`).
 *
 * - `announcement.scheduled` starts the workflow with the `scheduledAt` of the event. A duplicate start is a
 *   no-op while it runs or after it finished normally (it published); only a terminated run may be replaced.
 * - `announcement.rescheduled` replaces the timer: the running workflow is terminated (none running is fine)
 *   and a new one starts with the new `scheduledAt`. Terminating first is needed because the workflow id is
 *   the business key, so without it the old timer would stay in place and fire at the old time.
 * - `announcement.archived` terminates the workflow so an archived announcement is never published.
 *
 * Replacing a timer is idempotent: a redelivered reschedule terminates the run and starts another with the
 * same time. The queue is read one message at a time so the events of one announcement keep their order.
 * If Temporal cannot be reached the handler throws and the queue retries.
 */
@Injectable()
export class AnnouncementPublishTriggerConsumer implements OnModuleInit {
  private readonly logger = new Logger(AnnouncementPublishTriggerConsumer.name);

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly temporal: WorkflowClientService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.rabbitmq.consume<unknown>(
      RABBITMQ_QUEUES.WF_ANNOUNCEMENT,
      async (raw) => {
        const event = parseEnvelope<Payload>(raw, {
          type: HANDLED_TYPES,
          supportedVersions: [1],
        });
        const { announcementId } = event.payload;
        if (!announcementId) {
          throw new PermanentConsumerError(
            `${event.type} has no announcementId`,
          );
        }
        const workflowId = `announcement:${announcementId}`;

        if (event.type === DomainEvents.ANNOUNCEMENT_ARCHIVED) {
          await this.temporal.terminate(workflowId, 'announcement archived');
          return;
        }

        const scheduledAtMs = Date.parse(event.payload.scheduledAt ?? '');
        if (!Number.isFinite(scheduledAtMs)) {
          throw new PermanentConsumerError(
            `${event.type} has no usable scheduledAt`,
          );
        }
        const isReschedule =
          event.type === DomainEvents.ANNOUNCEMENT_RESCHEDULED;
        if (isReschedule) {
          await this.temporal.terminate(workflowId, 'announcement rescheduled');
        }
        const result = await this.temporal.startWorkflow({
          workflowType: 'announcementPublishWorkflow',
          workflowId,
          taskQueue: TASK_QUEUES.comms,
          args: [{ announcementId, scheduledAtMs }],
          idReusePolicy: isReschedule
            ? 'ALLOW_DUPLICATE'
            : 'ALLOW_DUPLICATE_FAILED_ONLY',
        });
        if (!result.started) {
          this.logger.debug(
            `Publish workflow for announcement ${announcementId} already exists; ignoring duplicate.`,
          );
        }
      },
    );
  }
}
