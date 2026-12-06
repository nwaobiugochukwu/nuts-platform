import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import type Redis from 'ioredis';
import { OutboxStatus } from '@prisma/client';
import {
  Counter,
  Gauge,
  Histogram,
  Registry,
  collectDefaultMetrics,
} from 'prom-client';
import { PrismaService } from '../../database/prisma.service';
import { REDIS_CLIENT } from '../../cache/redis.constants';
import {
  STOCK_LEDGER_CHECK_KEY,
  type StockLedgerCheckSummary,
} from './stock-ledger-check.constants';
import { onConsumerOutcome } from '../../messaging/rabbitmq/consumer-outcome.util';
import { CircuitBreakerService } from '../../resilience/circuit-breaker.service';
import { RabbitMQService } from '../../messaging/rabbitmq/rabbitmq.service';
import {
  BACKGROUND_TARGETS,
  HeartbeatService,
  stateFromAge,
} from '../health/heartbeat.service';
import { currentProcessRole } from '../../../config/process-role.config';

/** Request and transaction latency buckets, in seconds. */
export const LATENCY_BUCKETS = [
  0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10,
];

/** Statuses are grouped (2xx, 4xx...) to keep label cardinality low. */
export function statusClass(status: number): string {
  if (!Number.isFinite(status) || status < 100) return 'unknown';
  return `${Math.floor(status / 100)}xx`;
}

@Injectable()
export class MetricsService implements OnModuleDestroy {
  private readonly logger = new Logger(MetricsService.name);
  readonly registry = new Registry();

  private readonly httpDuration: Histogram<'method' | 'route' | 'status'>;
  private readonly webVitalMs: Histogram<'metric' | 'route'>;
  private readonly webCls: Histogram<'route'>;
  private readonly txDuration: Histogram<'name' | 'outcome'>;
  private readonly txRetries: Counter<'name'>;
  private readonly consumerMessages: Counter<'queue' | 'outcome'>;
  private readonly consumerWait: Histogram<'queue'>;
  private readonly consumerDuration: Histogram<'queue'>;
  private readonly stopConsumerOutcomes: () => void;

  constructor(
    private readonly prisma: PrismaService,
    private readonly rabbitmq: RabbitMQService,
    @Optional() private readonly heartbeat?: HeartbeatService,
    @Optional() private readonly breakers?: CircuitBreakerService,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis?: Redis,
  ) {
    this.registry.setDefaultLabels({ role: currentProcessRole() });
    collectDefaultMetrics({ register: this.registry, prefix: 'nuts_' });

    this.httpDuration = new Histogram({
      name: 'nuts_http_request_duration_seconds',
      help: 'HTTP request duration by method, route and status class',
      labelNames: ['method', 'route', 'status'],
      buckets: LATENCY_BUCKETS,
      registers: [this.registry],
    });
    // What visitors' browsers report (see TelemetryController): milliseconds for the timings, a score for layout shift.
    this.webVitalMs = new Histogram({
      name: 'nuts_web_vital_ms',
      help: 'Browser timings reported by the storefront (LCP, FCP, INP, TTFB) in milliseconds, by screen',
      labelNames: ['metric', 'route'],
      buckets: [100, 200, 400, 800, 1200, 1800, 2500, 3000, 4000, 6000, 10000],
      registers: [this.registry],
    });
    this.webCls = new Histogram({
      name: 'nuts_web_cls',
      help: 'Cumulative layout shift reported by the storefront, by screen',
      labelNames: ['route'],
      buckets: [0.01, 0.05, 0.1, 0.15, 0.25, 0.5, 1],
      registers: [this.registry],
    });

    this.txDuration = new Histogram({
      name: 'nuts_db_transaction_duration_seconds',
      help: 'Database transaction duration by name and outcome',
      labelNames: ['name', 'outcome'],
      buckets: LATENCY_BUCKETS,
      registers: [this.registry],
    });
    this.txRetries = new Counter({
      name: 'nuts_db_transaction_retries_total',
      help: 'Transactions re-run after a conflict or deadlock',
      labelNames: ['name'],
      registers: [this.registry],
    });

    this.consumerMessages = new Counter({
      name: 'nuts_consumer_messages_total',
      help: 'Queue messages by outcome: ok, retried, circuit-wait, dead-lettered, duplicate-skipped',
      labelNames: ['queue', 'outcome'],
      registers: [this.registry],
    });
    this.consumerDuration = new Histogram({
      name: 'nuts_consumer_duration_seconds',
      help: 'Time a consumer took to handle one message successfully',
      labelNames: ['queue'],
      buckets: [0.01, 0.05, 0.1, 0.5, 1, 2, 5, 10, 30],
      registers: [this.registry],
    });
    this.consumerWait = new Histogram({
      name: 'nuts_consumer_queue_wait_seconds',
      help: 'Time a message waited in its queue before a consumer started it (a growing value means consumers are behind)',
      labelNames: ['queue'],
      buckets: [0.05, 0.25, 1, 5, 15, 60, 300, 900, 3600],
      registers: [this.registry],
    });
    this.stopConsumerOutcomes = onConsumerOutcome(
      ({ queue, outcome, durationSeconds, waitSeconds }) => {
        if (waitSeconds !== undefined) {
          this.consumerWait.observe({ queue }, waitSeconds);
        }
        this.consumerMessages.inc({ queue, outcome });
        if (durationSeconds !== undefined) {
          this.consumerDuration.observe({ queue }, durationSeconds);
        }
      },
    );

    this.registerCollectedGauges();
  }

