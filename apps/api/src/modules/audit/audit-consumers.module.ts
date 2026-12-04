import { Module } from '@nestjs/common';
import { AuditModule } from './audit.module';
import { AuditConsumer } from './consumers/audit.consumer';

/**
 * Consumer wiring for the events program (group `platform`): this domain's queue consumers, and nothing else.
 * Feature modules never provide consumers, so the api process does not load them
 * (see bootstrap/events.module.ts).
 */
@Module({
  imports: [AuditModule],
  providers: [AuditConsumer],
})
export class AuditConsumersModule {}
