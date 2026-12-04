import { Module } from '@nestjs/common';
import { DlqEventListener } from './dlq-event.listener';

/** Dead-letter reporting for the events program, the only one whose consumers dead-letter messages. */
@Module({ providers: [DlqEventListener] })
export class DlqEventModule {}
