import { Global, Module } from '@nestjs/common';
import { RabbitMQModule } from '../rabbitmq/rabbitmq.module';
import { OutboxService } from './outbox.service';

/**
 * Writes events to the outbox (every program that publishes). Delivery is a separate piece of
 * wiring: OutboxRelayModule (the events program and Temporal worker) and DlqEventModule (the
 * events program).
 */
@Global()
@Module({
  imports: [RabbitMQModule],
  providers: [OutboxService],
  exports: [OutboxService],
})
export class OutboxModule {}
