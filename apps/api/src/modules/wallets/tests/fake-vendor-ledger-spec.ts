// Test helper (the name ends in "spec.ts" so the build excludes it; it has no ".spec." so Jest does
// not run it). An in-memory stand-in for the vendor wallet tables that behaves like the database
// where it matters for money: atomic increments, conditional updates, and the once-only ledger
// index (a second SALE, COMMISSION or REFUND entry for the same wallet and order is a P2002).
import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import type { TransactionContext } from '@api/infrastructure/database/transaction-runner.service';
import { Prisma } from '@prisma/client';

type Dec = Prisma.Decimal;
const ZERO = () => new Prisma.Decimal(0);

export interface FakeWallet {
  id: string;
  vendorId: string;
  balance: Dec;
  pendingBalance: Dec;
  lifetimeEarnings: Dec;
  createdAt: Date;
  updatedAt: Date;
}

export interface FakeEntry {
  id: string;
  amount: Dec;
  type: string;
  reason: string;
  referenceId: string | null;
  vendorWalletId: string | null;
  createdAt: Date;
}

export interface FakeOrder {
  id: string;
  status: string;
  items: Array<{ vendorId: string; quantity: number; unitPrice: Dec }>;
}

const ONCE_ONLY = ['SALE', 'COMMISSION', 'REFUND'];

export class FakeVendorLedger {
  wallets = new Map<string, FakeWallet>();
  entries: FakeEntry[] = [];
  orders: FakeOrder[] = [];
  /** Vendor-funded discount amounts per order and vendor (the earnings formula reads them). */
  vendorDiscounts = new Map<string, Array<{ vendorId: string; amount: Dec }>>();
  /** Every write call, by name, so a spec can assert that a read wrote nothing. */
  writes: string[] = [];
  private seq = 0;

  snapshot() {
    return {
      wallets: new Map(
        [...this.wallets].map(([k, w]) => [k, { ...w }] as const),
      ),
      entries: this.entries.map((e) => ({ ...e })),
    };
  }

  restore(s: ReturnType<FakeVendorLedger['snapshot']>) {
    this.wallets = s.wallets;
    this.entries = s.entries;
  }

  wallet(vendorId: string): FakeWallet | undefined {
    return this.wallets.get(vendorId);
  }

  entriesFor(vendorId: string, reason?: string) {
    const wallet = this.wallets.get(vendorId);
    return this.entries.filter(
      (e) =>
        e.vendorWalletId === wallet?.id && (!reason || e.reason === reason),
    );
  }

  /** The Prisma client double. */
  /** The payment of every order, for the one place the consumer looks it up (`payment.findFirst`). */
  paymentIdByOrder = new Map<string, string>();

