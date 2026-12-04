import { DomainEvents } from '../domain-events.constants';
import { CONSUMERS, EVENT_CATALOG } from '../event-catalog.constants';
import {
  QUEUE_BINDINGS,
  RABBITMQ_QUEUES,
} from '../../rabbitmq/rabbitmq.constants';

const eventNames = Object.values(DomainEvents) as string[];
const entries = Object.entries(EVENT_CATALOG);

const boundQueues = (event: string): string[] =>
  Object.entries(QUEUE_BINDINGS)
    .filter(([, keys]) => keys.includes(event))
    .map(([queue]) => queue);

describe('the typed event catalog', () => {
  it('has exactly one entry for every declared event, and no extras', () => {
    expect(Object.keys(EVENT_CATALOG).sort()).toEqual([...eventNames].sort());
  });

  it.each(entries)(
    '%s names at least one aggregate and a version',
    (_t, spec) => {
      expect(spec.aggregates.length).toBeGreaterThan(0);
      expect(spec.version).toBeGreaterThanOrEqual(1);
    },
  );

  it.each(entries)('%s only lists consumers that exist', (_t, spec) => {
    for (const consumer of spec.consumers) {
      expect(Object.keys(CONSUMERS)).toContain(consumer);
    }
  });

  describe('live events', () => {
    const live = entries.filter(([, spec]) => spec.status === 'live');

    it('has some', () => {
      expect(live.length).toBeGreaterThan(0);
    });

    it.each(live)('%s says how it is delivered', (_t, spec) => {
      expect(spec.delivery).toBeDefined();
    });

    it.each(live)('%s names the consumers that react to it', (_t, spec) => {
      expect(spec.consumers.length).toBeGreaterThan(0);
    });

    it.each(live)(
      '%s has a queue bound to it, unless every consumer is still planned (published ahead of them)',
      (type, spec) => {
        const anyRunning = spec.consumers.some(
          (name) => CONSUMERS[name] !== null,
        );
        if (anyRunning) expect(boundQueues(type).length).toBeGreaterThan(0);
        else expect(boundQueues(type)).toEqual([]);
      },
    );

    it.each(live)(
      '%s lists a consumer whose queue is bound to it, when one runs today',
      (type, spec) => {
        const runningQueues = spec.consumers
          .map((name) => CONSUMERS[name])
          .filter(
            (queue): queue is NonNullable<typeof queue> => queue !== null,
          );
        if (runningQueues.length === 0) return;
        const bound = boundQueues(type);
        expect(runningQueues.some((queue) => bound.includes(queue))).toBe(true);
      },
    );
  });

  describe('planned events', () => {
    const planned = entries.filter(([, spec]) => spec.status === 'planned');

    it.each(planned)('%s has an intended consumer', (_t, spec) => {
      expect(spec.consumers.length).toBeGreaterThan(0);
    });

    it.each(planned)('%s has no delivery yet', (_t, spec) => {
      expect(spec.delivery).toBeUndefined();
    });
  });

  describe('events that are never published', () => {
    const never = entries.filter(([, spec]) => spec.status === 'never');

    it('are exactly the two one-time-code events kept off the outbox on purpose', () => {
      expect(never.map(([type]) => type).sort()).toEqual(
        [
          DomainEvents.USER_OTP_REQUESTED,
          DomainEvents.USER_PASSWORD_RESET_REQUESTED,
        ].sort(),
      );
    });

    it.each(never)('%s says why and has no consumer', (_t, spec) => {
      expect(spec.note).toBeTruthy();
      expect(spec.consumers).toEqual([]);
    });
  });

  it('never binds a queue to an event that is marked never published', () => {
    for (const [type, spec] of entries) {
      if (spec.status === 'never') expect(boundQueues(type)).toEqual([]);
    }
  });

  it('keeps every running consumer on a queue that exists', () => {
    const queues = Object.values(RABBITMQ_QUEUES) as string[];
    for (const queue of Object.values(CONSUMERS)) {
      if (queue !== null) expect(queues).toContain(queue);
    }
  });

  it('owns each queue by at most one consumer name', () => {
    const queues = Object.values(CONSUMERS).filter(
      (queue): queue is NonNullable<typeof queue> => queue !== null,
    );
    expect(new Set(queues).size).toBe(queues.length);
  });
});
