import { Module } from '@nestjs/common';
import { AppModule } from '../app.module';
import { EventsModule } from './events.module';

/**
 * The single-process debug role (`PROCESS_ROLE=all`): the HTTP application and every events
 * consumer in one process. It only combines the two roots. Shared modules are static classes, so
 * Nest loads each of them once, and nothing is registered twice.
 */
@Module({ imports: [AppModule, EventsModule.forGroups()] })
export class AllModule {}