  onModuleDestroy(): void {
    this.stopConsumerOutcomes();
  }

  observeHttp(
    method: string,
    route: string,
    status: number,
    seconds: number,
  ): void {
    this.httpDuration.observe(
      { method, route, status: statusClass(status) },
      seconds,
    );
  }

  observeWebVital(metric: string, route: string, value: number): void {
    if (metric === 'CLS') this.webCls.observe({ route }, value);
    else this.webVitalMs.observe({ metric, route }, value);
  }

  observeTransaction(
    name: string,
    outcome: 'commit' | 'rollback',
    seconds: number,
  ): void {
    this.txDuration.observe({ name, outcome }, seconds);
  }

  countTransactionRetry(name: string): void {
    this.txRetries.inc({ name });
  }

  async render(): Promise<string> {
    return this.registry.metrics();
  }

  get contentType(): string {
    return this.registry.contentType;
  }

  /**
   * Gauges whose values come from the database or broker are read when
   * Prometheus scrapes, so they are always current and cost nothing between
   * scrapes. Each one fails soft: a missing broker must never break scraping.
   */
  private async readLedgerCheck(): Promise<StockLedgerCheckSummary | null> {
    if (!this.redis) return null;
    try {
      const raw = await this.redis.get(STOCK_LEDGER_CHECK_KEY);
      return raw ? (JSON.parse(raw) as StockLedgerCheckSummary) : null;
    } catch (error) {
      this.logSoft('stock ledger check result', error);
      return null;
    }
  }

