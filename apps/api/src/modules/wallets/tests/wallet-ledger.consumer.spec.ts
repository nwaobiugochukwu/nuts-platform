import { buildEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import {
  fakeProcessed,
  fakeRabbit,
} from '@api/infrastructure/messaging/rabbitmq/tests/consumer-harness-spec';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import { computeVendorEarnings } from '@api/modules/discounts/utils/discount-funding.util';
import { VENDOR_COMMISSION_RATE } from '@api/common/constants/commission.constants';
import { Prisma } from '@prisma/client';
import { WalletLedgerConsumer } from '../consumers/wallet-ledger.consumer';
import { WalletService } from '../services/wallet.service';
import { FakeVendorLedger } from './fake-vendor-ledger-spec';

const D = (n: number | string) => new Prisma.Decimal(n);

describe('WalletLedgerConsumer', () => {
  let ledger: FakeVendorLedger;
  let rabbit: ReturnType<typeof fakeRabbit>;
  let idempotency: ReturnType<typeof fakeProcessed>;
  let consumer: WalletLedgerConsumer;
  let runner: ReturnType<FakeVendorLedger['runner']>;
  let seq: number;

  const items = [
    { vendorId: 'v-1', quantity: 2, unitPrice: D('100.00') },
    { vendorId: 'v-1', quantity: 1, unitPrice: D('33.33') },
    { vendorId: 'v-2', quantity: 1, unitPrice: D('100.00') },
  ];

  const event = (type: string, payload: object = { orderId: 'o-1' }) =>
    buildEnvelope(
      { type, aggregate: { type: 'order', id: 'o-1' }, payload },
      { eventId: `e-${(seq += 1)}` },
    );

  const build = (processed = fakeProcessed()) => {
    idempotency = processed;
    runner = ledger.runner();
    const wallets = new WalletService(ledger.client as never, runner as never);
    consumer = new WalletLedgerConsumer(
      rabbit.rabbit,
      ledger.client as never,
      wallets,
      idempotency.processed,
      runner as never,
    );
    rabbit.consumers.length = 0;
  };

  const handle = async (raw: unknown) => {
    await consumer.onModuleInit();
    return rabbit.handlerFor(RABBITMQ_QUEUES.WALLET_LEDGER)(raw);
  };

  beforeEach(() => {
    seq = 0;
    ledger = new FakeVendorLedger();
    ledger.orders = [
      { id: 'o-1', status: 'PROCESSING', items: items.map((i) => ({ ...i })) },
    ];
    rabbit = fakeRabbit();
    build();
    jest
      .spyOn((consumer as any).logger, 'warn')
      .mockImplementation(() => undefined);
  });

  it('listens on its own queue', async () => {
    await consumer.onModuleInit();
    expect(rabbit.consume).toHaveBeenCalledWith(
      'q.nuts.wallet-ledger',
      expect.any(Function),
    );
  });

  describe('order.paid', () => {
    it('creates each vendor wallet and credits their pending earnings, per vendor', async () => {
      await handle(event('order.paid'));

      // v-1: (200.00 + 33.33) x 0.85 = 198.3305 -> 198.33; v-2: 100 x 0.85 = 85.00
      expect(ledger.wallet('v-1')).toMatchObject({
        balance: D(0),
        pendingBalance: D('198.33'),
        lifetimeEarnings: D('198.33'),
      });
      expect(ledger.wallet('v-2')).toMatchObject({
        pendingBalance: D('85.00'),
        lifetimeEarnings: D('85.00'),
      });
      expect(ledger.entriesFor('v-1', 'SALE')).toHaveLength(1);
      expect(idempotency.runOnce).toHaveBeenCalledWith(
        'wallet-ledger',
        'e-1',
        expect.any(Function),
      );
    });

    it('skips a vendor whose earnings a vendor-funded discount reduced to zero', async () => {
      ledger.vendorDiscounts.set('o-1', [
        { vendorId: 'v-2', amount: D('100.00') },
      ]);

      await handle(event('order.paid'));

      expect(ledger.wallet('v-2')).toBeUndefined();
      expect(ledger.wallet('v-1')?.pendingBalance).toEqual(D('198.33'));
    });

    it('treats a redelivery as a success that moves no money (the ledger guard answers)', async () => {
      await handle(event('order.paid'));
      const before = ledger.snapshot();
      const published = runner.published.length;

      await handle(event('order.paid')); // a new event id: the event-id de-duplication does not help

      expect(ledger.entries).toEqual(before.entries);
      expect(ledger.wallet('v-1')).toEqual(before.wallets.get('v-1'));
      expect(runner.published).toHaveLength(published);
    });

    it('finishes the vendors a failed attempt left, without repeating the ones it finished', async () => {
      // v-2 already has its credit (the earlier attempt died before v-1... in any order)
      await new WalletService(
        ledger.client as never,
        ledger.runner() as never,
      ).creditVendorPending('v-2', D('85.00'), 'o-1');

      await handle(event('order.paid'));

      expect(ledger.wallet('v-1')?.pendingBalance).toEqual(D('198.33'));
      expect(ledger.wallet('v-2')?.pendingBalance).toEqual(D('85.00'));
      expect(ledger.entriesFor('v-2', 'SALE')).toHaveLength(1);
    });

    it('lets a real failure through so the queue retries it', async () => {
      jest
        .spyOn(ledger.client.vendorWallet, 'update')
        .mockRejectedValueOnce(new Error('db down'));

      await expect(handle(event('order.paid'))).rejects.toThrow('db down');
      // nothing half-applied for that vendor: the ledger row rolled back with the balance
      expect(ledger.entries).toEqual([]);
    });
  });

  describe('order.delivered', () => {
    beforeEach(async () => {
      await handle(event('order.paid'));
    });

    it('settles exactly what was credited, pending to available, per vendor', async () => {
      await handle(event('order.delivered'));

      expect(ledger.wallet('v-1')).toMatchObject({
        balance: D('198.33'),
        pendingBalance: D(0),
        lifetimeEarnings: D('198.33'),
      });
      expect(ledger.wallet('v-2')).toMatchObject({
        balance: D('85.00'),
        pendingBalance: D(0),
      });
      expect(ledger.entriesFor('v-1', 'COMMISSION')).toHaveLength(1);
      expect(runner.published.map((e) => e.type)).toEqual(
        expect.arrayContaining(['vendor.earnings_available']),
      );
    });

    it('settles the credited amount even if the earnings formula would give another figure today', async () => {
      ledger.orders[0].items[0].unitPrice = D('999.00'); // price edited after payment

      await handle(event('order.delivered'));

      expect(ledger.wallet('v-1')?.balance).toEqual(D('198.33'));
    });

    it('treats a redelivery as a success that moves no money', async () => {
      await handle(event('order.delivered'));
      const before = ledger.snapshot();

      await handle(event('order.delivered'));

      expect(ledger.entries).toEqual(before.entries);
      expect(ledger.wallet('v-1')).toEqual(before.wallets.get('v-1'));
    });
  });

  describe('payment.refunded', () => {
    beforeEach(async () => {
      await handle(event('order.paid'));
    });

    it('reverses what was credited to pending, so the vendor wallet nets to zero', async () => {
      await handle(event('payment.refunded'));

      for (const vendor of ['v-1', 'v-2']) {
        expect(ledger.wallet(vendor)).toMatchObject({
          balance: D(0),
          pendingBalance: D(0),
          lifetimeEarnings: D(0),
        });
        expect(ledger.entriesFor(vendor, 'REFUND')).toHaveLength(1);
      }
      expect(runner.published.map((e) => e.type)).toContain('wallet.debited');
    });

    it('treats a redelivery as a success that moves no money', async () => {
      await handle(event('payment.refunded'));
      const before = ledger.snapshot();

      await handle(event('payment.refunded'));

      expect(ledger.entries).toEqual(before.entries);
    });

    it('does not reverse earnings that were already settled to the available balance', async () => {
      await handle(event('order.delivered'));
      const before = ledger.snapshot();

      await handle(event('payment.refunded'));

      expect(ledger.entries).toEqual(before.entries);
      expect(ledger.wallet('v-1')?.balance).toEqual(D('198.33'));
    });

    it('tells the admins when earnings were already settled and cannot be reversed', async () => {
      ledger.paymentIdByOrder.set('o-1', 'pay-1');
      await handle(event('order.delivered'));
      runner.published.length = 0;

      await handle(event('payment.refunded'));

      // One finding per settled vendor (v-1 and v-2), as the same alert the refund cases use.
      expect(runner.published.map((e) => e.type)).toEqual([
        'payment.reconciliation_needed',
        'payment.reconciliation_needed',
      ]);
      expect(runner.published[0].payload).toMatchObject({
        kind: 'vendor_wallet',
        paymentId: 'pay-1',
        orderId: 'o-1',
        vendorId: 'v-1',
      });
    });

    it('stays quiet when a refund reverses cleanly', async () => {
      ledger.paymentIdByOrder.set('o-1', 'pay-1');

      await handle(event('payment.refunded'));

      expect(runner.published.map((e) => e.type)).not.toContain(
        'payment.reconciliation_needed',
      );
    });

    it('does nothing for an order that was never credited', async () => {
      await handle(event('payment.refunded', { orderId: 'o-never-paid' }));

      expect(ledger.entriesFor('v-1', 'REFUND')).toHaveLength(0);
    });
  });

  it('does not apply an event it has already handled (event id)', async () => {
    build(fakeProcessed(['e-1']));

    await handle(event('order.paid')); // takes e-1

    expect(ledger.entries).toEqual([]);
  });

  it('refuses an event with no order id as a permanent failure', async () => {
    await expect(handle(event('order.paid', {}))).rejects.toThrow(
      PermanentConsumerError,
    );
  });

  it('computes the same earnings as the formula it replaced', () => {
    // the figure the old inline payment code credited: the shared formula at the commission rate
    const expected = computeVendorEarnings(items, VENDOR_COMMISSION_RATE);
    expect(expected.get('v-1')).toEqual(D('198.33'));
    expect(expected.get('v-2')).toEqual(D('85.00'));
  });
});
