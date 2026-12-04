import { Global, Module } from '@nestjs/common';
import { OutboxWakeListener } from './outbox-wake.listener';
import { OutboxRelay } from './outbox.relay';

/**
 * The outbox relay (moves PENDING rows to the broker). Imported by the programs that deliver
 * events: EventsModule (which also runs its 10-second poll, through ScheduleModule) and
 * WorkflowsModule (wake-up and the outbox maintenance jobs only; it has no ScheduleModule, so no
 * poll). The api does not import it. It is global so OutboxService can wake it after a commit
 * wherever it is loaded. OutboxWakeListener is here too, so exactly the programs that run the relay
 * also listen for the cross-process wake-up hint (Redis, ADR 0006).
 */
@Global()
@Module({
  providers: [OutboxRelay, OutboxWakeListener],
  exports: [OutboxRelay],
})
export class OutboxRelayModule {}