  private registerCollectedGauges(): void {
    const registers = [this.registry];

    const outbox = new Gauge({
      name: 'nuts_outbox_pending_events',
      help: 'Outbox events waiting to be published',
      registers,
      collect: async () => {
        try {
          outbox.set(
            await this.prisma.outboxEvent.count({
              where: { status: OutboxStatus.PENDING },
            }),
          );
        } catch (error) {
          this.logSoft('outbox pending count', error);
        }
      },
    });
    const dead = new Gauge({
      name: 'nuts_outbox_dead_events',
      help: 'Outbox events the relay gave up on (status DEAD); replay with `npm run outbox -- replay`',
      registers,
      collect: async () => {
        try {
          dead.set(
            await this.prisma.outboxEvent.count({
              where: { status: OutboxStatus.DEAD },
            }),
          );
        } catch (error) {
          this.logSoft('outbox dead count', error);
        }
      },
    });
    // The nightly stock ledger check runs in the workflows program and leaves its result in Redis; the
    // programs that are scraped read it here. 0 mismatches is healthy; the timestamp is 0 until it first runs.
    const ledgerMismatches = new Gauge({
      name: 'nuts_stock_ledger_mismatches',
      help: 'Products and variants whose stock does not equal the sum of their ledger lines, from the last nightly check (0 is healthy)',
      registers,
      collect: async () => {
        ledgerMismatches.set((await this.readLedgerCheck())?.mismatches ?? 0);
      },
    });
    const ledgerCheckedAt = new Gauge({
      name: 'nuts_stock_ledger_checked_timestamp_seconds',
      help: 'When the stock ledger check last finished (unix seconds; 0 if it has not run)',
      registers,
      collect: async () => {
        ledgerCheckedAt.set((await this.readLedgerCheck())?.checkedAt ?? 0);
      },
    });
    const breakerState = new Gauge({
      name: 'nuts_circuit_breaker_state',
      help: 'Circuit breaker per external dependency: 0 closed, 1 half-open (probing), 2 open (failing fast)',
      labelNames: ['dependency'],
      registers,
      collect: () => {
        if (!this.breakers) return;
        for (const [dependency, state] of Object.entries(
          this.breakers.getStates(),
        )) {
          breakerState.set(
            { dependency },
            state === 'CLOSED' ? 0 : state === 'HALF_OPEN' ? 1 : 2,
          );
        }
      },
    });
    const dlqAge = new Gauge({
      name: 'nuts_rabbitmq_dlq_oldest_age_seconds',
      help: 'Age of the oldest dead-lettered message (0 when none); a growing value means nobody is handling the dead letters',
      registers,
      collect: async () => {
        const age = await this.rabbitmq?.getDeadLetterOldestAgeSeconds();
        if (age !== null && age !== undefined) dlqAge.set(age);
      },
    });
    const oldest = new Gauge({
      name: 'nuts_outbox_oldest_pending_age_seconds',
      help: 'Age of the oldest pending outbox event (0 when none); the best stuck-pipeline signal',
      registers,
      collect: async () => {
        try {
          const row = await this.prisma.outboxEvent.findFirst({
            where: { status: OutboxStatus.PENDING },
            orderBy: { createdAt: 'asc' },
            select: { createdAt: true },
          });
          oldest.set(row ? (Date.now() - row.createdAt.getTime()) / 1000 : 0);
        } catch (error) {
          this.logSoft('outbox oldest pending', error);
        }
      },
    });

    const background = new Gauge({
      name: 'nuts_background_up',
      help: '1 when the events or workflows program has a fresh heartbeat; 0 when it is stale or missing',
      labelNames: ['target'],
      registers,
      collect: async () => {
        if (!this.heartbeat) return;
        for (const target of BACKGROUND_TARGETS) {
          const age = await this.heartbeat.age(target);
          background.set({ target }, stateFromAge(age) === 'up' ? 1 : 0);
        }
      },
    });

    const up = new Gauge({
      name: 'nuts_rabbitmq_up',
      help: '1 when the broker channel is available',
      registers,
      collect: () => {
        up.set(this.rabbitmq.isAvailable() ? 1 : 0);
      },
    });
    // Both queue gauges are filled from one broker read, shared by whichever
    // gauge is collected first, so neither can come back empty.
    let pending: Promise<void> | null = null;
    const refreshQueues = (): Promise<void> => {
      pending ??= (async () => {
        const stats = await this.rabbitmq.getQueueStats();
        messages.reset();
        consumers.reset();
        for (const stat of stats) {
          messages.set({ queue: stat.queue }, stat.messages);
          consumers.set({ queue: stat.queue }, stat.consumers);
        }
      })().finally(() => {
        pending = null;
      });
      return pending;
    };
    const consumers: Gauge<'queue'> = new Gauge({
      name: 'nuts_rabbitmq_queue_consumers',
      help: 'Active consumers on a queue',
      labelNames: ['queue'],
      registers,
      collect: () => refreshQueues(),
    });
    const messages: Gauge<'queue'> = new Gauge({
      name: 'nuts_rabbitmq_queue_messages',
      help: 'Messages ready in a queue (the dead-letter queue should stay at 0)',
      labelNames: ['queue'],
      registers,
      collect: () => refreshQueues(),
    });
  }

  private logSoft(what: string, error: unknown): void {
    this.logger.warn(
      `Metrics: could not read ${what}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}
