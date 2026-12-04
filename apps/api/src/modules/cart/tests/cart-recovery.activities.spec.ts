import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { CartRecoveryActivities } from '../activities/cart-recovery.activities';

describe('CartRecoveryActivities.sendAbandonedCartReminder', () => {
  let tx: { cart: { updateMany: jest.Mock } };
  let prisma: {
    cart: { findUnique: jest.Mock };
    notificationPreference: { findUnique: jest.Mock };
  };
  let runner: FakeTransactionRunner;
  let templates: { abandonedCartReminder: jest.Mock };
  let activities: CartRecoveryActivities;

  const cart = (over: Record<string, unknown> = {}) => ({
    checkedOut: false,
    abandonedCartAlerted: false,
    cartItems: [
      { quantity: 2, totalPrice: '1000.00' },
      { quantity: 1, totalPrice: '500.00' },
    ],
    user: { email: 'ada@example.com', firstName: 'Ada' },
    ...over,
  });

  beforeEach(() => {
    tx = { cart: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) } };
    prisma = {
      cart: { findUnique: jest.fn().mockResolvedValue(cart()) },
      notificationPreference: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ emailEnabled: true, marketingPromos: true }),
      },
    };
    runner = new FakeTransactionRunner(tx);
    templates = {
      abandonedCartReminder: jest.fn().mockReturnValue('<p>reminder</p>'),
    };
    activities = new CartRecoveryActivities(
      prisma as never,
      runner as never,
      templates as never,
      {
        getOrThrow: () => 'test-secret',
        get: (_k: string, d: string) => d,
      } as never,
    );
  });

  it('queues the same reminder email and notice as before, as outbox commands, and announces cart.abandoned then cart.reminder_sent', async () => {
    await activities.sendAbandonedCartReminder('c-1', 'u-1');

    expect(templates.abandonedCartReminder).toHaveBeenCalledWith({
      firstName: 'Ada',
      itemCount: 3,
      totalAmount: 1500,
      currency: 'NGN',
      reminderType: 'first',
      unsubscribeUrl: expect.stringContaining(
        'http://localhost:3001/api/v1/notifications/unsubscribe?token=',
      ),
    });
    expect(runner.emitted).toEqual([
      {
        aggregateType: 'email',
        aggregateId: 'c-1',
        eventType: 'email.dispatch',
        payload: {
          to: 'ada@example.com',
          subject: 'You left something in your cart!',
          html: '<p>reminder</p>',
          type: 'abandoned_cart',
          metadata: { cartId: 'c-1', userId: 'u-1' },
        },
      },
      {
        aggregateType: 'notification',
        aggregateId: 'cart-reminder:c-1',
        eventType: 'notification.dispatch',
        payload: expect.objectContaining({
          userId: 'u-1',
          role: 'USER',
          type: 'SYSTEM_ANNOUNCEMENT',
          title: 'Items waiting in your cart!',
          message:
            'You have items saved in your cart. Check them out before they sell out.',
          priority: 'LOW',
          link: '/cart',
          metadata: { cartId: 'c-1' },
          dedupeKey: 'cart-reminder:c-1',
        }),
      },
    ]);
    expect(runner.published).toEqual([
      {
        type: 'cart.abandoned',
        aggregate: { type: 'cart', id: 'c-1' },
        payload: { cartId: 'c-1', userId: 'u-1', itemCount: 3 },
      },
      {
        type: 'cart.reminder_sent',
        aggregate: { type: 'cart', id: 'c-1' },
        payload: {
          cartId: 'c-1',
          userId: 'u-1',
          channels: ['email', 'notification'],
        },
      },
    ]);
  });

  it('marks the cart alerted in the same transaction that queues the commands', async () => {
    await activities.sendAbandonedCartReminder('c-1', 'u-1');

    expect(runner.runs).toEqual(['cart-recovery.reminder']);
    expect(tx.cart.updateMany).toHaveBeenCalledWith({
      where: { id: 'c-1', checkedOut: false, abandonedCartAlerted: false },
      data: { abandonedCartAlerted: true },
    });
  });

  it('sends nothing twice when a retry finds the cart already marked', async () => {
    tx.cart.updateMany.mockResolvedValue({ count: 0 });

    await activities.sendAbandonedCartReminder('c-1', 'u-1');

    expect(runner.emitted).toEqual([]);
    expect(runner.published).toEqual([]);
  });

  it.each([
    ['gone', null],
    ['checked out', cart({ checkedOut: true })],
    ['already alerted', cart({ abandonedCartAlerted: true })],
    ['empty', cart({ cartItems: [] })],
  ])('does nothing for a cart that is %s', async (_label, value) => {
    prisma.cart.findUnique.mockResolvedValue(value);

    await activities.sendAbandonedCartReminder('c-1', 'u-1');

    expect(runner.runs).toEqual([]);
    expect(runner.emitted).toEqual([]);
  });

  it('a failure rolls back: nothing is queued or announced, and Temporal retries', async () => {
    runner.discardOnRollback = true;
    tx.cart.updateMany.mockRejectedValue(new Error('db down'));

    await expect(
      activities.sendAbandonedCartReminder('c-1', 'u-1'),
    ).rejects.toThrow('db down');
    expect(runner.emitted).toEqual([]);
    expect(runner.published).toEqual([]);
  });

  it.each([
    [
      'has not opted in to promotions',
      { emailEnabled: true, marketingPromos: false },
    ],
    ['has no preference row (promotions default to off)', null],
    ['turned email off', { emailEnabled: false, marketingPromos: true }],
  ])(
    'sends no email when the shopper %s, but still marks the cart',
    async (_n, pref) => {
      prisma.notificationPreference.findUnique.mockResolvedValue(pref);
      await activities.sendAbandonedCartReminder('c-1', 'u-1');
      expect(runner.emitted.map((e) => e.eventType)).not.toContain(
        'email.dispatch',
      );
      expect(tx.cart.updateMany).toHaveBeenCalled();
      expect(templates.abandonedCartReminder).not.toHaveBeenCalled();
    },
  );
});
