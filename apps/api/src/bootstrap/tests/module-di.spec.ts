import type { TestingModule } from '@nestjs/testing';
import { AppModule } from '../../app.module';
import { AllModule } from '../all.module';
import { compileRoot } from './module-di-spec';
import { EventsModule } from '../events.module';
import { ALL_EVENT_GROUPS } from '../event-groups.constants';
import { WorkflowsModule } from '../workflows.module';
import { EmailConsumer } from '@api/modules/notifications/consumers/email.consumer';
import { PaymentWebhookConsumer } from '@api/modules/payments/consumers/payment-webhook.consumer';
import { OutboxRelay } from '@api/infrastructure/messaging/outbox/outbox.relay';
import { OutboxWakeListener } from '@api/infrastructure/messaging/outbox/outbox-wake.listener';
import { OutboxService } from '@api/infrastructure/messaging/outbox/outbox.service';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { WorkflowClientService } from '@api/infrastructure/workflows/workflow-client.service';
import { PersonalizedFeedWarmerService } from '@api/modules/recommendations/services/personalized-feed-warmer.service';
import { NotificationsSseSubscriberService } from '@api/modules/notifications/services/notifications-sse-subscriber.service';
import { HeartbeatWatchdogService } from '@api/infrastructure/observability/health/heartbeat-watchdog.service';
import { EventsHeartbeatService } from '@api/infrastructure/observability/health/events-heartbeat.service';
import { WorkflowsHeartbeatService } from '@api/infrastructure/observability/health/workflows-heartbeat.service';
import { ScheduledJobActivities } from '../activities/scheduled-job.activities';

// Compiling resolves every constructor dependency of every provider and controller in the graph
// with Nest's real injector (infrastructure clients are stubs), without calling any lifecycle hook,
// so no consumer registers and nothing connects.
describe('root modules compile with every dependency resolved', () => {
  const open: TestingModule[] = [];
  const compile = async (root: Parameters<typeof compileRoot>[0]) => {
    const module = await compileRoot(root);
    open.push(module);
    return module;
  };
  afterAll(async () => {
    await Promise.all(
      open.map((module) => module.close().catch(() => undefined)),
    );
  });

  const has = (module: TestingModule, token: unknown) => {
    try {
      module.get(token as never, { strict: false });
      return true;
    } catch {
      return false;
    }
  };

  it('AppModule (api): resolves, with the api-only pieces and without any events piece', async () => {
    const app = await compile(AppModule);
    expect(has(app, NotificationsSseSubscriberService)).toBe(true);
    expect(has(app, HeartbeatWatchdogService)).toBe(true);
    expect(has(app, OutboxService)).toBe(true);
    expect(has(app, TransactionRunnerService)).toBe(true);
    expect(has(app, OutboxRelay)).toBe(false);
    expect(has(app, OutboxWakeListener)).toBe(false);
    expect(has(app, EmailConsumer)).toBe(false);
    expect(has(app, EventsHeartbeatService)).toBe(false);
  }, 60_000);

  it('EventsModule (all groups): resolves, every consumer is constructed', async () => {
    const events = await compile(EventsModule.forGroups([...ALL_EVENT_GROUPS]));
    expect(has(events, EmailConsumer)).toBe(true);
    expect(has(events, PaymentWebhookConsumer)).toBe(true);
    expect(has(events, OutboxRelay)).toBe(true);
    expect(has(events, OutboxWakeListener)).toBe(true);
    expect(has(events, PersonalizedFeedWarmerService)).toBe(true);
    expect(has(events, EventsHeartbeatService)).toBe(true);
    expect(has(events, NotificationsSseSubscriberService)).toBe(false);
    expect(has(events, HeartbeatWatchdogService)).toBe(false);
  }, 60_000);

  it('EventsModule (one group): resolves, with only that group consumers', async () => {
    const events = await compile(EventsModule.forGroups(['payments']));
    expect(has(events, PaymentWebhookConsumer)).toBe(true);
    expect(has(events, EmailConsumer)).toBe(false);
    expect(has(events, OutboxRelay)).toBe(true);
  }, 60_000);

  it('EventsModule (catalog group, which pulls in the notifications module): resolves', async () => {
    const events = await compile(EventsModule.forGroups(['catalog']));
    expect(has(events, EmailConsumer)).toBe(false);
  }, 60_000);

  it('WorkflowsModule: resolves, with the activities and no consumer', async () => {
    const workflows = await compile(WorkflowsModule);
    expect(has(workflows, ScheduledJobActivities)).toBe(true);
    expect(has(workflows, WorkflowsHeartbeatService)).toBe(true);
    expect(has(workflows, OutboxRelay)).toBe(true);
    expect(has(workflows, OutboxWakeListener)).toBe(true);
    expect(has(workflows, WorkflowClientService)).toBe(true);
    expect(has(workflows, EmailConsumer)).toBe(false);
    expect(has(workflows, EventsHeartbeatService)).toBe(false);
  }, 60_000);

  it('AllModule (single-process debug role): resolves with both roots', async () => {
    const all = await compile(AllModule);
    expect(has(all, NotificationsSseSubscriberService)).toBe(true);
    expect(has(all, EmailConsumer)).toBe(true);
    expect(has(all, OutboxRelay)).toBe(true);
    expect(has(all, OutboxWakeListener)).toBe(true);
  }, 60_000);
});