  readonly client = {
    payment: {
      findFirst: ({ where }: { where: { orderId: string } }) => {
        const id = this.paymentIdByOrder.get(where.orderId);
        return Promise.resolve(id ? { id } : null);
      },
    },
    vendorWallet: {
      findUnique: ({ where }: { where: { vendorId: string } }) =>
        Promise.resolve(this.wallets.get(where.vendorId) ?? null),
      findUniqueOrThrow: ({ where }: { where: { vendorId: string } }) => {
        const w = this.wallets.get(where.vendorId);
        return w
          ? Promise.resolve(w)
          : Promise.reject(new Error('No VendorWallet found'));
      },
      createMany: ({
        data,
        skipDuplicates,
      }: {
        data: Array<{ vendorId: string }>;
        skipDuplicates?: boolean;
      }) => {
        this.writes.push('vendorWallet.createMany');
        let count = 0;
        for (const row of data) {
          if (this.wallets.has(row.vendorId)) {
            if (!skipDuplicates) throw this.p2002();
            continue;
          }
          this.wallets.set(row.vendorId, {
            id: `vw-${row.vendorId}`,
            vendorId: row.vendorId,
            balance: ZERO(),
            pendingBalance: ZERO(),
            lifetimeEarnings: ZERO(),
            createdAt: new Date(),
            updatedAt: new Date(),
          });
          count += 1;
        }
        return Promise.resolve({ count });
      },
      update: ({
        where,
        data,
      }: {
        where: { vendorId: string };
        data: Record<string, unknown>;
      }) => {
        this.writes.push('vendorWallet.update');
        const w = this.wallets.get(where.vendorId);
        if (!w) return Promise.reject(new Error('No VendorWallet found'));
        this.apply(w, data);
        return Promise.resolve(w);
      },
      updateMany: ({
        where,
        data,
      }: {
        where: {
          vendorId: string;
          pendingBalance?: { gte: Dec };
        };
        data: Record<string, unknown>;
      }) => {
        this.writes.push('vendorWallet.updateMany');
        const w = this.wallets.get(where.vendorId);
        if (!w) return Promise.resolve({ count: 0 });
        if (
          where.pendingBalance &&
          w.pendingBalance.lessThan(where.pendingBalance.gte)
        ) {
          return Promise.resolve({ count: 0 });
        }
        this.apply(w, data);
        return Promise.resolve({ count: 1 });
      },
    },
    walletTransaction: {
      create: ({ data }: { data: Omit<FakeEntry, 'id' | 'createdAt'> }) => {
        this.writes.push('walletTransaction.create');
        if (
          data.vendorWalletId &&
          data.referenceId &&
          ONCE_ONLY.includes(data.reason) &&
          this.entries.some(
            (e) =>
              e.vendorWalletId === data.vendorWalletId &&
              e.reason === data.reason &&
              e.type === data.type &&
              e.referenceId === data.referenceId,
          )
        ) {
          return Promise.reject(this.p2002());
        }
        const entry: FakeEntry = {
          ...data,
          id: `wt-${(this.seq += 1)}`,
          createdAt: new Date(),
        };
        this.entries.push(entry);
        return Promise.resolve(entry);
      },
      findMany: ({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(this.match(where).map((e) => this.withWallet(e))),
      findFirst: ({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(
          this.match(where).map((e) => this.withWallet(e))[0] ?? null,
        ),
    },
    order: {
      findMany: ({
        where,
      }: {
        where: {
          orderItems: { some: { vendorId: string } };
          status: { in: string[] };
        };
      }) =>
        Promise.resolve(
          this.orders
            .filter(
              (o) =>
                where.status.in.includes(o.status) &&
                o.items.some(
                  (i) => i.vendorId === where.orderItems.some.vendorId,
                ),
            )
            .map((o) => ({ id: o.id, status: o.status, orderItems: o.items })),
        ),
    },
    orderItem: {
      findMany: ({ where }: { where: { orderId: string } }) =>
        Promise.resolve(
          this.orders.find((o) => o.id === where.orderId)?.items ?? [],
        ),
    },
    discountCodeUsage: {
      findMany: ({ where }: { where: { orderId: string } }) =>
        Promise.resolve(
          (this.vendorDiscounts.get(where.orderId) ?? []).map((d) => ({
            discountAmount: d.amount,
            discountCode: { scope: 'VENDOR', vendorId: d.vendorId },
          })),
        ),
    },
    $transaction: <T>(fn: (tx: unknown) => Promise<T>) => fn(this.client),
  };

  /** A transaction runner over this ledger that rolls the ledger back when the callback throws. */
  runner(): FakeTransactionRunner {
    const snapshot = () => this.snapshot();
    const restore = (s: ReturnType<FakeVendorLedger['snapshot']>) =>
      this.restore(s);
    class RollingBackRunner extends FakeTransactionRunner {
      override async run<T>(
        fn: (ctx: TransactionContext) => Promise<T>,
        options: Parameters<FakeTransactionRunner['run']>[1],
      ): Promise<T> {
        const before = snapshot();
        try {
          return await super.run(fn, options);
        } catch (error) {
          restore(before);
          throw error;
        }
      }
    }
    const runner = new RollingBackRunner(this.client);
    runner.discardOnRollback = true;
    return runner;
  }

  private apply(wallet: FakeWallet, data: Record<string, unknown>) {
    for (const [field, op] of Object.entries(data)) {
      const change = op as { increment?: Dec; decrement?: Dec };
      const key = field as 'balance' | 'pendingBalance' | 'lifetimeEarnings';
      if (change.increment) wallet[key] = wallet[key].add(change.increment);
      if (change.decrement) wallet[key] = wallet[key].sub(change.decrement);
    }
    wallet.updatedAt = new Date();
  }

  private withWallet(entry: FakeEntry) {
    const wallet = [...this.wallets.values()].find(
      (w) => w.id === entry.vendorWalletId,
    );
    return {
      ...entry,
      vendorWallet: wallet ? { vendorId: wallet.vendorId } : null,
    };
  }

  private match(where: Record<string, unknown>): FakeEntry[] {
    return this.entries.filter((entry) =>
      Object.entries(where).every(([key, cond]) => {
        const value = (entry as unknown as Record<string, unknown>)[key];
        if (cond && typeof cond === 'object') {
          const c = cond as { not?: unknown; in?: unknown[] };
          if ('not' in c) return value !== c.not;
          if (c.in) return c.in.includes(value);
        }
        return value === cond;
      }),
    );
  }

  private p2002() {
    return new Prisma.PrismaClientKnownRequestError('Unique constraint', {
      code: 'P2002',
      clientVersion: 'test',
    });
  }
}
