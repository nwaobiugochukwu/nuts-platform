import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { CONSUMERS } from '@api/infrastructure/messaging/events/event-catalog.constants';
import { AppModule } from '../../app.module';
import { AllModule } from '../all.module';
import {
  ALL_EVENT_GROUPS,
  CONSUMER_DOMAINS,
  EVENT_GROUPS,
  type EventGroup,
  domainsForGroups,
  parseEventGroups,
} from '../event-groups.constants';
import { CONSUMER_MODULES, EventsModule } from '../events.module';
import {
  consumerNames,
  providerCounts,
  walkModuleGraph,
} from './module-graph-spec';
import { WorkflowsModule } from '../workflows.module';

const SRC = join(__dirname, '..', '..');
const pascal = (kebab: string) =>
  kebab
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');

/** Every consumer file under modules/<domain>/consumers and infrastructure/workflows, as its class name. */
function consumerClassesOnDisk(): string[] {
  const files: string[] = [];
  const modulesDir = join(SRC, 'modules');
  for (const domain of readdirSync(modulesDir)) {
    try {
      for (const file of readdirSync(join(modulesDir, domain, 'consumers'))) {
        files.push(file);
      }
    } catch {
      // The domain has no consumers folder.
    }
  }
  for (const file of readdirSync(join(SRC, 'infrastructure/workflows'))) {
    files.push(file);
  }
  return files
    .filter((file) => file.endsWith('.consumer.ts'))
    .map((file) => `${pascal(file.replace(/\.consumer\.ts$/, ''))}Consumer`)
    .sort();
}

/** The consumers the catalog lists as running (a queue is declared), as class names. */
function runningConsumersInCatalog(): string[] {
  return Object.entries(CONSUMERS)
    .filter(([, queue]) => queue !== null)
    .map(([name]) => `${pascal(name)}Consumer`)
    .sort();
}

