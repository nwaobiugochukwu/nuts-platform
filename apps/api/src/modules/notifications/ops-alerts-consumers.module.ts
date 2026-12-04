import { Module } from '@nestjs/common';
import { OpsAlertsConsumer } from './consumers/ops-alerts.consumer';

/**
 * Consumer wiring for the events program (group `platform`): the ops-alerts consumer lives in the
 * notifications domain but belongs to the platform group, so it has its own wiring module and a
 * process that runs only the `notifications` group does not consume it.
 */
@Module({ providers: [OpsAlertsConsumer] })
export class OpsAlertsConsumersModule {}
