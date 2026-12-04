import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { buildEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import {
  fakeProcessed,
  fakeRabbit,
} from '@api/infrastructure/messaging/rabbitmq/tests/consumer-harness-spec';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { WalletEventsConsumer } from '../consumers/wallet-events.consumer';

describe('WalletEventsConsumer', () => {
  let rabbit: ReturnType<typeof fakeRabbit>;
  let runner: FakeTransactionRunner;
  let consumer: WalletEventsConsumer;

  const ledger = (reason: string, over: object = {}) => ({
    walletId: 'vw-1',
    vendorId: 'v-1',
    amount: '85.00',
    currency: 'ngn',
    reason,
    referenceId: 'o-1',
    balanceAfter: '0.00',
    pendingBalanceAfter: '85.00',
    lifetimeEarningsAfter: '85.00',
    ...over,
  });

  const event = (type: string, payload: object, eventId = 'e-1') =>
    buildEnvelope(
      { type, aggregate: { type: 'wallet', id: 'vw-1' }, payload },
      { eventId },
    );

  const build = (processed = fakeProcessed()) => {
    rabbit = fakeRabbit();
    runner = new FakeTransactionRunner();
    consumer = new WalletEventsConsumer(
      rabbit.rabbit,
      runner as never,
      processed.processed,
    );
  };

  const handle = async (raw: unknown) => {
    await consumer.onModuleInit();
    return rabbit.handlerFor(RABBITMQ_QUEUES.WALLET_EVENTS)(raw);
  };

  beforeEach(() => build());

  it('listens on its own queue', async () => {
    await consumer.onModuleInit();
    expect(rabbit.consume).toHaveBeenCalledWith(
      'q.nuts.wallet-events',
      expect.any(Function),
    );
  });

  it('tells the vendor their earnings were credited when a sale reaches pending', async () => {
    await handle(event('wallet.credited', ledger('SALE')));

    expect(runner.emitted).toEqual([
      expect.objectContaining({
        aggregateType: 'notification',
        eventType: 'notification.dispatch',
        payload: expect.objectContaining({
          userId: 'v-1',
          role: 'VENDOR',
          title: 'Earnings credited',
          message: expect.stringContaining('NGN 85.00'),
          link: '/vendor/wallet',
          dedupeKey: 'WALLET_CREDITED:o-1:VENDOR:v-1',
        }),
      }),
    ]);
  });

  it('says nothing for the settlement credit: vendor.earnings_available covers it', async () => {
    await handle(event('wallet.credited', ledger('COMMISSION')));

    expect(runner.emitted).toEqual([]);
  });

  it('tells the vendor when earnings become available', async () => {
    await handle(
      event('vendor.earnings_available', {
        walletId: 'vw-1',
        vendorId: 'v-1',
        amount: '85.00',
        currency: 'ngn',
        orderId: 'o-1',
        balanceAfter: '85.00',
        pendingBalanceAfter: '0.00',
      }),
    );

    expect(runner.emitted).toEqual([
      expect.objectContaining({
        payload: expect.objectContaining({
          userId: 'v-1',
          title: 'Earnings available',
          message: 'NGN 85.00 is now available in your wallet.',
          dedupeKey: 'EARNINGS_AVAILABLE:o-1:VENDOR:v-1',
        }),
      }),
    ]);
  });

  it('tells the vendor when a refund took earnings back', async () => {
    await handle(event('wallet.debited', ledger('REFUND')));

    expect(runner.emitted).toEqual([
      expect.objectContaining({
        payload: expect.objectContaining({
          title: 'Earnings reversed',
          dedupeKey: 'WALLET_DEBITED:o-1:VENDOR:v-1',
        }),
      }),
    ]);
  });

  it('keys the notice on the order, so a second event for the same order dedupes downstream', async () => {
    await handle(event('wallet.credited', ledger('SALE'), 'e-1'));
    await handle(event('wallet.credited', ledger('SALE'), 'e-2'));

    const keys = runner.emitted.map((e) => (e.payload as any).dedupeKey);
    expect(keys[0]).toBe(keys[1]);
  });

  it('sends nothing for an event it has already handled (event id)', async () => {
    build(fakeProcessed(['e-1']));

    await handle(event('wallet.credited', ledger('SALE'), 'e-1'));

    expect(runner.emitted).toEqual([]);
  });
});
