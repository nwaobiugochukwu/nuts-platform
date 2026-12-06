import { RABBITMQ_QUEUES } from '../../../infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { InventoryConsumer } from '../consumers/inventory.consumer';
import {
  fakeProcessed,
  fakeRabbit,
} from '../../../infrastructure/messaging/rabbitmq/tests/consumer-harness-spec';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';

describe('InventoryConsumer', () => {
  let harness: ReturnType<typeof fakeRabbit>;
  let idempotency: ReturnType<typeof fakeProcessed>;
  let prisma: any;
  let tx: any;
  let consumer: InventoryConsumer;
  let outbox: {
    appendEnvelope: jest.Mock;
    appendEvent: jest.Mock;
    wakeRelay: jest.Mock;
  };
  /** The domain events written to the outbox, as given to ctx.publish. */
  const published = () =>
    outbox.appendEnvelope.mock.calls.map(([, input]) => input);

  beforeEach(() => {
    harness = fakeRabbit();
    idempotency = fakeProcessed();
    outbox = {
      appendEnvelope: jest.fn().mockResolvedValue(undefined),
      appendEvent: jest.fn().mockResolvedValue(undefined),
      wakeRelay: jest.fn(),
    };
    tx = {
      // The stock ledger: one guarded update, then one ledger line.
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn(),
      product: { findUnique: jest.fn().mockResolvedValue(null) },
      productVariant: { findUnique: jest.fn().mockResolvedValue(null) },
      stockHistory: {
        create: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn().mockResolvedValue(null),
      },
    };
    prisma = {
      $transaction: jest.fn((work: (t: unknown) => Promise<unknown>) =>
        work(tx),
      ),
    };
    consumer = new InventoryConsumer(
      harness.rabbit,
      prisma,
      new TransactionRunnerService(prisma, outbox as never),
      idempotency.processed,
    );
    jest
      .spyOn((consumer as any).logger, 'log')
      .mockImplementation(() => undefined);
    jest
      .spyOn((consumer as any).logger, 'error')
      .mockImplementation(() => undefined);
  });

  async function handle(payload: unknown, messageId?: string) {
    await consumer.onModuleInit();
    return harness.handlerFor(RABBITMQ_QUEUES.INVENTORY)(payload, {
      properties: { messageId },
    });
  }

  /** What the guarded update returns (old and new stock), and the product's low-stock threshold. */
  const ledgerResult = (
    oldStock: number,
    newStock: number,
    lowStockThreshold = 5,
  ) => {
    tx.$queryRaw.mockResolvedValueOnce([
      { productId: 'p1', oldStock, newStock },
    ]);
    tx.product.findUnique.mockResolvedValue({ lowStockThreshold });
  };

  it('ignores a message without a product id', async () => {
    await handle({ adjustment: 5 });
    await handle(undefined);

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('ignores an adjustment for a product that no longer exists', async () => {
    tx.$queryRaw.mockResolvedValueOnce([]); // nothing was updated, and the product is not there

    await handle({ productId: 'p1', adjustment: 5 });

    expect(tx.stockHistory.create).not.toHaveBeenCalled();
  });

  it('applies the adjustment through the stock ledger and writes the line in the same transaction', async () => {
    ledgerResult(10, 7); // was 10, adjusted by -3

    await handle(
      {
        productId: 'p1',
        variantId: 'v1',
        adjustment: -3,
        reason: 'Order shipped',
        createdBy: 'admin-1',
      },
      'm-1',
    );

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.stockHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        productId: 'p1',
        variantId: 'v1',
        adjustment: -3,
        oldStockQuantity: 10,
        newStockQuantity: 7,
        description: 'Order shipped',
        createdBy: 'admin-1',
        reason: 'ADMIN_ADJUSTMENT',
        idempotencyKey: 'inventory:m-1',
      }),
    });
  });

  it('never lets stock go below zero: a larger reduction takes it to zero, recorded as the difference', async () => {
    tx.$queryRaw
      .mockResolvedValueOnce([]) // the guarded update refuses -10 from 2
      .mockResolvedValueOnce([{ stock: 2, houseStock: 0 }]) // the row is locked and read
      .mockResolvedValueOnce([{ productId: 'p1', oldStock: 2, newStock: 0 }]);
    tx.product.findUnique.mockResolvedValue({
      stock: 2,
      houseStock: 0,
      isActive: true,
      isDeleted: false,
      lowStockThreshold: 5,
    });

    await handle({ productId: 'p1', adjustment: -10 });

    const data = tx.stockHistory.create.mock.calls[0][0].data;
    expect(data.adjustment).toBe(-2);
    expect(data.oldStockQuantity).toBe(2);
    expect(data.newStockQuantity).toBe(0);
  });

  it('fills in a default reason and author', async () => {
    ledgerResult(1, 2);

    await handle({ productId: 'p1', adjustment: 1 });

    const data = tx.stockHistory.create.mock.calls[0][0].data;
    expect(data.description).toBe('Inventory adjustment');
    expect(data.createdBy).toBe('rabbitmq-inventory-worker');
    expect(data.variantId).toBeNull();
  });

  describe('facts published in the same transaction', () => {
    const types = () => published().map((e: { type: string }) => e.type);

    it('publishes stock.adjusted with the old and new stock', async () => {
      ledgerResult(10, 7);
      await handle({
        productId: 'p1',
        variantId: 'v1',
        adjustment: -3,
        reason: 'Order shipped',
        createdBy: 'admin-1',
      });
      expect(published()[0]).toEqual(
        expect.objectContaining({
          type: 'stock.adjusted',
          aggregate: { type: 'product', id: 'p1' },
          actor: { type: 'user', id: 'admin-1' },
          payload: {
            productId: 'p1',
            variantId: 'v1',
            oldStock: 10,
            newStock: 7,
            reason: 'Order shipped',
          },
        }),
      );
    });

    it.each([
      // [old, adjustment, threshold, expected extra events]
      [7, -1, 5, []], // 6 left: above the threshold
      [6, -1, 5, ['product.low_stock_detected']], // 5 left: at the threshold (inclusive)
      [3, -3, 5, ['product.out_of_stock']],
      [0, 4, 5, ['product.restocked']],
      [2, 1, 5, []], // still low but going up: no new alert
      [11, -1, 10, ['product.low_stock_detected']], // the product's own threshold
    ])(
      'from %i adjusted by %i (threshold %i)',
      async (old, adjustment, threshold, extra) => {
        ledgerResult(old, old + adjustment, threshold);
        await handle({ productId: 'p1', adjustment });
        expect(types()).toEqual(['stock.adjusted', ...extra]);
      },
    );
  });

  it('rethrows a database failure so the queue retries it instead of losing the adjustment', async () => {
    prisma.$transaction.mockRejectedValue(new Error('deadlock'));

    await expect(handle({ productId: 'p1', adjustment: 1 })).rejects.toThrow(
      'deadlock',
    );
  });

  it('does not apply the same adjustment twice when the broker redelivers it', async () => {
    const dup = fakeProcessed(['m-1']);
    consumer = new InventoryConsumer(
      harness.rabbit,
      prisma,
      new TransactionRunnerService(prisma, outbox as never),
      dup.processed,
    );
    harness.consumers.length = 0;
    await consumer.onModuleInit();

    await harness.handlerFor(RABBITMQ_QUEUES.INVENTORY)(
      { productId: 'p1', adjustment: 4 },
      { properties: { messageId: 'm-1' } },
    );

    expect(dup.runOnce).toHaveBeenCalledWith(
      'inventory',
      'm-1',
      expect.any(Function),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
