import { Inject, Injectable, Optional } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../../cache/redis.constants';
import { RabbitMQService } from '../../messaging/rabbitmq/rabbitmq.service';
import { RABBITMQ_QUEUES } from '../../messaging/rabbitmq/rabbitmq.constants';

/** The background programs whose absence would otherwise go unnoticed. */
export type BackgroundTarget = 'events' | 'workflows';

/** Every target, in the order the health response and the metric list them. */
export const BACKGROUND_TARGETS: readonly BackgroundTarget[] = [
  'events',
  'workflows',
];

export const HEARTBEAT_INTERVAL_MS = 30_000;
export const HEARTBEAT_TTL_SECONDS = 120;
/** A heartbeat older than this counts as stale (three missed beats). */
export const HEARTBEAT_STALE_SECONDS = 90;
/** How long the API waits after start before complaining about missing programs. */
export const STARTUP_GRACE_MS = 90_000;

export const heartbeatKey = (target: BackgroundTarget) =>
  `nuts:heartbeat:${target}`;
const key = heartbeatKey;

export type TargetState = 'up' | 'stale' | 'missing';

export interface BackgroundStatus {
  ok: boolean;
  heartbeats: Record<
    BackgroundTarget,
    { state: TargetState; ageSeconds: number | null }
  >;
  /** Work queues with no consumer attached; empty when all are served. */
  queuesWithoutConsumers: string[];
  /** Plain-language problems, empty when everything is fine. */
  problems: string[];
}

export function stateFromAge(
  ageSeconds: number | null,
  staleAfter = HEARTBEAT_STALE_SECONDS,
): TargetState {
  if (ageSeconds === null) return 'missing';
  return ageSeconds > staleAfter ? 'stale' : 'up';
}

/** Pure so the rules can be tested without Redis or RabbitMQ. */
export function evaluateBackground(input: {
  ages: Record<BackgroundTarget, number | null>;
  queueStats: Array<{ queue: string; consumers: number }> | null;
  /** Queues whose consumer is switched off on purpose. */
  ignoreQueues?: readonly string[];
}): BackgroundStatus {
  const heartbeats = {
    events: {
      state: stateFromAge(input.ages.events),
      ageSeconds: input.ages.events,
    },
    workflows: {
      state: stateFromAge(input.ages.workflows),
      ageSeconds: input.ages.workflows,
    },
  };
  const queuesWithoutConsumers = (input.queueStats ?? [])
    .filter(
      (stat) =>
        stat.queue !== RABBITMQ_QUEUES.DLQ &&
        !(input.ignoreQueues ?? []).includes(stat.queue) &&
        stat.consumers === 0,
    )
    .map((stat) => stat.queue);

  const problems: string[] = [];
  if (heartbeats.events.state !== 'up') {
    problems.push(
      `events is ${heartbeats.events.state}: emails, notifications and other queued work are not being processed`,
    );
  }
  if (heartbeats.workflows.state !== 'up') {
    problems.push(
      `workflows is ${heartbeats.workflows.state}: Temporal workflows and scheduled jobs (order expiry, refund reconciliation, announcement publishing, cart recovery, account deletion, cleanups, retention, reports) are not running`,
    );
  }
  if (queuesWithoutConsumers.length > 0) {
    problems.push(`no consumer on: ${queuesWithoutConsumers.join(', ')}`);
  }
  return {
    ok: problems.length === 0,
    heartbeats,
    queuesWithoutConsumers,
    problems,
  };
}

/**
 * Reads the heartbeats of the events and workflows programs. Each of them sends its own (see
 * HeartbeatBeaconService); any process can read them. This turns "nothing shows an error" into a
 * visible failure (health endpoint, metric, alert, startup log).
 */
@Injectable()
export class HeartbeatService {
  constructor(
    @Optional() @Inject(REDIS_CLIENT) private readonly redis?: Redis,
    @Optional() private readonly rabbitmq?: RabbitMQService,
  ) {}

  async age(target: BackgroundTarget): Promise<number | null> {
    if (!this.redis) return null;
    try {
      const value = await this.redis.get(key(target));
      if (!value) return null;
      const written = Number(value);
      return Number.isFinite(written)
        ? Math.max(0, (Date.now() - written) / 1000)
        : null;
    } catch {
      return null;
    }
  }

  async status(): Promise<BackgroundStatus> {
    const [events, workflows, queueStats] = await Promise.all([
      this.age('events'),
      this.age('workflows'),
      this.rabbitmq ? this.rabbitmq.getQueueStats() : Promise.resolve([]),
    ]);
    return evaluateBackground({
      ages: { events, workflows },
      queueStats: this.rabbitmq?.isAvailable() ? queueStats : null,
    });
  }
}