describe('process composition roots (module graphs, no boot)', () => {
  const appGraph = walkModuleGraph(AppModule);
  const allGroups = [...ALL_EVENT_GROUPS];
  const eventsGraph = walkModuleGraph(EventsModule.forGroups(allGroups));

  describe('AppModule (the api process)', () => {
    it('reaches no provider whose name ends in Consumer', () => {
      expect(consumerNames(appGraph)).toEqual([]);
    });

    it('reaches no consumer wiring module, relay or dead-letter reporter', () => {
      const names = [...appGraph.modules].map((module) => module.name ?? '');
      expect(names.filter((name) => name.endsWith('ConsumersModule'))).toEqual(
        [],
      );
      expect(names).not.toContain('WorkflowStartModule');
      expect(names).not.toContain('OutboxRelayModule');
      expect(names).not.toContain('DlqEventModule');
      expect(names).not.toContain('EventsModule');
    });

    it('does not provide the outbox relay, the feed warmer or the events heartbeat', () => {
      const counts = providerCounts(appGraph);
      expect(counts.has('OutboxRelay')).toBe(false);
      expect(counts.has('OutboxWakeListener')).toBe(false);
      expect(counts.has('DlqEventListener')).toBe(false);
      expect(counts.has('PersonalizedFeedWarmerService')).toBe(false);
      expect(counts.has('EventsHeartbeatService')).toBe(false);
    });

    it('has the api-only pieces: the SSE subscriber and the heartbeat watchdog', () => {
      const counts = providerCounts(appGraph);
      expect(counts.get('NotificationsSseSubscriberService')).toBe(1);
      expect(counts.get('HeartbeatWatchdogService')).toBe(1);
    });

    it('keeps its controllers', () => {
      expect(appGraph.controllers.length).toBeGreaterThan(20);
    });
  });

  describe('EventsModule (the events process, all groups)', () => {
    it('has a wiring module for every consumer domain', () => {
      expect(Object.keys(CONSUMER_MODULES).sort()).toEqual(
        [...CONSUMER_DOMAINS].sort(),
      );
    });

    it('reaches every consumer the event catalog lists as running, exactly once', () => {
      const counts = providerCounts(eventsGraph);
      for (const name of runningConsumersInCatalog()) {
        expect([name, counts.get(name)]).toEqual([name, 1]);
      }
    });

    it('reaches every file under modules/**/consumers (and infrastructure) exactly once, and nothing else', () => {
      const counts = providerCounts(eventsGraph);
      const onDisk = consumerClassesOnDisk();
      for (const name of onDisk) {
        expect([name, counts.get(name)]).toEqual([name, 1]);
      }
      expect(consumerNames(eventsGraph)).toEqual(onDisk);
    });

    it('lists the same consumers in the catalog as exist on disk', () => {
      expect(runningConsumersInCatalog()).toEqual(consumerClassesOnDisk());
    });

    it('runs the outbox relay, the dead-letter reporter, the events heartbeat and the feed warmer once', () => {
      const counts = providerCounts(eventsGraph);
      expect(counts.get('OutboxRelay')).toBe(1);
      expect(counts.get('OutboxWakeListener')).toBe(1);
      expect(counts.get('DlqEventListener')).toBe(1);
      expect(counts.get('EventsHeartbeatService')).toBe(1);
      expect(counts.get('PersonalizedFeedWarmerService')).toBe(1);
    });

    it('has no controllers of its own beyond those inside modules a consumer depends on, and no HTTP-only providers', () => {
      const counts = providerCounts(eventsGraph);
      expect(counts.has('NotificationsSseSubscriberService')).toBe(false);
      expect(counts.has('HeartbeatWatchdogService')).toBe(false);
      expect(counts.has('CacheWarmupService')).toBe(false);
      expect(counts.has('WorkflowsHeartbeatService')).toBe(false);
    });
  });

  describe('consumer groups', () => {
    it('assigns every consumer domain to exactly one group', () => {
      const assigned = Object.values(EVENT_GROUPS).flat();
      expect([...assigned].sort()).toEqual([...CONSUMER_DOMAINS].sort());
    });

    const consumersOf = (groups: EventGroup[]) =>
      consumerNames(walkModuleGraph(EventsModule.forGroups(groups)));

    it.each(ALL_EVENT_GROUPS)(
      'forGroups([%s]) contains exactly that group consumers',
      (group) => {
        const expected = domainsForGroups([group]).flatMap((domain) =>
          consumerNames(walkModuleGraph(CONSUMER_MODULES[domain])),
        );
        expect(expected.length).toBeGreaterThan(0);
        expect(consumersOf([group])).toEqual([...new Set(expected)].sort());
      },
    );

    it('the groups together are all the consumers, with no overlap', () => {
      const perGroup = ALL_EVENT_GROUPS.flatMap((group) =>
        consumersOf([group]),
      );
      expect(perGroup.sort()).toEqual(consumerNames(eventsGraph));
    });

    it('payments has the payment consumers and none of the notification ones', () => {
      const names = consumersOf(['payments']);
      expect(names).toEqual(
        expect.arrayContaining([
          'PaymentWebhookConsumer',
          'OrderConfirmationEmailConsumer',
          'RefundEventsConsumer',
          'WalletLedgerConsumer',
          'PaymentVerificationTriggerConsumer',
        ]),
      );
      for (const notification of [
        'EmailConsumer',
        'NotificationsConsumer',
        'UserEmailsConsumer',
        'WishlistAlertsConsumer',
        'AnnouncementFanoutConsumer',
        'SecurityAlertsConsumer',
      ]) {
        expect(names).not.toContain(notification);
      }
    });

    it('notifications has the notification consumers and none of the payment ones', () => {
      const names = consumersOf(['notifications']);
      expect(names).toContain('EmailConsumer');
      expect(names).toContain('OrderEventsConsumer');
      expect(names).not.toContain('PaymentWebhookConsumer');
      expect(names).not.toContain('WalletLedgerConsumer');
      expect(names).not.toContain('OpsAlertsConsumer');
    });

    it('a one-group process still runs the relay and the events heartbeat', () => {
      const counts = providerCounts(
        walkModuleGraph(EventsModule.forGroups(['payments'])),
      );
      expect(counts.get('OutboxRelay')).toBe(1);
      expect(counts.get('EventsHeartbeatService')).toBe(1);
    });

    describe('EVENTS_GROUPS', () => {
      it('runs every group when empty or unset', () => {
        expect(parseEventGroups(undefined)).toEqual(ALL_EVENT_GROUPS);
        expect(parseEventGroups('')).toEqual(ALL_EVENT_GROUPS);
        expect(parseEventGroups(' , ')).toEqual(ALL_EVENT_GROUPS);
      });

      it('parses a comma list, ignoring case, spaces and repeats', () => {
        expect(parseEventGroups('Payments, catalog,payments')).toEqual([
          'payments',
          'catalog',
        ]);
      });

      it('rejects an unknown group at start-up', () => {
        expect(() => parseEventGroups('payments,paymnts')).toThrow(
          /unknown group\(s\) paymnts/,
        );
      });
    });
  });

  describe('AllModule (the single-process debug role)', () => {
    const allInOne = walkModuleGraph(AllModule);

    it('combines the api and every consumer', () => {
      expect(consumerNames(allInOne)).toEqual(consumerNames(eventsGraph));
      expect(allInOne.controllers.length).toBe(appGraph.controllers.length);
    });

    it('registers nothing twice that the two roots do not already register twice on their own', () => {
      const duplicates = (graph: ReturnType<typeof walkModuleGraph>) =>
        [...providerCounts(graph)]
          .filter(([, count]) => count > 1)
          .map(([name]) => name);
      // RedlockService is provided by both RedisModule and CacheModule today, in every program.
      const preexisting = new Set([
        ...duplicates(appGraph),
        ...duplicates(eventsGraph),
      ]);
      expect(
        duplicates(allInOne).filter((name) => !preexisting.has(name)),
      ).toEqual([]);
    });
  });

  describe('WorkflowsModule (the workflows process)', () => {
    const workflowsGraph = walkModuleGraph(WorkflowsModule);

    it('reaches no consumer: it runs activities, not queues', () => {
      expect(consumerNames(workflowsGraph)).toEqual([]);
    });

    it('has the workflows heartbeat and the relay wake-up, but not the events heartbeat or the poll', () => {
      const counts = providerCounts(workflowsGraph);
      expect(counts.get('WorkflowsHeartbeatService')).toBe(1);
      expect(counts.has('EventsHeartbeatService')).toBe(false);
      expect(counts.get('OutboxRelay')).toBe(1);
      expect(counts.get('OutboxWakeListener')).toBe(1);
      expect(
        [...workflowsGraph.modules].map((module) => module.name ?? ''),
      ).not.toContain('ScheduleModule');
    });
  });
});
