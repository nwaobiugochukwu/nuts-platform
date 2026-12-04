import { buildEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import {
  fakeProcessed,
  fakeRabbit,
} from '@api/infrastructure/messaging/rabbitmq/tests/consumer-harness-spec';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { VENDOR_COMMISSION_RATE } from '@api/common/constants/commission.constants';
import { computeVendorEarnings } from '@api/modules/discounts/utils/discount-funding.util';
import { Prisma } from '@prisma/client';
import { WalletLedgerConsumer } from '../consumers/wallet-ledger.consumer';
import { WalletService } from '../services/wallet.service';
import { FakeVendorLedger } from './fake-vendor-ledger-spec';

const D = (n: number | string) => new Prisma.Decimal(n);

interface Balances {
  balance: Prisma.Decimal;
  pending: Prisma.Decimal;
  lifetime: Prisma.Decimal;
}

/**
 * The balance arithmetic of the inline code this consumer replaced, applied by hand to a plain
 * object: creditVendorPending (pending and lifetime up), settleVendorEarning (pending down,
 * available up) and debitVendorPending (pending and lifetime down). The refund step reverses what
 * was credited at payment, which is what the old inline code documented and intended ("the vendor
 * wallet nets to zero on refund").
 */
const oldInline = {
  paid: (b: Balances, earning: Prisma.Decimal): Balances => ({
    ...b,
    pending: b.pending.add(earning),
    lifetime: b.lifetime.add(earning),
  }),
  delivered: (b: Balances, earning: Prisma.Decimal): Balances => ({
    ...b,
    pending: b.pending.sub(earning),
    balance: b.balance.add(earning),
  }),
  refunded: (b: Balances, earning: Prisma.Decimal): Balances => ({
    ...b,
    pending: b.pending.sub(earning),
    lifetime: b.lifetime.sub(earning),
  }),
};

describe('wallet ledger parity: balances equal the old inline behaviour', () => {
  const items = [
    { vendorId: 'v-1', quantity: 3, unitPrice: D('19.99') },
    { vendorId: 'v-1', quantity: 1, unitPrice: D('250.10') },
    { vendorId: 'v-2', quantity: 2, unitPrice: D('1234.57') },
    { vendorId: 'v-3', quantity: 1, unitPrice: D('40.00') },
  ];
  let ledger: FakeVendorLedger;
  let send: (type: string) => Promise<void>;
  let n: number;

  const earningsOf = () =>
    computeVendorEarnings(
      items,
      VENDOR_COMMISSION_RATE,
      new Map([['v-3', D('40.00')]]), // v-3's vendor-funded discount wipes out their earnings
    );
  const zero = (): Balances => ({
    balance: D(0),
    pending: D(0),
    lifetime: D(0),
  });
  const actual = (vendorId: string): Balances | undefined => {
    const w = ledger.wallet(vendorId);
    return w
      ? {
          balance: w.balance,
          pending: w.pendingBalance,
          lifetime: w.lifetimeEarnings,
        }
      : undefined;
  };

  beforeEach(async () => {
    n = 0;
    ledger = new FakeVendorLedger();
    ledger.orders = [{ id: 'o-1', status: 'PROCESSING', items }];
    ledger.vendorDiscounts.set('o-1', [
      { vendorId: 'v-3', amount: D('40.00') },
    ]);
    const rabbit = fakeRabbit();
    const consumer = new WalletLedgerConsumer(
      rabbit.rabbit,
      ledger.client as never,
      new WalletService(ledger.client as never, ledger.runner() as never),
      fakeProcessed().processed,
      ledger.runner() as never,
    );
    await consumer.onModuleInit();
    const handler = rabbit.handlerFor(RABBITMQ_QUEUES.WALLET_LEDGER);
    send = (type) =>
      handler(
        buildEnvelope(
          {
            type,
            aggregate: { type: 'order', id: 'o-1' },
            payload: { orderId: 'o-1' },
          },
          { eventId: `e-${(n += 1)}` },
        ),
      );
    jest
      .spyOn((consumer as any).logger, 'warn')
      .mockImplementation(() => undefined);
  });

  it('order paid: pending and lifetime rise by the earning, available is untouched', async () => {
    await send('order.paid');

    for (const [vendorId, earning] of earningsOf()) {
      if (earning.lte(0)) {
        expect(actual(vendorId)).toBeUndefined();
        continue;
      }
      expect(actual(vendorId)).toEqual(oldInline.paid(zero(), earning));
    }
    // 3 x 19.99 + 250.10 = 310.07 x 0.85 = 263.5595 -> 263.56
    expect(ledger.wallet('v-1')?.pendingBalance).toEqual(D('263.56'));
  });

  it('order paid, then delivered: the commission settles pending into available', async () => {
    await send('order.paid');
    await send('order.delivered');

    for (const [vendorId, earning] of earningsOf()) {
      if (earning.lte(0)) continue;
      expect(actual(vendorId)).toEqual(
        oldInline.delivered(oldInline.paid(zero(), earning), earning),
      );
    }
    expect(ledger.wallet('v-1')).toMatchObject({
      balance: D('263.56'),
      pendingBalance: D(0),
    });
  });

  it('a refund after payment: the vendor wallet nets back to zero', async () => {
    await send('order.paid');
    await send('payment.refunded');

    for (const [vendorId, earning] of earningsOf()) {
      if (earning.lte(0)) continue;
      expect(actual(vendorId)).toEqual(
        oldInline.refunded(oldInline.paid(zero(), earning), earning),
      );
      expect(actual(vendorId)).toEqual(zero());
    }
  });

  it('replaying the whole sequence changes nothing (at-least-once delivery)', async () => {
    await send('order.paid');
    await send('order.delivered');
    const settled = ledger.snapshot();

    await send('order.paid');
    await send('order.delivered');

    expect(ledger.entries).toEqual(settled.entries);
    expect(ledger.wallet('v-1')).toEqual(settled.wallets.get('v-1'));
    expect(ledger.wallet('v-2')).toEqual(settled.wallets.get('v-2'));
  });

  it('keeps an exact ledger: the entries of every vendor add up to the balances (no float drift)', async () => {
    await send('order.paid');
    await send('order.delivered');

    for (const vendorId of ['v-1', 'v-2']) {
      const credited = ledger
        .entriesFor(vendorId, 'SALE')
        .reduce((sum, e) => sum.add(e.amount), D(0));
      const w = ledger.wallet(vendorId)!;
      expect(w.balance.add(w.pendingBalance)).toEqual(credited);
    }
  });
});
