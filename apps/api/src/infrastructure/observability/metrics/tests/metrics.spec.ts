import { recordConsumerOutcome } from '../../../messaging/rabbitmq/consumer-outcome.util';
import { MetricsService, statusClass } from '../metrics.service';
import { tokenMatches } from '../metrics-server.util';

describe('metrics helpers', () => {
  it('groups status codes by class', () => {
    expect(statusClass(200)).toBe('2xx');
    expect(statusClass(404)).toBe('4xx');
    expect(statusClass(503)).toBe('5xx');
    expect(statusClass(0)).toBe('unknown');
  });

  it('compares the scrape token without accepting near matches', () => {
    expect(tokenMatches('Bearer s3cret', 's3cret')).toBe(true);
    expect(tokenMatches('Bearer s3cre', 's3cret')).toBe(false);
    expect(tokenMatches('Bearer s3cret!', 's3cret')).toBe(false);
    expect(tokenMatches(undefined, 's3cret')).toBe(false);
  });
});

describe('MetricsService', () => {
  function build(overrides: { pending?: number; oldest?: Date | null } = {}) {
    const prisma = {
      outboxEvent: {
        count: jest.fn().mockResolvedValue(overrides.pending ?? 0),
        findFirst: jest
          .fn()
          .mockResolvedValue(
            overrides.oldest ? { createdAt: overrides.oldest } : null,
          ),
      },
    };
    const rabbit = {
      isAvailable: jest.fn().mockReturnValue(true),
      getDeadLetterOldestAgeSeconds: jest.fn().mockResolvedValue(0),
      getQueueStats: jest.fn().mockResolvedValue([
        { queue: 'q.nuts.dlq', messages: 3, consumers: 0 },
        { queue: 'q.nuts.emails', messages: 0, consumers: 1 },
      ]),
    };
    return new MetricsService(prisma as never, rabbit as never);
  }

  it('exposes http, transaction, outbox and broker series', async () => {
    const metrics = build({
      pending: 4,
      oldest: new Date(Date.now() - 90_000),
    });
    metrics.observeHttp('GET', '/products', 200, 0.12);
    metrics.observeTransaction('order.settle', 'commit', 0.03);
    metrics.countTransactionRetry('order.settle');

    const text = await metrics.render();
    expect(text).toContain('nuts_http_request_duration_seconds_count');
    expect(text).toContain('route="/products"');
    expect(text).toContain('nuts_db_transaction_duration_seconds_count');
    expect(text).toContain(
      'nuts_db_transaction_retries_total{name="order.settle"',
    );
    expect(text).toContain('nuts_outbox_pending_events');
    expect(text).toMatch(/nuts_outbox_pending_events\{[^}]*\} 4/);
    expect(text).toMatch(
      /nuts_outbox_oldest_pending_age_seconds\{[^}]*\} (8\d|9\d)(\.\d+)?/,
    );
    expect(text).toMatch(
      /nuts_rabbitmq_queue_messages\{[^}]*queue="q\.nuts\.dlq"[^}]*\} 3/,
    );
    expect(text).toMatch(
      /nuts_rabbitmq_queue_consumers\{[^}]*queue="q\.nuts\.emails"[^}]*\} 1/,
    );
    expect(text).toContain('nuts_rabbitmq_up');
    expect(text).toContain('nuts_process_cpu_user_seconds_total');
  });

  it('keeps browser timings (milliseconds) apart from layout shift (a score), per screen', async () => {
    const metrics = build();
    metrics.observeWebVital('LCP', 'product', 1800);
    metrics.observeWebVital('INP', 'checkout', 90);
    metrics.observeWebVital('CLS', 'product', 0.07);

    const text = await metrics.render();
    expect(text).toMatch(
      /nuts_web_vital_ms_count\{[^}]*metric="LCP"[^}]*route="product"[^}]*\} 1/,
    );
    expect(text).toMatch(
      /nuts_web_vital_ms_count\{[^}]*metric="INP"[^}]*route="checkout"[^}]*\} 1/,
    );
    expect(text).toMatch(/nuts_web_cls_count\{[^}]*route="product"[^}]*\} 1/);
    // A layout-shift score must never land in the millisecond histogram.
    expect(text).not.toMatch(/nuts_web_vital_ms_count\{[^}]*metric="CLS"/);
  });

  it('reports zero oldest age when nothing is pending', async () => {
    const text = await build({ pending: 0, oldest: null }).render();
    expect(text).toMatch(/nuts_outbox_oldest_pending_age_seconds\{[^}]*\} 0/);
  });

  it('counts consumer outcomes per queue and times the successful ones', async () => {
    const metrics = build({ pending: 0, oldest: null });
    recordConsumerOutcome('q.nuts.emails', 'ok', 0.2);
    recordConsumerOutcome('q.nuts.emails', 'retried');
    recordConsumerOutcome('q.nuts.emails', 'dead-lettered');

    const text = await metrics.render();
    expect(text).toContain(
      'nuts_consumer_messages_total{queue="q.nuts.emails",outcome="ok"',
    );
    expect(text).toMatch(
      /nuts_consumer_messages_total\{[^}]*outcome="dead-lettered"[^}]*\} 1/,
    );
    expect(text).toMatch(
      /nuts_consumer_duration_seconds_count\{[^}]*queue="q\.nuts\.emails"[^}]*\} 1/,
    );
    expect(text).toContain('nuts_rabbitmq_dlq_oldest_age_seconds');
    metrics.onModuleDestroy();
  });

  it('reports each circuit breaker as closed, half-open or open', async () => {
    const breakers = {
      getStates: () => ({
        paystack: 'CLOSED',
        email: 'OPEN',
        cloudinary: 'HALF_OPEN',
      }),
    };
    const prisma = { outboxEvent: { count: jest.fn(), findFirst: jest.fn() } };
    const rabbit = {
      isAvailable: () => true,
      getQueueStats: jest.fn().mockResolvedValue([]),
      getDeadLetterOldestAgeSeconds: jest.fn().mockResolvedValue(0),
    };
    const metrics = new MetricsService(
      prisma as never,
      rabbit as never,
      undefined,
      breakers as never,
    );

    const text = await metrics.render();
    expect(text).toMatch(
      /nuts_circuit_breaker_state\{[^}]*dependency="paystack"[^}]*\} 0/,
    );
    expect(text).toMatch(
      /nuts_circuit_breaker_state\{[^}]*dependency="email"[^}]*\} 2/,
    );
    expect(text).toMatch(
      /nuts_circuit_breaker_state\{[^}]*dependency="cloudinary"[^}]*\} 1/,
    );
    metrics.onModuleDestroy();
  });
});
